import {
  assertValidTransition,
  generateId,
  nowIso,
  PATIENT_STATE_TRANSITIONS,
  TEMPLATE_VERSION,
  VaniError,
} from '@vani/shared';
import {
  applyPatientImprovement,
  interpretPatientTranscript,
  type PatientInterpretationResult,
} from '@vani/patient-intelligence';
import { FIXED_MARATHI_PROMPTS } from '@vani/templates';
import type {
  DraftStatus,
  PatientApproveRequest,
  PatientApproveResponse,
  PatientClinicalBrief,
  PatientDraft,
  PatientImproveRequest,
  PatientImproveResponse,
  PatientInterpretRequest,
  PatientListenResponse,
  PatientState,
  PatientSymptom,
  PatientTranscribeRequest,
  PatientTranscribeResponse,
  ProviderMode,
} from '@vani/schema';
import type { RuntimeConfig, VaniEnv } from '../config/env.js';
import { computeSttBillableSeconds, createSttProvider } from '../providers/stt.js';
import { createTranslationProvider } from '../providers/translation.js';
import type {
  IntakeRow,
  PatientDraftRevisionRow,
  PatientDraftRow,
  SessionRow,
  VaniRepository,
} from '../repositories/db.js';
import { AudioService } from './audio-service.js';
import { emitSessionEvent } from './event-emitter.js';
import { QuotaService } from './quota-service.js';

export class PatientService {
  constructor(
    private readonly repo: VaniRepository,
    private readonly env: VaniEnv,
    private readonly config: RuntimeConfig,
    private readonly quota: QuotaService,
    private readonly audio: AudioService
  ) {}

  private assertConsent(session: SessionRow): void {
    if (session.consent_granted !== 1) {
      throw new VaniError({
        code: 'CONSENT_REQUIRED',
        status: 403,
        message: 'Patient consent is required before recording, transcribing, or processing audio.',
        retryable: false,
      });
    }
  }

  private mapRevisionToDraft(
    session: SessionRow,
    draft: PatientDraftRow,
    rev: PatientDraftRevisionRow
  ): PatientDraft {
    const status = session.patient_state as PatientState;
    const draftStatus = rev.draft_status as DraftStatus;
    const canApprove =
      status === 'AWAITING_PATIENT_APPROVAL' && draftStatus !== 'NEEDS_CLARIFICATION' && draftStatus !== 'APPROVED';
    const canListen = status === 'AWAITING_PATIENT_APPROVAL' || status === 'WAITING_FOR_DOCTOR' || status === 'PATIENT_NOTE_APPROVED';
    const canImprove = status === 'AWAITING_PATIENT_APPROVAL';

    return {
      sessionId: session.id,
      draftId: draft.id,
      draftRevision: rev.revision,
      status,
      draftStatus,
      originalMarathiTranscript: rev.original_marathi_transcript,
      interpretedMarathiNote: rev.interpreted_marathi_note,
      chiefComplaint: rev.chief_complaint,
      explicitlyReportedSymptoms: JSON.parse(rev.symptoms_json) as PatientSymptom[],
      explicitlyReportedDuration: rev.duration_text,
      patientReportedAllergies: JSON.parse(rev.allergies_json) as string[],
      patientReportedCurrentMedicines: JSON.parse(rev.current_medicines_json) as string[],
      unknownFields: JSON.parse(rev.unknown_fields_json) as string[],
      interpretationWarnings: JSON.parse(rev.warnings_json) as string[],
      allowedActions: {
        approve: canApprove,
        listen: canListen,
        improve: canImprove,
      },
      createdAt: draft.created_at,
      updatedAt: draft.updated_at,
    };
  }

