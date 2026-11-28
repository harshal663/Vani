import { generateId, nowIso, sanitizeForLog } from '@vani/shared';
import type { ActorRole } from '@vani/schema';
import type { D1DatabaseLike } from './d1-types.js';

export interface DoctorRow {
  id: string;
  clinic_id: string;
  email: string;
  display_name: string;
  registration_label: string;
  is_active: number;
  created_at: string;
}

export interface DoctorAuthRow {
  doctor_id: string;
  password_hash: string;
  password_salt: string;
  password_iterations: number;
  updated_at: string;
}

export interface DoctorAuthTokenRow {
  id: string;
  doctor_id: string;
  clinic_id: string;
  token_hash: string;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
}

export interface SessionRow {
  id: string;
  clinic_id: string;
  doctor_id: string;
  patient_label: string;
  preferred_language: string;
  patient_token_hash: string;
  patient_state: string;
  doctor_state: string | null;
  agent_state: string;
  consent_granted: number;
  consent_version: string | null;
  consent_granted_at: string | null;
  human_assistance_required: number;
  expires_at: string;
  retention_until: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PatientDraftRow {
  id: string;
  session_id: string;
  current_revision: number;
  draft_status: string;
  created_at: string;
  updated_at: string;
}

export interface PatientDraftRevisionRow {
  id: string;
  draft_id: string;
  session_id: string;
  revision: number;
  draft_status: string;
  original_marathi_transcript: string;
  interpreted_marathi_note: string;
  chief_complaint: string | null;
  symptoms_json: string;
  duration_text: string | null;
  allergies_json: string;
  current_medicines_json: string;
  unknown_fields_json: string;
  warnings_json: string;
  operation_applied: string | null;
  created_at: string;
}

export interface IntakeRow {
  id: string;
  session_id: string;
  draft_id: string;
  approved_draft_revision: number;
  approved_marathi_note: string;
  original_marathi_transcript: string;
  english_clinical_brief: string | null;
  translation_status: string;
  translation_provider_mode: string;
  structured_summary_json: string;
  idempotency_key: string | null;
  approved_at: string;
}

export interface PrescriptionDraftRow {
  id: string;
  session_id: string;
  current_revision: number;
  draft_status: string;
  based_on_rx_version_number: number | null;
  created_at: string;
  updated_at: string;
}

export interface PrescriptionDraftRevisionRow {
  id: string;
  draft_id: string;
  session_id: string;
  revision: number;
  draft_status: string;
  raw_dictation_text: string;
  items_json: string;
  validation_level: string;
  validation_issues_json: string;
  acknowledged_warning_ids_json: string;
  operation_json: string | null;
  created_at: string;
}

export interface RxVersionRow {
  id: string;
  session_id: string;
  version_number: number;
  approved_by_doctor_id: string;
  approved_from_draft_revision: number;
  amendment_reason: string | null;
  template_version: string;
  dictionary_version: string;
  parser_version: string;
  acknowledged_warning_ids_json: string;
  marathi_instructions_json: string;
  marathi_full_summary: string;
  idempotency_key: string | null;
  is_latest: number;
  approved_at: string;
}

export interface RxItemRow {
  id: string;
  rx_version_id: string;
  item_order: number;
  medicine_id: string;
  display_name: string;
  strength: string;
  medicine_form: string;
  prescribed_quantity: number;
  quantity_unit: string;
  frequency: string;
  timing_json: string;
  food_relation: string;
  duration_value: number;
  duration_unit: string;
  special_instructions: string | null;
  dictionary_version: string;
  parser_version: string;
  raw_segment: string;
}

export interface TeachbackSessionRow {
  id: string;
  session_id: string;
  rx_version_id: string;
  rx_version_number: number;
  agent_state: string;
  current_question_id: string | null;
  is_active: number;
  invalidated_by_rx_version_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface TeachbackQuestionRow {
  id: string;
  teachback_session_id: string;
  rx_item_id: string;
  question_order: number;
  category: string;
  medicine_display_name: string;
  question_text_marathi: string;
  approved_instruction_marathi: string;
  expected_answer_json: string;
  touch_options_json: string;
  template_id: string;
  template_version: string;
  status: string;
  attempt_count: number;
  updated_at: string;
}

export interface TeachbackAttemptRow {
  id: string;
  teachback_session_id: string;
  question_id: string;
  attempt_number: number;
  input_mode: string;
  normalized_answer_summary: string;
  outcome: string;
  recognition_confidence: number | null;
  idempotency_key: string | null;
  created_at: string;
}

export interface ShareTokenRow {
  id: string;
  session_id: string;
  clinic_id: string;
  created_by_doctor_id: string;
  token_hash: string;
  scope: string;
  recipient_label: string | null;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
}

export interface ApiUsageRow {
  id: string;
  month_key: string;
  service: string;
  used_units: number;
  limit_units: number;
  unit_label: string;
  updated_at: string;
}

export interface AudioCacheRow {
  id: string;
  session_id: string | null;
  scope: string;
  reference_id: string;
  reference_version: number;
  content_hash: string;
  voice_name: string;
  template_version: string;
  provider_mode: string;
  mime_type: string;
  audio_base64: string | null;
  r2_key: string | null;
  invalidated_at: string | null;
  created_at: string;
}

export class VaniRepository {
  constructor(public readonly db: D1DatabaseLike) {}

