import { z } from 'zod';
import { DraftStatusEnum, PatientStateEnum, ProviderModeEnum } from './enums.js';

export const AudioEncodingEnum = z.enum([
  'WAV',
  'WEBM_OPUS',
  'LINEAR16',
  'OGG_OPUS',
  'FLAC',
  'MP3',
]);
export type AudioEncoding = z.infer<typeof AudioEncodingEnum>;

export const PatientAllowedActionsSchema = z.object({
  approve: z.boolean(),
  listen: z.boolean(),
  improve: z.boolean(),
});
export type PatientAllowedActions = z.infer<typeof PatientAllowedActionsSchema>;

export const PatientSymptomSchema = z.object({
  text: z.string(),
  normalizedKey: z.string().nullable(),
  negated: z.boolean().default(false),
  uncertain: z.boolean().default(false),
});
export type PatientSymptom = z.infer<typeof PatientSymptomSchema>;

export const PatientDraftSchema = z.object({
  sessionId: z.string(),
  draftId: z.string(),
  draftRevision: z.number().int().positive(),
  status: PatientStateEnum,
  draftStatus: DraftStatusEnum,
  originalMarathiTranscript: z.string(),
  interpretedMarathiNote: z.string(),
  chiefComplaint: z.string().nullable(),
  explicitlyReportedSymptoms: z.array(PatientSymptomSchema),
  explicitlyReportedDuration: z.string().nullable(),
  patientReportedAllergies: z.array(z.string()),
  patientReportedCurrentMedicines: z.array(z.string()),
  unknownFields: z.array(z.string()),
  interpretationWarnings: z.array(z.string()),
  allowedActions: PatientAllowedActionsSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PatientDraft = z.infer<typeof PatientDraftSchema>;

export const PatientTranscribeRequestSchema = z.object({
  audioBase64: z.string().min(1).max(6_000_000).optional(),
  encoding: AudioEncodingEnum.default('WAV'),
  sampleRateHertz: z.number().int().min(8000).max(48000).default(24000),
  durationSeconds: z.number().positive().max(55),
  languageCode: z.literal('mr-IN').default('mr-IN'),
  mockTranscript: z.string().max(2000).optional(),
  browserFallbackTranscript: z.string().max(2000).optional(),
  simulateProviderFailure: z.boolean().optional(),
});
export type PatientTranscribeRequest = z.infer<typeof PatientTranscribeRequestSchema>;

export const PatientTranscribeResponseSchema = z.object({
  sessionId: z.string(),
  status: PatientStateEnum,
  transcript: z.string(),
  languageCode: z.literal('mr-IN'),
  provider: z.string(),
  model: z.string(),
  confidence: z.number().min(0).max(1).nullable(),
  confidenceAvailable: z.boolean(),
  audioDurationSeconds: z.number().nonnegative().nullable(),
  latencyMs: z.number().nonnegative(),
  providerMode: ProviderModeEnum,
  fallbackUsed: z.boolean(),
  billableSeconds: z.number().int().nonnegative(),
  warnings: z.array(z.string()),
});
export type PatientTranscribeResponse = z.infer<typeof PatientTranscribeResponseSchema>;

export const PatientInterpretRequestSchema = z.object({
  transcript: z.string().min(1).max(3000),
});
export type PatientInterpretRequest = z.infer<typeof PatientInterpretRequestSchema>;

export const PatientListenResponseSchema = z.object({
  sessionId: z.string(),
  draftId: z.string(),
  draftRevision: z.number().int().positive(),
  status: PatientStateEnum,
  interpretedMarathiNote: z.string(),
  confirmationPromptMarathi: z.string(),
  audioAvailable: z.boolean(),
  providerMode: ProviderModeEnum,
  voiceName: z.string(),
  mimeType: z.literal('audio/mpeg'),
  contentHash: z.string(),
  cacheHit: z.boolean(),
  authorizedAudioUrl: z.string().nullable(),
  audioDataUrl: z.string().nullable(),
  fallbackTextOnly: z.boolean(),
  mutatedDraft: z.literal(false),
});
export type PatientListenResponse = z.infer<typeof PatientListenResponseSchema>;

export const PatientImproveOperationEnum = z.enum([
  'APPEND',
  'REPLACE_ALL',
  'CORRECT_DURATION',
  'ADD_ALLERGY',
  'ADD_MEDICINE',
  'REMOVE_SYMPTOM',
  'CLARIFY',
]);
export type PatientImproveOperation = z.infer<typeof PatientImproveOperationEnum>;

export const PatientImproveRequestSchema = z.object({
  expectedDraftRevision: z.number().int().positive(),
  operation: PatientImproveOperationEnum.optional(),
  correctionText: z.string().min(1).max(3000).optional(),
  audioBase64: z.string().min(1).max(6_000_000).optional(),
  encoding: AudioEncodingEnum.optional(),
  sampleRateHertz: z.number().int().min(8000).max(48000).optional(),
  durationSeconds: z.number().positive().max(55).optional(),
  mockTranscript: z.string().max(2000).optional(),
});
export type PatientImproveRequest = z.infer<typeof PatientImproveRequestSchema>;

export const PatientImproveResponseSchema = z.object({
  draft: PatientDraftSchema,
  needsClarification: z.boolean(),
  clarificationPromptMarathi: z.string().nullable(),
  invalidatedAudioCacheCount: z.number().int().nonnegative(),
  changedFields: z.array(z.string()),
});
export type PatientImproveResponse = z.infer<typeof PatientImproveResponseSchema>;

export const PatientApproveRequestSchema = z.object({
  expectedDraftRevision: z.number().int().positive(),
  idempotencyKey: z.string().min(4).max(128).optional(),
});
export type PatientApproveRequest = z.infer<typeof PatientApproveRequestSchema>;

export const PatientClinicalBriefSchema = z.object({
  intakeId: z.string(),
  sessionId: z.string(),
  approvedDraftRevision: z.number().int().positive(),
  approvedMarathiNote: z.string(),
  originalMarathiTranscript: z.string(),
  englishClinicalBrief: z.string().nullable(),
  translationStatus: z.enum(['TRANSLATED', 'MOCK_TRANSLATED', 'UNAVAILABLE']),
  translationProviderMode: ProviderModeEnum,
  labels: z.object({
    machineTranslated: z.boolean(),
    patientReported: z.literal(true),
    disclaimer: z.string(),
  }),
  structuredSummary: z.object({
    chiefComplaint: z.string().nullable(),
    explicitlyReportedSymptoms: z.array(PatientSymptomSchema),
    explicitlyReportedDuration: z.string().nullable(),
    patientReportedAllergies: z.array(z.string()),
    patientReportedCurrentMedicines: z.array(z.string()),
    unknownFields: z.array(z.string()),
  }),
  approvedAt: z.string(),
});
export type PatientClinicalBrief = z.infer<typeof PatientClinicalBriefSchema>;

export const PatientApproveResponseSchema = z.object({
  sessionId: z.string(),
  status: PatientStateEnum,
  intake: PatientClinicalBriefSchema,
});
export type PatientApproveResponse = z.infer<typeof PatientApproveResponseSchema>;
