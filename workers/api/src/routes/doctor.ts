import { Hono } from 'hono';
import { VaniError } from '@vani/shared';
import {
  DoctorApproveRequestSchema,
  DoctorImproveRequestSchema,
  DoctorParseRequestSchema,
} from '@vani/schema';
import type { VaniEnv } from '../config/env.js';
import { loadAuthorizedSession, requireAuth } from '../middleware/auth.js';
import { okJson, type AppVariables } from '../middleware/context.js';
import { AudioService } from '../services/audio-service.js';
import { DoctorService } from '../services/doctor-service.js';
import { PatientService } from '../services/patient-service.js';
import { QuotaService } from '../services/quota-service.js';

export function createDoctorAndPrescriptionRoutes() {
  const app = new Hono<{ Bindings: VaniEnv; Variables: AppVariables }>();

  const buildServices = (
    c: { get: (k: 'config') => ReturnType<typeof import('../config/env.js').parseRuntimeConfig>; env: VaniEnv },
    repo: import('../repositories/db.js').VaniRepository
  ) => {
    const config = c.get('config');
    const quota = new QuotaService(repo, config);
    const audio = new AudioService(repo, c.env, config, quota);
    const patientService = new PatientService(repo, c.env, config, quota, audio);
    const doctorService = new DoctorService(repo, c.env, patientService);
    return { config, quota, audio, doctorService };
  };

  app.get('/sessions/:sessionId/doctor/patient-brief', requireAuth(['doctor']), async (c) => {
    const { session, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    const { doctorService } = buildServices(c, repo);
    const brief = await doctorService.getApprovedPatientBrief(session);
    return okJson(c, brief);
  });

  app.post('/sessions/:sessionId/doctor/parse', requireAuth(['doctor']), async (c) => {
    const { session, actor, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    const body = DoctorParseRequestSchema.parse(await c.req.json());
    const { doctorService } = buildServices(c, repo);
    const result = await doctorService.parseAndDraft(session, actor.doctorId!, body);
    return okJson(c, result);
  });

  app.get('/sessions/:sessionId/doctor/draft', requireAuth(['doctor']), async (c) => {
    const { session, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    const { doctorService } = buildServices(c, repo);
    const draft = await doctorService.getDraft(session);
    return okJson(c, draft);
  });

  app.post('/sessions/:sessionId/doctor/improve', requireAuth(['doctor']), async (c) => {
    const { session, actor, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    const body = DoctorImproveRequestSchema.parse(await c.req.json());
    const { doctorService } = buildServices(c, repo);
    const result = await doctorService.improveDraft(session, actor.doctorId!, body);
    return okJson(c, result);
  });

  app.post('/sessions/:sessionId/doctor/approve', requireAuth(['doctor']), async (c) => {
    const { session, actor, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    const rawBody = await c.req.json();
    const headerKey = c.req.header('X-Idempotency-Key');
    const body = DoctorApproveRequestSchema.parse({
      ...rawBody,
      idempotencyKey: rawBody.idempotencyKey ?? headerKey ?? undefined,
    });
    const { doctorService } = buildServices(c, repo);
    const approved = await doctorService.approveDraft(session, actor.doctorId!, body);
    return okJson(c, approved, 201);
  });

  // --- Approved prescription retrieval (doctor | patient | caregiver read-only) ---
  app.get('/sessions/:sessionId/prescription', requireAuth(['doctor', 'patient', 'caregiver']), async (c) => {
    const { session, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    const { doctorService } = buildServices(c, repo);
    const approved = await doctorService.getLatestApprovedPrescription(session);
    return okJson(c, approved);
  });

  app.get('/sessions/:sessionId/prescription/history', requireAuth(['doctor', 'patient', 'caregiver']), async (c) => {
    const { session, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    const { doctorService } = buildServices(c, repo);
    const history = await doctorService.getPrescriptionHistory(session);
    return okJson(c, { sessionId: session.id, versions: history });
  });

  app.get('/sessions/:sessionId/prescription/audio', requireAuth(['doctor', 'patient', 'caregiver']), async (c) => {
    const { session, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    const { audio, doctorService } = buildServices(c, repo);

    const format = c.req.query('format');
    const cacheId = c.req.query('cacheId');

    // Authorized binary audio streaming for a specific session-scoped cache item
    if (format === 'binary' && cacheId) {
      const cached = await repo.findAudioCacheById(cacheId);
      if (!cached || (cached.session_id !== null && cached.session_id !== session.id)) {
        throw new VaniError({
          code: 'NOT_FOUND',
          status: 404,
          message: 'Authorized audio asset not found or invalidated.',
        });
      }
      if (!cached.audio_base64) {
        throw new VaniError({
          code: 'SPEECH_SERVICE_UNAVAILABLE',
          status: 503,
          message: 'Audio binary payload unavailable.',
          retryable: true,
        });
      }
      const binary = Uint8Array.from(atob(cached.audio_base64), (ch) => ch.charCodeAt(0));
      return new Response(binary, {
        status: 200,
        headers: {
          'content-type': 'audio/mpeg',
          'cache-control': 'private, no-store',
          'x-vani-provider-mode': cached.provider_mode,
          'x-vani-content-hash': cached.content_hash,
        },
      });
    }

    const latestRx = await doctorService.getLatestApprovedPrescription(session);
    const itemId = c.req.query('itemId');
    let marathiText = latestRx.marathiFullSummary;
    let refId = latestRx.rxVersionId;

    if (itemId) {
      const found = latestRx.marathiInstructions.find((m) => m.itemId === itemId);
      if (!found) {
        throw new VaniError({
          code: 'NOT_FOUND',
          status: 404,
          message: `Prescription item "${itemId}" not found in latest approved version.`,
        });
      }
      marathiText = found.marathiText;
      refId = found.itemId;
    }

    const synth = await audio.getOrSynthesize({
      sessionId: session.id,
      scope: 'prescription',
      referenceId: refId,
      referenceVersion: latestRx.versionNumber,
      text: marathiText,
      templateVersion: latestRx.templateVersion,
      preferFallbackVoice: c.req.query('voice') === 'fallback',
    });

    if (format === 'binary') {
      if (!synth.audioAvailable || !synth.audioDataUrl) {
        throw new VaniError({
          code: 'SPEECH_SERVICE_UNAVAILABLE',
          status: 503,
          message: 'Prescription audio is currently unavailable; display Marathi text instructions.',
          retryable: true,
        });
      }
      const base64 = synth.audioDataUrl.replace(/^data:audio\/mpeg;base64,/, '');
      const binary = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
      return new Response(binary, {
        status: 200,
        headers: {
          'content-type': 'audio/mpeg',
          'cache-control': 'private, no-store',
          'x-vani-rx-version': String(latestRx.versionNumber),
          'x-vani-provider-mode': synth.providerMode,
        },
      });
    }

    return okJson(c, {
      sessionId: session.id,
      rxVersionId: latestRx.rxVersionId,
      rxVersionNumber: latestRx.versionNumber,
      templateVersion: latestRx.templateVersion,
      voiceName: synth.voiceName,
      mimeType: 'audio/mpeg' as const,
      audioAvailable: synth.audioAvailable,
      providerMode: synth.providerMode,
      cacheHit: synth.cacheHit,
      contentHash: synth.contentHash,
      marathiText,
      authorizedAudioUrl: synth.authorizedAudioUrl,
      audioDataUrl: synth.audioDataUrl,
    });
  });

  return app;
}
