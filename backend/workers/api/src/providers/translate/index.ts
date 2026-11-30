// purpose: Barrel exports for modular clinical translation ports, adapters, and factory.
export {
  type TranslateInput,
  type TranslatePort,
  type TranslateResult,
} from './ports.js';
export { PendingTranslate } from './pending-translate.js';
export {
  decodeHtmlEntities,
  GOOGLE_TRANSLATE_DEFAULT_ENDPOINT,
  GOOGLE_TRANSLATE_DEFAULT_TIMEOUT_MS,
  GoogleTranslate,
  type GoogleTranslateConfig,
} from './google-translate.js';
export {
  BUILTIN_TRANSLATE_FIXTURES,
  FixtureTranslate,
  MISMATCH_DOSE_SOURCE_MR,
  MISMATCH_DRUG_SOURCE_MR,
  type FixtureTranslateConfig,
  type TranslateFixtureEntry,
  type TranslateFixtureValue,
} from './fixture-translate.js';
export {
  createTranslateProvider,
  type TranslateFactoryOptions,
  type TranslateProviderEnv,
} from './factory.js';
