import {
  DICTIONARY_VERSION,
  generateId,
  nowIso,
  PARSER_VERSION,
  VaniError,
} from '@vani/shared';
import { lookupMedicineById } from '@vani/dictionary';
import { detectVoiceApprovalCommand } from '@vani/dictation';
import { parsePrescription, revalidatePrescriptionDraftItems } from '@vani/parser';
import { STRUCTURAL_SAFETY_DISCLAIMER, validatePrescriptionItems } from '@vani/safety';
import { renderApprovedPrescriptionSummaryMarathi } from '@vani/templates';
import type {
  ApprovedPrescriptionVersion,
  DoctorApproveRequest,
  DoctorDraftResponse,
  DoctorImproveRequest,
  DoctorImproveResponse,
  DoctorParseRequest,
  DoctorState,
  DraftStatus,
  PatientClinicalBrief,
  PrescriptionItem,
  PrescriptionParseResult,
  ValidationIssue,
  ValidationLevel,
} from '@vani/schema';
import type { VaniEnv } from '../config/env.js';
import type {
  PrescriptionDraftRevisionRow,
  PrescriptionDraftRow,
  RxItemRow,
  RxVersionRow,
  SessionRow,
  VaniRepository,
} from '../repositories/db.js';
import { emitSessionEvent } from './event-emitter.js';
import { PatientService } from './patient-service.js';

export class DoctorService {
  constructor(
    private readonly repo: VaniRepository,
    private readonly env: VaniEnv,
    private readonly patientService: PatientService
  ) {}

  async getApprovedPatientBrief(session: SessionRow): Promise<PatientClinicalBrief> {
    const intake = await this.repo.getIntakeBySessionId(session.id);
    if (!intake) {
      throw new VaniError({
        code: 'INVALID_STATE_TRANSITION',
        status: 409,
        message: 'Patient has not approved their intake note yet. Unapproved patient drafts cannot be accessed by the doctor.',
      });
    }
    return this.patientService.mapIntakeRowToBrief(intake);
  }

  private mapDraftResponse(
    session: SessionRow,
    draft: PrescriptionDraftRow,
    rev: PrescriptionDraftRevisionRow
  ): DoctorDraftResponse {
    const items = JSON.parse(rev.items_json) as PrescriptionItem[];
    const issues = JSON.parse(rev.validation_issues_json) as ValidationIssue[];
    const ackIds = JSON.parse(rev.acknowledged_warning_ids_json) as string[];
    const validationLevel = rev.validation_level as ValidationLevel;

    const hasBlocking = issues.some((i) => i.severity === 'BLOCKING');
    const unackReview = issues.some(
      (i) => i.severity === 'REVIEW_REQUIRED' && i.requiresAcknowledgment && !ackIds.includes(i.id)
    );

    const canApprove =
      !hasBlocking &&
      !unackReview &&
      items.length > 0 &&
      rev.draft_status !== 'APPROVED';

    return {
      sessionId: session.id,
      draftId: draft.id,
      draftRevision: rev.revision,
      status: (session.doctor_state ?? 'AWAITING_DOCTOR_APPROVAL') as DoctorState,
      draftStatus: rev.draft_status as DraftStatus,
      rawDictationText: rev.raw_dictation_text,
      items,
      validationLevel,
      validationIssues: issues,
      acknowledgedWarningIds: ackIds,
      structuralSafetyDisclaimer: STRUCTURAL_SAFETY_DISCLAIMER,
      allowedActions: {
        approve: canApprove,
        improve: true,
      },
      canUndo: rev.revision > 1,
      basedOnRxVersionNumber: draft.based_on_rx_version_number,
      createdAt: draft.created_at,
      updatedAt: draft.updated_at,
    };
  }

