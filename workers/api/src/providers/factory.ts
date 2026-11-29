// purpose: Env-driven provider factory wiring SttPort, TranslatePort, and TtsPort with zero Google deps.
import { MetaMuseStt } from './meta-muse-stt.js';
import { MockStt } from './mock-stt.js';
import { NullTts } from './null-tts.js';
import { PassthroughTranslate } from './passthrough-translate.js';
import type { SttPort, TranslatePort, TtsPort } from './ports.js';

export interface ProviderEnv {
  STT_PROVIDER?: string;
  TRANSLATE_PROVIDER?: string;
  TTS_ENABLED?: string | boolean;
  META_API_KEY?: string;
  META_MUSE_ENDPOINT?: string;
  META_MUSE_MODEL?: string;
  MOCK_STT_LATENCY_MS?: string | number;
}

export interface ProviderFactoryOptions {
  fetchImpl?: typeof fetch;
  mockUtterances?: Record<string, string>;
}

export interface Providers {
  stt: SttPort;
  translate: TranslatePort;
  tts: TtsPort;
}

export function createProviders(env: ProviderEnv = {}, options: ProviderFactoryOptions = {}): Providers {
  const sttMode = (env.STT_PROVIDER ?? 'mock').trim().toLowerCase();
  const translateMode = (env.TRANSLATE_PROVIDER ?? 'passthrough').trim().toLowerCase();
  const ttsEnabled =
    typeof env.TTS_ENABLED === 'boolean'
      ? env.TTS_ENABLED
      : (env.TTS_ENABLED ?? 'false').trim().toLowerCase() === 'true';

  let stt: SttPort;
  switch (sttMode) {
    case 'mock':
    case '': {
      const parsedLatency = Number(env.MOCK_STT_LATENCY_MS ?? 0);
      stt = new MockStt({
        latencyMs: Number.isFinite(parsedLatency) ? parsedLatency : 0,
        utterances: options.mockUtterances,
      });
      break;
    }
    case 'meta-muse':
      stt = new MetaMuseStt({
        apiKey: env.META_API_KEY ?? '',
        endpoint: env.META_MUSE_ENDPOINT || undefined,
        model: env.META_MUSE_MODEL || undefined,
        fetchImpl: options.fetchImpl,
      });
      break;
    default:
      throw new Error(`Unsupported STT_PROVIDER: ${env.STT_PROVIDER}`);
  }

  let translate: TranslatePort;
  switch (translateMode) {
    case 'passthrough':
    case '':
      translate = new PassthroughTranslate();
      break;
    default:
      throw new Error(`Unsupported TRANSLATE_PROVIDER: ${env.TRANSLATE_PROVIDER}`);
  }

  // TTS is deferred in v1 (TTS_ENABLED=false); NullTts enforces 501 NOT_INTEGRATED with zero Google deps.
  if (ttsEnabled) {
    throw new Error('TTS_ENABLED=true is not supported in v1; TTS is deferred (501 NOT_INTEGRATED).');
  }
  const tts: TtsPort = new NullTts();

  return { stt, translate, tts };
}
