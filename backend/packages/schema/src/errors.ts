// purpose: Canonical API error codes and RFC 9457 application/problem+json schema.
import { z } from 'zod';

export const ErrorCodeSchema = z.enum([
  'UNAUTHORIZED',
  'FORBIDDEN',
  'CONSENT_REQUIRED',
  'VOICE_LOCK_PROHIBITED',
  'NOT_FOUND',
  'SESSION_EXPIRED',
  'VALIDATION_ERROR',
  'IDEMPOTENCY_CONFLICT',
  'INVALID_STATE',
  'INTAKE_STALE',
  'REFINE_BLOCKED',
  'RX_MISSING_FIELD',
  'RX_UNKNOWN_DRUG',
  'RX_INVALID_STRENGTH',
  'RX_DOSE_EXCEEDS_LIMIT',
  'RX_WARNING_UNACKNOWLEDGED',
  'STT_BAD_AUDIO',
  'STT_TOO_LONG',
  'STT_BUDGET_EXCEEDED',
  'STT_RATE_LIMITED',
  'STT_UPSTREAM_ERROR',
  'STT_UNAUTHORIZED',
  'STT_NOT_CONFIGURED',
  'TTS_TEXT_NOT_ALLOWED',
  'TTS_QUOTA',
  'TTS_UPSTREAM_ERROR',
  'TTS_NOT_CONFIGURED',
  'NOT_INTEGRATED',
  'INTERNAL_ERROR',
]);

export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ERROR_HTTP_STATUS: Record<ErrorCode, number> = {
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  CONSENT_REQUIRED: 403,
  VOICE_LOCK_PROHIBITED: 403,
  NOT_FOUND: 404,
  SESSION_EXPIRED: 410,
  VALIDATION_ERROR: 400,
  IDEMPOTENCY_CONFLICT: 409,
  INVALID_STATE: 409,
  INTAKE_STALE: 409,
  REFINE_BLOCKED: 422,
  RX_MISSING_FIELD: 422,
  RX_UNKNOWN_DRUG: 422,
  RX_INVALID_STRENGTH: 422,
  RX_DOSE_EXCEEDS_LIMIT: 422,
  RX_WARNING_UNACKNOWLEDGED: 422,
  STT_BAD_AUDIO: 400,
  STT_TOO_LONG: 413,
  STT_BUDGET_EXCEEDED: 429,
  STT_RATE_LIMITED: 429,
  STT_UPSTREAM_ERROR: 502,
  STT_UNAUTHORIZED: 502,
  STT_NOT_CONFIGURED: 503,
  TTS_TEXT_NOT_ALLOWED: 422,
  TTS_QUOTA: 429,
  TTS_UPSTREAM_ERROR: 502,
  TTS_NOT_CONFIGURED: 503,
  NOT_INTEGRATED: 501,
  INTERNAL_ERROR: 500,
};

export const ProblemDetailsSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string(),
  code: ErrorCodeSchema,
  instance: z.string().optional(),
  errors: z
    .array(
      z.object({
        field: z.string().optional(),
        code: z.string().optional(),
        message: z.string(),
      })
    )
    .optional(),
});

export type ProblemDetails = z.infer<typeof ProblemDetailsSchema>;

export function makeProblemDetails(params: {
  code: ErrorCode;
  title: string;
  detail: string;
  instance?: string;
  errors?: Array<{ field?: string; code?: string; message: string }>;
}): ProblemDetails {
  return {
    type: `https://vani.health/errors/${params.code}`,
    title: params.title,
    status: ERROR_HTTP_STATUS[params.code],
    detail: params.detail,
    code: params.code,
    ...(params.instance ? { instance: params.instance } : {}),
    ...(params.errors ? { errors: params.errors } : {}),
  };
}
