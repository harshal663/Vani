// purpose: Pure barrel exports for @vani/funnel state machine, chip editor, deterministic Rx summary, and translation verifier.
export const FUNNEL_PACKAGE_VERSION = '1.0.0' as const;

export {
  INTAKE_CONFIRM_TIMEOUT_S,
  INTAKE_EVENT_TYPES,
  INTAKE_STATES,
  MAX_INTAKE_RETRIES,
  createInitialIntakeState,
  transitionIntake,
  type IntakeEvent,
  type IntakeEventType,
  type IntakeMachineState,
  type IntakeTransitionResult,
} from './intake-machine.js';

export {
  MAX_CLEAN_MR_GRAPHEMES,
  applyChipEdits,
  buildChipsFromFields,
  composeCleanMarathiStory,
  getChipLabel,
  normalizeShortLang,
  type ApplyChipEditsResult,
  type SupportedChipLang,
} from './chips.js';

export {
  RX_SUMMARY_MAX_CHARS,
  buildRxSummary,
  type RxDictionaryInput,
  type RxSummaryResult,
} from './rx-summary.js';

export {
  extractEntityNumbers,
  verifyTranslationEntities,
  type DrugMatchResult,
  type DrugMatcher,
  type DrugMatcherEntry,
  type DrugMatcherFn,
  type TranslationEntityCheckResult,
  type VerifyTranslationEntitiesInput,
} from './translation-check.js';
