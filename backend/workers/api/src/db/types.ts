// purpose: Domain and D1 structural types for the Vani database repository without ORM dependencies.

import type {
  ActorRole,
  BriefBadge,
  ConfirmDecision,
  FoodRelation,
  IntakeChip,
  IntakeEditAction,
  IntakeFields,
  IntakeState,
  LangCode,
  MedForm,
  RefineFidelityCheck,
  RefineSource,
  SessionStatus,
  SlotCode,
  TeachbackOutcome,
  TranslateStatus,
  UrgentFlag,
} from '@vani/schema';

export type {
  ActorRole,
  BriefBadge,
  ConfirmDecision,
  FoodRelation,
  IntakeChip,
  IntakeEditAction,
  IntakeFields,
  IntakeState,
  LangCode,
  MedForm,
  RefineFidelityCheck,
  RefineSource,
  SessionStatus,
  SlotCode,
  TeachbackOutcome,
  TranslateStatus,
  UrgentFlag,
};

export type WrongField = 'slots' | 'food';

export type AuditEvent =
  | 'session.created'
  | 'session.deleted'
  | 'session.purged'
  | 'consent.accepted'
  | 'consent.declined'
  | 'intake.submitted'
  | 'intake.refine'
  | 'intake.fallback'
  | 'intake.confirm'
  | 'intake.timeout'
  | 'intake.original_access'
  | 'rx.locked'
  | 'rx.lock_rejected'
  | 'teachback.recorded'
  | (string & {});

export class IntakeStaleError extends Error {
  readonly code = 'INTAKE_STALE' as const;
  readonly sessionId: string;
  readonly expectedRev: number;
  readonly currentRev: number;

  constructor(sessionId: string, expectedRev: number, currentRev: number) {
    super(
      `Stale intake revision for session "${sessionId}": expected rev ${expectedRev}, current rev ${currentRev}.`
    );
    this.name = 'IntakeStaleError';
    this.sessionId = sessionId;
    this.expectedRev = expectedRev;
    this.currentRev = currentRev;
  }
}

/** Structural D1 interfaces compatible with @cloudflare/workers-types D1Database and test shims. */
export interface D1MetaLike {
  changes?: number;
  last_row_id?: number;
  duration?: number;
}

export interface D1ResultLike<T = unknown> {
  results: T[];
  success: boolean;
  meta: D1MetaLike;
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>>;
  run<T = Record<string, unknown>>(): Promise<D1ResultLike<T>>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch<T = unknown>(statements: D1PreparedStatementLike[]): Promise<D1ResultLike<T>[]>;
  exec(query: string): Promise<{ count: number; duration: number }>;
}

export interface ClinicRecord {
  id: string;
  name: string;
  passcodeHash: string;
  retentionDays: number;
  createdAt: number;
}

export interface DoctorRecord {
  id: string;
  clinicId: string;
  displayName: string;
  createdAt: number;
}

export interface SessionRecord {
  sessionId: string;
  clinicId: string;
  doctorId: string;
  patientLabel: string;
  tokenHash: string;
  lang: LangCode;
  status: SessionStatus;
  consentVersion: string | null;
  consentAt: number | null;
  dictionaryVersion: string;
  templateVersion: string;
  sttSecondsUsed?: number;
  createdAt: number;
  expiresAt: number;
}

export interface IntakeAnswersRecord {
  duration: string | null;
  fever: 'yes' | 'no' | 'unknown';
  allergy: string | null;
  currentMeds: string | null;
}

export interface ClinicalBriefRecord {
  sessionId: string;
  chiefComplaint: string;
  duration: string | null;
  fever: 'yes' | 'no' | 'unknown';
  allergy: string | null;
  currentMeds: string | null;
  transcriptMr: string;
  briefText: string;
  translated: boolean;
  translationLabel: string;
  patientReportedDisclaimer: string;
  createdAt: number;
  state?: IntakeState;
  rev?: number;
  retries?: number;
  badge?: BriefBadge | null;
  confirmDecision?: ConfirmDecision | null;
  confirmedAt?: number | null;
  langDetected?: string | null;
  fields?: IntakeFields;
  chips?: IntakeChip[];
  cleanMr?: string;
  cleanSource?: RefineSource;
  briefEn?: string | null;
  translateStatus?: TranslateStatus;
  translateProvider?: string | null;
  urgentFlags?: UrgentFlag[];
}

