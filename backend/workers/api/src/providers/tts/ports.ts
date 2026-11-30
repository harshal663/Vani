// purpose: Port interface, R2 cache types, and typed error contracts for TTS providers.
export type TtsAudioEncoding = 'MP3' | 'OGG_OPUS' | 'LINEAR16';

export interface TtsSynthesizeOptions {
  voice?: string;
  languageCode?: string;
  encoding?: TtsAudioEncoding;
  templateVersion?: string;
}

export interface TtsSynthesizeResult {
  audioUrl: string;
  cached: boolean;
  voice: string;
  contentType: string;
  cacheKey: string;
}

export interface TtsPort {
  readonly providerName: string;
  synthesize(
    text: string,
    voiceOrOptions?: string | TtsSynthesizeOptions
  ): Promise<TtsSynthesizeResult>;
}

export interface R2ObjectHeadLike {
  httpMetadata?: {
    contentType?: string;
  };
}

export interface R2ObjectBodyLike extends R2ObjectHeadLike {
  body: ReadableStream<Uint8Array> | Uint8Array | ArrayBuffer;
}

export interface R2PutOptionsLike {
  httpMetadata?: {
    contentType?: string;
  };
  customMetadata?: Record<string, string>;
}

export interface R2BucketLike {
  head?(key: string): Promise<R2ObjectHeadLike | null>;
  get(key: string): Promise<R2ObjectBodyLike | null>;
  put(
    key: string,
    value: Uint8Array | ArrayBuffer | ReadableStream<Uint8Array> | string,
    options?: R2PutOptionsLike
  ): Promise<unknown>;
}

export type TtsErrorCode =
  | 'NOT_INTEGRATED'
  | 'TTS_NOT_CONFIGURED'
  | 'TTS_QUOTA'
  | 'TTS_UPSTREAM_ERROR'
  | 'TTS_TEXT_NOT_ALLOWED';

export const TTS_ERROR_STATUS: Record<TtsErrorCode, number> = {
  NOT_INTEGRATED: 501,
  TTS_NOT_CONFIGURED: 503,
  TTS_QUOTA: 429,
  TTS_UPSTREAM_ERROR: 502,
  TTS_TEXT_NOT_ALLOWED: 422,
};

export interface TtsErrorOptions {
  upstreamStatus?: number;
  retryAfterSec?: number | null;
  cause?: unknown;
}

export class TtsError extends Error {
  readonly code: TtsErrorCode;
  readonly status: number;
  readonly upstreamStatus?: number;
  readonly retryAfterSec?: number | null;

  constructor(code: TtsErrorCode, message: string, options: TtsErrorOptions = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'TtsError';
    this.code = code;
    this.status = TTS_ERROR_STATUS[code];
    this.upstreamStatus = options.upstreamStatus;
    this.retryAfterSec = options.retryAfterSec;
  }
}

export function isTtsError(err: unknown): err is TtsError {
  return err instanceof TtsError;
}

export class TtsNotIntegratedError extends Error {
  readonly code = 'NOT_INTEGRATED' as const;
  readonly status = 501 as const;

  constructor(message = 'TTS is not integrated in this build (TTS_ENABLED=false).') {
    super(message);
    this.name = 'TtsNotIntegratedError';
  }
}