  async transcribe(session: SessionRow, req: PatientTranscribeRequest): Promise<PatientTranscribeResponse> {
    this.assertConsent(session);

    if (req.durationSeconds > this.config.sttMaxDurationSeconds) {
      throw new VaniError({
        code: 'AUDIO_TOO_LONG',
        status: 400,
        message: `Audio segment exceeds maximum allowed duration of ${this.config.sttMaxDurationSeconds} seconds.`,
      });
    }

    if (session.patient_state === 'WAITING_FOR_DOCTOR' || session.patient_state === 'PATIENT_NOTE_APPROVED') {
      throw new VaniError({
        code: 'INVALID_STATE_TRANSITION',
        status: 409,
        message: 'Patient note has already been approved; cannot start a new initial recording.',
      });
    }

    if (session.patient_state === 'READY_TO_RECORD') {
      assertValidTransition(PATIENT_STATE_TRANSITIONS, session.patient_state, 'TRANSCRIBING', 'patient');
      await this.repo.updateSessionStates(session.id, { patientState: 'TRANSCRIBING' });
    }

    const usingBrowserFallback = Boolean(req.browserFallbackTranscript?.trim());
    const billingProvider = this.config.enableLiveStt ? 'muse' : 'mock';
    const billableSeconds = usingBrowserFallback
      ? 0
      : computeSttBillableSeconds(req.durationSeconds, billingProvider);

    try {
      if (!usingBrowserFallback) {
        await this.quota.reserveOrThrow('stt', billableSeconds);
      }

      const provider = createSttProvider(this.config);
      const sttRes = await provider.transcribe({
        audioBase64: req.audioBase64,
        encoding: req.encoding,
        sampleRateHertz: req.sampleRateHertz,
        durationSeconds: req.durationSeconds,
        languageCode: 'mr-IN',
        model: this.config.museSttModel as 'muse-voice-transcribe-1.0',
        purpose: 'patient_intake',
        mockTranscript: req.mockTranscript,
        browserFallbackTranscript: req.browserFallbackTranscript,
        simulateProviderFailure: req.simulateProviderFailure,
      });

      await this.repo.updateSessionStates(session.id, { patientState: 'INTERPRETING' });
      await this.repo.writeAudit({
        clinicId: session.clinic_id,
        sessionId: session.id,
        actorRole: 'patient',
        actorId: `patient:${session.id}`,
        action: 'PATIENT_AUDIO_TRANSCRIBED',
        resourceType: 'session',
        resourceId: session.id,
        metadata: {
          provider: sttRes.provider,
          model: sttRes.model,
          providerMode: sttRes.providerMode,
          billableSeconds: sttRes.billableSeconds,
          confidenceAvailable: sttRes.confidenceAvailable,
          rawAudioStored: false,
        },
      });

      return {
        sessionId: session.id,
        status: 'INTERPRETING',
        transcript: sttRes.transcript,
        languageCode: 'mr-IN',
        provider: sttRes.provider,
        model: sttRes.model,
        confidence: sttRes.confidence,
        confidenceAvailable: sttRes.confidenceAvailable,
        audioDurationSeconds: sttRes.audioDurationSeconds,
        latencyMs: sttRes.latencyMs,
        providerMode: sttRes.providerMode,
        fallbackUsed: sttRes.fallbackUsed,
        billableSeconds: sttRes.billableSeconds,
        warnings: sttRes.warnings,
      };
    } catch (err) {
      // Safe recovery from failed speech requests back to READY_TO_RECORD
      if (session.patient_state === 'READY_TO_RECORD' || session.patient_state === 'TRANSCRIBING') {
        await this.repo.updateSessionStates(session.id, { patientState: 'READY_TO_RECORD' });
      }
      throw err;
    }
  }

