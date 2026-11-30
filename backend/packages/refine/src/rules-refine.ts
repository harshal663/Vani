// purpose: Deterministic NFC, stutter/filler cleanup (NEEDS_NATIVE_REVIEW), field extraction, and <=300-grapheme fallback refiner.
import type { IntakeFields, RefineResult, RefineSource, ShortLangCode } from '@vani/schema';
import {
  checkRefine,
  DEFAULT_DRUG_MATCHER,
  hasNegationMarker,
  type DrugMatcher,
} from './checks.js';
import {
  countGraphemes,
  extractNumbers,
  normalizeDevanagariDigits,
  REFINE_HARD_CAP_GRAPHEMES,
  REFINE_SHORT_SKIP_GRAPHEMES,
  truncateGraphemes,
} from './grapheme.js';
import { REFINE_PROMPT_VERSION } from './prompt.js';

/**
 * NEEDS_NATIVE_REVIEW: Conservative speech filler list across mr/hi/en.
 * "म्हणजे" is intentionally excluded unless comma-delimited.
 */
export const CONSERVATIVE_FILLER_LIST = {
  reviewStatus: 'NEEDS_NATIVE_REVIEW' as const,
  mr: ['अं', 'अह', 'ऊं'],
  hi: ['उम्म', 'अं'],
  en: ['um', 'uh', 'you know'],
  commaDelimitedMr: ['म्हणजे'],
} as const;

const PRESERVED_REDUPLICATIVES = new Set([
  'कधी कधी',
  'थोडं थोडं',
  'थोड थोड',
  'हळू हळू',
  'गरम गरम',
  'लवकर लवकर',
  'वेग वेगळं',
  'बार बार',
  'धीरे धीरे',
  'थोडा थोडा',
  'कभी कभी',
]);

const WORD_NUMBER_VALUES: Record<string, number> = {
  one: 1, ek: 1, एक: 1,
  two: 2, don: 2, donhi: 2, दोन: 2, दोन्ही: 2, दो: 2, do: 2,
  three: 3, teen: 3, तीन: 3,
  four: 4, chaar: 4, char: 4, चार: 4,
  five: 5, panch: 5, paach: 5, पाच: 5, पाँच: 5, पांच: 5,
  six: 6, saha: 6, chhe: 6, chhah: 6, सहा: 6, छह: 6, छे: 6,
  seven: 7, saat: 7, सात: 7,
  eight: 8, aath: 8, आठ: 8,
  nine: 9, nau: 9, नऊ: 9, नौ: 9,
  ten: 10, daha: 10, das: 10, दहा: 10, दस: 10,
  eleven: 11, akra: 11, gyarah: 11, अकरा: 11, ग्यारह: 11,
  twelve: 12, bara: 12, barah: 12, बारा: 12, बारह: 12,
  thirteen: 13, tera: 13, terah: 13, तेरा: 13, तेरह: 13,
  fourteen: 14, chauda: 14, chaudah: 14, चौदा: 14, चौदह: 14,
  fifteen: 15, pandhra: 15, pandrah: 15, पंधरा: 15, पंद्रह: 15,
  twenty: 20, vis: 20, vees: 20, bees: 20, वीस: 20, बीस: 20,
  thirty: 30, tis: 30, tees: 30, तीस: 30,
};

