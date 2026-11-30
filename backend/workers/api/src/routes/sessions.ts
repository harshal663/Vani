// purpose: Consultation session lifecycle, consent, streaming STT, v2 intake funnel, WebSocket upgrade, and teach-back routes.
import { Hono, type Context } from 'hono';
import {
  applyChipEdits,
  buildChipsFromFields,
  createInitialIntakeState,
  INTAKE_CONFIRM_TIMEOUT_S,
  transitionIntake,
  verifyTranslationEntities,
} from '@vani/funnel';
import { DRUG_DICTIONARY } from '@vani/parser';
import {
  ConsentRequestSchema,
  CreateSessionRequestSchema,
  GetIntakeResponseSchema,
  IntakeConfirmRequestSchema,
  IntakeConfirmResponseSchema,
  IntakeOriginalResponseSchema,
  IntakeRefineRequestSchema,
  IntakeRefineResponseSchema,
  IntakeRequestSchema,
  IntakeResponseSchema,
  SttPurposeSchema,
  SttResponseSchema,
  TeachbackRequestSchema,
  type DrugEntry,
  type IntakeAnswers,
  type IntakeFields,
  type LangCode,
  type ShortLangCode,
  type TranslateStatus,
  type UrgentFlag,
} from '@vani/schema';
import {
  buildClinicalBriefLines,
  detectUrgentFlags,
  extractAllergyMr,
  extractCurrentMedsMr,
  extractDurationMr,
  extractFeverMr,
  normalizeDevanagariDigits,
  PATIENT_REPORTED_DISCLAIMER,
  scoreTeachbackAnswer,
} from '@vani/templates';
import type { VaniDbRepo } from '../db/repo.js';
import type { IntakeFunnelRecord, SessionRecord } from '../db/types.js';
import {
  countTraceGraphemes,
  createWavTraceStream,
  getProvidersMetadata,
  isDebugTraceEnabled,
  recordSessionTrace,
  sanitizeTraceText,
} from '../debug/index.js';
import { requireAuth, sha256Hex } from '../middleware/auth.js';
import type { AppEnv, Env } from '../middleware/context.js';
import { ApiError } from '../middleware/error.js';
import {
  buildKeywords,
  createProviders,
  isSttError,
  SttError,
  type GeminiFallbackEvent,
} from '../providers.js';
import {
  getDictionaryPayload,
  resolveCurrentDictionaryVersion,
  resolveCurrentTemplateVersion,
} from './catalog.js';
import {
  consumeDoSttBudget,
  emitToSessionRoom,
  getDoSttBudget,
  getRepo,
  loadAuthorizedSession,
  nowEpochSec,
  parseJsonBody,
  parsePositiveNumber,
  waitUntilSafe,
} from './utils.js';

export const sessionRoutes = new Hono<AppEnv>();

const DEFAULT_MAX_STT_SECONDS_PER_SESSION = 240;
const DEFAULT_MAX_AUDIO_SECONDS_INTAKE = 90;
const DEFAULT_MAX_AUDIO_SECONDS_TEACHBACK = 20;
const SYNC_TRANSLATE_WAIT_MS = 3_000;
const BLOCKED_FINISH_REASONS = new Set([
  'SAFETY',
  'MAX_TOKENS',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
]);

function recordRefineTraceEvent(params: {
  env: Env | undefined;
  sessionId: string;
  clinicId: string;
  providerId: string;
  refineResult: Awaited<ReturnType<ReturnType<typeof createProviders>['refine']['refine']>>;
  fallbackEvent: GeminiFallbackEvent | null;
  inputGraphemeLength: number;
  rev: number;
  state: string;
  at: number;
}): void {
  if (!isDebugTraceEnabled(params.env)) return;
  const { refineResult, fallbackEvent } = params;
  const finishReason =
    fallbackEvent?.code === 'REFINE_BLOCKED' &&
    BLOCKED_FINISH_REASONS.has(fallbackEvent.reason)
      ? fallbackEvent.reason
      : refineResult.source === 'llm'
        ? 'STOP'
        : null;
  const skipReason =
    refineResult.source === 'rules-short'
      ? 'short_transcript'
      : (fallbackEvent?.reason ?? null);
  recordSessionTrace(
    params.env,
    params.sessionId,
    {
      stage: 'refine',
      ts: params.at,
      provider: params.providerId,
      source: refineResult.source,
      skipReason: skipReason ? sanitizeTraceText(skipReason, 120) : null,
      fidelityPass: fallbackEvent ? false : refineResult.checks.pass,
      fidelityFailures: fallbackEvent?.failures ?? refineResult.checks.failures,
      fallbackCode: fallbackEvent?.code ?? null,
      finishReason,
      usage: refineResult.usage,
      model: refineResult.model,
      promptVersion: refineResult.prompt_version,
      graphemeLength: countTraceGraphemes(refineResult.clean_mr),
      inputGraphemeLength: params.inputGraphemeLength,
      rev: params.rev,
      state: params.state,
    },
    params.clinicId
  );
}

interface SpeculativeTranslationEntry {
  cleanMr: string;
  provider: string;
  task: Promise<{
    briefEn: string | null;
    translateStatus: TranslateStatus;
    translateProvider: string;
  }>;
}

const speculativeTranslationTasks = new Map<string, SpeculativeTranslationEntry>();

function startSpeculativeTranslation(params: {
  sessionId: string;
  clinicId?: string;
  env?: Env;
  cleanMr: string;
  sourceLang: LangCode;
  drugs: readonly DrugEntry[];
  translatePort: ReturnType<typeof createProviders>['translate'];
}): SpeculativeTranslationEntry['task'] {
  const existing = speculativeTranslationTasks.get(params.sessionId);
  if (
    existing &&
    existing.cleanMr === params.cleanMr &&
    existing.provider === params.translatePort.providerName
  ) {
    return existing.task;
  }

  const task = runVerifiedTranslation({
    cleanMr: params.cleanMr,
    sourceLang: params.sourceLang,
    drugs: params.drugs,
    translatePort: params.translatePort,
    traceCtx: params.env
      ? { env: params.env, sessionId: params.sessionId, clinicId: params.clinicId }
      : undefined,
  }).catch(() => ({
    briefEn: null,
    translateStatus: 'unavailable' as const,
    translateProvider: params.translatePort.providerName,
  }));

  if (speculativeTranslationTasks.size >= 128) {
    const firstKey = speculativeTranslationTasks.keys().next().value;
    if (firstKey) speculativeTranslationTasks.delete(firstKey);
  }
  speculativeTranslationTasks.set(params.sessionId, {
    cleanMr: params.cleanMr,
    provider: params.translatePort.providerName,
    task,
  });
  return task;
}

function takeOrRunVerifiedTranslation(params: {
  sessionId: string;
  clinicId?: string;
  env?: Env;
  cleanMr: string;
  sourceLang: LangCode;
  drugs: readonly DrugEntry[];
  translatePort: ReturnType<typeof createProviders>['translate'];
}): SpeculativeTranslationEntry['task'] {
  const existing = speculativeTranslationTasks.get(params.sessionId);
  speculativeTranslationTasks.delete(params.sessionId);
  if (
    existing &&
    existing.cleanMr === params.cleanMr &&
    existing.provider === params.translatePort.providerName
  ) {
    return existing.task;
  }
  return runVerifiedTranslation({
    cleanMr: params.cleanMr,
    sourceLang: params.sourceLang,
    drugs: params.drugs,
    translatePort: params.translatePort,
    traceCtx: params.env
      ? { env: params.env, sessionId: params.sessionId, clinicId: params.clinicId }
      : undefined,
  });
}

