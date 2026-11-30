// purpose: Pure adapters mapping live Worker dashboard rows, session snapshots, and WS events to anonymous PatientRecord queue items.
import type {
  ClinicalBrief,
  DashboardResponse,
  IntakeState,
  SessionSnapshot,
} from '@vani/api-client';
import type { AllergyAlert, PatientRecord, PatientStatus } from './mockPatients';

export type DashboardSessionRow = DashboardResponse['sessions'][number];

const AVATAR_SWATCHES: Array<{ bg: string; tone: string }> = [
  { bg: '#e4e4d0', tone: '#034f46' },
  { bg: '#f0d7ff', tone: '#1a1a1a' },
  { bg: '#fcf8d8', tone: '#5e5515' },
  { bg: '#cef5ca', tone: '#114e0b' },
];

export interface LiveIntakeStatusSlice {
  state: IntakeState;
  rev: number;
  retries: number;
  message?: string;
}

export function buildAllergyAlertsFromBrief(
  brief: ClinicalBrief | null | undefined
): AllergyAlert[] {
  const list = brief?.fields?.allergies ?? [];
  return list
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && !/^(?:none|nil|नाही|नहीं)$/i.test(entry))
    .map((allergen) => ({
      allergen,
      reaction: 'Reported during patient voice intake',
      conflictKeywords: [allergen.toLowerCase()],
    }));
}

export function deriveQueuePatientStatus(params: {
  sessionStatus: string;
  rxVersion: number;
  intakeBadge?: string | null;
  hasBrief: boolean;
  intakeState?: IntakeState;
  existingStatus?: PatientStatus;
}): PatientStatus {
  if (
    params.sessionStatus === 'closed' ||
    params.sessionStatus === 'locked' ||
    params.rxVersion > 0
  ) {
    return 'done';
  }
  if (
    params.existingStatus === 'done' &&
    params.sessionStatus === 'open' &&
    params.rxVersion === 0
  ) {
    // Allow temporary manual queue completion to stick until session closes/locks.
    return 'done';
  }
  if (
    params.hasBrief ||
    Boolean(params.intakeBadge) ||
    params.intakeState === 'awaiting_confirm' ||
    params.intakeState === 'refined' ||
    params.intakeState === 'delivered'
  ) {
    return 'in_consult';
  }
  return 'waiting';
}

function computeInitials(label: string): string {
  const parts = label.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'AP';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function mapDashboardRowToPatientRecord(params: {
  row: DashboardSessionRow;
  index: number;
  snapshot?: SessionSnapshot | null;
  liveBrief?: ClinicalBrief | null;
  intakeStatus?: LiveIntakeStatusSlice | null;
  existing?: PatientRecord;
}): PatientRecord {
  const { row, index, snapshot, liveBrief, intakeStatus, existing } = params;
  const activeBrief = liveBrief ?? snapshot?.brief ?? null;
  const createdMs = (row.createdAt || Math.floor(Date.now() / 1000)) * 1000;
  const createdDate = new Date(createdMs);
  const hours = createdDate.getHours();
  const minutes = createdDate.getMinutes();
  const appointmentTime = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  const appointmentDisplay = createdDate.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
  const slotGroup: 'morning' | 'afternoon' = hours < 12 ? 'morning' : 'afternoon';

  const displayName = row.patientLabel?.trim() || 'Anonymous Patient';
  const swatch = AVATAR_SWATCHES[index % AVATAR_SWATCHES.length]!;
  const effectiveIntakeBadge = activeBrief?.badge ?? row.intakeBadge ?? null;
  const effectiveUrgentCount = Math.max(
    row.urgentFlagCount ?? 0,
    activeBrief?.urgentFlags?.length ?? 0
  );
  const effectiveIntakeState =
    intakeStatus?.state ?? snapshot?.intakeState ?? activeBrief?.state;

  const status = deriveQueuePatientStatus({
    sessionStatus: row.status,
    rxVersion: row.rxVersion,
    intakeBadge: effectiveIntakeBadge,
    hasBrief: Boolean(activeBrief),
    intakeState: effectiveIntakeState,
    existingStatus: existing?.status,
  });

  const summary =
    activeBrief?.briefEn?.trim() ||
    activeBrief?.cleanMr?.trim() ||
    activeBrief?.transcriptMr?.trim() ||
    activeBrief?.chiefComplaint?.trim() ||
    activeBrief?.briefText?.trim() ||
    (effectiveIntakeState === 'awaiting_confirm' || effectiveIntakeState === 'refined'
      ? 'Patient is confirming intake summary…'
      : 'Awaiting patient intake submission');

  const allergies = buildAllergyAlertsFromBrief(activeBrief);

  return {
    id: row.sessionId,
    queueNumber: String(index + 1).padStart(2, '0'),
    name: displayName,
    age: 0,
    gender: 'Other',
    location: snapshot?.lang ? `Lang: ${snapshot.lang}` : 'Anonymous Session',
    contact: row.sessionId,
    appointmentTime,
    appointmentDisplay,
    slotGroup,
    status,
    createdAt: row.createdAt,
    intakeBadge: effectiveIntakeBadge,
    urgentFlagCount: effectiveUrgentCount,
    avatarBg: swatch.bg,
    avatarTone: swatch.tone,
    avatarInitials: computeInitials(displayName),
    allergies,
    chronicConditions: [],
    chiefComplaint: {
      summary,
      patientQuoteDevanagari: activeBrief?.cleanMr || activeBrief?.transcriptMr,
      vitals: { bp: '—', pulse: '—', temp: '—', spo2: '—' },
      onset: activeBrief?.fields?.duration_text || activeBrief?.duration || 'Current session',
    },
    lastVisit: {
      date: appointmentDisplay,
      diagnosis: effectiveIntakeBadge
        ? `Intake (${effectiveIntakeBadge})`
        : row.rxVersion > 0
          ? `Rx v${row.rxVersion}`
          : 'Live Session',
      notes: activeBrief?.briefText || summary,
    },
    previousPrescription: [],
    dictationDemo: {
      transcript: '',
      items: [],
    },
  };
}

export function sortQueuePatients(patients: readonly PatientRecord[]): PatientRecord[] {
  return [...patients].sort((a, b) => {
    if (typeof a.createdAt === 'number' && typeof b.createdAt === 'number') {
      return b.createdAt - a.createdAt;
    }
    return a.appointmentTime.localeCompare(b.appointmentTime);
  });
}
