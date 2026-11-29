import { NextResponse } from 'next/server';

const ALLOWED_ORIGINS = new Set([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  ...(process.env.NEXT_PUBLIC_PATIENT_APP_URL
    ? [process.env.NEXT_PUBLIC_PATIENT_APP_URL]
    : []),
]);

/**
 * Builds CORS headers allowing requests from the local Patient Mobile App.
 */
export function buildCorsHeaders(request?: Request): Record<string, string> {
  const origin = request?.headers.get('origin');
  const allowOrigin =
    origin && ALLOWED_ORIGINS.has(origin) ? origin : 'http://localhost:5173';

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    Vary: 'Origin',
  };
}

/**
 * Returns a JSON NextResponse with CORS headers attached.
 */
export function jsonWithCors(
  data: unknown,
  init: ResponseInit = {},
  request?: Request
): NextResponse {
  const headers = new Headers(init.headers);
  const cors = buildCorsHeaders(request);
  for (const [key, value] of Object.entries(cors)) {
    headers.set(key, value);
  }
  return NextResponse.json(data, { ...init, headers });
}

/**
 * Handles CORS preflight OPTIONS requests.
 */
export function corsOptionsResponse(request?: Request): NextResponse {
  return new NextResponse(null, {
    status: 204,
    headers: buildCorsHeaders(request),
  });
}