function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function resolvePatientAppOrigin(allowedOriginsRaw: string | undefined): string {
  if (!allowedOriginsRaw) return 'http://localhost:5173';
  const first = allowedOriginsRaw
    .split(',')
    .map((item) => item.trim())
    .find((item) => item.length > 0);
  return first || 'http://localhost:5173';
}

function toShortLang(lang: LangCode | ShortLangCode | undefined): ShortLangCode {
  if (!lang) return 'mr';
  if (lang.startsWith('hi')) return 'hi';
  if (lang.startsWith('en')) return 'en';
  return 'mr';
}

function inferLangDetectedLabel(
  text: string,
  hint?: ShortLangCode,
  sessionLang?: LangCode
): string {
  const effective = hint ?? toShortLang(sessionLang);
  if (effective === 'hi') return 'Hindi';
  if (effective === 'en') return 'English';
  if (/[\u0900-\u097F]/.test(text)) return 'Marathi';
  return 'Marathi';
}

function deriveAnswersFromFields(fields: IntakeFields, rawText: string): IntakeAnswers {
  const duration = fields.duration_text ?? extractDurationMr(rawText);
  const fever = extractFeverMr(rawText);
  const allergy =
    fields.allergies.length > 0 ? fields.allergies.join(', ') : extractAllergyMr(rawText);
  const currentMeds =
    fields.current_meds.length > 0
      ? fields.current_meds.join(', ')
      : extractCurrentMedsMr(rawText);
  return { duration, fever, allergy, currentMeds };
}

function mapSttErrorToApiError(err: SttError): ApiError {
  return new ApiError({
    code: err.code,
    title: err.code.replace(/_/g, ' '),
    detail: err.message,
    retryAfter: err.retryAfterSec ?? undefined,
  });
}

async function resolveSessionDrugs(
  c: Context<AppEnv>,
  dictionaryVersion: string
): Promise<readonly DrugEntry[]> {
  const dict = await getDictionaryPayload(c.env, dictionaryVersion);
  return dict?.drugs ?? DRUG_DICTIONARY;
}

async function runVerifiedTranslation(params: {
  cleanMr: string;
  sourceLang: LangCode;
  drugs: readonly DrugEntry[];
  translatePort: ReturnType<typeof createProviders>['translate'];
  traceCtx?: {
    env?: Env;
    sessionId: string;
    clinicId?: string;
  };
}): Promise<{
  briefEn: string | null;
  translateStatus: TranslateStatus;
  translateProvider: string;
}> {
  const tr = await params.translatePort.translate({
    text: params.cleanMr,
    sourceLang: params.sourceLang,
    targetLang: 'en-IN',
  });

  if (tr.translateStatus !== 'ready' || !tr.briefEn) {
    if (params.traceCtx && isDebugTraceEnabled(params.traceCtx.env)) {
      recordSessionTrace(
        params.traceCtx.env,
        params.traceCtx.sessionId,
        {
          stage: 'translate',
          ts: nowEpochSec(),
          provider: tr.provider,
          translateStatus: tr.translateStatus,
          hasBriefEn: false,
          briefEnLength: 0,
          entityCheck: null,
        },
        params.traceCtx.clinicId
      );
    }
    return {
      briefEn: null,
      translateStatus: tr.translateStatus,
      translateProvider: tr.provider,
    };
  }

  const check = verifyTranslationEntities({
    sourceText: params.cleanMr,
    translatedText: tr.briefEn,
    drugMatcher: params.drugs,
  });

  if (params.traceCtx && isDebugTraceEnabled(params.traceCtx.env)) {
    recordSessionTrace(
      params.traceCtx.env,
      params.traceCtx.sessionId,
      {
        stage: 'translate',
        ts: nowEpochSec(),
        provider: tr.provider,
        translateStatus: check.status === 'ready' ? 'ready' : 'unavailable_mismatch',
        hasBriefEn: check.status === 'ready',
        briefEnLength: tr.briefEn.length,
        entityCheck: {
          ok: check.ok,
          status: check.status,
          reasons: check.reasons,
          sourceNumberCount: check.sourceNumbers.length,
          translatedNumberCount: check.translatedNumbers.length,
          sourceDrugCount: check.sourceDrugs.length,
          translatedDrugCount: check.translatedDrugs.length,
        },
      },
      params.traceCtx.clinicId
    );
  }

  if (check.status !== 'ready') {
    return {
      briefEn: null,
      translateStatus: 'unavailable_mismatch',
      translateProvider: tr.provider,
    };
  }

  return {
    briefEn: tr.briefEn,
    translateStatus: 'ready',
    translateProvider: tr.provider,
  };
}

async function applyTranslationToDeliveredIntake(params: {
  c: Context<AppEnv>;
  repo: VaniDbRepo;
  record: IntakeFunnelRecord;
  session: SessionRecord;
  result: {
    briefEn: string | null;
    translateStatus: TranslateStatus;
    translateProvider: string;
  };
  at: number;
}): Promise<IntakeFunnelRecord> {
  const { record, result, at } = params;
  const translated = result.translateStatus === 'ready' && Boolean(result.briefEn);
  const translationLabel = translated
    ? 'Machine-translated'
    : result.translateStatus === 'unavailable_mismatch'
      ? 'Translation unavailable (entity mismatch)'
      : result.translateStatus === 'unavailable'
        ? 'Translation unavailable'
        : 'English translation pending';

  const built = buildClinicalBriefLines({
    transcriptMr: record.cleanMr || record.transcriptRaw,
    chiefComplaint:
      (translated && result.briefEn ? result.briefEn : record.fields.complaint) ??
      record.cleanMr,
    duration: record.brief.duration,
    fever: record.brief.fever,
    allergy: record.brief.allergy,
    currentMeds: record.brief.currentMeds,
    translated,
    translationLabel,
  });

  const updated = await params.repo.updateIntakeTranslation({
    sessionId: record.sessionId,
    briefEn: result.briefEn,
    translateStatus: result.translateStatus,
    translateProvider: result.translateProvider,
    translationLabel,
    briefText: built.briefText,
    at,
  });

  return updated ?? record;
}

async function maybeDeliverTimedOutIntake(
  c: Context<AppEnv>,
  repo: VaniDbRepo,
  session: SessionRecord
): Promise<IntakeFunnelRecord | null> {
  const existing = await repo.getIntakeRecord(session.sessionId);
  if (!existing || existing.state !== 'awaiting_confirm') {
    return existing;
  }

  const timeoutSec = parsePositiveNumber(
    c.env?.INTAKE_CONFIRM_TIMEOUT_S,
    INTAKE_CONFIRM_TIMEOUT_S
  );
  const now = nowEpochSec();
  if (now - existing.updatedAt < timeoutSec) {
    return existing;
  }

  const machine = createInitialIntakeState({
    state: existing.state,
    rev: existing.rev,
    retries: existing.retries,
    badge: existing.badge,
    confirmDecision: existing.confirmDecision,
    confirmedAt: existing.confirmedAt,
    translateStatus: existing.translateStatus,
    briefEn: existing.briefEn,
    translateProvider: existing.translateProvider,
  });
  const transitioned = transitionIntake(machine, { type: 'TIMEOUT', now });
  if (!transitioned.ok) {
    return existing;
  }

  const outcome = await repo.updateIntakeWithRevCheck({
    sessionId: session.sessionId,
    expectedRev: existing.rev,
    state: transitioned.state.state,
    retries: transitioned.state.retries,
    badge: transitioned.state.badge,
    confirmDecision: transitioned.state.confirmDecision,
    confirmedAt: transitioned.state.confirmedAt,
    at: now,
  });
  if (outcome.outcome !== 'updated') {
    return repo.getIntakeRecord(session.sessionId);
  }

  await repo.writeAudit({
    clinicId: session.clinicId,
    sessionId: session.sessionId,
    actorRole: 'system',
    actorId: 'confirm-timeout',
    event: 'intake.timeout',
    at: now,
    meta: {
      rev: outcome.intake.rev,
      retries: outcome.intake.retries,
      badge: outcome.intake.badge,
    },
  });

  let delivered = outcome.intake;
  const providers = createProviders(c.env);
  if (providers.translate.providerName !== 'pending') {
    const drugs = await resolveSessionDrugs(c, session.dictionaryVersion);
    const tr = await takeOrRunVerifiedTranslation({
      sessionId: session.sessionId,
      clinicId: session.clinicId,
      env: c.env,
      cleanMr: delivered.cleanMr,
      sourceLang: session.lang,
      drugs,
      translatePort: providers.translate,
    });
    delivered = await applyTranslationToDeliveredIntake({
      c,
      repo,
      record: delivered,
      session,
      result: tr,
      at: nowEpochSec(),
    });
  }

  await emitToSessionRoom(c.env, session.sessionId, {
    event: 'intake.brief',
    sessionId: session.sessionId,
    ts: now,
    payload: delivered.brief,
  });

  if (delivered.translateStatus !== 'pending') {
    await emitToSessionRoom(c.env, session.sessionId, {
      event: 'intake.translation_ready',
      sessionId: session.sessionId,
      ts: nowEpochSec(),
      payload: {
        briefEn: delivered.briefEn,
        translateStatus: delivered.translateStatus,
        translateProvider: delivered.translateProvider,
      },
    });
  }

  return delivered;
}

