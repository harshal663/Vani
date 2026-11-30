// purpose: Plain HTTPS fetch Gemini 3.5 Flash-Lite RefinePort adapter with minimal thinking, 8s timeout, 1 jittered 429/5xx retry, and deterministic RulesRefine fallback.
import { z } from 'zod';
import { IntakeFieldsSchema, type RefineResult } from '@vani/schema';
import {
  DEFAULT_DRUG_MATCHER,
  REFINE_PROMPT_VERSION,
  REFINE_SHORT_SKIP_GRAPHEMES,
  buildGeminiRefinePayload,
  checkRefine,
  rulesRefine,
  shouldSkipLlmRefine,
  type DrugMatcher,
} from '../../../../../packages/refine/src/index.js';
import { RefineBlockedError, type RefineInput, type RefinePort } from './ports.js';

export const GEMINI_DEFAULT_ENDPOINT_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
export const GEMINI_DEFAULT_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_DEFAULT_TIMEOUT_MS = 8_000;
export const GEMINI_DEFAULT_MAX_OUTPUT_TOKENS = 512;

const GeminiCandidateOutputSchema = z.object({
  clean_mr: z.string(),
  fields: IntakeFieldsSchema,
});

const BLOCKED_FINISH_REASONS = new Set([
  'SAFETY',
  'MAX_TOKENS',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
]);

export interface GeminiFallbackEvent {
  code: 'REFINE_BLOCKED' | 'REFINE_FALLBACK';
  reason: string;
  upstreamStatus?: number;
  failures?: string[];
}

export interface GeminiRefineConfig {
  apiKey: string;
  model?: string;
  endpointBase?: string;
  timeoutMs?: number;
  maxOutputTokens?: number;
  retryBaseDelayMs?: number;
  skipMaxGraphemes?: number;
  fetchImpl?: typeof fetch;
  drugMatcher?: DrugMatcher;
  onFallback?: (event: GeminiFallbackEvent) => void;
}

interface GeminiGenerateContentResponse {
  promptFeedback?: {
    blockReason?: string;
  };
  candidates?: Array<{
    finishReason?: string;
    content?: {
      parts?: Array<{
        text?: string;
        thought?: boolean;
      }>;
    };
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    totalThoughtTokenCount?: number;
    totalTokenCount?: number;
  };
}

function combineRawInput(input: RefineInput): string {
  const followups = Object.entries(input.followupAnswers ?? {})
    .filter(([k, v]) => k.trim().length > 0 && v.trim().length > 0)
    .map(([, v]) => v.trim())
    .join('. ');
  return followups ? `${input.transcript} ${followups}` : input.transcript;
}

function sleepMs(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Aborted during retry delay'));
    };
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        reject(new Error('Aborted during retry delay'));
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

export class GeminiRefine implements RefinePort {
  readonly providerId = 'gemini';
  private readonly apiKey: string;
  private readonly model: string;
  private readonly endpointBase: string;
  private readonly timeoutMs: number;
  private readonly maxOutputTokens: number;
  private readonly retryBaseDelayMs: number;
  private readonly skipMaxGraphemes: number;
  private readonly fetchImpl: typeof fetch;
  private readonly drugMatcher: DrugMatcher;
  private readonly onFallback?: (event: GeminiFallbackEvent) => void;

  constructor(config: GeminiRefineConfig) {
    this.apiKey = config.apiKey;
    this.model = config.model ?? GEMINI_DEFAULT_MODEL;
    this.endpointBase = (config.endpointBase ?? GEMINI_DEFAULT_ENDPOINT_BASE).replace(/\/+$/, '');
    this.timeoutMs = config.timeoutMs ?? GEMINI_DEFAULT_TIMEOUT_MS;
    this.maxOutputTokens = config.maxOutputTokens ?? GEMINI_DEFAULT_MAX_OUTPUT_TOKENS;
    this.retryBaseDelayMs = config.retryBaseDelayMs ?? 600;
    this.skipMaxGraphemes =
      typeof config.skipMaxGraphemes === 'number' && Number.isFinite(config.skipMaxGraphemes)
        ? Math.max(0, Math.min(500, Math.trunc(config.skipMaxGraphemes)))
        : REFINE_SHORT_SKIP_GRAPHEMES;
    this.fetchImpl = config.fetchImpl ?? ((url, init) => globalThis.fetch(url, init));
    this.drugMatcher = config.drugMatcher ?? DEFAULT_DRUG_MATCHER;
    this.onFallback = config.onFallback;
  }

