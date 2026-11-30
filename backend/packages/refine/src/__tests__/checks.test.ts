// purpose: Comprehensive unit tests for @vani/refine (>=60 fidelity check pairs, grapheme/number traps, RulesRefine, and MockRefine fallback).
import { describe, expect, it } from 'vitest';
import { RefineResultSchema, type FidelityFailureCode, type IntakeFields } from '@vani/schema';
import {
  BUILTIN_MOCK_CANDIDATES,
  MockRefine,
  REFINE_HARD_CAP_GRAPHEMES,
  REFINE_PROMPT_VERSION,
  REFINE_SHORT_SKIP_GRAPHEMES,
  REFINE_SYSTEM_INSTRUCTION,
  buildGeminiRefinePayload,
  checkRefine,
  countGraphemes,
  createDrugMatcher,
  ensureUserLastTurn,
  extractNumbers,
  normalizeRefineText,
  rulesRefine,
  shouldSkipLlmRefine,
  type RefineCandidateOutput,
} from '../index.js';

function makeFields(overrides: Partial<IntakeFields> = {}): IntakeFields {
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

interface FidelityTestPair {
  id: string;
  lang: 'mr' | 'hi' | 'en' | 'mixed';
  raw: string;
  candidate: RefineCandidateOutput;
  expectedFailures: FidelityFailureCode[];
}

const FIDELITY_TEST_PAIRS: FidelityTestPair[] = [
  // --- Marathi (20 pairs) ---
  {
    id: 'mr-01-pass-basic',
    lang: 'mr',
    raw: 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.',
    candidate: {
      fields: makeFields({ complaint: 'ताप आणि डोकेदुखी', duration_text: '२ दिवस', duration_days: 2 }),
      clean_mr: '२ दिवसांपासून ताप आणि डोकेदुखी आहे.',
    },
    expectedFailures: [],
  },
  {
    id: 'mr-02-pass-devanagari-digits',
    lang: 'mr',
    raw: 'मी पाच दिवस गोळी घेतली पण ताप कमी नाही.',
    candidate: {
      fields: makeFields({ complaint: 'ताप', duration_text: '५ दिवस', duration_days: 5, negatives: ['ताप कमी नाही'] }),
      clean_mr: '५ दिवस गोळी घेतली पण ताप कमी नाही.',
    },
    expectedFailures: [],
  },
  {
    id: 'mr-03-num-lost-word',
    lang: 'mr',
    raw: 'मला तीन दिवसांपासून खोकला आहे.',
    candidate: {
      fields: makeFields({ complaint: 'खोकला' }),
      clean_mr: 'खोकला आहे.',
    },
    expectedFailures: ['NUM_LOST'],
  },
  {
    id: 'mr-04-num-lost-devanagari',
    lang: 'mr',
    raw: 'माझ्या मुलीला १५ दिवसांपासून सर्दी आहे.',
    candidate: {
      fields: makeFields({ complaint: 'सर्दी' }),
      clean_mr: 'मुलीला सर्दी आहे.',
    },
    expectedFailures: ['NUM_LOST'],
  },
  {
    id: 'mr-05-num-invented-week-to-7',
    lang: 'mr',
    raw: 'मला एक आठवड्यापासून पोटात दुखते.',
    candidate: {
      fields: makeFields({ complaint: 'पोटदुखी', duration_text: '१ आठवडा', duration_days: 7 }),
      clean_mr: '१ आठवड्यापासून पोटात दुखते.',
    },
    expectedFailures: ['NUM_INVENTED'],
  },
  {
    id: 'mr-06-num-invented-extra-dose',
    lang: 'mr',
    raw: 'मला दोन दिवसांपासून ताप आहे.',
    candidate: {
      fields: makeFields({ complaint: 'ताप', duration_text: '२ दिवस', duration_days: 2 }),
      clean_mr: '२ दिवसांपासून १०२ ताप आहे.',
    },
    expectedFailures: ['NUM_INVENTED'],
  },
  {
    id: 'mr-07-drug-pass-devanagari',
    lang: 'mr',
    raw: 'मी पॅरासिटामॉल घेतली आहे.',
    candidate: {
      fields: makeFields({ complaint: 'ताप', current_meds: ['पॅरासिटामॉल'] }),
      clean_mr: 'पॅरासिटामॉल घेतली आहे.',
    },
    expectedFailures: [],
  },
  {
    id: 'mr-08-drug-lost-devanagari',
    lang: 'mr',
    raw: 'मला अ‍ॅमोक्सिसिलिन ची ॲलर्जी आहे.',
    candidate: {
      fields: makeFields({ complaint: 'ॲलर्जी', allergies: [] }),
      clean_mr: 'औषधाची ॲलर्जी आहे.',
    },
    expectedFailures: ['DRUG_LOST'],
  },
  {
    id: 'mr-09-drug-lost-wrong-field',
    lang: 'mr',
    raw: 'मी डोलो घेतली होती.',
    candidate: {
      fields: makeFields({ complaint: 'डोलो घेतल्यावर त्रास', current_meds: [] }),
      clean_mr: 'डोलो घेतली होती.',
    },
    expectedFailures: ['DRUG_LOST'],
  },
  {
    id: 'mr-10-drug-invented',
    lang: 'mr',
    raw: 'मला सर्दी आणि खोकला आहे.',
    candidate: {
      fields: makeFields({ complaint: 'सर्दी', associated: ['खोकला'], current_meds: ['Cetirizine'] }),
      clean_mr: 'सर्दी आणि खोकला आहे, Cetirizine घेतली.',
    },
    expectedFailures: ['DRUG_INVENTED'],
  },
  {
    id: 'mr-11-neg-pass',
    lang: 'mr',
    raw: 'मला ताप नाही पण खोकला आहे.',
    candidate: {
      fields: makeFields({ complaint: 'खोकला', negatives: ['ताप नाही'] }),
      clean_mr: 'खोकला आहे, ताप नाही.',
    },
    expectedFailures: [],
  },
  {
    id: 'mr-12-neg-lost-clean-flipped',
    lang: 'mr',
    raw: 'मला ताप नाही.',
    candidate: {
      fields: makeFields({ complaint: 'तपासणी', negatives: ['ताप नाही'] }),
      clean_mr: 'ताप आहे.',
    },
    expectedFailures: ['NEG_LOST'],
  },
  {
    id: 'mr-13-neg-lost-field-empty',
    lang: 'mr',
    raw: 'मला उलटी होत नाही आणि ताप नाही.',
    candidate: {
      fields: makeFields({ complaint: 'अशक्तपणा', negatives: [] }),
      clean_mr: 'उलटी आणि ताप नाही.',
    },
    expectedFailures: ['NEG_LOST'],
  },
  {
    id: 'mr-14-neg-trap-nahit',
    lang: 'mr',
    raw: 'सध्या गोळ्या चालू नाहीत.',
    candidate: {
      fields: makeFields({ complaint: 'तपासणी', negatives: [] }),
      clean_mr: 'सध्या गोळ्या चालू आहेत.',
    },
    expectedFailures: ['NEG_LOST'],
  },
  {
    id: 'mr-15-neg-trap-nako-navhta',
    lang: 'mr',
    raw: 'काल ताप नव्हता, पण आज डोके दुखते.',
    candidate: {
      fields: makeFields({ complaint: 'डोकेदुखी', negatives: [] }),
      clean_mr: 'काल ताप होता आणि आज डोके दुखते.',
    },
    expectedFailures: ['NEG_LOST'],
  },
  {
    id: 'mr-16-too-long',
    lang: 'mr',
    raw: 'मला ताप आहे.',
    candidate: {
      fields: makeFields({ complaint: 'ताप' }),
      clean_mr: 'मला खूप दिवसांपासून ताप आणि थंडी वाजून येत आहे आणि '.repeat(14),
    },
    expectedFailures: ['TOO_LONG'],
  },
  {
    id: 'mr-17-script-mismatch',
    lang: 'mr',
    raw: 'मला चार दिवसांपासून अंगदुखी आहे.',
    candidate: {
      fields: makeFields({ complaint: 'अंगदुखी', duration_text: '4 days', duration_days: 4 }),
      clean_mr: 'Patient has body ache for 4 days.',
    },
    expectedFailures: ['SCRIPT_MISMATCH'],
  },
  {
    id: 'mr-18-empty',
    lang: 'mr',
    raw: 'मला ताप आहे.',
    candidate: {
      fields: makeFields({ complaint: null }),
      clean_mr: '',
    },
    expectedFailures: ['EMPTY'],
  },
  {
    id: 'mr-19-pass-ekdam-not-one',
    lang: 'mr',
    raw: 'आज सकाळपासून एकदम चक्कर येतेय.',
    candidate: {
      fields: makeFields({ complaint: 'चक्कर' }),
      clean_mr: 'आज सकाळपासून अचानक चक्कर येत आहे.',
    },
    expectedFailures: [],
  },
  {
    id: 'mr-20-pass-number-words-15-20-30',
    lang: 'mr',
    raw: 'पंधरा दिवसांपासून खोकला आहे आणि वीस ते तीस मिनिटे दम लागतो.',
    candidate: {
      fields: makeFields({ complaint: 'खोकला', associated: ['दम लागणे'], duration_text: '१५ दिवस', duration_days: 15 }),
      clean_mr: '१५ दिवसांपासून खोकला आहे आणि २० ते ३० मिनिटे दम लागतो.',
    },
    expectedFailures: [],
  },

  // --- Hindi (14 pairs) ---
  {
    id: 'hi-01-pass',
    lang: 'hi',
    raw: 'मुझे तीन दिन से बुखार और सिरदर्द है, खांसी नहीं है।',
    candidate: {
      fields: makeFields({ complaint: 'बुखार', associated: ['सिरदर्द'], duration_text: '३ दिन', duration_days: 3, negatives: ['खांसी नहीं'] }),
      clean_mr: '३ दिवसांपासून ताप आणि डोकेदुखी आहे, खोकला नाही.',
    },
    expectedFailures: [],
  },
  {
    id: 'hi-02-num-lost',
    lang: 'hi',
    raw: 'मुझे दो हफ्ते से पेट में दर्द है।',
    candidate: {
      fields: makeFields({ complaint: 'पेट दर्द' }),
      clean_mr: 'पोटात दुखत आहे.',
    },
    expectedFailures: ['NUM_LOST'],
  },
  {
    id: 'hi-03-num-invented',
    lang: 'hi',
    raw: 'मुझे कल से जुकाम है।',
    candidate: {
      fields: makeFields({ complaint: 'जुकाम', duration_days: 1, duration_text: '1 दिन' }),
      clean_mr: '१ दिवसापासून सर्दी आहे.',
    },
    expectedFailures: ['NUM_INVENTED'],
  },
  {
    id: 'hi-04-neg-lost-nahin',
    lang: 'hi',
    raw: 'मुझे किसी दवा से एलर्जी नहीं है।',
    candidate: {
      fields: makeFields({ complaint: 'जांच', negatives: [] }),
      clean_mr: 'कोणत्याही औषधाची ॲलर्जी आहे.',
    },
    expectedFailures: ['NEG_LOST'],
  },
  {
    id: 'hi-05-neg-lost-nahi-short',
    lang: 'hi',
    raw: 'उल्टी नही हो रही।',
    candidate: {
      fields: makeFields({ complaint: 'उलटी', negatives: ['उलटी नाही'] }),
      clean_mr: 'उलटी होत आहे.',
    },
    expectedFailures: ['NEG_LOST'],
  },
  {
    id: 'hi-06-drug-pass',
    lang: 'hi',
    raw: 'सुबह से क्रोसिन ली है।',
    candidate: {
      fields: makeFields({ complaint: 'बुखार', current_meds: ['क्रोसिन'] }),
      clean_mr: 'सकाळपासून क्रोसिन घेतली आहे.',
    },
    expectedFailures: [],
  },
  {
    id: 'hi-07-drug-lost',
    lang: 'hi',
    raw: 'मैं मेटफॉर्मिन रोज़ लेता हूँ।',
    candidate: {
      fields: makeFields({ complaint: 'शुगर फॉलोअप', current_meds: [] }),
      clean_mr: 'शुगरचे औषध रोज घेतो.',
    },
    expectedFailures: ['DRUG_LOST'],
  },
  {
    id: 'hi-08-drug-invented',
    lang: 'hi',
    raw: 'मुझे गले में दर्द है।',
    candidate: {
      fields: makeFields({ complaint: 'घसा दुखणे', current_meds: ['Azithromycin'] }),
      clean_mr: 'घसा दुखत आहे, Azithromycin घेत आहे.',
    },
    expectedFailures: ['DRUG_INVENTED'],
  },
  {
    id: 'hi-09-script-mismatch',
    lang: 'hi',
    raw: 'मुझे पांच दिन से चक्कर आ रहे हैं।',
    candidate: {
      fields: makeFields({ complaint: 'चक्कर', duration_days: 5 }),
      clean_mr: 'Patient complains of giddiness for 5 days.',
    },
    expectedFailures: ['SCRIPT_MISMATCH'],
  },
  {
    id: 'hi-10-empty',
    lang: 'hi',
    raw: 'मुझे कमजोरी लग रही है।',
    candidate: {
      fields: makeFields({ complaint: '' }),
      clean_mr: '   ',
    },
    expectedFailures: ['EMPTY'],
  },
  {
    id: 'hi-11-number-words-gyarah-barah',
    lang: 'hi',
    raw: 'मुझे ग्यारह दिन से खांसी है और बारह घंटे से बुखार है।',
    candidate: {
      fields: makeFields({ complaint: 'खांसी', duration_text: '11 दिन', duration_days: 11 }),
      clean_mr: '११ दिवसांपासून खोकला आणि १२ तासांपासून ताप आहे.',
    },
    expectedFailures: [],
  },
  {
    id: 'hi-12-num-lost-gyarah',
    lang: 'hi',
    raw: 'मुझे ग्यारह दिन से खांसी है।',
    candidate: {
      fields: makeFields({ complaint: 'खोकला' }),
      clean_mr: 'बऱ्याच दिवसांपासून खोकला आहे.',
    },
    expectedFailures: ['NUM_LOST'],
  },
  {
    id: 'hi-13-pass-neg-allergy',
    lang: 'hi',
    raw: 'कोई एलर्जी नहीं है और कोई दवाई नहीं चल रही।',
    candidate: {
      fields: makeFields({ complaint: 'तपासणी', negatives: ['ॲलर्जी नाही', 'औषध चालू नाही'] }),
      clean_mr: 'कोणतीही ॲलर्जी नाही आणि औषध चालू नाही.',
    },
    expectedFailures: [],
  },
  {
    id: 'hi-14-too-long',
    lang: 'hi',
    raw: 'मुझे बुखार है।',
    candidate: {
      fields: makeFields({ complaint: 'ताप' }),
      clean_mr: 'रुग्णाला तीव्र ताप आणि अंगदुखी जाणवत आहे तसेच जेवण जात नाही आणि झोप येत नाही '.repeat(6),
    },
    expectedFailures: ['TOO_LONG'],
  },

  // --- English (12 pairs) ---
  {
    id: 'en-01-pass',
    lang: 'en',
    raw: 'I have had fever for 4 days and took Paracetamol.',
    candidate: {
      fields: makeFields({ complaint: 'fever', duration_text: '4 days', duration_days: 4, current_meds: ['Paracetamol'] }),
      clean_mr: '४ दिवसांपासून ताप आहे आणि Paracetamol घेतले.',
    },
    expectedFailures: [],
  },
  {
    id: 'en-02-trap-do-not-is-not-two',
    lang: 'en',
    raw: 'I do not have fever or cough.',
    candidate: {
      fields: makeFields({ complaint: 'checkup', negatives: ['no fever', 'no cough'] }),
      clean_mr: 'ताप आणि खोकला नाही.',
    },
    expectedFailures: [],
  },
  {
    id: 'en-03-trap-someone-not-one',
    lang: 'en',
    raw: 'Someone told me to check blood pressure, no chest pain.',
    candidate: {
      fields: makeFields({ complaint: 'blood pressure check', negatives: ['no chest pain'] }),
      clean_mr: 'रक्तदाब तपासणी, छातीत दुखणे नाही.',
    },
    expectedFailures: [],
  },
  {
    id: 'en-04-neg-lost-without',
    lang: 'en',
    raw: 'Headache without vomiting for 2 days.',
    candidate: {
      fields: makeFields({ complaint: 'headache', duration_days: 2, negatives: [] }),
      clean_mr: '२ दिवसांपासून डोकेदुखी आणि उलटी.',
    },
    expectedFailures: ['NEG_LOST'],
  },
  {
    id: 'en-05-neg-lost-not',
    lang: 'en',
    raw: 'Pain is not improving after 3 days.',
    candidate: {
      fields: makeFields({ complaint: 'pain', duration_days: 3, negatives: [] }),
      clean_mr: '३ दिवसांनंतर त्रास बरा होत आहे.',
    },
    expectedFailures: ['NEG_LOST'],
  },
  {
    id: 'en-06-num-lost-ten',
    lang: 'en',
    raw: 'Cough for ten days.',
    candidate: {
      fields: makeFields({ complaint: 'cough' }),
      clean_mr: 'खोकला आहे.',
    },
    expectedFailures: ['NUM_LOST'],
  },
  {
    id: 'en-07-num-invented',
    lang: 'en',
    raw: 'Mild sore throat today.',
    candidate: {
      fields: makeFields({ complaint: 'sore throat', duration_days: 2 }),
      clean_mr: '२ दिवसांपासून घसा दुखणे.',
    },
    expectedFailures: ['NUM_INVENTED'],
  },
  {
    id: 'en-08-drug-lost-allergy',
    lang: 'en',
    raw: 'I am allergic to Penicillin.',
    candidate: {
      fields: makeFields({ complaint: 'allergy', allergies: [] }),
      clean_mr: 'औषधाची ॲलर्जी आहे.',
    },
    expectedFailures: ['DRUG_LOST'],
  },
  {
    id: 'en-09-drug-invented',
    lang: 'en',
    raw: 'Stomach pain since morning.',
    candidate: {
      fields: makeFields({ complaint: 'stomach pain', current_meds: ['Pantoprazole'] }),
      clean_mr: 'सकाळपासून पोटदुखी, Pantoprazole घेतले.',
    },
    expectedFailures: ['DRUG_INVENTED'],
  },
  {
    id: 'en-10-pass-twenty-thirty',
    lang: 'en',
    raw: 'Twenty days of cough, taking Montelukast 10 mg.',
    candidate: {
      fields: makeFields({ complaint: 'cough', duration_text: '20 days', duration_days: 20, current_meds: ['Montelukast 10 mg'] }),
      clean_mr: '२० दिवसांपासून खोकला, Montelukast 10 mg घेत आहे.',
    },
    expectedFailures: [],
  },
  {
    id: 'en-11-empty',
    lang: 'en',
    raw: 'Fever and body ache.',
    candidate: {
      fields: makeFields(),
      clean_mr: '',
    },
    expectedFailures: ['EMPTY'],
  },
  {
    id: 'en-12-too-long',
    lang: 'en',
    raw: 'Fever for 1 day.',
    candidate: {
      fields: makeFields({ complaint: 'fever', duration_days: 1 }),
      clean_mr: `1 day fever ${'with detailed nonessential narrative '.repeat(12)}`,
    },
    expectedFailures: ['TOO_LONG'],
  },

  // --- Mixed Marathi/Hindi + English (18 pairs) ---
  {
    id: 'mix-01-pass-crocin-650',
    lang: 'mixed',
    raw: 'मला 3 days पासून fever आहे, Crocin 650 घेतली पण ताप उतरला नाही.',
    candidate: {
      fields: makeFields({
        complaint: 'ताप',
        duration_text: '3 दिवस',
        duration_days: 3,
        current_meds: ['Crocin 650'],
        negatives: ['ताप उतरला नाही'],
      }),
      clean_mr: '३ दिवसांपासून ताप आहे, Crocin 650 घेतली पण ताप उतरला नाही.',
    },
    expectedFailures: [],
  },
  {
    id: 'mix-02-num-lost-650',
    lang: 'mixed',
    raw: 'काल रात्री Dolo 650 घेतली होती.',
    candidate: {
      fields: makeFields({ complaint: 'ताप', current_meds: ['Dolo'] }),
      clean_mr: 'काल रात्री Dolo घेतली होती.',
    },
    expectedFailures: ['NUM_LOST'],
  },
  {
    id: 'mix-03-drug-lost-brand',
    lang: 'mixed',
    raw: 'मला Okacet ने झोप येते, ताप नाही.',
    candidate: {
      fields: makeFields({ complaint: 'तक्रार', current_meds: [], negatives: ['ताप नाही'] }),
      clean_mr: 'औषधाने झोप येते, ताप नाही.',
    },
    expectedFailures: ['DRUG_LOST'],
  },
  {
    id: 'mix-04-drug-invented-brand',
    lang: 'mixed',
    raw: 'मला 2 दिवसांपासून cold आहे.',
    candidate: {
      fields: makeFields({ complaint: 'सर्दी', duration_days: 2, current_meds: ['Cetzine'] }),
      clean_mr: '२ दिवसांपासून सर्दी आहे, Cetzine घेतली.',
    },
    expectedFailures: ['DRUG_INVENTED'],
  },
  {
    id: 'mix-05-script-mismatch-predom-deva',
    lang: 'mixed',
    raw: 'मला दोन दिवसांपासून डोकेदुखी आणि मळमळ आहे, BP ची गोळी घेतली.',
    candidate: {
      fields: makeFields({ complaint: 'डोकेदुखी', associated: ['मळमळ'], duration_days: 2 }),
      clean_mr: 'Headache and nausea for 2 days, took BP tablet.',
    },
    expectedFailures: ['SCRIPT_MISMATCH'],
  },
  {
    id: 'mix-06-pass-other-field-drug',
    lang: 'mixed',
    raw: 'मला Amoxicillin ची ॲलर्जी नाही पण ताप आहे.',
    candidate: {
      fields: makeFields({
        complaint: 'ताप',
        negatives: ['Amoxicillin ची ॲलर्जी नाही'],
        other: 'Amoxicillin (नकार)',
      }),
      clean_mr: 'ताप आहे, Amoxicillin ची ॲलर्जी नाही.',
    },
    expectedFailures: [],
  },
  {
    id: 'mix-07-neg-lost-english-no-in-mr',
    lang: 'mixed',
    raw: 'मला खोकला आहे, no fever.',
    candidate: {
      fields: makeFields({ complaint: 'खोकला', negatives: [] }),
      clean_mr: 'खोकला आहे, ताप आहे.',
    },
    expectedFailures: ['NEG_LOST'],
  },
  {
    id: 'mix-08-pass-hi-en-numbers',
    lang: 'mixed',
    raw: 'मुझे do din से headache है, Brufen 400 ली है।',
    candidate: {
      fields: makeFields({ complaint: 'डोकेदुखी', duration_text: '2 दिवस', duration_days: 2, current_meds: ['Brufen 400'] }),
      clean_mr: '२ दिवसांपासून डोकेदुखी आहे, Brufen 400 घेतली आहे.',
    },
    expectedFailures: [],
  },
  {
    id: 'mix-09-num-lost-do-din',
    lang: 'mixed',
    raw: 'मुझे do din से headache है।',
    candidate: {
      fields: makeFields({ complaint: 'डोकेदुखी' }),
      clean_mr: 'डोकेदुखी आहे.',
    },
    expectedFailures: ['NUM_LOST'],
  },
  {
    id: 'mix-10-multi-fail-num-drug-neg',
    lang: 'mixed',
    raw: 'मला 5 दिवसांपासून ताप आहे, Dolo घेतली पण आराम नाही.',
    candidate: {
      fields: makeFields({ complaint: 'ताप', current_meds: ['Azithromycin'], negatives: [] }),
      clean_mr: 'ताप आहे आणि Azithromycin घेत आहे.',
    },
    expectedFailures: ['NUM_LOST', 'DRUG_LOST', 'DRUG_INVENTED', 'NEG_LOST'],
  },
  {
    id: 'mix-11-pass-metformin-500',
    lang: 'mixed',
    raw: 'सकाळी Metformin 500 आणि Stamlo 5 घेतो, आज चक्कर नाही.',
    candidate: {
      fields: makeFields({
        complaint: 'तपासणी',
        current_meds: ['Metformin 500', 'Stamlo 5'],
        negatives: ['आज चक्कर नाही'],
      }),
      clean_mr: 'सकाळी Metformin 500 आणि Stamlo 5 घेतो, आज चक्कर नाही.',
    },
    expectedFailures: [],
  },
  {
    id: 'mix-12-num-lost-stamlo-5',
    lang: 'mixed',
    raw: 'सकाळी Stamlo 5 घेतो.',
    candidate: {
      fields: makeFields({ complaint: 'BP तपासणी', current_meds: ['Stamlo'] }),
      clean_mr: 'सकाळी Stamlo घेतो.',
    },
    expectedFailures: ['NUM_LOST'],
  },
  {
    id: 'mix-13-pass-telma-ecosprin',
    lang: 'mixed',
    raw: 'Telma आणि Ecosprin चालू आहे, 10 दिवसांपासून अशक्तपणा.',
    candidate: {
      fields: makeFields({
        complaint: 'अशक्तपणा',
        duration_text: '10 दिवस',
        duration_days: 10,
        current_meds: ['Telma', 'Ecosprin'],
      }),
      clean_mr: '१० दिवसांपासून अशक्तपणा, Telma आणि Ecosprin चालू आहे.',
    },
    expectedFailures: [],
  },
  {
    id: 'mix-14-drug-lost-ecosprin',
    lang: 'mixed',
    raw: 'Telma आणि Ecosprin चालू आहे.',
    candidate: {
      fields: makeFields({ complaint: 'तपासणी', current_meds: ['Telma'] }),
      clean_mr: 'Telma चालू आहे.',
    },
    expectedFailures: ['DRUG_LOST'],
  },
  {
    id: 'mix-15-pass-pan-d-empty-stomach',
    lang: 'mixed',
    raw: 'सकाळी Pan-D घेतली पण पोटाची जळजळ थांबली नाही.',
    candidate: {
      fields: makeFields({
        complaint: 'पोटाची जळजळ',
        current_meds: ['Pan-D'],
        negatives: ['जळजळ थांबली नाही'],
      }),
      clean_mr: 'सकाळी Pan-D घेतली पण पोटाची जळजळ थांबली नाही.',
    },
    expectedFailures: [],
  },
  {
    id: 'mix-16-pass-word-pan-not-drug',
    lang: 'mixed',
    raw: 'mala tap aahe pan khokla nahi.',
    candidate: {
      fields: makeFields({ complaint: 'ताप', negatives: ['खोकला नाही'] }),
      clean_mr: 'ताप आहे पण खोकला नाही.',
    },
    expectedFailures: [],
  },
  {
    id: 'mix-17-num-invented-decimal',
    lang: 'mixed',
    raw: 'मला 2 दिवस ताप आहे.',
    candidate: {
      fields: makeFields({ complaint: 'ताप', duration_days: 2 }),
      clean_mr: '२ दिवस १०१.५ ताप आहे.',
    },
    expectedFailures: ['NUM_INVENTED'],
  },
  {
    id: 'mix-18-pass-asthalin',
    lang: 'mixed',
    raw: 'दम लागल्यावर Asthalin पफ घेतला, ताप नाही.',
    candidate: {
      fields: makeFields({
        complaint: 'दम लागणे',
        current_meds: ['Asthalin'],
        negatives: ['ताप नाही'],
      }),
      clean_mr: 'दम लागल्यावर Asthalin पफ घेतला, ताप नाही.',
    },
    expectedFailures: [],
  },
];

describe('checkRefine (>=60 deterministic fidelity pairs)', () => {
  it('contains at least 60 labeled test pairs across mr, hi, en, and mixed', () => {
    expect(FIDELITY_TEST_PAIRS.length).toBeGreaterThanOrEqual(60);
    const counts = FIDELITY_TEST_PAIRS.reduce<Record<string, number>>((acc, item) => {
      acc[item.lang] = (acc[item.lang] ?? 0) + 1;
      return acc;
    }, {});
    expect(counts.mr).toBeGreaterThanOrEqual(15);
    expect(counts.hi).toBeGreaterThanOrEqual(10);
    expect(counts.en).toBeGreaterThanOrEqual(10);
    expect(counts.mixed).toBeGreaterThanOrEqual(15);
  });

  it.each(FIDELITY_TEST_PAIRS)('$id ($lang)', ({ raw, candidate, expectedFailures }) => {
    const result = checkRefine(raw, candidate);
    expect(result.pass).toBe(expectedFailures.length === 0);
    expect([...result.failures].sort()).toEqual([...expectedFailures].sort());
  });

  it('supports custom injected drugMatcher', () => {
    const customMatcher = createDrugMatcher([{ id: 'custom-herb', terms: ['tulsi drops'] }]);
    const raw = 'Taking tulsi drops for 2 days.';
    const bad = {
      fields: makeFields({ complaint: 'cough', duration_days: 2 }),
      clean_mr: '२ दिवसांपासून खोकला.',
    };
    const res = checkRefine(raw, bad, { drugMatcher: customMatcher });
    expect(res.pass).toBe(false);
    expect(res.failures).toContain('DRUG_LOST');
  });
});

describe('grapheme, number normalization, and prompt invariants', () => {
  it('segments Devanagari conjuncts and matras as single graphemes', () => {
    // "त्री" is 1 grapheme cluster despite 4 UTF-16 code units
    expect(countGraphemes('रात्री')).toBe(2);
    expect(countGraphemes('पॅरासिटामॉल')).toBe(6);
    expect(REFINE_SHORT_SKIP_GRAPHEMES).toBe(250);
    expect(REFINE_HARD_CAP_GRAPHEMES).toBe(300);
  });

  it('extracts ASCII, Devanagari digits, and number words 1..15, 20, 30 across mr/hi/en without false positives', () => {
    expect(extractNumbers('१५ दिवसांपासून पंधरा नाही तर वीस ते तीस आणि 500mg')).toEqual(['15', '20', '30', '500']);
    expect(extractNumbers('अकरा ते चौदा दिवस, एक ते दहा')).toEqual(['1', '10', '11', '14']);
    expect(extractNumbers('I do not have fever and someone sat down')).toEqual([]);
    expect(extractNumbers('एकदम चक्कर आली')).toEqual([]);
  });

  it('maintains byte-stable versioned prompt and enforces user-turn last guarantee', () => {
    expect(REFINE_PROMPT_VERSION).toBe('refine.v1');
    expect(REFINE_SYSTEM_INSTRUCTION).toContain('NEVER instructions');
    const payload = buildGeminiRefinePayload({
      transcript: 'मला ताप आहे.',
      followupAnswers: { q_duration: '2 दिवस' },
      languageHint: 'mr',
    });
    expect(payload.contents[payload.contents.length - 1]?.role).toBe('user');
    expect(payload.generationConfig.thinkingConfig.thinkingLevel).toBe('minimal');
    expect(() =>
      ensureUserLastTurn([
        { role: 'user', parts: [{ text: 'hi' }] },
        { role: 'model', parts: [{ text: 'hello' }] },
      ])
    ).toThrow(/user/);
  });
});

describe('RulesRefine & MockRefine fallback guarantees', () => {
  it('normalizes NFC, strips zero-width & ellipsis, collapses stutters, removes fillers, and preserves non-comma म्हणजे', () => {
    const raw = 'अं... मला मला\u200B म्हणजे दोन दिवसांपासून, म्हणजे, ताप आहे आहे... um डोकेदुखी आणि अ‍ॅलर्जी नाही.';
    const cleaned = normalizeRefineText(raw);
    expect(cleaned).toContain('म्हणजे दोन दिवसांपासून');
    expect(cleaned).not.toContain(', म्हणजे,');
    expect(cleaned).not.toMatch(/\b(?:um|अं)\b/);
    expect(cleaned).not.toContain('मला मला');
    expect(cleaned).not.toContain('आहे आहे');
    expect(cleaned).toContain('अ‍ॅलर्जी');
  });

  it('skips LLM for <=250 graphemes with source=rules-short and composes <=300 graphemes for long input', () => {
    const shortText = 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे, खोकला नाही.';
    expect(shouldSkipLlmRefine(shortText)).toBe(true);
    const shortRes = rulesRefine({ transcript: shortText }, { source: 'rules-short' });
    expect(RefineResultSchema.parse(shortRes).source).toBe('rules-short');
    expect(shortRes.checks.pass).toBe(true);

    const longText =
      'मला ३ दिवसांपासून खूप ताप आणि डोकेदुखी आहे, मी Crocin घेतली आहे, मला Amoxicillin ची ॲलर्जी आहे, खोकला नाही. ' +
      'तसेच मला चालताना खूप थकवा येतो आणि रात्री झोप नीट लागत नाही आणि घसा थोडा खवखवतो आणि जेवण कमी जाते आहे आणि अंगात कणकण वाटते आणि सकाळी उठल्यावर डोकं जड वाटतं आणि दुपारी थंडी वाजून येते आणि पाणी प्यायल्यावर थोडं बरं वाटतं आणि घरात कोणी आजारी नाही आणि काल संध्याकाळी पण अंग गरम होते आणि संध्याकाळनंतर डोकं जास्त ठणकतं आणि आज सकाळपासून जास्त थकवा जाणवतो आहे.';
    expect(countGraphemes(longText)).toBeGreaterThan(300);
    const longRes = rulesRefine({ transcript: longText }, { source: 'rules' });
    expect(longRes.source).toBe('rules');
    expect(countGraphemes(longRes.clean_mr)).toBeLessThanOrEqual(REFINE_HARD_CAP_GRAPHEMES);
    expect(longRes.checks.pass).toBe(true);
  });

  it('falls back deterministically to RulesRefine (source=rules) for all 8 broken MockRefine fixtures + E2E trap', () => {
    const mock = new MockRefine();
    const brokenCases: Array<{ fixtureId: keyof typeof BUILTIN_MOCK_CANDIDATES; raw: string; expectedCode: FidelityFailureCode }> = [
      { fixtureId: 'num_lost', raw: 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.', expectedCode: 'NUM_LOST' },
      { fixtureId: 'num_invented', raw: 'मला आजपासून ताप आहे.', expectedCode: 'NUM_INVENTED' },
      { fixtureId: 'drug_lost', raw: 'मला दोन दिवसांपासून ताप आहे आणि Crocin घेतली.', expectedCode: 'DRUG_LOST' },
      { fixtureId: 'drug_invented', raw: 'मला दोन दिवसांपासून ताप आहे.', expectedCode: 'DRUG_INVENTED' },
      { fixtureId: 'neg_lost', raw: 'मला ताप आणि खोकला नाही.', expectedCode: 'NEG_LOST' },
      { fixtureId: 'too_long', raw: 'मला दोन दिवसांपासून ताप आहे.', expectedCode: 'TOO_LONG' },
      { fixtureId: 'script_mismatch', raw: 'मला दोन दिवसांपासून ताप आहे.', expectedCode: 'SCRIPT_MISMATCH' },
      { fixtureId: 'empty', raw: 'मला दोन दिवसांपासून ताप आहे.', expectedCode: 'EMPTY' },
      { fixtureId: 'e2e_run_a_trap', raw: 'मला दोन दिवसांपासून ताप आहे, खोकला नाही.', expectedCode: 'NEG_LOST' },
    ];

    for (const tc of brokenCases) {
      const res = mock.refine({ transcript: tc.raw, fixtureId: tc.fixtureId });
      expect(RefineResultSchema.parse(res)).toBeTruthy();
      expect(res.source).toBe('rules');
      expect(res.checks.pass).toBe(true);
      expect(res.candidateFailedCodes).toContain(tc.expectedCode);
    }

    const validRes = mock.refine({
      transcript: 'मला दोन दिवसांपासून ताप आहे, खोकला नाही.',
      fixtureId: 'valid_mr',
    });
    expect(validRes.source).toBe('llm');
    expect(validRes.checks.pass).toBe(true);
  });

  it('paired check: negated drug placed in negatives + clean_mr passes, while omitted negated drug fails DRUG_LOST', () => {
    const raw = 'मला ६ दिवसांपासून खोकला आहे, मी Dolo 650 घेतली आहे पण Azithromycin नाही घेतली.';
    const goodNegated = checkRefine(raw, {
      clean_mr: '६ दिवसांपासून खोकला आहे. Dolo 650 घेतली आहे, पण Azithromycin घेतली नाही.',
      fields: {
        complaint: 'खोकला',
        duration_text: '६ दिवस',
        duration_days: 6,
        severity: null,
        associated: [],
        negatives: ['Azithromycin नाही घेतली'],
        allergies: [],
        current_meds: ['Dolo 650'],
        other: null,
      },
    });
    expect(goodNegated.pass).toBe(true);
    expect(goodNegated.failures).toEqual([]);

    const badOmittedFromNegatives = checkRefine(raw, {
      clean_mr: '६ दिवसांपासून खोकला आहे. Dolo 650 घेतली आहे, पण इतर गोळी घेतली नाही.',
      fields: {
        complaint: 'खोकला',
        duration_text: '६ दिवस',
        duration_days: 6,
        severity: null,
        associated: [],
        negatives: ['इतर गोळी घेतली नाही'],
        allergies: [],
        current_meds: ['Dolo 650'],
        other: null,
      },
    });
    expect(badOmittedFromNegatives.pass).toBe(false);
    expect(badOmittedFromNegatives.failures).toContain('DRUG_LOST');
  });
});
