// purpose: Typed D1 repository (VaniDbRepo) handling clinics, sessions, intake funnel, atomic immutable Rx locks, teach-back, dashboard stats, audit, and retention purge.

import type {
  ActorRole,
  BriefBadge,
  ClinicalBriefRecord,
  ClinicRecord,
  ConfirmDecision,
  CreateSessionInput,
  D1DatabaseLike,
  DashboardStatsRecord,
  DoctorRecord,
  FoodRelation,
  IntakeAnswersRecord,
  IntakeChip,
  IntakeEditAction,
  IntakeFields,
  IntakeFunnelRecord,
  IntakeState,
  LangCode,
  LockPrescriptionInput,
  LockPrescriptionOutcome,
  MarathiLineRecord,
  MedForm,
  PrescriptionVersionRecord,
  PurgeResult,
  RawIntakeTranscriptRecord,
  RecordConsentInput,
  RecordTeachbackInput,
  RefineFidelityCheck,
  RefineSource,
  RxItemRecord,
  SaveRefinedIntakeInput,
  SessionRecord,
  SessionSnapshotRecord,
  SessionStatus,
  SlotCode,
  TeachbackOutcome,
  TeachbackResultRecord,
  TranslateStatus,
  UpdateIntakeStateInput,
  UpdateIntakeStateOutcome,
  UpdateIntakeTranslationInput,
  UpsertIntakeInput,
  UrgentFlag,
  WrongField,
  WriteAuditInput,
} from './types.js';

interface ClinicRow {
  id: string;
  name: string;
  passcode_hash: string;
  retention_days: number;
  created_at: number;
}

interface DoctorRow {
  id: string;
  clinic_id: string;
  display_name: string;
  created_at: number;
}

interface SessionRow {
  id: string;
  clinic_id: string;
  doctor_id: string;
  patient_label: string;
  token_hash: string;
  lang: string;
  status: string;
  consent_version: string | null;
  consent_at: number | null;
  dictionary_version: string;
  template_version: string;
  stt_seconds_used: number | null;
  created_at: number;
  expires_at: number;
}

interface IntakeRow {
  session_id: string;
  transcript_mr: string;
  chief_complaint: string;
  answers_json: string;
  brief_text: string;
  translated: number;
  translation_label: string;
  patient_reported_disclaimer: string;
  used_tap_fallback: number;
  transcript_raw: string;
  transcript_norm: string;
  lang_detected: string | null;
  fields_json: string;
  chips_json: string;
  clean_mr: string;
  clean_source: string | null;
  checks_json: string;
  refine_model: string | null;
  refine_prompt_v: string | null;
  tokens_in: number;
  tokens_out: number;
  state: string;
  rev: number;
  retries: number;
  badge: string | null;
  confirm_decision: string | null;
  confirmed_at: number | null;
  edits_json: string;
  brief_en: string | null;
  translate_status: string;
  translate_provider: string | null;
  urgent_flags_json: string;
  created_at: number;
  updated_at: number;
}

interface RxVersionRow {
  session_id: string;
  version: number;
  idempotency_key: string;
  payload_hash: string;
  locked_at: number;
  locked_by: string;
  dictionary_version: string;
  template_version: string;
  acknowledged_warnings_json: string;
  amendment_reason: string | null;
  marathi_lines_json: string;
  dictation_raw: string | null;
  summary_400: string | null;
  summary_source: string | null;
}

interface RxItemRow {
  idx: number;
  drug_id: string;
  drug_name: string;
  strength: string;
  form: string;
  dose_per_intake: number;
  slots_json: string;
  food: string;
  days: number | null;
  prn: number;
  note: string | null;
}

interface TeachbackRow {
  session_id: string;
  version: number;
  item_idx: number;
  drug_name: string;
  attempt: number;
  answer_slots_json: string;
  answer_food: string | null;
  pass: number;
  wrong_fields_json: string;
  confidence: number;
  outcome: string;
  feedback_mr: string;
  needs_human: number;
  at: number;
}

const INTAKE_SELECT_COLUMNS = `
  session_id, transcript_mr, chief_complaint, answers_json, brief_text,
  translated, translation_label, patient_reported_disclaimer, used_tap_fallback,
  transcript_raw, transcript_norm, lang_detected, fields_json, chips_json,
  clean_mr, clean_source, checks_json, refine_model, refine_prompt_v,
  tokens_in, tokens_out, state, rev, retries, badge, confirm_decision,
  confirmed_at, edits_json, brief_en, translate_status, translate_provider,
  urgent_flags_json, created_at, updated_at
`;

const RX_VERSION_SELECT_COLUMNS = `
  session_id, version, idempotency_key, payload_hash, locked_at, locked_by,
  dictionary_version, template_version, acknowledged_warnings_json, amendment_reason,
  marathi_lines_json, dictation_raw, summary_400, summary_source
`;

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normalizeLang(raw: string): LangCode {
  if (raw === 'hi-IN' || raw === 'en-IN') return raw;
  return 'mr-IN';
}

function normalizeIntakeFields(rawJson: string): IntakeFields {
  const parsed = parseJson<Partial<IntakeFields>>(rawJson, {});
  return {
    complaint: parsed.complaint ?? null,
    duration_text: parsed.duration_text ?? null,
    duration_days: typeof parsed.duration_days === 'number' ? parsed.duration_days : null,
    severity: parsed.severity ?? null,
    associated: Array.isArray(parsed.associated) ? parsed.associated : [],
    negatives: Array.isArray(parsed.negatives) ? parsed.negatives : [],
    allergies: Array.isArray(parsed.allergies) ? parsed.allergies : [],
    current_meds: Array.isArray(parsed.current_meds) ? parsed.current_meds : [],
    other: parsed.other ?? null,
  };
}

