// purpose: Kind-based /v1/tts synthesis route with abuse guard, per-session rate limit, and /v1/tts/audio/:key R2 streaming.
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { EXAMPLE_RESPONSES, LangCodeSchema, ShortLangCodeSchema, type LangCode } from '@vani/schema';
import {
  composePrescriptionSentence,
  composeTeachbackQuestion,
  getTemplateLibrary,
} from '@vani/templates';
import { countTraceGraphemes, isDebugTraceEnabled, recordSessionTrace } from '../debug/index.js';
import { requireAuth, sha256Hex } from '../middleware/auth.js';
import type { AppEnv, Env } from '../middleware/context.js';
import { ApiError } from '../middleware/error.js';
import { createProviders } from '../providers.js';
import { loadAuthorizedSession, parsePositiveNumber } from './utils.js';

export const ttsRoutes = new Hono<AppEnv>();

const DEFAULT_TTS_RATE_LIMIT_MAX = 60;
const DEFAULT_TTS_RATE_LIMIT_WINDOW_S = 600;
const CACHE_KEY_RE = /^[a-f0-9]{64}\.(mp3|ogg|wav)$/;

const ALLOWED_PROMPT_IDS = [
  'consent',
  'q_duration',
  'q_fever',
  'q_allergy',
  'q_meds',
  'affirmation_pass',
  'affirmation_retry',
  'affirmation_retry_once',
  'affirmation_needs_human',
  'teachback_pass',
  'teachback_retry',
  'teachback_needs_human',
] as const;

type AllowedPromptId = (typeof ALLOWED_PROMPT_IDS)[number];

const TtsRxItemBodySchema = z
  .object({
    kind: z.literal('rx_item'),
    sessionId: z.string().min(1).max(128),
    itemIndex: z.number().int().nonnegative(),
    lang: z.union([LangCodeSchema, ShortLangCodeSchema]).optional(),
    purpose: z.enum(['instruction', 'teachback']).default('instruction'),
    voice: z.string().min(1).max(100).optional(),
  })
  .strict();

const TtsPromptBodySchema = z
  .object({
    kind: z.literal('prompt'),
    promptId: z.enum(ALLOWED_PROMPT_IDS),
    lang: z.union([LangCodeSchema, ShortLangCodeSchema]).optional(),
    voice: z.string().min(1).max(100).optional(),
  })
  .strict();

const TtsAbuseGuardedRequestSchema = z.discriminatedUnion('kind', [
  TtsRxItemBodySchema,
  TtsPromptBodySchema,
]);

interface R2AudioObjectLike {
  body: ReadableStream<Uint8Array> | Uint8Array | ArrayBuffer;
  httpMetadata?: {
    contentType?: string;
  };
}

interface R2AudioBucketLike {
  get(key: string): Promise<R2AudioObjectLike | null>;
}

type TtsRouteEnv = Env & {
  GOOGLE_TTS_API_KEY?: string;
  TTS_CACHE?: R2AudioBucketLike;
  TTS_RATE_LIMIT_MAX?: string;
  TTS_RATE_LIMIT_WINDOW_S?: string;
};

interface RateLimitBucket {
  count: number;
  resetAtMs: number;
}

const sessionRateLimits = new Map<string, RateLimitBucket>();

export function resetTtsRateLimitsForTest(): void {
  sessionRateLimits.clear();
}

function normalizeLangCode(lang: LangCode | 'mr' | 'hi' | 'en' | undefined): LangCode {
  if (!lang || lang === 'mr' || lang === 'mr-IN') return 'mr-IN';
  if (lang === 'hi' || lang === 'hi-IN') return 'hi-IN';
  return 'en-IN';
}

function resolveWhitelistedPromptText(promptId: AllowedPromptId, lang: LangCode): string {
  const lib = getTemplateLibrary(lang);
  switch (promptId) {
    case 'consent':
      return lib.consentText;
    case 'q_duration':
    case 'q_fever':
    case 'q_allergy':
    case 'q_meds': {
      const q = lib.followupQuestions.find((item) => item.id === promptId);
      if (!q) {
        throw new ApiError({
          code: 'NOT_FOUND',
          title: 'Prompt Not Found',
          detail: `Prompt "${promptId}" was not found for ${lang}.`,
        });
      }
      return q.marathi;
    }
    case 'affirmation_pass':
    case 'teachback_pass':
      return lib.affirmations.pass;
    case 'affirmation_retry':
    case 'affirmation_retry_once':
    case 'teachback_retry':
      return lib.affirmations.retryOnce;
    case 'affirmation_needs_human':
    case 'teachback_needs_human':
      return lib.affirmations.needsHuman;
  }
}

