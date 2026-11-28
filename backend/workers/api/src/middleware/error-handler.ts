import { ZodError } from 'zod';
import { VaniError } from '@vani/shared';
import type { VaniContext } from './context.js';

export function handleAppError(err: Error, c: VaniContext) {
  const requestId = c.get('requestId') ?? 'req_unknown';

  if (err instanceof VaniError) {
    return c.json(
      {
        success: false as const,
        error: {
          code: err.code,
          message: err.message,
          retryable: err.retryable,
          details: err.details,
        },
        meta: { requestId },
      },
      err.status as 400 | 401 | 403 | 404 | 409 | 410 | 413 | 422 | 429 | 500 | 502 | 503 | 504
    );
  }

  if (err instanceof ZodError) {
    return c.json(
      {
        success: false as const,
        error: {
          code: 'INVALID_INPUT',
          message: 'Request payload failed schema validation.',
          retryable: false,
          details: err.issues.map((issue) => ({
            field: issue.path.join('.') || undefined,
            code: issue.code,
            message: issue.message,
          })),
        },
        meta: { requestId },
      },
      400
    );
  }

  // Never leak transcripts, prescriptions, tokens, or stack traces in error responses or logs
  return c.json(
    {
      success: false as const,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected server error occurred.',
        retryable: false,
        details: [],
      },
      meta: { requestId },
    },
    500
  );
}
