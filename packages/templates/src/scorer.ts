// purpose: Deterministic Marathi/Hindi/English teach-back scorer with NFC, digit, negation, and contradiction handling.
import type { FoodRelation, LangCode, SlotCode, TeachbackOutcome } from '@vani/schema';
import { normalizeSlots } from './composer.js';
import { normalizeDevanagariDigits } from './intake-mapper.js';
import { getTemplateLibrary } from './library.js';

export interface ScoreTeachbackInput {
  expectedSlots: readonly SlotCode[];
  expectedFood: FoodRelation;
  answerSlots?: readonly SlotCode[] | null;
  answerFood?: FoodRelation | null;
  transcript?: string | null;
  attempt: number;
  lang?: LangCode;
}

export interface ScoreTeachbackOutput {
  pass: boolean;
  wrongFields: Array<'slots' | 'food'>;
  confidence: number;
  outcome: TeachbackOutcome;
  feedbackMr: string;
  needsHuman: boolean;
  resolvedSlots: SlotCode[];
  resolvedFood: FoodRelation | null;
}

interface ParsedTranscript {
  slots: SlotCode[];
  food: FoodRelation | null;
  slotContradiction: boolean;
  foodContradiction: boolean;
  hasUncertainty: boolean;
  prnMentioned: boolean;
  recognizedAny: boolean;
}

const POST_NEGATION_WORDS = [
  'नाहीये',
  'नाहीत',
  'नाही',
  'नव्हता',
  'नव्हती',
  'नसते',
  'नको',
  'नव्हे',
  'नहीं',
  'नही',
  'बंद',
  'सोडून',
  'वगळून',
  'छोड़कर',
  'सिवाय',
  'naahi',
  'nahin',
  'nahi',
  'nako',
  'mat',
  'band',
] as const;

const PRE_NEGATION_WORDS = [
  'never',
  "don't",
  'dont',
  'not',
  'no',
  'without',
  'except',
  'skip',
  'avoid',
  'नहीं',
  'नही',
  'नाही',
  'नको',
  'mat',
  'nahin',
  'nahi',
  'naahi',
  'nako',
] as const;

const UNCERTAINTY_PATTERNS: readonly RegExp[] = [
  /माहित\s+नाही/,
  /माहीत\s+नाही/,
  /आठवत\s+नाही/,
  /समजले\s+नाही/,
  /समजलं\s+नाही/,
  /लक्षात\s+नाही/,
  /सांगता\s+येत\s+नाही/,
  /पता\s+नहीं/,
  /मालूम\s+नहीं/,
  /याद\s+नहीं/,
  /समझ\s+नहीं/,
  /समझा\s+नहीं/,
  /समझी\s+नहीं/,
  /ध्यान\s+नहीं/,
  /भूल\s+गय[ाीए]/,
  /don'?t\s+know/,
  /not\s+sure/,
  /no\s+idea/,
  /can'?t\s+remember/,
  /do\s+not\s+remember/,
  /unsure/,
  /forgot/,
  /confused/,
  /pata\s+nahi/,
  /yaad\s+nahi/,
  /samjha\s+nahi/,
];