  async interpret(session: SessionRow, req: PatientInterpretRequest): Promise<PatientDraft> {
    this.assertConsent(session);

    if (session.patient_state === 'WAITING_FOR_DOCTOR' || session.patient_state === 'PATIENT_NOTE_APPROVED') {
      throw new VaniError({
        code: 'INVALID_STATE_TRANSITION',
        status: 409,
        message: 'Patient note has already been approved and locked.',
      });
    }

    const interpreted = interpretPatientTranscript(req.transcript);
    const existingDraft = await this.repo.getPatientDraft(session.id);
    const isNewDraft = !existingDraft;
    const draftId = existingDraft?.id ?? generateId('pdrf');
    const newRevision = (existingDraft?.current_revision ?? 0) + 1;

    await this.repo.savePatientDraftRevision({
      draftId,
      sessionId: session.id,
      newRevision,
      draftStatus: interpreted.draftStatus,
      originalMarathiTranscript: interpreted.originalMarathiTranscript,
      interpretedMarathiNote: interpreted.interpretedMarathiNote,
      chiefComplaint: interpreted.chiefComplaint,
      symptomsJson: JSON.stringify(interpreted.explicitlyReportedSymptoms),
      durationText: interpreted.explicitlyReportedDuration,
      allergiesJson: JSON.stringify(interpreted.patientReportedAllergies),
      currentMedicinesJson: JSON.stringify(interpreted.patientReportedCurrentMedicines),
      unknownFieldsJson: JSON.stringify(interpreted.unknownFields),
      warningsJson: JSON.stringify(interpreted.interpretationWarnings),
      operationApplied: 'INITIAL_INTERPRET',
      isNewDraft,
    });

    // Invalidate any stale audio from prior revisions
    await this.repo.invalidateAudioCacheByScope(session.id, 'patient_draft');

    await this.repo.writeAudit({
      clinicId: session.clinic_id,
      sessionId: session.id,
      actorRole: 'patient',
      actorId: `patient:${session.id}`,
      action: 'PATIENT_DRAFT_INTERPRETED',
      resourceType: 'patient_draft',
      resourceId: draftId,
      metadata: { draftRevision: newRevision, draftStatus: interpreted.draftStatus },
    });

    const refreshedSession = (await this.repo.findSessionById(session.id))!;
    const refreshedDraft = (await this.repo.getPatientDraft(session.id))!;
    const rev = (await this.repo.getPatientDraftRevision(session.id, newRevision))!;
    return this.mapRevisionToDraft(refreshedSession, refreshedDraft, rev);
  }

  async getDraft(session: SessionRow): Promise<PatientDraft> {
    const draft = await this.repo.getPatientDraft(session.id);
    if (!draft || draft.current_revision === 0) {
      throw new VaniError({
        code: 'NOT_FOUND',
        status: 404,
        message: 'No patient draft exists for this session yet.',
      });
    }
    const rev = await this.repo.getPatientDraftRevision(session.id, draft.current_revision);
    if (!rev) {
      throw new VaniError({
        code: 'NOT_FOUND',
        status: 404,
        message: 'Patient draft revision record not found.',
      });
    }
    return this.mapRevisionToDraft(session, draft, rev);
  }

  /**
   * MIC/LISTEN: Strictly non-mutating playback of the current interpreted Marathi note.
   * Never modifies, approves, or submits the draft.
   */
  async listen(session: SessionRow): Promise<PatientListenResponse> {
    this.assertConsent(session);
    const draft = await this.getDraft(session);

    const confirmationPromptMarathi = FIXED_MARATHI_PROMPTS.UI_PATIENT_CONFIRM_INTERPRETATION.text;
    const readbackText = `${draft.interpretedMarathiNote} ${confirmationPromptMarathi}`;

    const audioRes = await this.audio.getOrSynthesize({
      sessionId: session.id,
      scope: 'patient_draft',
      referenceId: draft.draftId,
      referenceVersion: draft.draftRevision,
      text: readbackText,
      templateVersion: TEMPLATE_VERSION,
    });

    return {
      sessionId: session.id,
      draftId: draft.draftId,
      draftRevision: draft.draftRevision,
      status: session.patient_state as PatientState,
      interpretedMarathiNote: draft.interpretedMarathiNote,
      confirmationPromptMarathi,
      audioAvailable: audioRes.audioAvailable,
      providerMode: audioRes.providerMode,
      voiceName: audioRes.voiceName,
      mimeType: 'audio/mpeg',
      contentHash: audioRes.contentHash,
      cacheHit: audioRes.cacheHit,
      authorizedAudioUrl: audioRes.authorizedAudioUrl,
      audioDataUrl: audioRes.audioDataUrl,
      fallbackTextOnly: audioRes.fallbackTextOnly,
      mutatedDraft: false,
    };
  }

