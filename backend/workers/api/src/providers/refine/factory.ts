// purpose: Env-driven RefinePort factory wiring RulesRefine, MockRefine, and GeminiRefine with parser drug dictionary.
import { DRUG_DICTIONARY } from '@vani/parser';
import type { RefineResult } from '@vani/schema';
import {
  MockRefine,
  createDrugMatcher,
  rulesRefine,
  shouldSkipLlmRefine,
  type DrugMatcher,
} from '../../../../../packages/refine/src/index.js';
import { GeminiRefine, type GeminiFallbackEvent } from './gemini-refine.js';
import type { RefineInput, RefinePort } from './ports.js';

export interface RefineProviderEnv {
  REFINE_PROVIDER?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  GEMINI_ENDPOINT_BASE?: string;
}

export interface RefineFactoryOptions {
  fetchImpl?: typeof fetch;
  drugMatcher?: DrugMatcher;
  timeoutMs?: number;
  retryBaseDelayMs?: number;
  onFallback?: (event: GeminiFallbackEvent) => void;
}

export function createParserDrugMatcher(): DrugMatcher {
  const entries = DRUG_DICTIONARY.map((entry) => ({
    id: entry.genericName,
    terms: [entry.genericName, ...entry.brandAliases, entry.marathiHint].filter(
      (term) => term && term.trim().length >= 2 && term.trim().toLowerCase() !== 'pan'
    ),
  }));
  return createDrugMatcher(entries);
}

export class RulesRefineAdapter implements RefinePort {
  readonly providerId = 'rules';
  private readonly drugMatcher: DrugMatcher;

  constructor(drugMatcher?: DrugMatcher) {
    this.drugMatcher = drugMatcher ?? createParserDrugMatcher();
  }

  async refine(input: RefineInput): Promise<RefineResult> {
    const isShort = !input.skipShortOptimization && shouldSkipLlmRefine(input.transcript);
    return rulesRefine(input, {
      source: isShort ? 'rules-short' : 'rules',
      drugMatcher: this.drugMatcher,
    });
  }
}

export class MockRefineAdapter implements RefinePort {
  readonly providerId = 'mock';
  private readonly inner: MockRefine;

  constructor(drugMatcher?: DrugMatcher) {
    this.inner = new MockRefine({ drugMatcher: drugMatcher ?? createParserDrugMatcher() });
  }

  async refine(input: RefineInput): Promise<RefineResult> {
    const result = this.inner.refine(input);
    return {
      fields: result.fields,
      clean_mr: result.clean_mr,
      source: result.source,
      checks: result.checks,
      usage: result.usage,
      model: result.model,
      prompt_version: result.prompt_version,
    };
  }
}

export function createRefineProvider(
  env: RefineProviderEnv = {},
  options: RefineFactoryOptions = {}
): RefinePort {
  const mode = (env.REFINE_PROVIDER ?? 'rules').trim().toLowerCase();
  const drugMatcher = options.drugMatcher ?? createParserDrugMatcher();

  switch (mode) {
    case '':
    case 'rules':
      return new RulesRefineAdapter(drugMatcher);
    case 'mock':
      return new MockRefineAdapter(drugMatcher);
    case 'gemini':
      return new GeminiRefine({
        apiKey: env.GEMINI_API_KEY ?? '',
        model: env.GEMINI_MODEL || undefined,
        endpointBase: env.GEMINI_ENDPOINT_BASE || undefined,
        timeoutMs: options.timeoutMs,
        retryBaseDelayMs: options.retryBaseDelayMs,
        fetchImpl: options.fetchImpl,
        drugMatcher,
        onFallback: options.onFallback,
      });
    default:
      throw new Error(`Unsupported REFINE_PROVIDER: ${env.REFINE_PROVIDER}`);
  }
}
