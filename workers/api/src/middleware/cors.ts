import type { Next } from 'hono';
import { VaniError } from '@vani/shared';
import type { VaniContext } from './context.js';

/**
 * Explicit development and production origin allowlist.
 * Never uses wildcard (*) credentialed CORS.
 */
export async function corsMiddleware(c: VaniContext, next: Next) {
  const config = c.get('config');
  const origin = c.req.header('Origin');
  const isAllowedOrigin = Boolean(origin && config.allowedOrigins.includes(origin));

  const applyCorsHeaders = () => {
    if (!origin || !isAllowedOrigin) return;
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Vary', 'Origin');
    c.header('Access-Control-Allow-Credentials', 'true');
    c.header(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, X-Request-Id, X-Idempotency-Key, X-Patient-Token, X-Share-Token'
    );
    c.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    c.header(
      'Access-Control-Expose-Headers',
      'X-Request-Id, X-Vani-Provider-Mode, X-Vani-Rx-Version, X-Vani-Content-Hash'
    );
  };

  if (origin && !isAllowedOrigin && c.req.method === 'OPTIONS') {
    return c.json(
      {
        success: false,
        error: {
          code: 'FORBIDDEN',
          message: 'Origin is not permitted by CORS allowlist.',
          retryable: false,
          details: [],
        },
        meta: { requestId: c.get('requestId') },
      },
      403
    );
  }

  if (c.req.method === 'OPTIONS') {
    applyCorsHeaders();
    return c.body(null, 204);
  }

  // Enforce HTTPS / WSS in production unless proxied locally
  if (config.environment === 'production') {
    const proto = c.req.header('X-Forwarded-Proto') ?? new URL(c.req.url).protocol.replace(':', '');
    if (proto !== 'https' && proto !== 'wss') {
      throw new VaniError({
        code: 'FORBIDDEN',
        status: 403,
        message: 'HTTPS/WSS is required in production.',
      });
    }
  }

  applyCorsHeaders();
  await next();

  // Re-apply CORS headers after route execution so raw Response returns (e.g. binary audio, CSV export)
  // always preserve explicit CORS allowlist headers. Skip 101 WebSocket upgrades.
  if (isAllowedOrigin && c.res && c.res.status !== 101) {
    applyCorsHeaders();
  }
}
