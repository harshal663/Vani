// purpose: Pure clinical brief translation state mapping and live WebSocket snapshot/queue update helpers.
import type {
  ClinicalBrief,
  IntakeState,
  SessionSnapshot,
  TranslateStatus,
  WsEvent,
} from '@vani/api-client';

export interface IntakeTranslationReadyPayload {
  briefEn: string | null;
  translateStatus: TranslateStatus;
  translateProvider: string | null;
}

export interface BriefTranslationView {
  status: TranslateStatus;
  marathiText: string;
  englishText: string | null;
  showEnglishBesideMarathi: boolean;
  badgeLabel: string;
  translationLabel: string;
  warningText: string | null;
  testId:
    | 'translation-pending-badge'
    | 'translation-ready-badge'
    | 'translation-mismatch-warning'
    | 'translation-unavailable-warning';
}

export interface QueueIntakeStatusRecord {
  state: IntakeState;
  rev: number;
  retries: number;
  message?: string;
}

export interface QueueBriefSyncState {
  briefById: Record<string, ClinicalBrief>;
  intakeStatusById: Record<string, QueueIntakeStatusRecord>;
  translationById: Record<string, IntakeTranslationReadyPayload>;
}

const TRANSLATION_LABELS: Record<TranslateStatus, string> = {
  ready: 'Machine-translated',
  pending: 'English translation pending',
  unavailable_mismatch: 'Translation unavailable (entity mismatch)',
  unavailable: 'Translation unavailable',
};

