// purpose: HTTP response Zod schemas for all /v1 endpoints.
import { z } from 'zod';
import {
  ClinicalBriefSchema,
  DrugEntrySchema,
  PrescriptionVersionSchema,
  SessionSnapshotSchema,
  SttPurposeSchema,
  TeachbackResultSchema,
  TemplateLibrarySchema,
} from './entities.js';
import {
  IntakeChipSchema,
  IntakeFieldsSchema,
  IntakeStateSchema,
  RefineFidelityCheckSchema,
  RefineSourceSchema,
  SttTurnSchema,
  TranslateStatusSchema,
} from './funnel.js';

export const ClinicLoginResponseSchema = z.object({
  token: z.string(),
  clinicId: z.string(),
  doctorId: z.string(),
  displayName: z.string(),
  expiresAt: z.number().int(),
});
export type ClinicLoginResponse = z.infer<typeof ClinicLoginResponseSchema>;

export const CreateSessionResponseSchema = z.object({
  sessionId: z.string(),
  clinicId: z.string(),
  doctorId: z.string(),
  patientToken: z.string(),
  patientUrl: z.string(),
  qrPayload: z.string(),
  expiresAt: z.number().int(),
  dictionaryVersion: z.string(),
  templateVersion: z.string(),
});
export type CreateSessionResponse = z.infer<typeof CreateSessionResponseSchema>;

export const ConsentResponseSchema = z.object({
  sessionId: z.string(),
  consentVersion: z.string(),
  consentAt: z.number().int(),
});
export type ConsentResponse = z.infer<typeof ConsentResponseSchema>;

export const SttResponseSchema = z.object({
  text: z.string(),
  normalizedText: z.string().optional(),
  detectedLanguage: z.string().nullable().optional(),
  turns: z.array(SttTurnSchema).optional(),
  durationSec: z.number().nonnegative().optional(),
  budgetRemainingSec: z.number().nonnegative().optional(),
  provider: z.string(),
  ms: z.number().int().nonnegative(),
  purpose: SttPurposeSchema,
  qid: z.string().nullable().default(null),
});
export type SttResponse = z.infer<typeof SttResponseSchema>;

export const IntakeResponseSchema = z.object({
  sessionId: z.string(),
  brief: ClinicalBriefSchema,
});
export type IntakeResponse = z.infer<typeof IntakeResponseSchema>;

export const IntakeRefineResponseSchema = z.object({
  sessionId: z.string(),
  state: IntakeStateSchema,
  rev: z.number().int().nonnegative(),
  retries: z.number().int().nonnegative(),
  fields: IntakeFieldsSchema,
  cleanMr: z.string(),
  chips: z.array(IntakeChipSchema),
  urgentFlagCount: z.number().int().nonnegative(),
  source: RefineSourceSchema,
  checks: RefineFidelityCheckSchema,
});
export type IntakeRefineResponse = z.infer<typeof IntakeRefineResponseSchema>;

export const IntakeConfirmResponseSchema = z.object({
  sessionId: z.string(),
  state: IntakeStateSchema,
  rev: z.number().int().nonnegative(),
  retries: z.number().int().nonnegative(),
  cleanMr: z.string(),
  translateStatus: TranslateStatusSchema,
  brief: ClinicalBriefSchema.nullable(),
});
export type IntakeConfirmResponse = z.infer<typeof IntakeConfirmResponseSchema>;

export const GetIntakeResponseSchema = z.object({
  sessionId: z.string(),
  state: IntakeStateSchema,
  rev: z.number().int().nonnegative(),
  retries: z.number().int().nonnegative(),
  chips: z.array(IntakeChipSchema).optional(),
  cleanMr: z.string().nullable().optional(),
  brief: ClinicalBriefSchema.nullable(),
});
export type GetIntakeResponse = z.infer<typeof GetIntakeResponseSchema>;

export const IntakeOriginalResponseSchema = z.object({
  sessionId: z.string(),
  transcriptRaw: z.string(),
  transcriptNorm: z.string(),
  langDetected: z.string().nullable(),
  auditedAt: z.number().int(),
});
export type IntakeOriginalResponse = z.infer<typeof IntakeOriginalResponseSchema>;

export const DictionaryResponseSchema = z.object({
  version: z.string(),
  drugs: z.array(DrugEntrySchema),
});
export type DictionaryResponse = z.infer<typeof DictionaryResponseSchema>;

export const TtsResponseSchema = z.object({
  audioUrl: z.string().nullable(),
  cached: z.boolean(),
  voice: z.string(),
});
export type TtsResponse = z.infer<typeof TtsResponseSchema>;

export const DashboardResponseSchema = z.object({
  clinicId: z.string(),
  visits: z.number().int().nonnegative(),
  lockedPrescriptions: z.number().int().nonnegative(),
  teachback: z.object({
    totalItems: z.number().int().nonnegative(),
    passFirstTry: z.number().int().nonnegative(),
    passAfterReplay: z.number().int().nonnegative(),
    flagged: z.number().int().nonnegative(),
    passRate: z.number().min(0).max(1),
  }),
  sessions: z.array(
    z.object({
      sessionId: z.string(),
      patientLabel: z.string(),
      status: z.string(),
      rxVersion: z.number().int().nonnegative(),
      flaggedCount: z.number().int().nonnegative(),
      createdAt: z.number().int(),
      intakeBadge: z.string().nullable().optional(),
      urgentFlagCount: z.number().int().nonnegative().optional(),
    })
  ),
});
export type DashboardResponse = z.infer<typeof DashboardResponseSchema>;

export const DeleteSessionResponseSchema = z.object({
  sessionId: z.string(),
  deleted: z.literal(true),
});
export type DeleteSessionResponse = z.infer<typeof DeleteSessionResponseSchema>;

export const HealthResponseSchema = z.object({
  ok: z.literal(true),
  sttProvider: z.string(),
  refineProvider: z.string().optional(),
  ttsEnabled: z.boolean(),
  translateProvider: z.string(),
  sttLanguages: z.array(z.string()).optional(),
  ts: z.number().int(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export {
  ClinicalBriefSchema,
  PrescriptionVersionSchema,
  SessionSnapshotSchema,
  TeachbackResultSchema,
  TemplateLibrarySchema,
};
