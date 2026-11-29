import type { Next } from 'hono';
import { VaniError } from '@vani/shared';
import type { VaniContext } from './context.js';

const DEFAULT_MAX_BODY_BYTES = 1_500_000; // 1.5 MB for JSON + bounded audio segments

export function createBodyLimitMiddleware(maxBytes = DEFAULT_MAX_BODY_BYTES) {
  return async function bodyLimitMiddleware(c: VaniContext, next: Next) {
    const contentLengthHeader = c.req.header('Content-Length');
    if (contentLengthHeader) {
      const len = Number(contentLengthHeader);
      if (Number.isFinite(len) && len > maxBytes) {
        throw new VaniError({
          code: 'PAYLOAD_TOO_LARGE',
          status: 413,
          message: `Request body exceeds maximum allowed size of ${maxBytes} bytes.`,
          retryable: false,
        });
      }
    }
    await next();
  };
}

interface RateBucket {
  count: number;
  resetAtMs: number;
}

export function createRateLimitMiddleware() {
  const buckets = new Map<string, RateBucket>();

  return async function rateLimitMiddleware(c: VaniContext, next: Next) {
    const config = c.get('config');
    const maxRequests = config.rateLimitMaxRequests;
    const windowMs = config.rateLimitWindowSeconds * 1000;

    const ip =
      c.req.header('CF-Connecting-IP') ??
      c.req.header('X-Forwarded-For')?.split(',')[0]?.trim() ??
      'local';
    const authKey = (c.req.header('Authorization') ?? '').slice(0, 24);
    const key = `${ip}:${authKey}`;

    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAtMs <= now) {
      bucket = { count: 0, resetAtMs: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    c.header('X-RateLimit-Limit', String(maxRequests));
    c.header('X-RateLimit-Remaining', String(Math.max(0, maxRequests - bucket.count)));

    if (bucket.count > maxRequests) {
      throw new VaniError({
        code: 'RATE_LIMIT_EXCEEDED',
        status: 429,
        message: 'Too many requests. Please slow down and retry shortly.',
        retryable: true,
      });
    }

    await next();
  };
}
