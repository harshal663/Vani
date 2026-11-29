// purpose: Unit tests for 3-language template libraries, strict composer, intake matchers, urgent flags, and teach-back scorer.
import { describe, expect, it } from 'vitest';
import {
  IntakeChipKindSchema,
  MedFormSchema,
  TemplateLibrarySchema,
  UrgentFlagSchema,
  type FoodRelation,
  type LangCode,
  type MedForm,
  type SlotCode,
  type UrgentFlagCategory,
} from '@vani/schema';
import {
  ENGLISH_TEMPLATES,
  HINDI_TEMPLATES,
  MARATHI_TEMPLATES,
  TEMPLATE_VERSION,
  TEMPLATE_VERSION_EN,
  TEMPLATE_VERSION_HI,
  TIMING_JOINER_MR,
  TIMING_JOINERS,
  buildClinicalBriefLines,
  composePrescriptionSentence,
  composeTeachbackQuestion,
  detectUrgentFlags,
  extractAllergyMr,
  extractDurationMr,
  extractFeverMr,
  getChipLabel,
  getChipLabels,
  getTemplateLibrary,
  normalizeDevanagariDigits,
  scoreTeachbackAnswer,
  slotsToSunMoonStrip,
  toMarathiDigits,
} from '../index.js';

// Allowed vocabulary extracted strictly from reviewed template library + joiner
function buildAllowedTemplateTokenSet(lang: LangCode = 'mr-IN'): Set<string> {
  const lib = getTemplateLibrary(lang);
  const tokens = new Set<string>();
  const addPhrase = (phrase: string) => {
    for (const tok of phrase
      .replace(/\{(drug|form|timing|food|n)\}/g, ' ')
      .replace(/[.,!?।]/g, ' ')
      .split(/\s+/)
      .filter(Boolean)) {
      tokens.add(tok);
    }
  };

  addPhrase(lib.sentenceFrame);
  addPhrase(lib.teachbackFrame);
  addPhrase(lib.durationFrame);
  addPhrase(lib.ifNeeded);
  addPhrase(TIMING_JOINERS[lang]);
  Object.values(lib.slots).forEach(addPhrase);
  Object.values(lib.food).forEach(addPhrase);
  Object.values(lib.forms).forEach(addPhrase);
  return tokens;
}

const ALLOWED_TOKENS_BY_LANG: Record<LangCode, Set<string>> = {
  'mr-IN': buildAllowedTemplateTokenSet('mr-IN'),
  'hi-IN': buildAllowedTemplateTokenSet('hi-IN'),
  'en-IN': buildAllowedTemplateTokenSet('en-IN'),
};