  // --- Audit (strictly redacted; never stores transcripts/Rx/tokens/credentials) ---
  async writeAudit(params: {
    clinicId?: string | null;
    sessionId?: string | null;
    actorRole: ActorRole;
    actorId?: string | null;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    const safeMetadata = sanitizeForLog(params.metadata ?? {});
    await this.db
      .prepare(
        `INSERT INTO audit (id, clinic_id, session_id, actor_role, actor_id, action, resource_type, resource_id, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        generateId('aud'),
        params.clinicId ?? null,
        params.sessionId ?? null,
        params.actorRole,
        params.actorId ?? null,
        params.action,
        params.resourceType,
        params.resourceId ?? null,
        JSON.stringify(safeMetadata),
        nowIso()
      )
      .run();
  }

  // --- Auth & Doctors ---
  async findDoctorByEmail(email: string): Promise<DoctorRow | null> {
    return this.db
      .prepare(`SELECT * FROM doctor WHERE lower(email) = lower(?) AND is_active = 1`)
      .bind(email)
      .first<DoctorRow>();
  }

  async findDoctorAuth(doctorId: string): Promise<DoctorAuthRow | null> {
    return this.db
      .prepare(`SELECT * FROM doctor_auth WHERE doctor_id = ?`)
      .bind(doctorId)
      .first<DoctorAuthRow>();
  }

  async upsertDoctorAuth(row: DoctorAuthRow): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO doctor_auth (doctor_id, password_hash, password_salt, password_iterations, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(doctor_id) DO UPDATE SET
           password_hash = excluded.password_hash,
           password_salt = excluded.password_salt,
           password_iterations = excluded.password_iterations,
           updated_at = excluded.updated_at`
      )
      .bind(row.doctor_id, row.password_hash, row.password_salt, row.password_iterations, row.updated_at)
      .run();
  }

  async createDoctorAuthToken(row: DoctorAuthTokenRow): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO doctor_auth_token (id, doctor_id, clinic_id, token_hash, expires_at, revoked_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(row.id, row.doctor_id, row.clinic_id, row.token_hash, row.expires_at, row.revoked_at, row.created_at)
      .run();
  }

  async findDoctorAuthTokenByHash(tokenHash: string): Promise<DoctorAuthTokenRow | null> {
    return this.db
      .prepare(`SELECT * FROM doctor_auth_token WHERE token_hash = ? AND revoked_at IS NULL`)
      .bind(tokenHash)
      .first<DoctorAuthTokenRow>();
  }

  async revokeDoctorAuthToken(tokenHash: string): Promise<void> {
    await this.db
      .prepare(`UPDATE doctor_auth_token SET revoked_at = ? WHERE token_hash = ?`)
      .bind(nowIso(), tokenHash)
      .run();
  }

  // --- Sessions & Consent ---
  async createSession(row: SessionRow): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO session (
           id, clinic_id, doctor_id, patient_label, preferred_language, patient_token_hash,
           patient_state, doctor_state, agent_state, consent_granted, consent_version, consent_granted_at,
           human_assistance_required, expires_at, retention_until, deleted_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        row.id,
        row.clinic_id,
        row.doctor_id,
        row.patient_label,
        row.preferred_language,
        row.patient_token_hash,
        row.patient_state,
        row.doctor_state,
        row.agent_state,
        row.consent_granted,
        row.consent_version,
        row.consent_granted_at,
        row.human_assistance_required,
        row.expires_at,
        row.retention_until,
        row.deleted_at,
        row.created_at,
        row.updated_at
      )
      .run();
  }