function ttsProblemResponse(
  c: Context<AppEnv>,
  params: {
    status: number;
    code: string;
    title: string;
    detail: string;
    retryAfter?: number | string | null;
    errors?: Array<{ field?: string; code?: string; message: string }>;
  }
): Response {
  const headers: Record<string, string> = {
    'Content-Type': 'application/problem+json',
  };
  if (params.retryAfter !== undefined && params.retryAfter !== null) {
    const val =
      typeof params.retryAfter === 'number'
        ? String(Math.max(0, Math.ceil(params.retryAfter)))
        : params.retryAfter.trim();
    if (val.length > 0) {
      headers['Retry-After'] = val;
    }
  }
  return new Response(
    JSON.stringify({
      type: `https://vani.health/errors/${params.code}`,
      title: params.title,
      status: params.status,
      detail: params.detail,
      code: params.code,
      instance: c.req.path,
      ...(params.errors ? { errors: params.errors } : {}),
    }),
    {
      status: params.status,
      headers,
    }
  );
}

function checkRateLimit(key: string, maxRequests: number, windowSeconds: number): number | null {
  const now = Date.now();
  if (sessionRateLimits.size > 1000) {
    for (const [k, entry] of sessionRateLimits.entries()) {
      if (entry.resetAtMs <= now) {
        sessionRateLimits.delete(k);
      }
    }
  }

  const existing = sessionRateLimits.get(key);
  if (!existing || existing.resetAtMs <= now) {
    sessionRateLimits.set(key, {
      count: 1,
      resetAtMs: now + windowSeconds * 1000,
    });
    return null;
  }

  if (existing.count >= maxRequests) {
    return Math.max(1, Math.ceil((existing.resetAtMs - now) / 1000));
  }

  existing.count += 1;
  return null;
}

function contentTypeFromKey(key: string): string {
  if (key.endsWith('.ogg')) return 'audio/ogg';
  if (key.endsWith('.wav')) return 'audio/wav';
  return 'audio/mpeg';
}

const runDoctorOrPatientAuth = requireAuth(['doctor', 'patient']);

