// purpose: Port interface and input/result contracts for clinical brief translation providers.
import type { TranslateStatus } from '@vani/schema';

export interface TranslateInput {
  text: string;
  sourceLang?: string;
  targetLang?: string;
  fixtureKey?: string;
  signal?: AbortSignal;
}

export interface TranslateResult {
  translateStatus: TranslateStatus;
  briefEn: string | null;
  provider: string;
}

export interface TranslatePort {
  readonly providerName: string;
  translate(input: TranslateInput): Promise<TranslateResult>;
}
