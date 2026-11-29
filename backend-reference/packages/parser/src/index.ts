import { DICTIONARY_VERSION, PARSER_VERSION } from '@vani/shared';
import {
  PrescriptionParseResultSchema,
  type PrescriptionItem,
  type PrescriptionParseResult,
} from '@vani/schema';
import { validatePrescriptionItems } from '@vani/safety';
import { normalizePrescriptionText } from './normalizer.js';
import { identifyMedicineSegments } from './segmenter.js';
import { extractPrescriptionSegment } from './extractor.js';

export { normalizePrescriptionText, tokenizeSegment } from './normalizer.js';
export { identifyMedicineSegments } from './segmenter.js';
export { extractPrescriptionSegment } from './extractor.js';

/**
 * Deterministic 10-stage prescription parsing pipeline:
 * 1. Text normalization
 * 2. Tokenization
 * 3. Medicine segment identification
 * 4. Dictionary matching
 * 5. Alias resolution
 * 6. Explicit field extraction (no silent defaults)
 * 7. Ambiguity & unsupported instruction detection
 * 8. Schema validation
 * 9. Structured output
 * 10. Validation issue generation (BLOCKING / REVIEW_REQUIRED / STRUCTURALLY_VALID)
 */
export function parsePrescription(rawText: string): PrescriptionParseResult {
  const normalizedText = normalizePrescriptionText(rawText);
  const segments = identifyMedicineSegments(normalizedText);

  const items: PrescriptionItem[] = [];
  const aliasResolvedIndices = new Set<number>();

  segments.forEach((segment, index) => {
    const extracted = extractPrescriptionSegment(segment, index);
    items.push(extracted.item);
    if (extracted.aliasResolved) {
      aliasResolvedIndices.add(index);
    }
  });

  const validation = validatePrescriptionItems(items, {
    aliasResolvedItemIndices: aliasResolvedIndices,
  });

  const result: PrescriptionParseResult = {
    rawText,
    normalizedText,
    items,
    validationLevel: validation.validationLevel,
    validationIssues: validation.validationIssues,
    structuralSafetyDisclaimer: validation.structuralSafetyDisclaimer,
    dictionaryVersion: DICTIONARY_VERSION,
    parserVersion: PARSER_VERSION,
    safetyRulesVersion: validation.safetyRulesVersion,
  };

  // Step 8: Zod schema validation
  return PrescriptionParseResultSchema.parse(result);
}

/**
 * Re-validates a list of doctor-edited PrescriptionItems without re-parsing free text.
 */
export function revalidatePrescriptionDraftItems(
  rawText: string,
  items: PrescriptionItem[],
  aliasResolvedIndices?: Set<number>
): PrescriptionParseResult {
  const normalizedText = normalizePrescriptionText(rawText);
  const validation = validatePrescriptionItems(items, {
    aliasResolvedItemIndices: aliasResolvedIndices,
  });

  return PrescriptionParseResultSchema.parse({
    rawText,
    normalizedText,
    items,
    validationLevel: validation.validationLevel,
    validationIssues: validation.validationIssues,
    structuralSafetyDisclaimer: validation.structuralSafetyDisclaimer,
    dictionaryVersion: DICTIONARY_VERSION,
    parserVersion: PARSER_VERSION,
    safetyRulesVersion: validation.safetyRulesVersion,
  });
}
