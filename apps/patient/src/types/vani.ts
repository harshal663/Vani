// purpose: Patient PWA domain types for consultation flow, intake funnel chips, Rx, and teach-back.
import type {
  BriefBadge,
  ClinicalBrief,
  ConfirmDecision,
  IntakeChip,
  IntakeChipKind,
  IntakeEditAction,
  IntakeFields,
  IntakeState,
  LangCode,
  RefineFidelityCheck,
  RefineSource,
  ShortLangCode,
  TemplateLibrary,
  TranslateStatus,
} from "@vani/schema";

export type {
  BriefBadge,
  ClinicalBrief,
  ConfirmDecision,
  IntakeChip,
  IntakeChipKind,
  IntakeEditAction,
  IntakeFields,
  IntakeState,
  LangCode,
  RefineFidelityCheck,
  RefineSource,
  ShortLangCode,
  TemplateLibrary,
  TranslateStatus,
};

export type SessionState =
  | "consent"
  | "intake_chief"
  | "intake_q1"
  | "intake_q2"
  | "intake_confirm"
  | "waiting"
  | "care_plan"
  | "teachback"
  | "summary";

export type VoiceState =
  | "vani_speaking"
  | "ready"
  | "listening"
  | "processing";

export type SpeechEngineMode = "browser" | "worker" | "mock";

export type DoseSlot = "M" | "A" | "N";

export type FoodRelation = "after" | "before" | "empty" | "with";

export type MedForm = "tablet" | "capsule" | "syrup";

export type SchemaMedForm =
  | "tablet"
  | "capsule"
  | "syrup"
  | "suspension"
  | "drops"
  | "inhaler"
  | "ointment"
  | "cream"
  | "gel"
  | "injection"
  | "sachet"
  | "spray";

export interface RxItem {
  id: string;
  idx?: number;
  drug: string;
  strength: string;
  form: MedForm;
  rawForm?: SchemaMedForm;
  slots: DoseSlot[];
  food: FoodRelation;
  days: number;
  daysNullable?: number | null;
  prn?: boolean;
  marathiText?: string;
}

export interface RxVersion {
  version: number;
  lockedAt: string;
  amended?: boolean;
  items: RxItem[];
}

export type TeachbackOutcome =
  | "pending"
  | "pass"
  | "pass_after_replay"
  | "retry_once"
  | "flagged";

export interface TeachbackAnswer {
  slots: DoseSlot[];
  food: FoodRelation | null;
}

export interface TeachbackResult {
  rxId: string;
  drug: string;
  attempts: number;
  outcome: TeachbackOutcome;
  lastTranscript?: string;
  lastAnswer?: TeachbackAnswer;
}

export interface IntakeFunnelDraft {
  state: IntakeState;
  rev: number;
  retries: number;
  fields: IntakeFields;
  cleanMr: string;
  chips: IntakeChip[];
  urgentFlagCount: number;
  source: RefineSource;
  checks: RefineFidelityCheck;
  translateStatus?: TranslateStatus;
  badge?: BriefBadge | null;
  familyAssist: boolean;
  timedOutFallback?: boolean;
}

export interface IntakeData {
  chiefTranscript: string;
  chiefSymptoms: string[];
  q1Transcript: string;
  durationLabel: string | null;
  fever: "yes" | "no" | "unknown";
  q2Transcript: string;
  allergy: string | null;
  currentMeds: string | null;
  usedTapFallback: boolean;
  cleanMr?: string;
  chips?: IntakeChip[];
  badge?: BriefBadge | null;
  familyAssist?: boolean;
  translateStatus?: TranslateStatus;
  briefEn?: string | null;
}
