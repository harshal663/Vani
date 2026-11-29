// purpose: Public barrel exports for @vani/refine prompt, grapheme, fidelity checks, RulesRefine, and MockRefine.
export {
  REFINE_PROMPT_VERSION,
  REFINE_RESPONSE_SCHEMA,
  REFINE_SYSTEM_INSTRUCTION,
  buildGeminiRefinePayload,
  ensureUserLastTurn,
  formatPatientIntakeUserMessage,
  type BuildGeminiRefinePayloadInput,
  type GeminiContentTurn,
  type GeminiRefineRequestPayload,
} from './prompt.js';
export {
  REFINE_HARD_CAP_GRAPHEMES,
  REFINE_SHORT_SKIP_GRAPHEMES,
  REFINE_TARGET_MAX_GRAPHEMES,
  REFINE_TARGET_MIN_GRAPHEMES,
  countGraphemes,
  extractNumbers,
  normalizeDevanagariDigits,
  segmentGraphemes,
  truncateGraphemes,
} from './grapheme.js';
export {
  DEFAULT_DRUG_MATCHER,
  checkRefine,
  createDrugMatcher,
  hasNegationMarker,
  isPredominantlyDevanagari,
  type CheckRefineDeps,
  type DrugMatcher,
  type DrugMatcherEntry,
  type RefineCandidateOutput,
} from './checks.js';
export {
  CONSERVATIVE_FILLER_LIST,
  extractFieldsWithRules,
  normalizeRefineText,
  rulesRefine,
  shouldSkipLlmRefine,
  type RulesRefineInput,
  type RulesRefineOptions,
} from './rules-refine.js';
export {
  BUILTIN_MOCK_CANDIDATES,
  MockRefine,
  mockRefine,
  type MockCandidateBuilder,
  type MockRefineDiagnosticResult,
  type MockRefineInput,
  type MockRefineOptions,
} from './mock-refine.js';
