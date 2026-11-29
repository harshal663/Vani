// purpose: Shared Zod schemas for the v2 patient intake funnel, Gemini/Rules refine contract, chips, urgent flags, and Muse turn metadata.
import { z } from 'zod';

export const LangCodeSchema = z.enum(['mr-IN', 'hi-IN', 'en-IN']);
export type LangCode = z.infer<typeof LangCodeSchema>;

export const ShortLangCodeSchema = z.enum(['mr', 'hi', 'en']);
export type ShortLangCode = z.infer<typeof ShortLangCodeSchema>;

export const IntakeStateSchema = z.enum([
  'recorded',
  'transcribed',
  'refined',
  'awaiting_confirm',
  'confirmed',
  'edited',
  'rejected',
  'timed_out',
  'delivered',
]);
export type IntakeState = z.infer<typeof IntakeStateSchema>;

export const ConfirmDecisionSchema = z.enum(['approve', 'edit', 'reject']);
export type ConfirmDecision = z.infer<typeof ConfirmDecisionSchema>;

export const BriefBadgeSchema = z.enum(['confirmed', 'edited', 'unconfirmed']);
export type BriefBadge = z.infer<typeof BriefBadgeSchema>;

export const TranslateStatusSchema = z.enum([
  'ready',
  'pending',
  'unavailable',
  'unavailable_mismatch',
]);
export type TranslateStatus = z.infer<typeof TranslateStatusSchema>;

export const RefineSourceSchema = z.enum(['llm', 'rules', 'rules-short']);
export type RefineSource = z.infer<typeof RefineSourceSchema>;

export const FidelityFailureCodeSchema = z.enum([
  'NUM_LOST',
  'NUM_INVENTED',
  'DRUG_LOST',
  'DRUG_INVENTED',
  'NEG_LOST',
  'TOO_LONG',
  'SCRIPT_MISMATCH',
  'EMPTY',
]);
export type FidelityFailureCode = z.infer<typeof FidelityFailureCodeSchema>;

export const UrgentFlagCategorySchema = z.enum([
  'chest_pain',
  'breathlessness',
  'bleeding',
  'loss_of_consciousness',
  'severe_pain',
  'self_harm_mention',
]);
export type UrgentFlagCategory = z.infer<typeof UrgentFlagCategorySchema>;

export const UrgentFlagSchema = z.object({
  category: UrgentFlagCategorySchema,
  matchedTerm: z.string(),
  sourceLang: ShortLangCodeSchema,
  reviewStatus: z.literal('NEEDS_CLINICAL_REVIEW'),
});
export type UrgentFlag = z.infer<typeof UrgentFlagSchema>;

export const IntakeFieldsSchema = z.object({
  complaint: z.string().nullable().default(null),
  duration_text: z.string().nullable().default(null),
  duration_days: z.number().int().nonnegative().nullable().default(null),
  severity: z.string().nullable().default(null),
  associated: z.array(z.string()).default([]),
  negatives: z.array(z.string()).default([]),
  allergies: z.array(z.string()).default([]),
  current_meds: z.array(z.string()).default([]),
  other: z.string().nullable().default(null),
});
export type IntakeFields = z.infer<typeof IntakeFieldsSchema>;

export const IntakeChipKindSchema = z.enum([
  'complaint',
  'duration',
  'severity',
  'associated',
  'negative',
  'allergy',
  'medicine',
  'other',
]);
export type IntakeChipKind = z.infer<typeof IntakeChipKindSchema>;

export const IntakeChipSchema = z.object({
  id: z.string(),
  kind: IntakeChipKindSchema,
  label_mr: z.string(),
  label_hi: z.string().optional(),
  label_en: z.string().optional(),
  icon: z.string(),
  value: z.string(),
  editable: z.boolean(),
});
export type IntakeChip = z.infer<typeof IntakeChipSchema>;

export const IntakeEditActionSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('remove_chip'), chipId: z.string() }),
  z.object({ op: z.literal('set_duration'), durationText: z.string(), durationDays: z.number().int().nonnegative().nullable().optional() }),
  z.object({ op: z.literal('add_symptom'), value: z.string(), kind: z.enum(['complaint', 'associated']).default('associated') }),
]);
export type IntakeEditAction = z.infer<typeof IntakeEditActionSchema>;

export const RefineFidelityCheckSchema = z.object({
  pass: z.boolean(),
  failures: z.array(FidelityFailureCodeSchema),
});
export type RefineFidelityCheck = z.infer<typeof RefineFidelityCheckSchema>;

export const RefineResultSchema = z.object({
  fields: IntakeFieldsSchema,
  clean_mr: z.string(),
  source: RefineSourceSchema,
  checks: RefineFidelityCheckSchema,
  usage: z.object({
    tokens_in: z.number().int().nonnegative(),
    tokens_out: z.number().int().nonnegative(),
  }),
  model: z.string().nullable(),
  prompt_version: z.string(),
});
export type RefineResult = z.infer<typeof RefineResultSchema>;

export const SttTurnSchema = z.object({
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative(),
  text: z.string(),
  speaker: z.string().nullable().optional(),
});
export type SttTurn = z.infer<typeof SttTurnSchema>;
