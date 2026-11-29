// purpose: Passthrough TranslatePort adapter returning untranslated text with translated=false.
import type { TranslateInput, TranslatePort, TranslateResult } from './ports.js';

export class PassthroughTranslate implements TranslatePort {
  readonly providerId = 'passthrough';

  async translate(input: TranslateInput): Promise<TranslateResult> {
    return {
      text: input.text,
      translated: false,
    };
  }
}