sessionRoutes.post('/sessions', requireAuth(['doctor']), async (c) => {
  const body = await parseJsonBody(c, CreateSessionRequestSchema);
  const auth = c.get('auth');
  if (!auth || auth.role !== 'doctor') {
    throw new ApiError({
      code: 'FORBIDDEN',
      title: 'Forbidden',
      detail: 'Only a doctor may create a consultation session.',
    });
  }

  const repo = getRepo(c.env);
  const sessionId = `sess_${randomHex(8)}`;
  const patientToken = `pat_${randomHex(10)}`;
  const tokenHash = await sha256Hex(patientToken);

  const [dictionaryVersion, templateVersion] = await Promise.all([
    resolveCurrentDictionaryVersion(c.env),
    resolveCurrentTemplateVersion(c.env, body.lang),
  ]);

  const createdAt = nowEpochSec();
  const parsedTtlHours = Number(c.env?.SESSION_TTL_HOURS ?? 72);
  const ttlHours = Number.isFinite(parsedTtlHours) && parsedTtlHours > 0 ? parsedTtlHours : 72;
  const expiresAt = createdAt + Math.floor(ttlHours * 3600);

  await repo.createSession({
    sessionId,
    clinicId: auth.clinicId,
    doctorId: auth.doctorId,
    patientLabel: body.patientLabel,
    tokenHash,
    lang: body.lang as Parameters<typeof repo.createSession>[0]['lang'],
    dictionaryVersion,
    templateVersion,
    createdAt,
    expiresAt,
  });

  await repo.writeAudit({
    clinicId: auth.clinicId,
    sessionId,
    actorRole: 'doctor',
    actorId: auth.doctorId,
    event: 'session.created',
    at: createdAt,
  });

  const snapshot = await repo.getSessionSnapshot(sessionId);
  if (snapshot) {
    await emitToSessionRoom(c.env, sessionId, {
      event: 'session.state',
      sessionId,
      ts: createdAt,
      payload: snapshot,
    });
  }

  const origin = resolvePatientAppOrigin(c.env?.ALLOWED_ORIGINS);
  const patientUrl = `${origin}/?s=${encodeURIComponent(sessionId)}&token=${encodeURIComponent(patientToken)}`;

  return c.json(
    {
      sessionId,
      clinicId: auth.clinicId,
      doctorId: auth.doctorId,
      patientToken,
      patientUrl,
      qrPayload: patientUrl,
      expiresAt,
      dictionaryVersion,
      templateVersion,
    },
    201
  );
});

sessionRoutes.get('/sessions/:id', requireAuth(['doctor', 'patient']), async (c) => {
  const sessionId = c.req.param('id');
  const { repo, session } = await loadAuthorizedSession(c, sessionId, { allowClosed: true });

  await maybeDeliverTimedOutIntake(c, repo, session);
  const snapshot = await repo.getSessionSnapshot(sessionId);
  if (!snapshot) {
    throw new ApiError({
      code: 'NOT_FOUND',
      title: 'Session Not Found',
      detail: `Session "${sessionId}" was not found.`,
    });
  }

  return c.json(snapshot, 200);
});

sessionRoutes.delete('/sessions/:id', requireAuth(['doctor', 'patient']), async (c) => {
  const sessionId = c.req.param('id');
  const { repo } = await loadAuthorizedSession(c, sessionId, {
    allowExpired: true,
    allowClosed: true,
  });

  const deleted = await repo.deleteSession(sessionId);
  if (!deleted) {
    throw new ApiError({
      code: 'NOT_FOUND',
      title: 'Session Not Found',
      detail: `Session "${sessionId}" was not found.`,
    });
  }

  await emitToSessionRoom(c.env, sessionId, {
    event: 'session.closed',
    sessionId,
    ts: nowEpochSec(),
    payload: { reason: 'deleted' },
  });

  return c.json(
    {
      sessionId,
      deleted: true as const,
    },
    200
  );
});

sessionRoutes.get(
  '/sessions/:id/ws',
  requireAuth(['doctor', 'patient'], { allowQueryToken: true }),
  async (c) => {
    const sessionId = c.req.param('id');
    const { auth } = await loadAuthorizedSession(c, sessionId);

    const ns = c.env?.SESSION_ROOM;
    if (!ns || typeof ns.idFromName !== 'function' || typeof ns.get !== 'function') {
      throw new ApiError({
        code: 'INTERNAL_ERROR',
        title: 'SessionRoom Unavailable',
        detail: 'SESSION_ROOM Durable Object binding is not configured.',
      });
    }

    const headers = new Headers(c.req.raw.headers);
    headers.set('X-Vani-Session-Id', sessionId);
    headers.set('X-Vani-Role', auth.role);

    const forwardedRequest = new Request(c.req.raw.url, {
      method: c.req.raw.method,
      headers,
    });

    const stub = ns.get(ns.idFromName(sessionId));
    return stub.fetch(forwardedRequest as unknown as Parameters<typeof stub.fetch>[0]);
  }
);

sessionRoutes.post('/sessions/:id/consent', requireAuth(['patient']), async (c) => {
  const sessionId = c.req.param('id');
  const { repo, session } = await loadAuthorizedSession(c, sessionId);
  const body = await parseJsonBody(c, ConsentRequestSchema);

  if (!body.accepted) {
    await repo.writeAudit({
      clinicId: session.clinicId,
      sessionId,
      actorRole: 'patient',
      event: 'consent.declined',
      at: nowEpochSec(),
      meta: {
        consentVersion: body.consentVersion,
        disclosedProviders: body.disclosedProviders,
      },
    });
    throw new ApiError({
      code: 'CONSENT_REQUIRED',
      title: 'Consent Declined',
      detail: 'Patient declined recording consent.',
    });
  }

  const consentAt = nowEpochSec();
  const recorded = await repo.recordConsent({
    sessionId,
    consentVersion: body.consentVersion,
    consentAt,
  });
  if (!recorded) {
    throw new ApiError({
      code: 'INVALID_STATE',
      title: 'Invalid Session State',
      detail: `Session "${sessionId}" cannot record consent in its current state.`,
    });
  }

  await repo.writeAudit({
    clinicId: session.clinicId,
    sessionId,
    actorRole: 'patient',
    event: 'consent.accepted',
    at: consentAt,
    meta: {
      consentVersion: body.consentVersion,
      disclosedProviders: body.disclosedProviders,
    },
  });

  const snapshot = await repo.getSessionSnapshot(sessionId);
  if (snapshot) {
    await emitToSessionRoom(c.env, sessionId, {
      event: 'session.state',
      sessionId,
      ts: consentAt,
      payload: snapshot,
    });
  }

  return c.json(recorded, 200);
});