export interface IntakeFunnelRecord {
  sessionId: string;
  state: IntakeState;
  rev: number;
  retries: number;
  badge: BriefBadge | null;
  confirmDecision: ConfirmDecision | null;
  confirmedAt: number | null;
  transcriptRaw: string;
  transcriptNorm: string;
  langDetected: string | null;
  fields: IntakeFields;
  chips: IntakeChip[];
  cleanMr: string;
  cleanSource: RefineSource | null;
  checks: RefineFidelityCheck;
  refineModel: string | null;
  refinePromptV: string | null;
  tokensIn: number;
  tokensOut: number;
  edits: IntakeEditAction[];
  briefEn: string | null;
  translateStatus: TranslateStatus;
  translateProvider: string | null;
  urgentFlags: UrgentFlag[];
  usedTapFallback: boolean;
  createdAt: number;
  updatedAt: number;
  brief: ClinicalBriefRecord;
}

export interface RawIntakeTranscriptRecord {
  sessionId: string;
  transcriptRaw: string;
  transcriptNorm: string;
  langDetected: string | null;
  auditedAt: number;
}

export interface RxItemRecord {
  idx: number;
  drugId: string;
  drugName: string;
  strength: string;
  form: MedForm;
  dosePerIntake: number;
  slots: SlotCode[];
  food: FoodRelation;
  days: number | null;
  prn: boolean;
  note: string | null;
}

export interface MarathiLineRecord {
  idx: number;
  drugName: string;
  marathiText: string;
}

export interface PrescriptionVersionRecord {
  sessionId: string;
  version: number;
  lockedAt: number;
  lockedBy: string;
  dictionaryVersion: string;
  templateVersion: string;
  acknowledgedWarnings: string[];
  amendmentReason: string | null;
  items: RxItemRecord[];
  marathiLines: MarathiLineRecord[];
  summary400?: string;
  summarySource?: 'deterministic';
  dictationRaw?: string;
}

export interface TeachbackResultRecord {
  sessionId: string;
  version: number;
  itemIdx: number;
  drugName: string;
  attempt: number;
  answerSlots: SlotCode[];
  answerFood: FoodRelation | null;
  pass: boolean;
  wrongFields: WrongField[];
  confidence: number;
  outcome: TeachbackOutcome;
  feedbackMr: string;
  needsHuman: boolean;
  at: number;
}

export interface SessionSnapshotRecord {
  sessionId: string;
  clinicId: string;
  doctorId: string;
  patientLabel: string;
  lang: LangCode;
  status: SessionStatus;
  consentVersion: string | null;
  consentAt: number | null;
  dictionaryVersion: string;
  templateVersion: string;
  createdAt: number;
  expiresAt: number;
  brief: ClinicalBriefRecord | null;
  latestRx: PrescriptionVersionRecord | null;
  teachbackResults: TeachbackResultRecord[];
  intakeState?: IntakeState | null;
  intakeRev?: number;
  sttSecondsUsed?: number;
}

export interface DashboardStatsRecord {
  clinicId: string;
  visits: number;
  lockedPrescriptions: number;
  teachback: {
    totalItems: number;
    passFirstTry: number;
    passAfterReplay: number;
    flagged: number;
    passRate: number;
  };
  sessions: Array<{
    sessionId: string;
    patientLabel: string;
    status: string;
    rxVersion: number;
    flaggedCount: number;
    createdAt: number;
    intakeBadge?: string | null;
    urgentFlagCount?: number;
  }>;
}

export interface CreateSessionInput {
  sessionId: string;
  clinicId: string;
  doctorId: string;
  patientLabel: string;
  tokenHash: string;
  lang?: LangCode;
  dictionaryVersion: string;
  templateVersion: string;
  createdAt: number;
  expiresAt: number;
}

export interface RecordConsentInput {
  sessionId: string;
  consentVersion: string;
  consentAt: number;
}

