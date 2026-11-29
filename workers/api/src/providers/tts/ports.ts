// purpose: Port interface and error contract for deferred TTS providers.
export interface TtsSynthesizeResult {
  audioUrl: string;
  cached?: boolean;
  voice?: string;
}

export interface TtsPort {
  readonly providerName: string;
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
