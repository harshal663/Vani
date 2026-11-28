import { SAFETY_RULES_VERSION } from '@vani/shared';
import { lookupMedicineById } from '@vani/dictionary';
import type {
  FrequencyCode,
  PrescriptionItem,
  ValidationIssue,
  ValidationLevel,
} from '@vani/schema';

export const STRUCTURAL_SAFETY_DISCLAIMER =
  'Structural validity confirms required prescription fields are present and deterministic format checks passed. It is NOT proof of clinical safety and does not validate clinical dosing limits, allergies, or drug interactions.';

const EXPECTED_TIMING_COUNT: Partial<Record<FrequencyCode, number>> = {
  OD: 1,
  HS: 1,
  BD: 2,
  TDS: 3,
  QID: 4,
};

export interface PrescriptionValidationSummary {
  validationLevel: ValidationLevel;
  validationIssues: ValidationIssue[];
  blockingCount: number;
  reviewRequiredCount: number;
  structuralSafetyDisclaimer: string;
  safetyRulesVersion: string;
}

export interface ValidatePrescriptionOptions {
  aliasResolvedItemIndices?: Set<number>;
}

/**
 * Deterministic structural prescription validation.
 * Implements three levels: BLOCKING, REVIEW_REQUIRED, STRUCTURALLY_VALID.
 * Never invents medicine-specific dosing limits, interactions, or clinical rules.
 */