  /**
   * IMPROVE: Creates a new draft revision from spoken audio or text correction.
   * Invalidates outdated draft audio. Never automatically approves or submits the note.
   */
  async improve(session: SessionRow, req: PatientImproveRequest): Promise<PatientImproveResponse> {
    this.assertConsent(session);

    if (session.patient_state !== 'AWAITING_PATIENT_APPROVAL') {
      throw new VaniError({
        code: 'INVALID_STATE_TRANSITION',
        status: 409,
        message: `Cannot improve patient draft in state ${session.patient_state}.`,
      });
    }

    const draftRow = await this.repo.getPatientDraft(session.id);
    if (!draftRow) {
      throw new VaniError({
        code: 'NOT_FOUND',
        status: 404,
        message: 'Patient draft not found.',
      });
    }

    if (draftRow.current_revision !== req.expectedDraftRevision) {
      throw new VaniError({
        code: 'DRAFT_REVISION_CONFLICT',
        status: 409,
        message: `Stale patient draft revision ${req.expectedDraftRevision}; current revision is ${draftRow.current_revision}.`,
      });
    }

    const currentRev = await this.repo.getPatientDraftRevision(session.id, draftRow.current_revision);
    if (!currentRev) {
      throw new VaniError({ code: 'NOT_FOUND', status: 404, message: 'Draft revision not found.' });
    }

    let correctionText = req.correctionText?.trim() ?? '';
    if (!correctionText && (req.audioBase64 || req.mockTranscript)) {
      const dur = req.durationSeconds ?? 10;
      const billable = computeSttBillableSeconds(dur, this.config.enableLiveStt ? 'muse' : 'mock');
      await this.quota.reserveOrThrow('stt', billable);
      const stt = createSttProvider(this.config);
      const sttRes = await stt.transcribe({
        audioBase64: req.audioBase64,
        encoding: req.encoding ?? 'WAV',
        sampleRateHertz: req.sampleRateHertz ?? this.config.museSttSampleRate,
        durationSeconds: dur,
        languageCode: 'mr-IN',
        model: this.config.museSttModel as 'muse-voice-transcribe-1.0',
        purpose: 'patient_improve',
        mockTranscript: req.mockTranscript,
      });
      correctionText = sttRes.transcript;
    }

    if (!correctionText) {
      throw new VaniError({
        code: 'INVALID_INPUT',
        status: 400,
        message: 'Either correctionText or spoken audio/mockTranscript is required for IMPROVE.',
      });
    }

    const currentInterpretation: PatientInterpretationResult = {
      originalMarathiTranscript: currentRev.original_marathi_transcript,
      interpretedMarathiNote: currentRev.interpreted_marathi_note,
      chiefComplaint: currentRev.chief_complaint,
      explicitlyReportedSymptoms: JSON.parse(currentRev.symptoms_json) as PatientSymptom[],
      explicitlyReportedDuration: currentRev.duration_text,
      patientReportedAllergies: JSON.parse(currentRev.allergies_json) as string[],
      patientReportedCurrentMedicines: JSON.parse(currentRev.current_medicines_json) as string[],
      unknownFields: JSON.parse(currentRev.unknown_fields_json) as string[],
      interpretationWarnings: JSON.parse(currentRev.warnings_json) as string[],
      draftStatus: currentRev.draft_status as DraftStatus,
    };

    const outcome = applyPatientImprovement(currentInterpretation, correctionText, req.operation);
    const newRevision = draftRow.current_revision + 1;

    await this.repo.savePatientDraftRevision({
      draftId: draftRow.id,
      sessionId: session.id,
      newRevision,
      draftStatus: outcome.interpretation.draftStatus,
      originalMarathiTranscript: outcome.interpretation.originalMarathiTranscript,
      interpretedMarathiNote: outcome.interpretation.interpretedMarathiNote,
      chiefComplaint: outcome.interpretation.chiefComplaint,
      symptomsJson: JSON.stringify(outcome.interpretation.explicitlyReportedSymptoms),
      durationText: outcome.interpretation.explicitlyReportedDuration,
      allergiesJson: JSON.stringify(outcome.interpretation.patientReportedAllergies),
      currentMedicinesJson: JSON.stringify(outcome.interpretation.patientReportedCurrentMedicines),
      unknownFieldsJson: JSON.stringify(outcome.interpretation.unknownFields),
      warningsJson: JSON.stringify(outcome.interpretation.interpretationWarnings),
      operationApplied: outcome.operationApplied,
      isNewDraft: false,
    });

    const invalidatedCount = await this.repo.invalidateAudioCacheByScope(session.id, 'patient_draft');

    await this.repo.writeAudit({
      clinicId: session.clinic_id,
      sessionId: session.id,
      actorRole: 'patient',
      actorId: `patient:${session.id}`,
      action: 'PATIENT_DRAFT_IMPROVED',
      resourceType: 'patient_draft',
      resourceId: draftRow.id,
      metadata: {
        previousRevision: draftRow.current_revision,
        newRevision,
        needsClarification: outcome.needsClarification,
        invalidatedAudioCacheCount: invalidatedCount,
      },
    });

    const refreshedSession = (await this.repo.findSessionById(session.id))!;
    const refreshedDraft = (await this.repo.getPatientDraft(session.id))!;
    const revRow = (await this.repo.getPatientDraftRevision(session.id, newRevision))!;

    return {
      draft: this.mapRevisionToDraft(refreshedSession, refreshedDraft, revRow),
      needsClarification: outcome.needsClarification,
      clarificationPromptMarathi: outcome.clarificationPromptMarathi,
      invalidatedAudioCacheCount: invalidatedCount,
      changedFields: outcome.changedFields,
    };
  }