  async findSessionById(sessionId: string): Promise<SessionRow | null> {
    return this.db
      .prepare(`SELECT * FROM session WHERE id = ? AND deleted_at IS NULL`)
      .bind(sessionId)
      .first<SessionRow>();
  }

  async findSessionByPatientTokenHash(tokenHash: string): Promise<SessionRow | null> {
    return this.db
      .prepare(`SELECT * FROM session WHERE patient_token_hash = ? AND deleted_at IS NULL`)
      .bind(tokenHash)
      .first<SessionRow>();
  }

  async findConsentVersion(version: string): Promise<{ version: string } | null> {
    return this.db
      .prepare(`SELECT version FROM consent_version WHERE version = ? AND active = 1`)
      .bind(version)
      .first<{ version: string }>();
  }

  async updateSessionConsent(sessionId: string, consentVersion: string): Promise<void> {
    const now = nowIso();
    await this.db
      .prepare(
        `UPDATE session
         SET consent_granted = 1, consent_version = ?, consent_granted_at = ?, patient_state = 'READY_TO_RECORD', updated_at = ?
         WHERE id = ?`
      )
      .bind(consentVersion, now, now, sessionId)
      .run();
  }

  async updateSessionStates(
    sessionId: string,
    patch: {
      patientState?: string;
      doctorState?: string | null;
      agentState?: string;
      humanAssistanceRequired?: number;
    }
  ): Promise<void> {
    const sets: string[] = ['updated_at = ?'];
    const values: unknown[] = [nowIso()];
    if (patch.patientState !== undefined) {
      sets.push('patient_state = ?');
      values.push(patch.patientState);
    }
    if (patch.doctorState !== undefined) {
      sets.push('doctor_state = ?');
      values.push(patch.doctorState);
    }
    if (patch.agentState !== undefined) {
      sets.push('agent_state = ?');
      values.push(patch.agentState);
    }
    if (patch.humanAssistanceRequired !== undefined) {
      sets.push('human_assistance_required = ?');
      values.push(patch.humanAssistanceRequired);
    }
    values.push(sessionId);
    await this.db
      .prepare(`UPDATE session SET ${sets.join(', ')} WHERE id = ?`)
      .bind(...values)
      .run();
  }

  async deleteSessionHard(sessionId: string): Promise<void> {
    // Foreign keys ON DELETE CASCADE cleans up drafts, revisions, intake, rx, teachback, share_token, audio_cache
    await this.db.prepare(`DELETE FROM session WHERE id = ?`).bind(sessionId).run();
  }

  // --- Patient Drafts & Intake ---
  async getPatientDraft(sessionId: string): Promise<PatientDraftRow | null> {
    return this.db
      .prepare(`SELECT * FROM patient_draft WHERE session_id = ?`)
      .bind(sessionId)
      .first<PatientDraftRow>();
  }

  async getPatientDraftRevision(sessionId: string, revision: number): Promise<PatientDraftRevisionRow | null> {
    return this.db
      .prepare(`SELECT * FROM patient_draft_revision WHERE session_id = ? AND revision = ?`)
      .bind(sessionId, revision)
      .first<PatientDraftRevisionRow>();
  }