export function validatePrescriptionItems(
  items: PrescriptionItem[],
  options: ValidatePrescriptionOptions = {}
): PrescriptionValidationSummary {
  const issues: ValidationIssue[] = [];

  if (items.length === 0) {
    issues.push({
      id: 'issue_no_items',
      code: 'NO_MEDICINE_ENTRIES',
      severity: 'BLOCKING',
      field: 'items',
      itemIndex: null,
      message: 'No medicine entries were identified in the prescription draft.',
      ruleVersion: SAFETY_RULES_VERSION,
      requiresAcknowledgment: false,
    });
  }

  items.forEach((item, index) => {
    const pushIssue = (
      code: string,
      severity: 'BLOCKING' | 'REVIEW_REQUIRED',
      field: string | null,
      message: string,
      requiresAcknowledgment = severity === 'REVIEW_REQUIRED'
    ) => {
      issues.push({
        id: `issue_${index}_${code.toLowerCase()}`,
        code,
        severity,
        field,
        itemIndex: index,
        message,
        ruleVersion: SAFETY_RULES_VERSION,
        requiresAcknowledgment,
      });
    };

    // 1. Medicine identification
    if (!item.medicineId) {
      pushIssue(
        'UNKNOWN_MEDICINE_IDENTIFIER',
        'BLOCKING',
        'medicineId',
        item.dictionarySuggestions.length > 0
          ? `Medicine "${item.displayName ?? item.rawSegment}" is not in the verified dictionary. Explicit doctor confirmation is required (suggestions provided; never auto-substituted).`
          : `Medicine identifier is missing or unrecognized for segment "${item.rawSegment}".`
      );
    } else {
      const dictEntry = lookupMedicineById(item.medicineId);
      if (!dictEntry) {
        pushIssue(
          'INVALID_MEDICINE_IDENTIFIER',
          'BLOCKING',
          'medicineId',
          `Medicine identifier "${item.medicineId}" does not match dictionary version ${item.dictionaryVersion}.`
        );
      } else {
        if (item.medicineForm && !dictEntry.forms.includes(item.medicineForm)) {
          pushIssue(
            'UNRECOGNIZED_FORM_FOR_MEDICINE',
            'REVIEW_REQUIRED',
            'medicineForm',
            `Form "${item.medicineForm}" is outside the synthetic dictionary forms (${dictEntry.forms.join(', ')}) for ${dictEntry.displayName}. Please confirm.`
          );
        }
        if (
          item.strength &&
          !dictEntry.availableStrengths.some(
            (s) => s.toLowerCase().replace(/\s+/g, '') === item.strength!.toLowerCase().replace(/\s+/g, '')
          )
        ) {
          pushIssue(
            'UNLISTED_STRENGTH_FOR_MEDICINE',
            'REVIEW_REQUIRED',
            'strength',
            `Strength "${item.strength}" is not listed in the synthetic dictionary for ${dictEntry.displayName}. Please confirm.`
          );
        }
      }
    }

    if (!item.displayName || item.displayName.trim().length === 0) {
      pushIssue('MISSING_DISPLAY_NAME', 'BLOCKING', 'displayName', 'Medicine display name is required.');
    }

    if (!item.strength) {
      pushIssue('MISSING_STRENGTH', 'BLOCKING', 'strength', 'Medicine strength is required (not defaulted).');
    }

    if (!item.medicineForm) {
      pushIssue('MISSING_MEDICINE_FORM', 'BLOCKING', 'medicineForm', 'Medicine form (e.g. tablet, syrup) is required.');
    }

    if (item.prescribedQuantity === null || item.prescribedQuantity <= 0 || !Number.isFinite(item.prescribedQuantity)) {
      pushIssue(
        'MISSING_OR_INVALID_QUANTITY',
        'BLOCKING',
        'prescribedQuantity',
        'Prescribed quantity must be an explicit positive number.'
      );
    }

    if (!item.quantityUnit) {
      pushIssue('MISSING_QUANTITY_UNIT', 'BLOCKING', 'quantityUnit', 'Quantity unit is required.');
    }

    if (!item.frequency) {
      pushIssue('MISSING_FREQUENCY', 'BLOCKING', 'frequency', 'Dosing frequency (e.g. OD, BD, TDS) is required.');
    }

    if (!item.foodRelation) {
      pushIssue(
        'MISSING_FOOD_RELATION',
        'BLOCKING',
        'foodRelation',
        'Food relation (e.g. before_food, after_food, empty_stomach, anytime) is required.'
      );
    }

    if (!item.duration || item.duration.value <= 0 || !Number.isFinite(item.duration.value)) {
      pushIssue('MISSING_OR_INVALID_DURATION', 'BLOCKING', 'duration', 'Explicit treatment duration is required.');
    } else {
      const approxDays =
        item.duration.unit === 'days'
          ? item.duration.value
          : item.duration.unit === 'weeks'
            ? item.duration.value * 7
            : item.duration.value * 30;
      if (approxDays > 180) {
        pushIssue(
          'EXTENDED_DURATION_CONFIRMATION',
          'REVIEW_REQUIRED',
          'duration',
          `Duration (${item.duration.value} ${item.duration.unit}) exceeds 180 days; please confirm there is no dictation typo.`
        );
      }
    }

    // Timing checks for scheduled frequencies
    if (item.frequency && item.frequency !== 'SOS' && item.frequency !== 'STAT' && item.frequency !== 'WEEKLY') {
      if (item.timing.length === 0) {
        pushIssue(
          'MISSING_TIMING',
          'BLOCKING',
          'timing',
          `Explicit timing slots (e.g. morning, night) are required for frequency ${item.frequency}.`
        );
      } else {
        const expectedCount = EXPECTED_TIMING_COUNT[item.frequency];
        if (expectedCount !== undefined && item.timing.length !== expectedCount) {
          pushIssue(
            'FREQUENCY_TIMING_MISMATCH',
            'BLOCKING',
            'timing',
            `Frequency ${item.frequency} expects ${expectedCount} timing slot(s), but ${item.timing.length} (${item.timing.join(', ')}) were provided.`
          );
        }
      }
    }

    if (item.frequency === 'SOS' && !item.specialInstructions) {
      pushIssue(
        'SOS_REQUIRES_CLARIFICATION_NOTE',
        'REVIEW_REQUIRED',
        'specialInstructions',
        'SOS (as-needed) entry has no explicit indication note; please confirm.'
      );
    }

    // Unresolved ambiguities are always BLOCKING
    for (let aIdx = 0; aIdx < item.ambiguities.length; aIdx++) {
      const amb = item.ambiguities[aIdx]!;
      pushIssue(`AMBIGUITY_${aIdx + 1}`, 'BLOCKING', null, `Unresolved ambiguity: ${amb}`);
    }

    // Unsupported instructions require human clarification -> BLOCKING
    for (let uIdx = 0; uIdx < item.unsupportedInstructions.length; uIdx++) {
      const unsup = item.unsupportedInstructions[uIdx]!;
      pushIssue(
        `UNSUPPORTED_INSTRUCTION_${uIdx + 1}`,
        'BLOCKING',
        'specialInstructions',
        `Unsupported instruction requires explicit human clarification: ${unsup}`
      );
    }

    // Reviewed alias resolution confirmation
    if (options.aliasResolvedItemIndices?.has(index)) {
      pushIssue(
        'ALIAS_RESOLVED_CONFIRMATION',
        'REVIEW_REQUIRED',
        'displayName',
        `Medicine alias was resolved to "${item.displayName}". Please confirm intended medicine.`
      );
    }

    // Special instructions require explicit review acknowledgment
    if (item.specialInstructions && item.specialInstructions.trim().length > 0 && item.unsupportedInstructions.length === 0) {
      pushIssue(
        'SPECIAL_INSTRUCTION_REVIEW',
        'REVIEW_REQUIRED',
        'specialInstructions',
        `Additional special instruction present ("${item.specialInstructions}"). Confirm accuracy before approval.`
      );
    }
  });

  const blockingCount = issues.filter((i) => i.severity === 'BLOCKING').length;
  const reviewRequiredCount = issues.filter((i) => i.severity === 'REVIEW_REQUIRED').length;

  const validationLevel: ValidationLevel =
    blockingCount > 0
      ? 'BLOCKING'
      : reviewRequiredCount > 0
        ? 'REVIEW_REQUIRED'
        : 'STRUCTURALLY_VALID';

  return {
    validationLevel,
    validationIssues: issues,
    blockingCount,
    reviewRequiredCount,
    structuralSafetyDisclaimer: STRUCTURAL_SAFETY_DISCLAIMER,
    safetyRulesVersion: SAFETY_RULES_VERSION,
  };
}
