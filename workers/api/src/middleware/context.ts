import type { Context, Next } from 'hono';
import { generateId, SCHEMA_VERSION } from '@vani/shared';
import type { ActorRole } from '@vani/schema';
import type { RuntimeConfig, VaniEnv } from '../config/env.js';

export interface AuthenticatedActor {
  role: ActorRole;
  actorId: string;
  clinicId: string;
  doctorId?: string;
  sessionId?: string;
  shareId?: string;
  rawTokenHash?: string;
}

export interface AppVariables {
  requestId: string;
  config: RuntimeConfig;
  actor?: AuthenticatedActor;
}

export type VaniContext = Context<{ Bindings: VaniEnv; Variables: AppVariables }>;

export function okJson<T>(c: VaniContext, data: T, status: 200 | 201 = 200): Response {
  return c.json(
    {
      success: true as const,
      data,
      meta: {
        requestId: c.get('requestId'),
        schemaVersion: SCHEMA_VERSION,
      },
    },
    status
  );
}

export async function requestIdMiddleware(c: VaniContext, next: Next) {
  const incoming = c.req.header('X-Request-Id');
  const requestId =
    incoming && /^[a-zA-Z0-9_-]{6,64}$/.test(incoming) ? incoming : generateId('req');
  c.set('requestId', requestId);
  await next();
  c.header('X-Request-Id', requestId);
}