sessionRoutes.post('/sessions/:id/stt', requireAuth(['patient']), async (c) => {
  const sessionId = c.req.param('id');
  const { repo, session } = await loadAuthorizedSession(c, sessionId);

  if (!session.consentAt || !session.consentVersion) {
    throw new ApiError({
      code: 'CONSENT_REQUIRED',
      title: 'Consent Required',
      detail: 'Patient consent must be recorded before streaming audio.',
    });
  }

  const rawPurpose = c.req.query('purpose');
  const parsedPurpose = SttPurposeSchema.safeParse(rawPurpose);
  if (!parsedPurpose.success) {
    throw new ApiError({
      code: 'VALIDATION_ERROR',
      title: 'Invalid STT Purpose',
      detail: 'Query parameter purpose must be intake, followup, or teachback.',
    });
  }

  const rawQid = c.req.query('qid');
  let qid: string | null = null;
  if (rawQid !== undefined) {
    const trimmedQid = rawQid.trim();
    if (!trimmedQid || trimmedQid.length > 64 || !/^[a-zA-Z0-9_-]+$/.test(trimmedQid)) {
      throw new ApiError({
        code: 'VALIDATION_ERROR',
        title: 'Invalid Question ID',
        detail: 'Query parameter qid must be 1-64 alphanumeric, dash, or underscore characters.',
      });
    }
    qid = trimmedQid;
  }

  const rawContentType = c.req.header('content-type') ?? '';
  const mediaType = rawContentType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  if (mediaType !== 'audio/wav' && mediaType !== 'audio/x-wav' && mediaType !== 'audio/wave') {
    throw new ApiError({
      code: 'VALIDATION_ERROR',
      title: 'Invalid Audio Content-Type',
      detail: 'Expected audio/wav binary stream for STT.',
    });
  }

  const audioStream = c.req.raw.body;
  if (!audioStream) {
    throw new ApiError({
      code: 'VALIDATION_ERROR',
      title: 'Missing Audio Stream',
      detail: 'Expected audio/wav binary stream in request body.',
    });
  }

  const maxSessionBudgetSec = parsePositiveNumber(
    c.env?.MAX_STT_SECONDS_PER_SESSION,
    DEFAULT_MAX_STT_SECONDS_PER_SESSION
  );
  const maxAudioSeconds =
    parsedPurpose.data === 'teachback'
      ? parsePositiveNumber(c.env?.MAX_AUDIO_SECONDS_TEACHBACK, DEFAULT_MAX_AUDIO_SECONDS_TEACHBACK)
      : parsePositiveNumber(c.env?.MAX_AUDIO_SECONDS_INTAKE, DEFAULT_MAX_AUDIO_SECONDS_INTAKE);

  const preBudget = await getDoSttBudget(c.env, sessionId, maxSessionBudgetSec);
  const usedBefore = preBudget ? preBudget.usedSeconds : (session.sttSecondsUsed ?? 0);
  if (usedBefore >= maxSessionBudgetSec) {
    throw new ApiError({
      code: 'STT_BUDGET_EXCEEDED',
      title: 'STT Budget Exceeded',
      detail: `Session "${sessionId}" exhausted its ${maxSessionBudgetSec}s STT budget.`,
    });
  }

  const drugs = await resolveSessionDrugs(c, session.dictionaryVersion);
  const keywords = buildKeywords(drugs, parsedPurpose.data, { lang: session.lang });
  const sessionBias =
    session.lang === 'hi-IN'
      ? ['Hindi']
      : session.lang === 'en-IN'
        ? ['English']
        : ['Marathi'];
  const providers = createProviders(c.env, { dictionary: drugs });

  const rawContentLen = c.req.header('content-length');
  const parsedContentLen = rawContentLen ? Number(rawContentLen) : NaN;
  const contentLength =
    Number.isFinite(parsedContentLen) && parsedContentLen >= 0 ? Math.trunc(parsedContentLen) : null;
  const mockUtteranceKey = c.req.header('X-Mock-Utterance')?.trim() || undefined;
  const debugTrace = isDebugTraceEnabled(c.env);
  const wavTap = debugTrace
    ? createWavTraceStream(audioStream as ReadableStream<Uint8Array>)
    : null;
  const sttStartedMs = Date.now();

  let result;
  try {
    // Stream ReadableStream directly to SttPort without buffering or base64 encoding.
    result = await providers.stt.transcribe({
      audio: wavTap ? wavTap.stream : (audioStream as ReadableStream<Uint8Array>),
      contentLength,
      maxAudioSeconds,
      lang: session.lang,
      bias: sessionBias,
      keywords,
      purpose: parsedPurpose.data,
      qid,
      contentType: mediaType,
      mockUtteranceKey,
    });
  } catch (err) {
    if (isSttError(err)) {
      if (debugTrace) {
        const wavStats = wavTap?.getStats();
        recordSessionTrace(
          c.env,
          sessionId,
          {
            stage: 'stt',
            ts: nowEpochSec(),
            status: 'error',
            provider: providers.stt.providerId,
            purpose: parsedPurpose.data,
            qid,
            bytes: contentLength ?? (wavStats?.observedBytes || null),
            durationSec: null,
            sampleRate: null,
            channels: null,
            bitsPerSample: null,
            peak: wavStats?.peak ?? null,
            rms: wavStats?.rms ?? null,
            clippingCount: wavStats?.clippingCount ?? null,
            sttLanguages: getProvidersMetadata(c.env).sttLanguages,
            keywordsCount: keywords.length,
            ms: Math.max(0, Date.now() - sttStartedMs),
            text: null,
            normalizedText: null,
            detectedLanguage: null,
            errorCode: err.code,
          },
          session.clinicId
        );
      }
      throw mapSttErrorToApiError(err);
    }
    throw err;
  }

  if (debugTrace) {
    const wavStats = wavTap?.getStats();
    const estimatedWavBytes =
      44 +
      Math.round(result.durationSec * result.sampleRate * result.channels * (result.bitsPerSample / 8));
    const bytes = wavStats?.completed
      ? wavStats.observedBytes
      : (contentLength ?? estimatedWavBytes);
    recordSessionTrace(
      c.env,
      sessionId,
      {
        stage: 'stt',
        ts: nowEpochSec(),
        status: 'ok',
        provider: result.provider,
        purpose: parsedPurpose.data,
        qid,
        bytes,
        durationSec: result.durationSec,
        sampleRate: result.sampleRate,
        channels: result.channels,
        bitsPerSample: result.bitsPerSample,
        peak: wavStats?.peak ?? null,
        rms: wavStats?.rms ?? null,
        clippingCount: wavStats?.clippingCount ?? null,
        sttLanguages: getProvidersMetadata(c.env).sttLanguages,
        keywordsCount: keywords.length,
        ms: Math.max(0, Math.round(result.ms)),
        text: sanitizeTraceText(result.text),
        normalizedText: sanitizeTraceText(result.normalizedText),
        detectedLanguage: result.detectedLanguage,
        errorCode: null,
      },
      session.clinicId
    );
  }

  const postBudget = await consumeDoSttBudget(
    c.env,
    sessionId,
    result.durationSec,
    maxSessionBudgetSec
  );

  let budgetRemainingSec: number;
  if (postBudget) {
    budgetRemainingSec = postBudget.remainingSeconds;
  } else {
    const nextUsed = usedBefore + result.durationSec;
    if (nextUsed > maxSessionBudgetSec) {
      throw new ApiError({
        code: 'STT_BUDGET_EXCEEDED',
        title: 'STT Budget Exceeded',
        detail: `Session "${sessionId}" exceeded the ${maxSessionBudgetSec}s STT budget.`,
      });
    }
    budgetRemainingSec = Math.max(0, Number((maxSessionBudgetSec - nextUsed).toFixed(3)));
  }

  await repo.addSttSecondsUsed(sessionId, result.durationSec);

  const responsePayload = SttResponseSchema.parse({
    text: result.text,
    normalizedText: result.normalizedText,
    detectedLanguage: result.detectedLanguage,
    turns: result.turns,
    durationSec: result.durationSec,
    budgetRemainingSec,
    provider: result.provider,
    ms: Math.max(0, Math.round(result.ms)),
    purpose: parsedPurpose.data,
    qid,
  });

  return c.json(responsePayload, 200);
});