  async savePatientDraftRevision(params: {
    draftId: string;
    sessionId: string;
    newRevision: number;
    draftStatus: string;
    originalMarathiTranscript: string;
    interpretedMarathiNote: string;
    chiefComplaint: string | null;
    symptomsJson: string;
    durationText: string | null;
    allergiesJson: string;
    currentMedicinesJson: string;
    unknownFieldsJson: string;
    warningsJson: string;
    operationApplied: string | null;
    isNewDraft: boolean;
  }): Promise<void> {
    const now = nowIso();
    const stmts = [];
    if (params.isNewDraft) {
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO patient_draft (id, session_id, current_revision, draft_status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .bind(params.draftId, params.sessionId, params.newRevision, params.draftStatus, now, now)
      );
    } else {
      stmts.push(
        this.db
          .prepare(
            `UPDATE patient_draft SET current_revision = ?, draft_status = ?, updated_at = ? WHERE id = ?`
          )
          .bind(params.newRevision, params.draftStatus, now, params.draftId)
      );
    }

    stmts.push(
      this.db
        .prepare(
          `INSERT INTO patient_draft_revision (
             id, draft_id, session_id, revision, draft_status, original_marathi_transcript,
             interpreted_marathi_note, chief_complaint, symptoms_json, duration_text,
             allergies_json, current_medicines_json, unknown_fields_json, warnings_json,
             operation_applied, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          generateId('pdr'),
          params.draftId,
          params.sessionId,
          params.newRevision,
          params.draftStatus,
          params.originalMarathiTranscript,
          params.interpretedMarathiNote,
          params.chiefComplaint,
          params.symptomsJson,
          params.durationText,
          params.allergiesJson,
          params.currentMedicinesJson,
          params.unknownFieldsJson,
          params.warningsJson,
          params.operationApplied,
          now
        )
    );

    stmts.push(
      this.db
        .prepare(`UPDATE session SET patient_state = 'AWAITING_PATIENT_APPROVAL', updated_at = ? WHERE id = ?`)
        .bind(now, params.sessionId)
    );

    await this.db.batch(stmts);
  }

  async getIntakeBySessionId(sessionId: string): Promise<IntakeRow | null> {
    return this.db
      .prepare(`SELECT * FROM intake WHERE session_id = ?`)
      .bind(sessionId)
      .first<IntakeRow>();
  }

  async approvePatientIntakeAtomic(row: IntakeRow): Promise<void> {
    const now = nowIso();
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO intake (
             id, session_id, draft_id, approved_draft_revision, approved_marathi_note,
             original_marathi_transcript, english_clinical_brief, translation_status,
             translation_provider_mode, structured_summary_json, idempotency_key, approved_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          row.id,
          row.session_id,
          row.draft_id,
          row.approved_draft_revision,
          row.approved_marathi_note,
          row.original_marathi_transcript,
          row.english_clinical_brief,
          row.translation_status,
          row.translation_provider_mode,
          row.structured_summary_json,
          row.idempotency_key,
          row.approved_at
        ),
      this.db
        .prepare(`UPDATE patient_draft SET draft_status = 'APPROVED', updated_at = ? WHERE id = ?`)
        .bind(now, row.draft_id),
      this.db
        .prepare(
          `UPDATE session SET patient_state = 'WAITING_FOR_DOCTOR', doctor_state = 'PATIENT_NOTE_RECEIVED', updated_at = ? WHERE id = ?`
        )
        .bind(now, row.session_id),
    ]);
  }

  // --- Prescription Drafts & Immutable Approved Versions ---
  async getPrescriptionDraft(sessionId: string): Promise<PrescriptionDraftRow | null> {
    return this.db
      .prepare(`SELECT * FROM prescription_draft WHERE session_id = ?`)
      .bind(sessionId)
      .first<PrescriptionDraftRow>();
  }

  async getPrescriptionDraftRevision(
    sessionId: string,
    revision: number
  ): Promise<PrescriptionDraftRevisionRow | null> {
    return this.db
      .prepare(`SELECT * FROM prescription_draft_revision WHERE session_id = ? AND revision = ?`)
      .bind(sessionId, revision)
      .first<PrescriptionDraftRevisionRow>();
  }

  async savePrescriptionDraftRevision(params: {
    draftId: string;
    sessionId: string;
    newRevision: number;
    draftStatus: string;
    basedOnRxVersionNumber: number | null;
    rawDictationText: string;
    itemsJson: string;
    validationLevel: string;
    validationIssuesJson: string;
    acknowledgedWarningIdsJson: string;
    operationJson: string | null;
    isNewDraft: boolean;
  }): Promise<void> {
    const now = nowIso();
    const stmts = [];
    if (params.isNewDraft) {
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO prescription_draft (id, session_id, current_revision, draft_status, based_on_rx_version_number, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            params.draftId,
            params.sessionId,
            params.newRevision,
            params.draftStatus,
            params.basedOnRxVersionNumber,
            now,
            now
          )
      );
    } else {
      stmts.push(
        this.db
          .prepare(
            `UPDATE prescription_draft SET current_revision = ?, draft_status = ?, based_on_rx_version_number = ?, updated_at = ? WHERE id = ?`
          )
          .bind(params.newRevision, params.draftStatus, params.basedOnRxVersionNumber, now, params.draftId)
      );
    }

    stmts.push(
      this.db
        .prepare(
          `INSERT INTO prescription_draft_revision (
             id, draft_id, session_id, revision, draft_status, raw_dictation_text, items_json,
             validation_level, validation_issues_json, acknowledged_warning_ids_json, operation_json, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          generateId('rxdr'),
          params.draftId,
          params.sessionId,
          params.newRevision,
          params.draftStatus,
          params.rawDictationText,
          params.itemsJson,
          params.validationLevel,
          params.validationIssuesJson,
          params.acknowledgedWarningIdsJson,
          params.operationJson,
          now
        )
    );

    stmts.push(
      this.db
        .prepare(`UPDATE session SET doctor_state = 'AWAITING_DOCTOR_APPROVAL', updated_at = ? WHERE id = ?`)
        .bind(now, params.sessionId)
    );

    await this.db.batch(stmts);
  }

  async getLatestRxVersion(sessionId: string): Promise<RxVersionRow | null> {
    return this.db
      .prepare(`SELECT * FROM rx_version WHERE session_id = ? AND is_latest = 1 ORDER BY version_number DESC LIMIT 1`)
      .bind(sessionId)
      .first<RxVersionRow>();
  }

  async getRxVersionByIdempotencyKey(sessionId: string, idempotencyKey: string): Promise<RxVersionRow | null> {
    return this.db
      .prepare(`SELECT * FROM rx_version WHERE session_id = ? AND idempotency_key = ?`)
      .bind(sessionId, idempotencyKey)
      .first<RxVersionRow>();
  }

  async listRxVersions(sessionId: string): Promise<RxVersionRow[]> {
    const res = await this.db
      .prepare(`SELECT * FROM rx_version WHERE session_id = ? ORDER BY version_number DESC`)
      .bind(sessionId)
      .all<RxVersionRow>();
    return res.results;
  }

  async listRxItems(rxVersionId: string): Promise<RxItemRow[]> {
    const res = await this.db
      .prepare(`SELECT * FROM rx_item WHERE rx_version_id = ? ORDER BY item_order ASC`)
      .bind(rxVersionId)
      .all<RxItemRow>();
    return res.results;
  }

  async approvePrescriptionAtomic(params: {
    rxVersion: RxVersionRow;
    items: RxItemRow[];
    draftId: string;
  }): Promise<void> {
    const now = nowIso();
    const stmts = [
      this.db
        .prepare(`UPDATE rx_version SET is_latest = 0 WHERE session_id = ? AND is_latest = 1`)
        .bind(params.rxVersion.session_id),
      this.db
        .prepare(
          `INSERT INTO rx_version (
             id, session_id, version_number, approved_by_doctor_id, approved_from_draft_revision,
             amendment_reason, template_version, dictionary_version, parser_version,
             acknowledged_warning_ids_json, marathi_instructions_json, marathi_full_summary,
             idempotency_key, is_latest, approved_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
        )
        .bind(
          params.rxVersion.id,
          params.rxVersion.session_id,
          params.rxVersion.version_number,
          params.rxVersion.approved_by_doctor_id,
          params.rxVersion.approved_from_draft_revision,
          params.rxVersion.amendment_reason,
          params.rxVersion.template_version,
          params.rxVersion.dictionary_version,
          params.rxVersion.parser_version,
          params.rxVersion.acknowledged_warning_ids_json,
          params.rxVersion.marathi_instructions_json,
          params.rxVersion.marathi_full_summary,
          params.rxVersion.idempotency_key,
          params.rxVersion.approved_at
        ),
    ];

    for (const item of params.items) {
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO rx_item (
               id, rx_version_id, item_order, medicine_id, display_name, strength, medicine_form,
               prescribed_quantity, quantity_unit, frequency, timing_json, food_relation,
               duration_value, duration_unit, special_instructions, dictionary_version, parser_version, raw_segment
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            item.id,
            item.rx_version_id,
            item.item_order,
            item.medicine_id,
            item.display_name,
            item.strength,
            item.medicine_form,
            item.prescribed_quantity,
            item.quantity_unit,
            item.frequency,
            item.timing_json,
            item.food_relation,
            item.duration_value,
            item.duration_unit,
            item.special_instructions,
            item.dictionary_version,
            item.parser_version,
            item.raw_segment
          )
      );
    }

    // Invalidate any prior active teachback sessions when prescription is amended
    stmts.push(
      this.db
        .prepare(
          `UPDATE teachback_session
           SET is_active = 0, invalidated_by_rx_version_id = ?, updated_at = ?
           WHERE session_id = ? AND is_active = 1`
        )
        .bind(params.rxVersion.id, now, params.rxVersion.session_id)
    );

    // Invalidate outdated prescription audio cache entries
    stmts.push(
      this.db
        .prepare(
          `UPDATE audio_cache SET invalidated_at = ?
           WHERE session_id = ? AND scope IN ('prescription', 'teachback') AND invalidated_at IS NULL`
        )
        .bind(now, params.rxVersion.session_id)
    );

    stmts.push(
      this.db
        .prepare(`UPDATE prescription_draft SET draft_status = 'APPROVED', updated_at = ? WHERE id = ?`)
        .bind(now, params.draftId)
    );

    stmts.push(
      this.db
        .prepare(
          `UPDATE session
           SET doctor_state = 'PRESCRIPTION_DELIVERED', agent_state = 'NOT_STARTED', human_assistance_required = 0, updated_at = ?
           WHERE id = ?`
        )
        .bind(now, params.rxVersion.session_id)
    );

    await this.db.batch(stmts);
  }

  // --- Teach-back ---
  async getActiveTeachbackSession(sessionId: string): Promise<TeachbackSessionRow | null> {
    return this.db
      .prepare(`SELECT * FROM teachback_session WHERE session_id = ? AND is_active = 1 ORDER BY created_at DESC LIMIT 1`)
      .bind(sessionId)
      .first<TeachbackSessionRow>();
  }

  async getLatestTeachbackSession(sessionId: string): Promise<TeachbackSessionRow | null> {
    return this.db
      .prepare(`SELECT * FROM teachback_session WHERE session_id = ? ORDER BY created_at DESC LIMIT 1`)
      .bind(sessionId)
      .first<TeachbackSessionRow>();
  }

  async createTeachbackSessionWithQuestions(
    tbSession: TeachbackSessionRow,
    questions: TeachbackQuestionRow[]
  ): Promise<void> {
    const stmts = [
      this.db
        .prepare(`UPDATE teachback_session SET is_active = 0, updated_at = ? WHERE session_id = ? AND is_active = 1`)
        .bind(tbSession.updated_at, tbSession.session_id),
      this.db
        .prepare(
          `INSERT INTO teachback_session (
             id, session_id, rx_version_id, rx_version_number, agent_state, current_question_id,
             is_active, invalidated_by_rx_version_id, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, 1, NULL, ?, ?)`
        )
        .bind(
          tbSession.id,
          tbSession.session_id,
          tbSession.rx_version_id,
          tbSession.rx_version_number,
          tbSession.agent_state,
          tbSession.current_question_id,
          tbSession.created_at,
          tbSession.updated_at
        ),
    ];

    for (const q of questions) {
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO teachback_question (
               id, teachback_session_id, rx_item_id, question_order, category, medicine_display_name,
               question_text_marathi, approved_instruction_marathi, expected_answer_json, touch_options_json,
               template_id, template_version, status, attempt_count, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            q.id,
            q.teachback_session_id,
            q.rx_item_id,
            q.question_order,
            q.category,
            q.medicine_display_name,
            q.question_text_marathi,
            q.approved_instruction_marathi,
            q.expected_answer_json,
            q.touch_options_json,
            q.template_id,
            q.template_version,
            q.status,
            q.attempt_count,
            q.updated_at
          )
      );
    }

    stmts.push(
      this.db
        .prepare(`UPDATE session SET agent_state = ?, updated_at = ? WHERE id = ?`)
        .bind(tbSession.agent_state, tbSession.updated_at, tbSession.session_id)
    );

    await this.db.batch(stmts);
  }

  async listTeachbackQuestions(teachbackSessionId: string): Promise<TeachbackQuestionRow[]> {
    const res = await this.db
      .prepare(`SELECT * FROM teachback_question WHERE teachback_session_id = ? ORDER BY question_order ASC`)
      .bind(teachbackSessionId)
      .all<TeachbackQuestionRow>();
    return res.results;
  }

  async findTeachbackAttemptByIdempotency(questionId: string, idempotencyKey: string): Promise<TeachbackAttemptRow | null> {
    return this.db
      .prepare(`SELECT * FROM teachback_attempt WHERE question_id = ? AND idempotency_key = ?`)
      .bind(questionId, idempotencyKey)
      .first<TeachbackAttemptRow>();
  }

  async recordTeachbackAttemptAtomic(params: {
    attempt: TeachbackAttemptRow;
    questionId: string;
    newQuestionStatus: string;
    newAttemptCount: number;
    teachbackSessionId: string;
    sessionId: string;
    newAgentState: string;
    nextQuestionId: string | null;
    humanAssistanceRequired: boolean;
  }): Promise<void> {
    const now = nowIso();
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO teachback_attempt (
             id, teachback_session_id, question_id, attempt_number, input_mode,
             normalized_answer_summary, outcome, recognition_confidence, idempotency_key, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          params.attempt.id,
          params.attempt.teachback_session_id,
          params.attempt.question_id,
          params.attempt.attempt_number,
          params.attempt.input_mode,
          params.attempt.normalized_answer_summary,
          params.attempt.outcome,
          params.attempt.recognition_confidence,
          params.attempt.idempotency_key,
          params.attempt.created_at
        ),
      this.db
        .prepare(`UPDATE teachback_question SET status = ?, attempt_count = ?, updated_at = ? WHERE id = ?`)
        .bind(params.newQuestionStatus, params.newAttemptCount, now, params.questionId),
      this.db
        .prepare(`UPDATE teachback_session SET agent_state = ?, current_question_id = ?, updated_at = ? WHERE id = ?`)
        .bind(params.newAgentState, params.nextQuestionId, now, params.teachbackSessionId),
      this.db
        .prepare(
          `UPDATE session
           SET agent_state = ?, human_assistance_required = CASE WHEN ? = 1 THEN 1 ELSE human_assistance_required END, updated_at = ?
           WHERE id = ?`
        )
        .bind(params.newAgentState, params.humanAssistanceRequired ? 1 : 0, now, params.sessionId),
    ]);
  }

  // --- Share tokens ---
  async createShareToken(row: ShareTokenRow): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO share_token (id, session_id, clinic_id, created_by_doctor_id, token_hash, scope, recipient_label, expires_at, revoked_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        row.id,
        row.session_id,
        row.clinic_id,
        row.created_by_doctor_id,
        row.token_hash,
        row.scope,
        row.recipient_label,
        row.expires_at,
        row.revoked_at,
        row.created_at
      )
      .run();
  }

  async findShareTokenByHash(tokenHash: string): Promise<ShareTokenRow | null> {
    return this.db
      .prepare(`SELECT * FROM share_token WHERE token_hash = ? AND revoked_at IS NULL`)
      .bind(tokenHash)
      .first<ShareTokenRow>();
  }

  async revokeShareToken(shareId: string, clinicId: string): Promise<number> {
    const res = await this.db
      .prepare(`UPDATE share_token SET revoked_at = ? WHERE id = ? AND clinic_id = ? AND revoked_at IS NULL`)
      .bind(nowIso(), shareId, clinicId)
      .run();
    return res.meta.changes ?? 0;
  }

  // --- Quota / API Usage (Atomic reservation!) ---
  async ensureUsageBucket(monthKey: string, service: string, limitUnits: number, unitLabel: string): Promise<void> {
    await this.db
      .prepare(
        `INSERT OR IGNORE INTO api_usage (id, month_key, service, used_units, limit_units, unit_label, updated_at)
         VALUES (?, ?, ?, 0, ?, ?, ?)`
      )
      .bind(generateId('usg'), monthKey, service, limitUnits, unitLabel, nowIso())
      .run();

    // Keep limit synchronized with current runtime config
    await this.db
      .prepare(`UPDATE api_usage SET limit_units = ? WHERE month_key = ? AND service = ?`)
      .bind(limitUnits, monthKey, service)
      .run();
  }

  /**
   * Atomically reserves quota BEFORE making an external request.
   * Returns true iff reservation succeeded within monthly limit.
   */
  async reserveQuotaAtomic(monthKey: string, service: string, units: number): Promise<boolean> {
    const res = await this.db
      .prepare(
        `UPDATE api_usage
         SET used_units = used_units + ?, updated_at = ?
         WHERE month_key = ? AND service = ? AND (used_units + ?) <= limit_units`
      )
      .bind(units, nowIso(), monthKey, service, units)
      .run();
    return (res.meta.changes ?? 0) === 1;
  }

  async listUsageForMonth(monthKey: string): Promise<ApiUsageRow[]> {
    const res = await this.db
      .prepare(`SELECT * FROM api_usage WHERE month_key = ? ORDER BY service ASC`)
      .bind(monthKey)
      .all<ApiUsageRow>();
    return res.results;
  }

  // --- Audio Cache ---
  async findValidAudioCache(params: {
    sessionId: string | null;
    scope: string;
    contentHash: string;
    voiceName: string;
  }): Promise<AudioCacheRow | null> {
    if (params.sessionId === null) {
      return this.db
        .prepare(
          `SELECT * FROM audio_cache
           WHERE session_id IS NULL AND scope = ? AND content_hash = ? AND voice_name = ? AND invalidated_at IS NULL
           ORDER BY created_at DESC LIMIT 1`
        )
        .bind(params.scope, params.contentHash, params.voiceName)
        .first<AudioCacheRow>();
    }
    return this.db
      .prepare(
        `SELECT * FROM audio_cache
         WHERE session_id = ? AND scope = ? AND content_hash = ? AND voice_name = ? AND invalidated_at IS NULL
         ORDER BY created_at DESC LIMIT 1`
      )
      .bind(params.sessionId, params.scope, params.contentHash, params.voiceName)
      .first<AudioCacheRow>();
  }

  async findAudioCacheById(cacheId: string): Promise<AudioCacheRow | null> {
    return this.db
      .prepare(`SELECT * FROM audio_cache WHERE id = ? AND invalidated_at IS NULL`)
      .bind(cacheId)
      .first<AudioCacheRow>();
  }

  async insertAudioCache(row: AudioCacheRow): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO audio_cache (
           id, session_id, scope, reference_id, reference_version, content_hash, voice_name,
           template_version, provider_mode, mime_type, audio_base64, r2_key, invalidated_at, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
      )
      .bind(
        row.id,
        row.session_id,
        row.scope,
        row.reference_id,
        row.reference_version,
        row.content_hash,
        row.voice_name,
        row.template_version,
        row.provider_mode,
        row.mime_type,
        row.audio_base64,
        row.r2_key,
        row.created_at
      )
      .run();
  }

  async invalidateAudioCacheByScope(sessionId: string, scope: string): Promise<number> {
    const res = await this.db
      .prepare(
        `UPDATE audio_cache SET invalidated_at = ? WHERE session_id = ? AND scope = ? AND invalidated_at IS NULL`
      )
      .bind(nowIso(), sessionId, scope)
      .run();
    return res.meta.changes ?? 0;
  }

  // --- Dashboard & Retention ---
  async listClinicSessions(clinicId: string, limit = 50): Promise<SessionRow[]> {
    const res = await this.db
      .prepare(`SELECT * FROM session WHERE clinic_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT ?`)
      .bind(clinicId, limit)
      .all<SessionRow>();
    return res.results;
  }

  async cleanupExpiredRetention(nowIsoStr: string): Promise<{ deletedSessions: number; deletedTokens: number }> {
    const sRes = await this.db
      .prepare(`DELETE FROM session WHERE retention_until <= ?`)
      .bind(nowIsoStr)
      .run();
    const tRes = await this.db
      .prepare(`DELETE FROM doctor_auth_token WHERE expires_at <= ?`)
      .bind(nowIsoStr)
      .run();
    return {
      deletedSessions: sRes.meta.changes ?? 0,
      deletedTokens: tRes.meta.changes ?? 0,
    };
  }
}
