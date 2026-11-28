import { z } from 'zod';
import {
  DoctorStateEnum,
  DraftStatusEnum,
  ValidationIssueSeverityEnum,
  ValidationLevelEnum,
} from './enums.js';

export const MedicineFormEnum = z.enum([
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
export type MedicineForm = z.infer<typeof MedicineFormEnum>;

export const QuantityUnitEnum = z.enum([
  'tablet',
  'capsule',
  'ml',
  'drop',
  'puff',
  'sachet',
  'application',
  'unit',
]);
export type QuantityUnit = z.infer<typeof QuantityUnitEnum>;

export const FrequencyCodeEnum = z.enum([
  'OD',
  'BD',
  'TDS',
  'QID',
  'HS',
  'STAT',
  'SOS',
  'WEEKLY',
]);
export type FrequencyCode = z.infer<typeof FrequencyCodeEnum>;

export const TimingSlotEnum = z.enum(['morning', 'afternoon', 'evening', 'night']);
export type TimingSlot = z.infer<typeof TimingSlotEnum>;

export const FoodRelationEnum = z.enum([
  'before_food',
  'after_food',
  'with_food',
  'empty_stomach',
  'anytime',
]);
export type FoodRelation = z.infer<typeof FoodRelationEnum>;

export const DurationUnitEnum = z.enum(['days', 'weeks', 'months']);
export type DurationUnit = z.infer<typeof DurationUnitEnum>;

export const DictionarySuggestionSchema = z.object({
  medicineId: z.string(),
  displayName: z.string(),
  genericName: z.string(),
  availableStrengths: z.array(z.string()),
  form: MedicineFormEnum,
  score: z.number().min(0).max(1),
  reason: z.string(),
});
export type DictionarySuggestion = z.infer<typeof DictionarySuggestionSchema>;

export const PrescriptionDurationSchema = z.object({
  value: z.number().positive(),
  unit: DurationUnitEnum,
});
export type PrescriptionDuration = z.infer<typeof PrescriptionDurationSchema>;

export const PrescriptionItemSchema = z.object({
  itemId: z.string(),
  medicineId: z.string().nullable(),
  displayName: z.string().nullable(),
  strength: z.string().nullable(),
  medicineForm: MedicineFormEnum.nullable(),
  prescribedQuantity: z.number().positive().nullable(),
  quantityUnit: QuantityUnitEnum.nullable(),
  frequency: FrequencyCodeEnum.nullable(),
  timing: z.array(TimingSlotEnum),
  foodRelation: FoodRelationEnum.nullable(),
  duration: PrescriptionDurationSchema.nullable(),
  specialInstructions: z.string().nullable(),
  dictionaryVersion: z.string(),
  parserVersion: z.string(),
  rawSegment: z.string(),
  dictionarySuggestions: z.array(DictionarySuggestionSchema).default([]),
  ambiguities: z.array(z.string()).default([]),
  unsupportedInstructions: z.array(z.string()).default([]),
  unknownFields: z.array(z.string()).default([]),
});
export type PrescriptionItem = z.infer<typeof PrescriptionItemSchema>;

export const ValidationIssueSchema = z.object({
  id: z.string(),
  code: z.string(),
  severity: ValidationIssueSeverityEnum,
  field: z.string().nullable(),
  itemIndex: z.number().int().nonnegative().nullable(),
  message: z.string(),
  ruleVersion: z.string(),
  requiresAcknowledgment: z.boolean().default(false),
});
export type ValidationIssue = z.infer<typeof ValidationIssueSchema>;

export const PrescriptionParseResultSchema = z.object({
  rawText: z.string(),
  normalizedText: z.string(),
  items: z.array(PrescriptionItemSchema),
  validationLevel: ValidationLevelEnum,
  validationIssues: z.array(ValidationIssueSchema),
  structuralSafetyDisclaimer: z.string(),
  dictionaryVersion: z.string(),
  parserVersion: z.string(),
  safetyRulesVersion: z.string(),
});
export type PrescriptionParseResult = z.infer<typeof PrescriptionParseResultSchema>;

export const DoctorAllowedActionsSchema = z.object({
  approve: z.boolean(),
  improve: z.boolean(),
});
export type DoctorAllowedActions = z.infer<typeof DoctorAllowedActionsSchema>;

export const DoctorDraftResponseSchema = z.object({
  sessionId: z.string(),
  draftId: z.string(),
  draftRevision: z.number().int().positive(),
  status: DoctorStateEnum,
  draftStatus: DraftStatusEnum,
  rawDictationText: z.string(),
  items: z.array(PrescriptionItemSchema),
  validationLevel: ValidationLevelEnum,
  validationIssues: z.array(ValidationIssueSchema),
  acknowledgedWarningIds: z.array(z.string()),
  structuralSafetyDisclaimer: z.string(),
  allowedActions: DoctorAllowedActionsSchema,
  canUndo: z.boolean(),
  basedOnRxVersionNumber: z.number().int().positive().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DoctorDraftResponse = z.infer<typeof DoctorDraftResponseSchema>;

export const DoctorParseRequestSchema = z.object({
  text: z.string().min(1).max(8000),
  source: z.enum(['wispr_flow', 'manual_input', 'api_test']).default('manual_input'),
  saveDraft: z.boolean().default(true),
});
export type DoctorParseRequest = z.infer<typeof DoctorParseRequestSchema>;

export const DoctorImproveOperationSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('ADD_ENTRY'),
    text: z.string().min(1).max(2000).optional(),
    item: PrescriptionItemSchema.partial().optional(),
  }),
  z.object({
    type: z.literal('REMOVE_ENTRY'),
    itemIndex: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal('CORRECT_FIELD'),
    itemIndex: z.number().int().nonnegative(),
    field: z.enum([
      'medicineId',
      'displayName',
      'strength',
      'medicineForm',
      'prescribedQuantity',
      'quantityUnit',
      'frequency',
      'timing',
      'foodRelation',
      'duration',
      'specialInstructions',
    ]),
    value: z.unknown(),
  }),
  z.object({
    type: z.literal('REPLACE_ENTRY'),
    itemIndex: z.number().int().nonnegative(),
    text: z.string().min(1).max(2000).optional(),
    item: PrescriptionItemSchema.partial().optional(),
  }),
  z.object({
    type: z.literal('REPLACE_DRAFT'),
    text: z.string().min(1).max(8000),
  }),
  z.object({
    type: z.literal('UNDO_LAST'),
  }),
]);
export type DoctorImproveOperation = z.infer<typeof DoctorImproveOperationSchema>;

