import { generateId } from '@vani/shared';
import { lookupMedicineById } from '@vani/dictionary';
import {
  FIXED_MARATHI_PROMPTS,
  formatMarathiDuration,
  formatMarathiFoodRelation,
  formatMarathiFrequency,
  formatMarathiQuantity,
  formatMarathiTiming,
  getMarathiMedicineName,
  renderApprovedPrescriptionItemMarathi,
  renderTeachbackQuestionMarathi,
  renderTeachbackReexplanationMarathi,
} from '@vani/templates';
import type {
  DurationUnit,
  FoodRelation,
  FrequencyCode,
  PrescriptionItem,
  QuantityUnit,
  TeachbackProgressSummary,
  TeachbackQuestionCategory,
  TeachbackQuestionStatus,
  TeachbackTouchOption,
  TimingSlot,
} from '@vani/schema';

export interface ExpectedTeachbackAnswer {
  category: TeachbackQuestionCategory;
  medicineNameEn?: string;
  medicineNameMr?: string;
  medicineAliases?: string[];
  quantity?: number;
  quantityUnit?: QuantityUnit;
  timing?: TimingSlot[];
  frequency?: FrequencyCode;
  foodRelation?: FoodRelation;
  durationValue?: number;
  durationUnit?: DurationUnit;
}

export interface GeneratedTeachbackQuestion {
  questionId: string;
  rxItemId: string;
  questionOrder: number;
  category: TeachbackQuestionCategory;
  medicineDisplayName: string;
  questionTextMarathi: string;
  approvedInstructionMarathi: string;
  expectedAnswer: ExpectedTeachbackAnswer;
  touchOptions: TeachbackTouchOption[];
  templateId: string;
  templateVersion: string;
}

export const MAX_INITIAL_MISUNDERSTANDING_ATTEMPTS = 2;

const DEVANAGARI_DIGITS: Record<string, string> = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9',
};

const MARATHI_NUMBER_WORDS: Array<{ regex: RegExp; value: number }> = [
  { regex: /(?:अर्धी|अर्धा|half|aadha|0\.5|1\/2)/iu, value: 0.5 },
  { regex: /(?:पंधरा|\bfifteen\b|\b15\b)/iu, value: 15 },
  { regex: /(?:तीस|\bthirty\b|\b30\b)/iu, value: 30 },
  { regex: /(?:चौदा|\bfourteen\b|\b14\b)/iu, value: 14 },
  { regex: /(?:दहा|\bten\b|\b10\b)/iu, value: 10 },
  { regex: /(?:सात|\bseven\b|\bsaat\b|\b7\b)/iu, value: 7 },
  { regex: /(?:सहा|\bsix\b|\b6\b)/iu, value: 6 },
  { regex: /(?:पाच|\bfive\b|\bpaanch\b|\b5\b)/iu, value: 5 },
  { regex: /(?:चार|\bfour\b|\bchaar\b|\b4\b)/iu, value: 4 },
  { regex: /(?:तीन|\bthree\b|\bteen\b|\b3\b)/iu, value: 3 },
  { regex: /(?:दोन|\btwo\b|\bdo\b|\b2\b)/iu, value: 2 },
  { regex: /(?:एक|\bone\b|\bek\b|\b1\b)/iu, value: 1 },
];

const UNCERTAIN_PHRASES = [
  /माहित\s+नाही/u,
  /समजलं\s+नाही/u,
  /समजले\s+नाही/u,
  /कळलं\s+नाही/u,
  /नक्की\s+नाही/u,
  /कदाचित/u,
  /\bdon'?t\s+know\b/i,
  /\bnot\s+sure\b/i,
  /\bmaybe\b/i,
  /^(?:हम्म|अं|ए|umm+|hmm+|\?+|\.+)$/iu,
];

const NEGATION_PATTERN = /(?:नाही|नको|नव्हे|नसून|\bnahi\b|\bno\b|\bnot\b|\bnever\b)/iu;

