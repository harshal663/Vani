import type { Next } from 'hono';
import { isExpired, VaniError } from '@vani/shared';
import type { ActorRole } from '@vani/schema';
import { VaniRepository, type SessionRow } from '../repositories/db.js';
import { hashTokenAtRest } from '../utils/crypto.js';
import type { AuthenticatedActor, VaniContext } from './context.js';

function extractBearerToken(c: VaniContext): string | null {
  const auth = c.req.header('Authorization');
  if (auth && auth.startsWith('Bearer ')) {
    const t = auth.slice(7).trim();
    if (t.length > 0) return t;
  }
  const patientHeader = c.req.header('X-Patient-Token')?.trim();
  if (patientHeader) return patientHeader;

  const shareHeader = c.req.header('X-Share-Token')?.trim();
  if (shareHeader) return shareHeader;

  // Support WebSocket query token fallback when browser WebSocket API cannot set custom headers
  if (c.req.header('Upgrade')?.toLowerCase() === 'websocket' || c.req.path.endsWith('/ws')) {
    const qToken = c.req.query('token')?.trim();
    if (qToken) return qToken;
  }

  return null;
}

/**
 * Resolves the caller's role (doctor | patient | caregiver) by hashing the presented token
 * and checking D1 hashed token stores. Never stores or compares plaintext tokens in DB.
 */
export async function resolveActor(c: VaniContext): Promise<AuthenticatedActor | null> {
  const rawToken = extractBearerToken(c);
  if (!rawToken) return null;

  const config = c.get('config');
  const repo = new VaniRepository(c.env.DB);
  const tokenHash = await hashTokenAtRest(rawToken, config.tokenPepper);

  // 1. Doctor auth token
  const docToken = await repo.findDoctorAuthTokenByHash(tokenHash);
  if (docToken) {
    if (isExpired(docToken.expires_at)) {
      throw new VaniError({
        code: 'UNAUTHORIZED',
        status: 401,
        message: 'Doctor authentication token has expired.',
      });
    }
    return {
      role: 'doctor',
      actorId: docToken.doctor_id,
      clinicId: docToken.clinic_id,
      doctorId: docToken.doctor_id,
      rawTokenHash: tokenHash,
    };
  }

  // 2. Patient session token
  const patientSession = await repo.findSessionByPatientTokenHash(tokenHash);
  if (patientSession) {
    if (isExpired(patientSession.expires_at)) {
      throw new VaniError({
        code: 'EXPIRED_SESSION',
        status: 410,
        message: 'Consultation session has expired.',
      });
    }
    return {
      role: 'patient',
      actorId: `patient:${patientSession.id}`,
      clinicId: patientSession.clinic_id,
      sessionId: patientSession.id,
      rawTokenHash: tokenHash,
    };
  }

  // 3. Caregiver read-only share token
  const shareToken = await repo.findShareTokenByHash(tokenHash);
  if (shareToken) {
    if (isExpired(shareToken.expires_at)) {
      throw new VaniError({
        code: 'UNAUTHORIZED',
        status: 401,
        message: 'Caregiver share token has expired.',
      });
    }
    return {
      role: 'caregiver',
      actorId: `caregiver:${shareToken.id}`,
      clinicId: shareToken.clinic_id,
      sessionId: shareToken.session_id,
      shareId: shareToken.id,
      rawTokenHash: tokenHash,
    };
  }

  return null;
}

export function requireAuth(allowedRoles: ActorRole[]) {
  return async function authMiddleware(c: VaniContext, next: Next) {
    const actor = await resolveActor(c);
    if (!actor) {
      throw new VaniError({
        code: 'UNAUTHORIZED',
        status: 401,
        message: 'Valid authentication credentials are required.',
      });
    }
    if (!allowedRoles.includes(actor.role)) {
      throw new VaniError({
        code: 'FORBIDDEN',
        status: 403,
        message: `Role "${actor.role}" is not authorized to perform this action.`,
      });
    }
    c.set('actor', actor);
    await next();
  };
}

/**
 * Loads and validates session isolation & expiry for the authenticated actor.
 * Prevents cross-clinic and cross-session access.
 */
export async function loadAuthorizedSession(
  c: VaniContext,
  sessionId: string | undefined
): Promise<{ session: SessionRow; actor: AuthenticatedActor; repo: VaniRepository }> {
  const actor = c.get('actor');
  if (!actor) {
    throw new VaniError({
      code: 'UNAUTHORIZED',
      status: 401,
      message: 'Authentication required.',
    });
  }

  if (!sessionId) {
    throw new VaniError({
      code: 'INVALID_SESSION',
      status: 400,
      message: 'Session identifier is required.',
    });
  }

  const repo = new VaniRepository(c.env.DB);
  const session = await repo.findSessionById(sessionId);
  if (!session) {
    throw new VaniError({
      code: 'INVALID_SESSION',
      status: 404,
      message: 'Consultation session not found.',
    });
  }

  if (isExpired(session.expires_at)) {
    throw new VaniError({
      code: 'EXPIRED_SESSION',
      status: 410,
      message: 'Consultation session has expired.',
    });
  }

  // Enforce strict clinic and session isolation
  if (actor.role === 'doctor') {
    if (session.clinic_id !== actor.clinicId) {
      throw new VaniError({
        code: 'FORBIDDEN',
        status: 403,
        message: 'Cross-clinic session access is forbidden.',
      });
    }
  } else if (actor.role === 'patient' || actor.role === 'caregiver') {
    if (actor.sessionId !== session.id) {
      throw new VaniError({
        code: 'FORBIDDEN',
        status: 403,
        message: 'Cross-session access is forbidden.',
      });
    }
  }

  return { session, actor, repo };
}
