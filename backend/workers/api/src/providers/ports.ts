// purpose: Provider port interfaces and typed provider errors for STT, translation, and TTS.

export type SttPurpose = 'intake' | 'followup' | 'teachback';

export interface SttTranscribeInput {
  audio: ReadableStream<Uint8Array>;
  lang?: string;
  bias?: string[];
  mockUtteranceKey?: string;
  purpose?: SttPurpose;
  qid?: string | null;
  contentType?: string;
  signal?: AbortSignal;
}

export interface SttTranscribeResult {
  text: string;
  provider: string;
  ms: number;
  confidence: number | null;
  confidenceAvailable: boolean;
}

export interface SttPort {
  readonly providerId: string;
  transcribe(input: SttTranscribeInput): Promise<SttTranscribeResult>;
}

export interface TranslateInput {
  text: string;
  sourceLang?: string;
  targetLang?: string;
}

export interface TranslateResult {
  text: string;
  translated: boolean;
}

export interface TranslatePort {
  readonly providerId: string;
  translate(input: TranslateInput): Promise<TranslateResult>;
}

export interface TtsSynthesizeResult {
  audioUrl: string;
  cached?: boolean;
  voice?: string;
}

export interface TtsPort {
  readonly providerId: string;
  synthesize(text: string, voice?: string): Promise<TtsSynthesizeResult>;
}

export class TtsNotIntegratedError extends Error {
  readonly code = 'NOT_INTEGRATED' as const;
  readonly status = 501 as const;

  constructor(message = 'TTS is not integrated in this build (TTS_ENABLED=false).') {
    super(message);
    this.name = 'TtsNotIntegratedError';
  }
}

export class SttUpstreamError extends Error {
  readonly code = 'STT_UPSTREAM_ERROR' as const;
  readonly status = 502 as const;
  readonly upstreamStatus?: number;

  constructor(message: string, options?: { upstreamStatus?: number; cause?: unknown }) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'SttUpstreamError';
    this.upstreamStatus = options?.upstreamStatus;
  }
}