sessionRoutes.post('/sessions/:id/intake/refine', requireAuth(['patient']), async (c) => {
  const sessionId = c.req.param('id');
  const { repo, session } = await loadAuthorizedSession(c, sessionId);

  if (!session.consentAt || !session.consentVersion) {
    throw new ApiError({
      code: 'CONSENT_REQUIRED',
      title: 'Consent Required',
      detail: 'Patient consent must be recorded before refining intake.',
    });
  }

  const body = await parseJsonBody(c, IntakeRefineRequestSchema);
  const existing = await repo.getIntakeRecord(sessionId);
  if (existing?.state === 'delivered') {
    throw new ApiError({
      code: 'INVALID_STATE',
      title: 'Intake Already Delivered',
      detail: `Intake for session "${sessionId}" is already delivered.`,
    });
  }

  let fallbackEvent: GeminiFallbackEvent | null = null;
  const providers = createProviders(c.env, {
    onRefineFallback: (evt) => {
      fallbackEvent = evt;
    },
  });

  const shortLang = body.languageHint ?? toShortLang(session.lang);
  const refineResult = await providers.refine.refine({
    transcript: body.transcript,
    followupAnswers: body.followupAnswers,
    languageHint: shortLang,
    fixtureId: body.fixtureId,
  });

  if (!fallbackEvent && body.fixtureId && refineResult.source === 'rules') {
    fallbackEvent = {
      code: 'REFINE_FALLBACK',
      reason: 'fidelity_check_failed',
      failures: refineResult.checks.failures,
    };
  }

  const followupText = Object.values(body.followupAnswers ?? {})
    .map((v) => v.trim())
    .filter((v) => v.length > 0)
    .join(' ');
  const combinedRaw = followupText ? `${body.transcript} ${followupText}` : body.transcript;

  const urgentFlags: UrgentFlag[] = detectUrgentFlags(combinedRaw);
  const chips = buildChipsFromFields(refineResult.fields, shortLang);

  const at = nowEpochSec();
  const confirmTimeoutSec = parsePositiveNumber(
    c.env?.INTAKE_CONFIRM_TIMEOUT_S,
    INTAKE_CONFIRM_TIMEOUT_S
  );

  let machineState = createInitialIntakeState({
    state: existing?.state === 'rejected' ? 'rejected' : 'transcribed',
    rev: existing?.rev ?? 0,
    retries: existing?.retries ?? 0,
  });

  if (machineState.state === 'rejected') {
    const sttStep = transitionIntake(machineState, { type: 'STT_OK', now: at });
    if (!sttStep.ok) {
      throw new ApiError({
        code: sttStep.code,
        title: 'Invalid Intake State',
        detail: sttStep.message,
      });
    }
    machineState = sttStep.state;
  }

  const refineEventType = fallbackEvent ? 'REFINE_FAIL' : 'REFINE_OK';
  const refinedTransition = transitionIntake(machineState, {
    type: refineEventType,
    now: at,
    timeoutSec: confirmTimeoutSec,
    ...(fallbackEvent ? { error: fallbackEvent.reason } : {}),
  });
  if (!refinedTransition.ok) {
    throw new ApiError({
      code: refinedTransition.code,
      title: 'Invalid Intake State',
      detail: refinedTransition.message,
    });
  }

  const answers = deriveAnswersFromFields(refineResult.fields, combinedRaw);
  const chiefComplaint = refineResult.fields.complaint ?? refineResult.clean_mr;
  const built = buildClinicalBriefLines({
    transcriptMr: refineResult.clean_mr,
    chiefComplaint,
    duration: answers.duration,
    fever: answers.fever,
    allergy: answers.allergy,
    currentMeds: answers.currentMeds,
    translated: false,
    translationLabel: 'English translation pending',
  });

  const saved = await repo.saveRefinedIntake({
    sessionId,
    transcriptRaw: body.transcript,
    transcriptNorm: normalizeDevanagariDigits(body.transcript).normalize('NFC').trim(),
    langDetected: inferLangDetectedLabel(body.transcript, body.languageHint, session.lang),
    fields: refineResult.fields,
    chips,
    cleanMr: refineResult.clean_mr,
    cleanSource: refineResult.source,
    checks: refineResult.checks,
    refineModel: refineResult.model,
    refinePromptV: refineResult.prompt_version,
    tokensIn: refineResult.usage.tokens_in,
    tokensOut: refineResult.usage.tokens_out,
    state: refinedTransition.state.state,
    rev: refinedTransition.state.rev,
    retries: refinedTransition.state.retries,
    urgentFlags,
    chiefComplaint,
    answers,
    briefText: built.briefText,
    translationLabel: built.translationLabel,
    patientReportedDisclaimer: built.patientReportedDisclaimer,
    usedTapFallback: body.usedTapFallback,
    translateStatus: 'pending',
    translateProvider: providers.translate.providerName,
    at,
  });

  await repo.writeAudit({
    clinicId: session.clinicId,
    sessionId,
    actorRole: 'patient',
    event: 'intake.refine',
    at,
    meta: {
      source: saved.cleanSource,
      rev: saved.rev,
      urgentFlagCount: saved.urgentFlags.length,
      usedTapFallback: body.usedTapFallback,
    },
  });

  if (fallbackEvent) {
    await repo.writeAudit({
      clinicId: session.clinicId,
      sessionId,
      actorRole: 'system',
      actorId: 'refine-guard',
      event: 'intake.fallback',
      reasonCode: fallbackEvent.reason,
      at,
      meta: {
        code: fallbackEvent.code,
        reason: fallbackEvent.reason,
        failures: fallbackEvent.failures ?? [],
      },
    });
  }

  await emitToSessionRoom(c.env, sessionId, {
    event: 'intake.state',
    sessionId,
    ts: at,
    payload: {
      state: saved.state,
      rev: saved.rev,
      retries: saved.retries,
      message: 'patient is confirming',
    },
  });

  // Start speculative translation while patient reviews chips (revealed only after approve/timeout).
  if (providers.translate.providerName !== 'pending') {
    const specDrugs = await resolveSessionDrugs(c, session.dictionaryVersion);
    const specTask = startSpeculativeTranslation({
      sessionId,
      clinicId: session.clinicId,
      env: c.env,
      cleanMr: saved.cleanMr,
      sourceLang: session.lang,
      drugs: specDrugs,
      translatePort: providers.translate,
    });
    waitUntilSafe(c, specTask.then(() => undefined));
  }

  recordRefineTraceEvent({
    env: c.env,
    sessionId,
    clinicId: session.clinicId,
    providerId: providers.refine.providerId,
    refineResult,
    fallbackEvent,
    inputGraphemeLength: countTraceGraphemes(combinedRaw),
    rev: saved.rev,
    state: saved.state,
    at,
  });

  const payload = IntakeRefineResponseSchema.parse({
    sessionId,
    state: saved.state,
    rev: saved.rev,
    retries: saved.retries,
    fields: saved.fields,
    cleanMr: saved.cleanMr,
    chips: saved.chips,
    urgentFlagCount: saved.urgentFlags.length,
    source: refineResult.source,
    checks: refineResult.checks,
  });

  return c.json(payload, 200);
});

