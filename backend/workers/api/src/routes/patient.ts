import { Hono } from 'hono';
import {
  PatientApproveRequestSchema,
  PatientImproveRequestSchema,
  PatientInterpretRequestSchema,
  PatientTranscribeRequestSchema,
} from '@vani/schema';
import type { VaniEnv } from '../config/env.js';
import { loadAuthorizedSession, requireAuth } from '../middleware/auth.js';
import { okJson, type AppVariables } from '../middleware/context.js';
import { AudioService } from '../services/audio-service.js';
import { PatientService } from '../services/patient-service.js';
import { QuotaService } from '../services/quota-service.js';

export function createPatientRoutes() {
  const app = new Hono<{ Bindings: VaniEnv; Variables: AppVariables }>();

  const buildPatientService = (c: { get: (k: 'config') => ReturnType<typeof import('../config/env.js').parseRuntimeConfig>; env: VaniEnv }, repo: import('../repositories/db.js').VaniRepository) => {
    const config = c.get('config');
    const quota = new QuotaService(repo, config);
    const audio = new AudioService(repo, c.env, config, quota);
    return new PatientService(repo, c.env, config, quota, audio);
  };

  app.post('/sessions/:sessionId/patient/transcribe', requireAuth(['patient']), async (c) => {
    const { session, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    const body = PatientTranscribeRequestSchema.parse(await c.req.json());
    const svc = buildPatientService(c, repo);
    const result = await svc.transcribe(session, body);
    return okJson(c, result);
  });

  app.post('/sessions/:sessionId/patient/interpret', requireAuth(['patient']), async (c) => {
    const { session, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    const body = PatientInterpretRequestSchema.parse(await c.req.json());
    const svc = buildPatientService(c, repo);
    const draft = await svc.interpret(session, body);
    return okJson(c, draft);
  });

  app.get('/sessions/:sessionId/patient/draft', requireAuth(['patient']), async (c) => {
    const { session, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    const svc = buildPatientService(c, repo);
    const draft = await svc.getDraft(session);
    return okJson(c, draft);
  });

  app.post('/sessions/:sessionId/patient/listen', requireAuth(['patient']), async (c) => {
    const { session, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    const svc = buildPatientService(c, repo);
    const listenRes = await svc.listen(session);
    return okJson(c, listenRes);
  });

  app.post('/sessions/:sessionId/patient/improve', requireAuth(['patient']), async (c) => {
    const { session, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    const body = PatientImproveRequestSchema.parse(await c.req.json());
    const svc = buildPatientService(c, repo);
    const res = await svc.improve(session, body);
    return okJson(c, res);
  });

  app.post('/sessions/:sessionId/patient/approve', requireAuth(['patient']), async (c) => {
    const { session, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    const rawBody = await c.req.json();
    const headerKey = c.req.header('X-Idempotency-Key');
    const body = PatientApproveRequestSchema.parse({
      ...rawBody,
      idempotencyKey: rawBody.idempotencyKey ?? headerKey ?? undefined,
    });
    const svc = buildPatientService(c, repo);
    const res = await svc.approve(session, body);
    return okJson(c, res);
  });

  return app;
}