function assertOnlyTemplatePlusDrug(
  sentence: string,
  drugName: string,
  lang: LangCode = 'mr-IN'
): void {
  const sanitizedDrug = drugName.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
  expect(sentence.includes(sanitizedDrug)).toBe(true);
  if (lang === 'mr-IN') {
    expect(sentence.startsWith(sanitizedDrug)).toBe(true);
  }
  const remainder = sentence.replace(sanitizedDrug, ' ');
  const words = remainder
    .replace(/[.,!?।]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const allowed = ALLOWED_TOKENS_BY_LANG[lang];
  for (const word of words) {
    const isNumber = /^[०-९0-9]+$/.test(word);
    expect(
      isNumber || allowed.has(word),
      `Unexpected non-template token "${word}" in "${sentence}"`
    ).toBe(true);
  }
}

describe('3-language template libraries (mr-IN, hi-IN, en-IN)', () => {
  it('conforms to TemplateLibrarySchema with NEEDS_NATIVE_REVIEW and version 1.0.0-mr', () => {
    expect(TEMPLATE_VERSION).toBe('1.0.0-mr');
    const parsed = TemplateLibrarySchema.parse(MARATHI_TEMPLATES);
    expect(parsed.lang).toBe('mr-IN');
    expect(parsed.reviewStatus).toBe('NEEDS_NATIVE_REVIEW');
    expect(parsed.followupQuestions.map((q) => q.id)).toEqual([
      'q_duration',
      'q_fever',
      'q_allergy',
      'q_meds',
    ]);
  });

  it('conforms to TemplateLibrarySchema for hi-IN and en-IN via getTemplateLibrary', () => {
    expect(TEMPLATE_VERSION_HI).toBe('1.0.0-hi');
    expect(TEMPLATE_VERSION_EN).toBe('1.0.0-en');

    const hiLib = getTemplateLibrary('hi-IN');
    expect(hiLib).toBe(HINDI_TEMPLATES);
    const hi = TemplateLibrarySchema.parse(hiLib);
    expect(hi).toStrictEqual(HINDI_TEMPLATES);
    expect(hi.lang).toBe('hi-IN');
    expect(hi.reviewStatus).toBe('NEEDS_NATIVE_REVIEW');
    expect(hi.followupQuestions).toHaveLength(4);

    const enLib = getTemplateLibrary('en-IN');
    expect(enLib).toBe(ENGLISH_TEMPLATES);
    const en = TemplateLibrarySchema.parse(enLib);
    expect(en).toStrictEqual(ENGLISH_TEMPLATES);
    expect(en.lang).toBe('en-IN');
    expect(en.reviewStatus).toBe('NEEDS_NATIVE_REVIEW');
    expect(en.followupQuestions).toHaveLength(4);
  });

  it('defines labels for all 12 MedFormSchema values, presetSymptoms, and durationPresets across mr/hi/en', () => {
    for (const lang of ['mr-IN', 'hi-IN', 'en-IN'] as const) {
      const lib = getTemplateLibrary(lang);
      for (const form of MedFormSchema.options) {
        expect(lib.forms[form]).toBeTruthy();
      }
      expect(lib.presetSymptoms?.length ?? 0).toBeGreaterThanOrEqual(6);
      expect(lib.durationPresets?.length ?? 0).toBeGreaterThanOrEqual(5);
    }
  });

  it('defines localized chip labels for all 8 IntakeChipKind values across mr-IN, hi-IN, en-IN', () => {
    for (const lang of ['mr-IN', 'hi-IN', 'en-IN'] as const) {
      const labels = getChipLabels(lang);
      for (const kind of IntakeChipKindSchema.options) {
        expect(labels[kind]).toBeTruthy();
        expect(getChipLabel(kind, lang)).toBe(labels[kind]);
      }
    }
    expect(getChipLabel('complaint', 'mr-IN')).not.toBe(getChipLabel('complaint', 'en-IN'));
    expect(getChipLabel('complaint', 'hi-IN')).not.toBe(getChipLabel('complaint', 'en-IN'));
    expect(TIMING_JOINERS['mr-IN']).toBe(TIMING_JOINER_MR);
  });
});

describe('composer (strictly template phrases + drug name/numbers)', () => {
  const composerCases: Array<{
    label: string;
    drugName: string;
    form: MedForm;
    slots: SlotCode[];
    food: FoodRelation;
    days: number | null;
    prn?: boolean;
    expectedSubstrings: string[];
  }> = [
    {
      label: '1. tablet BD after food 5 days',
      drugName: 'Paracetamol',
      form: 'tablet',
      slots: ['M', 'N'],
      food: 'after',
      days: 5,
      expectedSubstrings: ['Paracetamol ही गोळी सकाळी आणि रात्री जेवणानंतर घ्या.', '५ दिवस घ्यायची आहे.'],
    },
    {
      label: '2. capsule OD morning empty stomach 7 days',
      drugName: 'Pantoprazole',
      form: 'capsule',
      slots: ['M'],
      food: 'empty',
      days: 7,
      expectedSubstrings: ['Pantoprazole ही कॅप्सूल सकाळी रिकाम्या पोटी घ्या.', '७ दिवस घ्यायची आहे.'],
    },
    {
      label: '3. syrup TDS with food 3 days',
      drugName: 'Ambroxol',
      form: 'syrup',
      slots: ['M', 'A', 'N'],
      food: 'with',
      days: 3,
      expectedSubstrings: ['Ambroxol ही सिरप सकाळी, दुपारी आणि रात्री जेवणासोबत घ्या.', '३ दिवस घ्यायची आहे.'],
    },
    {
      label: '4. suspension BD before food 10 days',
      drugName: 'Amoxicillin',
      form: 'suspension',
      slots: ['M', 'N'],
      food: 'before',
      days: 10,
      expectedSubstrings: ['Amoxicillin ही सस्पेंशन सकाळी आणि रात्री जेवणापूर्वी घ्या.', '१० दिवस घ्यायची आहे.'],
    },
    {
      label: '5. drops afternoon after food 4 days',
      drugName: 'Ofloxacin',
      form: 'drops',
      slots: ['A'],
      food: 'after',
      days: 4,
      expectedSubstrings: ['Ofloxacin ही थेंब दुपारी जेवणानंतर घ्या.', '४ दिवस घ्यायची आहे.'],
    },
    {
      label: '6. inhaler night before food 30 days',
      drugName: 'Budesonide',
      form: 'inhaler',
      slots: ['N'],
      food: 'before',
      days: 30,
      expectedSubstrings: ['Budesonide ही इनहेलर रात्री जेवणापूर्वी घ्या.', '३० दिवस घ्यायची आहे.'],
    },
    {
      label: '7. ointment M+A after food 14 days',
      drugName: 'Mupirocin',
      form: 'ointment',
      slots: ['M', 'A'],
      food: 'after',
      days: 14,
      expectedSubstrings: ['Mupirocin ही मलम सकाळी आणि दुपारी जेवणानंतर घ्या.', '१४ दिवस घ्यायची आहे.'],
    },
    {
      label: '8. cream A+N with food 7 days',
      drugName: 'Clotrimazole',
      form: 'cream',
      slots: ['A', 'N'],
      food: 'with',
      days: 7,
      expectedSubstrings: ['Clotrimazole ही क्रीम दुपारी आणि रात्री जेवणासोबत घ्या.', '७ दिवस घ्यायची आहे.'],
    },
    {
      label: '9. gel night after food 5 days',
      drugName: 'Diclofenac',
      form: 'gel',
      slots: ['N'],
      food: 'after',
      days: 5,
      expectedSubstrings: ['Diclofenac ही जेल रात्री जेवणानंतर घ्या.', '५ दिवस घ्यायची आहे.'],
    },
    {
      label: '10. injection morning before food 1 day',
      drugName: 'Ceftriaxone',
      form: 'injection',
      slots: ['M'],
      food: 'before',
      days: 1,
      expectedSubstrings: ['Ceftriaxone ही इंजेक्शन सकाळी जेवणापूर्वी घ्या.', '१ दिवस घ्यायची आहे.'],
    },
    {
      label: '11. sachet morning empty stomach 3 days',
      drugName: 'ORS',
      form: 'sachet',
      slots: ['M'],
      food: 'empty',
      days: 3,
      expectedSubstrings: ['ORS ही पुडी सकाळी रिकाम्या पोटी घ्या.', '३ दिवस घ्यायची आहे.'],
    },
    {
      label: '12. spray BD after food 15 days',
      drugName: 'Fluticasone',
      form: 'spray',
      slots: ['M', 'N'],
      food: 'after',
      days: 15,
      expectedSubstrings: ['Fluticasone ही स्प्रे सकाळी आणि रात्री जेवणानंतर घ्या.', '१५ दिवस घ्यायची आहे.'],
    },
    {
      label: '13. PRN only (empty slots) with null days',
      drugName: 'Crocin',
      form: 'tablet',
      slots: [],
      food: 'after',
      days: null,
      prn: true,
      expectedSubstrings: ['Crocin ही गोळी गरज असल्यास जेवणानंतर घ्या.'],
    },
    {
      label: '14. PRN with explicit night slot and 5 days',
      drugName: 'Ondansetron',
      form: 'tablet',
      slots: ['N'],
      food: 'before',
      days: 5,
      prn: true,
      expectedSubstrings: ['Ondansetron ही गोळी रात्री जेवणापूर्वी घ्या.', '५ दिवस घ्यायची आहे.', 'गरज असल्यास.'],
    },
    {
      label: '15. null days omits duration sentence',
      drugName: 'Metformin',
      form: 'tablet',
      slots: ['M', 'N'],
      food: 'with',
      days: null,
      expectedSubstrings: ['Metformin ही गोळी सकाळी आणि रात्री जेवणासोबत घ्या.'],
    },
    {
      label: '16. unordered duplicate slots canonicalize to M A N',
      drugName: 'Azithromycin',
      form: 'tablet',
      slots: ['N', 'M', 'N', 'A'],
      food: 'after',
      days: 3,
      expectedSubstrings: ['Azithromycin ही गोळी सकाळी, दुपारी आणि रात्री जेवणानंतर घ्या.'],
    },
    {
      label: '17. brand name with spaces and hyphen',
      drugName: 'Augmentin-Duo',
      form: 'tablet',
      slots: ['M', 'N'],
      food: 'after',
      days: 5,
      expectedSubstrings: ['Augmentin-Duo ही गोळी सकाळी आणि रात्री जेवणानंतर घ्या.'],
    },
    {
      label: '18. Devanagari drug name passes through cleanly',
      drugName: 'पॅरासिटामॉल',
      form: 'tablet',
      slots: ['M', 'N'],
      food: 'after',
      days: 5,
      expectedSubstrings: ['पॅरासिटामॉल ही गोळी सकाळी आणि रात्री जेवणानंतर घ्या.'],
    },
    {
      label: '19. curly braces in drugName do not trigger template injection',
      drugName: 'Test{form}Drug',
      form: 'capsule',
      slots: ['M'],
      food: 'after',
      days: 2,
      expectedSubstrings: ['TestformDrug ही कॅप्सूल सकाळी जेवणानंतर घ्या.'],
    },
    {
      label: '20. large day count renders in Devanagari digits',
      drugName: 'Amlodipine',
      form: 'tablet',
      slots: ['M'],
      food: 'after',
      days: 90,
      expectedSubstrings: ['९० दिवस घ्यायची आहे.'],
    },
  ];

  for (const tc of composerCases) {
    it(tc.label, () => {
      const result = composePrescriptionSentence({
        drugName: tc.drugName,
        form: tc.form,
        slots: tc.slots,
        food: tc.food,
        days: tc.days,
        prn: tc.prn,
      });
      assertOnlyTemplatePlusDrug(result, tc.drugName);
      for (const expected of tc.expectedSubstrings) {
        expect(result).toContain(expected);
      }
      if (tc.days === null) {
        expect(result).not.toContain('दिवस घ्यायची आहे');
      }
    });
  }

  it('21. composeTeachbackQuestion emits strictly template text for each form', () => {
    for (const form of MedFormSchema.options) {
      const q = composeTeachbackQuestion({ form });
      expect(q).toBe(`ही ${MARATHI_TEMPLATES.forms[form]} तुम्ही कधी घ्याल?`);
    }
  });

  it('22. slotsToSunMoonStrip maps canonical M/A/N active flags and Marathi labels', () => {
    expect(slotsToSunMoonStrip(['N', 'M'])).toEqual([
      { slot: 'M', active: true, labelMr: 'सकाळी', icon: 'morning-sun' },
      { slot: 'A', active: false, labelMr: 'दुपारी', icon: 'noon-sun' },
      { slot: 'N', active: true, labelMr: 'रात्री', icon: 'night-moon' },
    ]);
    expect(slotsToSunMoonStrip([])).toEqual([
      { slot: 'M', active: false, labelMr: 'सकाळी', icon: 'morning-sun' },
      { slot: 'A', active: false, labelMr: 'दुपारी', icon: 'noon-sun' },
      { slot: 'N', active: false, labelMr: 'रात्री', icon: 'night-moon' },
    ]);
  });

  it('23. toMarathiDigits converts Arabic numerals to Devanagari', () => {
    expect(toMarathiDigits('1024567893')).toBe('१०२४५६७८९३');
  });
});

describe('intake-mapper', () => {
  it('normalizes Devanagari digits ०-९ to 0-9 and NFC', () => {
    expect(normalizeDevanagariDigits('०१२३४५६७८९ दिवस')).toBe('0123456789 दिवस');
    expect(normalizeDevanagariDigits('सकाळी'.normalize('NFD'))).toBe('सकाळी'.normalize('NFC'));
  });

  it('extractDurationMr parses Marathi, Devanagari digits, ranges, weeks, and Hinglish', () => {
    expect(extractDurationMr('२ दिवसांपासून')).toBe('2 days');
    expect(extractDurationMr('३-५ दिवस')).toBe('3-5 days');
    expect(extractDurationMr('दोन दिवस झाले')).toBe('2 days');
    expect(extractDurationMr('एक आठवडा झाला')).toBe('1 week');
    expect(extractDurationMr('कालपासून त्रास आहे')).toBe('1 day');
    expect(extractDurationMr('do din se')).toBe('2 days');
    expect(extractDurationMr('काही नाही')).toBeNull();
  });

  it('extractFeverMr detects yes, no, negation, and unknown', () => {
    expect(extractFeverMr('हो, ताप आहे')).toBe('yes');
    expect(extractFeverMr('अंग गरम वाटतंय')).toBe('yes');
    expect(extractFeverMr('ताप नाही')).toBe('no');
    expect(extractFeverMr('no fever')).toBe('no');
    expect(extractFeverMr('फक्त खोकला आहे')).toBe('unknown');
    expect(extractFeverMr('माहित नाही')).toBe('unknown');
  });

  it('extractAllergyMr extracts allergens and returns null on negation/unknown', () => {
    expect(extractAllergyMr('कोणत्याही औषधाची ॲलर्जी नाही')).toBeNull();
    expect(extractAllergyMr('काही नाही')).toBeNull();
    expect(extractAllergyMr('no allergy')).toBeNull();
    expect(extractAllergyMr('पेनिसिलिनची ॲलर्जी आहे')).toBe('पेनिसिलिन');
    expect(extractAllergyMr('allergy to sulfa')).toBe('sulfa');
  });

  it('buildClinicalBriefLines produces 4-line brief with machine-translated label and disclaimer', () => {
    const res = buildClinicalBriefLines({
      transcriptMr: 'मला २ दिवसांपासून ताप आणि डोकेदुखी आहे.',
      chiefComplaint: 'ताप आणि डोकेदुखी',
      allergy: 'पेनिसिलिन',
      currentMeds: null,
    });
    expect(res.lines).toHaveLength(4);
    expect(res.lines[0]).toBe('Marathi (untranslated): ताप आणि डोकेदुखी');
    expect(res.lines[1]).toBe('Duration: 2 days');
    expect(res.lines[2]).toBe('Fever: yes');
    expect(res.lines[3]).toContain('patient-reported, unverified');
    expect(res.lines[3]).toContain('पेनिसिलिन');
    expect(res.patientReportedDisclaimer).toContain('Patient-reported, unverified');
    expect(res.briefText).toBe(res.lines.join(' | '));
  });
});

describe('teach-back scorer (>= 40 tests)', () => {
  // 1-8: Tap-based answers
  it('1. tap exact match on attempt 1 -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'after',
      answerSlots: ['M', 'N'],
      answerFood: 'after',
      attempt: 1,
    });
    expect(r).toMatchObject({
      pass: true,
      wrongFields: [],
      outcome: 'pass',
      needsHuman: false,
      confidence: 1,
      feedbackMr: MARATHI_TEMPLATES.affirmations.pass,
    });
  });

  it('2. tap exact match unordered slots ["N","M"] -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'after',
      answerSlots: ['N', 'M'],
      answerFood: 'after',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['M', 'N']);
  });

  it('3. tap exact match on attempt 2 -> pass_after_replay', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M'],
      expectedFood: 'empty',
      answerSlots: ['M'],
      answerFood: 'empty',
      attempt: 2,
    });
    expect(r).toMatchObject({
      pass: true,
      outcome: 'pass_after_replay',
      needsHuman: false,
      feedbackMr: MARATHI_TEMPLATES.affirmations.pass,
    });
  });

  it('4. tap wrong slots attempt 1 -> retry_once', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'after',
      answerSlots: ['M'],
      answerFood: 'after',
      attempt: 1,
    });
    expect(r).toMatchObject({
      pass: false,
      wrongFields: ['slots'],
      outcome: 'retry_once',
      needsHuman: false,
      confidence: 0.5,
      feedbackMr: MARATHI_TEMPLATES.affirmations.retryOnce,
    });
  });

  it('5. tap wrong food attempt 1 -> retry_once', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M'],
      expectedFood: 'before',
      answerSlots: ['M'],
      answerFood: 'after',
      attempt: 1,
    });
    expect(r).toMatchObject({
      pass: false,
      wrongFields: ['food'],
      outcome: 'retry_once',
      needsHuman: false,
    });
  });

  it('6. tap wrong both attempt 1 -> retry_once with both wrongFields', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'after',
      answerSlots: ['A'],
      answerFood: 'empty',
      attempt: 1,
    });
    expect(r.wrongFields).toEqual(['slots', 'food']);
    expect(r.outcome).toBe('retry_once');
    expect(r.needsHuman).toBe(false);
  });

  it('7. tap wrong attempt 2 -> needs_human', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'after',
      answerSlots: ['M'],
      answerFood: 'after',
      attempt: 2,
    });
    expect(r).toMatchObject({
      pass: false,
      wrongFields: ['slots'],
      outcome: 'needs_human',
      needsHuman: true,
      feedbackMr: MARATHI_TEMPLATES.affirmations.needsHuman,
    });
  });

  it('8. tap wrong attempt 3 -> needs_human', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M'],
      expectedFood: 'with',
      answerSlots: ['N'],
      answerFood: 'after',
      attempt: 3,
    });
    expect(r.outcome).toBe('needs_human');
    expect(r.needsHuman).toBe(true);
  });

  // 9-20: Marathi voice transcripts
  it('9. Marathi canonical morning + night after food -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'after',
      transcript: 'सकाळी आणि रात्री जेवणानंतर',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['M', 'N']);
    expect(r.resolvedFood).toBe('after');
  });

  it('10. Marathi morning empty stomach -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M'],
      expectedFood: 'empty',
      transcript: 'सकाळी रिकाम्या पोटी घ्यायची',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
  });

  it('11. Marathi उपाशीपोटी synonym for empty stomach -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M'],
      expectedFood: 'empty',
      transcript: 'सकाळी उठल्यावर उपाशीपोटी',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
  });

  it('12. Marathi जेवणापूर्वी before food -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'before',
      transcript: 'सकाळी रात्री जेवणापूर्वी',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
  });

  it('13. Marathi जेवणाआधी / जेवायच्या आधी before food -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['A'],
      expectedFood: 'before',
      transcript: 'दुपारी जेवायच्या आधी',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
  });

  it('14. Marathi जेवताना / जेवणासोबत with food -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'A', 'N'],
      expectedFood: 'with',
      transcript: 'सकाळी दुपारी रात्री जेवणासोबत',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
  });

  it('15. Marathi जेवताना synonym for with food -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['N'],
      expectedFood: 'with',
      transcript: 'रात्री जेवताना घ्यायची',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
  });

  it('16. Marathi झोपताना synonym for night -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['N'],
      expectedFood: 'after',
      transcript: 'झोपताना जेवल्यानंतर',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
  });

  it('17. Marathi झोपायच्या आधी is night slot, NOT before food', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['N'],
      expectedFood: 'after',
      transcript: 'झोपायच्या आधी जेवणानंतर',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['N']);
    expect(r.resolvedFood).toBe('after');
  });

  it('18. Marathi झोपायच्या आधी with wrong expected food=before fails food', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['N'],
      expectedFood: 'before',
      transcript: 'झोपायच्या आधी',
      attempt: 1,
    });
    expect(r.pass).toBe(false);
    expect(r.wrongFields).toEqual(['food']);
  });

  it('19. Marathi दोन वेळा / सकाळ संध्याकाळ maps to M+N -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'after',
      transcript: 'दोन वेळा जेवणानंतर',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['M', 'N']);
  });

  it('20. Marathi तीन वेळा / तीनही वेळा maps to M+A+N -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'A', 'N'],
      expectedFood: 'after',
      transcript: 'तीनही वेळा खाल्ल्यावर',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['M', 'A', 'N']);
  });

  // 21-26: NFC normalization and Devanagari digits
  it('21. NFD decomposed Devanagari normalizes via NFC and passes', () => {
    const nfd = 'सकाळी आणि रात्री जेवणानंतर'.normalize('NFD');
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'after',
      transcript: nfd,
      attempt: 1,
    });
    expect(r.pass).toBe(true);
  });

  it('22. Devanagari digit pattern १-०-१ maps to M+N -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'after',
      transcript: '१-०-१ जेवणानंतर',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
  });

  it('23. Devanagari digit pattern १-१-१ maps to M+A+N -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'A', 'N'],
      expectedFood: 'with',
      transcript: '१-१-१ जेवणासोबत',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
  });

  it('24. Devanagari २ वेळा maps to M+N -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'after',
      transcript: '२ वेळा जेवणानंतर',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
  });

  it('25. Devanagari ३ वेळा maps to M+A+N -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'A', 'N'],
      expectedFood: 'before',
      transcript: '३ वेळा जेवणापूर्वी',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
  });

  it('26. ASCII 1-0-0 maps to M -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M'],
      expectedFood: 'empty',
      transcript: '1-0-0 empty stomach',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
  });

  // 27-32: Hinglish / mixed Marathi-English synonyms
  it('27. Hinglish subah shaam khane ke baad -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'after',
      transcript: 'subah shaam khane ke baad',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
  });

  it('28. Hinglish sakali dupari ratri jevananantar -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'A', 'N'],
      expectedFood: 'after',
      transcript: 'sakali dupari ratri jevananantar',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
  });

  it('29. Hinglish subah khali pet -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M'],
      expectedFood: 'empty',
      transcript: 'subah khali pet',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
  });

  it('30. Hinglish raat ko khane se pehle -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['N'],
      expectedFood: 'before',
      transcript: 'raat ko khane se pehle',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
  });

  it('31. Hinglish dopahar khane ke sath -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['A'],
      expectedFood: 'with',
      transcript: 'dopahar khane ke sath',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
  });

  it('32. English twice after food -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'after',
      transcript: 'twice daily after food',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
  });

  // 33-44: Negation, contradiction, uncertainty, missing fields
  it('33. negated wrong slot + positive correct slot ("सकाळी नाही, रात्री जेवणानंतर") -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['N'],
      expectedFood: 'after',
      transcript: 'सकाळी नाही, रात्री जेवणानंतर',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['N']);
  });

  it('34. negated middle slot in comma-separated list ("सकाळी, दुपारी नाही, रात्री जेवणानंतर") -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'after',
      transcript: 'सकाळी, दुपारी नाही, रात्री जेवणानंतर',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['M', 'N']);
  });

  it('35. negated wrong food + positive correct food ("जेवणापूर्वी नाही, जेवणानंतर") -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M'],
      expectedFood: 'after',
      transcript: 'सकाळी जेवणापूर्वी नाही, जेवणानंतर',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedFood).toBe('after');
  });

  it('36. English pre-negation ("not morning, night after food") -> pass for N', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['N'],
      expectedFood: 'after',
      transcript: 'not morning, night after food',
      attempt: 1,
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['N']);
  });

  it('37. negated expected food ("रात्री जेवणानंतर नाही") -> fails food', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['N'],
      expectedFood: 'after',
      transcript: 'रात्री जेवणानंतर नाही',
      attempt: 1,
    });
    expect(r.pass).toBe(false);
    expect(r.wrongFields).toEqual(['food']);
  });

  it('38. negated expected slot ("सकाळी नाही") -> fails slots', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M'],
      expectedFood: 'after',
      transcript: 'सकाळी नाही जेवणानंतर',
      attempt: 1,
    });
    expect(r.pass).toBe(false);
    expect(r.wrongFields).toEqual(['slots']);
  });

  it('39. slot self-contradiction ("सकाळी आणि सकाळी नाही जेवणानंतर") -> rejected', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M'],
      expectedFood: 'after',
      transcript: 'सकाळी आणि सकाळी नाही जेवणानंतर',
      attempt: 1,
    });
    expect(r.pass).toBe(false);
    expect(r.wrongFields).toContain('slots');
    expect(r.confidence).toBeLessThanOrEqual(0.2);
  });

  it('40. food contradiction ("सकाळी जेवणापूर्वी आणि जेवणानंतर") -> rejected', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M'],
      expectedFood: 'after',
      transcript: 'सकाळी जेवणापूर्वी आणि जेवणानंतर',
      attempt: 1,
    });
    expect(r.pass).toBe(false);
    expect(r.wrongFields).toEqual(['food']);
    expect(r.confidence).toBeLessThanOrEqual(0.2);
  });

  it('41. food contradiction empty + after ("सकाळी रिकाम्या पोटी जेवणानंतर") -> rejected', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M'],
      expectedFood: 'empty',
      transcript: 'सकाळी रिकाम्या पोटी जेवणानंतर',
      attempt: 1,
    });
    expect(r.pass).toBe(false);
    expect(r.wrongFields).toEqual(['food']);
  });

  it('42. once-phrase + two slots contradiction ("एकदा सकाळी रात्री जेवणानंतर") -> rejected', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'after',
      transcript: 'एकदा सकाळी रात्री जेवणानंतर',
      attempt: 1,
    });
    expect(r.pass).toBe(false);
    expect(r.wrongFields).toContain('slots');
  });

  it('43. uncertainty ("माहित नाही") on attempt 1 -> retry_once, low confidence', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M'],
      expectedFood: 'after',
      transcript: 'मला माहित नाही',
      attempt: 1,
    });
    expect(r).toMatchObject({
      pass: false,
      wrongFields: ['slots', 'food'],
      outcome: 'retry_once',
      needsHuman: false,
    });
    expect(r.confidence).toBeLessThanOrEqual(0.2);
  });

  it('44. uncertainty ("आठवत नाही") on attempt 2 -> needs_human', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M'],
      expectedFood: 'after',
      transcript: 'सकाळी पण नक्की आठवत नाही',
      attempt: 2,
    });
    expect(r).toMatchObject({
      pass: false,
      outcome: 'needs_human',
      needsHuman: true,
    });
  });

  it('45. missing food in transcript ("सकाळी आणि रात्री") -> fails food only', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'after',
      transcript: 'सकाळी आणि रात्री',
      attempt: 1,
    });
    expect(r).toMatchObject({
      pass: false,
      wrongFields: ['food'],
      confidence: 0.5,
      outcome: 'retry_once',
    });
  });

  it('46. missing slots in transcript ("जेवणानंतर") -> fails slots only', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'after',
      transcript: 'जेवणानंतर',
      attempt: 1,
    });
    expect(r).toMatchObject({
      pass: false,
      wrongFields: ['slots'],
      confidence: 0.5,
      outcome: 'retry_once',
    });
  });

  it('47. empty transcript -> fails both with confidence 0', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M'],
      expectedFood: 'after',
      transcript: '   ',
      attempt: 1,
    });
    expect(r).toMatchObject({
      pass: false,
      wrongFields: ['slots', 'food'],
      confidence: 0,
      outcome: 'retry_once',
    });
  });

  it('48. voice transcript still parsed if answerSlots is empty array alongside transcript', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'after',
      answerSlots: [],
      answerFood: null,
      transcript: 'सकाळी आणि रात्री जेवणानंतर',
      attempt: 2,
    });
    expect(r.pass).toBe(true);
    expect(r.outcome).toBe('pass_after_replay');
  });

  // 49-59: Hindi teach-back transcripts
  it('49. Hindi morning + night after food -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'after',
      transcript: 'सुबह और रात खाने के बाद',
      attempt: 1,
      lang: 'hi-IN',
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['M', 'N']);
    expect(r.resolvedFood).toBe('after');
    expect(r.feedbackMr).toBe(HINDI_TEMPLATES.affirmations.pass);
  });

  it('50. Hindi morning + evening before food -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'before',
      transcript: 'सुबह शाम खाने से पहले',
      attempt: 1,
      lang: 'hi-IN',
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['M', 'N']);
    expect(r.resolvedFood).toBe('before');
  });

  it('51. Hindi morning + afternoon + night with food -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'A', 'N'],
      expectedFood: 'with',
      transcript: 'सुबह दोपहर रात खाने के साथ',
      attempt: 1,
      lang: 'hi-IN',
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['M', 'A', 'N']);
    expect(r.resolvedFood).toBe('with');
  });

  it('52. Hindi morning empty stomach -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M'],
      expectedFood: 'empty',
      transcript: 'सुबह खाली पेट लेना है',
      attempt: 1,
      lang: 'hi-IN',
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['M']);
    expect(r.resolvedFood).toBe('empty');
  });

  it('53. Hindi afternoon after food -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['A'],
      expectedFood: 'after',
      transcript: 'दोपहर को खाना खाने के बाद',
      attempt: 1,
      lang: 'hi-IN',
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['A']);
    expect(r.resolvedFood).toBe('after');
  });

  it('54. Hindi रात सोने से पहले after food -> night slot + after food', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['N'],
      expectedFood: 'after',
      transcript: 'सोने से पहले खाने के बाद',
      attempt: 1,
      lang: 'hi-IN',
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['N']);
    expect(r.resolvedFood).toBe('after');
  });

  it('55. Hindi तीनों समय (3 times) with Devanagari digits -> M+A+N', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'A', 'N'],
      expectedFood: 'after',
      transcript: 'दिन में ३ बार खाने के बाद',
      attempt: 1,
      lang: 'hi-IN',
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['M', 'A', 'N']);
  });

  it('56. Hindi दोनों समय (2 times) -> M+N', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'before',
      transcript: 'दोनों समय खाने से पहले',
      attempt: 1,
      lang: 'hi-IN',
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['M', 'N']);
  });

  it('57. Hindi clause negation ("सुबह, दोपहर में नहीं, रात को खाने के बाद") -> M+N', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'after',
      transcript: 'सुबह, दोपहर में नहीं, रात को खाने के बाद',
      attempt: 1,
      lang: 'hi-IN',
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['M', 'N']);
  });

  it('58. Hindi uncertainty ("पता नहीं") on attempt 1 -> retry_once with Hindi affirmation', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M'],
      expectedFood: 'after',
      transcript: 'मुझे पता नहीं',
      attempt: 1,
      lang: 'hi-IN',
    });
    expect(r.pass).toBe(false);
    expect(r.outcome).toBe('retry_once');
    expect(r.feedbackMr).toBe(HINDI_TEMPLATES.affirmations.retryOnce);
  });

  it('59. Hindi NFD decomposed script normalizes and passes', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'after',
      transcript: 'सुबह और शाम खाने के बाद'.normalize('NFD'),
      attempt: 1,
      lang: 'hi-IN',
    });
    expect(r.pass).toBe(true);
  });

  // 60-70: English teach-back transcripts
  it('60. English morning and night after food -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'N'],
      expectedFood: 'after',
      transcript: 'morning and night after food',
      attempt: 1,
      lang: 'en-IN',
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['M', 'N']);
    expect(r.resolvedFood).toBe('after');
    expect(r.feedbackMr).toBe(ENGLISH_TEMPLATES.affirmations.pass);
  });

  it('61. English morning afternoon and night before food -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'A', 'N'],
      expectedFood: 'before',
      transcript: 'morning, afternoon and night before food',
      attempt: 1,
      lang: 'en-IN',
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['M', 'A', 'N']);
    expect(r.resolvedFood).toBe('before');
  });

  it('62. English in the morning on an empty stomach -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M'],
      expectedFood: 'empty',
      transcript: 'in the morning on an empty stomach',
      attempt: 1,
      lang: 'en-IN',
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['M']);
    expect(r.resolvedFood).toBe('empty');
  });

  it('63. English in the afternoon with food -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['A'],
      expectedFood: 'with',
      transcript: 'in the afternoon with food',
      attempt: 1,
      lang: 'en-IN',
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['A']);
    expect(r.resolvedFood).toBe('with');
  });

  it('64. English at night before bed after food -> night slot + after food', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['N'],
      expectedFood: 'after',
      transcript: 'before bed after food',
      attempt: 1,
      lang: 'en-IN',
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['N']);
    expect(r.resolvedFood).toBe('after');
  });

  it('65. English three times a day before meals -> M+A+N + before', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M', 'A', 'N'],
      expectedFood: 'before',
      transcript: 'three times a day before meals',
      attempt: 1,
      lang: 'en-IN',
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['M', 'A', 'N']);
    expect(r.resolvedFood).toBe('before');
  });

  it('66. English pre-negation ("not in the morning, at night after food") -> N + after', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['N'],
      expectedFood: 'after',
      transcript: 'not in the morning, at night after food',
      attempt: 1,
      lang: 'en-IN',
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['N']);
  });

  it('67. English slot contrast ("night not morning after food") -> N + after', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['N'],
      expectedFood: 'after',
      transcript: 'night not morning after food',
      attempt: 1,
      lang: 'en-IN',
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedSlots).toEqual(['N']);
    expect(r.resolvedFood).toBe('after');
  });

  it('68. English uncertainty ("cannot remember" / "can\'t remember") on attempt 2 -> needs_human', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M'],
      expectedFood: 'after',
      transcript: "I can't remember",
      attempt: 2,
      lang: 'en-IN',
    });
    expect(r.pass).toBe(false);
    expect(r.outcome).toBe('needs_human');
    expect(r.needsHuman).toBe(true);
    expect(r.confidence).toBeLessThanOrEqual(0.2);
    expect(r.feedbackMr).toBe(ENGLISH_TEMPLATES.affirmations.needsHuman);
  });

  it('69. English food contradiction ("before food and after food") -> rejected', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M'],
      expectedFood: 'after',
      transcript: 'morning before food and after food',
      attempt: 1,
      lang: 'en-IN',
    });
    expect(r.pass).toBe(false);
    expect(r.wrongFields).toEqual(['food']);
    expect(r.confidence).toBeLessThanOrEqual(0.2);
  });

  it('70. English without food maps to empty stomach -> pass', () => {
    const r = scoreTeachbackAnswer({
      expectedSlots: ['M'],
      expectedFood: 'empty',
      transcript: 'morning without food',
      attempt: 1,
      lang: 'en-IN',
    });
    expect(r.pass).toBe(true);
    expect(r.resolvedFood).toBe('empty');
  });
});

