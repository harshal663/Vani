// purpose: Shared domain entity Zod schemas for sessions, intake, prescriptions, dictionary, templates, and teach-back.
import { z } from 'zod';
import {
  BriefBadgeSchema,
  ConfirmDecisionSchema,
  IntakeChipSchema,
  IntakeFieldsSchema,
  IntakeStateSchema,
  LangCodeSchema,
  RefineSourceSchema,
  TranslateStatusSchema,
  UrgentFlagSchema,
} from './funnel.js';

export const CONTRACT_REV = 1 as const;
export const API_BASE_PATH = '/v1' as const;

export const SlotCodeSchema = z.enum(['M', 'A', 'N']);
export type SlotCode = z.infer<typeof SlotCodeSchema>;

export const FoodRelationSchema = z.enum(['before', 'after', 'with', 'empty']);
export type FoodRelation = z.infer<typeof FoodRelationSchema>;

export const MedFormSchema = z.enum([
  'tablet',
  'capsule',
  'syrup',
  'suspension',
  'drops',
  'inhaler',
  'ointment',
  'cream',
  'gel',
  'injection',
  'sachet',
  'spray',
]);
export type MedForm = z.infer<typeof MedFormSchema>;

export const SessionStatusSchema = z.enum(['open', 'locked', 'closed']);
export type SessionStatus = z.infer<typeof SessionStatusSchema>;

export const ActorRoleSchema = z.enum(['doctor', 'patient', 'system']);
export type ActorRole = z.infer<typeof ActorRoleSchema>;

export const SttPurposeSchema = z.enum(['intake', 'followup', 'teachback']);
export type SttPurpose = z.infer<typeof SttPurposeSchema>;

export const IntakeAnswersSchema = z.object({
  duration: z.string().nullable().default(null),
  fever: z.enum(['yes', 'no', 'unknown']).default('unknown'),
  allergy: z.string().nullable().default(null),
  currentMeds: z.string().nullable().default(null),
});
export type IntakeAnswers = z.infer<typeof IntakeAnswersSchema>;

export const ClinicalBriefSchema = z.object({
  sessionId: z.string(),
  chiefComplaint: z.string(),
  duration: z.string().nullable(),
  fever: z.enum(['yes', 'no', 'unknown']),
  allergy: z.string().nullable(),
  currentMeds: z.string().nullable(),
  transcriptMr: z.string(),
  briefText: z.string(),
  translated: z.boolean(),
  translationLabel: z.string(),
  patientReportedDisclaimer: z.string(),
  createdAt: z.number().int(),
  // v2 intake funnel fields (populated by api-agent / funnel-agent)
  state: IntakeStateSchema.optional(),
  rev: z.number().int().nonnegative().optional(),
  retries: z.number().int().nonnegative().optional(),
  badge: BriefBadgeSchema.nullable().optional(),
  confirmDecision: ConfirmDecisionSchema.nullable().optional(),
  confirmedAt: z.number().int().nullable().optional(),
  langDetected: z.string().nullable().optional(),
  fields: IntakeFieldsSchema.optional(),
  chips: z.array(IntakeChipSchema).optional(),
  cleanMr: z.string().optional(),
  cleanSource: RefineSourceSchema.optional(),
  briefEn: z.string().nullable().optional(),
  translateStatus: TranslateStatusSchema.optional(),
  translateProvider: z.string().nullable().optional(),
  urgentFlags: z.array(UrgentFlagSchema).optional(),
});
export type ClinicalBrief = z.infer<typeof ClinicalBriefSchema>;

export const RxItemSchema = z.object({
  idx: z.number().int().nonnegative(),
  drugId: z.string(),
  drugName: z.string(),
  strength: z.string(),
  form: MedFormSchema,
  dosePerIntake: z.number().positive().default(1),
  slots: z.array(SlotCodeSchema),
  food: FoodRelationSchema,
  days: z.number().int().positive().nullable(),
  prn: z.boolean().default(false),
  note: z.string().nullable().default(null),
});
export type RxItem = z.infer<typeof RxItemSchema>;

