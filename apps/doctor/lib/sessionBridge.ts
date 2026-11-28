import { INITIAL_PATIENTS, type MedicationItem } from './mockPatients';

export type PatientDoseSlot = 'M' | 'A' | 'N';
export type PatientFoodRelation = 'after' | 'before' | 'empty' | 'with';
export type PatientMedForm = 'tablet' | 'capsule' | 'syrup';

export interface PatientRxItem {
  id: string;
  drug: string;
  strength: string;
  form: PatientMedForm;
  slots: PatientDoseSlot[];
  food: PatientFoodRelation;
  days: number;
  prn?: boolean;
}

export interface PatientRxVersion {
  version: number;
  lockedAt: string;
  amended?: boolean;
  items: PatientRxItem[];
}

export type TeachbackOutcome =
  | 'pending'
  | 'pass'
  | 'pass_after_replay'
  | 'retry_once'
  | 'flagged';

export type TeachbackSessionStatus = 'pending' | 'passed' | 'needs_followup';
export type SessionLanguage = 'mr' | 'hi' | 'en';

export interface MissedMedicineRecord {
  medicineName: string;
  attempts: number;
  lastAnswer?: string;
  reason?: string;
}

export interface TeachbackSummary {
  status: TeachbackSessionStatus;
  missedMedicines: MissedMedicineRecord[];
  completedAt?: string;
  language?: SessionLanguage;
}

export interface TeachbackAnswer {
  slots: PatientDoseSlot[];
  food: PatientFoodRelation | null;
}

export interface TeachbackRecord {
  rxId: string;
  drug: string;
  attempts: number;
  outcome: TeachbackOutcome;
  lastTranscript?: string;
  lastAnswer?: TeachbackAnswer;
  updatedAt?: string;
}

export interface PatientIntakePayload {
  chiefTranscript?: string;
  chiefSymptoms?: string[];
  q1Transcript?: string;
  durationLabel?: string | null;
  fever?: 'yes' | 'no' | 'unknown';
  q2Transcript?: string;
  allergy?: string | null;
  currentMeds?: string | null;
  usedTapFallback?: boolean;
}

export interface SessionRecord {
  rx?: PatientRxVersion;
  intake?: unknown;
  teachback: TeachbackRecord[];
  teachbackSummary: TeachbackSummary;
  consentAt?: string;
  consentVersion?: string;
}

export interface SessionSummaryItem {
  status: TeachbackSessionStatus;
  needsFollowUp: boolean;
  missedCount: number;
  missedMedicines: MissedMedicineRecord[];
  completedAt?: string;
  language?: SessionLanguage;
  hasRx: boolean;
  hasIntake: boolean;
}

export const KNOWN_PATIENT_IDS = new Set(INITIAL_PATIENTS.map((p) => p.id));

const SLOT_ORDER: PatientDoseSlot[] = ['M', 'A', 'N'];

const globalForBridge = globalThis as typeof globalThis & {
  __vaniSessionStore?: Map<string, SessionRecord>;
};

/**
 * Returns the process-wide in-memory session bridge store attached to globalThis.
 */
export function getSessionStore(): Map<string, SessionRecord> {
  if (!globalForBridge.__vaniSessionStore) {
    globalForBridge.__vaniSessionStore = new Map<string, SessionRecord>();
  }
  return globalForBridge.__vaniSessionStore;
}

export function getSession(sessionId: string): SessionRecord | undefined {
  return getSessionStore().get(sessionId);
}

export function getOrCreateSession(sessionId: string): SessionRecord {
  const store = getSessionStore();
  const existing = store.get(sessionId);
  if (existing) {
    if (!existing.teachbackSummary) {
      existing.teachbackSummary = { status: 'pending', missedMedicines: [] };
    }
    return existing;
  }

  const created: SessionRecord = {
    teachback: [],
    teachbackSummary: {
      status: 'pending',
      missedMedicines: [],
    },
  };
  store.set(sessionId, created);
  return created;
}

export function deleteSession(sessionId: string): boolean {
  return getSessionStore().delete(sessionId);
}

function normalizeSlots(slots: PatientDoseSlot[]): PatientDoseSlot[] {
  const unique = new Set(slots);
  return SLOT_ORDER.filter((slot) => unique.has(slot));
}

function detectMedForm(med: MedicationItem): PatientMedForm {
  const haystack = `${med.medicineName} ${med.dosage}`.toLowerCase();
  if (
    /\b(syrup|suspension|susp|gargle|gargles|solution|drops|ml|tsp)\b/i.test(
      haystack
    ) ||
    haystack.includes('syrup') ||
    haystack.includes('suspension')
  ) {
    return 'syrup';
  }
  if (/\b(capsule|capsules|cap)\b/i.test(haystack) || haystack.includes('capsule')) {
    return 'capsule';
  }
  return 'tablet';
}

