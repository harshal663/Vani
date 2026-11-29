import { corsOptionsResponse, jsonWithCors } from '@/lib/cors';
import {
  type MissedMedicineRecord,
  type SessionLanguage,
  type TeachbackRecord,
  type TeachbackSessionStatus,
  updateSessionTeachbackSummary,
  upsertSessionTeachback,
} from '@/lib/sessionBridge';

export async function OPTIONS(request: Request) {
  return corsOptionsResponse(request);
}

const VALID_STATUSES = new Set<TeachbackSessionStatus>([
  'pending',
  'passed',
  'needs_followup',
]);

const VALID_LANGUAGES = new Set<SessionLanguage>(['mr', 'hi', 'en']);

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonWithCors({ error: 'Invalid JSON body' }, { status: 400 }, request);
  }

  const payload = body as {
    sessionId?: unknown;
    result?: unknown;
    status?: unknown;
    missedMedicines?: unknown;
    completedAt?: unknown;
    language?: unknown;
  } | null;

  if (
    !payload ||
    typeof payload.sessionId !== 'string' ||
    !payload.sessionId.trim()
  ) {
    return jsonWithCors(
      { error: 'Expected sessionId string in payload' },
      { status: 400 },
      request
    );
  }

  const sessionId = payload.sessionId.trim();
  const hasResult = payload.result && typeof payload.result === 'object';
  const hasStatus =
    typeof payload.status === 'string' &&
    VALID_STATUSES.has(payload.status as TeachbackSessionStatus);

  if (!hasResult && !hasStatus) {
    return jsonWithCors(
      {
        error:
          'Expected { sessionId, result: TeachbackRecord } and/or { sessionId, status, missedMedicines }',
      },
      { status: 400 },
      request
    );
  }

  if (hasResult) {
    const result = payload.result as Partial<TeachbackRecord>;
    if (typeof result.rxId !== 'string' || typeof result.drug !== 'string') {
      return jsonWithCors(
        { error: 'Invalid teachback result: rxId and drug are required' },
        { status: 400 },
        request
      );
    }
    upsertSessionTeachback(sessionId, result as TeachbackRecord);
  }

  let missedMedicines: MissedMedicineRecord[] | undefined;
  if (Array.isArray(payload.missedMedicines)) {
    missedMedicines = payload.missedMedicines
      .filter(
        (item): item is Record<string, unknown> =>
          Boolean(item) && typeof item === 'object'
      )
      .map((item) => ({
        medicineName:
          typeof item.medicineName === 'string' ? item.medicineName : 'Unknown',
        attempts: typeof item.attempts === 'number' ? item.attempts : 2,
        lastAnswer:
          typeof item.lastAnswer === 'string' ? item.lastAnswer : undefined,
        reason: typeof item.reason === 'string' ? item.reason : undefined,
      }));
  }

  const language =
    typeof payload.language === 'string' &&
    VALID_LANGUAGES.has(payload.language as SessionLanguage)
      ? (payload.language as SessionLanguage)
      : undefined;

  const session = updateSessionTeachbackSummary(sessionId, {
    status: hasStatus
      ? (payload.status as TeachbackSessionStatus)
      : undefined,
    missedMedicines,
    completedAt:
      typeof payload.completedAt === 'string' ? payload.completedAt : undefined,
    language,
  });

  return jsonWithCors(
    {
      ok: true,
      sessionId,
      teachback: session.teachback,
      teachbackSummary: session.teachbackSummary,
    },
    { status: 200 },
    request
  );
}
