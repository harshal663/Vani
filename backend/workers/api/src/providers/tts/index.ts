// purpose: Barrel exports for modular TTS ports, ChirpHdTts, NullTts, and env factory.
export {
  TTS_ERROR_STATUS,
  TtsError,
  TtsNotIntegratedError,
  isTtsError,
  type R2BucketLike,
  type R2ObjectBodyLike,
  type R2ObjectHeadLike,
  type R2PutOptionsLike,
  type TtsAudioEncoding,
  type TtsErrorCode,
  type TtsErrorOptions,
  type TtsPort,
  type TtsSynthesizeOptions,
  type TtsSynthesizeResult,
} from './ports.js';
export {
  ChirpHdTts,
  DEFAULT_CHIRP_VOICES,
  DEFAULT_TTS_TEMPLATE_VERSION,
  GOOGLE_TTS_DEFAULT_ENDPOINT,
  GOOGLE_TTS_DEFAULT_TIMEOUT_MS,
  GOOGLE_TTS_MAX_INPUT_BYTES,
  computeTtsCacheKey,
  decodeBase64Audio,
  type ChirpHdTtsConfig,
} from './chirp-hd-tts.js';
export { NullTts } from './null-tts.js';
export { createTtsProvider, type TtsFactoryOptions, type TtsProviderEnv } from './factory.js';
