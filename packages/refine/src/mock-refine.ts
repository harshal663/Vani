// purpose: Fixture-keyed MockRefine adapter with deliberately broken fidelity-trap candidates for testing and E2E Run A fallback.
import type { FidelityFailureCode, IntakeFields, RefineResult, ShortLangCode } from '@vani/schema';
import { checkRefine, DEFAULT_DRUG_MATCHER, type DrugMatcher, type RefineCandidateOutput } from './checks.js';
import { REFINE_PROMPT_VERSION } from './prompt.js';
import { rulesRefine, shouldSkipLlmRefine } from './rules-refine.js';

export interface MockRefineInput {
  transcript: string;
  followupAnswers?: Record<string, string>;
  languageHint?: ShortLangCode;
  fixtureId?: string;
  skipShortOptimization?: boolean;
}

export interface MockRefineDiagnosticResult extends RefineResult {
  candidateFailedCodes?: FidelityFailureCode[];
}

export type MockCandidateBuilder = (input: MockRefineInput, drugMatcher: DrugMatcher) => RefineCandidateOutput;

function emptyFields(overrides: Partial<IntakeFields> = {}): IntakeFields {
  return {
    complaint: null,
    duration_text: null,
    duration_days: null,
    severity: null,
    associated: [],
    negatives: [],
    allergies: [],
    current_meds: [],
    other: null,
    ...overrides,
  };
}

export const BUILTIN_MOCK_CANDIDATES: Record<string, MockCandidateBuilder> = {
  num_lost: () => ({
    fields: emptyFields({ complaint: 'ताप आणि डोकेदुखी' }),
    clean_mr: 'ताप आणि डोकेदुखी आहे.',
  }),
  num_invented: () => ({
    fields: emptyFields({
      complaint: 'ताप',
      duration_text: '7 दिवस',
      duration_days: 7,
    }),
    clean_mr: 'सात दिवसांपासून ताप आहे.',
  }),
  drug_lost: () => ({
    fields: emptyFields({ complaint: 'ताप', current_meds: [], allergies: [], other: null }),
    clean_mr: 'दोन दिवसांपासून ताप आहे आणि औषध घेतले आहे.',
  }),
  drug_invented: (input, drugMatcher) => {
    const base = rulesRefine(input, { source: 'rules', drugMatcher });
    return {
      fields: {
        ...base.fields,
        current_meds: [...base.fields.current_meds, 'Azithromycin'],
      },
      clean_mr: `${base.clean_mr} Azithromycin घेत आहे.`.trim(),
    };
  },
  neg_lost: () => ({
    fields: emptyFields({ complaint: 'ताप आणि खोकला', negatives: [] }),
    clean_mr: 'ताप आणि खोकला आहे.',
  }),
  too_long: (input, drugMatcher) => {
    const base = rulesRefine(input, { source: 'rules', drugMatcher });
    const padding = ' रुग्णाने तपासणीसाठी सविस्तर तक्रार नोंदवली आहे.';
    return {
      fields: base.fields,
      clean_mr: `${base.clean_mr}${padding.repeat(14)}`,
    };
  },
  script_mismatch: (input, drugMatcher) => {
    const base = rulesRefine(input, { source: 'rules', drugMatcher });
    return {
      fields: base.fields,
      clean_mr: 'Patient has fever and headache for 2 days without cough.',
    };
  },
  empty: () => ({
    fields: emptyFields(),
    clean_mr: '',
  }),
  e2e_run_a_trap: () => ({
    fields: emptyFields({
      complaint: 'ताप',
      negatives: [],
      current_meds: ['Azithromycin'],
    }),
    clean_mr: 'Patient has fever and takes Azithromycin.',
  }),
  valid_mr: (input, drugMatcher) => {
    const base = rulesRefine(input, { source: 'rules', drugMatcher });
    return {
      fields: base.fields,
      clean_mr: base.clean_mr,
    };
  },
  valid_mixed: (input, drugMatcher) => {
    const base = rulesRefine(input, { source: 'rules', drugMatcher });
    return {
      fields: base.fields,
      clean_mr: base.clean_mr,
    };
  },
};

export interface MockRefineOptions {
  drugMatcher?: DrugMatcher;
  fixtures?: Record<string, MockCandidateBuilder>;
  modelName?: string;
}

export class MockRefine {
  readonly providerId = 'mock';
  private readonly drugMatcher: DrugMatcher;
  private readonly fixtures: Record<string, MockCandidateBuilder>;
  private readonly modelName: string;

  constructor(options: MockRefineOptions = {}) {
    this.drugMatcher = options.drugMatcher ?? DEFAULT_DRUG_MATCHER;
    this.fixtures = { ...BUILTIN_MOCK_CANDIDATES, ...(options.fixtures ?? {}) };
    this.modelName = options.modelName ?? 'mock-gemini-3.5-flash-lite';
  }

  getCandidate(input: MockRefineInput): RefineCandidateOutput | null {
    if (!input.fixtureId) return null;
    const builder = this.fixtures[input.fixtureId];
    if (!builder) return null;
    return builder(input, this.drugMatcher);
  }

  refine(input: MockRefineInput): MockRefineDiagnosticResult {
    const candidate = this.getCandidate(input);

    if (!candidate) {
      if (!input.skipShortOptimization && shouldSkipLlmRefine(input.transcript)) {
        return rulesRefine(input, { source: 'rules-short', drugMatcher: this.drugMatcher });
      }
      return rulesRefine(input, { source: 'rules', drugMatcher: this.drugMatcher });
    }

    const combinedRaw = Object.values(input.followupAnswers ?? {})
      .filter((v) => v.trim().length > 0)
      .reduce((acc, v) => `${acc} ${v.trim()}`, input.transcript);

    const checks = checkRefine(combinedRaw, candidate, { drugMatcher: this.drugMatcher });
    if (!checks.pass) {
      const fallback = rulesRefine(input, { source: 'rules', drugMatcher: this.drugMatcher });
      return {
        ...fallback,
        candidateFailedCodes: checks.failures,
      };
    }

    return {
      fields: candidate.fields,
      clean_mr: candidate.clean_mr,
      source: 'llm',
      checks,
      usage: { tokens_in: 120, tokens_out: 80 },
      model: this.modelName,
      prompt_version: REFINE_PROMPT_VERSION,
    };
  }
}

export function mockRefine(
  input: MockRefineInput,
  options: MockRefineOptions = {}
): MockRefineDiagnosticResult {
  return new MockRefine(options).refine(input);
}
