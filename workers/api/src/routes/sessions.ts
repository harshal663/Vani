import { Hono } from 'hono';
import {
  addDaysIso,
  addHoursIso,
  generateId,
  generateSecureToken,
  nowIso,
  VaniError,
} from '@vani/shared';
import {
  ConsentRequestSchema,
  CreateSessionRequestSchema,
  CreateShareTokenRequestSchema,
  type AgentState,
  type DoctorState,
  type PatientState,
} from '@vani/schema';
import type { VaniEnv } from '../config/env.js';
import { loadAuthorizedSession, requireAuth } from '../middleware/auth.js';
import { okJson, type AppVariables } from '../middleware/context.js';
import { VaniRepository } from '../repositories/db.js';
import { emitSessionEvent } from '../services/event-emitter.js';
import { hashTokenAtRest } from '../utils/crypto.js';

export function createSessionRoutes() {
  const app = new Hono<{ Bindings: VaniEnv; Variables: AppVariables }>();

  app.post('/sessions', requireAuth(['doctor']), async (c) => {
    const actor = c.get('actor')!;
    const config = c.get('config');
    const body = CreateSessionRequestSchema.parse(await c.req.json().catch(() => ({})));
    const repo = new VaniRepository(c.env.DB);

    const sessionId = generateId('sess');
    const rawPatientToken = `vani_pat_${generateSecureToken(32)}`;
    const patientTokenHash = await hashTokenAtRest(rawPatientToken, config.tokenPepper);
    const now = nowIso();
    const expiresAt = addHoursIso(now, config.sessionTtlHours);
    const retentionUntil = addDaysIso(now, config.dataRetentionDays);

    await repo.createSession({
      id: sessionId,
      clinic_id: actor.clinicId,
      doctor_id: actor.doctorId!,
      patient_label: body.patientLabel,
      preferred_language: body.preferredLanguage,
      patient_token_hash: patientTokenHash,
      patient_state: 'CONSENT_PENDING',
      doctor_state: null,
      agent_state: 'NOT_STARTED',
      consent_granted: 0,
      consent_version: null,
      consent_granted_at: null,
      human_assistance_required: 0,
      expires_at: expiresAt,
      retention_until: retentionUntil,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    });

    await repo.writeAudit({
      clinicId: actor.clinicId,
      sessionId,
      actorRole: 'doctor',
      actorId: actor.doctorId!,
      action: 'SESSION_CREATED',
      resourceType: 'session',
      resourceId: sessionId,
    });

    await emitSessionEvent(c.env, {
      type: 'SESSION_CREATED',
      sessionId,
      actorRole: 'doctor',
      payload: { patientState: 'CONSENT_PENDING' },
    });

    return okJson(
      c,
      {
        sessionId,
        clinicId: actor.clinicId,
        doctorId: actor.doctorId!,
        patientAccessToken: rawPatientToken,
        patientState: 'CONSENT_PENDING' as PatientState,
        doctorState: null,
        agentState: 'NOT_STARTED' as AgentState,
        expiresAt,
        createdAt: now,
      },
      201
    );
  });

  app.get('/sessions/:sessionId', requireAuth(['doctor', 'patient', 'caregiver']), async (c) => {
    const { session, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    const pDraft = await repo.getPatientDraft(session.id);
    const rxDraft = await repo.getPrescriptionDraft(session.id);
    const latestRx = await repo.getLatestRxVersion(session.id);

    return okJson(c, {
      sessionId: session.id,
      clinicId: session.clinic_id,
      doctorId: session.doctor_id,
      patientLabel: session.patient_label,
      patientState: session.patient_state as PatientState,
      doctorState: session.doctor_state as DoctorState | null,
      agentState: session.agent_state as AgentState,
      consentGranted: session.consent_granted === 1,
      consentVersion: session.consent_version,
      consentGrantedAt: session.consent_granted_at,
      patientDraftRevision: pDraft?.current_revision ?? 0,
      prescriptionDraftRevision: rxDraft?.current_revision ?? 0,
      latestRxVersionNumber: latestRx?.version_number ?? 0,
      humanAssistanceRequired: session.human_assistance_required === 1,
      expiresAt: session.expires_at,
      createdAt: session.created_at,
      updatedAt: session.updated_at,
      pollingFallbackRecommended: !c.env.SESSION_ROOM,
    });
  });

  app.post('/sessions/:sessionId/consent', requireAuth(['patient']), async (c) => {
    const { session, actor, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    const body = ConsentRequestSchema.parse(await c.req.json());

    if (!body.accepted) {
      throw new VaniError({
        code: 'CONSENT_REQUIRED',
        status: 403,
        message: 'Consent was declined; audio recording and interpretation cannot proceed.',
      });
    }

    const versionRow = await repo.findConsentVersion(body.consentVersion);
    if (!versionRow) {
      throw new VaniError({
        code: 'INVALID_INPUT',
        status: 400,
        message: `Unsupported consent version "${body.consentVersion}".`,
      });
    }

    if (session.consent_granted !== 1) {
      await repo.updateSessionConsent(session.id, body.consentVersion);
      await repo.writeAudit({
        clinicId: session.clinic_id,
        sessionId: session.id,
        actorRole: actor.role,
        actorId: actor.actorId,
        action: 'CONSENT_COMPLETED',
        resourceType: 'session',
        resourceId: session.id,
        metadata: { consentVersion: body.consentVersion },
      });

      await emitSessionEvent(c.env, {
        type: 'CONSENT_COMPLETED',
        sessionId: session.id,
        actorRole: actor.role,
        payload: { consentVersion: body.consentVersion, patientState: 'READY_TO_RECORD' },
      });
    }

    const updated = (await repo.findSessionById(session.id))!;
    return okJson(c, {
      sessionId: updated.id,
      consentGranted: updated.consent_granted === 1,
      consentVersion: updated.consent_version,
      consentGrantedAt: updated.consent_granted_at,
      patientState: updated.patient_state as PatientState,
    });
  });

  app.get('/sessions/:sessionId/ws', requireAuth(['doctor', 'patient', 'caregiver']), async (c) => {
    const { session, actor } = await loadAuthorizedSession(c, c.req.param('sessionId'));

    if (!c.env.SESSION_ROOM) {
      return okJson(c, {
        websocketAvailable: false,
        pollingEndpoint: `/api/v1/sessions/${encodeURIComponent(session.id)}`,
        message: 'WebSocket Durable Object binding unavailable; use session retrieval endpoint for polling recovery.',
      });
    }

    const roomId = c.env.SESSION_ROOM.idFromName(session.id);
    const stub = c.env.SESSION_ROOM.get(roomId);

    const headers = new Headers(c.req.raw.headers);
    headers.set('X-Vani-Authorized-Session-Id', session.id);
    headers.set('X-Vani-Actor-Role', actor.role);
    headers.set('X-Vani-Actor-Id', actor.actorId);

    // If not a WebSocket upgrade request, return recent buffered room events for reconnect recovery
    if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') {
      const eventsResp = await stub.fetch('https://session-room.internal/events', { headers });
      const parsed = (await eventsResp.json()) as { events?: unknown[] };
      return okJson(c, {
        sessionId: session.id,
        websocketEndpoint: `/api/v1/sessions/${encodeURIComponent(session.id)}/ws`,
        pollingEndpoint: `/api/v1/sessions/${encodeURIComponent(session.id)}`,
        recentEvents: parsed.events ?? [],
      });
    }

    return stub.fetch(new Request(c.req.url, { headers }));
  });

  app.post('/sessions/:sessionId/share', requireAuth(['doctor']), async (c) => {
    const { session, actor, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    const config = c.get('config');
    const body = CreateShareTokenRequestSchema.parse(await c.req.json().catch(() => ({})));

    const shareId = generateId('shr');
    const rawShareToken = `vani_shr_${generateSecureToken(32)}`;
    const tokenHash = await hashTokenAtRest(rawShareToken, config.tokenPepper);
    const now = nowIso();
    const expiresAt = addHoursIso(now, body.expiresInHours);

    await repo.createShareToken({
      id: shareId,
      session_id: session.id,
      clinic_id: session.clinic_id,
      created_by_doctor_id: actor.doctorId!,
      token_hash: tokenHash,
      scope: body.scope,
      recipient_label: body.recipientLabel ?? null,
      expires_at: expiresAt,
      revoked_at: null,
      created_at: now,
    });

    await repo.writeAudit({
      clinicId: session.clinic_id,
      sessionId: session.id,
      actorRole: 'doctor',
      actorId: actor.doctorId!,
      action: 'SHARE_TOKEN_CREATED',
      resourceType: 'share_token',
      resourceId: shareId,
      metadata: { scope: body.scope, expiresAt },
    });

    return okJson(
      c,
      {
        shareId,
        sessionId: session.id,
        shareToken: rawShareToken,
        scope: body.scope,
        expiresAt,
      },
      201
    );
  });

  app.delete('/share/:shareId', requireAuth(['doctor']), async (c) => {
    const actor = c.get('actor')!;
    const shareId = c.req.param('shareId') ?? '';
    const repo = new VaniRepository(c.env.DB);

    const changes = await repo.revokeShareToken(shareId, actor.clinicId);
    if (changes === 0) {
      throw new VaniError({
        code: 'NOT_FOUND',
        status: 404,
        message: 'Active share token not found in your clinic.',
      });
    }

    await repo.writeAudit({
      clinicId: actor.clinicId,
      actorRole: 'doctor',
      actorId: actor.doctorId!,
      action: 'SHARE_TOKEN_REVOKED',
      resourceType: 'share_token',
      resourceId: shareId,
    });

    return okJson(c, { shareId, revoked: true });
  });

  app.delete('/sessions/:sessionId', requireAuth(['doctor']), async (c) => {
    const { session, actor, repo } = await loadAuthorizedSession(c, c.req.param('sessionId'));
    await repo.deleteSessionHard(session.id);

    await repo.writeAudit({
      clinicId: actor.clinicId,
      sessionId: session.id,
      actorRole: 'doctor',
      actorId: actor.doctorId!,
      action: 'SESSION_DELETED',
      resourceType: 'session',
      resourceId: session.id,
    });

    return okJson(c, { sessionId: session.id, deleted: true });
  });

  return app;
}
