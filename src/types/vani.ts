export type SessionState =
  | "consent"
  | "intake_chief"
  | "intake_q1"
  | "intake_q2"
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

export interface RxItem {
  id: string;
  drug: string;
  strength: string;
  form: MedForm;
  slots: DoseSlot[];
  food: FoodRelation;
  days: number;
  prn?: boolean;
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
}
