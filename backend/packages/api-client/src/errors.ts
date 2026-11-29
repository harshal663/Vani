// purpose: Typed VaniApiError wrapper around RFC 9457 ProblemDetails responses.
import { ProblemDetailsSchema, type ErrorCode, type ProblemDetails } from '@vani/schema';

const RETRYABLE_STATUS_CODES = new Set([429, 502, 503, 504]);

export class VaniApiError extends Error {
  readonly type: string;
  readonly status: number;
  readonly code: ErrorCode;
  readonly title: string;
  readonly detail: string;
  readonly instance?: string;
  readonly errors?: ProblemDetails['errors'];
  readonly problem: ProblemDetails;
  readonly isRetryable: boolean;

  constructor(problem: ProblemDetails) {
    super(`${problem.code} (${problem.status}): ${problem.detail}`);
    this.name = 'VaniApiError';
    this.type = problem.type;
    this.status = problem.status;
    this.code = problem.code;
    this.title = problem.title;
    this.detail = problem.detail;
    this.instance = problem.instance;
    this.errors = problem.errors;
    this.problem = problem;
    this.isRetryable =
      RETRYABLE_STATUS_CODES.has(problem.status) || problem.code === 'STT_UPSTREAM_ERROR';
  }
}

export function isVaniApiError(error: unknown): error is VaniApiError {
  return error instanceof VaniApiError;
}

export async function parseApiErrorResponse(response: Response): Promise<VaniApiError> {
  let rawText = '';
  try {
    rawText = await response.text();
  } catch {
    rawText = '';
  }

  if (rawText) {
    try {
      const json: unknown = JSON.parse(rawText);
      const parsed = ProblemDetailsSchema.safeParse(json);
      if (parsed.success) {
        return new VaniApiError(parsed.data);
      }
    } catch {
      // Non-JSON error body; fall through to fallback ProblemDetails.
    }
  }

  const fallbackCode: ErrorCode =
    response.status === 502
      ? 'STT_UPSTREAM_ERROR'
      : response.status === 501
        ? 'NOT_INTEGRATED'
        : response.status === 401
          ? 'UNAUTHORIZED'
          : response.status === 403
            ? 'FORBIDDEN'
            : response.status === 404
              ? 'NOT_FOUND'
              : 'INTERNAL_ERROR';

  return new VaniApiError({
    type: `https://vani.health/errors/${fallbackCode}`,
    title: response.statusText || 'HTTP Error',
    status: response.status,
    detail: rawText || response.statusText || `HTTP ${response.status}`,
    code: fallbackCode,
  });
}
