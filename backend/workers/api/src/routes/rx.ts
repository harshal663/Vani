// purpose: Prescription validation, atomic immutable lock, and latest-version retrieval routes.
import { Hono } from 'hono';
import { buildRxSummary } from '@vani/funnel';
import { RxLockRequestSchema } from '@vani/schema';
import { composePrescriptionSentence, normalizeSlots } from '@vani/templates';
import { requireAuth } from '../middleware/auth.js';
import type { AppEnv } from '../middleware/context.js';
import { ApiError } from '../middleware/error.js';
import { validateLockedPrescription } from '../safety/validate.js';
import { getDictionaryPayload } from './catalog.js';
import {
  emitToSessionRoom,
  loadAuthorizedSession,
  nowEpochSec,
  parseJsonBody,
} from './utils.js';

export const rxRoutes = new Hono<AppEnv>();

rxRoutes.post('/sessions/:id/rx/lock', requireAuth(['doctor']), async (c) => {
  const sessionId = c.req.param('id');
  const idempotencyKey = c.req.header('Idempotency-Key')?.trim();
  if (!idempotencyKey) {
    throw new ApiError({
      code: 'IDEMPOTENCY_CONFLICT',
      title: 'Missing Idempotency-Key',
      detail: 'Idempotency-Key header is required for prescription lock.',
    });
  }

  const body = await parseJsonBody(c, RxLockRequestSchema);
  const { repo, session, auth } = await loadAuthorizedSession(c, sessionId);
  if (auth.role !== 'doctor') {
    throw new ApiError({
      code: 'FORBIDDEN',
      title: 'Forbidden',
      detail: 'Only a doctor may lock a prescription.',
    });
  }

  const dictPayload = await getDictionaryPayload(c.env, session.dictionaryVersion);
  if (!dictPayload) {
    throw new ApiError({
      code: 'NOT_FOUND',
      title: 'Dictionary Version Not Found',
      detail: `Pinned dictionary version "${session.dictionaryVersion}" was not found.`,
    });
  }

  const intake = await repo.getIntake(sessionId);
  const allergyParts = [
    intake?.allergy ?? '',
    ...(intake?.fields?.allergies ?? []),
  ]
    .map((s) => s.trim())
    .filter(Boolean);
  const patientAllergy = allergyParts.length > 0 ? allergyParts.join(', ') : null;

  try {
    validateLockedPrescription({
      items: body.items,
      dictionary: dictPayload.drugs,
      dictionaryVersion: session.dictionaryVersion,
      patientAllergy,
      acknowledgedWarnings: body.acknowledgedWarnings,
      triggerSource: body.triggerSource,
    });
  } catch (err) {
    await repo.writeAudit({
      clinicId: session.clinicId,
      sessionId,
      actorRole: 'doctor',
      actorId: auth.doctorId,
      event: 'rx.lock_rejected',
      reasonCode: err instanceof ApiError ? err.code : 'INTERNAL_ERROR',
      at: nowEpochSec(),
      meta: {
        reasonCode: err instanceof ApiError ? err.code : 'INTERNAL_ERROR',
        detail: err instanceof Error ? err.message : 'Validation failed',
        triggerSource: body.triggerSource,
      },
    });
    throw err;
  }

  const normalizedItems = body.items.map((item) => ({
    idx: item.idx,
    drugId: item.drugId,
    drugName: item.drugName.trim(),
    strength: item.strength,
    form: item.form,
    dosePerIntake: item.dosePerIntake ?? 1,
    slots: normalizeSlots(item.slots),
    food: item.food,
    days: item.days,
    prn: Boolean(item.prn),
    note: item.note ?? null,
  }));

  const marathiLines = normalizedItems.map((item) => ({
    idx: item.idx,
    drugName: item.drugName,
    marathiText: composePrescriptionSentence(item, session.lang),
  }));

  const { summary400, summarySource } = buildRxSummary(normalizedItems, dictPayload.drugs);

  const lockedAt = nowEpochSec();
  const outcome = await repo.lockPrescriptionVersion({
    sessionId,
    idempotencyKey,
    lockedAt,
    lockedBy: auth.doctorId,
    dictionaryVersion: session.dictionaryVersion,
    templateVersion: session.templateVersion,
    acknowledgedWarnings: body.acknowledgedWarnings,
    amendmentReason: body.amendmentReason ?? null,
    triggerSource: body.triggerSource as 'tap' | 'ctrl_enter',
    items: normalizedItems,
    marathiLines,
    dictationRaw: body.dictationRaw ?? null,
    summary400,
    summarySource,
  });

  switch (outcome.outcome) {
    case 'not_found':
      throw new ApiError({
        code: 'NOT_FOUND',
        title: 'Session Not Found',
        detail: outcome.detail,
      });
    case 'invalid_state':
      throw new ApiError({
        code: 'INVALID_STATE',
        title: 'Invalid Session State',
        detail: outcome.detail,
      });
    case 'idempotency_conflict':
      throw new ApiError({
        code: 'IDEMPOTENCY_CONFLICT',
        title: 'Idempotency Conflict',
        detail: outcome.detail,
      });
    case 'replayed':
      return c.json(outcome.rx, 200);
    case 'locked': {
      await repo.writeAudit({
        clinicId: session.clinicId,
        sessionId,
        actorRole: 'doctor',
        actorId: auth.doctorId,
        event: 'rx.locked',
        at: outcome.rx.lockedAt,
        meta: {
          version: outcome.rx.version,
          triggerSource: body.triggerSource,
          itemCount: outcome.rx.items.length,
        },
      });

      // Broadcast strictly after D1 commit succeeds.
      await emitToSessionRoom(c.env, sessionId, {
        event: 'rx.locked',
        sessionId,
        ts: nowEpochSec(),
        payload: outcome.rx,
      });

      return c.json(outcome.rx, 201);
    }
  }
});

rxRoutes.get('/sessions/:id/rx/latest', requireAuth(['doctor', 'patient']), async (c) => {
  const sessionId = c.req.param('id');
  const { repo } = await loadAuthorizedSession(c, sessionId, { allowClosed: true });

  const rx = await repo.getLatestRx(sessionId);
  if (!rx) {
    throw new ApiError({
      code: 'NOT_FOUND',
      title: 'Prescription Not Found',
      detail: `No locked prescription exists for session "${sessionId}".`,
    });
  }

  return c.json(rx, 200);
});