describe('multilingual composer snapshots (hi-IN and en-IN)', () => {
  const multilingualCases: Array<{
    label: string;
    lang: LangCode;
    drugName: string;
    form: MedForm;
    slots: SlotCode[];
    food: FoodRelation;
    days: number | null;
    prn?: boolean;
    expected: string;
  }> = [
    {
      label: 'hi-IN tablet M+N after food 5 days',
      lang: 'hi-IN',
      drugName: 'Paracetamol',
      form: 'tablet',
      slots: ['M', 'N'],
      food: 'after',
      days: 5,
      expected: 'Paracetamol यह गोली सुबह और रात खाने के बाद लें. ५ दिन तक लेनी है.',
    },
    {
      label: 'hi-IN capsule M empty stomach 7 days',
      lang: 'hi-IN',
      drugName: 'Pantoprazole',
      form: 'capsule',
      slots: ['M'],
      food: 'empty',
      days: 7,
      expected: 'Pantoprazole यह कैप्सूल सुबह खाली पेट लें. ७ दिन तक लेनी है.',
    },
    {
      label: 'hi-IN PRN tablet null days',
      lang: 'hi-IN',
      drugName: 'Crocin',
      form: 'tablet',
      slots: [],
      food: 'after',
      days: null,
      prn: true,
      expected: 'Crocin यह गोली जरूरत पड़ने पर खाने के बाद लें.',
    },
    {
      label: 'en-IN tablet M+N after food 5 days',
      lang: 'en-IN',
      drugName: 'Paracetamol',
      form: 'tablet',
      slots: ['M', 'N'],
      food: 'after',
      days: 5,
      expected: 'Take Paracetamol tablet morning and night after food. Continue for 5 days.',
    },
    {
      label: 'en-IN syrup M+A+N with food 3 days',
      lang: 'en-IN',
      drugName: 'Ambroxol',
      form: 'syrup',
      slots: ['M', 'A', 'N'],
      food: 'with',
      days: 3,
      expected: 'Take Ambroxol syrup morning, afternoon and night with food. Continue for 3 days.',
    },
    {
      label: 'en-IN PRN tablet null days',
      lang: 'en-IN',
      drugName: 'Crocin',
      form: 'tablet',
      slots: [],
      food: 'after',
      days: null,
      prn: true,
      expected: 'Take Crocin tablet as needed after food.',
    },
  ];

  for (const tc of multilingualCases) {
    it(tc.label, () => {
      const sentence = composePrescriptionSentence(
        {
          drugName: tc.drugName,
          form: tc.form,
          slots: tc.slots,
          food: tc.food,
          days: tc.days,
          prn: tc.prn,
        },
        tc.lang
      );
      expect(sentence).toBe(tc.expected);
      assertOnlyTemplatePlusDrug(sentence, tc.drugName, tc.lang);
    });
  }

  it('composeTeachbackQuestion & slotsToSunMoonStrip support mr-IN, hi-IN, and en-IN', () => {
    expect(composeTeachbackQuestion({ form: 'tablet' }, 'hi-IN')).toBe('यह गोली आप कब लेंगे?');
    expect(composeTeachbackQuestion({ form: 'tablet' }, 'en-IN')).toBe('When will you take this tablet?');
    expect(slotsToSunMoonStrip(['M'], 'hi-IN')[0]?.labelMr).toBe('सुबह');
    expect(slotsToSunMoonStrip(['M'], 'en-IN')[0]?.labelMr).toBe('morning');
  });
});