const SYMPTOM_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?:^|[\s,.;:!?()\-/|।])(?:ताप|तापाचा|तापाची|बुखार|fever|bukhar)(?=$|[\s,.;:!?()\-/|।])/i, 'ताप'],
  [/(?:^|[\s,.;:!?()\-/|।])(?:डोकेदुखी|डोकं दुखतंय|डोकं दुखते|सिरदर्द|headache|sar dard)(?=$|[\s,.;:!?()\-/|।])/i, 'डोकेदुखी'],
  [/(?:^|[\s,.;:!?()\-/|।])(?:खोकला|खांसी|खाँसी|cough|khansi)(?=$|[\s,.;:!?()\-/|।])/i, 'खोकला'],
  [/(?:^|[\s,.;:!?()\-/|।])(?:सर्दी|नाक वाहते|जुकाम|cold|running nose|sardi)(?=$|[\s,.;:!?()\-/|।])/i, 'सर्दी'],
  [/(?:^|[\s,.;:!?()\-/|।])(?:पोटदुखी|पोट दुखतंय|पोटात दुखते|पेट दर्द|stomach pain|abdominal pain)(?=$|[\s,.;:!?()\-/|।])/i, 'पोटदुखी'],
  [/(?:^|[\s,.;:!?()\-/|।])(?:मळमळ|जी मचलना|nausea)(?=$|[\s,.;:!?()\-/|।])/i, 'मळमळ'],
  [/(?:^|[\s,.;:!?()\-/|।])(?:उलटी|उलट्या|उल्टी|vomiting)(?=$|[\s,.;:!?()\-/|।])/i, 'उलटी'],
  [/(?:^|[\s,.;:!?()\-/|।])(?:अंगदुखी|अंग दुखतंय|बदन दर्द|body ache|bodyache)(?=$|[\s,.;:!?()\-/|।])/i, 'अंगदुखी'],
  [/(?:^|[\s,.;:!?()\-/|।])(?:चक्कर|चक्कर येते|चक्कर आ रहे|dizziness|giddiness|vertigo)(?=$|[\s,.;:!?()\-/|।])/i, 'चक्कर'],
  [/(?:^|[\s,.;:!?()\-/|।])(?:अशक्तपणा|थकवा|कमजोरी|weakness|fatigue)(?=$|[\s,.;:!?()\-/|।])/i, 'अशक्तपणा'],
  [/(?:^|[\s,.;:!?()\-/|।])(?:छातीत दुखणे|छातीत दुखतंय|सीने में दर्द|chest pain)(?=$|[\s,.;:!?()\-/|।])/i, 'छातीत दुखणे'],
  [/(?:^|[\s,.;:!?()\-/|।])(?:दम लागणे|श्वास घ्यायला त्रास|सांस फूलना|breathlessness|shortness of breath)(?=$|[\s,.;:!?()\-/|।])/i, 'दम लागणे'],
  [/(?:^|[\s,.;:!?()\-/|।])(?:घसा दुखणे|घसा खवखवणे|गले में दर्द|sore throat)(?=$|[\s,.;:!?()\-/|।])/i, 'घसा दुखणे'],
  [/(?:^|[\s,.;:!?()\-/|।])(?:जुलाब|दस्त|loose motions?|diarrhea)(?=$|[\s,.;:!?()\-/|।])/i, 'जुलाब'],
];

const SEVERITY_MATCHERS: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?:^|[\s,.;:!?()\-/|।])(?:खूप|तीव्र|भयंकर|जास्त|तेज|बहुत|ज्यादा|severe|high|heavy|bad)(?=$|[\s,.;:!?()\-/|।])/i, 'तीव्र'],
  [/(?:^|[\s,.;:!?()\-/|।])(?:मध्यम|moderate)(?=$|[\s,.;:!?()\-/|।])/i, 'मध्यम'],
  [/(?:^|[\s,.;:!?()\-/|।])(?:हल्का|थोडा|थोडी|थोडं|सौम्य|mild|slight)(?=$|[\s,.;:!?()\-/|।])/i, 'सौम्य'],
];

export interface RulesRefineInput {
  transcript: string;
  followupAnswers?: Record<string, string>;
  languageHint?: ShortLangCode;
}

export interface RulesRefineOptions {
  source?: Extract<RefineSource, 'rules' | 'rules-short'>;
  drugMatcher?: DrugMatcher;
}

