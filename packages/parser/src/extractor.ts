// purpose: Deterministic clinical slot extractor (drug, strength, form, dose, slots, food, days, prn, note) and card validator.
import {
  RxItemSchema,
  type DrugEntry,
  type FoodRelation,
  type MedForm,
  type RxItem,
  type SlotCode,
} from '@vani/schema';
import {
  DICTIONARY_VERSION,
  getAllKnownDrugTerms,
  lookupDrugById,
  lookupExactDrug,
  normalizeDrugKey,
  suggestNearestDrugs,
  type DrugMatchSource,
  type DrugSuggestion,
} from './dictionary.js';
import { detectVoiceApprovalCommand } from './dictation.js';
import { normalizePrescriptionText, tokenizeSegment } from './normalizer.js';
import { identifyMedicineSegments } from './segmenter.js';

export type CardStatus = 'red' | 'amber' | 'green';
export type FrequencyLabel = 'OD' | 'BD' | 'TDS' | 'QID' | 'HS' | 'SOS' | 'STAT' | 'WEEKLY';

export interface ParsedCard {
  idx: number;
  rawSegment: string;
  drugId: string | null;
  drugName: string;
  strength: string | null;
  form: MedForm | null;
  dosePerIntake: number | null;
  slots: SlotCode[];
  food: FoodRelation | null;
  days: number | null;
  prn: boolean;
  note: string | null;
  frequencyLabel: FrequencyLabel | null;
  isFourPartRegimen: boolean;
  status: CardStatus;
  missingFields: string[];
  errors: string[];
  warnings: string[];
  suggestions: DrugSuggestion[];
  rxItem: RxItem | null;
}

export interface ParsePrescriptionResult {
  rawText: string;
  normalizedText: string;
  dictionaryVersion: string;
  cards: ParsedCard[];
  canLock: boolean;
  hasRedFlags: boolean;
  hasAmberWarnings: boolean;
  isVoiceApprovalAttempt: boolean;
  rxItems: RxItem[];
}

const NUMBER_WORDS: Record<string, number> = {
  half: 0.5,
  aadha: 0.5,
  adha: 0.5,
  one: 1,
  ek: 1,
  two: 2,
  do: 2,
  three: 3,
  teen: 3,
  four: 4,
  chaar: 4,
  char: 4,
  five: 5,
  paanch: 5,
  panch: 5,
  six: 6,
  chhe: 6,
  seven: 7,
  saat: 7,
  sat: 7,
  eight: 8,
  aath: 8,
  ten: 10,
  das: 10,
  twelve: 12,
  fourteen: 14,
  fifteen: 15,
  pandrah: 15,
  twenty: 20,
  thirty: 30,
};

function parseNumToken(raw: string): number | null {
  const lower = raw.toLowerCase().trim();
  if (lower in NUMBER_WORDS) return NUMBER_WORDS[lower]!;
  if (lower === '1/2') return 0.5;
  const parsed = Number(lower);
  return Number.isFinite(parsed) ? parsed : null;
}

const FORM_PATTERNS: Array<{ form: MedForm; regex: RegExp }> = [
  { form: 'tablet', regex: /\b(?:tab(?:let)?s?|goli(?:ya|yan)?)\b/i },
  { form: 'capsule', regex: /\b(?:cap(?:sule)?s?)\b/i },
  { form: 'syrup', regex: /\b(?:syp|syrup)\b/i },
  { form: 'suspension', regex: /\b(?:susp(?:ension)?)\b/i },
  { form: 'drops', regex: /\b(?:eye\s+drops?|ear\s+drops?|nasal\s+drops?|drops?|boond)\b/i },
  { form: 'inhaler', regex: /\b(?:inhaler|mdi|rotacap)\b/i },
  { form: 'ointment', regex: /\b(?:oint(?:ment)?|malam)\b/i },
  { form: 'cream', regex: /\bcream\b/i },
  { form: 'gel', regex: /\bgel\b/i },
  { form: 'injection', regex: /\b(?:inj(?:ection)?|sui)\b/i },
  { form: 'sachet', regex: /\b(?:sachets?|powder|pudi)\b/i },
  { form: 'spray', regex: /\b(?:nasal\s+spray|spray)\b/i },
];

const UNSUPPORTED_PATTERNS: Array<{ regex: RegExp; label: string }> = [
  { regex: /\b(?:taper(?:ing)?|step\s+down|reduce\s+gradually|taper\s+gradually)\b/i, label: 'Dose tapering schedule requires manual review' },
  { regex: /\b(?:alternate\s+days?|every\s+other\s+day|ek\s+din\s+chhod\s+kar)\b/i, label: 'Alternate-day dosing schedule is not supported' },
  { regex: /\b(?:alternate\s+with|switch\s+to)\b/i, label: 'Alternating/switching medicine schedule is not supported' },
  { regex: /\b(?:mg\s*\/\s*kg|per\s+kg|weight[-\s]based)\b/i, label: 'Weight-based dosing calculation requires manual dose' },
  { regex: /\b(?:if\s+fever\s+(?:above|over|>)|if\s+bp\s+(?:above|over|>)|if\s+sugar\s+(?:above|over|>))\b/i, label: 'Conditional threshold dosing is not supported' },
  { regex: /\b(?:titrate|adjust\s+dose|increase\s+dose\s+by|decrease\s+dose\s+by)\b/i, label: 'Dynamic dose titration requires manual specification' },
  { regex: /\b(?:as\s+directed\s+earlier|same\s+as\s+before|continue\s+previous|usual\s+dose)\b/i, label: 'Implicit reference to unspecified prior dose' },
];