  async parseAndDraft(
    session: SessionRow,
    doctorId: string,
    req: DoctorParseRequest
  ): Promise<{ parseResult: PrescriptionParseResult; draft: DoctorDraftResponse | null }> {
    const parseResult = parsePrescription(req.text);

    if (!req.saveDraft) {
      return { parseResult, draft: null };
    }

    const existingDraft = await this.repo.getPrescriptionDraft(session.id);
    const latestRx = await this.repo.getLatestRxVersion(session.id);
    const isNewDraft = !existingDraft;
    const draftId = existingDraft?.id ?? generateId('rxdrf');
    const newRevision = (existingDraft?.current_revision ?? 0) + 1;
    const draftStatus: DraftStatus =
      parseResult.validationLevel === 'BLOCKING' ? 'NEEDS_CLARIFICATION' : 'READY_FOR_APPROVAL';

    await this.repo.savePrescriptionDraftRevision({
      draftId,
      sessionId: session.id,
      newRevision,
      draftStatus,
      basedOnRxVersionNumber: latestRx?.version_number ?? null,
      rawDictationText: req.text,
      itemsJson: JSON.stringify(parseResult.items),
      validationLevel: parseResult.validationLevel,
      validationIssuesJson: JSON.stringify(parseResult.validationIssues),
      acknowledgedWarningIdsJson: JSON.stringify([]),
      operationJson: JSON.stringify({ type: 'PARSE', source: req.source }),
      isNewDraft,
    });

    await this.repo.writeAudit({
      clinicId: session.clinic_id,
      sessionId: session.id,
      actorRole: 'doctor',
      actorId: doctorId,
      action: 'PRESCRIPTION_DRAFT_PARSED',
      resourceType: 'prescription_draft',
      resourceId: draftId,
      metadata: {
        draftRevision: newRevision,
        itemCount: parseResult.items.length,
        validationLevel: parseResult.validationLevel,
      },
    });

    const refreshedSession = (await this.repo.findSessionById(session.id))!;
    const refreshedDraft = (await this.repo.getPrescriptionDraft(session.id))!;
    const revRow = (await this.repo.getPrescriptionDraftRevision(session.id, newRevision))!;

    return {
      parseResult,
      draft: this.mapDraftResponse(refreshedSession, refreshedDraft, revRow),
    };
  }

  async getDraft(session: SessionRow): Promise<DoctorDraftResponse> {
    const draft = await this.repo.getPrescriptionDraft(session.id);
    if (!draft || draft.current_revision === 0) {
      throw new VaniError({
        code: 'NOT_FOUND',
        status: 404,
        message: 'No prescription draft exists for this session yet.',
      });
    }
    const rev = await this.repo.getPrescriptionDraftRevision(session.id, draft.current_revision);
    if (!rev) {
      throw new VaniError({ code: 'NOT_FOUND', status: 404, message: 'Prescription draft revision not found.' });
    }
    return this.mapDraftResponse(session, draft, rev);
  }