  private fallbackToRules(input: RefineInput, event: GeminiFallbackEvent): RefineResult {
    // Never pass raw transcript or model output into fallback diagnostics.
    this.onFallback?.(event);
    return rulesRefine(input, {
      source: 'rules',
      drugMatcher: this.drugMatcher,
    });
  }

  async refine(input: RefineInput): Promise<RefineResult> {
    const combinedRaw = combineRawInput(input);

    if (!input.skipShortOptimization && shouldSkipLlmRefine(combinedRaw, this.skipMaxGraphemes)) {
      return rulesRefine(input, {
        source: 'rules-short',
        drugMatcher: this.drugMatcher,
      });
    }

    if (!this.apiKey || this.apiKey.trim().length === 0) {
      return this.fallbackToRules(input, {
        code: 'REFINE_FALLBACK',
        reason: 'REFINE_UPSTREAM_ERROR:missing_api_key',
      });
    }

    const requestBody = buildGeminiRefinePayload({
      transcript: input.transcript,
      followupAnswers: input.followupAnswers,
      languageHint: input.languageHint,
      maxOutputTokens: this.maxOutputTokens,
    });

    const url = `${this.endpointBase}/${encodeURIComponent(this.model)}:generateContent`;

    try {
      const responsePayload = await this.callWithSingleRetry(url, requestBody, input.signal);
      const parsed = this.extractValidatedCandidate(responsePayload);
      const checks = checkRefine(combinedRaw, parsed.candidate, { drugMatcher: this.drugMatcher });

      if (!checks.pass) {
        return this.fallbackToRules(input, {
          code: 'REFINE_FALLBACK',
          reason: 'fidelity_check_failed',
          failures: checks.failures,
        });
      }

      return {
        fields: parsed.candidate.fields,
        clean_mr: parsed.candidate.clean_mr,
        source: 'llm',
        checks,
        usage: parsed.usage,
        model: this.model,
        prompt_version: REFINE_PROMPT_VERSION,
      };
    } catch (err) {
      if (err instanceof RefineBlockedError) {
        return this.fallbackToRules(input, {
          code: 'REFINE_BLOCKED',
          reason: err.reason,
          upstreamStatus: err.upstreamStatus,
        });
      }
      const errName = err instanceof Error ? err.name : 'unknown_error';
      const typedReason = errName === 'AbortError' ? 'REFINE_TIMEOUT' : `REFINE_UPSTREAM_ERROR:${errName}`;
      return this.fallbackToRules(input, {
        code: 'REFINE_FALLBACK',
        reason: typedReason,
      });
    }
  }