const KNOWN_SPECIAL_NOTES: Array<{ regex: RegExp; normalized: string }> = [
  { regex: /\b(?:with\s+warm\s+water|garm\s+paani\s+ke\s+saath|garam\s+pani\s+ke\s+sath|garam\s+paani)\b/i, normalized: 'Take with warm water' },
  { regex: /\b(?:shake\s+well(?:\s+before\s+use)?)\b/i, normalized: 'Shake well before use' },
  { regex: /\b(?:complete\s+(?:the\s+)?full\s+course|poora\s+course\s+karein)\b/i, normalized: 'Complete the full course' },
  { regex: /\b(?:swallow\s+whole|do\s+not\s+chew)\b/i, normalized: 'Swallow whole; do not chew' },
  { regex: /\b(?:rinse\s+mouth\s+after\s+use)\b/i, normalized: 'Rinse mouth after use' },
  { regex: /\b(?:apply\s+(?:a\s+)?thin\s+layer|apply\s+locally|affected\s+area\s+par\s+lagaye)\b/i, normalized: 'Apply thin layer locally' },
  { regex: /\b(?:dissolve\s+in\s+(?:1|one)\s*(?:l|liter|litre)\s+water)\b/i, normalized: 'Dissolve in 1 litre of drinking water' },
  { regex: /\b(?:in\s+both\s+eyes|dono\s+aankhon\s+mein)\b/i, normalized: 'Instill in both eyes' },
  { regex: /\b(?:in\s+affected\s+eye)\b/i, normalized: 'Instill in affected eye' },
  { regex: /\b(?:for\s+fever|bukhar\s+ke\s+liye)\b/i, normalized: 'For fever' },
  { regex: /\b(?:for\s+pain|dard\s+ke\s+liye)\b/i, normalized: 'For pain' },
  { regex: /\b(?:for\s+acidity|for\s+gas)\b/i, normalized: 'For acidity' },
  { regex: /\b(?:for\s+wheezing|saans\s+phoolne\s+par)\b/i, normalized: 'For wheezing' },
  { regex: /\b(?:for\s+nausea|for\s+vomiting|ulti\s+ke\s+liye)\b/i, normalized: 'For nausea / vomiting' },
];

const KNOWN_TERMS = getAllKnownDrugTerms();

