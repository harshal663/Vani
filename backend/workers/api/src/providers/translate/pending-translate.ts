// purpose: Default PendingTranslate adapter returning pending status with zero external provider calls.
import type { TranslateInput, TranslatePort, TranslateResult } from './ports.js';

export class PendingTranslate implements TranslatePort {
  readonly providerName = 'pending' as const;

  async translate(_input: TranslateInput): Promise<TranslateResult> {
    return {
      translateStatus: 'pending',
      briefEn: null,
      provider: this.providerName,
    };
  }
}