sessionRoutes.post('/sessions/:id/intake/confirm', requireAuth(['patient']), async (c) => {
  const sessionId = c.req.param('id');
  const { repo, session } = await loadAuthorizedSession(c, sessionId);

  if (!session.consentAt || !session.consentVersion) {
    throw new ApiError({
      code: 'CONSENT_REQUIRED',
      title: 'Consent Required',
      detail: 'Patient consent must be recorded before confirming intake.',
    });
  }

  const body = await parseJsonBody(c, IntakeConfirmRequestSchema);
  await maybeDeliverTimedOutIntake(c, repo, session);

  const existing = await repo.getIntakeRecord(sessionId);
  if (!existing) {
    throw new ApiError({
      code: 'NOT_FOUND',
      title: 'Intake Not Found',
      detail: `No refined intake found for session "${sessionId}".`,
    });
  }

  // Idempotent replay when identical (rev, decision, edits) already committed.
  const incomingEditsJson = JSON.stringify(body.edits ?? []);
  if (
    existing.rev === body.rev + 1 &&
    existing.confirmDecision === body.decision &&
    JSON.stringify(existing.edits) === incomingEditsJson
  ) {
    return c.json(
      IntakeConfirmResponseSchema.parse({
        sessionId,
        state: existing.state,
        rev: existing.rev,
        retries: existing.retries,
        cleanMr: existing.cleanMr,
        translateStatus: existing.translateStatus,
        brief: existing.state === 'delivered' ? existing.brief : null,
      }),
      200
    );
  }

  const at = nowEpochSec();
  const machineState = createInitialIntakeState({
    state: existing.state,
    rev: existing.rev,
    retries: existing.retries,
    badge: existing.badge,
    confirmDecision: existing.confirmDecision,
    confirmedAt: existing.confirmedAt,
    confirmRev: existing.confirmDecision ? existing.rev - 1 : null,
    translateStatus: existing.translateStatus,
    briefEn: existing.briefEn,
    translateProvider: existing.translateProvider,
  });

  const event =
    body.decision === 'approve'
      ? ({ type: 'CONFIRM_APPROVE', rev: body.rev, now: at } as const)
      : body.decision === 'edit'
        ? ({ type: 'CONFIRM_EDIT', rev: body.rev, now: at } as const)
        : ({ type: 'CONFIRM_REJECT', rev: body.rev, now: at } as const);

  const transitioned = transitionIntake(machineState, event);
  if (!transitioned.ok) {
    throw new ApiError({
      code: transitioned.code,
      title: transitioned.code === 'INTAKE_STALE' ? 'Stale Intake Revision' : 'Invalid Intake State',
      detail: transitioned.message,
    });
  }

  let nextFields = existing.fields;
  let nextChips = existing.chips;
  let nextCleanMr = existing.cleanMr;
  let nextUrgentFlags = existing.urgentFlags;

  if (body.decision === 'edit') {
    const edited = applyChipEdits(existing.fields, existing.chips, body.edits, session.lang);
    nextFields = edited.fields;
    nextChips = edited.chips;
    nextCleanMr = edited.cleanMr;
    nextUrgentFlags = detectUrgentFlags(`${existing.transcriptRaw} ${nextCleanMr}`);
  }

  const nextAnswers = deriveAnswersFromFields(nextFields, `${existing.transcriptRaw} ${nextCleanMr}`);
  const nextChiefComplaint = nextFields.complaint ?? nextCleanMr;
  const built = buildClinicalBriefLines({
    transcriptMr: nextCleanMr,
    chiefComplaint: nextChiefComplaint,
    duration: nextAnswers.duration,
    fever: nextAnswers.fever,
    allergy: nextAnswers.allergy,
    currentMeds: nextAnswers.currentMeds,
    translated: false,
    translationLabel: 'English translation pending',
  });

  const outcome = await repo.updateIntakeWithRevCheck({
    sessionId,
    expectedRev: body.rev,
    state: transitioned.state.state,
    retries: transitioned.state.retries,
    badge: transitioned.state.badge,
    confirmDecision: transitioned.state.confirmDecision,
    confirmedAt: transitioned.state.confirmedAt,
    edits: body.edits,
    fields: nextFields,
    chips: nextChips,
    cleanMr: nextCleanMr,
    chiefComplaint: nextChiefComplaint,
    answers: nextAnswers,
    briefText: built.briefText,
    urgentFlags: nextUrgentFlags,
    at,
  });

  if (outcome.outcome === 'not_found') {
    throw new ApiError({
      code: 'NOT_FOUND',
      title: 'Intake Not Found',
      detail: outcome.detail,
    });
  }
  if (outcome.outcome === 'stale') {
    throw new ApiError({
      code: 'INTAKE_STALE',
      title: 'Stale Intake Revision',
      detail: outcome.detail,
    });
  }
  if (outcome.outcome === 'replayed') {
    return c.json(
      IntakeConfirmResponseSchema.parse({
        sessionId,
        state: outcome.intake.state,
        rev: outcome.intake.rev,
        retries: outcome.intake.retries,
        cleanMr: outcome.intake.cleanMr,
        translateStatus: outcome.intake.translateStatus,
        brief: outcome.intake.state === 'delivered' ? outcome.intake.brief : null,
      }),
      200
    );
  }

  let current = outcome.intake;
  const isRetryLimitTimeout = transitioned.intermediateState === 'timed_out';

  await repo.writeAudit({
    clinicId: session.clinicId,
    sessionId,
    actorRole: isRetryLimitTimeout ? 'system' : 'patient',
    event: isRetryLimitTimeout ? 'intake.timeout' : 'intake.confirm',
    reasonCode: isRetryLimitTimeout ? 'RETRY_LIMIT' : null,
    at,
    meta: {
      decision: body.decision,
      state: current.state,
      badge: current.badge,
      rev: current.rev,
      retries: current.retries,
      editCount: body.edits.length,
    },
  });

  if (current.state !== 'delivered') {
    await emitToSessionRoom(c.env, sessionId, {
      event: 'intake.state',
      sessionId,
      ts: at,
      payload: {
        state: current.state,
        rev: current.rev,
        retries: current.retries,
        message: 'patient rejected intake',
      },
    });

    return c.json(
      IntakeConfirmResponseSchema.parse({
        sessionId,
        state: current.state,
        rev: current.rev,
        retries: current.retries,
        cleanMr: current.cleanMr,
        translateStatus: current.translateStatus,
        brief: null,
      }),
      200
    );
  }

  const providers = createProviders(c.env);
  const drugs = await resolveSessionDrugs(c, session.dictionaryVersion);
  const translationTask = takeOrRunVerifiedTranslation({
    sessionId,
    clinicId: session.clinicId,
    env: c.env,
    cleanMr: current.cleanMr,
    sourceLang: session.lang,
    drugs,
    translatePort: providers.translate,
  });

  let syncResult: Awaited<typeof translationTask> | null = null;
  const timedWait = await Promise.race([
    translationTask.then((res) => ({ done: true as const, res })),
    new Promise<{ done: false }>((resolve) =>
      setTimeout(() => resolve({ done: false }), SYNC_TRANSLATE_WAIT_MS)
    ),
  ]);

  if (timedWait.done) {
    syncResult = timedWait.res;
    current = await applyTranslationToDeliveredIntake({
      c,
      repo,
      record: current,
      session,
      result: syncResult,
      at: nowEpochSec(),
    });
  }

  await emitToSessionRoom(c.env, sessionId, {
    event: 'intake.brief',
    sessionId,
    ts: nowEpochSec(),
    payload: current.brief,
  });

  if (syncResult && syncResult.translateStatus !== 'pending') {
    await emitToSessionRoom(c.env, sessionId, {
      event: 'intake.translation_ready',
      sessionId,
      ts: nowEpochSec(),
      payload: {
        briefEn: current.briefEn,
        translateStatus: current.translateStatus,
        translateProvider: current.translateProvider,
      },
    });
  } else if (!timedWait.done) {
    const asyncFinalize = translationTask
      .then(async (res) => {
        const finalized = await applyTranslationToDeliveredIntake({
          c,
          repo,
          record: current,
          session,
          result: res,
          at: nowEpochSec(),
        });
        await emitToSessionRoom(c.env, sessionId, {
          event: 'intake.translation_ready',
          sessionId,
          ts: nowEpochSec(),
          payload: {
            briefEn: finalized.briefEn,
            translateStatus: finalized.translateStatus,
            translateProvider: finalized.translateProvider,
          },
        });
      })
      .catch(() => {});
    waitUntilSafe(c, asyncFinalize);
  }

  return c.json(
    IntakeConfirmResponseSchema.parse({
      sessionId,
      state: current.state,
      rev: current.rev,
      retries: current.retries,
      cleanMr: current.cleanMr,
      translateStatus: current.translateStatus,
      brief: current.brief,
    }),
    200
  );
});