export const DoctorImproveRequestSchema = z.object({
  expectedDraftRevision: z.number().int().positive(),
  operation: DoctorImproveOperationSchema,
  acknowledgeWarningIds: z.array(z.string()).optional(),
});
export type DoctorImproveRequest = z.infer<typeof DoctorImproveRequestSchema>;

export const DoctorImproveResponseSchema = z.object({
  draft: DoctorDraftResponseSchema,
  changedFields: z.array(z.string()),
});
export type DoctorImproveResponse = z.infer<typeof DoctorImproveResponseSchema>;

export const DoctorApproveRequestSchema = z.object({
  expectedDraftRevision: z.number().int().positive(),
  acknowledgedWarningIds: z.array(z.string()).default([]),
  idempotencyKey: z.string().min(4).max(128).optional(),
  triggerSource: z.enum(['explicit_ui_click', 'voice_command']).default('explicit_ui_click'),
  amendmentReason: z.string().max(500).optional(),
});
export type DoctorApproveRequest = z.infer<typeof DoctorApproveRequestSchema>;

export const ApprovedPrescriptionVersionSchema = z.object({
  rxVersionId: z.string(),
  sessionId: z.string(),
  versionNumber: z.number().int().positive(),
  approvedByDoctorId: z.string(),
  approvedFromDraftRevision: z.number().int().positive(),
  amendmentReason: z.string().nullable(),
  templateVersion: z.string(),
  dictionaryVersion: z.string(),
  parserVersion: z.string(),
  acknowledgedWarningIds: z.array(z.string()),
  items: z.array(PrescriptionItemSchema),
  marathiInstructions: z.array(
    z.object({
      itemId: z.string(),
      medicineName: z.string(),
      marathiText: z.string(),
      templateId: z.string(),
      templateVersion: z.string(),
    })
  ),
  marathiFullSummary: z.string(),
  approvedAt: z.string(),
  isLatest: z.boolean(),
});
export type ApprovedPrescriptionVersion = z.infer<typeof ApprovedPrescriptionVersionSchema>;