export const PrescriptionVersionSchema = z.object({
  sessionId: z.string(),
  version: z.number().int().positive(),
  lockedAt: z.number().int(),
  lockedBy: z.string(),
  dictionaryVersion: z.string(),
  templateVersion: z.string(),
  acknowledgedWarnings: z.array(z.string()).default([]),
  amendmentReason: z.string().nullable().default(null),
  items: z.array(RxItemSchema),
  marathiLines: z.array(
    z.object({
      idx: z.number().int().nonnegative(),
      drugName: z.string(),
      marathiText: z.string(),
    })
  ),
  // v2 deterministic summary & raw dictation traceability
  summary400: z.string().max(400).optional(),
  summarySource: z.literal('deterministic').optional(),
  dictationRaw: z.string().optional(),
});
export type PrescriptionVersion = z.infer<typeof PrescriptionVersionSchema>;

export const TeachbackOutcomeSchema = z.enum(['pass', 'pass_after_replay', 'retry_once', 'needs_human']);
export type TeachbackOutcome = z.infer<typeof TeachbackOutcomeSchema>;

export const TeachbackResultSchema = z.object({
  sessionId: z.string(),
  version: z.number().int().positive(),
  itemIdx: z.number().int().nonnegative(),
  drugName: z.string(),
  attempt: z.number().int().positive(),
  answerSlots: z.array(SlotCodeSchema),
  answerFood: FoodRelationSchema.nullable(),
  pass: z.boolean(),
  wrongFields: z.array(z.enum(['slots', 'food'])),
  confidence: z.number().min(0).max(1),
  outcome: TeachbackOutcomeSchema,
  feedbackMr: z.string(),
  needsHuman: z.boolean(),
  at: z.number().int(),
});
export type TeachbackResult = z.infer<typeof TeachbackResultSchema>;

export const SessionSnapshotSchema = z.object({
  sessionId: z.string(),
  clinicId: z.string(),
  doctorId: z.string(),
  patientLabel: z.string(),
  lang: LangCodeSchema,
  status: SessionStatusSchema,
  consentVersion: z.string().nullable(),
  consentAt: z.number().int().nullable(),
  dictionaryVersion: z.string(),
  templateVersion: z.string(),
  createdAt: z.number().int(),
  expiresAt: z.number().int(),
  brief: ClinicalBriefSchema.nullable(),
  latestRx: PrescriptionVersionSchema.nullable(),
  teachbackResults: z.array(TeachbackResultSchema),
  intakeState: IntakeStateSchema.nullable().optional(),
  intakeRev: z.number().int().nonnegative().optional(),
  sttSecondsUsed: z.number().nonnegative().optional(),
});
export type SessionSnapshot = z.infer<typeof SessionSnapshotSchema>;

export const DrugEntrySchema = z.object({
  drugId: z.string(),
  genericName: z.string(),
  brandAliases: z.array(z.string()),
  devanagariAliases: z.array(z.string()).default([]),
  form: MedFormSchema,
  allowedForms: z.array(MedFormSchema),
  allowedStrengths: z.array(z.string()),
  maxDailyMg: z.number().positive().nullable(),
  maxDailyMgSource: z.string().nullable(),
  marathiHint: z.string(),
  reviewStatus: z.literal('NEEDS_CLINICAL_REVIEW'),
});
export type DrugEntry = z.infer<typeof DrugEntrySchema>;

export const TemplateLibrarySchema = z.object({
  lang: LangCodeSchema,
  version: z.string(),
  reviewStatus: z.literal('NEEDS_NATIVE_REVIEW'),
  consentText: z.string(),
  followupQuestions: z.array(
    z.object({
      id: z.string(),
      marathi: z.string(),
      english: z.string(),
    })
  ),
  slots: z.record(SlotCodeSchema, z.string()),
  food: z.record(FoodRelationSchema, z.string()),
  forms: z.record(MedFormSchema, z.string()),
  ifNeeded: z.string(),
  durationFrame: z.string(),
  sentenceFrame: z.string(),
  teachbackFrame: z.string(),
  affirmations: z.object({
    pass: z.string(),
    retryOnce: z.string(),
    needsHuman: z.string(),
  }),
  presetSymptoms: z.array(z.string()).optional(),
  durationPresets: z.array(z.string()).optional(),
});
export type TemplateLibrary = z.infer<typeof TemplateLibrarySchema>;