export function normalizeRefineText(raw: string): string {
  let text = raw.normalize('NFC');

  // Strip stray zero-width characters while keeping Devanagari ZWJ sequences (e.g. अ‍ॅ, र्‍) intact.
  text = text.replace(/[\u200B\u200C\uFEFF\u00AD]/g, '');
  text = text.replace(/(?<![\u0900-\u097F])\u200D|\u200D(?![\u0900-\u097F])/g, '');

  // Replace ellipses with clean space.
  text = text.replace(/\.{2,}|…+/g, ' ');

  // Remove comma-delimited "म्हणजे" only; preserve non-comma-delimited "म्हणजे".
  text = text.replace(/,\s*म्हणजे\s*,/g, ', ');
  text = text.replace(/(?:^|[।.]\s*)म्हणजे\s*,/g, ' ');
  text = text.replace(/,\s*म्हणजे(?=\s*$|\s*[।.])/g, '');

  // Remove conservative standalone fillers (NEEDS_NATIVE_REVIEW).
  text = text.replace(
    /(?:^|[\s,.;:!?()\-/|।])(?:you\s+know|um+|uh+|उम्म+|अं+|अह+|ऊं+)(?=$|[\s,.;:!?()\-/|।])/gi,
    ' '
  );

  // Collapse whitespace before stutter check.
  text = text.replace(/\s+/g, ' ').trim();

  // Collapse exact adjacent repeated tokens unless they are known Marathi/Hindi reduplicatives.
  const tokens = text.split(' ').filter(Boolean);
  const collapsed: string[] = [];
  for (const token of tokens) {
    const prev = collapsed[collapsed.length - 1];
    if (prev) {
      const prevClean = prev.replace(/^[,.;:!?।]+|[,.;:!?।]+$/g, '');
      const currClean = token.replace(/^[,.;:!?।]+|[,.;:!?।]+$/g, '');
      const pair = `${prevClean} ${currClean}`.toLowerCase();
      if (
        prevClean.length > 0 &&
        prevClean.toLowerCase() === currClean.toLowerCase() &&
        !PRESERVED_REDUPLICATIVES.has(pair)
      ) {
        if (token.endsWith('।') || token.endsWith('.') || token.endsWith(',')) {
          collapsed[collapsed.length - 1] = `${prevClean}${token.slice(-1)}`;
        }
        continue;
      }
    }
    collapsed.push(token);
  }

  text = collapsed.join(' ');
  text = text
    .replace(/\s+([,.;:!?।])/g, '$1')
    .replace(/,\s*,+/g, ',')
    .replace(/^[,.;:\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim();

  return text;
}

export function shouldSkipLlmRefine(
  raw: string,
  maxGraphemes: number = REFINE_SHORT_SKIP_GRAPHEMES
): boolean {
  if (!Number.isFinite(maxGraphemes) || maxGraphemes <= 0) {
    return false;
  }
  const cleaned = normalizeRefineText(raw);
  return countGraphemes(cleaned) <= maxGraphemes;
}

function splitClauses(text: string): string[] {
  return text
    .split(/[।.!?\n]+|,\s*|\s+(?:पण|परंतु|but)\s+/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function parseNumberWordOrDigits(token: string): number | null {
  const ascii = normalizeDevanagariDigits(token).trim().toLowerCase();
  if (/^\d+$/.test(ascii)) {
    const parsed = Number.parseInt(ascii, 10);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  }
  return WORD_NUMBER_VALUES[ascii] ?? null;
}

function extractDurationFields(text: string): { duration_text: string | null; duration_days: number | null } {
  const norm = normalizeDevanagariDigits(text);

  const dayMatch = norm.match(
    /(\d+|[a-zA-Z\u0900-\u097F]+)\s*(?:दिवसां?पासून|दिवसां?चा|दिवसां?ची|दिवस|दिन|days?|din|d)(?=$|[\s,.;:!?()\-/|।])/i
  );
  if (dayMatch?.[1]) {
    const days = parseNumberWordOrDigits(dayMatch[1]);
    if (days !== null) {
      return {
        duration_text: `${dayMatch[1]} दिवस`,
        duration_days: days,
      };
    }
  }

  const weekMatch = norm.match(
    /(\d+|[a-zA-Z\u0900-\u097F]+)\s*(?:आठवड[ाे्या]*(?:पासून)?|weeks?|hafte|hafta)(?=$|[\s,.;:!?()\-/|।])/i
  );
  if (weekMatch?.[1]) {
    const count = parseNumberWordOrDigits(weekMatch[1]);
    if (count !== null) {
      return {
        duration_text: `${weekMatch[1]} आठवडे`,
        duration_days: null,
      };
    }
  }

  const monthMatch = norm.match(
    /(\d+|[a-zA-Z\u0900-\u097F]+)\s*(?:महिन[ाे्या]*(?:पासून)?|months?|mahine|mahina)(?=$|[\s,.;:!?()\-/|।])/i
  );
  if (monthMatch?.[1]) {
    const count = parseNumberWordOrDigits(monthMatch[1]);
    if (count !== null) {
      return {
        duration_text: `${monthMatch[1]} महिने`,
        duration_days: null,
      };
    }
  }

  if (/(?:कालपासून|kal\s*se|yesterday)/i.test(norm)) {
    return { duration_text: 'कालपासून', duration_days: null };
  }
  if (/(?:आजपासून|aaj\s*se|today)/i.test(norm)) {
    return { duration_text: 'आजपासून', duration_days: null };
  }

  return { duration_text: null, duration_days: null };
}

function extractSeverity(text: string): string | null {
  for (const [pattern, label] of SEVERITY_MATCHERS) {
    if (pattern.test(text)) {
      return label;
    }
  }
  return null;
}

function uniqueStrings(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function buildCompactSummary(
  cleanedText: string,
  fields: IntakeFields,
  raw: string,
  drugMatcher: DrugMatcher
): string {
  if (countGraphemes(cleanedText) <= REFINE_HARD_CAP_GRAPHEMES) {
    return cleanedText;
  }

  const parts: string[] = [];
  if (fields.complaint) parts.push(fields.complaint);
  if (fields.duration_text) parts.push(`(${fields.duration_text})`);
  if (fields.associated.length > 0) parts.push(fields.associated.join(', '));
  if (fields.allergies.length > 0) parts.push(`ॲलर्जी: ${fields.allergies.join(', ')}`);
  if (fields.current_meds.length > 0) parts.push(`औषधे: ${fields.current_meds.join(', ')}`);
  if (fields.negatives.length > 0) parts.push(fields.negatives.join(', '));
  if (fields.other) parts.push(fields.other);

  let composed = parts.join('; ').trim();
  if (!composed) {
    composed = cleanedText;
  }

  const base =
    countGraphemes(composed) <= REFINE_HARD_CAP_GRAPHEMES
      ? composed
      : truncateGraphemes(composed, REFINE_HARD_CAP_GRAPHEMES);

  // Ensure compacted summary never drops critical numbers, drugs, or negation present in raw.
  const rawNums = extractNumbers(raw);
  const baseNums = new Set(extractNumbers(base));
  const missingNums = rawNums.filter((n) => !baseNums.has(n));
  const rawDrugs = drugMatcher.findDrugs(raw);
  const baseDrugs = new Set(drugMatcher.findDrugs(base));
  const missingDrugs = rawDrugs.filter((d) => !baseDrugs.has(d));
  const needsNeg = hasNegationMarker(raw) && !hasNegationMarker(base);

  if (missingNums.length === 0 && missingDrugs.length === 0 && !needsNeg) {
    return base;
  }

  const suffixParts = [
    ...missingDrugs,
    ...missingNums,
    ...(needsNeg ? ['नाही'] : []),
  ];
  const suffix = suffixParts.length > 0 ? ` [${suffixParts.join(', ')}]` : '';
  const suffixLen = countGraphemes(suffix);
  if (suffixLen >= REFINE_HARD_CAP_GRAPHEMES) {
    return truncateGraphemes(suffixParts.join(', '), REFINE_HARD_CAP_GRAPHEMES);
  }
  const head =
    countGraphemes(base) + suffixLen <= REFINE_HARD_CAP_GRAPHEMES
      ? base
      : truncateGraphemes(base, REFINE_HARD_CAP_GRAPHEMES - suffixLen);
  return `${head}${suffix}`.trim();
}

export function extractFieldsWithRules(
  cleanedText: string,
  drugMatcher: DrugMatcher = DEFAULT_DRUG_MATCHER
): IntakeFields {
  const clauses = splitClauses(cleanedText);
  const positives: string[] = [];
  const negatives: string[] = [];
  const allergies: string[] = [];
  const currentMeds: string[] = [];
  const otherParts: string[] = [];

  for (const clause of clauses) {
    const isNeg = hasNegationMarker(clause);
    const isAllergy = /(?:ॲलर्जी|ऍलर्जी|allerg(?:y|ic)|रिॲक्शन|reaction)/i.test(clause);
    const clauseDrugs = drugMatcher.findDrugs(clause);

    if (isNeg) {
      negatives.push(clause);
      if (clauseDrugs.length > 0) {
        otherParts.push(`${clauseDrugs.join(', ')} (नकार)`);
      }
      continue;
    }

    if (isAllergy) {
      if (clauseDrugs.length > 0) {
        allergies.push(...clauseDrugs);
      } else {
        allergies.push(clause);
      }
      continue;
    }

    if (clauseDrugs.length > 0) {
      currentMeds.push(...clauseDrugs);
    }

    positives.push(clause);
  }

  // Catch any drug across full text not yet recorded in current_meds/allergies/other.
  const allDrugs = drugMatcher.findDrugs(cleanedText);
  const recordedDrugs = new Set(
    drugMatcher.findDrugs([...currentMeds, ...allergies, ...otherParts].join(' '))
  );
  for (const drug of allDrugs) {
    if (!recordedDrugs.has(drug)) {
      currentMeds.push(drug);
    }
  }

  const positiveText = positives.join(', ');
  const detectedSymptoms: string[] = [];
  for (const [pattern, label] of SYMPTOM_PATTERNS) {
    if (pattern.test(positiveText)) {
      detectedSymptoms.push(label);
    }
  }

  let complaint: string | null = null;
  let associated: string[] = [];
  if (detectedSymptoms.length > 0) {
    complaint = detectedSymptoms[0] ?? null;
    associated = detectedSymptoms.slice(1);
  } else if (positives.length > 0) {
    complaint = positives[0] ?? null;
  } else if (cleanedText.trim().length > 0) {
    complaint = truncateGraphemes(cleanedText, 120);
  }

  const { duration_text, duration_days } = extractDurationFields(cleanedText);
  const severity = extractSeverity(positiveText || cleanedText);

  return {
    complaint,
    duration_text,
    duration_days,
    severity,
    associated: uniqueStrings(associated),
    negatives: uniqueStrings(negatives),
    allergies: uniqueStrings(allergies),
    current_meds: uniqueStrings(currentMeds),
    other: otherParts.length > 0 ? uniqueStrings(otherParts).join('; ') : null,
  };
}

export function rulesRefine(
  input: RulesRefineInput,
  options: RulesRefineOptions = {}
): RefineResult {
  const drugMatcher = options.drugMatcher ?? DEFAULT_DRUG_MATCHER;
  const source: RefineSource = options.source ?? 'rules';

  const followupText = Object.entries(input.followupAnswers ?? {})
    .filter(([k, v]) => k.trim().length > 0 && v.trim().length > 0)
    .map(([, v]) => v.trim())
    .join('. ');

  const combinedRaw = followupText ? `${input.transcript} ${followupText}` : input.transcript;
  const cleaned = normalizeRefineText(combinedRaw);
  const fields = extractFieldsWithRules(cleaned, drugMatcher);
  const cleanMr = buildCompactSummary(cleaned, fields, combinedRaw, drugMatcher);

  const checks = checkRefine(combinedRaw, { fields, clean_mr: cleanMr }, { drugMatcher });

  return {
    fields,
    clean_mr: cleanMr,
    source,
    checks,
    usage: { tokens_in: 0, tokens_out: 0 },
    model: null,
    prompt_version: REFINE_PROMPT_VERSION,
  };
}