  async improveDraft(
    session: SessionRow,
    doctorId: string,
    req: DoctorImproveRequest
  ): Promise<DoctorImproveResponse> {
    const draft = await this.repo.getPrescriptionDraft(session.id);
    if (!draft) {
      throw new VaniError({ code: 'NOT_FOUND', status: 404, message: 'No prescription draft found to improve.' });
    }

    if (draft.current_revision !== req.expectedDraftRevision) {
      throw new VaniError({
        code: 'DRAFT_REVISION_CONFLICT',
        status: 409,
        message: `Stale prescription draft revision ${req.expectedDraftRevision}; current revision is ${draft.current_revision}.`,
      });
    }

    const currentRev = await this.repo.getPrescriptionDraftRevision(session.id, draft.current_revision);
    if (!currentRev) {
      throw new VaniError({ code: 'NOT_FOUND', status: 404, message: 'Draft revision record missing.' });
    }

    let items = JSON.parse(currentRev.items_json) as PrescriptionItem[];
    let rawDictationText = currentRev.raw_dictation_text;
    let ackIds = req.acknowledgeWarningIds
      ? Array.from(new Set([...(JSON.parse(currentRev.acknowledged_warning_ids_json) as string[]), ...req.acknowledgeWarningIds]))
      : (JSON.parse(currentRev.acknowledged_warning_ids_json) as string[]);
    const changedFields: string[] = [];

    const op = req.operation;

    switch (op.type) {
      case 'ADD_ENTRY': {
        if (op.text) {
          const parsed = parsePrescription(op.text);
          if (parsed.items.length === 0) {
            throw new VaniError({
              code: 'INVALID_INPUT',
              status: 400,
              message: 'Could not extract a medicine entry from the provided text.',
            });
          }
          const added = parsed.items.map((it, idx) => ({
            ...it,
            itemId: `item_${items.length + idx + 1}`,
          }));
          items = [...items, ...added];
          rawDictationText = `${rawDictationText}\n${op.text}`.trim();
        } else if (op.item) {
          const newItem: PrescriptionItem = {
            itemId: `item_${items.length + 1}`,
            medicineId: op.item.medicineId ?? null,
            displayName: op.item.displayName ?? null,
            strength: op.item.strength ?? null,
            medicineForm: op.item.medicineForm ?? null,
            prescribedQuantity: op.item.prescribedQuantity ?? null,
            quantityUnit: op.item.quantityUnit ?? null,
            frequency: op.item.frequency ?? null,
            timing: op.item.timing ?? [],
            foodRelation: op.item.foodRelation ?? null,
            duration: op.item.duration ?? null,
            specialInstructions: op.item.specialInstructions ?? null,
            dictionaryVersion: DICTIONARY_VERSION,
            parserVersion: PARSER_VERSION,
            rawSegment: op.item.rawSegment ?? 'manual_entry',
            dictionarySuggestions: [],
            ambiguities: [],
            unsupportedInstructions: [],
            unknownFields: [],
          };
          items = [...items, newItem];
        } else {
          throw new VaniError({ code: 'INVALID_INPUT', status: 400, message: 'ADD_ENTRY requires text or item.' });
        }
        changedFields.push('items:added');
        break;
      }

      case 'REMOVE_ENTRY': {
        if (op.itemIndex < 0 || op.itemIndex >= items.length) {
          throw new VaniError({
            code: 'INVALID_INPUT',
            status: 400,
            message: `Item index ${op.itemIndex} is out of bounds.`,
          });
        }
        items = items.filter((_, idx) => idx !== op.itemIndex);
        changedFields.push(`items[${op.itemIndex}]:removed`);
        break;
      }

      case 'CORRECT_FIELD': {
        if (op.itemIndex < 0 || op.itemIndex >= items.length) {
          throw new VaniError({
            code: 'INVALID_INPUT',
            status: 400,
            message: `Item index ${op.itemIndex} is out of bounds.`,
          });
        }
        const target = { ...items[op.itemIndex]! };
        if (op.field === 'medicineId') {
          const medId = String(op.value ?? '');
          const dictEntry = lookupMedicineById(medId);
          if (!dictEntry) {
            throw new VaniError({
              code: 'INVALID_INPUT',
              status: 400,
              message: `Unknown synthetic medicineId "${medId}".`,
            });
          }
          target.medicineId = dictEntry.medicineId;
          target.displayName = dictEntry.displayName;
          target.dictionarySuggestions = [];
          changedFields.push(`items[${op.itemIndex}].medicineId`, `items[${op.itemIndex}].displayName`);
        } else {
          (target as Record<string, unknown>)[op.field] = op.value;
          changedFields.push(`items[${op.itemIndex}].${op.field}`);
        }
        // Clear resolved ambiguity/unsupported notes if the doctor explicitly supplied structured value
        if (op.field === 'specialInstructions') {
          target.unsupportedInstructions = [];
        }
        target.ambiguities = [];
        target.unknownFields = target.unknownFields.filter((f) => f !== op.field);
        items = items.map((it, idx) => (idx === op.itemIndex ? target : it));
        break;
      }

      case 'REPLACE_ENTRY': {
        if (op.itemIndex < 0 || op.itemIndex >= items.length) {
          throw new VaniError({
            code: 'INVALID_INPUT',
            status: 400,
            message: `Item index ${op.itemIndex} is out of bounds.`,
          });
        }
        if (op.text) {
          const parsed = parsePrescription(op.text);
          if (parsed.items.length !== 1) {
            throw new VaniError({
              code: 'INVALID_INPUT',
              status: 400,
              message: `REPLACE_ENTRY requires unambiguous text for exactly one medicine entry (parsed ${parsed.items.length}).`,
            });
          }
          const replacement = { ...parsed.items[0]!, itemId: items[op.itemIndex]!.itemId };
          items = items.map((it, idx) => (idx === op.itemIndex ? replacement : it));
        } else if (op.item) {
          const merged: PrescriptionItem = {
            ...items[op.itemIndex]!,
            ...op.item,
            ambiguities: [],
            unsupportedInstructions: [],
          };
          items = items.map((it, idx) => (idx === op.itemIndex ? merged : it));
        } else {
          throw new VaniError({ code: 'INVALID_INPUT', status: 400, message: 'REPLACE_ENTRY requires text or item.' });
        }
        changedFields.push(`items[${op.itemIndex}]:replaced`);
        break;
      }

      case 'REPLACE_DRAFT': {
        const parsed = parsePrescription(op.text);
        items = parsed.items;
        rawDictationText = op.text;
        ackIds = [];
        changedFields.push('rawDictationText', 'items:replaced_all');
        break;
      }

      case 'UNDO_LAST': {
        if (draft.current_revision <= 1) {
          throw new VaniError({
            code: 'INVALID_STATE_TRANSITION',
            status: 409,
            message: 'No previous unapproved draft revision is available to undo.',
          });
        }
        if (currentRev.draft_status === 'APPROVED') {
          throw new VaniError({
            code: 'INVALID_STATE_TRANSITION',
            status: 409,
            message: 'Cannot undo an already approved prescription version. Create an amendment instead.',
          });
        }
        const prevRev = await this.repo.getPrescriptionDraftRevision(session.id, draft.current_revision - 1);
        if (!prevRev) {
          throw new VaniError({ code: 'NOT_FOUND', status: 404, message: 'Previous draft revision not found.' });
        }
        items = JSON.parse(prevRev.items_json) as PrescriptionItem[];
        rawDictationText = prevRev.raw_dictation_text;
        ackIds = JSON.parse(prevRev.acknowledged_warning_ids_json) as string[];
        changedFields.push('undo:restored_previous_revision');
        break;
      }
    }

    const revalidated = revalidatePrescriptionDraftItems(rawDictationText, items);
    const newRevision = draft.current_revision + 1;
    const latestRx = await this.repo.getLatestRxVersion(session.id);
    const draftStatus: DraftStatus =
      revalidated.validationLevel === 'BLOCKING' ? 'NEEDS_CLARIFICATION' : 'READY_FOR_APPROVAL';

    await this.repo.savePrescriptionDraftRevision({
      draftId: draft.id,
      sessionId: session.id,
      newRevision,
      draftStatus,
      basedOnRxVersionNumber: latestRx?.version_number ?? draft.based_on_rx_version_number,
      rawDictationText,
      itemsJson: JSON.stringify(revalidated.items),
      validationLevel: revalidated.validationLevel,
      validationIssuesJson: JSON.stringify(revalidated.validationIssues),
      acknowledgedWarningIdsJson: JSON.stringify(ackIds),
      operationJson: JSON.stringify(op),
      isNewDraft: false,
    });

    await this.repo.writeAudit({
      clinicId: session.clinic_id,
      sessionId: session.id,
      actorRole: 'doctor',
      actorId: doctorId,
      action: 'PRESCRIPTION_DRAFT_IMPROVED',
      resourceType: 'prescription_draft',
      resourceId: draft.id,
      metadata: {
        previousRevision: draft.current_revision,
        newRevision,
        operationType: op.type,
        validationLevel: revalidated.validationLevel,
      },
    });

    const refreshedSession = (await this.repo.findSessionById(session.id))!;
    const refreshedDraft = (await this.repo.getPrescriptionDraft(session.id))!;
    const revRow = (await this.repo.getPrescriptionDraftRevision(session.id, newRevision))!;

    return {
      draft: this.mapDraftResponse(refreshedSession, refreshedDraft, revRow),
      changedFields,
    };
  }

