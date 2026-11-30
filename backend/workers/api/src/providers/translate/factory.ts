// purpose: Env-driven factory selecting PendingTranslate, FixtureTranslate, or GoogleTranslate with zero Google SDK dependencies.
import { FixtureTranslate, type FixtureTranslateConfig } from './fixture-translate.js';
import { GoogleTranslate } from './google-translate.js';
import { PendingTranslate } from './pending-translate.js';
import type { TranslatePort } from './ports.js';

export interface TranslateProviderEnv {
  TRANSLATE_PROVIDER?: string;
  GOOGLE_TRANSLATE_API_KEY?: string;
  GOOGLE_TRANSLATE_ENDPOINT?: string;
}

export interface TranslateFactoryOptions {
  fixtureConfig?: FixtureTranslateConfig;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  retryBaseDelayMs?: number;
}

export function createTranslateProvider(
  env: TranslateProviderEnv = {},
  options: TranslateFactoryOptions = {}
): TranslatePort {
  const mode = (env.TRANSLATE_PROVIDER ?? 'pending').trim().toLowerCase();
  switch (mode) {
    case 'pending':
    case '':
      return new PendingTranslate();
    case 'fixture':
      return new FixtureTranslate(options.fixtureConfig);
    case 'google':
      return new GoogleTranslate({
        apiKey: env.GOOGLE_TRANSLATE_API_KEY,
        endpoint: env.GOOGLE_TRANSLATE_ENDPOINT || undefined,
        timeoutMs: options.timeoutMs,
        retryBaseDelayMs: options.retryBaseDelayMs,
        fetchImpl: options.fetchImpl,
      });
    default:
      throw new Error(`Unsupported TRANSLATE_PROVIDER: ${env.TRANSLATE_PROVIDER}`);
  }
}
