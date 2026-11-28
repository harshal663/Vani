import { Hono } from 'hono';
import { addHoursIso, generateId, generateSecureToken, nowIso, VaniError } from '@vani/shared';
import { LoginRequestSchema } from '@vani/schema';
import type { VaniEnv } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { okJson, type AppVariables } from '../middleware/context.js';
import { VaniRepository } from '../repositories/db.js';
import { hashTokenAtRest, verifyPassword } from '../utils/crypto.js';

export function createHealthAndAuthRoutes() {
  const app = new Hono<{ Bindings: VaniEnv; Variables: AppVariables }>();

  app.get('/health', (c) => {
    const config = c.get('config');
    return okJson(c, {
      status: 'ok',
      service: 'vani-api',
      environment: config.environment,
      zeroCostMode: !config.enableLiveStt && !config.enableLiveTts && !config.enableLiveTranslation,
      providers: {
        stt: config.enableLiveStt ? config.sttProvider : 'mock',
        sttModel: config.museSttModel,
        tts: config.enableLiveTts ? config.ttsProvider : 'mock',
        ttsVoice: config.ttsPrimaryVoice,
        translation: config.enableLiveTranslation ? 'live' : 'mock',
        r2Cache: config.enableR2Cache ? 'enabled' : 'disabled',
      },
      timestamp: nowIso(),
    });
  });

  app.post('/auth/login', async (c) => {
    const body = LoginRequestSchema.parse(await c.req.json());
    const config = c.get('config');
    const repo = new VaniRepository(c.env.DB);

    const doctor = await repo.findDoctorByEmail(body.email);
    if (!doctor) {
      throw new VaniError({
        code: 'UNAUTHORIZED',
        status: 401,
        message: 'Invalid email or password.',
      });
    }

    const auth = await repo.findDoctorAuth(doctor.id);
    if (!auth) {
      throw new VaniError({
        code: 'UNAUTHORIZED',
        status: 401,
        message: 'Doctor credentials are not provisioned.',
      });
    }

    const valid = await verifyPassword(
      body.password,
      auth.password_hash,
      auth.password_salt,
      auth.password_iterations
    );
    if (!valid) {
      throw new VaniError({
        code: 'UNAUTHORIZED',
        status: 401,
        message: 'Invalid email or password.',
      });
    }

    const rawToken = `vani_doc_${generateSecureToken(32)}`;
    const tokenHash = await hashTokenAtRest(rawToken, config.tokenPepper);
    const now = nowIso();
    const expiresAt = addHoursIso(now, 12);

    await repo.createDoctorAuthToken({
      id: generateId('dtok'),
      doctor_id: doctor.id,
      clinic_id: doctor.clinic_id,
      token_hash: tokenHash,
      expires_at: expiresAt,
      revoked_at: null,
      created_at: now,
    });

    await repo.writeAudit({
      clinicId: doctor.clinic_id,
      actorRole: 'doctor',
      actorId: doctor.id,
      action: 'DOCTOR_LOGIN',
      resourceType: 'doctor',
      resourceId: doctor.id,
    });

    return okJson(c, {
      accessToken: rawToken,
      expiresAt,
      doctor: {
        doctorId: doctor.id,
        clinicId: doctor.clinic_id,
        displayName: doctor.display_name,
        email: doctor.email,
      },
    });
  });

  app.post('/auth/logout', requireAuth(['doctor']), async (c) => {
    const actor = c.get('actor')!;
    const repo = new VaniRepository(c.env.DB);
    if (actor.rawTokenHash) {
      await repo.revokeDoctorAuthToken(actor.rawTokenHash);
    }

    await repo.writeAudit({
      clinicId: actor.clinicId,
      actorRole: 'doctor',
      actorId: actor.actorId,
      action: 'DOCTOR_LOGOUT',
      resourceType: 'doctor',
      resourceId: actor.actorId,
    });

    return okJson(c, { loggedOut: true });
  });

  return app;
}