ttsRoutes.post('/tts', async (c) => {
  const env = c.env as TtsRouteEnv | undefined;
  if (env?.TTS_ENABLED !== 'true') {
    return new Response(JSON.stringify(EXAMPLE_RESPONSES.ttsNotIntegrated), {
      status: 501,
      headers: {
        'Content-Type': 'application/problem+json',
      },
    });
  }

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    throw new ApiError({
      code: 'VALIDATION_ERROR',
      title: 'Invalid JSON',
      detail: 'Request body must be valid JSON.',
    });
  }

  if (rawBody !== null && typeof rawBody === 'object' && !Array.isArray(rawBody) && 'text' in rawBody) {
    return ttsProblemResponse(c, {
      status: 422,
      code: 'TTS_TEXT_NOT_ALLOWED',
      title: 'Arbitrary TTS Text Not Allowed',
      detail:
        'Arbitrary text synthesis is prohibited. Supply kind="rx_item" or kind="prompt" with server-owned IDs.',
    });
  }

  const parsed = TtsAbuseGuardedRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new ApiError({
      code: 'VALIDATION_ERROR',
      title: 'Validation Failed',
      detail: 'Request body failed TTS schema validation.',
      errors: parsed.error.issues.map((issue) => ({
        field: issue.path.length > 0 ? issue.path.join('.') : undefined,
        code: issue.code,
        message: issue.message,
      })),
    });
  }

  const body = parsed.data;
  let sentence: string;
  let lang: LangCode;
  let templateVersion: string;
  let rateLimitKey: string;
  let traceSessionId: string | null = null;
  let traceClinicId: string | null = null;

  if (body.kind === 'rx_item') {
    await runDoctorOrPatientAuth(c, async () => undefined);
    const { repo, session } = await loadAuthorizedSession(c, body.sessionId, {
      allowClosed: true,
    });
    traceSessionId = body.sessionId;
    traceClinicId = session.clinicId;
    const rx = await repo.getLatestRx(body.sessionId);
    if (!rx) {
      throw new ApiError({
        code: 'NOT_FOUND',
        title: 'Prescription Not Found',
        detail: `No locked prescription exists for session "${body.sessionId}".`,
      });
    }
    const item = rx.items.find((entry) => entry.idx === body.itemIndex);
    if (!item) {
      throw new ApiError({
        code: 'NOT_FOUND',
        title: 'Prescription Item Not Found',
        detail: `Locked prescription item ${body.itemIndex} was not found.`,
      });
    }

    lang = normalizeLangCode(body.lang ?? session.lang);
    sentence =
      body.purpose === 'teachback'
        ? composeTeachbackQuestion(item, lang)
        : composePrescriptionSentence(item, lang);
    templateVersion = rx.templateVersion || getTemplateLibrary(lang).version;
    rateLimitKey = `session:${body.sessionId}`;
  } else {
    if (c.req.header('Authorization') || c.req.header('X-Session-Token')) {
      await runDoctorOrPatientAuth(c, async () => undefined);
    }
    const auth = c.get('auth');
    traceSessionId = c.req.query('sessionId')?.trim() || null;
    if (auth?.role === 'doctor') {
      traceClinicId = auth.clinicId;
    }
    lang = normalizeLangCode(body.lang ?? 'mr-IN');
    sentence = resolveWhitelistedPromptText(body.promptId, lang);
    templateVersion = getTemplateLibrary(lang).version;
    if (auth?.role === 'patient') {
      rateLimitKey = `patient:${auth.tokenHash}`;
    } else if (auth?.role === 'doctor') {
      rateLimitKey = `doctor:${auth.clinicId}:${auth.doctorId}`;
    } else {
      const clientIp =
        c.req.header('CF-Connecting-IP') ?? c.req.header('X-Forwarded-For') ?? 'anonymous';
      rateLimitKey = `prompt:${clientIp}`;
    }
  }

  const maxRequests = parsePositiveNumber(env?.TTS_RATE_LIMIT_MAX, DEFAULT_TTS_RATE_LIMIT_MAX);
  const windowSeconds = parsePositiveNumber(
    env?.TTS_RATE_LIMIT_WINDOW_S,
    DEFAULT_TTS_RATE_LIMIT_WINDOW_S
  );
  const retryAfter = checkRateLimit(rateLimitKey, maxRequests, windowSeconds);
  if (retryAfter !== null) {
    return ttsProblemResponse(c, {
      status: 429,
      code: 'TTS_QUOTA',
      title: 'TTS Rate Limit Exceeded',
      detail: 'Too many TTS synthesis requests for this session. Retry shortly.',
      retryAfter,
    });
  }

  if (!env?.GOOGLE_TTS_API_KEY?.trim()) {
    return ttsProblemResponse(c, {
      status: 503,
      code: 'TTS_NOT_CONFIGURED',
      title: 'TTS Not Configured',
      detail: 'TTS provider credentials are not configured.',
    });
  }

  try {
    const providers = createProviders(env);
    const tts = providers.tts as {
      synthesize(
        text: string,
        options?: { voice?: string; languageCode?: string; templateVersion?: string }
      ): Promise<{ audioUrl: string; cached?: boolean; voice?: string; cacheKey?: string }>;
    };
    const result = await tts.synthesize(sentence, {
      voice: body.voice,
      languageCode: lang,
      templateVersion,
    });

    const cached = Boolean(result.cached);
    if (isDebugTraceEnabled(env) && traceSessionId) {
      let audioBytes: number | null = null;
      const cacheKey = result.cacheKey ?? result.audioUrl.split('/').pop();
      const bucketWithHead = env?.TTS_CACHE as
        | { head?: (key: string) => Promise<{ size?: number } | null> }
        | undefined;
      if (cacheKey && typeof bucketWithHead?.head === 'function') {
        try {
          const headMeta = await bucketWithHead.head(cacheKey);
          if (headMeta && typeof headMeta.size === 'number' && Number.isFinite(headMeta.size)) {
            audioBytes = headMeta.size;
          }
        } catch {
          // Ignore optional head probe failure in dev trace.
        }
      }
      const durationEstimateSec =
        audioBytes !== null ? Number((audioBytes / 4000).toFixed(2)) : null;
      const textSha256 = await sha256Hex(sentence);
      recordSessionTrace(
        env,
        traceSessionId,
        {
          stage: 'tts',
          ts: Math.floor(Date.now() / 1000),
          status: 'ok',
          kind: body.kind,
          promptId: body.kind === 'prompt' ? body.promptId : null,
          itemIndex: body.kind === 'rx_item' ? body.itemIndex : null,
          purpose: body.kind === 'rx_item' ? body.purpose : null,
          textSha256,
          graphemeLength: countTraceGraphemes(sentence),
          voice: result.voice ?? body.voice ?? null,
          cacheStatus: cached ? 'HIT' : 'MISS',
          audioBytes,
          durationEstimateSec,
          errorCode: null,
        },
        traceClinicId
      );
    }

    return c.json(
      {
        audioUrl: result.audioUrl,
        cached,
        voice: result.voice ?? '',
      },
      200,
      {
        'X-Cache': cached ? 'HIT' : 'MISS',
      }
    );
  } catch (err) {
    const typed = err as {
      code?: unknown;
      status?: unknown;
      retryAfterSec?: unknown;
      message?: unknown;
    };
    const errorCode =
      typed?.code === 'NOT_INTEGRATED' || typed?.code === 'TTS_NOT_CONFIGURED'
        ? 'TTS_NOT_CONFIGURED'
        : typed?.code === 'TTS_QUOTA'
          ? 'TTS_QUOTA'
          : typed?.code === 'TTS_TEXT_NOT_ALLOWED'
            ? 'TTS_TEXT_NOT_ALLOWED'
            : 'TTS_UPSTREAM_ERROR';
    if (isDebugTraceEnabled(env) && traceSessionId) {
      const textSha256 = await sha256Hex(sentence);
      recordSessionTrace(
        env,
        traceSessionId,
        {
          stage: 'tts',
          ts: Math.floor(Date.now() / 1000),
          status: 'error',
          kind: body.kind,
          promptId: body.kind === 'prompt' ? body.promptId : null,
          itemIndex: body.kind === 'rx_item' ? body.itemIndex : null,
          purpose: body.kind === 'rx_item' ? body.purpose : null,
          textSha256,
          graphemeLength: countTraceGraphemes(sentence),
          voice: body.voice ?? null,
          cacheStatus: null,
          audioBytes: null,
          durationEstimateSec: null,
          errorCode,
        },
        traceClinicId
      );
    }
    if (typed?.code === 'NOT_INTEGRATED' || typed?.code === 'TTS_NOT_CONFIGURED') {
      return ttsProblemResponse(c, {
        status: 503,
        code: 'TTS_NOT_CONFIGURED',
        title: 'TTS Not Configured',
        detail: 'TTS provider credentials are not configured.',
      });
    }
    if (typed?.code === 'TTS_QUOTA') {
      return ttsProblemResponse(c, {
        status: 429,
        code: 'TTS_QUOTA',
        title: 'TTS Quota Exceeded',
        detail: 'Upstream TTS rate limit or quota exceeded.',
        retryAfter:
          typeof typed.retryAfterSec === 'number' ? typed.retryAfterSec : undefined,
      });
    }
    if (typed?.code === 'TTS_TEXT_NOT_ALLOWED') {
      return ttsProblemResponse(c, {
        status: 422,
        code: 'TTS_TEXT_NOT_ALLOWED',
        title: 'TTS Text Not Allowed',
        detail: 'TTS text failed server template constraints.',
      });
    }
    return ttsProblemResponse(c, {
      status: 502,
      code: 'TTS_UPSTREAM_ERROR',
      title: 'TTS Upstream Error',
      detail: 'Upstream TTS synthesis failed.',
    });
  }
});