// Order longest phrases first so compound expressions (e.g. "सकाळ संध्याकाळ", "झोपायच्या आधी", "सोने से पहले") match before substrings.
const SLOT_PHRASES: ReadonlyArray<readonly [string, readonly SlotCode[]]> = [
  ['सकाळ दुपार रात्र', ['M', 'A', 'N']],
  ['सकाळी दुपारी रात्री', ['M', 'A', 'N']],
  ['सुबह और दोपहर और रात', ['M', 'A', 'N']],
  ['सुबह दोपहर रात', ['M', 'A', 'N']],
  ['सुबह दोपहर शाम', ['M', 'A', 'N']],
  ['subah dopahar raat', ['M', 'A', 'N']],
  ['morning afternoon and night', ['M', 'A', 'N']],
  ['morning afternoon night', ['M', 'A', 'N']],
  ['morning afternoon evening', ['M', 'A', 'N']],
  ['morning noon night', ['M', 'A', 'N']],
  ['तीनही वेळा', ['M', 'A', 'N']],
  ['तिन्ही वेळा', ['M', 'A', 'N']],
  ['तीन वेळा', ['M', 'A', 'N']],
  ['दिन में तीन बार', ['M', 'A', 'N']],
  ['दिन में 3 बार', ['M', 'A', 'N']],
  ['तीनों समय', ['M', 'A', 'N']],
  ['तीनों टाइम', ['M', 'A', 'N']],
  ['तीन बार', ['M', 'A', 'N']],
  ['3 वेळा', ['M', 'A', 'N']],
  ['3 बार', ['M', 'A', 'N']],
  ['three times a day', ['M', 'A', 'N']],
  ['3 times a day', ['M', 'A', 'N']],
  ['3 times', ['M', 'A', 'N']],
  ['three times', ['M', 'A', 'N']],
  ['thrice a day', ['M', 'A', 'N']],
  ['thrice daily', ['M', 'A', 'N']],
  ['teen baar', ['M', 'A', 'N']],
  ['teen time', ['M', 'A', 'N']],
  ['तीनदा', ['M', 'A', 'N']],
  ['thrice', ['M', 'A', 'N']],

  ['सकाळी संध्याकाळी', ['M', 'N']],
  ['सकाळ संध्याकाळ', ['M', 'N']],
  ['सकाळी रात्री', ['M', 'N']],
  ['सकाळ रात्र', ['M', 'N']],
  ['सुबह और शाम', ['M', 'N']],
  ['सुबह और रात', ['M', 'N']],
  ['सुबह शाम', ['M', 'N']],
  ['सुबह रात', ['M', 'N']],
  ['morning and evening', ['M', 'N']],
  ['morning and night', ['M', 'N']],
  ['morning evening', ['M', 'N']],
  ['morning night', ['M', 'N']],
  ['दोन्ही वेळा', ['M', 'N']],
  ['दोन वेळा', ['M', 'N']],
  ['दिन में दो बार', ['M', 'N']],
  ['दिन में 2 बार', ['M', 'N']],
  ['दोनों समय', ['M', 'N']],
  ['दोनों टाइम', ['M', 'N']],
  ['दो बार', ['M', 'N']],
  ['2 वेळा', ['M', 'N']],
  ['2 बार', ['M', 'N']],
  ['two times a day', ['M', 'N']],
  ['2 times a day', ['M', 'N']],
  ['2 times', ['M', 'N']],
  ['two times', ['M', 'N']],
  ['twice a day', ['M', 'N']],
  ['twice daily', ['M', 'N']],
  ['do baar', ['M', 'N']],
  ['do time', ['M', 'N']],
  ['subah shaam', ['M', 'N']],
  ['subah sham', ['M', 'N']],
  ['दोनदा', ['M', 'N']],
  ['twice', ['M', 'N']],

  // Night phrases including "झोपायच्या आधी" / "सोने से पहले" / "before sleep" must run before food "before" matching
  ['रात को सोने से पहले', ['N']],
  ['सोने से पहले', ['N']],
  ['सोने के पहले', ['N']],
  ['सोते समय', ['N']],
  ['झोपायच्या आधी', ['N']],
  ['झोपायच्या पूर्वी', ['N']],
  ['झोपण्यापूर्वी', ['N']],
  ['sone se pehle', ['N']],
  ['before sleep', ['N']],
  ['before bed', ['N']],
  ['at bedtime', ['N']],
  ['bed time', ['N']],
  ['bedtime', ['N']],
  ['संध्याकाळची', ['N']],
  ['संध्याकाळी', ['N']],
  ['संध्याकाळ', ['N']],
  ['sandhyakali', ['N']],
  ['sandhyakal', ['N']],
  ['रात्रीच्या', ['N']],
  ['रात्रीची', ['N']],
  ['रात्रीला', ['N']],
  ['रात्री', ['N']],
  ['रात्रि', ['N']],
  ['रात्र', ['N']],
  ['रात में', ['N']],
  ['रात को', ['N']],
  ['रात', ['N']],
  ['शाम में', ['N']],
  ['शाम को', ['N']],
  ['शाम', ['N']],
  ['झोपताना', ['N']],
  ['in the evening', ['N']],
  ['at night', ['N']],
  ['nighttime', ['N']],
  ['ratrichi', ['N']],
  ['ratri', ['N']],
  ['ratra', ['N']],
  ['night', ['N']],
  ['evening', ['N']],
  ['shaam', ['N']],
  ['sham', ['N']],
  ['dinner', ['N']],
  ['raat', ['N']],

  ['सकाळच्या', ['M']],
  ['सकाळची', ['M']],
  ['सकाळला', ['M']],
  ['सकाळी', ['M']],
  ['सकाळ', ['M']],
  ['सुबह उठकर', ['M']],
  ['सुबह सवेरे', ['M']],
  ['सुबह में', ['M']],
  ['सुबह को', ['M']],
  ['सुबह', ['M']],
  ['सवेरे', ['M']],
  ['प्रातः', ['M']],
  ['नाश्ते के समय', ['M']],
  ['नाश्ते में', ['M']],
  ['उठल्यावर', ['M']],
  ['पहाटे', ['M']],
  ['नाश्त्याला', ['M']],
  ['नाश्ता', ['M']],
  ['in the morning', ['M']],
  ['early morning', ['M']],
  ['on waking up', ['M']],
  ['at breakfast', ['M']],
  ['breakfast', ['M']],
  ['morning', ['M']],
  ['sakalchi', ['M']],
  ['sakali', ['M']],
  ['sakal', ['M']],
  ['savere', ['M']],
  ['subah', ['M']],
  ['subha', ['M']],

  ['दुपारच्या', ['A']],
  ['दुपारची', ['A']],
  ['दुपारला', ['A']],
  ['दुपारी', ['A']],
  ['दुपार', ['A']],
  ['दोपहर के समय', ['A']],
  ['दोपहर में', ['A']],
  ['दोपहर को', ['A']],
  ['दोपहर', ['A']],
  ['लंच में', ['A']],
  ['in the afternoon', ['A']],
  ['at noon', ['A']],
  ['at lunch', ['A']],
  ['afternoon', ['A']],
  ['midday', ['A']],
  ['noon', ['A']],
  ['dopaher', ['A']],
  ['dopahar', ['A']],
  ['dupari', ['A']],
  ['dupar', ['A']],
  ['lunch', ['A']],
];