sessionRoutes.get('/sessions/:id/intake/original', requireAuth(['doctor']), async (c) => {
  const sessionId = c.req.param('id');
  const { auth, repo } = await loadAuthorizedSession(c, sessionId, { allowClosed: true });
  if (auth.role !== 'doctor') {
    throw new ApiError({
      code: 'FORBIDDEN',
      title: 'Forbidden',
      detail: 'Doctor role is required to access original patient transcript.',
    });
  }

  const raw = await repo.getRawIntakeTranscript(sessionId, auth.doctorId, 'doctor', nowEpochSec());
  if (!raw) {
    throw new ApiError({
      code: 'NOT_FOUND',
      title: 'Transcript Not Found',
      detail: `No intake transcript found for session "${sessionId}".`,
    });
  }

  return c.json(IntakeOriginalResponseSchema.parse(raw), 200);
});

sessionRoutes.get('/sessions/:id/intake', requireAuth(['doctor', 'patient']), async (c) => {
  const sessionId = c.req.param('id');
  const { repo, session, auth } = await loadAuthorizedSession(c, sessionId, {
    allowClosed: true,
  });

  await maybeDeliverTimedOutIntake(c, repo, session);
  const record = await repo.getIntakeRecord(sessionId);

  if (!record) {
    return c.json(
      GetIntakeResponseSchema.parse({
        sessionId,
        state: 'recorded',
        rev: 0,
        retries: 0,
        brief: null,
      }),
      200
    );
  }

  if (auth.role === 'doctor') {
    return c.json(
      GetIntakeResponseSchema.parse({
        sessionId,
        state: record.state,
        rev: record.rev,
        retries: record.retries,
        brief: record.state === 'delivered' ? record.brief : null,
      }),
      200
    );
  }

  return c.json(
    GetIntakeResponseSchema.parse({
      sessionId,
      state: record.state,
      rev: record.rev,
      retries: record.retries,
      chips: record.chips,
      cleanMr: record.cleanMr,
      brief: record.state === 'delivered' ? record.brief : null,
    }),
    200
  );
});

