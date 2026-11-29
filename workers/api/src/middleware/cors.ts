// purpose: Strict origin allowlist CORS middleware backed by ALLOWED_ORIGINS.
import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from './context.js';
import { problemResponse } from './error.js';

function parseAllowedOrigins(raw: string | undefined): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0)
  );
}

function applyCorsHeaders(headers: Headers, origin: string): void {
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Vary', 'Origin');
  headers.set('Access-Control-Allow-Credentials', 'true');
  headers.set('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Session-Token, Idempotency-Key, X-Mock-Utterance');
  headers.set('Access-Control-Max-Age', '86400');
}

export function corsMiddleware(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const origin = c.req.header('Origin');
    const allowedOrigins = parseAllowedOrigins(c.env?.ALLOWED_ORIGINS);

    if (origin && !allowedOrigins.has(origin)) {
      return problemResponse(c, {
        code: 'FORBIDDEN',
        title: 'Origin Not Allowed',
        detail: 'Request origin is not in ALLOWED_ORIGINS.',
      });
    }

    if (c.req.method === 'OPTIONS') {
      const headers = new Headers();
      if (origin) {
        applyCorsHeaders(headers, origin);
      }
      return new Response(null, { status: 204, headers });
    }

    await next();

    if (origin && c.res && c.res.status !== 101) {
      try {
        applyCorsHeaders(c.res.headers, origin);
      } catch {
        const headers = new Headers(c.res.headers);
        applyCorsHeaders(headers, origin);
        c.res = new Response(c.res.body, {
          status: c.res.status,
          statusText: c.res.statusText,
          headers,
        });
      }
    }
  };
}
