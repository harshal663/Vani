// purpose: Env-driven TTS provider factory selecting NullTts or ChirpHdTts with zero Google SDK dependencies.
import { ChirpHdTts } from './chirp-hd-tts.js';
import { NullTts } from './null-tts.js';
import {
  TtsNotIntegratedError,
  type R2BucketLike,
  type TtsAudioEncoding,
  type TtsPort,
} from './ports.js';

export interface TtsProviderEnv {
  TTS_ENABLED?: string | boolean;
  GOOGLE_TTS_API_KEY?: string;
  TTS_CACHE?: R2BucketLike;
  TEMPLATE_VERSION?: string;
  TTS_VOICE_MR?: string;
  TTS_VOICE_HI?: string;
  TTS_VOICE_EN?: string;
  TTS_ENCODING?: TtsAudioEncoding;
  TTS_ENDPOINT?: string;
}

export interface TtsFactoryOptions {
  fetchImpl?: typeof fetch;
  audioBasePath?: string;
  timeoutMs?: number;
  retryBaseDelayMs?: number;
  retryJitterMs?: number;
}

export function createTtsProvider(
  env: TtsProviderEnv = {},
  options: TtsFactoryOptions = {}
): TtsPort {
  const ttsEnabled =
    typeof env.TTS_ENABLED === 'boolean'
      ? env.TTS_ENABLED
      : (env.TTS_ENABLED ?? 'false').trim().toLowerCase() === 'true';

  if (!ttsEnabled) {
    return new NullTts();
  }

  const apiKey = env.GOOGLE_TTS_API_KEY?.trim() ?? '';
  if (!apiKey) {
    throw new TtsNotIntegratedError(
      'TTS_ENABLED=true requires GOOGLE_TTS_API_KEY to initialize ChirpHdTts.'
    );
  }

  return new ChirpHdTts({
    apiKey,
    cacheBucket: env.TTS_CACHE,
    audioBasePath: options.audioBasePath,
    templateVersion: env.TEMPLATE_VERSION,
    defaultEncoding: env.TTS_ENCODING,
    voicesByLang: {
      'mr-IN': env.TTS_VOICE_MR,
      'hi-IN': env.TTS_VOICE_HI,
      'en-IN': env.TTS_VOICE_EN,
    },
    endpoint: env.TTS_ENDPOINT,
    timeoutMs: options.timeoutMs,
    retryBaseDelayMs: options.retryBaseDelayMs,
    retryJitterMs: options.retryJitterMs,
    fetchImpl: options.fetchImpl,
  });
}
