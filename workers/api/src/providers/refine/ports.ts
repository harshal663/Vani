// purpose: RefinePort interface, input contract, and typed RefineBlockedError for intake refinement providers.
import type { RefineResult, ShortLangCode } from '@vani/schema';

export interface RefineInput {
  transcript: string;
  followupAnswers?: Record<string, string>;
  languageHint?: ShortLangCode;
  fixtureId?: string;
  skipShortOptimization?: boolean;
  signal?: AbortSignal;
}

export interface RefinePort {
  readonly providerId: string;
  refine(input: RefineInput): Promise<RefineResult>;
}

export class RefineBlockedError extends Error {
  readonly code = 'REFINE_BLOCKED' as const;
  readonly status = 422 as const;
  readonly reason: string;
  readonly upstreamStatus?: number;

  constructor(
    message: string,
    options: { reason: string; upstreamStatus?: number; cause?: unknown }
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'RefineBlockedError';
    this.reason = options.reason;
    this.upstreamStatus = options.upstreamStatus;
  }
}