function mapSessionRow(row: SessionRow): SessionRecord {
  return {
    sessionId: row.id,
    clinicId: row.clinic_id,
    doctorId: row.doctor_id,
    patientLabel: row.patient_label,
    tokenHash: row.token_hash,
    lang: normalizeLang(row.lang),
    status: row.status as SessionStatus,
    consentVersion: row.consent_version,
    consentAt: row.consent_at,
    dictionaryVersion: row.dictionary_version,
    templateVersion: row.template_version,
    sttSecondsUsed: row.stt_seconds_used ?? 0,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

function mapIntakeBriefRow(row: IntakeRow): ClinicalBriefRecord {
  const answers = parseJson<IntakeAnswersRecord>(row.answers_json, {
    duration: null,
    fever: 'unknown',
    allergy: null,
    currentMeds: null,
  });
  const fields = normalizeIntakeFields(row.fields_json);
  const chips = parseJson<IntakeChip[]>(row.chips_json, []);
  const urgentFlags = parseJson<UrgentFlag[]>(row.urgent_flags_json, []);

  return {
    sessionId: row.session_id,
    chiefComplaint: row.chief_complaint,
    duration: answers.duration ?? null,
    fever: answers.fever ?? 'unknown',
    allergy: answers.allergy ?? null,
    currentMeds: answers.currentMeds ?? null,
    transcriptMr: row.transcript_mr,
    briefText: row.brief_text,
    translated: row.translated === 1,
    translationLabel: row.translation_label,
    patientReportedDisclaimer: row.patient_reported_disclaimer,
    createdAt: row.created_at,
    state: row.state as IntakeState,
    rev: row.rev,
    retries: row.retries,
    badge: (row.badge as BriefBadge | null) ?? null,
    confirmDecision: (row.confirm_decision as ConfirmDecision | null) ?? null,
    confirmedAt: row.confirmed_at ?? null,
    langDetected: row.lang_detected ?? null,
    fields,
    chips,
    cleanMr: row.clean_mr,
    ...(row.clean_source ? { cleanSource: row.clean_source as RefineSource } : {}),
    briefEn: row.brief_en ?? null,
    translateStatus: row.translate_status as TranslateStatus,
    translateProvider: row.translate_provider ?? null,
    urgentFlags,
  };
}

function mapIntakeFunnelRow(row: IntakeRow): IntakeFunnelRecord {
  const fields = normalizeIntakeFields(row.fields_json);
  const chips = parseJson<IntakeChip[]>(row.chips_json, []);
  const checks = parseJson<RefineFidelityCheck>(row.checks_json, { pass: true, failures: [] });
  const edits = parseJson<IntakeEditAction[]>(row.edits_json, []);
  const urgentFlags = parseJson<UrgentFlag[]>(row.urgent_flags_json, []);

  return {
    sessionId: row.session_id,
    state: row.state as IntakeState,
    rev: row.rev,
    retries: row.retries,
    badge: (row.badge as BriefBadge | null) ?? null,
    confirmDecision: (row.confirm_decision as ConfirmDecision | null) ?? null,
    confirmedAt: row.confirmed_at ?? null,
    transcriptRaw: row.transcript_raw,
    transcriptNorm: row.transcript_norm,
    langDetected: row.lang_detected ?? null,
    fields,
    chips,
    cleanMr: row.clean_mr,
    cleanSource: (row.clean_source as RefineSource | null) ?? null,
    checks,
    refineModel: row.refine_model ?? null,
    refinePromptV: row.refine_prompt_v ?? null,
    tokensIn: row.tokens_in,
    tokensOut: row.tokens_out,
    edits,
    briefEn: row.brief_en ?? null,
    translateStatus: row.translate_status as TranslateStatus,
    translateProvider: row.translate_provider ?? null,
    urgentFlags,
    usedTapFallback: row.used_tap_fallback === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    brief: mapIntakeBriefRow(row),
  };
}

function mapRxItemRow(row: RxItemRow): RxItemRecord {
  return {
    idx: row.idx,
    drugId: row.drug_id,
    drugName: row.drug_name,
    strength: row.strength,
    form: row.form as MedForm,
    dosePerIntake: row.dose_per_intake,
    slots: parseJson<SlotCode[]>(row.slots_json, []),
    food: row.food as FoodRelation,
    days: row.days,
    prn: row.prn === 1,
    note: row.note,
  };
}

function mapTeachbackRow(row: TeachbackRow): TeachbackResultRecord {
  return {
    sessionId: row.session_id,
    version: row.version,
    itemIdx: row.item_idx,
    drugName: row.drug_name,
    attempt: row.attempt,
    answerSlots: parseJson<SlotCode[]>(row.answer_slots_json, []),
    answerFood: (row.answer_food as FoodRelation | null) ?? null,
    pass: row.pass === 1,
    wrongFields: parseJson<WrongField[]>(row.wrong_fields_json, []),
    confidence: row.confidence,
    outcome: row.outcome as TeachbackOutcome,
    feedbackMr: row.feedback_mr,
    needsHuman: row.needs_human === 1,
    at: row.at,
  };
}

function isUniqueConstraintError(err: unknown): boolean {
  return err instanceof Error && /unique constraint/i.test(err.message);
}

export class VaniDbRepo {
  constructor(private readonly db: D1DatabaseLike) {}

  async getClinicById(clinicId: string): Promise<ClinicRecord | null> {
    const row = await this.db
      .prepare('SELECT id, name, passcode_hash, retention_days, created_at FROM clinic WHERE id = ?')
      .bind(clinicId)
      .first<ClinicRow>();
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      passcodeHash: row.passcode_hash,
      retentionDays: row.retention_days,
      createdAt: row.created_at,
    };
  }

  async getDoctorById(doctorId: string): Promise<DoctorRecord | null> {
    const row = await this.db
      .prepare('SELECT id, clinic_id, display_name, created_at FROM doctor WHERE id = ?')
      .bind(doctorId)
      .first<DoctorRow>();
    if (!row) return null;
    return {
      id: row.id,
      clinicId: row.clinic_id,
      displayName: row.display_name,
      createdAt: row.created_at,
    };
  }

  async resolveDoctorForClinic(clinicId: string, doctorId?: string): Promise<DoctorRecord | null> {
    const row = doctorId
      ? await this.db
          .prepare('SELECT id, clinic_id, display_name, created_at FROM doctor WHERE id = ? AND clinic_id = ?')
          .bind(doctorId, clinicId)
          .first<DoctorRow>()
      : await this.db
          .prepare(
            'SELECT id, clinic_id, display_name, created_at FROM doctor WHERE clinic_id = ? ORDER BY created_at ASC, id ASC LIMIT 1'
          )
          .bind(clinicId)
          .first<DoctorRow>();
    if (!row) return null;
    return {
      id: row.id,
      clinicId: row.clinic_id,
      displayName: row.display_name,
      createdAt: row.created_at,
    };
  }

  async createSession(input: CreateSessionInput): Promise<SessionRecord> {
    const lang: LangCode = normalizeLang(input.lang ?? 'mr-IN');
    await this.db
      .prepare(
        `INSERT INTO session (
          id, clinic_id, doctor_id, patient_label, token_hash, lang, status,
          consent_version, consent_at, dictionary_version, template_version, stt_seconds_used, created_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'open', NULL, NULL, ?, ?, 0, ?, ?)`
      )
      .bind(
        input.sessionId,
        input.clinicId,
        input.doctorId,
        input.patientLabel,
        input.tokenHash,
        lang,
        input.dictionaryVersion,
        input.templateVersion,
        input.createdAt,
        input.expiresAt
      )
      .run();

    return {
      sessionId: input.sessionId,
      clinicId: input.clinicId,
      doctorId: input.doctorId,
      patientLabel: input.patientLabel,
      tokenHash: input.tokenHash,
      lang,
      status: 'open',
      consentVersion: null,
      consentAt: null,
      dictionaryVersion: input.dictionaryVersion,
      templateVersion: input.templateVersion,
      sttSecondsUsed: 0,
      createdAt: input.createdAt,
      expiresAt: input.expiresAt,
    };
  }

  async getSessionById(sessionId: string): Promise<SessionRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT id, clinic_id, doctor_id, patient_label, token_hash, lang, status,
                consent_version, consent_at, dictionary_version, template_version, stt_seconds_used, created_at, expires_at
         FROM session WHERE id = ?`
      )
      .bind(sessionId)
      .first<SessionRow>();
    return row ? mapSessionRow(row) : null;
  }

  async getSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT id, clinic_id, doctor_id, patient_label, token_hash, lang, status,
                consent_version, consent_at, dictionary_version, template_version, stt_seconds_used, created_at, expires_at
         FROM session WHERE token_hash = ?`
      )
      .bind(tokenHash)
      .first<SessionRow>();
    return row ? mapSessionRow(row) : null;
  }

  async addSttSecondsUsed(sessionId: string, seconds: number): Promise<number | null> {
    const delta = Math.max(0, seconds);
    const res = await this.db
      .prepare("UPDATE session SET stt_seconds_used = stt_seconds_used + ? WHERE id = ? AND status != 'closed'")
      .bind(delta, sessionId)
      .run();
    if ((res.meta.changes ?? 0) === 0) return null;
    const row = await this.db
      .prepare('SELECT stt_seconds_used FROM session WHERE id = ?')
      .bind(sessionId)
      .first<{ stt_seconds_used: number }>();
    return row?.stt_seconds_used ?? null;
  }

  async recordConsent(input: RecordConsentInput): Promise<{ sessionId: string; consentVersion: string; consentAt: number } | null> {
    const res = await this.db
      .prepare("UPDATE session SET consent_version = ?, consent_at = ? WHERE id = ? AND status != 'closed'")
      .bind(input.consentVersion, input.consentAt, input.sessionId)
      .run();
    if ((res.meta.changes ?? 0) === 0) return null;
    return {
      sessionId: input.sessionId,
      consentVersion: input.consentVersion,
      consentAt: input.consentAt,
    };
  }

  async deleteSession(sessionId: string): Promise<boolean> {
    const existing = await this.db.prepare('SELECT id FROM session WHERE id = ?').bind(sessionId).first<{ id: string }>();
    if (!existing) return false;

    await this.db.batch([
      this.db.prepare('DELETE FROM teachback WHERE session_id = ?').bind(sessionId),
      this.db.prepare('DELETE FROM rx_item WHERE session_id = ?').bind(sessionId),
      this.db.prepare('DELETE FROM rx_version WHERE session_id = ?').bind(sessionId),
      this.db.prepare('DELETE FROM intake WHERE session_id = ?').bind(sessionId),
      this.db.prepare('DELETE FROM audit WHERE session_id = ?').bind(sessionId),
      this.db.prepare('DELETE FROM session WHERE id = ?').bind(sessionId),
    ]);
    return true;
  }

  async upsertIntake(input: UpsertIntakeInput): Promise<ClinicalBriefRecord> {
    const answersJson = JSON.stringify(input.answers);
    const translateStatus: TranslateStatus = input.translated ? 'ready' : 'pending';
    await this.db
      .prepare(
        `INSERT INTO intake (
          session_id, transcript_mr, chief_complaint, answers_json, brief_text,
          translated, translation_label, patient_reported_disclaimer, used_tap_fallback,
          transcript_raw, transcript_norm, clean_mr, clean_source, state, rev, badge,
          translate_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'rules', 'delivered', 1, 'confirmed', ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET
          transcript_mr = excluded.transcript_mr,
          chief_complaint = excluded.chief_complaint,
          answers_json = excluded.answers_json,
          brief_text = excluded.brief_text,
          translated = excluded.translated,
          translation_label = excluded.translation_label,
          patient_reported_disclaimer = excluded.patient_reported_disclaimer,
          used_tap_fallback = excluded.used_tap_fallback,
          transcript_raw = excluded.transcript_raw,
          transcript_norm = excluded.transcript_norm,
          clean_mr = excluded.clean_mr,
          clean_source = excluded.clean_source,
          state = 'delivered',
          rev = intake.rev + 1,
          badge = 'confirmed',
          translate_status = excluded.translate_status,
          updated_at = excluded.updated_at`
      )
      .bind(
        input.sessionId,
        input.transcriptMr,
        input.chiefComplaint,
        answersJson,
        input.briefText,
        input.translated ? 1 : 0,
        input.translationLabel,
        input.patientReportedDisclaimer,
        input.usedTapFallback ? 1 : 0,
        input.transcriptMr,
        input.transcriptMr,
        input.transcriptMr,
        translateStatus,
        input.at,
        input.at
      )
      .run();

    const stored = await this.getIntake(input.sessionId);
    if (!stored) {
      throw new Error(`Failed to load intake for session ${input.sessionId}`);
    }
    return stored;
  }

  async saveRefinedIntake(input: SaveRefinedIntakeInput): Promise<IntakeFunnelRecord> {
    const existing = await this.getIntakeRecord(input.sessionId);
    const nextRev = input.rev ?? (existing ? existing.rev + 1 : 1);
    const nextRetries = input.retries ?? existing?.retries ?? 0;
    const state: IntakeState = input.state ?? 'awaiting_confirm';
    const chiefComplaint = input.chiefComplaint ?? input.fields.complaint ?? input.cleanMr;
    const answers: IntakeAnswersRecord = input.answers ?? {
      duration: input.fields.duration_text ?? null,
      fever: 'unknown',
      allergy: input.fields.allergies.length > 0 ? input.fields.allergies.join(', ') : null,
      currentMeds: input.fields.current_meds.length > 0 ? input.fields.current_meds.join(', ') : null,
    };
    const translateStatus: TranslateStatus = input.translateStatus ?? 'pending';

    await this.db
      .prepare(
        `INSERT INTO intake (
          session_id, transcript_mr, chief_complaint, answers_json, brief_text,
          translated, translation_label, patient_reported_disclaimer, used_tap_fallback,
          transcript_raw, transcript_norm, lang_detected, fields_json, chips_json,
          clean_mr, clean_source, checks_json, refine_model, refine_prompt_v,
          tokens_in, tokens_out, state, rev, retries, badge, confirm_decision,
          confirmed_at, edits_json, brief_en, translate_status, translate_provider,
          urgent_flags_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, '[]', NULL, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET
          transcript_mr = excluded.transcript_mr,
          chief_complaint = excluded.chief_complaint,
          answers_json = excluded.answers_json,
          brief_text = excluded.brief_text,
          translated = 0,
          translation_label = excluded.translation_label,
          patient_reported_disclaimer = excluded.patient_reported_disclaimer,
          used_tap_fallback = excluded.used_tap_fallback,
          transcript_raw = excluded.transcript_raw,
          transcript_norm = excluded.transcript_norm,
          lang_detected = excluded.lang_detected,
          fields_json = excluded.fields_json,
          chips_json = excluded.chips_json,
          clean_mr = excluded.clean_mr,
          clean_source = excluded.clean_source,
          checks_json = excluded.checks_json,
          refine_model = excluded.refine_model,
          refine_prompt_v = excluded.refine_prompt_v,
          tokens_in = excluded.tokens_in,
          tokens_out = excluded.tokens_out,
          state = excluded.state,
          rev = excluded.rev,
          retries = excluded.retries,
          badge = NULL,
          confirm_decision = NULL,
          confirmed_at = NULL,
          edits_json = '[]',
          brief_en = NULL,
          translate_status = excluded.translate_status,
          translate_provider = excluded.translate_provider,
          urgent_flags_json = excluded.urgent_flags_json,
          updated_at = excluded.updated_at`
      )
      .bind(
        input.sessionId,
        input.cleanMr || input.transcriptNorm,
        chiefComplaint,
        JSON.stringify(answers),
        input.briefText ?? input.cleanMr,
        input.translationLabel ?? 'English translation pending',
        input.patientReportedDisclaimer ?? 'Patient-reported, unverified. Machine brief — not a diagnosis.',
        input.usedTapFallback ? 1 : 0,
        input.transcriptRaw,
        input.transcriptNorm,
        input.langDetected ?? null,
        JSON.stringify(input.fields),
        JSON.stringify(input.chips),
        input.cleanMr,
        input.cleanSource,
        JSON.stringify(input.checks),
        input.refineModel ?? null,
        input.refinePromptV ?? null,
        input.tokensIn ?? 0,
        input.tokensOut ?? 0,
        state,
        nextRev,
        nextRetries,
        translateStatus,
        input.translateProvider ?? null,
        JSON.stringify(input.urgentFlags ?? []),
        input.at,
        input.at
      )
      .run();

    const stored = await this.getIntakeRecord(input.sessionId);
    if (!stored) {
      throw new Error(`Failed to load refined intake for session ${input.sessionId}`);
    }
    return stored;
  }

  async updateIntakeWithRevCheck(input: UpdateIntakeStateInput): Promise<UpdateIntakeStateOutcome> {
    const existing = await this.getIntakeRecord(input.sessionId);
    if (!existing) {
      return { outcome: 'not_found', detail: `Intake for session "${input.sessionId}" was not found.` };
    }

    const incomingEditsJson = JSON.stringify(input.edits ?? existing.edits);
    if (
      existing.rev === input.expectedRev + 1 &&
      input.confirmDecision != null &&
      existing.confirmDecision === input.confirmDecision &&
      JSON.stringify(existing.edits) === incomingEditsJson
    ) {
      return { outcome: 'replayed', intake: existing };
    }

    if (existing.rev !== input.expectedRev) {
      return {
        outcome: 'stale',
        code: 'INTAKE_STALE',
        expectedRev: input.expectedRev,
        currentRev: existing.rev,
        detail: `Stale intake revision for session "${input.sessionId}": expected rev ${input.expectedRev}, current rev ${existing.rev}.`,
      };
    }

    const nextCleanMr = input.cleanMr ?? existing.cleanMr;
    const nextFields = input.fields ?? existing.fields;
    const nextChips = input.chips ?? existing.chips;
    const nextUrgentFlags = input.urgentFlags ?? existing.urgentFlags;
    const nextRetries = input.retries ?? existing.retries;
    const nextBadge = input.badge !== undefined ? input.badge : existing.badge;
    const nextDecision = input.confirmDecision !== undefined ? input.confirmDecision : existing.confirmDecision;
    const nextConfirmedAt = input.confirmedAt !== undefined ? input.confirmedAt : existing.confirmedAt;
    const nextBriefEn = input.briefEn !== undefined ? input.briefEn : existing.briefEn;
    const nextTranslateStatus = input.translateStatus ?? existing.translateStatus;
    const nextTranslateProvider =
      input.translateProvider !== undefined ? input.translateProvider : existing.translateProvider;
    const nextChiefComplaint = input.chiefComplaint ?? existing.brief.chiefComplaint;
    const nextAnswersJson = input.answers
      ? JSON.stringify(input.answers)
      : JSON.stringify({
          duration: existing.brief.duration,
          fever: existing.brief.fever,
          allergy: existing.brief.allergy,
          currentMeds: existing.brief.currentMeds,
        });
    const nextBriefText = input.briefText ?? existing.brief.briefText;
    const nextTranslated = nextTranslateStatus === 'ready' ? 1 : 0;

    const res = await this.db
      .prepare(
        `UPDATE intake SET
          state = ?,
          rev = rev + 1,
          retries = ?,
          badge = ?,
          confirm_decision = ?,
          confirmed_at = ?,
          edits_json = ?,
          fields_json = ?,
          chips_json = ?,
          clean_mr = ?,
          transcript_mr = ?,
          chief_complaint = ?,
          answers_json = ?,
          brief_text = ?,
          brief_en = ?,
          translated = ?,
          translate_status = ?,
          translate_provider = ?,
          urgent_flags_json = ?,
          updated_at = ?
         WHERE session_id = ? AND rev = ?`
      )
      .bind(
        input.state,
        nextRetries,
        nextBadge,
        nextDecision,
        nextConfirmedAt,
        incomingEditsJson,
        JSON.stringify(nextFields),
        JSON.stringify(nextChips),
        nextCleanMr,
        nextCleanMr || existing.brief.transcriptMr,
        nextChiefComplaint,
        nextAnswersJson,
        nextBriefText,
        nextBriefEn,
        nextTranslated,
        nextTranslateStatus,
        nextTranslateProvider,
        JSON.stringify(nextUrgentFlags),
        input.at,
        input.sessionId,
        input.expectedRev
      )
      .run();

    if ((res.meta.changes ?? 0) === 0) {
      const latest = await this.getIntakeRecord(input.sessionId);
      if (!latest) {
        return { outcome: 'not_found', detail: `Intake for session "${input.sessionId}" was not found.` };
      }
      if (
        latest.rev === input.expectedRev + 1 &&
        input.confirmDecision != null &&
        latest.confirmDecision === input.confirmDecision &&
        JSON.stringify(latest.edits) === incomingEditsJson
      ) {
        return { outcome: 'replayed', intake: latest };
      }
      return {
        outcome: 'stale',
        code: 'INTAKE_STALE',
        expectedRev: input.expectedRev,
        currentRev: latest.rev,
        detail: `Stale intake revision for session "${input.sessionId}": expected rev ${input.expectedRev}, current rev ${latest.rev}.`,
      };
    }

    const updated = await this.getIntakeRecord(input.sessionId);
    if (!updated) {
      return { outcome: 'not_found', detail: `Intake for session "${input.sessionId}" was not found.` };
    }
    return { outcome: 'updated', intake: updated };
  }

  async updateIntakeTranslation(input: UpdateIntakeTranslationInput): Promise<IntakeFunnelRecord | null> {
    const translated = input.translateStatus === 'ready' ? 1 : 0;
    const res = await this.db
      .prepare(
        `UPDATE intake SET
          brief_en = ?,
          translate_status = ?,
          translate_provider = ?,
          translated = ?,
          translation_label = COALESCE(?, translation_label),
          brief_text = COALESCE(?, brief_text),
          updated_at = ?
         WHERE session_id = ?`
      )
      .bind(
        input.briefEn,
        input.translateStatus,
        input.translateProvider,
        translated,
        input.translationLabel ?? null,
        input.briefText ?? null,
        input.at,
        input.sessionId
      )
      .run();

    if ((res.meta.changes ?? 0) === 0) return null;
    return this.getIntakeRecord(input.sessionId);
  }

  async getIntake(sessionId: string): Promise<ClinicalBriefRecord | null> {
    const row = await this.db
      .prepare(`SELECT ${INTAKE_SELECT_COLUMNS} FROM intake WHERE session_id = ?`)
      .bind(sessionId)
      .first<IntakeRow>();
    return row ? mapIntakeBriefRow(row) : null;
  }

  async getIntakeRecord(sessionId: string): Promise<IntakeFunnelRecord | null> {
    const row = await this.db
      .prepare(`SELECT ${INTAKE_SELECT_COLUMNS} FROM intake WHERE session_id = ?`)
      .bind(sessionId)
      .first<IntakeRow>();
    return row ? mapIntakeFunnelRow(row) : null;
  }

  async getRawIntakeTranscript(
    sessionId: string,
    actorId: string,
    actorRole: ActorRole = 'doctor',
    at = Math.floor(Date.now() / 1000)
  ): Promise<RawIntakeTranscriptRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT i.session_id, i.transcript_raw, i.transcript_norm, i.lang_detected, s.clinic_id
         FROM intake i
         INNER JOIN session s ON s.id = i.session_id
         WHERE i.session_id = ?`
      )
      .bind(sessionId)
      .first<{
        session_id: string;
        transcript_raw: string;
        transcript_norm: string;
        lang_detected: string | null;
        clinic_id: string;
      }>();
    if (!row) return null;

    await this.writeAudit({
      clinicId: row.clinic_id,
      sessionId,
      actorRole,
      actorId,
      event: 'intake.original_access',
      at,
      meta: { auditedAt: at },
    });

    return {
      sessionId: row.session_id,
      transcriptRaw: row.transcript_raw,
      transcriptNorm: row.transcript_norm,
      langDetected: row.lang_detected ?? null,
      auditedAt: at,
    };
  }

  async lockPrescriptionVersion(input: LockPrescriptionInput): Promise<LockPrescriptionOutcome> {
    const session = await this.getSessionById(input.sessionId);
    if (!session) {
      return { outcome: 'not_found', detail: `Session ${input.sessionId} not found.` };
    }
    if (session.status === 'closed') {
      return { outcome: 'invalid_state', detail: `Session ${input.sessionId} is closed.` };
    }

    const dictationRaw = input.dictationRaw ?? null;
    const summary400 = input.summary400 ?? null;
    const summarySource = input.summarySource ?? null;

    const payloadHash = await sha256Hex(
      JSON.stringify({
        dictionaryVersion: input.dictionaryVersion,
        templateVersion: input.templateVersion,
        acknowledgedWarnings: input.acknowledgedWarnings,
        amendmentReason: input.amendmentReason,
        items: input.items,
        marathiLines: input.marathiLines,
        ...(dictationRaw !== null ? { dictationRaw } : {}),
        ...(summary400 !== null ? { summary400 } : {}),
        ...(summarySource !== null ? { summarySource } : {}),
      })
    );

    const existing = await this.findRxByIdempotency(input.sessionId, input.idempotencyKey);
    if (existing) {
      return existing.payloadHash === payloadHash
        ? { outcome: 'replayed', rx: existing.rx }
        : { outcome: 'idempotency_conflict', detail: 'Idempotency-Key reused with a different prescription payload.' };
    }

    const ackJson = JSON.stringify(input.acknowledgedWarnings);
    const linesJson = JSON.stringify(input.marathiLines);

    for (let attempt = 0; attempt < 3; attempt++) {
      const maxRow = await this.db
        .prepare('SELECT COALESCE(MAX(version), 0) AS max_ver FROM rx_version WHERE session_id = ?')
        .bind(input.sessionId)
        .first<{ max_ver: number }>();
      const nextVersion = (maxRow?.max_ver ?? 0) + 1;

      const statements = [
        this.db
          .prepare(
            `INSERT INTO rx_version (
              session_id, version, idempotency_key, payload_hash, locked_at, locked_by,
              dictionary_version, template_version, acknowledged_warnings_json,
              amendment_reason, trigger_source, marathi_lines_json,
              dictation_raw, summary_400, summary_source
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            input.sessionId,
            nextVersion,
            input.idempotencyKey,
            payloadHash,
            input.lockedAt,
            input.lockedBy,
            input.dictionaryVersion,
            input.templateVersion,
            ackJson,
            input.amendmentReason,
            input.triggerSource,
            linesJson,
            dictationRaw,
            summary400,
            summarySource
          ),
        ...input.items.map((item) =>
          this.db
            .prepare(
              `INSERT INTO rx_item (
                session_id, version, idx, drug_id, drug_name, strength, form,
                dose_per_intake, slots_json, food, days, prn, note
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              input.sessionId,
              nextVersion,
              item.idx,
              item.drugId,
              item.drugName,
              item.strength,
              item.form,
              item.dosePerIntake,
              JSON.stringify(item.slots),
              item.food,
              item.days,
              item.prn ? 1 : 0,
              item.note
            )
        ),
        this.db.prepare("UPDATE session SET status = 'locked' WHERE id = ? AND status != 'closed'").bind(input.sessionId),
      ];

      try {
        await this.db.batch(statements);
        const rx = await this.getRxVersion(input.sessionId, nextVersion);
        if (!rx) {
          throw new Error(`Locked Rx v${nextVersion} missing after commit for session ${input.sessionId}`);
        }
        return { outcome: 'locked', rx };
      } catch (err) {
        if (!isUniqueConstraintError(err)) throw err;
        const raced = await this.findRxByIdempotency(input.sessionId, input.idempotencyKey);
        if (raced) {
          return raced.payloadHash === payloadHash
            ? { outcome: 'replayed', rx: raced.rx }
            : { outcome: 'idempotency_conflict', detail: 'Idempotency-Key reused with a different prescription payload.' };
        }
      }
    }

    return { outcome: 'invalid_state', detail: 'Concurrent prescription lock conflict; retry request.' };
  }

  private async findRxByIdempotency(
    sessionId: string,
    idempotencyKey: string
  ): Promise<{ payloadHash: string; rx: PrescriptionVersionRecord } | null> {
    const row = await this.db
      .prepare(`SELECT ${RX_VERSION_SELECT_COLUMNS} FROM rx_version WHERE session_id = ? AND idempotency_key = ?`)
      .bind(sessionId, idempotencyKey)
      .first<RxVersionRow>();
    if (!row) return null;
    const rx = await this.hydrateRxVersion(row);
    return { payloadHash: row.payload_hash, rx };
  }

  private async hydrateRxVersion(row: RxVersionRow): Promise<PrescriptionVersionRecord> {
    const itemsRes = await this.db
      .prepare(
        `SELECT idx, drug_id, drug_name, strength, form, dose_per_intake, slots_json, food, days, prn, note
         FROM rx_item WHERE session_id = ? AND version = ? ORDER BY idx ASC`
      )
      .bind(row.session_id, row.version)
      .all<RxItemRow>();

    return {
      sessionId: row.session_id,
      version: row.version,
      lockedAt: row.locked_at,
      lockedBy: row.locked_by,
      dictionaryVersion: row.dictionary_version,
      templateVersion: row.template_version,
      acknowledgedWarnings: parseJson<string[]>(row.acknowledged_warnings_json, []),
      amendmentReason: row.amendment_reason,
      items: itemsRes.results.map(mapRxItemRow),
      marathiLines: parseJson<MarathiLineRecord[]>(row.marathi_lines_json, []),
      ...(row.summary_400 != null ? { summary400: row.summary_400 } : {}),
      ...(row.summary_source === 'deterministic' ? { summarySource: 'deterministic' as const } : {}),
      ...(row.dictation_raw != null ? { dictationRaw: row.dictation_raw } : {}),
    };
  }

  async getRxVersion(sessionId: string, version: number): Promise<PrescriptionVersionRecord | null> {
    const row = await this.db
      .prepare(`SELECT ${RX_VERSION_SELECT_COLUMNS} FROM rx_version WHERE session_id = ? AND version = ?`)
      .bind(sessionId, version)
      .first<RxVersionRow>();
    return row ? this.hydrateRxVersion(row) : null;
  }

  async getLatestRx(sessionId: string): Promise<PrescriptionVersionRecord | null> {
    const row = await this.db
      .prepare(`SELECT ${RX_VERSION_SELECT_COLUMNS} FROM rx_version WHERE session_id = ? ORDER BY version DESC LIMIT 1`)
      .bind(sessionId)
      .first<RxVersionRow>();
    return row ? this.hydrateRxVersion(row) : null;
  }

  async getTeachbackAttempts(sessionId: string, version: number, itemIdx: number): Promise<TeachbackResultRecord[]> {
    const res = await this.db
      .prepare(
        `SELECT session_id, version, item_idx, drug_name, attempt, answer_slots_json, answer_food,
                pass, wrong_fields_json, confidence, outcome, feedback_mr, needs_human, at
         FROM teachback WHERE session_id = ? AND version = ? AND item_idx = ? ORDER BY attempt ASC`
      )
      .bind(sessionId, version, itemIdx)
      .all<TeachbackRow>();
    return res.results.map(mapTeachbackRow);
  }

  async recordTeachbackAttempt(input: RecordTeachbackInput): Promise<TeachbackResultRecord> {
    let attempt = input.attempt;
    if (attempt === undefined) {
      const row = await this.db
        .prepare('SELECT COALESCE(MAX(attempt), 0) AS max_att FROM teachback WHERE session_id = ? AND version = ? AND item_idx = ?')
        .bind(input.sessionId, input.version, input.itemIdx)
        .first<{ max_att: number }>();
      attempt = (row?.max_att ?? 0) + 1;
    }

    await this.db
      .prepare(
        `INSERT INTO teachback (
          session_id, version, item_idx, drug_name, attempt, answer_slots_json, answer_food,
          pass, wrong_fields_json, confidence, outcome, feedback_mr, needs_human, at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        input.sessionId,
        input.version,
        input.itemIdx,
        input.drugName,
        attempt,
        JSON.stringify(input.answerSlots),
        input.answerFood,
        input.pass ? 1 : 0,
        JSON.stringify(input.wrongFields),
        input.confidence,
        input.outcome,
        input.feedbackMr,
        input.needsHuman ? 1 : 0,
        input.at
      )
      .run();

    return {
      sessionId: input.sessionId,
      version: input.version,
      itemIdx: input.itemIdx,
      drugName: input.drugName,
      attempt,
      answerSlots: input.answerSlots,
      answerFood: input.answerFood,
      pass: input.pass,
      wrongFields: input.wrongFields,
      confidence: input.confidence,
      outcome: input.outcome,
      feedbackMr: input.feedbackMr,
      needsHuman: input.needsHuman,
      at: input.at,
    };
  }

  async getSessionSnapshot(sessionId: string): Promise<SessionSnapshotRecord | null> {
    const session = await this.getSessionById(sessionId);
    if (!session) return null;

    const [intakeRecord, latestRx] = await Promise.all([
      this.getIntakeRecord(sessionId),
      this.getLatestRx(sessionId),
    ]);

    let teachbackResults: TeachbackResultRecord[] = [];
    if (latestRx) {
      const tbRes = await this.db
        .prepare(
          `SELECT session_id, version, item_idx, drug_name, attempt, answer_slots_json, answer_food,
                  pass, wrong_fields_json, confidence, outcome, feedback_mr, needs_human, at
           FROM teachback WHERE session_id = ? AND version = ? ORDER BY item_idx ASC, attempt ASC`
        )
        .bind(sessionId, latestRx.version)
        .all<TeachbackRow>();
      teachbackResults = tbRes.results.map(mapTeachbackRow);
    }

    return {
      sessionId: session.sessionId,
      clinicId: session.clinicId,
      doctorId: session.doctorId,
      patientLabel: session.patientLabel,
      lang: session.lang,
      status: session.status,
      consentVersion: session.consentVersion,
      consentAt: session.consentAt,
      dictionaryVersion: session.dictionaryVersion,
      templateVersion: session.templateVersion,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      brief: intakeRecord && intakeRecord.state === 'delivered' ? intakeRecord.brief : null,
      latestRx,
      teachbackResults,
      intakeState: intakeRecord?.state ?? null,
      intakeRev: intakeRecord?.rev ?? 0,
      sttSecondsUsed: session.sttSecondsUsed ?? 0,
    };
  }

  async getDashboardStats(clinicId: string): Promise<DashboardStatsRecord> {
    const countsRow = await this.db
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM session WHERE clinic_id = ?) AS visits,
          (SELECT COUNT(DISTINCT r.session_id) FROM rx_version r INNER JOIN session s ON s.id = r.session_id WHERE s.clinic_id = ?) AS locked_rx`
      )
      .bind(clinicId, clinicId)
      .first<{ visits: number; locked_rx: number }>();

    const tbRow = await this.db
      .prepare(
        `WITH latest_tb AS (
          SELECT
            t.session_id,
            t.version,
            t.item_idx,
            t.outcome,
            t.needs_human,
            ROW_NUMBER() OVER (PARTITION BY t.session_id, t.version, t.item_idx ORDER BY t.attempt DESC) AS rn
          FROM teachback t
          INNER JOIN session s ON s.id = t.session_id
          WHERE s.clinic_id = ?
        )
        SELECT
          COUNT(*) AS total_items,
          COALESCE(SUM(CASE WHEN outcome = 'pass' THEN 1 ELSE 0 END), 0) AS pass_first_try,
          COALESCE(SUM(CASE WHEN outcome = 'pass_after_replay' THEN 1 ELSE 0 END), 0) AS pass_after_replay,
          COALESCE(SUM(CASE WHEN outcome = 'needs_human' OR needs_human = 1 THEN 1 ELSE 0 END), 0) AS flagged
        FROM latest_tb
        WHERE rn = 1`
      )
      .bind(clinicId)
      .first<{ total_items: number; pass_first_try: number; pass_after_replay: number; flagged: number }>();

    const sessionsRes = await this.db
      .prepare(
        `SELECT
          s.id AS session_id,
          s.patient_label,
          s.status,
          COALESCE((SELECT MAX(r.version) FROM rx_version r WHERE r.session_id = s.id), 0) AS rx_version,
          COALESCE((
            SELECT COUNT(*) FROM (
              SELECT t.outcome, t.needs_human,
                ROW_NUMBER() OVER (PARTITION BY t.version, t.item_idx ORDER BY t.attempt DESC) AS rn
              FROM teachback t
              WHERE t.session_id = s.id
                AND t.version = COALESCE((SELECT MAX(r2.version) FROM rx_version r2 WHERE r2.session_id = s.id), 0)
            ) sub WHERE sub.rn = 1 AND (sub.outcome = 'needs_human' OR sub.needs_human = 1)
          ), 0) AS flagged_count,
          s.created_at,
          i.badge AS intake_badge,
          i.urgent_flags_json AS urgent_flags_json
        FROM session s
        LEFT JOIN intake i ON i.session_id = s.id
        WHERE s.clinic_id = ?
        ORDER BY s.created_at DESC
        LIMIT 100`
      )
      .bind(clinicId)
      .all<{
        session_id: string;
        patient_label: string;
        status: string;
        rx_version: number;
        flagged_count: number;
        created_at: number;
        intake_badge: string | null;
        urgent_flags_json: string | null;
      }>();

    const totalItems = tbRow?.total_items ?? 0;
    const passFirstTry = tbRow?.pass_first_try ?? 0;
    const passAfterReplay = tbRow?.pass_after_replay ?? 0;
    const flagged = tbRow?.flagged ?? 0;
    const passRate = totalItems > 0 ? Number(((passFirstTry + passAfterReplay) / totalItems).toFixed(4)) : 0;

    return {
      clinicId,
      visits: countsRow?.visits ?? 0,
      lockedPrescriptions: countsRow?.locked_rx ?? 0,
      teachback: {
        totalItems,
        passFirstTry,
        passAfterReplay,
        flagged,
        passRate,
      },
      sessions: sessionsRes.results.map((r) => {
        const urgentFlags = r.urgent_flags_json ? parseJson<UrgentFlag[]>(r.urgent_flags_json, []) : [];
        return {
          sessionId: r.session_id,
          patientLabel: r.patient_label,
          status: r.status,
          rxVersion: r.rx_version,
          flaggedCount: r.flagged_count,
          createdAt: r.created_at,
          intakeBadge: r.intake_badge ?? null,
          urgentFlagCount: urgentFlags.length,
        };
      }),
    };
  }

  async writeAudit(input: WriteAuditInput): Promise<void> {
    const actorRole: ActorRole | null = input.actorRole ?? null;
    await this.db
      .prepare(
        `INSERT INTO audit (clinic_id, session_id, actor_role, actor_id, event, reason_code, at, meta_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        input.clinicId ?? null,
        input.sessionId ?? null,
        actorRole,
        input.actorId ?? null,
        input.event,
        input.reasonCode ?? null,
        input.at,
        input.meta ? JSON.stringify(input.meta) : null
      )
      .run();
  }

  async purgeExpiredSessions(cutoffEpochSec: number): Promise<PurgeResult> {
    const expired = await this.db
      .prepare('SELECT id FROM session WHERE expires_at <= ?')
      .bind(cutoffEpochSec)
      .all<{ id: string }>();
    if (expired.results.length === 0) {
      return { purgedSessions: 0, deletedSessionIds: [] };
    }

    const deletedSessionIds = expired.results.map((r) => r.id);
    await this.db.batch([
      this.db
        .prepare('DELETE FROM teachback WHERE session_id IN (SELECT id FROM session WHERE expires_at <= ?)')
        .bind(cutoffEpochSec),
      this.db
        .prepare('DELETE FROM rx_item WHERE session_id IN (SELECT id FROM session WHERE expires_at <= ?)')
        .bind(cutoffEpochSec),
      this.db
        .prepare('DELETE FROM rx_version WHERE session_id IN (SELECT id FROM session WHERE expires_at <= ?)')
        .bind(cutoffEpochSec),
      this.db
        .prepare('DELETE FROM intake WHERE session_id IN (SELECT id FROM session WHERE expires_at <= ?)')
        .bind(cutoffEpochSec),
      this.db
        .prepare('DELETE FROM audit WHERE session_id IN (SELECT id FROM session WHERE expires_at <= ?)')
        .bind(cutoffEpochSec),
      this.db.prepare('DELETE FROM session WHERE expires_at <= ?').bind(cutoffEpochSec),
      this.db
        .prepare(
          `INSERT INTO audit (clinic_id, session_id, actor_role, actor_id, event, reason_code, at, meta_json)
           VALUES (NULL, NULL, 'system', 'retention-cron', 'session.purged', NULL, ?, ?)`
        )
        .bind(cutoffEpochSec, JSON.stringify({ purgedSessions: deletedSessionIds.length })),
    ]);

    return {
      purgedSessions: deletedSessionIds.length,
      deletedSessionIds,
    };
  }
}