sessionRoutes.post('/sessions/:id/intake', requireAuth(['patient']), async (c) => {
  const sessionId = c.req.param('id');
  const { repo, session } = await loadAuthorizedSession(c, sessionId);

  if (!session.consentAt || !session.consentVersion) {
    throw new ApiError({
      code: 'CONSENT_REQUIRED',
      title: 'Consent Required',
      detail: 'Patient consent must be recorded before submitting intake.',
    });
  }

  const body = await parseJsonBody(c, IntakeRequestSchema);
  const existing = await repo.getIntakeRecord(sessionId);
  if (existing && existing.state === 'delivered') {
    throw new ApiError({
      code: 'INVALID_STATE',
      title: 'Intake Already Delivered',
      detail: 'Delivered intake cannot be overwritten via legacy intake endpoint.',
    });
  }

  const shortLang = toShortLang(session.lang);
  const providers = createProviders(c.env, { deterministicRefine: true });
  const refineResult = await providers.refine.refine({
    transcript: body.transcript,
    languageHint: shortLang,
  });

  const urgentFlags: UrgentFlag[] = detectUrgentFlags(`${body.transcript} ${refineResult.clean_mr}`);
  const chips = buildChipsFromFields(refineResult.fields, shortLang);

  const at = nowEpochSec();
  const confirmTimeoutSec = parsePositiveNumber(
    c.env?.INTAKE_CONFIRM_TIMEOUT_S,
    INTAKE_CONFIRM_TIMEOUT_S
  );

  let machineState = createInitialIntakeState({
    state: existing?.state === 'rejected' ? 'rejected' : 'transcribed',
    rev: existing?.rev ?? 0,
    retries: existing?.retries ?? 0,
  });

  if (machineState.state === 'rejected') {
    const sttStep = transitionIntake(machineState, { type: 'STT_OK', now: at });
    if (!sttStep.ok) {
      throw new ApiError({
        code: sttStep.code,
        title: 'Invalid Intake State',
        detail: sttStep.message,
      });
    }
    machineState = sttStep.state;
  }

  const refinedTransition = transitionIntake(machineState, {
    type: 'REFINE_OK',
    now: at,
    timeoutSec: confirmTimeoutSec,
  });
  if (!refinedTransition.ok) {
    throw new ApiError({
      code: refinedTransition.code,
      title: 'Invalid Intake State',
      detail: refinedTransition.message,
    });
  }

  const duration =
    body.answers.duration ?? extractDurationMr(body.transcript) ?? refineResult.fields.duration_text;
  const fever =
    body.answers.fever !== 'unknown'
      ? body.answers.fever
      : extractFeverMr(`${body.transcript} ${refineResult.clean_mr}`);
  const allergy =
    body.answers.allergy ??
    (refineResult.fields.allergies.length > 0
      ? refineResult.fields.allergies.join(', ')
      : extractAllergyMr(body.transcript));
  const currentMeds =
    body.answers.currentMeds ??
    (refineResult.fields.current_meds.length > 0
      ? refineResult.fields.current_meds.join(', ')
      : extractCurrentMedsMr(body.transcript));
  const answers: IntakeAnswers = { duration, fever, allergy, currentMeds };

  const chiefComplaint = refineResult.fields.complaint ?? refineResult.clean_mr;
  const preConfirmBuilt = buildClinicalBriefLines({
    transcriptMr: refineResult.clean_mr,
    chiefComplaint,
    duration: answers.duration,
    fever: answers.fever,
    allergy: answers.allergy,
    currentMeds: answers.currentMeds,
    translated: false,
    translationLabel: 'English translation pending',
  });

  const refinedRecord = await repo.saveRefinedIntake({
    sessionId,
    transcriptRaw: body.transcript,
    transcriptNorm: normalizeDevanagariDigits(body.transcript).normalize('NFC').trim(),
    langDetected: inferLangDetectedLabel(body.transcript, undefined, session.lang),
    fields: refineResult.fields,
    chips,
    cleanMr: refineResult.clean_mr,
    cleanSource: refineResult.source,
    checks: refineResult.checks,
    refineModel: refineResult.model,
    refinePromptV: refineResult.prompt_version,
    tokensIn: refineResult.usage.tokens_in,
    tokensOut: refineResult.usage.tokens_out,
    state: refinedTransition.state.state,
    rev: refinedTransition.state.rev,
    retries: refinedTransition.state.retries,
    urgentFlags,
    chiefComplaint,
    answers,
    briefText: preConfirmBuilt.briefText,
    translationLabel: preConfirmBuilt.translationLabel,
    patientReportedDisclaimer: preConfirmBuilt.patientReportedDisclaimer,
    usedTapFallback: body.usedTapFallback,
    translateStatus: 'pending',
    translateProvider: providers.translate.providerName,
    at,
  });

  await repo.writeAudit({
    clinicId: session.clinicId,
    sessionId,
    actorRole: 'patient',
    event: 'intake.refine',
    at,
    meta: {
      source: refinedRecord.cleanSource,
      rev: refinedRecord.rev,
      urgentFlagCount: refinedRecord.urgentFlags.length,
      usedTapFallback: body.usedTapFallback,
      legacyEndpoint: true,
    },
  });

  recordRefineTraceEvent({
    env: c.env,
    sessionId,
    clinicId: session.clinicId,
    providerId: providers.refine.providerId,
    refineResult,
    fallbackEvent: null,
    inputGraphemeLength: countTraceGraphemes(body.transcript),
    rev: refinedRecord.rev,
    state: refinedRecord.state,
    at,
  });

  const confirmAt = nowEpochSec();
  const confirmMachine = createInitialIntakeState({
    state: refinedRecord.state,
    rev: refinedRecord.rev,
    retries: refinedRecord.retries,
    badge: refinedRecord.badge,
    confirmDecision: refinedRecord.confirmDecision,
    confirmedAt: refinedRecord.confirmedAt,
    confirmRev: null,
    translateStatus: refinedRecord.translateStatus,
    briefEn: refinedRecord.briefEn,
    translateProvider: refinedRecord.translateProvider,
  });
  const confirmTransition = transitionIntake(confirmMachine, {
    type: 'CONFIRM_APPROVE',
    rev: refinedRecord.rev,
    now: confirmAt,
  });
  if (!confirmTransition.ok) {
    throw new ApiError({
      code: confirmTransition.code,
      title: confirmTransition.code === 'INTAKE_STALE' ? 'Stale Intake Revision' : 'Invalid Intake State',
      detail: confirmTransition.message,
    });
  }

  const outcome = await repo.updateIntakeWithRevCheck({
    sessionId,
    expectedRev: refinedRecord.rev,
    state: confirmTransition.state.state,
    retries: confirmTransition.state.retries,
    badge: confirmTransition.state.badge,
    confirmDecision: confirmTransition.state.confirmDecision,
    confirmedAt: confirmTransition.state.confirmedAt,
    edits: [],
    fields: refinedRecord.fields,
    chips: refinedRecord.chips,
    cleanMr: refinedRecord.cleanMr,
    chiefComplaint,
    answers,
    briefText: preConfirmBuilt.briefText,
    urgentFlags: refinedRecord.urgentFlags,
    at: confirmAt,
  });

  if (outcome.outcome === 'not_found') {
    throw new ApiError({
      code: 'NOT_FOUND',
      title: 'Intake Not Found',
      detail: outcome.detail,
    });
  }
  if (outcome.outcome === 'stale') {
    throw new ApiError({
      code: 'INTAKE_STALE',
      title: 'Stale Intake Revision',
      detail: outcome.detail,
    });
  }

  let current = outcome.intake;
  const drugs = await resolveSessionDrugs(c, session.dictionaryVersion);
  const translation = await runVerifiedTranslation({
    cleanMr: current.cleanMr,
    sourceLang: session.lang,
    drugs,
    translatePort: providers.translate,
    traceCtx: { env: c.env, sessionId, clinicId: session.clinicId },
  });

  if (translation.translateStatus !== 'pending' || translation.briefEn !== null) {
    current = await applyTranslationToDeliveredIntake({
      c,
      repo,
      record: current,
      session,
      result: translation,
      at: confirmAt,
    });
  }

  await repo.writeAudit({
    clinicId: session.clinicId,
    sessionId,
    actorRole: 'patient',
    event: 'intake.submitted',
    at: confirmAt,
    meta: {
      translated: current.brief.translated,
      translateStatus: current.translateStatus,
      usedTapFallback: body.usedTapFallback,
      rev: current.rev,
      cleanSource: current.cleanSource,
      urgentFlagCount: current.urgentFlags.length,
    },
  });

  await emitToSessionRoom(c.env, sessionId, {
    event: 'intake.brief',
    sessionId,
    ts: confirmAt,
    payload: current.brief,
  });

  return c.json(
    IntakeResponseSchema.parse({
      sessionId,
      brief: current.brief,
    }),
    200
  );
});

sessionRoutes.post('/sessions/:id/teachback', requireAuth(['patient']), async (c) => {
  const sessionId = c.req.param('id');
  const { repo, session } = await loadAuthorizedSession(c, sessionId);
  const body = await parseJsonBody(c, TeachbackRequestSchema);

  const latestRx = await repo.getLatestRx(sessionId);
  if (!latestRx) {
    throw new ApiError({
      code: 'NOT_FOUND',
      title: 'Prescription Not Found',
      detail: `No locked prescription exists for session "${sessionId}".`,
    });
  }

  if (body.version !== latestRx.version) {
    const requestedVersion = await repo.getRxVersion(sessionId, body.version);
    if (!requestedVersion) {
      throw new ApiError({
        code: 'NOT_FOUND',
        title: 'Prescription Version Not Found',
        detail: `Prescription version ${body.version} was not found for session "${sessionId}".`,
      });
    }
    throw new ApiError({
      code: 'INVALID_STATE',
      title: 'Stale Prescription Version',
      detail: `Teach-back must target the latest locked version (${latestRx.version}).`,
    });
  }

  const item = latestRx.items.find((entry) => entry.idx === body.itemIdx);
  if (!item) {
    throw new ApiError({
      code: 'NOT_FOUND',
      title: 'Prescription Item Not Found',
      detail: `Item index ${body.itemIdx} was not found in prescription v${latestRx.version}.`,
    });
  }

  const priorAttempts = await repo.getTeachbackAttempts(sessionId, latestRx.version, item.idx);
  const attempt = priorAttempts.length + 1;

  const scored = scoreTeachbackAnswer({
    expectedSlots: item.slots,
    expectedFood: item.food,
    answerSlots: body.answerSlots ?? null,
    answerFood: body.answerFood ?? null,
    transcript: body.transcript ?? null,
    attempt,
    lang: body.lang ?? session.lang,
  });

  const at = nowEpochSec();
  let record;
  try {
    record = await repo.recordTeachbackAttempt({
      sessionId,
      version: latestRx.version,
      itemIdx: item.idx,
      drugName: item.drugName,
      attempt,
      answerSlots: scored.resolvedSlots,
      answerFood: scored.resolvedFood,
      pass: scored.pass,
      wrongFields: scored.wrongFields,
      confidence: scored.confidence,
      outcome: scored.outcome,
      feedbackMr: scored.feedbackMr,
      needsHuman: scored.needsHuman,
      at,
    });
  } catch (err) {
    if (err instanceof Error && /unique constraint|primary key constraint/i.test(err.message)) {
      throw new ApiError({
        code: 'INVALID_STATE',
        title: 'Concurrent Teach-back Conflict',
        detail: 'Concurrent teach-back attempt collided; please retry.',
      });
    }
    throw err;
  }

  await repo.writeAudit({
    clinicId: session.clinicId,
    sessionId,
    actorRole: 'patient',
    event: 'teachback.recorded',
    at,
    meta: {
      version: record.version,
      itemIdx: record.itemIdx,
      attempt: record.attempt,
      outcome: record.outcome,
    },
  });

  await emitToSessionRoom(c.env, sessionId, {
    event: 'teachback.result',
    sessionId,
    ts: at,
    payload: record,
  });

  return c.json(record, 200);
});
