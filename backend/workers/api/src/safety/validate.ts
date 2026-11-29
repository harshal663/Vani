// purpose: Deterministic prescription safety validator enforcing manual lock, dictionary membership, dose limits, and warning acknowledgements.
import type { DrugEntry, RxItem } from '@vani/schema';
import { ApiError } from '../middleware/error.js';

export interface ValidateLockedPrescriptionInput {
  items: readonly RxItem[];
  dictionary: readonly DrugEntry[];
  dictionaryVersion: string;
  patientAllergy: string | null;
  acknowledgedWarnings: readonly string[];
  triggerSource: 'tap' | 'ctrl_enter' | 'voice';
}

const IGNORED_ALLERGY_TERMS = new Set(['none', 'nil', 'no', 'na', 'n/a', 'nothing', 'नाही', 'काही नाही']);

/**
 * Extracts leading milligram value from strength strings like "500mg", "250mg/5ml", "1g", "500mcg".
 * Returns null for non-mass strengths such as percentages ("1%") or IU ("1000iu").
 */
export function parseStrengthMg(strength: string): number | null {
  const match = /^\s*(\d+(?:\.\d+)?)\s*(mg|g|mcg)\b/i.exec(strength);
  if (!match?.[1] || !match[2]) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value < 0) return null;

  switch (match[2].toLowerCase()) {
    case 'mg':
      return value;
    case 'g':
      return value * 1000;
    case 'mcg':
      return value / 1000;
    default:
      return null;
  }
}

function matchesPatientAllergy(drug: DrugEntry, patientAllergy: string | null): boolean {
  if (!patientAllergy) return false;
  const segments = patientAllergy
    .split(/[,;|]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length >= 2 && !IGNORED_ALLERGY_TERMS.has(s));
  if (segments.length === 0) return false;

  const terms = [
    drug.genericName,
    ...drug.brandAliases,
    ...(drug.devanagariAliases ?? []),
    drug.marathiHint,
  ];
  for (const allergyNorm of segments) {
    for (const term of terms) {
      const termNorm = term.trim().toLowerCase();
      if (termNorm.length < 2) continue;
      if (allergyNorm.includes(termNorm) || (allergyNorm.length >= 3 && termNorm.includes(allergyNorm))) {
        return true;
      }
    }
  }
  return false;
}

function getDrugTermsLower(drug: DrugEntry): Set<string> {
  const out = new Set<string>();
  for (const raw of [
    drug.genericName,
    ...drug.brandAliases,
    ...(drug.devanagariAliases ?? []),
    drug.marathiHint,
  ]) {
    const norm = raw.trim().toLowerCase();
    if (norm) out.add(norm);
  }
  return out;
}