export interface UpsertIntakeInput {
  sessionId: string;
  transcriptMr: string;
  chiefComplaint: string;
  answers: IntakeAnswersRecord;
  briefText: string;
  translated: boolean;
  translationLabel: string;
  patientReportedDisclaimer: string;
  usedTapFallback?: boolean;
  at: number;
}

export interface SaveRefinedIntakeInput {
  sessionId: string;
  transcriptRaw: string;
  transcriptNorm: string;
  langDetected?: string | null;
  fields: IntakeFields;
  chips: IntakeChip[];
  cleanMr: string;
  cleanSource: RefineSource;
  checks: RefineFidelityCheck;
  refineModel?: string | null;
  refinePromptV?: string | null;
  tokensIn?: number;
  tokensOut?: number;
  state?: IntakeState;
  rev?: number;
  retries?: number;
  urgentFlags?: UrgentFlag[];
  chiefComplaint?: string;
  answers?: IntakeAnswersRecord;
  briefText?: string;
  translationLabel?: string;
  patientReportedDisclaimer?: string;
  usedTapFallback?: boolean;
  translateStatus?: TranslateStatus;
  translateProvider?: string | null;
  at: number;
}

export interface UpdateIntakeStateInput {
  sessionId: string;
  expectedRev: number;
  state: IntakeState;
  retries?: number;
  badge?: BriefBadge | null;
  confirmDecision?: ConfirmDecision | null;
  confirmedAt?: number | null;
  edits?: IntakeEditAction[];
  fields?: IntakeFields;
  chips?: IntakeChip[];
  cleanMr?: string;
  chiefComplaint?: string;
  answers?: IntakeAnswersRecord;
  briefText?: string;
  briefEn?: string | null;
  translateStatus?: TranslateStatus;
  translateProvider?: string | null;
  urgentFlags?: UrgentFlag[];
  at: number;
}

export type UpdateIntakeStateOutcome =
  | { outcome: 'updated'; intake: IntakeFunnelRecord }
  | { outcome: 'replayed'; intake: IntakeFunnelRecord }
  | { outcome: 'stale'; code: 'INTAKE_STALE'; expectedRev: number; currentRev: number; detail: string }
  | { outcome: 'not_found'; detail: string };

export interface UpdateIntakeTranslationInput {
  sessionId: string;
  briefEn: string | null;
  translateStatus: TranslateStatus;
  translateProvider: string | null;
  translationLabel?: string;
  briefText?: string;
  at: number;
}

export interface LockPrescriptionInput {
  sessionId: string;
  idempotencyKey: string;
  lockedAt: number;
  lockedBy: string;
  dictionaryVersion: string;
  templateVersion: string;
  acknowledgedWarnings: string[];
  amendmentReason: string | null;
  triggerSource: 'tap' | 'ctrl_enter';
  items: RxItemRecord[];
  marathiLines: MarathiLineRecord[];
  dictationRaw?: string | null;
  summary400?: string | null;
  summarySource?: 'deterministic' | null;
}

export type LockPrescriptionOutcome =
  | { outcome: 'locked'; rx: PrescriptionVersionRecord }
  | { outcome: 'replayed'; rx: PrescriptionVersionRecord }
  | { outcome: 'idempotency_conflict'; detail: string }
  | { outcome: 'not_found'; detail: string }
  | { outcome: 'invalid_state'; detail: string };

export interface RecordTeachbackInput {
  sessionId: string;
  version: number;
  itemIdx: number;
  drugName: string;
  attempt?: number;
  answerSlots: SlotCode[];
  answerFood: FoodRelation | null;
  pass: boolean;
  wrongFields: WrongField[];
  confidence: number;
  outcome: TeachbackOutcome;
  feedbackMr: string;
  needsHuman: boolean;
  at: number;
}

export interface WriteAuditInput {
  clinicId?: string | null;
  sessionId?: string | null;
  actorRole?: ActorRole | null;
  actorId?: string | null;
  event: AuditEvent;
  reasonCode?: string | null;
  at: number;
  meta?: Record<string, unknown> | null;
}

export interface PurgeResult {
  purgedSessions: number;
  deletedSessionIds: string[];
}
