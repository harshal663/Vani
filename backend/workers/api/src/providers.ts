// purpose: Single composition root wiring STT, Refine, Translate, and TTS provider factories from Worker env.
import { DRUG_DICTIONARY } from '@vani/parser';
import type { DrugEntry } from '@vani/schema';
import type { Env } from './middleware/context.js';
import {
  createRefineProvider,
  type GeminiFallbackEvent,
  type RefinePort,
} from './providers/refine/index.js';
import {
  buildKeywords,
  createSttProvider,
  isSttError,
  SttError,
  type SttPort,
} from './providers/stt/index.js';
import {
  createTranslateProvider,
  type FixtureTranslateConfig,
  type TranslatePort,
} from './providers/translate/index.js';
import { createTtsProvider, type TtsPort } from './providers/tts/index.js';

export { buildKeywords, isSttError, SttError };
export type { GeminiFallbackEvent };

export interface Providers {
  stt: SttPort;
  refine: RefinePort;
  translate: TranslatePort;
  tts: TtsPort;
}

export interface ProviderOptions {
  fetchImpl?: typeof fetch;
  mockUtterances?: Record<string, string>;
  dictionary?: readonly DrugEntry[];
  onRefineFallback?: (event: GeminiFallbackEvent) => void;
  refineTimeoutMs?: number;
  refineRetryBaseDelayMs?: number;
  translateFixtures?: FixtureTranslateConfig;
  deterministicRefine?: boolean;
}

export function createProviders(
  env: Partial<Env> | Record<string, string | undefined> = {},
  options: ProviderOptions = {}
): Providers {
  const dictionary = options.dictionary ?? DRUG_DICTIONARY;
  const rawTranslateMode = env.TRANSLATE_PROVIDER?.trim().toLowerCase();
  const translateEnv =
    rawTranslateMode === 'passthrough'
      ? { ...env, TRANSLATE_PROVIDER: 'pending' }
      : env;
  const refineEnv = options.deterministicRefine ? { ...env, REFINE_PROVIDER: 'rules' } : env;

  const stt = createSttProvider(env, {
    fetchImpl: options.fetchImpl,
    mockUtterances: options.mockUtterances,
    dictionary,
  });

  const refine = createRefineProvider(refineEnv, {
    fetchImpl: options.fetchImpl,
    timeoutMs: options.refineTimeoutMs,
    retryBaseDelayMs: options.refineRetryBaseDelayMs,
    onFallback: options.onRefineFallback,
  });

  const translate = createTranslateProvider(translateEnv, {
    fixtureConfig: options.translateFixtures,
    fetchImpl: options.fetchImpl,
  });

  const tts = createTtsProvider(env, {
    fetchImpl: options.fetchImpl,
  });

  return { stt, refine, translate, tts };
}
