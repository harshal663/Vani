// purpose: Env-driven factory selecting PendingTranslate or FixtureTranslate with zero Google dependencies.
import { FixtureTranslate, type FixtureTranslateConfig } from './fixture-translate.js';
import { PendingTranslate } from './pending-translate.js';
import type { TranslatePort } from './ports.js';

export interface TranslateProviderEnv {
  TRANSLATE_PROVIDER?: string;
}

export interface TranslateFactoryOptions {
  fixtureConfig?: FixtureTranslateConfig;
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
    default:
      throw new Error(`Unsupported TRANSLATE_PROVIDER: ${env.TRANSLATE_PROVIDER}`);
  }
}