  /**
   * APPROVE: Locks the patient draft revision, generates labeled English clinical brief
   * (or preserves Marathi with translation-unavailable status), publishes to doctor, and emits PATIENT_NOTE_APPROVED.
   */
  async approve(session: SessionRow, req: PatientApproveRequest): Promise<PatientApproveResponse> {
    this.assertConsent(session);

    // Idempotent retry check
    const existingIntake = await this.repo.getIntakeBySessionId(session.id);
    if (existingIntake) {
      if (
        req.idempotencyKey &&
        existingIntake.idempotency_key === req.idempotencyKey &&
        existingIntake.approved_draft_revision === req.expectedDraftRevision
      ) {
        return {
          sessionId: session.id,
          status: 'WAITING_FOR_DOCTOR',
          intake: this.mapIntakeRowToBrief(existingIntake),
        };
      }
      throw new VaniError({
        code: 'INVALID_STATE_TRANSITION',
        status: 409,
        message: 'Patient note has already been approved.',
      });
    }

    if (session.patient_state !== 'AWAITING_PATIENT_APPROVAL') {
      throw new VaniError({
        code: 'INVALID_STATE_TRANSITION',
        status: 409,
        message: `Cannot approve patient draft in state ${session.patient_state}.`,
      });
    }

    const draftRow = await this.repo.getPatientDraft(session.id);
    if (!draftRow) {
      throw new VaniError({ code: 'NOT_FOUND', status: 404, message: 'No patient draft to approve.' });
    }

    if (draftRow.current_revision !== req.expectedDraftRevision) {
      throw new VaniError({
        code: 'DRAFT_REVISION_CONFLICT',
        status: 409,
        message: `Stale patient draft revision ${req.expectedDraftRevision}; latest revision is ${draftRow.current_revision}.`,
      });
    }

    const revRow = await this.repo.getPatientDraftRevision(session.id, draftRow.current_revision);
    if (!revRow) {
      throw new VaniError({ code: 'NOT_FOUND', status: 404, message: 'Patient draft revision not found.' });
    }

    if (revRow.draft_status === 'NEEDS_CLARIFICATION') {
      throw new VaniError({
        code: 'BLOCKING_VALIDATION_ISSUES',
        status: 422,
        message: 'Draft contains unresolved contradictions; please clarify or replace before approving.',
      });
    }

    const interpretation: PatientInterpretationResult = {
      originalMarathiTranscript: revRow.original_marathi_transcript,
      interpretedMarathiNote: revRow.interpreted_marathi_note,
      chiefComplaint: revRow.chief_complaint,
      explicitlyReportedSymptoms: JSON.parse(revRow.symptoms_json) as PatientSymptom[],
      explicitlyReportedDuration: revRow.duration_text,
      patientReportedAllergies: JSON.parse(revRow.allergies_json) as string[],
      patientReportedCurrentMedicines: JSON.parse(revRow.current_medicines_json) as string[],
      unknownFields: JSON.parse(revRow.unknown_fields_json) as string[],
      interpretationWarnings: JSON.parse(revRow.warnings_json) as string[],
      draftStatus: revRow.draft_status as DraftStatus,
    };

    // Translate Marathi note to English brief; degrade gracefully to UNAVAILABLE if quota exhausted or service fails
    let englishBrief: string | null = null;
    let translationStatus: 'TRANSLATED' | 'MOCK_TRANSLATED' | 'UNAVAILABLE' = 'UNAVAILABLE';
    let translationProviderMode: ProviderMode = 'unavailable';

    const reserved = await this.quota.tryReserve('translation', revRow.interpreted_marathi_note.length);
    if (reserved) {
      const translator = createTranslationProvider(this.config);
      const tr = await translator.translateMarathiToEnglish(revRow.interpreted_marathi_note, interpretation);
      englishBrief = tr.englishText;
      translationStatus = tr.translationStatus;
      translationProviderMode = tr.providerMode;
    }

    const intakeId = generateId('intk');
    const approvedAt = nowIso();
    const structuredSummary = {
      chiefComplaint: interpretation.chiefComplaint,
      explicitlyReportedSymptoms: interpretation.explicitlyReportedSymptoms,
      explicitlyReportedDuration: interpretation.explicitlyReportedDuration,
      patientReportedAllergies: interpretation.patientReportedAllergies,
      patientReportedCurrentMedicines: interpretation.patientReportedCurrentMedicines,
      unknownFields: interpretation.unknownFields,
    };

    const intakeRow: IntakeRow = {
      id: intakeId,
      session_id: session.id,
      draft_id: draftRow.id,
      approved_draft_revision: revRow.revision,
      approved_marathi_note: revRow.interpreted_marathi_note,
      original_marathi_transcript: revRow.original_marathi_transcript,
      english_clinical_brief: englishBrief,
      translation_status: translationStatus,
      translation_provider_mode: translationProviderMode,
      structured_summary_json: JSON.stringify(structuredSummary),
      idempotency_key: req.idempotencyKey ?? null,
      approved_at: approvedAt,
    };

    // Persist atomically BEFORE emitting PATIENT_NOTE_APPROVED
    await this.repo.approvePatientIntakeAtomic(intakeRow);

    await this.repo.writeAudit({
      clinicId: session.clinic_id,
      sessionId: session.id,
      actorRole: 'patient',
      actorId: `patient:${session.id}`,
      action: 'PATIENT_NOTE_APPROVED',
      resourceType: 'intake',
      resourceId: intakeId,
      metadata: {
        approvedDraftRevision: revRow.revision,
        translationStatus,
        translationProviderMode,
      },
    });

    await emitSessionEvent(this.env, {
      type: 'PATIENT_NOTE_APPROVED',
      sessionId: session.id,
      actorRole: 'patient',
      payload: {
        intakeId,
        approvedDraftRevision: revRow.revision,
        translationStatus,
      },
    });

    return {
      sessionId: session.id,
      status: 'WAITING_FOR_DOCTOR',
      intake: this.mapIntakeRowToBrief(intakeRow),
    };
  }

  mapIntakeRowToBrief(row: IntakeRow): PatientClinicalBrief {
    const structuredSummary = JSON.parse(row.structured_summary_json) as PatientClinicalBrief['structuredSummary'];
    const translationStatus = row.translation_status as PatientClinicalBrief['translationStatus'];
    return {
      intakeId: row.id,
      sessionId: row.session_id,
      approvedDraftRevision: row.approved_draft_revision,
      approvedMarathiNote: row.approved_marathi_note,
      originalMarathiTranscript: row.original_marathi_transcript,
      englishClinicalBrief: row.english_clinical_brief,
      translationStatus,
      translationProviderMode: row.translation_provider_mode as ProviderMode,
      labels: {
        machineTranslated: translationStatus !== 'UNAVAILABLE',
        patientReported: true,
        disclaimer:
          translationStatus === 'UNAVAILABLE'
            ? 'Machine translation unavailable. Refer to the patient-approved Marathi note directly. Patient-reported information only; not a clinical diagnosis.'
            : 'Machine-translated and patient-reported information only. Verify clinically with the patient; not a medical diagnosis.',
      },
      structuredSummary,
      approvedAt: row.approved_at,
    };
  }
}
