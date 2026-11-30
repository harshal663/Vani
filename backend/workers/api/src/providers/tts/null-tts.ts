// purpose: Null TtsPort adapter used when TTS_ENABLED=false; always throws TtsNotIntegratedError (501).
import {
  TtsNotIntegratedError,
  type TtsPort,
  type TtsSynthesizeOptions,
  type TtsSynthesizeResult,
} from './ports.js';

export class NullTts implements TtsPort {
  readonly providerName = 'null' as const;

  async synthesize(
    _text: string,
    _voiceOrOptions?: string | TtsSynthesizeOptions
  ): Promise<TtsSynthesizeResult> {
    throw new TtsNotIntegratedError();
  }
}
