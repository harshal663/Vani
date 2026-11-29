import { corsOptionsResponse, jsonWithCors } from '@/lib/cors';
import { setSessionIntake } from '@/lib/sessionBridge';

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

  const payload = body as { sessionId?: unknown; intake?: unknown } | null;
  if (
    !payload ||
    typeof payload.sessionId !== 'string' ||
    !payload.sessionId.trim() ||
    payload.intake === undefined
  ) {
    return jsonWithCors(
      { error: 'Expected { sessionId: string, intake: unknown }' },
      { status: 400 },
      request
    );
  }

  const sessionId = payload.sessionId.trim();
  const session = setSessionIntake(sessionId, payload.intake);

  return jsonWithCors(
    { ok: true, sessionId, intake: session.intake },
    { status: 200 },
    request
  );
}