ttsRoutes.get('/tts/audio/:key', async (c) => {
  const env = c.env as TtsRouteEnv | undefined;
  if (env?.TTS_ENABLED !== 'true') {
    return new Response(JSON.stringify(EXAMPLE_RESPONSES.ttsNotIntegrated), {
      status: 501,
      headers: {
        'Content-Type': 'application/problem+json',
      },
    });
  }

  const key = c.req.param('key');
  if (!CACHE_KEY_RE.test(key)) {
    throw new ApiError({
      code: 'VALIDATION_ERROR',
      title: 'Invalid Audio Key',
      detail: 'Audio cache key must be a 64-character lowercase SHA-256 hex digest with .mp3, .ogg, or .wav extension.',
    });
  }

  const bucket = env?.TTS_CACHE;
  if (!bucket || typeof bucket.get !== 'function') {
    return ttsProblemResponse(c, {
      status: 503,
      code: 'TTS_NOT_CONFIGURED',
      title: 'TTS Cache Not Configured',
      detail: 'TTS_CACHE R2 bucket binding is not configured.',
    });
  }

  const obj = await bucket.get(key);
  if (!obj) {
    throw new ApiError({
      code: 'NOT_FOUND',
      title: 'Audio Not Found',
      detail: `Cached TTS audio "${key}" was not found.`,
    });
  }

  const contentType = obj.httpMetadata?.contentType || contentTypeFromKey(key);
  return new Response(obj.body as BodyInit, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Cache': 'HIT',
    },
  });
});
