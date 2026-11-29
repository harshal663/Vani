// purpose: Public barrel export for @vani/parser deterministic prescription parsing, dictionary, edits, and dictation.
export {
  DICTIONARY_VERSION,
  DRUG_DICTIONARY,
  findDrugMentions,
  getAllKnownDrugTerms,
  levenshteinDistance,
  lookupDrugById,
  lookupExactDrug,
  normalizeDrugKey,
  phoneticNormalize,
  suggestNearestDrugs,
  type DrugMatchSource,
  type DrugMention,
  type DrugSuggestion,
  type ExactDrugMatch,
  type KnownDrugTerm,
} from './dictionary.js';

export {
  normalizePrescriptionText,
  tokenizeSegment,
} from './normalizer.js';

export {
  identifyMedicineSegments,
} from './segmenter.js';

export {
  evaluateSingleCard,
  extractPrescriptionSegment,
  parsePrescription,
  validateParsedCards,
  type CardStatus,
  type FrequencyLabel,
  type ParsePrescriptionResult,
  type ParsedCard,
} from './extractor.js';

export {
  applySpokenEdit,
  isSpokenEditCommand,
  type DiffChip,
  type SpokenEditResult,
} from './edits.js';

export {
  ManualDictationSource,
  TextAreaSource,
  WisprFlowTextareaSource,
  detectVoiceApprovalCommand,
  type DictationListener,
  type DictationSource,
  type DictationSourceKind,
  type DictationTextEvent,
  type FocusableTextTarget,
} from './dictation.js';
