// purpose: RFC 9457 application/problem+json error class, response builder, and Hono error/404 handlers.
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { ZodError } from 'zod';
import { makeProblemDetails, type ErrorCode } from '@vani/schema';
import type { AppEnv } from './context.js';

export interface ProblemFieldError {
  field?: string;
  code?: string;
  message: string;
}

export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly title: string;
  readonly detail: string;
  readonly errors?: ProblemFieldError[];
  readonly retryAfter?: number | string;

  constructor(params: {
    code: ErrorCode;
    title: string;
    detail: string;
    errors?: ProblemFieldError[];
    retryAfter?: number | string;
  }) {
    super(params.detail);
    this.name = 'ApiError';
    this.code = params.code;
    this.title = params.title;
    this.detail = params.detail;
    this.errors = params.errors;
    this.retryAfter = params.retryAfter;
  }
}

function formatRetryAfter(retryAfter: number | string | undefined): string | undefined {
  if (retryAfter === undefined || retryAfter === null) return undefined;
  if (typeof retryAfter === 'number') {
    if (!Number.isFinite(retryAfter) || retryAfter < 0) return undefined;
    return String(Math.ceil(retryAfter));
  }
  const trimmed = retryAfter.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function problemResponse(
  c: Context<AppEnv>,
  params: {
    code: ErrorCode;
    title: string;
    detail: string;
    errors?: ProblemFieldError[];
    retryAfter?: number | string;
  }
): Response {
  const body = makeProblemDetails({
    code: params.code,
    title: params.title,
    detail: params.detail,
    instance: c.req.path,
    ...(params.errors ? { errors: params.errors } : {}),
  });

  const headers: Record<string, string> = {
    'Content-Type': 'application/problem+json',
  };
  const retryAfterHeader = formatRetryAfter(params.retryAfter);
  if (retryAfterHeader) {
    headers['Retry-After'] = retryAfterHeader;
  }

  return new Response(JSON.stringify(body), {
    status: body.status,
    headers,
  });
}

function mapHttpStatusToErrorCode(status: number): ErrorCode {
  switch (status) {
    case 400:
      return 'VALIDATION_ERROR';
    case 401:
      return 'UNAUTHORIZED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'INVALID_STATE';
    case 410:
      return 'SESSION_EXPIRED';
    case 413:
      return 'STT_TOO_LONG';
    case 422:
      return 'REFINE_BLOCKED';
    case 429:
      return 'STT_RATE_LIMITED';
    case 501:
      return 'NOT_INTEGRATED';
    case 502:
      return 'STT_UPSTREAM_ERROR';
    case 503:
      return 'STT_NOT_CONFIGURED';
    default:
      return 'INTERNAL_ERROR';
  }
}

export function onApiError(err: unknown, c: Context<AppEnv>): Response {
  if (err instanceof ApiError) {
    return problemResponse(c, err);
  }

  if (err instanceof ZodError) {
    return problemResponse(c, {
      code: 'VALIDATION_ERROR',
      title: 'Validation Failed',
      detail: 'Request payload failed validation.',
      errors: err.issues.map((issue) => ({
        field: issue.path.length > 0 ? issue.path.join('.') : undefined,
        code: issue.code,
        message: issue.message,
      })),
    });
  }

  if (err instanceof HTTPException) {
    const code = mapHttpStatusToErrorCode(err.status);
    const retryAfter = err.res?.headers.get('Retry-After') ?? undefined;
    return problemResponse(c, {
      code,
      title: err.message || code,
      detail: err.message || 'HTTP request failed.',
      retryAfter,
    });
  }

  console.error('Unhandled API error:', err instanceof Error ? err.message : 'unknown');
  return problemResponse(c, {
    code: 'INTERNAL_ERROR',
    title: 'Internal Server Error',
    detail: 'An unexpected server error occurred.',
  });
}

export function onNotFound(c: Context<AppEnv>): Response {
  return problemResponse(c, {
    code: 'NOT_FOUND',
    title: 'Not Found',
    detail: `Route ${c.req.method} ${c.req.path} was not found.`,
  });
}
