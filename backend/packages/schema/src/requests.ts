// purpose: HTTP request Zod schemas for all /v1 endpoints.
import { z } from 'zod';
import { FoodRelationSchema, IntakeAnswersSchema, RxItemSchema, SlotCodeSchema } from './entities.js';
import { ConfirmDecisionSchema, IntakeEditActionSchema, LangCodeSchema, ShortLangCodeSchema } from './funnel.js';

export const ClinicLoginRequestSchema = z.object({
  clinicId: z.string().min(1).default('clinic_demo_pune'),
  passcode: z.string().min(4).max(128),
  doctorId: z.string().optional(),
});
export type ClinicLoginRequest = z.infer<typeof ClinicLoginRequestSchema>;

export const CreateSessionRequestSchema = z.object({
  patientLabel: z.string().min(1).max(100).default('OPD Patient'),
  lang: LangCodeSchema.default('mr-IN'),
});
export type CreateSessionRequest = z.infer<typeof CreateSessionRequestSchema>;

export const ConsentRequestSchema = z.object({
  accepted: z.boolean(),
  consentVersion: z.string().min(1).default('v2.0-mr'),
  disclosedProviders: z.array(z.string()).default(['Meta Muse STT', 'Google Cloud Translation']),
});
export type ConsentRequest = z.infer<typeof ConsentRequestSchema>;

export const IntakeRequestSchema = z.object({
  transcript: z.string().min(1).max(4000),
  answers: IntakeAnswersSchema.default({}),
  usedTapFallback: z.boolean().default(false),
});
export type IntakeRequest = z.infer<typeof IntakeRequestSchema>;

export const IntakeRefineRequestSchema = z.object({
  transcript: z.string().min(1).max(4000),
  followupAnswers: z.record(z.string(), z.string()).default({}),
  languageHint: ShortLangCodeSchema.optional(),
  usedTapFallback: z.boolean().default(false),
  fixtureId: z.string().optional(),
});
export type IntakeRefineRequest = z.infer<typeof IntakeRefineRequestSchema>;

export const IntakeConfirmRequestSchema = z.object({
  rev: z.number().int().nonnegative(),
  decision: ConfirmDecisionSchema,
  edits: z.array(IntakeEditActionSchema).default([]),
});
export type IntakeConfirmRequest = z.infer<typeof IntakeConfirmRequestSchema>;

export const RxLockRequestSchema = z.object({
  items: z.array(RxItemSchema).min(1),
  acknowledgedWarnings: z.array(z.string()).default([]),
  triggerSource: z.enum(['tap', 'ctrl_enter', 'voice']).default('tap'),
  amendmentReason: z.string().max(300).optional(),
  dictationRaw: z.string().max(4000).optional(),
});
export type RxLockRequest = z.infer<typeof RxLockRequestSchema>;

export const TeachbackRequestSchema = z.object({
  version: z.number().int().positive(),
  itemIdx: z.number().int().nonnegative(),
  answerSlots: z.array(SlotCodeSchema).optional(),
  answerFood: FoodRelationSchema.nullable().optional(),
  transcript: z.string().max(1000).optional(),
  lang: LangCodeSchema.optional(),
});
export type TeachbackRequest = z.infer<typeof TeachbackRequestSchema>;

export const TtsPromptIdSchema = z.enum([
  'consent',
  'q_duration',
  'q_fever',
  'q_allergy',
  'q_meds',
  'affirmation_pass',
  'affirmation_retry',
  'affirmation_retry_once',
  'affirmation_needs_human',
  'teachback_pass',
  'teachback_retry',
  'teachback_needs_human',
]);
export type TtsPromptId = z.infer<typeof TtsPromptIdSchema>;

export const TtsRxItemRequestSchema = z
  .object({
    kind: z.literal('rx_item'),
    sessionId: z.string().min(1).max(128),
    itemIndex: z.number().int().nonnegative(),
    lang: z.union([LangCodeSchema, ShortLangCodeSchema]).optional(),
    purpose: z.enum(['instruction', 'teachback']).default('instruction'),
    voice: z.string().min(1).max(100).optional(),
  })
  .strict();

export const TtsPromptRequestSchema = z
  .object({
    kind: z.literal('prompt'),
    promptId: TtsPromptIdSchema,
    lang: z.union([LangCodeSchema, ShortLangCodeSchema]).optional(),
    voice: z.string().min(1).max(100).optional(),
  })
  .strict();

export const TtsRequestSchema = z.discriminatedUnion('kind', [
  TtsRxItemRequestSchema,
  TtsPromptRequestSchema,
]);
export type TtsRequest = z.infer<typeof TtsRequestSchema>;
