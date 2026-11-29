// purpose: Deterministic FixtureTranslate adapter (tests only) with Marathi->English clinical briefs and entity-mismatch fixtures.
import type { TranslateStatus } from '@vani/schema';
import type { TranslateInput, TranslatePort, TranslateResult } from './ports.js';

export interface TranslateFixtureEntry {
  briefEn: string | null;
  translateStatus?: TranslateStatus;
}

export type TranslateFixtureValue = string | TranslateFixtureEntry;

export const MISMATCH_DOSE_SOURCE_MR = 'Paracetamol 500mg तीन दिवस घेतले, पण ताप उतरला नाही.';
export const MISMATCH_DRUG_SOURCE_MR = 'Amoxicillin 500mg घेतल्यावर अंगावर पुरळ आले.';

export const BUILTIN_TRANSLATE_FIXTURES: Readonly<Record<string, TranslateFixtureValue>> = {
  // Keyed fixtures
  fever_2d: 'Fever and headache for 2 days.',
  fever_no_allergy: 'Fever for 2 days, no known allergies.',
  cough_morning: 'Severe cough and sore throat since morning.',
  stomach_3d: 'Abdominal pain and vomiting for 3 days.',
  paracetamol_500: 'Taking Paracetamol 500mg, with fever for 2 days.',
  // Intentionally altered dose/duration numbers so translation-check triggers unavailable_mismatch.
  mismatch_dose: 'Took Paracetamol 650mg for 7 days, fever did not subside.',
  // Intentionally altered drug name so translation-check triggers unavailable_mismatch.
  mismatch_drug: 'Developed rash after taking Azithromycin 500mg.',

  // Source Marathi text fixtures
  'दोन दिवसांपासून ताप आणि डोकेदुखी आहे.': 'Fever and headache for 2 days.',
  'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.': 'Fever and headache for 2 days.',
  'दोन दिवसांपासून ताप आहे, कोणतीही अ‍ॅलर्जी नाही.': 'Fever for 2 days, no known allergies.',
  'सकाळपासून खूप खोकला आणि घसा दुखत आहे.': 'Severe cough and sore throat since morning.',
  'तीन दिवसांपासून पोटदुखी आणि उलट्या होत आहेत.': 'Abdominal pain and vomiting for 3 days.',
  'Paracetamol 500mg घेत आहे, पण दोन दिवसांपासून ताप आहे.': 'Taking Paracetamol 500mg, with fever for 2 days.',
  [MISMATCH_DOSE_SOURCE_MR]: 'Took Paracetamol 650mg for 7 days, fever did not subside.',
  [MISMATCH_DRUG_SOURCE_MR]: 'Developed rash after taking Azithromycin 500mg.',
};

export interface FixtureTranslateConfig {
  fixtures?: Record<string, TranslateFixtureValue>;
}

function normalizeLookupKey(value: string): string {
  return value.normalize('NFC').trim();
}

export class FixtureTranslate implements TranslatePort {
  readonly providerName = 'fixture' as const;
  private readonly fixtures: Map<string, TranslateFixtureEntry>;

  constructor(config: FixtureTranslateConfig = {}) {
    this.fixtures = new Map<string, TranslateFixtureEntry>();
    this.registerFixtures(BUILTIN_TRANSLATE_FIXTURES);
    if (config.fixtures) {
      this.registerFixtures(config.fixtures);
    }
  }

  private registerFixtures(entries: Readonly<Record<string, TranslateFixtureValue>>): void {
    for (const [key, val] of Object.entries(entries)) {
      const normalizedKey = normalizeLookupKey(key);
      if (!normalizedKey) continue;
      this.fixtures.set(
        normalizedKey,
        typeof val === 'string' ? { briefEn: val, translateStatus: 'ready' } : val
      );
    }
  }

  async translate(input: TranslateInput): Promise<TranslateResult> {
    const byKey = input.fixtureKey
      ? this.fixtures.get(normalizeLookupKey(input.fixtureKey))
      : undefined;
    const byText = !byKey ? this.fixtures.get(normalizeLookupKey(input.text)) : undefined;
    const match = byKey ?? byText;

    if (!match) {
      return {
        translateStatus: 'unavailable',
        briefEn: null,
        provider: this.providerName,
      };
    }

    return {
      translateStatus: match.translateStatus ?? (match.briefEn === null ? 'unavailable' : 'ready'),
      briefEn: match.briefEn,
      provider: this.providerName,
    };
  }
}