export function normalizeMarathiAnswerText(raw: string): string {
  return raw
    .replace(/[०-९]/gu, (d) => DEVANAGARI_DIGITS[d] ?? d)
    .replace(/[।.,!?;:()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function buildTouchOptionsForCategory(
  category: TeachbackQuestionCategory,
  item: PrescriptionItem,
  allItems: PrescriptionItem[]
): TeachbackTouchOption[] {
  switch (category) {
    case 'MEDICINE_IDENTIFICATION': {
      const targetMr = getMarathiMedicineName(item);
      const rawOpts: Array<{ labelMarathi: string; labelEnglish: string; value: string }> = [
        {
          labelMarathi: `${targetMr} (${item.displayName})`,
          labelEnglish: item.displayName ?? targetMr,
          value: item.displayName ?? targetMr,
        },
      ];
      const distractors = allItems
        .filter((other) => other.medicineId !== item.medicineId)
        .map((other) => ({
          mr: getMarathiMedicineName(other),
          en: other.displayName ?? getMarathiMedicineName(other),
        }));
      const fallbacks = [
        { mr: 'पॅरासिटामॉल', en: 'Paracetamol' },
        { mr: 'सेटिरिझिन', en: 'Cetirizine' },
        { mr: 'पॅन्टोप्राझोल', en: 'Pantoprazole' },
      ];
      for (const d of [...distractors, ...fallbacks]) {
        if (rawOpts.length >= 3) break;
        if (!rawOpts.some((o) => o.labelEnglish.toLowerCase() === d.en.toLowerCase())) {
          rawOpts.push({
            labelMarathi: `${d.mr} (${d.en})`,
            labelEnglish: d.en,
            value: d.en,
          });
        }
      }
      return rawOpts
        .sort((a, b) => a.value.localeCompare(b.value))
        .map((o, idx) => ({ optionId: `opt_med_${idx + 1}`, ...o }));
    }

    case 'PRESCRIBED_QUANTITY': {
      const qty = item.prescribedQuantity!;
      const unit = item.quantityUnit!;
      const candidates = Array.from(new Set([qty, qty === 1 ? 2 : 1, qty === 5 ? 10 : qty + 1]))
        .slice(0, 3)
        .sort((a, b) => a - b);
      return candidates.map((val, idx) => ({
        optionId: `opt_qty_${idx + 1}`,
        labelMarathi: formatMarathiQuantity(val, unit),
        labelEnglish: `${val} ${unit}`,
        value: `${val}:${unit}`,
      }));
    }

    case 'TIMING': {
      const expectedKey = item.timing.join('+');
      const presets: Array<{ slots: TimingSlot[]; en: string }> = [
        { slots: ['morning'], en: 'Morning' },
        { slots: ['night'], en: 'Night' },
        { slots: ['morning', 'night'], en: 'Morning and Night' },
        { slots: ['morning', 'afternoon', 'night'], en: 'Morning, Afternoon and Night' },
      ];
      const rawOptions: Array<{ labelMarathi: string; labelEnglish: string; value: string }> = [
        {
          labelMarathi: formatMarathiTiming(item.timing),
          labelEnglish: item.timing.join(' & '),
          value: expectedKey,
        },
      ];
      for (const p of presets) {
        if (rawOptions.length >= 4) break;
        const key = p.slots.join('+');
        if (!rawOptions.some((o) => o.value === key)) {
          rawOptions.push({
            labelMarathi: formatMarathiTiming(p.slots),
            labelEnglish: p.en,
            value: key,
          });
        }
      }
      return rawOptions
        .sort((a, b) => a.value.localeCompare(b.value))
        .map((o, idx) => ({ optionId: `opt_time_${idx + 1}`, ...o }));
    }

    case 'FREQUENCY': {
      const freqs: FrequencyCode[] = ['OD', 'BD', 'TDS', 'HS'];
      if (item.frequency && !freqs.includes(item.frequency)) {
        freqs[freqs.length - 1] = item.frequency;
      }
      return freqs.map((f) => ({
        optionId: `opt_freq_${f}`,
        labelMarathi: formatMarathiFrequency(f),
        labelEnglish: f,
        value: f,
      }));
    }

    case 'FOOD_RELATION': {
      const foods: FoodRelation[] = ['before_food', 'after_food', 'empty_stomach', 'with_food'];
      if (item.foodRelation && !foods.includes(item.foodRelation)) {
        foods[foods.length - 1] = item.foodRelation;
      }
      return foods.map((f) => ({
        optionId: `opt_food_${f}`,
        labelMarathi: formatMarathiFoodRelation(f),
        labelEnglish: f.replace('_', ' '),
        value: f,
      }));
    }

    case 'DURATION': {
      const dur = item.duration!;
      const values = Array.from(new Set([dur.value, dur.value === 5 ? 3 : 5, dur.value + 2]))
        .slice(0, 3)
        .sort((a, b) => a - b);
      return values.map((v, idx) => ({
        optionId: `opt_dur_${idx + 1}`,
        labelMarathi: formatMarathiDuration(v, dur.unit),
        labelEnglish: `${v} ${dur.unit}`,
        value: `${v}:${dur.unit}`,
      }));
    }
  }
}

/**
 * Generates deterministic teach-back questions EXCLUSIVELY from approved prescription items.
 * Never generates a question whose expected answer cannot be established from the approved record.
 */
export function generateTeachbackQuestions(approvedItems: PrescriptionItem[]): GeneratedTeachbackQuestion[] {
  const questions: GeneratedTeachbackQuestion[] = [];
  let order = 1;

  for (const item of approvedItems) {
    const rendered = renderApprovedPrescriptionItemMarathi(item);
    const mrName = getMarathiMedicineName(item);
    const dictEntry = item.medicineId ? lookupMedicineById(item.medicineId) : null;

    const addQuestion = (category: TeachbackQuestionCategory, expectedAnswer: ExpectedTeachbackAnswer) => {
      const tmpl = renderTeachbackQuestionMarathi(category, mrName);
      questions.push({
        questionId: generateId('tbq'),
        rxItemId: item.itemId,
        questionOrder: order++,
        category,
        medicineDisplayName: item.displayName ?? mrName,
        questionTextMarathi: tmpl.questionTextMarathi,
        approvedInstructionMarathi: rendered.marathiText,
        expectedAnswer,
        touchOptions: buildTouchOptionsForCategory(category, item, approvedItems),
        templateId: tmpl.templateId,
        templateVersion: tmpl.templateVersion,
      });
    };

    if (item.prescribedQuantity !== null && item.quantityUnit) {
      addQuestion('PRESCRIBED_QUANTITY', {
        category: 'PRESCRIBED_QUANTITY',
        quantity: item.prescribedQuantity,
        quantityUnit: item.quantityUnit,
      });
    }

    if (item.timing.length > 0) {
      addQuestion('TIMING', {
        category: 'TIMING',
        timing: [...item.timing],
      });
    } else if (item.frequency) {
      addQuestion('FREQUENCY', {
        category: 'FREQUENCY',
        frequency: item.frequency,
      });
    }

    if (item.foodRelation) {
      addQuestion('FOOD_RELATION', {
        category: 'FOOD_RELATION',
        foodRelation: item.foodRelation,
      });
    }

    if (item.duration) {
      addQuestion('DURATION', {
        category: 'DURATION',
        durationValue: item.duration.value,
        durationUnit: item.duration.unit,
      });
    }

    // Add medicine identification question when there are multiple medicines or explicit medicine record
    if (approvedItems.length > 1 && item.displayName) {
      addQuestion('MEDICINE_IDENTIFICATION', {
        category: 'MEDICINE_IDENTIFICATION',
        medicineNameEn: item.displayName,
        medicineNameMr: mrName,
        medicineAliases: dictEntry ? [...dictEntry.aliases] : [],
      });
    }
  }

  return questions;
}

export interface AnswerEvaluationInput {
  expectedAnswer: ExpectedTeachbackAnswer;
  approvedInstructionMarathi: string;
  currentAttemptCount: number;
  inputMode: 'voice' | 'touch' | 'text';
  rawAnswerText: string;
  touchValue?: string;
  recognitionConfidence?: number;
  confidenceAvailable?: boolean;
}

export interface AnswerEvaluationResult {
  outcome:
    | 'CORRECT_FIRST_ATTEMPT'
    | 'CORRECT_AFTER_EXPLANATION'
    | 'INCORRECT_RETRY'
    | 'UNCERTAIN_RECOGNITION'
    | 'HUMAN_ASSISTANCE_REQUIRED';
  newQuestionStatus: TeachbackQuestionStatus;
  newAttemptCount: number;
  normalizedSummary: string;
  feedbackTextMarathi: string;
  approvedInstructionReplayMarathi: string | null;
  contactClinicianOffer: boolean;
  reason: string;
}

function extractNumbers(norm: string): number[] {
  const nums: number[] = [];
  const seenPos = new Set<number>();

  // Explicit numeric literals
  for (const m of norm.matchAll(/\b(\d+(?:\.\d+)?)\b/g)) {
    const val = Number(m[1]);
    if (Number.isFinite(val)) {
      nums.push(val);
      seenPos.add(m.index ?? 0);
    }
  }

  // Marathi/English words (avoid double-counting numeric regex matches)
  for (const entry of MARATHI_NUMBER_WORDS) {
    if (entry.regex.test(norm) && !nums.includes(entry.value)) {
      nums.push(entry.value);
    }
  }
  return nums;
}

function extractTimingSlotsFromMarathi(norm: string): TimingSlot[] {
  const slots: TimingSlot[] = [];
  if (/(?:सकाळी|सकाळ|\bmorning\b|\bsubah\b|\bsakali\b)/iu.test(norm)) slots.push('morning');
  if (/(?:दुपारी|दुपार|\bafternoon\b|\bdopahar\b|\bdupari\b)/iu.test(norm)) slots.push('afternoon');
  if (/(?:संध्याकाळी|सायंकाळी|संध्याकाळ|\bevening\b|\bshaam\b|\bsandhyakali\b)/iu.test(norm)) slots.push('evening');
  if (/(?:रात्री|रात्र|झोपण्यापूर्वी|\bnight\b|\braat\b|\bratri\b|\bbedtime\b)/iu.test(norm)) slots.push('night');
  return slots;
}

function extractFoodRelationsFromMarathi(norm: string): FoodRelation[] {
  const found: FoodRelation[] = [];
  if (/(?:उपाशीपोटी|उपाशी\s+पोटी|रिकाम्या\s+पोटी|empty\s+stomach|khali\s+pet)/iu.test(norm)) {
    found.push('empty_stomach');
  }
  if (/(?:जेवणापूर्वी|खाण्यापूर्वी|जेवायच्या\s+आधी|before\s+food|before\s+meals?|khane\s+se\s+pehle)/iu.test(norm)) {
    found.push('before_food');
  }
  if (/(?:जेवणानंतर|खाण्यानंतर|जेवल्यानंतर|जेवल्यावर|after\s+food|after\s+meals?|khane\s+ke\s+baad)/iu.test(norm)) {
    found.push('after_food');
  }
  if (/(?:जेवणासोबत|खाण्यासोबत|जेवताना|with\s+food|with\s+meals?)/iu.test(norm)) {
    found.push('with_food');
  }
  if (/(?:कधीही|जेवणाची\s+अट\s+नाही|\banytime\b)/iu.test(norm)) {
    found.push('anytime');
  }
  return found;
}

function extractFrequenciesFromMarathi(norm: string): FrequencyCode[] {
  const found: FrequencyCode[] = [];
  if (/(?:एकदा|एक\s+वेळ|\bod\b|\bonce\b)/iu.test(norm)) found.push('OD');
  if (/(?:दोनदा|दोन\s+वेळा|\bbd\b|\btwice\b)/iu.test(norm)) found.push('BD');
  if (/(?:तीनदा|तीन\s+वेळा|\btds\b|\bthrice\b)/iu.test(norm)) found.push('TDS');
  if (/(?:चारदा|चार\s+वेळा|\bqid\b)/iu.test(norm)) found.push('QID');
  if (/(?:झोपण्यापूर्वी|\bhs\b|\bbedtime\b)/iu.test(norm)) found.push('HS');
  if (/(?:गरज\s+पडल्यास|\bsos\b|as\s+needed)/iu.test(norm)) found.push('SOS');
  if (/(?:आठवड्यातून\s+एकदा|\bweekly\b)/iu.test(norm)) found.push('WEEKLY');
  if (/(?:तात्काळ|\bstat\b)/iu.test(norm)) found.push('STAT');
  return found;
}

function extractDurationUnitFromMarathi(norm: string): DurationUnit | null {
  if (/(?:दिवस|दिवसां|\bdays?\b|\bdin\b)/iu.test(norm)) return 'days';
  if (/(?:आठवडे|आठवडा|आठवड्यां|\bweeks?\b|\bhafte\b)/iu.test(norm)) return 'weeks';
  if (/(?:महिना|महिने|महिन्यां|\bmonths?\b|\bmahin)/iu.test(norm)) return 'months';
  return null;
}

/**
 * Deterministic answer verifier for Teach-Back questions.
 * - Handles Marathi synonyms, numbers, negation, contradictions, incomplete answers, and uncertain STT.
 * - NEVER uses fuzzy similarity alone to mark an answer correct.
 * - NEVER alters approved medication instructions.
 */
export function evaluateTeachbackAnswer(input: AnswerEvaluationInput): AnswerEvaluationResult {
  const { expectedAnswer, approvedInstructionMarathi, currentAttemptCount, inputMode } = input;

  // 1. Touch-based structured answer path (deterministic exact key match)
  if (inputMode === 'touch' && input.touchValue !== undefined) {
    const val = input.touchValue.trim();
    let isCorrect = false;
    switch (expectedAnswer.category) {
      case 'MEDICINE_IDENTIFICATION':
        isCorrect = val.toLowerCase() === (expectedAnswer.medicineNameEn ?? '').toLowerCase();
        break;
      case 'PRESCRIBED_QUANTITY':
        isCorrect = val === `${expectedAnswer.quantity}:${expectedAnswer.quantityUnit}`;
        break;
      case 'TIMING':
        isCorrect = val === (expectedAnswer.timing ?? []).join('+');
        break;
      case 'FREQUENCY':
        isCorrect = val === expectedAnswer.frequency;
        break;
      case 'FOOD_RELATION':
        isCorrect = val === expectedAnswer.foodRelation;
        break;
      case 'DURATION':
        isCorrect = val === `${expectedAnswer.durationValue}:${expectedAnswer.durationUnit}`;
        break;
    }

    return buildEvaluationOutcome({
      isCorrect,
      uncertain: false,
      currentAttemptCount,
      approvedInstructionMarathi,
      normalizedSummary: `touch:${val}`,
      reason: isCorrect ? 'Exact structured touch match' : 'Structured touch selection did not match approved record',
    });
  }

  // 2. Spoken / text Marathi answer path
  const norm = normalizeMarathiAnswerText(input.rawAnswerText);

  // Check uncertain STT recognition first (distinguished from misunderstanding!)
  if (
    !norm ||
    norm.length < 1 ||
    (inputMode === 'voice' && input.recognitionConfidence !== undefined && input.recognitionConfidence < 0.6) ||
    UNCERTAIN_PHRASES.some((p) => p.test(norm))
  ) {
    return {
      outcome: 'UNCERTAIN_RECOGNITION',
      newQuestionStatus: 'UNVERIFIED',
      newAttemptCount: currentAttemptCount, // Do NOT penalize comprehension attempt count for STT failure
      normalizedSummary: 'uncertain_recognition',
      feedbackTextMarathi: FIXED_MARATHI_PROMPTS.UI_TEACHBACK_UNCERTAIN_RECOGNITION.text,
      approvedInstructionReplayMarathi: null,
      contactClinicianOffer: false,
      reason: 'Speech recognition was uncertain or patient expressed uncertainty; requires clarification or touch option',
    };
  }

  // Check negation — if patient negates the expected answer (e.g. "जेवणानंतर नाही", "सकाळी नाही")
  const hasNegation = NEGATION_PATTERN.test(norm);

  let isCorrect = false;
  let normalizedSummary = norm;
  let reason = 'Did not match expected approved field';

  switch (expectedAnswer.category) {
    case 'FOOD_RELATION': {
      const foods = extractFoodRelationsFromMarathi(norm);
      if (foods.length > 1) {
        isCorrect = false;
        normalizedSummary = `contradictory:${foods.join('+')}`;
        reason = 'Contradictory food relations mentioned in a single answer';
      } else if (foods.length === 1 && !hasNegation) {
        isCorrect = foods[0] === expectedAnswer.foodRelation;
        normalizedSummary = `food:${foods[0]}`;
        reason = isCorrect ? 'Matched expected food relation' : `Answered ${foods[0]} instead of ${expectedAnswer.foodRelation}`;
      } else if (hasNegation) {
        isCorrect = false;
        normalizedSummary = `negated:${foods.join(',') || 'unspecified'}`;
        reason = 'Negated answer cannot pass automatically';
      } else {
        isCorrect = false;
        normalizedSummary = 'unrecognized_food_relation';
        reason = 'No recognized food relation in answer';
      }
      break;
    }

    case 'TIMING': {
      const expectedSlots = expectedAnswer.timing ?? [];
      const extracted = extractTimingSlotsFromMarathi(norm);
      if (hasNegation) {
        isCorrect = false;
        normalizedSummary = `negated_timing:${extracted.join('+')}`;
        reason = 'Negation detected in timing answer';
      } else if (extracted.length === 0) {
        isCorrect = false;
        normalizedSummary = 'no_timing_extracted';
        reason = 'No timing slot extracted';
      } else {
        const expectedSet = new Set(expectedSlots);
        const extractedSet = new Set(extracted);
        const exactSame =
          expectedSet.size === extractedSet.size && [...expectedSet].every((s) => extractedSet.has(s));
        isCorrect = exactSame;
        normalizedSummary = `timing:${[...extractedSet].join('+')}`;
        reason = exactSame
          ? 'Exact timing slots matched'
          : extractedSet.size < expectedSet.size
            ? 'Incomplete timing answer (missing one or more required time slots)'
            : 'Timing slots did not match approved schedule';
      }
      break;
    }

    case 'PRESCRIBED_QUANTITY': {
      const nums = extractNumbers(norm);
      if (hasNegation) {
        isCorrect = false;
        normalizedSummary = `negated_qty:${nums.join(',')}`;
        reason = 'Negation detected in quantity answer';
      } else if (nums.length > 1) {
        isCorrect = false;
        normalizedSummary = `contradictory_qty:${nums.join(',')}`;
        reason = 'Multiple conflicting quantities stated in answer';
      } else if (nums.length === 1) {
        isCorrect = nums[0] === expectedAnswer.quantity;
        normalizedSummary = `qty:${nums[0]}`;
        reason = isCorrect ? 'Exact prescribed quantity matched' : `Stated ${nums[0]} instead of ${expectedAnswer.quantity}`;
      } else {
        isCorrect = false;
        normalizedSummary = 'no_qty_extracted';
        reason = 'No quantity number extracted';
      }
      break;
    }

    case 'FREQUENCY': {
      const freqs = extractFrequenciesFromMarathi(norm);
      if (hasNegation || freqs.length > 1) {
        isCorrect = false;
        normalizedSummary = `contradictory_or_negated_freq:${freqs.join(',')}`;
        reason = hasNegation ? 'Negation detected in frequency answer' : 'Conflicting frequencies stated';
      } else if (freqs.length === 1) {
        isCorrect = freqs[0] === expectedAnswer.frequency;
        normalizedSummary = `freq:${freqs[0]}`;
        reason = isCorrect ? 'Exact frequency matched' : `Stated ${freqs[0]} instead of ${expectedAnswer.frequency}`;
      } else {
        isCorrect = false;
        normalizedSummary = 'no_freq_extracted';
        reason = 'No frequency extracted';
      }
      break;
    }

    case 'DURATION': {
      const nums = extractNumbers(norm);
      const unit = extractDurationUnitFromMarathi(norm);
      if (hasNegation || nums.length > 1) {
        isCorrect = false;
        normalizedSummary = `contradictory_or_negated_duration:${nums.join(',')}`;
        reason = hasNegation ? 'Negation detected in duration answer' : 'Conflicting durations stated';
      } else if (nums.length === 1) {
        // Require unit match if unit was spoken; if expected unit is weeks/months, require unit explicitly so "2" doesn't confuse 2 days with 2 weeks
        const unitOk =
          unit !== null
            ? unit === expectedAnswer.durationUnit
            : expectedAnswer.durationUnit === 'days';
        isCorrect = nums[0] === expectedAnswer.durationValue && unitOk;
        normalizedSummary = `duration:${nums[0]}:${unit ?? 'unspecified'}`;
        reason = isCorrect ? 'Exact duration matched' : 'Duration value or unit did not match approved record';
      } else {
        isCorrect = false;
        normalizedSummary = 'no_duration_extracted';
        reason = 'No duration value extracted';
      }
      break;
    }

    case 'MEDICINE_IDENTIFICATION': {
      if (hasNegation) {
        isCorrect = false;
        normalizedSummary = 'negated_medicine';
        reason = 'Negation detected in medicine identification';
      } else {
        const targets = [
          expectedAnswer.medicineNameEn,
          expectedAnswer.medicineNameMr,
          ...(expectedAnswer.medicineAliases ?? []),
        ]
          .filter((t): t is string => Boolean(t))
          .map((t) => normalizeMarathiAnswerText(t));

        isCorrect = targets.some((t) => norm.includes(t));
        normalizedSummary = isCorrect ? `med:${expectedAnswer.medicineNameEn}` : 'med_mismatch';
        reason = isCorrect ? 'Exact medicine name/alias matched' : 'Medicine name did not match approved record';
      }
      break;
    }
  }

  // When provider supplies no confidence score (e.g. Meta Muse), never assume high confidence
  // if no domain entity could be extracted at all — distinguish recognition failure from misunderstanding.
  const noEntityExtracted =
    normalizedSummary === 'unrecognized_food_relation' ||
    normalizedSummary === 'no_timing_extracted' ||
    normalizedSummary === 'no_qty_extracted' ||
    normalizedSummary === 'no_freq_extracted' ||
    normalizedSummary === 'no_duration_extracted';

  if (inputMode === 'voice' && input.confidenceAvailable === false && noEntityExtracted) {
    return {
      outcome: 'UNCERTAIN_RECOGNITION',
      newQuestionStatus: 'UNVERIFIED',
      newAttemptCount: currentAttemptCount,
      normalizedSummary: `uncertain_no_confidence:${normalizedSummary}`,
      feedbackTextMarathi: FIXED_MARATHI_PROMPTS.UI_TEACHBACK_UNCERTAIN_RECOGNITION.text,
      approvedInstructionReplayMarathi: null,
      contactClinicianOffer: false,
      reason: 'Speech provider does not supply confidence and no recognized answer entity was extracted; request clarification or touch selection',
    };
  }

  return buildEvaluationOutcome({
    isCorrect,
    uncertain: false,
    currentAttemptCount,
    approvedInstructionMarathi,
    normalizedSummary,
    reason,
  });
}

function buildEvaluationOutcome(params: {
  isCorrect: boolean;
  uncertain: boolean;
  currentAttemptCount: number;
  approvedInstructionMarathi: string;
  normalizedSummary: string;
  reason: string;
}): AnswerEvaluationResult {
  const nextAttempt = params.currentAttemptCount + 1;

  if (params.isCorrect) {
    const isFirst = params.currentAttemptCount === 0;
    return {
      outcome: isFirst ? 'CORRECT_FIRST_ATTEMPT' : 'CORRECT_AFTER_EXPLANATION',
      newQuestionStatus: isFirst ? 'VERIFIED_FIRST_ATTEMPT' : 'VERIFIED_AFTER_EXPLANATION',
      newAttemptCount: nextAttempt,
      normalizedSummary: params.normalizedSummary,
      feedbackTextMarathi: isFirst
        ? FIXED_MARATHI_PROMPTS.UI_TEACHBACK_AFFIRM_FIRST.text
        : FIXED_MARATHI_PROMPTS.UI_TEACHBACK_AFFIRM_RETRY.text,
      approvedInstructionReplayMarathi: null,
      contactClinicianOffer: false,
      reason: params.reason,
    };
  }

  // Incorrect answer: check if initial learning cycle limit (2 unsuccessful attempts) reached
  if (nextAttempt >= MAX_INITIAL_MISUNDERSTANDING_ATTEMPTS) {
    return {
      outcome: 'HUMAN_ASSISTANCE_REQUIRED',
      newQuestionStatus: 'HUMAN_ASSISTANCE_REQUIRED',
      newAttemptCount: nextAttempt,
      normalizedSummary: params.normalizedSummary,
      feedbackTextMarathi: `${renderTeachbackReexplanationMarathi(params.approvedInstructionMarathi)} ${FIXED_MARATHI_PROMPTS.UI_TEACHBACK_HUMAN_ASSISTANCE.text}`,
      approvedInstructionReplayMarathi: params.approvedInstructionMarathi,
      contactClinicianOffer: true,
      reason: `${params.reason} (escalated after ${nextAttempt} unsuccessful attempts)`,
    };
  }

  return {
    outcome: 'INCORRECT_RETRY',
    newQuestionStatus: 'UNVERIFIED',
    newAttemptCount: nextAttempt,
    normalizedSummary: params.normalizedSummary,
    feedbackTextMarathi: renderTeachbackReexplanationMarathi(params.approvedInstructionMarathi),
    approvedInstructionReplayMarathi: params.approvedInstructionMarathi,
    contactClinicianOffer: false,
    reason: params.reason,
  };
}

export function computeTeachbackProgress(
  statuses: TeachbackQuestionStatus[]
): TeachbackProgressSummary {
  const totalQuestions = statuses.length;
  const verifiedFirstAttempt = statuses.filter((s) => s === 'VERIFIED_FIRST_ATTEMPT').length;
  const verifiedAfterExplanation = statuses.filter((s) => s === 'VERIFIED_AFTER_EXPLANATION').length;
  const unverified = statuses.filter((s) => s === 'UNVERIFIED').length;
  const humanAssistanceRequired = statuses.filter((s) => s === 'HUMAN_ASSISTANCE_REQUIRED').length;
  const pending = statuses.filter((s) => s === 'PENDING' || s === 'ASKED').length;

  const verifiedTotal = verifiedFirstAttempt + verifiedAfterExplanation;
  const fullyUnderstood =
    totalQuestions > 0 && verifiedTotal === totalQuestions && humanAssistanceRequired === 0 && unverified === 0;
  const percentVerified =
    totalQuestions === 0 ? 0 : Math.round((verifiedTotal / totalQuestions) * 100);

  return {
    totalQuestions,
    verifiedFirstAttempt,
    verifiedAfterExplanation,
    unverified,
    humanAssistanceRequired,
    pending,
    fullyUnderstood,
    percentVerified,
  };
}