function parseFrequencySlots(
  frequency: string,
  specialNotes: string
): { slots: PatientDoseSlot[]; prn: boolean } {
  const freq = frequency.trim();
  const notes = specialNotes.trim();
  const prn = /\b(sos|prn|as needed|if needed|when required)\b/i.test(freq);

  const regimenMatch = freq.match(/\b(\d+)\s*-\s*(\d+)\s*-\s*(\d+)\b/);
  if (regimenMatch) {
    const slots: PatientDoseSlot[] = [];
    if (Number(regimenMatch[1]) > 0) slots.push('M');
    if (Number(regimenMatch[2]) > 0) slots.push('A');
    if (Number(regimenMatch[3]) > 0) slots.push('N');
    return {
      slots: slots.length > 0 ? normalizeSlots(slots) : ['M'],
      prn,
    };
  }

  const combined = `${freq} ${notes}`;
  const slots: PatientDoseSlot[] = [];

  if (/\b(morning|breakfast|am)\b/i.test(freq)) slots.push('M');
  if (/\b(afternoon|noon|lunch)\b/i.test(freq)) slots.push('A');
  if (/\b(night|bedtime|dinner|evening|hs)\b/i.test(freq)) slots.push('N');

  if (slots.length === 0) {
    if (/\b(thrice|tid|tds|3\s*(x|times)|max\s*3)\b/i.test(freq)) {
      slots.push('M', 'A', 'N');
    } else if (/\b(twice|bd|bid|2\s*(x|times))\b/i.test(freq)) {
      slots.push('M', 'N');
    } else if (/\b(morning|breakfast)\b/i.test(combined)) {
      slots.push('M');
    } else if (/\b(afternoon|lunch)\b/i.test(combined)) {
      slots.push('A');
    } else if (/\b(night|bedtime|dinner)\b/i.test(combined)) {
      slots.push('N');
    } else {
      slots.push('M');
    }
  }

  return { slots: normalizeSlots(slots), prn };
}

function parseFoodRelation(
  specialNotes: string,
  frequency: string
): PatientFoodRelation {
  const text = `${specialNotes} ${frequency}`.toLowerCase();

  if (/\b(empty\s*stomach|empty|fasting)\b|before\s*tea/i.test(text)) {
    return 'empty';
  }
  if (
    /\bbefore\s*(food|meal|meals|breakfast|lunch|dinner)\b|\bpre[-\s]*meal\b/i.test(
      text
    )
  ) {
    return 'before';
  }
  if (
    /\bwith\s*(food|meal|meals|milk|breakfast|lunch|dinner)\b/i.test(text)
  ) {
    return 'with';
  }
  return 'after';
}

function parseDurationDays(duration: string): number {
  const match = duration.match(/(\d+)/);
  if (!match) return 5;

  const value = Number.parseInt(match[1], 10);
  if (!Number.isFinite(value) || value <= 0) return 5;

  if (/month/i.test(duration)) return value * 30;
  if (/week/i.test(duration)) return value * 7;
  return value;
}

/**
 * Converts Doctor Dashboard MedicationItem[] into the Patient Mobile App RxVersion schema.
 */
export function convertDoctorMedsToPatientRx(
  meds: MedicationItem[],
  previousVersion = 0
): PatientRxVersion {
  const items: PatientRxItem[] = meds
    .filter((med) => med.medicineName.trim().length > 0)
    .map((med, idx) => {
      const { slots, prn } = parseFrequencySlots(med.frequency, med.specialNotes);
      const item: PatientRxItem = {
        id: med.id || `rx-${idx + 1}`,
        drug: med.medicineName.trim(),
        strength: med.dosage.trim(),
        form: detectMedForm(med),
        slots,
        food: parseFoodRelation(med.specialNotes, med.frequency),
        days: parseDurationDays(med.duration),
      };
      if (prn) {
        item.prn = true;
      }
      return item;
    });

  const nextVersion = previousVersion + 1;
  return {
    version: nextVersion,
    lockedAt: new Date().toISOString(),
    amended: previousVersion > 0,
    items,
  };
}

export function upsertSessionRxFromMeds(
  sessionId: string,
  meds: MedicationItem[]
): PatientRxVersion {
  const session = getOrCreateSession(sessionId);
  const previousVersion = session.rx?.version ?? 0;
  const rx = convertDoctorMedsToPatientRx(meds, previousVersion);
  session.rx = rx;
  // Reset teach-back status when a new or amended Rx is sent
  session.teachback = [];
  session.teachbackSummary = {
    status: 'pending',
    missedMedicines: [],
    language: session.teachbackSummary?.language,
  };
  return rx;
}

