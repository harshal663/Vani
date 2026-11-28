import { Hono } from 'hono';
import {
  TeachbackAnswerRequestSchema,
  TeachbackReplayRequestSchema,
  TeachbackStartRequestSchema,
} from '@vani/schema';
import type { VaniEnv } from '../config/env.js';
import { loadAuthorizedSession, requireAuth } from '../middleware/auth.js';
import { okJson, type AppVariables } from '../middleware/context.js';
import { AudioService } from '../services/audio-service.js';
import { DoctorService } from '../services/doctor-service.js';
import { PatientService } from '../services/patient-service.js';
import { QuotaService } from '../services/quota-service.js';
import { TeachbackService } from '../services/teachback-service.js';

export function createAgentRoutes() {
  const app = new Hono<{ Bindings: VaniEnv; Variables: AppVariables }>();

  const buildTeachbackService = (
    c: { get: (k: 'config') => ReturnType<typeof import('../config/env.js').parseRuntimeConfig>; env: VaniEnv },
    repo: import('../repositories/db.js').VaniRepository
  ) => {
    const config = c.get('config');
    const quota = new QuotaService(repo, config);
    const audio = new AudioService(repo, c.env, config, quota);
    const patientService = new PatientService(repo, c.env, config, quota, audio);
    const doctorService = new DoctorService(repo, c.env, patientService);
    return new TeachbackService(repo, c.env, config, quota, audio, doctorService);
  };

  // Caregiver tokens are strictly excluded from starting or submitting patient quiz answers
  app.post('/sessions/:sessionId/agent/start', requireAuth(['patient']), async (c) => {
    const { session, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    const body = TeachbackStartRequestSchema.parse(await c.req.json().catch(() => ({})));
    const svc = buildTeachbackService(c, repo);
    const res = await svc.start(session, body);
    return okJson(c, res);
  });

  app.get('/sessions/:sessionId/agent/question', requireAuth(['patient']), async (c) => {
    const { session, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    const svc = buildTeachbackService(c, repo);
    const res = await svc.getCurrentQuestion(session);
    return okJson(c, res);
  });

  app.post('/sessions/:sessionId/agent/answer', requireAuth(['patient']), async (c) => {
    const { session, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    const rawBody = await c.req.json();
    const headerKey = c.req.header('X-Idempotency-Key');
    const body = TeachbackAnswerRequestSchema.parse({
      ...rawBody,
      idempotencyKey: rawBody.idempotencyKey ?? headerKey ?? undefined,
    });
    const svc = buildTeachbackService(c, repo);
    const res = await svc.submitAnswer(session, body);
    return okJson(c, res);
  });

  app.post('/sessions/:sessionId/agent/replay', requireAuth(['patient']), async (c) => {
    const { session, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    const body = TeachbackReplayRequestSchema.parse(await c.req.json().catch(() => ({})));
    const svc = buildTeachbackService(c, repo);
    const res = await svc.replayInstruction(session, body);
    return okJson(c, res);
  });

  app.get('/sessions/:sessionId/agent/progress', requireAuth(['doctor', 'patient', 'caregiver']), async (c) => {
    const { session, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    const svc = buildTeachbackService(c, repo);
    const res = await svc.getProgress(session);
    return okJson(c, res);
  });

  return app;
}
