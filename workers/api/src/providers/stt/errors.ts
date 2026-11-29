// purpose: Typed STT provider errors aligned with canonical Vani problem+json error codes.
import { ERROR_HTTP_STATUS, type ErrorCode } from '@vani/schema';

export type SttErrorCode = Extract<
  ErrorCode,
  | 'STT_BAD_AUDIO'
  | 'STT_TOO_LONG'
  | 'STT_RATE_LIMITED'
  | 'STT_UPSTREAM_ERROR'
  | 'STT_UNAUTHORIZED'
  | 'STT_NOT_CONFIGURED'
>;

export type WavValidationReason =
  | 'rate'
  | 'channels'
  | 'bit_depth'
  | 'format'
  | 'container'
  | 'lying_header';

export interface SttErrorOptions {
  reason?: WavValidationReason;
  retryAfterSec?: number | null;
  upstreamStatus?: number;
  cause?: unknown;
}

export class SttError extends Error {
  readonly code: SttErrorCode;
  readonly status: number;
  readonly reason?: WavValidationReason;
  readonly retryAfterSec?: number | null;
  readonly upstreamStatus?: number;

  constructor(code: SttErrorCode, message: string, options: SttErrorOptions = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'SttError';
    this.code = code;
    this.status = ERROR_HTTP_STATUS[code];
    this.reason = options.reason;
    this.retryAfterSec = options.retryAfterSec;
    this.upstreamStatus = options.upstreamStatus;
  }
}

export function isSttError(err: unknown): err is SttError {
  return err instanceof SttError;
}