const FOOD_PHRASES: ReadonlyArray<readonly [string, FoodRelation]> = [
  ['रिकाम्या पोटावर', 'empty'],
  ['रिकाम्या पोटी', 'empty'],
  ['रिकाम्यापोटी', 'empty'],
  ['काहीही न खाता', 'empty'],
  ['उपाशी पोटी', 'empty'],
  ['उपाशीपोटी', 'empty'],
  ['उपाशी', 'empty'],
  ['बिना कुछ खाए', 'empty'],
  ['बिना खाए', 'empty'],
  ['खाली पेट', 'empty'],
  ['भूखे पेट', 'empty'],
  ['on an empty stomach', 'empty'],
  ['on empty stomach', 'empty'],
  ['empty stomach', 'empty'],
  ['without food', 'empty'],
  ['rikamya poti', 'empty'],
  ['upashi poti', 'empty'],
  ['khali pet', 'empty'],
  ['bhuke pet', 'empty'],
  ['upashi', 'empty'],
  ['empty', 'empty'],

  ['जेवण झाल्यावर', 'after'],
  ['नाश्ता केल्यावर', 'after'],
  ['खाना खाने के बाद', 'after'],
  ['भोजन के बाद', 'after'],
  ['खाने के बाद', 'after'],
  ['खानें के बाद', 'after'],
  ['नाश्ते के बाद', 'after'],
  ['जेवणा नंतर', 'after'],
  ['जेवणानंतर', 'after'],
  ['जेवल्यानंतर', 'after'],
  ['जेवल्यावर', 'after'],
  ['खाल्ल्यानंतर', 'after'],
  ['खाल्ल्यावर', 'after'],
  ['नाश्त्यानंतर', 'after'],
  ['khanyachya nantar', 'after'],
  ['jevlyanantar', 'after'],
  ['jevananantar', 'after'],
  ['jevnanantar', 'after'],
  ['jevlyavar', 'after'],
  ['khane ke baad', 'after'],
  ['after having food', 'after'],
  ['after taking food', 'after'],
  ['after eating', 'after'],
  ['after meals', 'after'],
  ['after meal', 'after'],
  ['after food', 'after'],
  ['post meals', 'after'],
  ['post meal', 'after'],

  ['जेवायच्या पूर्वी', 'before'],
  ['जेवायच्या आधी', 'before'],
  ['जेवण्याच्या आधी', 'before'],
  ['खायच्या आधी', 'before'],
  ['खाना खाने से पहले', 'before'],
  ['भोजन से पहले', 'before'],
  ['भोजन के पहले', 'before'],
  ['खाने से पहले', 'before'],
  ['खाने के पहले', 'before'],
  ['नाश्ते से पहले', 'before'],
  ['जेवणापूर्वी', 'before'],
  ['जेवणाआधी', 'before'],
  ['जेवण्यापूर्वी', 'before'],
  ['जेवण्याआधी', 'before'],
  ['नाश्त्यापूर्वी', 'before'],
  ['नाश्त्याआधी', 'before'],
  ['jevaychya aadhi', 'before'],
  ['jevanapurvi', 'before'],
  ['jevnapurvi', 'before'],
  ['jevanadhi', 'before'],
  ['khane se pehle', 'before'],
  ['before having food', 'before'],
  ['before eating', 'before'],
  ['before meals', 'before'],
  ['before meal', 'before'],
  ['before food', 'before'],
  ['prior to meal', 'before'],
  ['prior to food', 'before'],

  ['जेवण करताना', 'with'],
  ['खाना खाते समय', 'with'],
  ['खाते समय', 'with'],
  ['खाते वक्त', 'with'],
  ['भोजन के साथ', 'with'],
  ['खाने के साथ', 'with'],
  ['नाश्ते के साथ', 'with'],
  ['जेवणासोबत', 'with'],
  ['जेवणाबरोबर', 'with'],
  ['जेवताना', 'with'],
  ['खाताना', 'with'],
  ['jevanasobat', 'with'],
  ['jevanabarobar', 'with'],
  ['khane ke sath', 'with'],
  ['along with food', 'with'],
  ['during meals', 'with'],
  ['during meal', 'with'],
  ['during food', 'with'],
  ['with meals', 'with'],
  ['with meal', 'with'],
  ['with food', 'with'],
];