export function validateLockedPrescription(input: ValidateLockedPrescriptionInput): void {
  if (input.triggerSource === 'voice') {
    throw new ApiError({
      code: 'VOICE_LOCK_PROHIBITED',
      title: 'Voice Lock Prohibited',
      detail: 'Prescription lock requires manual tap or Ctrl+Enter.',
    });
  }

  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new ApiError({
      code: 'RX_MISSING_FIELD',
      title: 'Missing Prescription Items',
      detail: 'At least one prescription item is required to lock.',
    });
  }

  const drugById = new Map<string, DrugEntry>();
  for (const entry of input.dictionary) {
    drugById.set(entry.drugId, entry);
  }

  const ackSet = new Set(input.acknowledgedWarnings);
  const seenDrugIds = new Set<string>();
  const seenIdx = new Set<number>();

  for (const item of input.items) {
    if (seenIdx.has(item.idx)) {
      throw new ApiError({
        code: 'VALIDATION_ERROR',
        title: 'Duplicate Item Index',
        detail: `Duplicate prescription item index ${item.idx}.`,
      });
    }
    seenIdx.add(item.idx);

    const drug = drugById.get(item.drugId);
    if (!drug) {
      throw new ApiError({
        code: 'RX_UNKNOWN_DRUG',
        title: 'Unknown Drug',
        detail: `Drug "${item.drugId}" is not present in dictionary version "${input.dictionaryVersion}".`,
      });
    }

    if (!item.drugName || item.drugName.trim().length === 0) {
      throw new ApiError({
        code: 'RX_MISSING_FIELD',
        title: 'Missing Drug Name',
        detail: `Item ${item.idx} is missing drugName.`,
      });
    }

    const nameKey = item.drugName.trim().toLowerCase();
    if (!getDrugTermsLower(drug).has(nameKey)) {
      throw new ApiError({
        code: 'RX_UNKNOWN_DRUG',
        title: 'Tampered Drug Name',
        detail: `Drug name "${item.drugName}" does not match dictionary entry for drugId "${item.drugId}".`,
      });
    }

    if (!item.form || !drug.allowedForms.includes(item.form)) {
      throw new ApiError({
        code: 'RX_MISSING_FIELD',
        title: 'Invalid or Missing Form',
        detail: `Form "${item.form}" is not allowed for ${drug.genericName} (${item.drugId}).`,
      });
    }

    if (!item.strength || item.strength.trim().length === 0) {
      throw new ApiError({
        code: 'RX_MISSING_FIELD',
        title: 'Missing Strength',
        detail: `Item ${item.idx} (${drug.genericName}) is missing strength.`,
      });
    }

    if (!drug.allowedStrengths.includes(item.strength)) {
      throw new ApiError({
        code: 'RX_INVALID_STRENGTH',
        title: 'Invalid Strength',
        detail: `Strength "${item.strength}" is not allowed for ${drug.genericName} (${item.drugId}).`,
      });
    }

    if (!item.food) {
      throw new ApiError({
        code: 'RX_MISSING_FIELD',
        title: 'Missing Food Relation',
        detail: `Item ${item.idx} (${drug.genericName}) is missing food relation.`,
      });
    }

    if (!Number.isFinite(item.dosePerIntake) || item.dosePerIntake <= 0) {
      throw new ApiError({
        code: 'RX_MISSING_FIELD',
        title: 'Invalid Dose Per Intake',
        detail: `Item ${item.idx} (${drug.genericName}) must have positive dosePerIntake.`,
      });
    }

    if (item.slots.length === 0 && !item.prn) {
      throw new ApiError({
        code: 'RX_MISSING_FIELD',
        title: 'Missing Dose Schedule',
        detail: `Item ${item.idx} (${drug.genericName}) requires at least one time slot or PRN.`,
      });
    }

    if ((item.days === null || item.days <= 0) && !item.prn) {
      throw new ApiError({
        code: 'RX_MISSING_FIELD',
        title: 'Missing Duration Days',
        detail: `Item ${item.idx} (${drug.genericName}) requires positive days or PRN.`,
      });
    }

    if (drug.maxDailyMg !== null) {
      const mgPerUnit = parseStrengthMg(item.strength);
      if (mgPerUnit !== null) {
        const intakesPerDay = item.prn ? Math.max(1, item.slots.length) : item.slots.length;
        const dailyMg = mgPerUnit * item.dosePerIntake * intakesPerDay;
        if (dailyMg > drug.maxDailyMg) {
          throw new ApiError({
            code: 'RX_DOSE_EXCEEDS_LIMIT',
            title: 'Daily Dose Exceeds Limit',
            detail: `Calculated daily dose (${dailyMg}mg) for ${drug.genericName} exceeds maxDailyMg (${drug.maxDailyMg}mg).`,
          });
        }
      }
    }

    if (seenDrugIds.has(item.drugId)) {
      if (!ackSet.has(`DUPLICATE_DRUG:${item.drugId}`) && !ackSet.has('DUPLICATE_DRUG')) {
        throw new ApiError({
          code: 'RX_WARNING_UNACKNOWLEDGED',
          title: 'Duplicate Drug Warning Unacknowledged',
          detail: `Duplicate drug ${drug.genericName} (${item.drugId}) requires acknowledgement.`,
        });
      }
    }
    seenDrugIds.add(item.drugId);

    if (matchesPatientAllergy(drug, input.patientAllergy)) {
      if (!ackSet.has(`ALLERGY_CONFLICT:${item.drugId}`) && !ackSet.has('ALLERGY_CONFLICT')) {
        throw new ApiError({
          code: 'RX_WARNING_UNACKNOWLEDGED',
          title: 'Allergy Conflict Warning Unacknowledged',
          detail: `Allergy conflict for ${drug.genericName} (${item.drugId}) against reported allergy "${input.patientAllergy}" requires acknowledgement.`,
        });
      }
    }
  }
}
