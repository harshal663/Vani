import { corsOptionsResponse, jsonWithCors } from '@/lib/cors';
import { setSessionConsent } from '@/lib/sessionBridge';

export async function OPTIONS(request: Request) {
  return corsOptionsResponse(request);
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonWithCors({ error: 'Invalid JSON body' }, { status: 400 }, request);
  }

  const payload = body as {
    sessionId?: unknown;
    consentVersion?: unknown;
    consentedAt?: unknown;
  } | null;

  if (
    !payload ||
    typeof payload.sessionId !== 'string' ||
    !payload.sessionId.trim()
  ) {
    return jsonWithCors(
      { error: 'Expected { sessionId: string, consentVersion?, consentedAt? }' },
      { status: 400 },
      request
    );
  }

  const sessionId = payload.sessionId.trim();
  const consentedAt =
    typeof payload.consentedAt === 'string' ? payload.consentedAt : undefined;
  const consentVersion =
    typeof payload.consentVersion === 'string'
      ? payload.consentVersion
      : undefined;

  const session = setSessionConsent(sessionId, consentedAt, consentVersion);

  return jsonWithCors(
    {
      ok: true,
      sessionId,
      consentAt: session.consentAt,
      consentVersion: session.consentVersion,
    },
    { status: 200 },
    request
  );
}