  /**
   * APPROVE (Safety Lock):
   * - Rejects voice commands explicitly.
   * - Idempotent against duplicate retries.
   * - Verifies draft revision.
   * - Independently re-validates on backend; rejects any BLOCKING or unacknowledged REVIEW_REQUIRED issues.
   * - Persists an immutable rx_version + rx_item rows atomically.
   * - Amendments create a new version_number and invalidate affected teach-back sessions.
   */
  async approveDraft(
    session: SessionRow,
    doctorId: string,
    req: DoctorApproveRequest
  ): Promise<ApprovedPrescriptionVersion> {
    if (req.triggerSource === 'voice_command') {
      throw new VaniError({
        code: 'VOICE_APPROVAL_PROHIBITED',
        status: 403,
        message: 'Voice commands cannot approve a prescription. Explicit manual doctor confirmation is required.',
      });
    }

    // Idempotency protection against duplicate approval retries
    if (req.idempotencyKey) {
      const existingByKey = await this.repo.getRxVersionByIdempotencyKey(session.id, req.idempotencyKey);
      if (existingByKey) {
        return this.hydrateRxVersion(existingByKey);
      }
    }

    const draft = await this.repo.getPrescriptionDraft(session.id);
    if (!draft) {
      throw new VaniError({
        code: 'NOT_FOUND',
        status: 404,
        message: 'No prescription draft exists to approve.',
      });
    }

    if (draft.current_revision !== req.expectedDraftRevision) {
      throw new VaniError({
        code: 'DRAFT_REVISION_CONFLICT',
        status: 409,
        message: `Stale prescription draft revision ${req.expectedDraftRevision}; current revision is ${draft.current_revision}.`,
      });
    }

    const revRow = await this.repo.getPrescriptionDraftRevision(session.id, draft.current_revision);
    if (!revRow) {
      throw new VaniError({ code: 'NOT_FOUND', status: 404, message: 'Prescription draft revision not found.' });
    }

    if (revRow.draft_status === 'APPROVED') {
      throw new VaniError({
        code: 'PRESCRIPTION_VERSION_CONFLICT',
        status: 409,
        message: 'This draft revision was already approved. Use IMPROVE to create an amendment draft.',
      });
    }

    if (detectVoiceApprovalCommand(revRow.raw_dictation_text)) {
      throw new VaniError({
        code: 'VOICE_APPROVAL_PROHIBITED',
        status: 403,
        message: 'Draft contains a prohibited spoken approval command. Clean the draft via IMPROVE before manual approval.',
      });
    }

    const items = JSON.parse(revRow.items_json) as PrescriptionItem[];
    const storedAckIds = JSON.parse(revRow.acknowledged_warning_ids_json) as string[];
    const allAckIds = Array.from(new Set([...storedAckIds, ...req.acknowledgedWarningIds]));

    // Independent backend validation (never trust client-side validation alone)
    const validation = validatePrescriptionItems(items);
    const storedIssues = JSON.parse(revRow.validation_issues_json) as ValidationIssue[];

    // Combine backend validation issues with any alias-resolution review warnings recorded at parse time
    const aliasWarnings = storedIssues.filter((i) => i.code === 'ALIAS_RESOLVED_CONFIRMATION');
    const combinedIssues = [...validation.validationIssues];
    for (const aw of aliasWarnings) {
      if (!combinedIssues.some((c) => c.id === aw.id)) {
        combinedIssues.push(aw);
      }
    }

    const blockingIssues = combinedIssues.filter((i) => i.severity === 'BLOCKING');
    if (blockingIssues.length > 0) {
      throw new VaniError({
        code: 'BLOCKING_VALIDATION_ISSUES',
        status: 422,
        message: 'Prescription cannot be approved while unresolved blocking validation issues exist.',
        details: blockingIssues.map((b) => ({
          field: b.field ?? undefined,
          code: b.code,
          message: b.message,
        })),
      });
    }

    const unacknowledgedWarnings = combinedIssues.filter(
      (i) => i.severity === 'REVIEW_REQUIRED' && i.requiresAcknowledgment && !allAckIds.includes(i.id)
    );
    if (unacknowledgedWarnings.length > 0) {
      throw new VaniError({
        code: 'BLOCKING_VALIDATION_ISSUES',
        status: 422,
        message: 'All REVIEW_REQUIRED warnings must be explicitly acknowledged before approving.',
        details: unacknowledgedWarnings.map((w) => ({
          field: w.field ?? undefined,
          code: w.id,
          message: w.message,
        })),
      });
    }

    const latestRx = await this.repo.getLatestRxVersion(session.id);
    const nextVersionNumber = (latestRx?.version_number ?? 0) + 1;
    const isAmendment = nextVersionNumber > 1;
    const rxVersionId = generateId('rxv');
    const approvedAt = nowIso();

    const marathiRendered = renderApprovedPrescriptionSummaryMarathi(items);

    const rxVersionRow: RxVersionRow = {
      id: rxVersionId,
      session_id: session.id,
      version_number: nextVersionNumber,
      approved_by_doctor_id: doctorId,
      approved_from_draft_revision: revRow.revision,
      amendment_reason: req.amendmentReason ?? null,
      template_version: marathiRendered.templateVersion,
      dictionary_version: DICTIONARY_VERSION,
      parser_version: PARSER_VERSION,
      acknowledged_warning_ids_json: JSON.stringify(allAckIds),
      marathi_instructions_json: JSON.stringify(marathiRendered.instructions),
      marathi_full_summary: marathiRendered.fullSummaryMarathi,
      idempotency_key: req.idempotencyKey ?? null,
      is_latest: 1,
      approved_at: approvedAt,
    };

    const rxItemRows: RxItemRow[] = items.map((item, idx) => ({
      id: generateId('rxi'),
      rx_version_id: rxVersionId,
      item_order: idx + 1,
      medicine_id: item.medicineId!,
      display_name: item.displayName!,
      strength: item.strength!,
      medicine_form: item.medicineForm!,
      prescribed_quantity: item.prescribedQuantity!,
      quantity_unit: item.quantityUnit!,
      frequency: item.frequency!,
      timing_json: JSON.stringify(item.timing),
      food_relation: item.foodRelation!,
      duration_value: item.duration!.value,
      duration_unit: item.duration!.unit,
      special_instructions: item.specialInstructions,
      dictionary_version: item.dictionaryVersion,
      parser_version: item.parserVersion,
      raw_segment: item.rawSegment,
    }));

    // Atomic persistence BEFORE event emission
    await this.repo.approvePrescriptionAtomic({
      rxVersion: rxVersionRow,
      items: rxItemRows,
      draftId: draft.id,
    });

    await this.repo.writeAudit({
      clinicId: session.clinic_id,
      sessionId: session.id,
      actorRole: 'doctor',
      actorId: doctorId,
      action: isAmendment ? 'PRESCRIPTION_AMENDED' : 'PRESCRIPTION_APPROVED',
      resourceType: 'rx_version',
      resourceId: rxVersionId,
      metadata: {
        versionNumber: nextVersionNumber,
        itemCount: rxItemRows.length,
        approvedFromDraftRevision: revRow.revision,
      },
    });

    await emitSessionEvent(this.env, {
      type: isAmendment ? 'PRESCRIPTION_AMENDED' : 'PRESCRIPTION_APPROVED',
      sessionId: session.id,
      actorRole: 'doctor',
      payload: {
        rxVersionId,
        versionNumber: nextVersionNumber,
        isAmendment,
      },
    });

    return this.hydrateRxVersion(rxVersionRow);
  }