  private async callWithSingleRetry(
    url: string,
    payload: ReturnType<typeof buildGeminiRefinePayload>,
    externalSignal?: AbortSignal
  ): Promise<GeminiGenerateContentResponse> {
    const maxAttempts = 2;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      const onExternalAbort = () => controller.abort();

      if (externalSignal) {
        if (externalSignal.aborted) {
          clearTimeout(timer);
          throw new Error('Aborted');
        }
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }

      try {
        const res = await this.fetchImpl(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': this.apiKey,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        if (res.ok) {
          try {
            return (await res.json()) as GeminiGenerateContentResponse;
          } catch (jsonErr) {
            throw new RefineBlockedError('Gemini returned invalid JSON envelope.', {
              reason: 'REFINE_BAD_JSON:envelope',
              cause: jsonErr,
            });
          }
        }

        const retryAfterRaw = res.headers.get('Retry-After');
        await res.body?.cancel().catch(() => {});
        const retryable = res.status === 429 || res.status >= 500;
        if (retryable && attempt < maxAttempts) {
          const parsedRetrySec = retryAfterRaw && /^\d+$/.test(retryAfterRaw.trim())
            ? Math.min(3, Math.max(0, Number.parseInt(retryAfterRaw.trim(), 10)))
            : 0;
          const jitter = Math.floor(Math.random() * Math.max(1, this.retryBaseDelayMs));
          const delayMs = parsedRetrySec > 0 ? Math.max(this.retryBaseDelayMs, parsedRetrySec * 1000) : this.retryBaseDelayMs + jitter;
          await sleepMs(delayMs, externalSignal);
          continue;
        }

        throw new RefineBlockedError(`Gemini upstream returned HTTP ${res.status}.`, {
          reason: `REFINE_UPSTREAM_ERROR:http_${res.status}`,
          upstreamStatus: res.status,
        });
      } catch (err) {
        if (err instanceof RefineBlockedError) {
          throw err;
        }
        const errName = err instanceof Error ? err.name : 'network_error';
        if (errName === 'AbortError' || controller.signal.aborted) {
          throw new RefineBlockedError('Gemini request timed out.', {
            reason: 'REFINE_TIMEOUT',
            cause: err,
          });
        }
        throw new RefineBlockedError('Gemini upstream network failure.', {
          reason: `REFINE_UPSTREAM_ERROR:${errName}`,
          cause: err,
        });
      } finally {
        clearTimeout(timer);
        externalSignal?.removeEventListener('abort', onExternalAbort);
      }
    }

    throw new RefineBlockedError('Gemini request exhausted retries.', {
      reason: 'retries_exhausted',
    });
  }

  private extractValidatedCandidate(payload: GeminiGenerateContentResponse): {
    candidate: z.infer<typeof GeminiCandidateOutputSchema>;
    usage: { tokens_in: number; tokens_out: number };
  } {
    if (payload.promptFeedback?.blockReason) {
      throw new RefineBlockedError('Gemini prompt blocked.', {
        reason: `REFINE_BLOCKED:prompt_${payload.promptFeedback.blockReason}`,
      });
    }

    const firstCandidate = payload.candidates?.[0];
    if (!firstCandidate) {
      throw new RefineBlockedError('Gemini returned no candidates.', {
        reason: 'REFINE_BLOCKED:no_candidates',
      });
    }

    if (firstCandidate.finishReason && BLOCKED_FINISH_REASONS.has(firstCandidate.finishReason)) {
      throw new RefineBlockedError(`Gemini candidate blocked (${firstCandidate.finishReason}).`, {
        reason: `REFINE_BLOCKED:${firstCandidate.finishReason}`,
      });
    }

    const parts = firstCandidate.content?.parts ?? [];
    const textPart = parts.find((p) => !p.thought && typeof p.text === 'string' && p.text.trim().length > 0);
    if (!textPart?.text) {
      throw new RefineBlockedError('Gemini candidate returned empty text.', {
        reason: 'REFINE_BAD_JSON:empty_candidate_text',
      });
    }

    let rawParsed: unknown;
    try {
      rawParsed = JSON.parse(textPart.text);
    } catch (err) {
      throw new RefineBlockedError('Gemini structured output was invalid JSON.', {
        reason: 'REFINE_BAD_JSON:malformed_candidate_json',
        cause: err,
      });
    }

    const validated = GeminiCandidateOutputSchema.safeParse(rawParsed);
    if (!validated.success) {
      throw new RefineBlockedError('Gemini structured output failed schema validation.', {
        reason: 'REFINE_BAD_JSON:schema_mismatch',
      });
    }

    const meta = payload.usageMetadata;
    const tokensIn = Math.max(0, Math.trunc(meta?.promptTokenCount ?? 0));
    const thoughtTokens = meta?.thoughtsTokenCount ?? meta?.totalThoughtTokenCount ?? 0;
    const candidateTokens = meta?.candidatesTokenCount ?? 0;
    const tokensOut = Math.max(0, Math.trunc(candidateTokens + thoughtTokens));

    return {
      candidate: validated.data,
      usage: {
        tokens_in: tokensIn,
        tokens_out: tokensOut,
      },
    };
  }
}
