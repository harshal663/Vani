// purpose: Env-driven STT factory selecting MockStt or MetaMuseStt with STT_LANGUAGES and keyword biasing.
import type { DrugEntry } from '@vani/schema';
import {
  DEFAULT_STT_LANGUAGES,
  MetaMuseStt,
} from './meta-muse-stt.js';
import { MockStt, type MockUtteranceEntry } from './mock-stt.js';
import type { SttPort } from './types.js';

export interface SttEnv {
  STT_PROVIDER?: string;
  STT_LANGUAGES?: string;
  META_API_KEY?: string;
  META_MUSE_ENDPOINT?: string;
  META_MUSE_MODEL?: string;
  MOCK_STT_LATENCY_MS?: string | number;
}

export interface SttFactoryOptions {
  fetchImpl?: typeof fetch;
  mockUtterances?: Record<string, string | MockUtteranceEntry>;
  dictionary?: readonly DrugEntry[];
}

export function parseSttLanguages(raw?: string): string[] {
  if (!raw || raw.trim().length === 0) {
    return [...DEFAULT_STT_LANGUAGES];
  }
  const list = raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return list.length > 0 ? list : [...DEFAULT_STT_LANGUAGES];
}

export function createSttProvider(
  env: SttEnv = {},
  options: SttFactoryOptions = {}
): SttPort {
  const mode = (env.STT_PROVIDER ?? 'mock').trim().toLowerCase();
  const languages = parseSttLanguages(env.STT_LANGUAGES);

  switch (mode) {
    case 'mock':
    case '': {
      const parsedLatency = Number(env.MOCK_STT_LATENCY_MS ?? 0);
      return new MockStt({
        latencyMs: Number.isFinite(parsedLatency) ? parsedLatency : 0,
        utterances: options.mockUtterances,
      });
    }
    case 'meta-muse':
      return new MetaMuseStt({
        apiKey: env.META_API_KEY ?? '',
        endpoint: env.META_MUSE_ENDPOINT || undefined,
        model: env.META_MUSE_MODEL || undefined,
        defaultLanguageBias: languages,
        dictionary: options.dictionary,
        fetchImpl: options.fetchImpl,
      });
    default:
      throw new Error(`Unsupported STT_PROVIDER: ${env.STT_PROVIDER}`);
  }
}