  async getLatestApprovedPrescription(session: SessionRow): Promise<ApprovedPrescriptionVersion> {
    const latest = await this.repo.getLatestRxVersion(session.id);
    if (!latest) {
      throw new VaniError({
        code: 'NOT_FOUND',
        status: 404,
        message: 'No approved prescription is available for this session yet.',
      });
    }
    return this.hydrateRxVersion(latest);
  }

  async getPrescriptionHistory(session: SessionRow): Promise<ApprovedPrescriptionVersion[]> {
    const versions = await this.repo.listRxVersions(session.id);
    return Promise.all(versions.map((v) => this.hydrateRxVersion(v)));
  }

  async hydrateRxVersion(row: RxVersionRow): Promise<ApprovedPrescriptionVersion> {
    const itemRows = await this.repo.listRxItems(row.id);
    const items: PrescriptionItem[] = itemRows.map((r) => ({
      itemId: r.id,
      medicineId: r.medicine_id,
      displayName: r.display_name,
      strength: r.strength,
      medicineForm: r.medicine_form as PrescriptionItem['medicineForm'],
      prescribedQuantity: r.prescribed_quantity,
      quantityUnit: r.quantity_unit as PrescriptionItem['quantityUnit'],
      frequency: r.frequency as PrescriptionItem['frequency'],
      timing: JSON.parse(r.timing_json) as PrescriptionItem['timing'],
      foodRelation: r.food_relation as PrescriptionItem['foodRelation'],
      duration: {
        value: r.duration_value,
        unit: r.duration_unit as NonNullable<PrescriptionItem['duration']>['unit'],
      },
      specialInstructions: r.special_instructions,
      dictionaryVersion: r.dictionary_version,
      parserVersion: r.parser_version,
      rawSegment: r.raw_segment,
      dictionarySuggestions: [],
      ambiguities: [],
      unsupportedInstructions: [],
      unknownFields: [],
    }));

    return {
      rxVersionId: row.id,
      sessionId: row.session_id,
      versionNumber: row.version_number,
      approvedByDoctorId: row.approved_by_doctor_id,
      approvedFromDraftRevision: row.approved_from_draft_revision,
      amendmentReason: row.amendment_reason,
      templateVersion: row.template_version,
      dictionaryVersion: row.dictionary_version,
      parserVersion: row.parser_version,
      acknowledgedWarningIds: JSON.parse(row.acknowledged_warning_ids_json) as string[],
      items,
      marathiInstructions: JSON.parse(row.marathi_instructions_json) as ApprovedPrescriptionVersion['marathiInstructions'],
      marathiFullSummary: row.marathi_full_summary,
      approvedAt: row.approved_at,
      isLatest: row.is_latest === 1,
    };
  }
}
