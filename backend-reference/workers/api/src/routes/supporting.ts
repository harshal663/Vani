import { Hono } from 'hono';
import { nowIso } from '@vani/shared';
import type { VaniEnv } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { okJson, type AppVariables } from '../middleware/context.js';
import { VaniRepository } from '../repositories/db.js';
import { QuotaService } from '../services/quota-service.js';

export function createSupportingRoutes() {
  const app = new Hono<{ Bindings: VaniEnv; Variables: AppVariables }>();

  app.get('/dashboard', requireAuth(['doctor']), async (c) => {
    const actor = c.get('actor')!;
    const repo = new VaniRepository(c.env.DB);
    const sessions = await repo.listClinicSessions(actor.clinicId, 100);

    const summary = {
      clinicId: actor.clinicId,
      totalSessions: sessions.length,
      awaitingPatientApproval: sessions.filter((s) => s.patient_state === 'AWAITING_PATIENT_APPROVAL').length,
      waitingForDoctor: sessions.filter((s) => s.patient_state === 'WAITING_FOR_DOCTOR' && s.doctor_state !== 'PRESCRIPTION_DELIVERED').length,
      prescriptionsDelivered: sessions.filter((s) => s.doctor_state === 'PRESCRIPTION_DELIVERED').length,
      teachbackCompleted: sessions.filter((s) => s.agent_state === 'COMPLETED').length,
      humanAssistanceRequired: sessions.filter((s) => s.human_assistance_required === 1).length,
      sessions: sessions.map((s) => ({
        sessionId: s.id,
        patientLabel: s.patient_label,
        patientState: s.patient_state,
        doctorState: s.doctor_state,
        agentState: s.agent_state,
        humanAssistanceRequired: s.human_assistance_required === 1,
        updatedAt: s.updated_at,
        expiresAt: s.expires_at,
      })),
    };

    return okJson(c, summary);
  });

  app.get('/dashboard/export', requireAuth(['doctor']), async (c) => {
    const actor = c.get('actor')!;
    const repo = new VaniRepository(c.env.DB);
    const sessions = await repo.listClinicSessions(actor.clinicId, 500);

    const format = c.req.query('format') ?? 'json';
    if (format === 'csv') {
      const header = 'session_id,patient_label,patient_state,doctor_state,agent_state,human_assistance_required,created_at,updated_at';
      const rows = sessions.map((s) =>
        [
          s.id,
          `"${s.patient_label.replace(/"/g, '""')}"`,
          s.patient_state,
          s.doctor_state ?? '',
          s.agent_state,
          s.human_assistance_required,
          s.created_at,
          s.updated_at,
        ].join(',')
      );
      return new Response([header, ...rows].join('\n'), {
        status: 200,
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': 'attachment; filename="vani-dashboard-export.csv"',
          'cache-control': 'private, no-store',
        },
      });
    }

    return okJson(c, {
      clinicId: actor.clinicId,
      exportedAt: nowIso(),
      recordCount: sessions.length,
      // Export contains operational summary only; excludes raw audio or tokens
      records: sessions.map((s) => ({
        sessionId: s.id,
        patientLabel: s.patient_label,
        patientState: s.patient_state,
        doctorState: s.doctor_state,
        agentState: s.agent_state,
        consentGranted: s.consent_granted === 1,
        humanAssistanceRequired: s.human_assistance_required === 1,
        createdAt: s.created_at,
        updatedAt: s.updated_at,
      })),
    });
  });

  app.get('/usage', requireAuth(['doctor']), async (c) => {
    const config = c.get('config');
    const repo = new VaniRepository(c.env.DB);
    const quota = new QuotaService(repo, config);
    const report = await quota.getUsageReport();
    return okJson(c, report);
  });

  return app;
}
