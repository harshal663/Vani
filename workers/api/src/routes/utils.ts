// purpose: Shared JSON validation, session authorization/isolation, and SessionRoom event emission helpers for routes.
import type { Context } from 'hono';
import type { z } from 'zod';
import type { WsEvent } from '@vani/schema';
import { VaniDbRepo } from '../db/repo.js';
import type { SessionRecord } from '../db/types.js';
import { timingSafeEqualHex } from '../middleware/auth.js';
import type { AppEnv, AuthContext, Env } from '../middleware/context.js';
import { ApiError } from '../middleware/error.js';

export function nowEpochSec(): number {
  return Math.floor(Date.now() / 1000);
}

export function getRepo(env: Env): VaniDbRepo {
  if (!env?.DB || typeof env.DB.prepare !== 'function') {
    throw new ApiError({
      code: 'INTERNAL_ERROR',
      title: 'Database Unavailable',
      detail: 'D1 database binding is not configured.',
    });
  }
  return new VaniDbRepo(env.DB);
}

export async function parseJsonBody<T extends z.ZodTypeAny>(
  c: Context<AppEnv>,
  schema: T
): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new ApiError({
      code: 'VALIDATION_ERROR',
      title: 'Invalid JSON',
      detail: 'Request body must be valid JSON.',
    });
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new ApiError({
      code: 'VALIDATION_ERROR',
      title: 'Validation Failed',
      detail: 'Request body failed schema validation.',
      errors: parsed.error.issues.map((issue) => ({
        field: issue.path.length > 0 ? issue.path.join('.') : undefined,
        code: issue.code,
        message: issue.message,
      })),
    });
  }

  return parsed.data;
}

export async function loadAuthorizedSession(
  c: Context<AppEnv>,
  sessionId: string,
  options?: { allowExpired?: boolean; allowClosed?: boolean }
): Promise<{ repo: VaniDbRepo; session: SessionRecord; auth: AuthContext }> {
  const auth = c.get('auth');
  if (!auth) {
    throw new ApiError({
      code: 'UNAUTHORIZED',
      title: 'Unauthorized',
      detail: 'Authentication context is missing.',
    });
  }

  const repo = getRepo(c.env);
  const session = await repo.getSessionById(sessionId);
  if (!session) {
    throw new ApiError({
      code: 'NOT_FOUND',
      title: 'Session Not Found',
      detail: `Session "${sessionId}" was not found.`,
    });
  }

  if (auth.role === 'doctor') {
    if (session.clinicId !== auth.clinicId) {
      throw new ApiError({
        code: 'FORBIDDEN',
        title: 'Forbidden',
        detail: 'Cross-clinic access to session is prohibited.',
      });
    }
  } else if (!timingSafeEqualHex(auth.tokenHash, session.tokenHash.toLowerCase())) {
    throw new ApiError({
      code: 'FORBIDDEN',
      title: 'Forbidden',
      detail: 'Session token does not match this session.',
    });
  }

  if (!options?.allowExpired && session.expiresAt <= nowEpochSec()) {
    throw new ApiError({
      code: 'SESSION_EXPIRED',
      title: 'Session Expired',
      detail: `Session "${sessionId}" has expired.`,
    });
  }

  if (!options?.allowClosed && session.status === 'closed') {
    throw new ApiError({
      code: 'INVALID_STATE',
      title: 'Session Closed',
      detail: `Session "${sessionId}" is closed.`,
    });
  }

  return { repo, session, auth };
}

export async function emitToSessionRoom(
  env: Env | undefined,
  sessionId: string,
  event: WsEvent
): Promise<void> {
  const ns = env?.SESSION_ROOM;
  if (!ns || typeof ns.idFromName !== 'function' || typeof ns.get !== 'function') {
    return;
  }
  const stub = ns.get(ns.idFromName(sessionId));
  await stub.fetch('https://session-room/emit', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Vani-Session-Id': sessionId,
    },
    body: JSON.stringify(event),
  });
}

export function parsePositiveNumber(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function waitUntilSafe(c: Context<AppEnv>, promise: Promise<unknown>): void {
  try {
    c.executionCtx.waitUntil(promise);
  } catch {
    void promise;
  }
}

export interface SttBudgetSnapshot {
  usedSeconds: number;
  remainingSeconds: number;
  maxSeconds: number;
}

export async function getDoSttBudget(
  env: Env | undefined,
  sessionId: string,
  maxSeconds: number
): Promise<SttBudgetSnapshot | null> {
  const ns = env?.SESSION_ROOM;
  if (!ns || typeof ns.idFromName !== 'function' || typeof ns.get !== 'function') {
    return null;
  }
  const stub = ns.get(ns.idFromName(sessionId));
  const res = await stub.fetch(
    `https://session-room/stt-budget?maxSeconds=${encodeURIComponent(String(maxSeconds))}`,
    {
      method: 'GET',
      headers: {
        'X-Vani-Session-Id': sessionId,
      },
    }
  );
  if (!res.ok) return null;
  return (await res.json()) as SttBudgetSnapshot;
}

export async function consumeDoSttBudget(
  env: Env | undefined,
  sessionId: string,
  consumeSeconds: number,
  maxSeconds: number
): Promise<SttBudgetSnapshot | null> {
  const ns = env?.SESSION_ROOM;
  if (!ns || typeof ns.idFromName !== 'function' || typeof ns.get !== 'function') {
    return null;
  }
  const stub = ns.get(ns.idFromName(sessionId));
  const res = await stub.fetch('https://session-room/stt-budget', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Vani-Session-Id': sessionId,
    },
    body: JSON.stringify({
      consumeSeconds,
      maxSeconds,
      sessionId,
    }),
  });
  if (res.status === 429) {
    throw new ApiError({
      code: 'STT_BUDGET_EXCEEDED',
      title: 'STT Budget Exceeded',
      detail: `Session "${sessionId}" exceeded the ${maxSeconds}s STT budget.`,
    });
  }
  if (!res.ok) {
    throw new ApiError({
      code: 'INTERNAL_ERROR',
      title: 'STT Budget Error',
      detail: 'Failed to update session STT budget.',
    });
  }
  return (await res.json()) as SttBudgetSnapshot;
}
