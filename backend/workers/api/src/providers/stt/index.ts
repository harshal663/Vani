// purpose: Barrel exports for hardened STT wav-validator, keywords, normalizer, adapters, and factory.
export { SttError, isSttError, type SttErrorCode, type SttErrorOptions, type WavValidationReason } from './errors.js';
export {
  createSttProvider,
  parseSttLanguages,
  type SttEnv,
  type SttFactoryOptions,
} from './factory.js';
export {
  MAX_MUSE_KEYWORDS,
  MAX_MUSE_KEYWORD_CHARS,
  buildKeywords,
  type BuildKeywordsOptions,
} from './keywords.js';
export {
  DEFAULT_MUSE_TIMEOUT_MS,
  DEFAULT_STT_LANGUAGES,
  MAX_RETRY_TEE_BYTES,
  META_MUSE_DEFAULT_ENDPOINT,
  META_MUSE_DEFAULT_MODEL,
  MetaMuseStt,
  type MetaMuseSttConfig,
} from './meta-muse-stt.js';
export {
  BUILTIN_MOCK_UTTERANCES,
  BUILTIN_MOCK_UTTERANCE_ENTRIES,
  DEFAULT_MOCK_TRANSCRIPT,
  MockStt,
  type MockSttConfig,
  type MockUtteranceEntry,
} from './mock-stt.js';
export {
  normalizeTextForMatching,
  normalizeTranscript,
  type NormalizedTranscript,
  type RawTranscriptInput,
} from './normalize.js';
export type {
  SttPort,
  SttPurpose,
  SttTranscribeInput,
  SttTranscribeResult,
  SttTurn,
  ValidatedWavMeta,
} from './types.js';
export {
  MAX_HEADER_PEEK_BYTES,
  MAX_MUSE_DURATION_SEC,
  MAX_WAV_BYTES,
  validateWavStream,
  type ValidateWavOptions,
  type ValidatedWavStream,
} from './wav-validator.js';