function extractDrugCandidate(segment: string): {
  entry: DrugEntry | null;
  matchedBy: DrugMatchSource | null;
  candidateName: string | null;
  remainingText: string;
} {
  const normSegment = normalizeDrugKey(segment);
  const hasDevanagari = /[\u0900-\u097F]/.test(normSegment);

  for (const known of KNOWN_TERMS) {
    if (known.isDevanagari && !hasDevanagari) continue;
    if (!normSegment.includes(known.term)) continue;
    const escaped = known.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(?:^|\\s)${escaped}(?=\\s|$)`, 'i');
    if (regex.test(normSegment)) {
      const escapedRaw = known.rawTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
      const stripRegex = known.isDevanagari
        ? new RegExp(`(?:^|\\s)${escapedRaw}(?=\\s|$)`, 'i')
        : new RegExp(`\\b${escapedRaw}\\b`, 'i');
      const altStripRegex = known.isDevanagari
        ? new RegExp(`(?:^|\\s)${escaped}(?=\\s|$)`, 'i')
        : new RegExp(`\\b${escaped}\\b`, 'i');
      const remaining = stripRegex.test(segment)
        ? segment.replace(stripRegex, ' ')
        : segment.replace(altStripRegex, ' ');
      return {
        entry: known.entry,
        matchedBy: known.matchedBy,
        candidateName: known.entry.genericName,
        remainingText: remaining,
      };
    }
  }

  const candidateRegex =
    /^(?:\s*(?:tab(?:let)?s?|cap(?:sule)?s?|syp|syrup|susp(?:ension)?|inj(?:ection)?|eye\s+drops?|ear\s+drops?|nasal\s+drops?|drops?|inhaler|oint(?:ment)?|cream|gel|sachet|spray)\s+)?([a-zA-Z][a-zA-Z0-9-]{2,}(?:\s+[a-zA-Z][a-zA-Z0-9-]{2,})?)/i;
  const match = segment.match(candidateRegex);
  if (match && match[1]) {
    const candidate = match[1]
      .replace(
        /\b(?:od|bd|tds|qid|hs|sos|stat|prn|once|twice|thrice|morning|afternoon|evening|night|subah|dopahar|shaam|raat|after|before|with|empty|khane|khali|for|days?|din|weeks?|months?|mg|ml|mcg|iu|x\d+[dw]?)\b.*/i,
        ''
      )
      .trim();
    if (candidate.length >= 2) {
      const exact = lookupExactDrug(candidate);
      if (exact) {
        return {
          entry: exact.entry,
          matchedBy: exact.matchedBy,
          candidateName: exact.entry.genericName,
          remainingText: segment.replace(candidate, ' '),
        };
      }
      return {
        entry: null,
        matchedBy: null,
        candidateName: candidate,
        remainingText: segment.replace(candidate, ' '),
      };
    }
  }

  return { entry: null, matchedBy: null, candidateName: null, remainingText: segment };
}

function extractStrength(
  segment: string,
  entry: DrugEntry | null
): { strength: string | null; textWithoutStrength: string; errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];

  // Range strength ambiguity e.g. "500-650mg"
  const rangeStrength = segment.match(/\b\d+\s*(?:-|to)\s*\d+\s*(?:mg|mcg|g|iu|%)\b/i);
  if (rangeStrength) {
    errors.push(`Ambiguous strength range "${rangeStrength[0]}"`);
    return { strength: null, textWithoutStrength: segment, errors, warnings };
  }

  // Combination & ratio strengths first (e.g. 250mg/5ml, 400mg/325mg, 100mg/15mg/325mg, 100mcg/6mcg, 10g/15ml)
  const ratioRegex =
    /\b(\d+(?:\.\d+)?)\s*(mg|mcg|g|iu)\s*(?:\/\s*(\d*(?:\.\d+)?)\s*(mg|mcg|g|iu|ml)){1,2}\b/gi;
  const ratioMatches = [...segment.matchAll(ratioRegex)];
  if (ratioMatches.length > 1) {
    errors.push(`Multiple strengths found (${ratioMatches.map((m) => m[0]).join(', ')})`);
    return { strength: null, textWithoutStrength: segment, errors, warnings };
  }
  if (ratioMatches.length === 1) {
    const raw = ratioMatches[0]![0];
    const normalized = raw.replace(/\s+/g, '').toLowerCase();
    return { strength: normalized, textWithoutStrength: segment.replace(raw, ' '), errors, warnings };
  }

  // Standard strengths (mg, mcg, ug, gm, g, iu, %)
  const stdRegex = /\b(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:(mg|mcg|ug|gm|g|iu)\b|(%)(?=\s|$|[,;.)]))/gi;
  const stdMatches = [...segment.matchAll(stdRegex)];
  if (stdMatches.length > 1) {
    errors.push(`Multiple strengths found (${stdMatches.map((m) => m[0]).join(', ')})`);
    return { strength: null, textWithoutStrength: segment, errors, warnings };
  }
  if (stdMatches.length === 1) {
    const m = stdMatches[0]!;
    const numPart = m[1]!.replace(/,/g, '');
    const unitRaw = (m[2] ?? m[3] ?? '').toLowerCase();
    const unitPart = unitRaw === 'gm' ? 'g' : unitRaw === 'ug' ? 'mcg' : unitRaw;
    const strength = `${numPart}${unitPart}`;
    if (
      entry &&
      entry.allowedStrengths.length > 0 &&
      !entry.allowedStrengths.some((s) => s.toLowerCase() === strength.toLowerCase())
    ) {
      warnings.push(
        `Strength ${strength} is outside standard seed strengths (${entry.allowedStrengths.join(', ')})`
      );
    }
    return {
      strength,
      textWithoutStrength: segment.replace(m[0], ' '),
      errors,
      warnings,
    };
  }

  // Bare number matching entry.allowedStrengths (e.g. "Paracetamol 650 1-0-1", "Pan 40 empty stomach", "Azithromycin 500 OD x3d")
  if (entry && entry.allowedStrengths.length > 0) {
    // Strip regimen, duration, and explicit dose phrases before probing bare strength numbers
    const probeText = segment
      .replace(/\b\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?){2,3}\b/g, ' ')
      .replace(/\b(?:for\s+|x|×)?\s*\d+\s*(?:days?|d|din|divas|weeks?|wks?|w|hafte?|months?|mos?|mahin[ae])\b/gi, ' ')
      .replace(/\b\d+(?:\.\d+)?\s*(?:tab(?:let)?s?|goli(?:ya|yan)?|cap(?:sule)?s?|ml|drops?|boond|puffs?|sachets?|units?)\b/gi, ' ');

    const bareNums = [...probeText.matchAll(/\b(\d+(?:\.\d+)?)\b/g)];
    for (const numMatch of bareNums) {
      const val = numMatch[1]!;
      const matchingAllowed = entry.allowedStrengths.filter((allowed) => {
        const m = allowed.match(/^(\d+(?:\.\d+)?)(mg|mcg|g|iu|%)$/i);
        return m !== null && m[1] === val;
      });
      if (matchingAllowed.length === 1) {
        const matchedStrength = matchingAllowed[0]!;
        const removeRegex = new RegExp(`\\b${val.replace('.', '\\.')}\\b`);
        return {
          strength: matchedStrength,
          textWithoutStrength: segment.replace(removeRegex, ' '),
          errors,
          warnings,
        };
      }
    }
  }

  return { strength: null, textWithoutStrength: segment, errors, warnings };
}

function extractForm(
  segment: string,
  entry: DrugEntry | null
): { form: MedForm | null; warnings: string[] } {
  const warnings: string[] = [];
  for (const fp of FORM_PATTERNS) {
    if (fp.regex.test(segment)) {
      if (entry && !entry.allowedForms.includes(fp.form)) {
        warnings.push(
          `Form '${fp.form}' is unusual for ${entry.genericName} (allowed: ${entry.allowedForms.join(', ')})`
        );
      }
      return { form: fp.form, warnings };
    }
  }
  if (entry) {
    return { form: entry.form, warnings };
  }
  return { form: null, warnings };
}

interface RegimenExtraction {
  frequency: FrequencyLabel | null;
  slots: SlotCode[];
  dosePerIntake: number | null;
  isFourPartRegimen: boolean;
  errors: string[];
  warnings: string[];
}

function extractRegimenNotation(text: string): RegimenExtraction {
  const errors: string[] = [];
  const warnings: string[] = [];
  const match = text.match(
    /\b(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?\b/
  );
  if (!match) {
    return {
      frequency: null,
      slots: [],
      dosePerIntake: null,
      isFourPartRegimen: false,
      errors,
      warnings,
    };
  }

  const rawSlots = match.slice(1).filter((v): v is string => v !== undefined).map(Number);
  const nonZeroValues = rawSlots.filter((n) => n > 0);
  if (nonZeroValues.length === 0) {
    errors.push(`Zero-dose regimen "${match[0]}" is invalid`);
    return {
      frequency: null,
      slots: [],
      dosePerIntake: null,
      isFourPartRegimen: false,
      errors,
      warnings,
    };
  }

  const uniqueNonZero = new Set(nonZeroValues);
  if (uniqueNonZero.size > 1) {
    errors.push(`Uneven dose regimen "${match[0]}" is ambiguous; specify each timing separately`);
    return {
      frequency: null,
      slots: [],
      dosePerIntake: null,
      isFourPartRegimen: false,
      errors,
      warnings,
    };
  }

  const dosePerIntake = nonZeroValues[0]!;

  if (rawSlots.length === 4) {
    warnings.push(`Four-part schedule "${match[0]}" requires explicit confirmation`);
    return {
      frequency: 'QID',
      slots: ['M', 'A', 'N'],
      dosePerIntake,
      isFourPartRegimen: true,
      errors,
      warnings,
    };
  }

  const slotMap: SlotCode[] = ['M', 'A', 'N'];
  const slots: SlotCode[] = [];
  rawSlots.forEach((val, idx) => {
    if (val > 0 && slotMap[idx]) {
      slots.push(slotMap[idx]!);
    }
  });

  let frequency: FrequencyLabel | null = null;
  if (slots.length === 1) frequency = 'OD';
  else if (slots.length === 2) frequency = 'BD';
  else if (slots.length === 3) frequency = 'TDS';

  return {
    frequency,
    slots,
    dosePerIntake,
    isFourPartRegimen: false,
    errors,
    warnings,
  };
}

function extractFrequencyAndSlots(
  text: string,
  regimen: RegimenExtraction
): {
  frequencyLabel: FrequencyLabel | null;
  slots: SlotCode[];
  prn: boolean;
  isFourPartRegimen: boolean;
  errors: string[];
  warnings: string[];
} {
  const errors = [...regimen.errors];
  const warnings = [...regimen.warnings];
  const foundFreqs = new Set<FrequencyLabel>();
  let isFourPartRegimen = regimen.isFourPartRegimen;

  if (regimen.frequency) {
    foundFreqs.add(regimen.frequency);
  }

  const freqRules: Array<{ code: FrequencyLabel; regex: RegExp }> = [
    {
      code: 'OD',
      regex: /\b(?:od|once\s+(?:daily|a\s+day)|din\s+mein\s+ek\s+baar|roz\s+ek\s+baar|ek\s+baar\s+roz|divsatun\s+ekda)\b/i,
    },
    {
      code: 'BD',
      regex: /\b(?:bd|bid|twice\s+(?:daily|a\s+day)|2\s+times\s+(?:daily|a\s+day)|two\s+times\s+(?:daily|a\s+day)|din\s+mein\s+do\s+baar|do\s+baar|don\s+vela)\b/i,
    },
    {
      code: 'TDS',
      regex: /\b(?:tds|tid|thrice\s+(?:daily|a\s+day)|3\s+times\s+(?:daily|a\s+day)|three\s+times\s+(?:daily|a\s+day)|din\s+mein\s+teen\s+baar|teen\s+baar|teen\s+vela)\b/i,
    },
    {
      code: 'QID',
      regex: /\b(?:qid|4\s+times\s+(?:daily|a\s+day)|four\s+times\s+(?:daily|a\s+day)|din\s+mein\s+chaar\s+baar|chaar\s+baar)\b/i,
    },
    {
      code: 'HS',
      regex: /\b(?:hs|at\s+bedtime|bedtime|before\s+sleep(?:ing)?|sone\s+se\s+pehle|zopnyapurvi)\b/i,
    },
    {
      code: 'SOS',
      regex: /\b(?:sos|prn|as\s+needed|when\s+needed|garaj\s+aslyas|zaroorat\s+padne\s+par|jab\s+zaroorat\s+ho)\b/i,
    },
    { code: 'STAT', regex: /\b(?:stat|immediately|abhi\s+turant)\b/i },
    {
      code: 'WEEKLY',
      regex: /\b(?:weekly|once\s+(?:a\s+week|weekly)|hafte\s+mein\s+ek\s+baar|every\s+week)\b/i,
    },
  ];

  for (const rule of freqRules) {
    if (rule.regex.test(text)) {
      foundFreqs.add(rule.code);
    }
  }

  if (foundFreqs.has('QID') && !isFourPartRegimen) {
    isFourPartRegimen = true;
    warnings.push('Four-part QID schedule requires explicit confirmation');
  }

  // Compatible pair: OD + HS -> HS
  if (foundFreqs.size === 2 && foundFreqs.has('OD') && foundFreqs.has('HS')) {
    foundFreqs.delete('OD');
  }

  // Extract explicit slot words
  const explicitSlotSet = new Set<SlotCode>(regimen.slots);
  if (/\b(?:morning|subah|savere|sakali|breakfast|nashte?\s+ke\s+(?:baad|pehle))\b/i.test(text)) {
    explicitSlotSet.add('M');
  }
  if (/\b(?:afternoon|dopahar|dupari|noon|lunch)\b/i.test(text)) {
    explicitSlotSet.add('A');
  }
  if (/\b(?:evening|shaam|sham|night|raat|rat|ratri|bedtime|hs|dinner|sone\s+se\s+pehle|zopnyapurvi)\b/i.test(text)) {
    explicitSlotSet.add('N');
  }

  const orderedExplicit: SlotCode[] = (['M', 'A', 'N'] as SlotCode[]).filter((s) =>
    explicitSlotSet.has(s)
  );

  if (foundFreqs.size === 0 && orderedExplicit.length >= 2) {
    if (orderedExplicit.length === 2) foundFreqs.add('BD');
    else if (orderedExplicit.length === 3) foundFreqs.add('TDS');
  } else if (foundFreqs.size === 0 && orderedExplicit.length === 1) {
    foundFreqs.add('OD');
  }

  if (foundFreqs.size > 1) {
    errors.push(`Conflicting frequencies detected: ${[...foundFreqs].join(', ')}`);
    return {
      frequencyLabel: null,
      slots: orderedExplicit,
      prn: foundFreqs.has('SOS'),
      isFourPartRegimen,
      errors,
      warnings,
    };
  }

  const frequencyLabel = foundFreqs.size === 1 ? [...foundFreqs][0]! : null;
  const prn = frequencyLabel === 'SOS';

  // Check frequency vs explicit timing slot mismatch (e.g. OD with M+A+N)
  if (
    regimen.slots.length === 0 &&
    orderedExplicit.length > 0 &&
    frequencyLabel &&
    !isFourPartRegimen
  ) {
    if (frequencyLabel === 'OD' && orderedExplicit.length > 1) {
      errors.push(`Frequency OD conflicts with ${orderedExplicit.length} timing slots (${orderedExplicit.join('-')})`);
    } else if (frequencyLabel === 'BD' && orderedExplicit.length === 3) {
      errors.push(`Frequency BD conflicts with 3 timing slots (${orderedExplicit.join('-')})`);
    }
  }

  // Default slots from frequency when no explicit slot words were spoken
  let finalSlots = orderedExplicit;
  if (finalSlots.length === 0 && frequencyLabel && !prn) {
    if (frequencyLabel === 'OD' || frequencyLabel === 'STAT' || frequencyLabel === 'WEEKLY') {
      finalSlots = ['M'];
    } else if (frequencyLabel === 'HS') {
      finalSlots = ['N'];
    } else if (frequencyLabel === 'BD') {
      finalSlots = ['M', 'N'];
    } else if (frequencyLabel === 'TDS' || frequencyLabel === 'QID') {
      finalSlots = ['M', 'A', 'N'];
    }
  }

  return {
    frequencyLabel,
    slots: finalSlots,
    prn,
    isFourPartRegimen,
    errors,
    warnings,
  };
}

function extractDosePerIntake(
  textWithoutStrength: string,
  form: MedForm | null,
  regimenDose: number | null,
  frequencyLabel: FrequencyLabel | null,
  hasStrength: boolean
): { dosePerIntake: number | null; errors: string[] } {
  const errors: string[] = [];

  const rangeQtyMatch = textWithoutStrength.match(
    /\b(\d+(?:\.\d+)?)\s*(?:-|to|se|ya|or)\s*(\d+(?:\.\d+)?)\s*(tab(?:let)?s?|goli(?:ya|yan)?|cap(?:sule)?s?|ml|drops?|boond|puffs?|sachets?|pudi|units?)\b/i
  );
  if (rangeQtyMatch) {
    errors.push(`Ambiguous dose range "${rangeQtyMatch[0]}" requires single explicit dose`);
    return { dosePerIntake: null, errors };
  }

  const negOrZero = textWithoutStrength.match(
    /(?:^|\s)(-\d+(?:\.\d+)?|0)\s*(tab(?:let)?s?|goli|cap(?:sule)?s?|ml|drops?|puffs?|sachets?|units?)\b/i
  );
  if (negOrZero) {
    errors.push(`Non-positive dose "${negOrZero[0].trim()}" is invalid`);
    return { dosePerIntake: null, errors };
  }

  if (/\b(?:tsp|teaspoon|tablespoon|tbsp|spoon|chammach)\b/i.test(textWithoutStrength)) {
    errors.push('Spoon measurement ("tsp/chammach") is ambiguous; specify explicit mL');
    return { dosePerIntake: null, errors };
  }

  const explicitQtyRegex =
    /\b(\d+(?:\.\d+)?|1\/2|half|aadha|adha|one|ek|two|do|three|teen|four|chaar|char|five|paanch|panch|six|seven|eight|ten|das|fifteen|pandrah)\s*(tab(?:let)?s?|goli(?:ya|yan)?|cap(?:sule)?s?|ml|drops?|boond|puffs?|sachets?|pudi|applications?|units?)\b/gi;
  const qtyMatches = [...textWithoutStrength.matchAll(explicitQtyRegex)];

  if (qtyMatches.length > 0) {
    const first = qtyMatches[0]!;
    const qty = parseNumToken(first[1]!);
    if (qtyMatches.length > 1) {
      const qty2 = parseNumToken(qtyMatches[1]![1]!);
      if (qty2 !== qty) {
        errors.push(`Conflicting doses found: "${first[0]}" and "${qtyMatches[1]![0]}"`);
        return { dosePerIntake: null, errors };
      }
    }
    if (regimenDose !== null && qty !== null && regimenDose !== qty) {
      errors.push(`Conflicting doses between regimen (${regimenDose}) and explicit dose (${qty})`);
      return { dosePerIntake: null, errors };
    }
    return { dosePerIntake: qty, errors };
  }

  if (regimenDose !== null) {
    return { dosePerIntake: regimenDose, errors };
  }

  if (
    /\b(?:apply\s+(?:a\s+)?thin\s+layer)\b/i.test(textWithoutStrength) &&
    (form === 'ointment' || form === 'cream' || form === 'gel')
  ) {
    return { dosePerIntake: 1, errors };
  }

  // Solid oral forms with explicit non-SOS frequency & strength default to 1 unit per intake;
  // liquids/drops/inhalers or SOS without explicit dose/strength require explicit dose.
  if (
    frequencyLabel &&
    frequencyLabel !== 'SOS' &&
    hasStrength &&
    (form === 'tablet' || form === 'capsule' || form === 'sachet' || form === 'spray')
  ) {
    return { dosePerIntake: 1, errors };
  }

  if (frequencyLabel === 'SOS' && hasStrength && (form === 'tablet' || form === 'capsule')) {
    return { dosePerIntake: 1, errors };
  }

  return { dosePerIntake: null, errors };
}

function extractFoodRelation(text: string): { food: FoodRelation | null; errors: string[] } {
  const errors: string[] = [];
  const matches = new Set<FoodRelation>();

  if (/\b(?:empty\s+stomach|khali\s+pet|khaali\s+pet|bhookhe\s+pet|bhukhe\s+pet|rikamya\s+poti)\b/i.test(text)) {
    matches.add('empty');
  }
  if (
    /\b(?:before\s+(?:food|meals?|eating|breakfast|lunch|dinner)|khane\s+se\s+pehle|khaane\s+se\s+pehle|bhojan\s+se\s+pehle|jevnapurvi|\bac\b)\b/i.test(
      text
    )
  ) {
    matches.add('before');
  }
  if (
    /\b(?:after\s+(?:food|meals?|eating|breakfast|lunch|dinner)|khane\s+ke\s+baad|khaane\s+ke\s+baad|bhojan\s+ke\s+baad|nashte?\s+ke\s+baad|jevnanantar|\bpc\b)\b/i.test(
      text
    )
  ) {
    matches.add('after');
  }
  if (/\b(?:with\s+(?:food|meals?)|khane\s+ke\s+saath|khane\s+ke\s+sath|jevnasobat)\b/i.test(text)) {
    matches.add('with');
  }

  if (matches.size === 2 && matches.has('empty') && matches.has('before')) {
    matches.delete('before');
  }

  if (matches.size > 1) {
    errors.push(`Conflicting food relations detected: ${[...matches].join(', ')}`);
    return { food: null, errors };
  }

  return { food: matches.size === 1 ? [...matches][0]! : null, errors };
}

function extractDurationDays(text: string): { days: number | null; errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];

  const rangeMatch = text.match(
    /\b(\d+)\s*(?:-|to|se|or|ya)\s*(\d+)\s*(days?|d|din|divas|weeks?|wks?|w|hafte?|months?|mos?|mahin[ae])\b/i
  );
  if (rangeMatch) {
    errors.push(`Ambiguous duration range "${rangeMatch[0]}" requires single explicit duration`);
    return { days: null, errors, warnings };
  }

  // Compact shorthand like x3d, x5d, x2w
  const compactMatches = [...text.matchAll(/\b(?:x|×)\s*(\d+)\s*(d|days?|w|wks?|weeks?)\b/gi)];
  const stdDurRegex =
    /\b(\d+|one|ek|two|do|three|teen|four|chaar|char|five|paanch|panch|six|chhe|seven|saat|sat|ten|das|fourteen|fifteen|pandrah|twenty|thirty)\s*(days?|d\b|din|divas|weeks?|wks?|w\b|hafte?|hafta|months?|mos?|mahin[ae])(?:\s+ke\s+liye)?/gi;
  const stdMatches = [...text.matchAll(stdDurRegex)];

  const parsedDays: number[] = [];

  for (const m of compactMatches) {
    const val = Number(m[1]);
    if (!Number.isFinite(val) || val <= 0) {
      errors.push(`Invalid duration "${m[0]}"`);
      continue;
    }
    const unit = m[2]!.toLowerCase();
    parsedDays.push(unit.startsWith('w') ? val * 7 : val);
  }

  for (const m of stdMatches) {
    const val = parseNumToken(m[1]!);
    if (val === null || val <= 0) {
      errors.push(`Invalid duration "${m[0]}"`);
      continue;
    }
    const rawUnit = m[2]!.toLowerCase();
    if (/^(?:days?|d|din|divas)$/.test(rawUnit)) parsedDays.push(Math.round(val));
    else if (/^(?:weeks?|wks?|w|hafte?|hafta)$/.test(rawUnit)) parsedDays.push(Math.round(val * 7));
    else parsedDays.push(Math.round(val * 30));
  }

  if (parsedDays.length === 0) {
    return { days: null, errors, warnings };
  }

  const distinct = new Set(parsedDays);
  if (distinct.size > 1) {
    errors.push(`Conflicting durations found: ${[...distinct].join(' vs ')} days`);
    return { days: null, errors, warnings };
  }

  const days = parsedDays[0]!;
  if (days > 180) {
    warnings.push(`Extended duration (${days} days) requires explicit doctor confirmation`);
  }

  return { days, errors, warnings };
}

function extractSpecialAndUnsupported(text: string): {
  note: string | null;
  errors: string[];
} {
  const errors: string[] = [];
  for (const pat of UNSUPPORTED_PATTERNS) {
    if (pat.regex.test(text)) {
      errors.push(pat.label);
    }
  }
  if (detectVoiceApprovalCommand(text)) {
    errors.push('Voice lock/approval command is prohibited; Safety Lock requires manual tap or Ctrl+Enter');
  }

  const notes: string[] = [];
  for (const pat of KNOWN_SPECIAL_NOTES) {
    if (pat.regex.test(text)) {
      notes.push(pat.normalized);
    }
  }

  return {
    note: notes.length > 0 ? notes.join('; ') : null,
    errors,
  };
}

function parseMgStrength(strength: string): number | null {
  const m = strength.match(/^(\d+(?:\.\d+)?)(mg|mcg|g)$/i);
  if (!m) return null;
  const val = Number(m[1]);
  const unit = m[2]!.toLowerCase();
  if (unit === 'mg') return val;
  if (unit === 'g') return val * 1000;
  if (unit === 'mcg') return val / 1000;
  return null;
}

export function evaluateSingleCard(card: ParsedCard): ParsedCard {
  const entry = card.drugId ? lookupDrugById(card.drugId) : null;
  const missingFields: string[] = [];
  const errors = [...card.errors.filter((e) => !e.startsWith('Unknown drug'))];
  const warnings = [...card.warnings.filter((w) => !w.startsWith('Duplicate drug') && !w.startsWith('Calculated daily dose'))];

  if (!card.drugId || !entry) {
    missingFields.push('drug');
    if (!errors.some((e) => e.includes('Unknown drug'))) {
      errors.unshift(
        card.drugName
          ? `Unknown drug "${card.drugName}" — select from dictionary suggestions`
          : 'Unknown or missing drug name'
      );
    }
  }

  if (!card.strength) missingFields.push('strength');
  if (!card.form) missingFields.push('form');
  if (card.dosePerIntake === null || card.dosePerIntake <= 0) missingFields.push('dosePerIntake');
  if (!card.prn && card.slots.length === 0) missingFields.push('slots');
  if (!card.food) missingFields.push('food');
  if (!card.prn && (card.days === null || card.days <= 0)) missingFields.push('days');

  if (card.prn && !card.note && !warnings.some((w) => w.includes('SOS'))) {
    warnings.push('SOS/PRN medicine should include an indication note (e.g. "for fever")');
  }

  // Max daily mg check when known
  if (
    entry &&
    entry.maxDailyMg !== null &&
    card.strength &&
    card.dosePerIntake !== null &&
    card.slots.length > 0
  ) {
    const mg = parseMgStrength(card.strength);
    if (mg !== null) {
      const dosesPerDay = card.isFourPartRegimen ? 4 : card.slots.length;
      const dailyMg = mg * card.dosePerIntake * dosesPerDay;
      if (dailyMg > entry.maxDailyMg) {
        warnings.push(
          `Calculated daily dose (${dailyMg}mg) exceeds maxDailyMg (${entry.maxDailyMg}mg)`
        );
      }
    }
  }

  const isRed = missingFields.length > 0 || errors.length > 0;
  const status: CardStatus = isRed ? 'red' : warnings.length > 0 ? 'amber' : 'green';

  let rxItem: RxItem | null = null;
  if (!isRed && card.drugId && card.strength && card.form && card.dosePerIntake && card.food) {
    const candidate: RxItem = {
      idx: card.idx,
      drugId: card.drugId,
      drugName: card.drugName,
      strength: card.strength,
      form: card.form,
      dosePerIntake: card.dosePerIntake,
      slots: card.slots,
      food: card.food,
      days: card.days,
      prn: card.prn,
      note: card.note,
    };
    const parsed = RxItemSchema.safeParse(candidate);
    if (parsed.success) {
      rxItem = parsed.data;
    }
  }

  return {
    ...card,
    status,
    missingFields,
    errors,
    warnings,
    rxItem,
  };
}

export function validateParsedCards(cards: ParsedCard[]): {
  cards: ParsedCard[];
  canLock: boolean;
  hasRedFlags: boolean;
  hasAmberWarnings: boolean;
} {
  const reEvaluated = cards.map((c, idx) => evaluateSingleCard({ ...c, idx }));

  // Cross-card duplicate drug detection
  const drugIdCounts = new Map<string, number>();
  for (const card of reEvaluated) {
    if (card.drugId) {
      drugIdCounts.set(card.drugId, (drugIdCounts.get(card.drugId) ?? 0) + 1);
    }
  }

  const finalCards = reEvaluated.map((card) => {
    if (card.drugId && (drugIdCounts.get(card.drugId) ?? 0) > 1) {
      const dupWarning = `Duplicate drug "${card.drugName}" in prescription`;
      const warnings = card.warnings.includes(dupWarning)
        ? card.warnings
        : [...card.warnings, dupWarning];
      const status: CardStatus = card.status === 'red' ? 'red' : 'amber';
      return { ...card, warnings, status };
    }
    return card;
  });

  const hasRedFlags = finalCards.some((c) => c.status === 'red');
  const hasAmberWarnings = finalCards.some((c) => c.status === 'amber');
  const canLock = finalCards.length > 0 && !hasRedFlags;

  return { cards: finalCards, canLock, hasRedFlags, hasAmberWarnings };
}

export function extractPrescriptionSegment(segment: string, idx: number): ParsedCard {
  tokenizeSegment(segment);
  const drugMatch = extractDrugCandidate(segment);
  const suggestions =
    !drugMatch.entry && drugMatch.candidateName
      ? suggestNearestDrugs(drugMatch.candidateName, 3)
      : [];

  const strengthRes = extractStrength(drugMatch.remainingText, drugMatch.entry);
  const formRes = extractForm(segment, drugMatch.entry);
  const regimen = extractRegimenNotation(strengthRes.textWithoutStrength);
  const freqRes = extractFrequencyAndSlots(strengthRes.textWithoutStrength, regimen);
  const doseRes = extractDosePerIntake(
    strengthRes.textWithoutStrength,
    formRes.form,
    regimen.dosePerIntake,
    freqRes.frequencyLabel,
    strengthRes.strength !== null
  );
  const foodRes = extractFoodRelation(strengthRes.textWithoutStrength);
  const durRes = extractDurationDays(strengthRes.textWithoutStrength);
  const specialRes = extractSpecialAndUnsupported(segment);

  const rawCard: ParsedCard = {
    idx,
    rawSegment: segment,
    drugId: drugMatch.entry ? drugMatch.entry.drugId : null,
    drugName: drugMatch.entry ? drugMatch.entry.genericName : (drugMatch.candidateName ?? ''),
    strength: strengthRes.strength,
    form: formRes.form,
    dosePerIntake: doseRes.dosePerIntake,
    slots: freqRes.slots,
    food: foodRes.food,
    days: durRes.days,
    prn: freqRes.prn,
    note: specialRes.note,
    frequencyLabel: freqRes.frequencyLabel,
    isFourPartRegimen: freqRes.isFourPartRegimen,
    status: 'red',
    missingFields: [],
    errors: [
      ...strengthRes.errors,
      ...freqRes.errors,
      ...doseRes.errors,
      ...foodRes.errors,
      ...durRes.errors,
      ...specialRes.errors,
    ],
    warnings: [...strengthRes.warnings, ...formRes.warnings, ...freqRes.warnings, ...durRes.warnings],
    suggestions,
    rxItem: null,
  };

  return evaluateSingleCard(rawCard);
}

/**
 * Deterministic prescription parser pipeline (zero LLM, <5ms typical):
 * normalize -> segment -> dictionary lookup (fuzzy+phonetic suggestions on unknown) ->
 * slot extraction -> schema & safety validation -> pill cards with red/amber/green flags.
 */
export function parsePrescription(rawText: string): ParsePrescriptionResult {
  const normalizedText = normalizePrescriptionText(rawText);
  const isVoiceApprovalAttempt = detectVoiceApprovalCommand(normalizedText);
  const segments = identifyMedicineSegments(normalizedText);

  const rawCards = segments.map((seg, idx) => extractPrescriptionSegment(seg, idx));
  const validated = validateParsedCards(rawCards);
  const rxItems = validated.cards
    .map((c) => c.rxItem)
    .filter((item): item is RxItem => item !== null);

  return {
    rawText,
    normalizedText,
    dictionaryVersion: DICTIONARY_VERSION,
    cards: validated.cards,
    canLock: validated.canLock,
    hasRedFlags: validated.hasRedFlags,
    hasAmberWarnings: validated.hasAmberWarnings,
    isVoiceApprovalAttempt,
    rxItems,
  };
}