const NUMERIC_PATTERN_MAP: Record<string, readonly SlotCode[]> = {
  '1 0 0': ['M'],
  '0 1 0': ['A'],
  '0 0 1': ['N'],
  '1 1 0': ['M', 'A'],
  '1 0 1': ['M', 'N'],
  '0 1 1': ['A', 'N'],
  '1 1 1': ['M', 'A', 'N'],
};

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildBoundaryRegex(phrase: string): RegExp {
  return new RegExp(`(?<=^|\\s)${escapeRegex(phrase)}(?=$|\\s)`, 'g');
}

function cleanClause(raw: string): string {
  return normalizeDevanagariDigits(raw)
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[-–—/]+/g, ' ')
    .replace(/[.,!?।;:"()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function maskSpan(text: string, start: number, end: number): string {
  return text.slice(0, start) + ' '.repeat(end - start) + text.slice(end);
}

function extractNegatedAndPositive<T>(
  clauseInput: string,
  entries: ReadonlyArray<readonly [string, T]>,
  onPositive: (value: T) => void,
  onNegated: (value: T) => void
): string {
  let text = clauseInput;
  const postNegPattern = POST_NEGATION_WORDS.map(escapeRegex).join('|');
  const preNegPattern = PRE_NEGATION_WORDS.map(escapeRegex).join('|');

  for (const [phrase, value] of entries) {
    const escaped = escapeRegex(phrase);
    // Marathi/Hindi post-negation: "<phrase> (optional helper word) <post-neg>"
    const postNegRegex = new RegExp(
      `(?<=^|\\s)${escaped}(?:\\s+(?:घ्यायची|घेऊ|वेळा|ला|मध्ये|में|को|के|से|लेना|लेनी|खाना|time|baje))?\\s+(?:${postNegPattern})(?=$|\\s)`,
      'g'
    );
    text = text.replace(postNegRegex, (match) => {
      onNegated(value);
      return ' '.repeat(match.length);
    });

    // English/Hinglish/Hindi pre-negation: "<pre-neg> (optional helpers) <phrase>"
    const preNegRegex = new RegExp(
      `(?<=^|\\s)(?:${preNegPattern})\\s+(?:(?:take|have|in|at|on|the|for|during|only)\\s+){0,3}${escaped}(?=$|\\s)`,
      'g'
    );
    text = text.replace(preNegRegex, (match) => {
      onNegated(value);
      return ' '.repeat(match.length);
    });

    // Positive match
    const posRegex = buildBoundaryRegex(phrase);
    let m: RegExpExecArray | null;
    while ((m = posRegex.exec(text)) !== null) {
      onPositive(value);
      text = maskSpan(text, m.index, m.index + m[0].length);
      posRegex.lastIndex = m.index + m[0].length;
    }
  }

  return text;
}

export function parseTeachbackTranscript(rawTranscript: string): ParsedTranscript {
  const normalizedWhole = cleanClause(rawTranscript);
  if (!normalizedWhole) {
    return {
      slots: [],
      food: null,
      slotContradiction: false,
      foodContradiction: false,
      hasUncertainty: false,
      prnMentioned: false,
      recognizedAny: false,
    };
  }

  const hasUncertainty = UNCERTAINTY_PATTERNS.some((p) => p.test(normalizedWhole));
  const prnMentioned =
    /(?:^|\s)(?:गरज असल्यास|गरज असेल तेव्हा|जरूरत पड़ने पर|जरूरत हो तब|garaj aslyas|when needed|as needed|if needed|sos)(?=$|\s)/.test(
      normalizedWhole
    );

  const positiveSlots = new Set<SlotCode>();
  const negatedSlots = new Set<SlotCode>();
  const positiveFoods = new Set<FoodRelation>();
  const negatedFoods = new Set<FoodRelation>();
  let explicitCountSlotMismatch = false;

  // Split into clauses before stripping commas so "सकाळी, दुपारी नाही, रात्री" isolates negation to its clause.
  const rawClauses = normalizeDevanagariDigits(rawTranscript)
    .split(/[,;।.|]+|\s+(?:पण|किंवा|लेकिन|परंतु|मगर|but|or|however)\s+/i)
    .map(cleanClause)
    .filter(Boolean);

  for (const clause of rawClauses) {
    // 1. Check numeric dose strip patterns like "1 0 1" (from "१-०-१" or "1-0-1")
    let working = clause;
    for (const [pattern, slots] of Object.entries(NUMERIC_PATTERN_MAP)) {
      const regex = buildBoundaryRegex(pattern);
      let m: RegExpExecArray | null;
      while ((m = regex.exec(working)) !== null) {
        for (const s of slots) positiveSlots.add(s);
        working = maskSpan(working, m.index, m.index + m[0].length);
      }
    }

    // Check explicit count contradictions like "एकदा सकाळी रात्री" or "एक बार सुबह और रात"
    const hasOncePhrase =
      /(?<=^|\s)(?:दिवसातून एकदा|एकदा|दिन में एक बार|एक बार|1 बार|once daily|once a day|only once|ekda|ek baar)(?=$|\s)/.test(
        working
      );

    // 2. Match slots (longer/sleep phrases first so "झोपायच्या आधी" / "सोने से पहले" doesn't collide with food "before")
    const clausePositiveSlots = new Set<SlotCode>();
    working = extractNegatedAndPositive(
      working,
      SLOT_PHRASES,
      (slots) => {
        for (const s of slots) {
          positiveSlots.add(s);
          clausePositiveSlots.add(s);
        }
      },
      (slots) => {
        for (const s of slots) negatedSlots.add(s);
      }
    );

    if (hasOncePhrase && clausePositiveSlots.size > 1) {
      explicitCountSlotMismatch = true;
    }

    // 3. Match food relations
    working = extractNegatedAndPositive(
      working,
      FOOD_PHRASES,
      (food) => {
        positiveFoods.add(food);
      },
      (food) => {
        negatedFoods.add(food);
      }
    );

    // Bare "नंतर" / "आधी" / "बाद" / "पहले" / "after" / "before" only if no food matched yet in this clause
    if (positiveFoods.size === 0 && negatedFoods.size === 0) {
      extractNegatedAndPositive(
        working,
        [
          ['नंतर', 'after'],
          ['बाद', 'after'],
          ['after', 'after'],
          ['आधी', 'before'],
          ['पूर्वी', 'before'],
          ['पहले', 'before'],
          ['before', 'before'],
        ] as const,
        (food) => {
          positiveFoods.add(food);
        },
        (food) => {
          negatedFoods.add(food);
        }
      );
    }
  }

  // Contradiction if any slot is both positively asserted and negated, or count contradicts explicit slots
  let slotContradiction = explicitCountSlotMismatch;
  for (const s of positiveSlots) {
    if (negatedSlots.has(s)) {
      slotContradiction = true;
    }
  }

  // Contradiction if >1 distinct positive food relation asserted, or same food both positive and negated
  let foodContradiction = positiveFoods.size > 1;
  for (const f of positiveFoods) {
    if (negatedFoods.has(f)) {
      foodContradiction = true;
    }
  }

  const resolvedSlots = slotContradiction ? [] : normalizeSlots([...positiveSlots]);
  const resolvedFood =
    foodContradiction || positiveFoods.size !== 1 ? null : ([...positiveFoods][0] ?? null);

  return {
    slots: resolvedSlots,
    food: resolvedFood,
    slotContradiction,
    foodContradiction,
    hasUncertainty,
    prnMentioned,
    recognizedAny:
      positiveSlots.size > 0 ||
      negatedSlots.size > 0 ||
      positiveFoods.size > 0 ||
      negatedFoods.size > 0 ||
      prnMentioned,
  };
}

export function scoreTeachbackAnswer(input: ScoreTeachbackInput): ScoreTeachbackOutput {
  const expectedSlots = normalizeSlots(input.expectedSlots);
  const parsed = input.transcript ? parseTeachbackTranscript(input.transcript) : null;
  const templates = getTemplateLibrary(input.lang ?? 'mr-IN');

  const hasExplicitSlots =
    Array.isArray(input.answerSlots) && (input.answerSlots.length > 0 || !input.transcript);
  const hasExplicitFood = input.answerFood !== undefined && input.answerFood !== null;

  const resolvedSlots = hasExplicitSlots
    ? normalizeSlots(input.answerSlots ?? [])
    : (parsed?.slots ?? []);
  const resolvedFood = hasExplicitFood ? (input.answerFood ?? null) : (parsed?.food ?? null);

  const slotContradiction = !hasExplicitSlots && Boolean(parsed?.slotContradiction);
  const foodContradiction = !hasExplicitFood && Boolean(parsed?.foodContradiction);
  const hasUncertainty = Boolean(parsed?.hasUncertainty) && !hasExplicitSlots && !hasExplicitFood;

  const slotsMatch =
    !slotContradiction &&
    !hasUncertainty &&
    expectedSlots.length === resolvedSlots.length &&
    expectedSlots.every((slot, idx) => slot === resolvedSlots[idx]);

  const foodMatch = !foodContradiction && !hasUncertainty && resolvedFood === input.expectedFood;

  const wrongFields: Array<'slots' | 'food'> = [];
  if (!slotsMatch) wrongFields.push('slots');
  if (!foodMatch) wrongFields.push('food');

  const pass = wrongFields.length === 0;

  let outcome: TeachbackOutcome;
  let feedbackMr: string;
  if (pass) {
    outcome = input.attempt >= 2 ? 'pass_after_replay' : 'pass';
    feedbackMr = templates.affirmations.pass;
  } else if (input.attempt <= 1) {
    outcome = 'retry_once';
    feedbackMr = templates.affirmations.retryOnce;
  } else {
    outcome = 'needs_human';
    feedbackMr = templates.affirmations.needsHuman;
  }

  let confidence: number;
  if (slotContradiction || foodContradiction || hasUncertainty) {
    confidence = 0.2;
  } else if (pass) {
    confidence = input.transcript && (!hasExplicitSlots || !hasExplicitFood) ? 0.95 : 1;
  } else if (slotsMatch || foodMatch) {
    confidence = 0.5;
  } else if (parsed?.recognizedAny || resolvedSlots.length > 0 || resolvedFood !== null) {
    confidence = 0.25;
  } else {
    confidence = 0;
  }

  return {
    pass,
    wrongFields,
    confidence,
    outcome,
    feedbackMr,
    needsHuman: outcome === 'needs_human',
    resolvedSlots,
    resolvedFood,
  };
}