export function upsertSessionRx(
  sessionId: string,
  incomingRx: PatientRxVersion
): PatientRxVersion {
  const session = getOrCreateSession(sessionId);
  const previousVersion = session.rx?.version ?? 0;
  const nextVersion =
    previousVersion > 0
      ? Math.max(incomingRx.version, previousVersion + 1)
      : incomingRx.version || 1;

  const stored: PatientRxVersion = {
    ...incomingRx,
    version: nextVersion,
    lockedAt: incomingRx.lockedAt || new Date().toISOString(),
    amended: previousVersion > 0 ? true : Boolean(incomingRx.amended),
  };
  session.rx = stored;
  session.teachback = [];
  session.teachbackSummary = {
    status: 'pending',
    missedMedicines: [],
    language: session.teachbackSummary?.language,
  };
  return stored;
}

export function setSessionIntake(
  sessionId: string,
  intake: unknown
): SessionRecord {
  const session = getOrCreateSession(sessionId);
  session.intake = intake;
  return session;
}

function deriveSummaryFromRecords(
  records: TeachbackRecord[],
  existing: TeachbackSummary
): TeachbackSummary {
  const flagged = records.filter((r) => r.outcome === 'flagged');
  if (flagged.length > 0) {
    return {
      ...existing,
      status: 'needs_followup',
      missedMedicines: flagged.map((r) => ({
        medicineName: r.drug,
        attempts: r.attempts,
        lastAnswer: r.lastTranscript,
        reason: 'Missed teach-back twice',
      })),
    };
  }

  const allPassed =
    records.length > 0 &&
    records.every((r) => r.outcome === 'pass' || r.outcome === 'pass_after_replay');

  return {
    ...existing,
    status: allPassed ? 'passed' : existing.status,
  };
}

export function upsertSessionTeachback(
  sessionId: string,
  result: TeachbackRecord
): SessionRecord {
  const session = getOrCreateSession(sessionId);
  const stamped: TeachbackRecord = {
    ...result,
    updatedAt: result.updatedAt ?? new Date().toISOString(),
  };
  const existingIdx = session.teachback.findIndex(
    (entry) => entry.rxId === stamped.rxId
  );
  if (existingIdx >= 0) {
    session.teachback[existingIdx] = stamped;
  } else {
    session.teachback.push(stamped);
  }

  session.teachbackSummary = deriveSummaryFromRecords(
    session.teachback,
    session.teachbackSummary
  );
  return session;
}

export function updateSessionTeachbackSummary(
  sessionId: string,
  summary: Partial<TeachbackSummary>
): SessionRecord {
  const session = getOrCreateSession(sessionId);
  const current = session.teachbackSummary ?? {
    status: 'pending',
    missedMedicines: [],
  };

  const mergedMissed = Array.isArray(summary.missedMedicines)
    ? summary.missedMedicines
    : current.missedMedicines;

  const nextStatus: TeachbackSessionStatus =
    summary.status ??
    (mergedMissed.length > 0 ? 'needs_followup' : current.status);

  session.teachbackSummary = {
    status: nextStatus,
    missedMedicines: mergedMissed,
    completedAt:
      summary.completedAt ??
      (nextStatus !== 'pending' ? new Date().toISOString() : current.completedAt),
    language: summary.language ?? current.language,
  };

  return session;
}

export function setSessionConsent(
  sessionId: string,
  consentedAt?: string,
  consentVersion?: string
): SessionRecord {
  const session = getOrCreateSession(sessionId);
  session.consentAt = consentedAt || new Date().toISOString();
  if (consentVersion) {
    session.consentVersion = consentVersion;
  }
  return session;
}

export function getAllSessionSummaries(): Record<string, SessionSummaryItem> {
  const store = getSessionStore();
  const summaries: Record<string, SessionSummaryItem> = {};

  for (const [sessionId, record] of store.entries()) {
    const tbSummary = record.teachbackSummary ?? {
      status: 'pending' as TeachbackSessionStatus,
      missedMedicines: [],
    };
    const missedCount =
      tbSummary.missedMedicines.length > 0
        ? tbSummary.missedMedicines.length
        : record.teachback.filter((t) => t.outcome === 'flagged').length;

    summaries[sessionId] = {
      status: tbSummary.status,
      needsFollowUp: tbSummary.status === 'needs_followup' || missedCount > 0,
      missedCount,
      missedMedicines: tbSummary.missedMedicines,
      completedAt: tbSummary.completedAt,
      language: tbSummary.language,
      hasRx: Boolean(record.rx && record.rx.items.length > 0),
      hasIntake: Boolean(record.intake),
    };
  }

  return summaries;
}
