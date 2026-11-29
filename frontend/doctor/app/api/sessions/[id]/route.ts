import { corsOptionsResponse, jsonWithCors } from '@/lib/cors';
import type { MedicationItem } from '@/lib/mockPatients';
import {
  KNOWN_PATIENT_IDS,
  deleteSession,
  getSession,
  type PatientRxVersion,
  upsertSessionRx,
  upsertSessionRxFromMeds,
} from '@/lib/sessionBridge';

interface RouteContext {
  params: Promise<{ id: string }>;
}

const VALID_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

export async function OPTIONS(request: Request) {
  return corsOptionsResponse(request);
}

export async function GET(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params;
    const sessionId = decodeURIComponent(id).trim();

    if (!VALID_ID_PATTERN.test(sessionId)) {
      return jsonWithCors(
        { error: 'Session not found' },
        { status: 404 },
        request
      );
    }

    const session = getSession(sessionId);
    if (!session && !KNOWN_PATIENT_IDS.has(sessionId)) {
      return jsonWithCors(
        { error: 'Session not found' },
        { status: 404 },
        request
      );
    }

    return jsonWithCors(
      {
        sessionId,
        rx: session?.rx,
        intake: session?.intake,
        teachback: session?.teachback ?? [],
        teachbackSummary: session?.teachbackSummary ?? {
          status: 'pending',
          missedMedicines: [],
        },
        consentAt: session?.consentAt,
      },
      { status: 200 },
      request
    );
  } catch {
    return jsonWithCors({ error: 'Session not found' }, { status: 404 }, request);
  }
}

export async function POST(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params;
    const sessionId = decodeURIComponent(id).trim();

    if (!VALID_ID_PATTERN.test(sessionId)) {
      return jsonWithCors(
        { error: 'Invalid session id' },
        { status: 400 },
        request
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonWithCors(
        { error: 'Invalid JSON body' },
        { status: 400 },
        request
      );
    }

    if (!body || typeof body !== 'object') {
      return jsonWithCors(
        { error: 'Expected { items: MedicationItem[] } or { rx: PatientRxVersion }' },
        { status: 400 },
        request
      );
    }

    const payload = body as {
      items?: unknown;
      rx?: unknown;
    };

    if (payload.rx && typeof payload.rx === 'object') {
      const incoming = payload.rx as PatientRxVersion;
      if (!Array.isArray(incoming.items)) {
        return jsonWithCors(
          { error: 'Invalid rx payload: items array is required' },
          { status: 400 },
          request
        );
      }
      const rx = upsertSessionRx(sessionId, incoming);
      return jsonWithCors({ ok: true, sessionId, rx }, { status: 200 }, request);
    }

    if (Array.isArray(payload.items)) {
      const rx = upsertSessionRxFromMeds(
        sessionId,
        payload.items as MedicationItem[]
      );
      return jsonWithCors({ ok: true, sessionId, rx }, { status: 200 }, request);
    }

    return jsonWithCors(
      { error: 'Expected { items: MedicationItem[] } or { rx: PatientRxVersion }' },
      { status: 400 },
      request
    );
  } catch {
    return jsonWithCors(
      { error: 'Unable to update session' },
      { status: 400 },
      request
    );
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params;
    const sessionId = decodeURIComponent(id).trim();
    if (!VALID_ID_PATTERN.test(sessionId)) {
      return jsonWithCors(
        { error: 'Session not found' },
        { status: 404 },
        request
      );
    }
    const deleted = deleteSession(sessionId);

    return jsonWithCors({ ok: true, sessionId, deleted }, { status: 200 }, request);
  } catch {
    return jsonWithCors(
      { error: 'Session not found' },
      { status: 404 },
      request
    );
  }
}
