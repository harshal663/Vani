import { buildMockEnglishClinicalBrief, type PatientInterpretationResult } from '@vani/patient-intelligence';
import type { ProviderMode } from '@vani/schema';
import type { RuntimeConfig } from '../config/env.js';

export interface TranslationResult {
  englishText: string | null;
  translationStatus: 'TRANSLATED' | 'MOCK_TRANSLATED' | 'UNAVAILABLE';
  providerMode: ProviderMode;
  charactersBilled: number;
}

export interface TranslationProvider {
  readonly mode: ProviderMode;
  translateMarathiToEnglish(
    marathiText: string,
    interpretation: PatientInterpretationResult
  ): Promise<TranslationResult>;
}

export class MockTranslationProvider implements TranslationProvider {
  public readonly mode: ProviderMode = 'mock';

  async translateMarathiToEnglish(
    marathiText: string,
    interpretation: PatientInterpretationResult
  ): Promise<TranslationResult> {
    return {
      englishText: buildMockEnglishClinicalBrief(interpretation),
      translationStatus: 'MOCK_TRANSLATED',
      providerMode: 'mock',
      charactersBilled: marathiText.length,
    };
  }
}

export class GoogleNmtTranslationProvider implements TranslationProvider {
  public readonly mode: ProviderMode = 'live';

  constructor(
    private readonly apiKey: string,
    private readonly timeoutMs = 12000
  ) {}

  async translateMarathiToEnglish(marathiText: string): Promise<TranslationResult> {
    if (!this.apiKey) {
      return {
        englishText: null,
        translationStatus: 'UNAVAILABLE',
        providerMode: 'unavailable',
        charactersBilled: 0,
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(
        `https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(this.apiKey)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            q: marathiText,
            source: 'mr',
            target: 'en',
            format: 'text',
            model: 'nmt',
          }),
        }
      );

      if (!response.ok) {
        return {
          englishText: null,
          translationStatus: 'UNAVAILABLE',
          providerMode: 'unavailable',
          charactersBilled: 0,
        };
      }

      const data = (await response.json()) as {
        data?: { translations?: Array<{ translatedText?: string }> };
      };
      const translated = data.data?.translations?.[0]?.translatedText?.trim() ?? null;
      if (!translated) {
        return {
          englishText: null,
          translationStatus: 'UNAVAILABLE',
          providerMode: 'unavailable',
          charactersBilled: 0,
        };
      }

      return {
        englishText: translated,
        translationStatus: 'TRANSLATED',
        providerMode: 'live',
        charactersBilled: marathiText.length,
      };
    } catch {
      return {
        englishText: null,
        translationStatus: 'UNAVAILABLE',
        providerMode: 'unavailable',
        charactersBilled: 0,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

export function createTranslationProvider(config: RuntimeConfig): TranslationProvider {
  if (config.enableLiveTranslation && config.googleTranslationApiKey) {
    return new GoogleNmtTranslationProvider(config.googleTranslationApiKey);
  }
  return new MockTranslationProvider();
}
