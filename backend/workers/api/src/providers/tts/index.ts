// purpose: Barrel exports for modular TTS ports, NullTts adapter, and env factory.
export {
  TtsNotIntegratedError,
  type TtsPort,
  type TtsSynthesizeResult,
} from './ports.js';
export { NullTts } from './null-tts.js';
export { createTtsProvider, type TtsProviderEnv } from './factory.js';