describe('detectUrgentFlags (>= 30 positive & benign negative tests across mr/hi/en)', () => {
  const positiveCases: Array<{
    label: string;
    text: string;
    category: UrgentFlagCategory;
    lang: 'mr' | 'hi' | 'en';
  }> = [
    // chest_pain (mr/hi/en)
    { label: '1. mr chest pain', text: 'मला सकाळपासून छातीत दुखत आहे', category: 'chest_pain', lang: 'mr' },
    { label: '2. mr chest heaviness', text: 'छातीत जडपणा जाणवतो आहे', category: 'chest_pain', lang: 'mr' },
    { label: '3. hi chest pain', text: 'मुझे सीने में दर्द हो रहा है', category: 'chest_pain', lang: 'hi' },
    { label: '4. hi chest tightness', text: 'छाती में जकड़न महसूस हो रही है', category: 'chest_pain', lang: 'hi' },
    { label: '5. en chest pain', text: 'I have severe chest pain since morning', category: 'chest_pain', lang: 'en' },
    { label: '6. en chest tightness', text: 'Feeling chest tightness while walking', category: 'chest_pain', lang: 'en' },

    // breathlessness (mr/hi/en)
    { label: '7. mr breathlessness', text: 'मला श्वास घ्यायला त्रास होत आहे', category: 'breathlessness', lang: 'mr' },
    { label: '8. mr cannot breathe', text: 'रात्रीपासून श्वास घेता येत नाही', category: 'breathlessness', lang: 'mr' },
    { label: '9. hi breathlessness', text: 'चलने पर सांस फूल रही है', category: 'breathlessness', lang: 'hi' },
    { label: '10. hi difficulty breathing', text: 'सांस लेने में तकलीफ हो रही है', category: 'breathlessness', lang: 'hi' },
    { label: '11. en shortness of breath', text: 'Having shortness of breath today', category: 'breathlessness', lang: 'en' },
    { label: '12. en cannot breathe', text: "I can't breathe properly when lying down", category: 'breathlessness', lang: 'en' },

    // bleeding (mr/hi/en)
    { label: '13. mr bleeding', text: 'नाकातून रक्त येते आहे', category: 'bleeding', lang: 'mr' },
    { label: '14. mr vomiting blood', text: 'रक्ताची उलटी झाली आहे', category: 'bleeding', lang: 'mr' },
    { label: '15. hi bleeding', text: 'चोट से खून बह रहा है', category: 'bleeding', lang: 'hi' },
    { label: '16. hi blood in stool', text: 'मल में खून आ रहा है', category: 'bleeding', lang: 'hi' },
    { label: '17. en bleeding', text: 'I have heavy bleeding since last night', category: 'bleeding', lang: 'en' },
    { label: '18. en coughing up blood', text: 'Patient is coughing up blood', category: 'bleeding', lang: 'en' },

    // loss_of_consciousness (mr/hi/en)
    { label: '19. mr fainted', text: 'सकाळी बेशुद्ध पडला होता', category: 'loss_of_consciousness', lang: 'mr' },
    { label: '20. hi unconscious', text: 'वह अचानक बेहोश हो गई', category: 'loss_of_consciousness', lang: 'hi' },
    { label: '21. en passed out', text: 'I fainted and passed out for a minute', category: 'loss_of_consciousness', lang: 'en' },

    // severe_pain (mr/hi/en)
    { label: '22. mr severe pain', text: 'पोटात असह्य वेदना होत आहेत', category: 'severe_pain', lang: 'mr' },
    { label: '23. hi severe pain', text: 'पेट में बहुत तेज दर्द हो रहा है', category: 'severe_pain', lang: 'hi' },
    { label: '24. en severe pain', text: 'Having severe pain in my abdomen', category: 'severe_pain', lang: 'en' },

    // self_harm_mention (mr/hi/en)
    { label: '25. mr self harm', text: 'मला जीव द्यावासा वाटतो आहे', category: 'self_harm_mention', lang: 'mr' },
    { label: '26. hi self harm', text: 'मुझे खुदकुशी के ख्याल आ रहे हैं', category: 'self_harm_mention', lang: 'hi' },
    { label: '27. en self harm', text: 'Sometimes I feel I want to hurt myself', category: 'self_harm_mention', lang: 'en' },
  ];

  for (const tc of positiveCases) {
    it(tc.label, () => {
      const flags = detectUrgentFlags(tc.text);
      expect(flags.length).toBeGreaterThanOrEqual(1);
      const matched = flags.find((f) => f.category === tc.category);
      expect(matched).toBeDefined();
      expect(matched?.sourceLang).toBe(tc.lang);
      expect(matched?.reviewStatus).toBe('NEEDS_CLINICAL_REVIEW');
      UrgentFlagSchema.parse(matched);
    });
  }

  const benignNegativeCases: Array<{ label: string; text: string }> = [
    { label: '28. benign mr mild fever and cough', text: 'मला २ दिवसांपासून थोडा ताप आणि खोकला आहे.' },
    { label: '29. negated mr chest pain', text: 'खोकला आहे पण छातीत दुखत नाही.' },
    { label: '30. negated hi chest pain', text: 'बुखार है लेकिन सीने में दर्द नहीं है।' },
    { label: '31. negated en chest pain & breathlessness', text: 'Cough for 3 days, no chest pain and no shortness of breath.' },
    { label: '32. benign mr blood test', text: 'काल रक्त तपासणी केली होती, रिपोर्ट आणला आहे.' },
    { label: '33. benign hi blood test', text: 'सुबह खून की जांच करवाई है।' },
    { label: '34. benign en blood test & blood pressure', text: 'Need a blood test and blood pressure check.' },
    { label: '35. benign mr mild dizziness without fainting', text: 'सकाळपासून थोडं चक्कर येत आहे.' },
    { label: '36. benign en mild pain & chest x-ray', text: 'Mild pain in knee, brought chest x-ray.' },
    { label: '37. benign en kill the pain & deep breath', text: 'Took tablet to kill the pain, can take a deep breath easily.' },
    { label: '38. negated mr self-harm mention', text: 'आत्महत्येचे विचार नाहीत, फक्त झोप येत नाही.' },
  ];

  for (const tc of benignNegativeCases) {
    it(tc.label, () => {
      expect(detectUrgentFlags(tc.text)).toEqual([]);
    });
  }

  it('39. deduplicates multiple mentions of same category while keeping distinct categories', () => {
    const flags = detectUrgentFlags('Chest pain and chest tightness with severe pain and bleeding.');
    expect(flags.map((f) => f.category)).toEqual(['chest_pain', 'bleeding', 'severe_pain']);
  });
});
