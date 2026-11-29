// purpose: Env-driven TTS provider factory enforcing TTS_ENABLED=false with zero Google dependencies.
import { NullTts } from './null-tts.js';
import { TtsNotIntegratedError, type TtsPort } from './ports.js';

export interface TtsProviderEnv {
  TTS_ENABLED?: string | boolean;
}

export function createTtsProvider(env: TtsProviderEnv = {}): TtsPort {
  const ttsEnabled =
    typeof env.TTS_ENABLED === 'boolean'
      ? env.TTS_ENABLED
      : (env.TTS_ENABLED ?? 'false').trim().toLowerCase() === 'true';

  // TTS is deferred in this build (TTS_ENABLED=false); NullTts enforces 501 NOT_INTEGRATED with zero Google deps.
  if (ttsEnabled) {
    throw new TtsNotIntegratedError(
      'TTS_ENABLED=true is not supported in this build; TTS is deferred (501 NOT_INTEGRATED).'
    );
  }

  return new NullTts();
}