function getNonEmptyText(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function getTranslationLabelForStatus(status: TranslateStatus): string {
  return TRANSLATION_LABELS[status];
}

export function resolveBriefTranslateStatus(brief: ClinicalBrief): TranslateStatus {
  if (brief.translateStatus === 'unavailable_mismatch') {
    return 'unavailable_mismatch';
  }
  if (brief.translateStatus === 'pending') {
    return 'pending';
  }
  if (brief.translateStatus === 'unavailable') {
    return 'unavailable';
  }
  if (brief.translateStatus === 'ready') {
    return getNonEmptyText(brief.briefEn) ? 'ready' : 'unavailable';
  }

  if (brief.translated && getNonEmptyText(brief.briefEn)) {
    return 'ready';
  }
  const label = brief.translationLabel?.toLowerCase() ?? '';
  if (label.includes('mismatch')) {
    return 'unavailable_mismatch';
  }
  if (label.includes('unavailable')) {
    return 'unavailable';
  }
  return 'pending';
}

export function resolveBriefTranslationView(
  brief: ClinicalBrief
): BriefTranslationView {
  const status = resolveBriefTranslateStatus(brief);
  const marathiText =
    getNonEmptyText(brief.cleanMr) ??
    getNonEmptyText(brief.transcriptMr) ??
    getNonEmptyText(brief.briefText) ??
    '';
  const englishText =
    status === 'ready' ? getNonEmptyText(brief.briefEn) : null;

  switch (status) {
    case 'ready':
      return {
        status: 'ready',
        marathiText,
        englishText,
        showEnglishBesideMarathi: Boolean(englishText),
        badgeLabel: 'Machine-translated',
        translationLabel: TRANSLATION_LABELS.ready,
        warningText: null,
        testId: 'translation-ready-badge',
      };
    case 'unavailable_mismatch':
      return {
        status: 'unavailable_mismatch',
        marathiText,
        englishText: null,
        showEnglishBesideMarathi: false,
        badgeLabel: 'Translation mismatch warning',
        translationLabel: TRANSLATION_LABELS.unavailable_mismatch,
        warningText:
          'Numbers or drug names in English translation did not match the Marathi source. Rely on the Marathi brief or Show Original.',
        testId: 'translation-mismatch-warning',
      };
    case 'unavailable':
      return {
        status: 'unavailable',
        marathiText,
        englishText: null,
        showEnglishBesideMarathi: false,
        badgeLabel: 'Translation unavailable',
        translationLabel: TRANSLATION_LABELS.unavailable,
        warningText:
          'English translation unavailable — continue consultation with the Marathi brief or Show Original.',
        testId: 'translation-unavailable-warning',
      };
    case 'pending':
    default:
      return {
        status: 'pending',
        marathiText,
        englishText: null,
        showEnglishBesideMarathi: false,
        badgeLabel: 'English translation pending',
        translationLabel: TRANSLATION_LABELS.pending,
        warningText: null,
        testId: 'translation-pending-badge',
      };
  }
}

function buildUpdatedBriefText(
  brief: ClinicalBrief,
  translationLabel: string,
  complaint: string
): string {
  const nextLine1 = `${translationLabel}: ${complaint || 'not specified'}`;
  const existingParts = brief.briefText ? brief.briefText.split(' | ') : [];
  if (
    existingParts.length >= 4 &&
    existingParts[1]?.startsWith('Duration:') &&
    existingParts[2]?.startsWith('Fever:')
  ) {
    const updatedParts = [...existingParts];
    updatedParts[0] = nextLine1;
    return updatedParts.join(' | ');
  }

  const duration = brief.fields?.duration_text ?? brief.duration ?? 'not specified';
  const fever = brief.fever ?? 'unknown';
  const allergyText =
    brief.fields?.allergies && brief.fields.allergies.length > 0
      ? brief.fields.allergies.join(', ')
      : brief.allergy;
  const currentMedsText =
    brief.fields?.current_meds && brief.fields.current_meds.length > 0
      ? brief.fields.current_meds.join(', ')
      : brief.currentMeds;
  const fourthParts: string[] = [];
  if (allergyText) fourthParts.push(`Allergy: ${allergyText}`);
  if (currentMedsText) fourthParts.push(`Current meds: ${currentMedsText}`);

  return [
    nextLine1,
    `Duration: ${duration}`,
    `Fever: ${fever}`,
    `Allergies/Meds (patient-reported, unverified): ${
      fourthParts.length > 0 ? fourthParts.join('; ') : 'none reported'
    }`,
  ].join(' | ');
}

export function applyTranslationReadyToBrief(
  brief: ClinicalBrief,
  payload: IntakeTranslationReadyPayload
): ClinicalBrief {
  const validEnglish = getNonEmptyText(payload.briefEn);
  const nextStatus: TranslateStatus =
    payload.translateStatus === 'ready'
      ? validEnglish
        ? 'ready'
        : 'unavailable'
      : payload.translateStatus;
  const translated = nextStatus === 'ready' && validEnglish !== null;
  const nextBriefEn = translated ? validEnglish : null;
  const translationLabel = getTranslationLabelForStatus(nextStatus);
  const complaint =
    (translated && nextBriefEn
      ? nextBriefEn
      : getNonEmptyText(brief.fields?.complaint) ??
        getNonEmptyText(brief.chiefComplaint) ??
        getNonEmptyText(brief.cleanMr) ??
        getNonEmptyText(brief.transcriptMr)) ?? 'not specified';

  return {
    ...brief,
    briefEn: nextBriefEn,
    translateStatus: nextStatus,
    translateProvider: payload.translateProvider,
    translated,
    translationLabel,
    briefText: buildUpdatedBriefText(brief, translationLabel, complaint),
  };
}

export function applyIntakeTranslationEventToSnapshot(
  snapshot: SessionSnapshot,
  event: WsEvent
): SessionSnapshot {
  if (event.event === 'intake.brief') {
    return {
      ...snapshot,
      brief: event.payload,
      ...(event.payload.state !== undefined
        ? { intakeState: event.payload.state }
        : {}),
      ...(event.payload.rev !== undefined
        ? { intakeRev: event.payload.rev }
        : {}),
    };
  }

  if (event.event === 'intake.translation_ready') {
    if (!snapshot.brief) return snapshot;
    return {
      ...snapshot,
      brief: applyTranslationReadyToBrief(snapshot.brief, event.payload),
    };
  }

  if (event.event === 'intake.state') {
    return {
      ...snapshot,
      intakeState: event.payload.state,
      intakeRev: event.payload.rev,
    };
  }

  if (event.event === 'session.state') {
    return event.payload;
  }

  if (event.event === 'session.closed') {
    return {
      ...snapshot,
      status: 'closed',
    };
  }

  return snapshot;
}

export function mergeFresherClinicalBrief(
  localBrief: ClinicalBrief | null,
  queueBrief: ClinicalBrief | null | undefined
): ClinicalBrief | null {
  if (!queueBrief) return localBrief;
  if (!localBrief) return queueBrief;

  const localRev = localBrief.rev ?? 0;
  const queueRev = queueBrief.rev ?? 0;
  if (queueRev > localRev) {
    return queueBrief;
  }

  if (queueRev === localRev) {
    const localStatus = resolveBriefTranslateStatus(localBrief);
    const queueStatus = resolveBriefTranslateStatus(queueBrief);
    if (localStatus === 'pending' && queueStatus !== 'pending') {
      return queueBrief;
    }
  }

  return localBrief;
}

export function resolveRelatedSessionKeys(
  id: string,
  sessionMappings: Record<string, { sessionId: string }>
): string[] {
  const keys = new Set<string>([id]);
  if (sessionMappings[id]?.sessionId) {
    keys.add(sessionMappings[id].sessionId);
  }
  for (const [patientId, entry] of Object.entries(sessionMappings)) {
    if (entry.sessionId === id) {
      keys.add(patientId);
    }
  }
  return Array.from(keys);
}

export function applyWsEventToQueueBriefState(
  prev: QueueBriefSyncState,
  event: WsEvent,
  sessionMappings: Record<string, { sessionId: string }>
): QueueBriefSyncState {
  const keys = resolveRelatedSessionKeys(event.sessionId, sessionMappings);

  if (event.event === 'intake.state') {
    const nextStatus = { ...prev.intakeStatusById };
    for (const key of keys) {
      nextStatus[key] = event.payload;
    }
    return { ...prev, intakeStatusById: nextStatus };
  }

  if (event.event === 'intake.brief') {
    const nextStatus = { ...prev.intakeStatusById };
    const nextBriefs = { ...prev.briefById };
    const nextTranslations = { ...prev.translationById };
    const statusRecord: QueueIntakeStatusRecord = {
      state: event.payload.state ?? 'delivered',
      rev: event.payload.rev ?? 1,
      retries: event.payload.retries ?? 0,
    };

    for (const key of keys) {
      nextStatus[key] = statusRecord;
      nextBriefs[key] = event.payload;
      // Clear any translation patch from an earlier intake revision
      delete nextTranslations[key];
    }
    return {
      briefById: nextBriefs,
      intakeStatusById: nextStatus,
      translationById: nextTranslations,
    };
  }

  if (event.event === 'intake.translation_ready') {
    const nextBriefs = { ...prev.briefById };
    const nextTranslations = { ...prev.translationById };
    for (const key of keys) {
      nextTranslations[key] = event.payload;
      const existingBrief = prev.briefById[key];
      if (existingBrief) {
        nextBriefs[key] = applyTranslationReadyToBrief(existingBrief, event.payload);
      }
    }
    return {
      ...prev,
      briefById: nextBriefs,
      translationById: nextTranslations,
    };
  }

  if (event.event === 'session.state') {
    const snap = event.payload;
    const snapKeys = resolveRelatedSessionKeys(snap.sessionId, sessionMappings);
    const nextStatus = { ...prev.intakeStatusById };
    const nextBriefs = { ...prev.briefById };
    const nextTranslations = { ...prev.translationById };

    if (snap.intakeState) {
      const record: QueueIntakeStatusRecord = {
        state: snap.intakeState,
        rev: snap.intakeRev ?? 0,
        retries: 0,
      };
      for (const key of snapKeys) {
        nextStatus[key] = record;
      }
    } else if (snap.brief?.state) {
      const record: QueueIntakeStatusRecord = {
        state: snap.brief.state,
        rev: snap.brief.rev ?? 1,
        retries: snap.brief.retries ?? 0,
      };
      for (const key of snapKeys) {
        nextStatus[key] = record;
      }
    }

    if (snap.brief) {
      for (const key of snapKeys) {
        nextBriefs[key] = snap.brief;
        delete nextTranslations[key];
      }
    }

    return {
      briefById: nextBriefs,
      intakeStatusById: nextStatus,
      translationById: nextTranslations,
    };
  }

  if (event.event === 'session.closed') {
    const nextStatus = { ...prev.intakeStatusById };
    for (const key of keys) {
      delete nextStatus[key];
    }
    return {
      ...prev,
      intakeStatusById: nextStatus,
    };
  }

  return prev;
}
