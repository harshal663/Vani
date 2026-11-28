import { DICTIONARY_VERSION, PARSER_VERSION } from '@vani/shared';
import {
  getAllKnownMedicineTerms,
  lookupExactMedicine,
  normalizeMedicineLookupKey,
  suggestMedicines,
  type SyntheticMedicineEntry,
} from '@vani/dictionary';
import { detectVoiceApprovalCommand } from '@vani/dictation';
import type {
  DurationUnit,
  FoodRelation,
  FrequencyCode,
  MedicineForm,
  PrescriptionDuration,
  PrescriptionItem,
  QuantityUnit,
  TimingSlot,
} from '@vani/schema';
import { tokenizeSegment } from './normalizer.js';

export interface SegmentExtractionResult {
  item: PrescriptionItem;
  aliasResolved: boolean;
  tokens: string[];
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

const FORM_PATTERNS: Array<{ form: MedicineForm; regex: RegExp }> = [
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
  { regex: /\b(?:taper(?:ing)?|step\s+down|reduce\s+gradually)\b/i, label: 'Dose tapering schedule' },
  { regex: /\b(?:alternate\s+days?|every\s+other\s+day|ek\s+din\s+chhod\s+kar)\b/i, label: 'Alternate-day dosing schedule' },
  { regex: /\b(?:alternate\s+with|switch\s+to)\b/i, label: 'Alternating/switching medicine schedule' },
  { regex: /\b(?:mg\s*\/\s*kg|per\s+kg|weight[-\s]based)\b/i, label: 'Weight-based dosing calculation' },
  { regex: /\b(?:if\s+fever\s+(?:above|over|>)|if\s+bp\s+(?:above|over|>)|if\s+sugar\s+(?:above|over|>))\b/i, label: 'Conditional threshold-based dosing' },
  { regex: /\b(?:titrate|adjust\s+dose|increase\s+dose\s+by|decrease\s+dose\s+by)\b/i, label: 'Dynamic dose titration instruction' },
  { regex: /\b(?:as\s+directed\s+earlier|same\s+as\s+before|continue\s+previous|usual\s+dose)\b/i, label: 'Implicit reference to unspecified prior dose' },
];

const KNOWN_SPECIAL_INSTRUCTION_PATTERNS: Array<{ regex: RegExp; normalized: string }> = [
  { regex: /\b(?:with\s+warm\s+water|garm\s+paani\s+ke\s+saath|garam\s+pani\s+ke\s+sath)\b/i, normalized: 'Take with warm water' },
  { regex: /\b(?:shake\s+well(?:\s+before\s+use)?)\b/i, normalized: 'Shake well before use' },
  { regex: /\b(?:complete\s+(?:the\s+)?full\s+course|poora\s+course\s+karein)\b/i, normalized: 'Complete the full course' },
  { regex: /\b(?:swallow\s+whole|do\s+not\s+chew)\b/i, normalized: 'Swallow whole; do not chew' },
  { regex: /\b(?:rinse\s+mouth\s+after\s+use)\b/i, normalized: 'Rinse mouth after use' },
  { regex: /\b(?:apply\s+(?:a\s+)?thin\s+layer|apply\s+locally|affected\s+area\s+par\s+lagaye)\b/i, normalized: 'Apply thin layer locally on affected area' },
  { regex: /\b(?:dissolve\s+in\s+(?:1|one)\s*(?:l|liter|litre)\s+water)\b/i, normalized: 'Dissolve in 1 litre of drinking water' },
  { regex: /\b(?:in\s+both\s+eyes|dono\s+aankhon\s+mein)\b/i, normalized: 'Instill in both eyes' },
  { regex: /\b(?:in\s+affected\s+eye)\b/i, normalized: 'Instill in affected eye' },
  { regex: /\b(?:for\s+fever|bukhar\s+ke\s+liye)\b/i, normalized: 'For fever' },
  { regex: /\b(?:for\s+pain|dard\s+ke\s+liye)\b/i, normalized: 'For pain' },
  { regex: /\b(?:for\s+wheezing|saans\s+phoolne\s+par)\b/i, normalized: 'For wheezing / shortness of breath' },
  { regex: /\b(?:for\s+nausea|for\s+vomiting|ulti\s+ke\s+liye)\b/i, normalized: 'For nausea / vomiting' },
];

const KNOWN_TERMS = getAllKnownMedicineTerms();

function extractMedicineCandidate(segment: string): {
  entry: SyntheticMedicineEntry | null;
  matchedBy: 'displayName' | 'genericName' | 'alias' | null;
  candidateName: string | null;
  remainingText: string;
} {
  const normSegment = normalizeMedicineLookupKey(segment);

  // 1. Exact phrase search against known dictionary terms (longest-first, word-boundary)
  for (const known of KNOWN_TERMS) {
    const escaped = known.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(?:^|\\s)${escaped}(?=\\s|$)`, 'i');
    if (regex.test(normSegment)) {
      const stripRegex = new RegExp(`\\b${escaped}\\b`, 'i');
      return {
        entry: known.entry,
        matchedBy: known.matchedBy,
        candidateName: known.entry.displayName,
        remainingText: segment.replace(stripRegex, ' '),
      };
    }
  }

  // 2. Fallback: extract probable unknown medicine name after optional form prefix and before strength/number/frequency
  const candidateRegex =
    /^(?:\s*(?:tab(?:let)?s?|cap(?:sule)?s?|syp|syrup|susp(?:ension)?|inj(?:ection)?|drop(?:s)?|inhaler|oint(?:ment)?|cream|gel|sachet|spray)\s+)?([a-zA-Z][a-zA-Z0-9-]{2,}(?:\s+[a-zA-Z][a-zA-Z0-9-]{2,})?)/i;
  const match = segment.match(candidateRegex);
  if (match && match[1]) {
    const candidate = match[1]
      .replace(/\b(?:od|bd|tds|qid|hs|sos|stat|morning|night|subah|shaam|raat|after|before|for|days?|din|mg|ml|mcg)\b.*/i, '')
      .trim();
    if (candidate.length >= 2) {
      const exact = lookupExactMedicine(candidate);
      if (exact) {
        return {
          entry: exact.entry,
          matchedBy: exact.matchedBy,
          candidateName: exact.entry.displayName,
          remainingText: segment.replace(candidate, ' '),
        };
      }
      return {
        entry: null,
        matchedBy: null,
        candidateName: candidate,
        remainingText: segment,
      };
    }
  }

  return { entry: null, matchedBy: null, candidateName: null, remainingText: segment };
}

function extractStrength(segment: string): { strength: string | null; textWithoutStrength: string; ambiguities: string[] } {
  const ambiguities: string[] = [];
  // Ratio strengths first (e.g. 250mg/5ml, 228.5mg/5ml, 100mg/ml)
  const ratioRegex = /\b(\d+(?:\.\d+)?)\s*(mg|mcg|g|iu)\s*\/\s*(\d*(?:\.\d+)?)\s*(ml)\b/gi;
  const ratioMatches = [...segment.matchAll(ratioRegex)];
  if (ratioMatches.length > 1) {
    ambiguities.push(`Multiple strengths found (${ratioMatches.map((m) => m[0]).join(', ')})`);
    return { strength: null, textWithoutStrength: segment, ambiguities };
  }
  if (ratioMatches.length === 1) {
    const m = ratioMatches[0]!;
    const strength = `${m[1]}${m[2]!.toLowerCase()}/${m[3] || ''}${m[4]!.toLowerCase()}`;
    return { strength, textWithoutStrength: segment.replace(m[0], ' '), ambiguities };
  }

  // Standard strengths (mg, mcg, g, iu, %)
  const stdRegex = /\b(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:(mg|mcg|ug|gm|g|iu)\b|(%)(?=\s|$|[,;.)]))/gi;
  const stdMatches = [...segment.matchAll(stdRegex)];
  if (stdMatches.length > 1) {
    ambiguities.push(`Multiple strengths found (${stdMatches.map((m) => m[0]).join(', ')})`);
    return { strength: null, textWithoutStrength: segment, ambiguities };
  }
  if (stdMatches.length === 1) {
    const m = stdMatches[0]!;
    const numPart = m[1]!.replace(/,/g, '');
    const unitRaw = (m[2] ?? m[3] ?? '').toLowerCase();
    const unitPart = unitRaw === 'gm' ? 'g' : unitRaw === 'ug' ? 'mcg' : unitRaw;
    return {
      strength: `${numPart}${unitPart}`,
      textWithoutStrength: segment.replace(m[0], ' '),
      ambiguities,
    };
  }

  // Range strength ambiguity e.g. "500-650mg"
  const rangeStrength = segment.match(/\b\d+\s*(?:-|to)\s*\d+\s*(?:mg|mcg|g|iu|%)\b/i);
  if (rangeStrength) {
    ambiguities.push(`Ambiguous strength range "${rangeStrength[0]}"`);
  }

  return { strength: null, textWithoutStrength: segment, ambiguities };
}

function extractForm(segment: string): MedicineForm | null {
  for (const fp of FORM_PATTERNS) {
    if (fp.regex.test(segment)) {
      return fp.form;
    }
  }
  return null;
}

interface RegimenExtraction {
  frequency: FrequencyCode | null;
  timing: TimingSlot[];
  quantity: number | null;
  ambiguities: string[];
  matchedPattern: string | null;
}

function extractRegimenNotation(text: string): RegimenExtraction {
  const ambiguities: string[] = [];
  // Matches 1-0-1, 1-1-1, 0-0-1, 1-1-1-1, 0.5-0-0.5
  const match = text.match(/\b(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?\b/);
  if (!match) {
    return { frequency: null, timing: [], quantity: null, ambiguities, matchedPattern: null };
  }

  const rawSlots = match.slice(1).filter((v): v is string => v !== undefined).map(Number);
  const slotNames: TimingSlot[] =
    rawSlots.length === 4
      ? ['morning', 'afternoon', 'evening', 'night']
      : ['morning', 'afternoon', 'night'];

  const nonZeroValues = rawSlots.filter((n) => n > 0);
  if (nonZeroValues.length === 0) {
    ambiguities.push(`Zero-dose regimen "${match[0]}" is invalid`);
    return { frequency: null, timing: [], quantity: null, ambiguities, matchedPattern: match[0] };
  }

  const uniqueNonZero = new Set(nonZeroValues);
  if (uniqueNonZero.size > 1) {
    ambiguities.push(
      `Uneven dose regimen "${match[0]}" cannot be represented in a single uniform dose; split or clarify explicitly`
    );
    return { frequency: null, timing: [], quantity: null, ambiguities, matchedPattern: match[0] };
  }

  const quantity = nonZeroValues[0]!;
  const timing: TimingSlot[] = [];
  rawSlots.forEach((val, idx) => {
    if (val > 0) timing.push(slotNames[idx]!);
  });

  let frequency: FrequencyCode | null = null;
  if (timing.length === 1) frequency = 'OD';
  else if (timing.length === 2) frequency = 'BD';
  else if (timing.length === 3) frequency = 'TDS';
  else if (timing.length === 4) frequency = 'QID';

  return { frequency, timing, quantity, ambiguities, matchedPattern: match[0] };
}

function extractQuantityAndUnit(
  textWithoutStrength: string,
  form: MedicineForm | null,
  dictEntry: SyntheticMedicineEntry | null,
  regimenQty: number | null
): { quantity: number | null; unit: QuantityUnit | null; ambiguities: string[] } {
  const ambiguities: string[] = [];

  // Check for ambiguous quantity ranges like "1-2 tabs", "1 to 2 tablets", "5-10 ml"
  const rangeQtyMatch = textWithoutStrength.match(
    /\b(\d+(?:\.\d+)?)\s*(?:-|to|se|ya|or)\s*(\d+(?:\.\d+)?)\s*(tab(?:let)?s?|goli(?:ya|yan)?|cap(?:sule)?s?|ml|drops?|boond|puffs?|sachets?|pudi|units?)\b/i
  );
  if (rangeQtyMatch) {
    ambiguities.push(`Ambiguous quantity range "${rangeQtyMatch[0]}" requires single explicit dose`);
    return { quantity: null, unit: null, ambiguities };
  }

  // Check negative or zero quantity
  const negOrZero = textWithoutStrength.match(
    /(?:^|\s)(-\d+(?:\.\d+)?|0)\s*(tab(?:let)?s?|goli|cap(?:sule)?s?|ml|drops?|puffs?|sachets?|units?)\b/i
  );
  if (negOrZero) {
    ambiguities.push(`Non-positive quantity "${negOrZero[0].trim()}" is invalid`);
    return { quantity: null, unit: null, ambiguities };
  }

  const unitMap: Array<{ regex: RegExp; unit: QuantityUnit }> = [
    { regex: /^(?:tab(?:let)?s?|goli(?:ya|yan)?)$/i, unit: 'tablet' },
    { regex: /^(?:cap(?:sule)?s?)$/i, unit: 'capsule' },
    { regex: /^ml$/i, unit: 'ml' },
    { regex: /^(?:drops?|boond)$/i, unit: 'drop' },
    { regex: /^(?:puffs?)$/i, unit: 'puff' },
    { regex: /^(?:sachets?|pudi)$/i, unit: 'sachet' },
    { regex: /^(?:applications?|thin\s+layer|layer)$/i, unit: 'application' },
    { regex: /^(?:units?)$/i, unit: 'unit' },
  ];

  const explicitQtyRegex =
    /\b(\d+(?:\.\d+)?|1\/2|half|aadha|adha|one|ek|two|do|three|teen|four|chaar|char|five|paanch|panch|six|seven|eight|ten|das|fifteen|pandrah)\s*(tab(?:let)?s?|goli(?:ya|yan)?|cap(?:sule)?s?|ml|drops?|boond|puffs?|sachets?|pudi|applications?|units?)\b/gi;
  const qtyMatches = [...textWithoutStrength.matchAll(explicitQtyRegex)];

  if (qtyMatches.length > 0) {
    const first = qtyMatches[0]!;
    const qty = parseNumToken(first[1]!);
    const rawUnit = first[2]!;
    const mapped = unitMap.find((u) => u.regex.test(rawUnit))?.unit ?? null;

    if (qtyMatches.length > 1) {
      const second = qtyMatches[1]!;
      const qty2 = parseNumToken(second[1]!);
      if (qty2 !== qty) {
        ambiguities.push(`Conflicting quantities found: "${first[0]}" and "${second[0]}"`);
        return { quantity: null, unit: mapped, ambiguities };
      }
    }

    if (regimenQty !== null && qty !== null && regimenQty !== qty) {
      ambiguities.push(`Conflicting quantities between regimen (${regimenQty}) and explicit dose (${qty})`);
      return { quantity: null, unit: mapped, ambiguities };
    }

    return { quantity: qty, unit: mapped, ambiguities };
  }

  // Check teaspoon / spoon explicit measurements: 1 tsp = 5ml? NO — do NOT silently convert ambiguous spoons without explicit ml; flag ambiguity if "spoon"/"chammach" used without ml!
  if (/\b(?:tsp|teaspoon|tablespoon|tbsp|spoon|chammach)\b/i.test(textWithoutStrength)) {
    ambiguities.push('Spoon measurement ("tsp/chammach") is ambiguous; specify explicit mL quantity');
    return { quantity: null, unit: null, ambiguities };
  }

  // If regimen pattern explicitly provided the dose count (e.g. "Tab Paracetamol 500mg 1-0-1"), derive unit from explicit form
  if (regimenQty !== null) {
    const unitFromForm: QuantityUnit | null =
      form && dictEntry?.defaultUnitByForm[form]
        ? dictEntry.defaultUnitByForm[form]!
        : form === 'tablet'
          ? 'tablet'
          : form === 'capsule'
            ? 'capsule'
            : form === 'sachet'
              ? 'sachet'
              : form === 'drops'
                ? 'drop'
                : form === 'inhaler'
                  ? 'puff'
                  : form === 'ointment' || form === 'cream' || form === 'gel'
                    ? 'application'
                    : null;
    return { quantity: regimenQty, unit: unitFromForm, ambiguities };
  }

  // Topical explicit "apply thin layer" counts as 1 application ONLY if explicitly stated as "1 application" or "thin layer"
  if (/\b(?:apply\s+(?:a\s+)?thin\s+layer)\b/i.test(textWithoutStrength) && (form === 'ointment' || form === 'cream' || form === 'gel')) {
    return { quantity: 1, unit: 'application', ambiguities };
  }

  return { quantity: null, unit: null, ambiguities };
}

function extractFrequencyAndTiming(
  text: string,
  regimen: RegimenExtraction
): { frequency: FrequencyCode | null; timing: TimingSlot[]; ambiguities: string[] } {
  const ambiguities: string[] = [...regimen.ambiguities];
  const foundFrequencies = new Set<FrequencyCode>();

  if (regimen.frequency) {
    foundFrequencies.add(regimen.frequency);
  }

  const freqRules: Array<{ code: FrequencyCode; regex: RegExp }> = [
    { code: 'OD', regex: /\b(?:od|once\s+(?:daily|a\s+day)|din\s+mein\s+ek\s+baar|roz\s+ek\s+baar|ek\s+baar\s+roz)\b/i },
    { code: 'BD', regex: /\b(?:bd|bid|twice\s+(?:daily|a\s+day)|2\s+times\s+(?:daily|a\s+day)|two\s+times\s+(?:daily|a\s+day)|din\s+mein\s+do\s+baar|do\s+baar)\b/i },
    { code: 'TDS', regex: /\b(?:tds|tid|thrice\s+(?:daily|a\s+day)|3\s+times\s+(?:daily|a\s+day)|three\s+times\s+(?:daily|a\s+day)|din\s+mein\s+teen\s+baar|teen\s+baar)\b/i },
    { code: 'QID', regex: /\b(?:qid|4\s+times\s+(?:daily|a\s+day)|four\s+times\s+(?:daily|a\s+day)|din\s+mein\s+chaar\s+baar|chaar\s+baar)\b/i },
    { code: 'HS', regex: /\b(?:hs|at\s+bedtime|before\s+sleep(?:ing)?|sone\s+se\s+pehle)\b/i },
    { code: 'SOS', regex: /\b(?:sos|prn|as\s+needed|when\s+needed|zaroorat\s+padne\s+par|jab\s+zaroorat\s+ho)\b/i },
    { code: 'STAT', regex: /\b(?:stat|immediately|abhi\s+turant)\b/i },
    { code: 'WEEKLY', regex: /\b(?:weekly|once\s+(?:a\s+week|weekly)|hafte\s+mein\s+ek\s+baar|every\s+week)\b/i },
  ];

  for (const rule of freqRules) {
    if (rule.regex.test(text)) {
      foundFrequencies.add(rule.code);
    }
  }

  // Compatible pair: OD + HS (once daily at bedtime) -> HS
  if (foundFrequencies.size === 2 && foundFrequencies.has('OD') && foundFrequencies.has('HS')) {
    foundFrequencies.delete('OD');
  }

  // Extract explicit timing slots
  const timingSet = new Set<TimingSlot>(regimen.timing);
  if (/\b(?:morning|subah|savere|breakfast|nashte?\s+ke\s+(?:baad|pehle))\b/i.test(text)) {
    timingSet.add('morning');
  }
  if (/\b(?:afternoon|dopahar|noon|lunch)\b/i.test(text)) {
    timingSet.add('afternoon');
  }
  if (/\b(?:evening|shaam|sham)\b/i.test(text)) {
    timingSet.add('evening');
  }
  if (/\b(?:night|raat|rat|bedtime|hs|dinner|sone\s+se\s+pehle)\b/i.test(text)) {
    timingSet.add('night');
  }

  const orderedTiming: TimingSlot[] = (['morning', 'afternoon', 'evening', 'night'] as TimingSlot[]).filter((s) =>
    timingSet.has(s)
  );

  // If frequency wasn't stated explicitly as OD/BD/TDS, infer ONLY when multiple explicit Hinglish/English timing words define exact schedule (e.g. "subah shaam" or "morning and night" or "subah dopahar raat")
  if (foundFrequencies.size === 0 && orderedTiming.length >= 2) {
    if (orderedTiming.length === 2) foundFrequencies.add('BD');
    else if (orderedTiming.length === 3) foundFrequencies.add('TDS');
    else if (orderedTiming.length === 4) foundFrequencies.add('QID');
  }

  if (foundFrequencies.size > 1) {
    ambiguities.push(`Conflicting frequencies detected: ${[...foundFrequencies].join(', ')}`);
    return { frequency: null, timing: orderedTiming, ambiguities };
  }

  const frequency = foundFrequencies.size === 1 ? [...foundFrequencies][0]! : null;

  return { frequency, timing: orderedTiming, ambiguities };
}

function extractFoodRelation(text: string): { foodRelation: FoodRelation | null; ambiguities: string[] } {
  const ambiguities: string[] = [];
  const matches = new Set<FoodRelation>();

  if (/\b(?:empty\s+stomach|khali\s+pet|khaali\s+pet|bhookhe\s+pet|bhukhe\s+pet)\b/i.test(text)) {
    matches.add('empty_stomach');
  }
  if (/\b(?:before\s+(?:food|meals?|eating|breakfast|lunch|dinner)|khane\s+se\s+pehle|khaane\s+se\s+pehle|bhojan\s+se\s+pehle|\bac\b)\b/i.test(text)) {
    matches.add('before_food');
  }
  if (/\b(?:after\s+(?:food|meals?|eating|breakfast|lunch|dinner)|khane\s+ke\s+baad|khaane\s+ke\s+baad|bhojan\s+ke\s+baad|nashte?\s+ke\s+baad|\bpc\b)\b/i.test(text)) {
    matches.add('after_food');
  }
  if (/\b(?:with\s+(?:food|meals?)|khane\s+ke\s+saath|khane\s+ke\s+sath)\b/i.test(text)) {
    matches.add('with_food');
  }
  if (/\b(?:anytime|with\s+or\s+without\s+food|regardless\s+of\s+food|kabhi\s+bhi)\b/i.test(text)) {
    matches.add('anytime');
  }

  // Compatible pair: empty_stomach + before_food -> empty_stomach
  if (matches.size === 2 && matches.has('empty_stomach') && matches.has('before_food')) {
    matches.delete('before_food');
  }

  if (matches.size > 1) {
    ambiguities.push(`Conflicting food relations detected: ${[...matches].join(', ')}`);
    return { foodRelation: null, ambiguities };
  }

  return { foodRelation: matches.size === 1 ? [...matches][0]! : null, ambiguities };
}

function extractDuration(text: string): { duration: PrescriptionDuration | null; ambiguities: string[] } {
  const ambiguities: string[] = [];

  // Range duration ambiguity e.g. "5-7 days", "3 to 5 days", "5 se 7 din"
  const rangeMatch = text.match(
    /\b(\d+)\s*(?:-|to|se|or|ya)\s*(\d+)\s*(days?|d|din|weeks?|wks?|w|hafte?|months?|mos?|mahin[ae])\b/i
  );
  if (rangeMatch) {
    ambiguities.push(`Ambiguous duration range "${rangeMatch[0]}" requires single explicit duration`);
    return { duration: null, ambiguities };
  }

  const durRegex =
    /(?:(?:for|x|×)\s*)?\b(\d+|one|ek|two|do|three|teen|four|chaar|char|five|paanch|panch|six|chhe|seven|saat|sat|ten|das|fourteen|fifteen|pandrah|thirty)\s*(days?|d\b|din|weeks?|wks?|w\b|hafte?|hafta|months?|mos?|mahin[ae])(?:\s+ke\s+liye)?/gi;

  const matches = [...text.matchAll(durRegex)];
  if (matches.length === 0) {
    return { duration: null, ambiguities };
  }

  const parsed: PrescriptionDuration[] = [];
  for (const m of matches) {
    const value = parseNumToken(m[1]!);
    if (value === null || value <= 0) {
      ambiguities.push(`Invalid duration value "${m[0]}"`);
      continue;
    }
    const rawUnit = m[2]!.toLowerCase();
    let unit: DurationUnit;
    if (/^(?:days?|d|din)$/.test(rawUnit)) unit = 'days';
    else if (/^(?:weeks?|wks?|w|hafte?|hafta)$/.test(rawUnit)) unit = 'weeks';
    else unit = 'months';
    parsed.push({ value, unit });
  }

  if (parsed.length > 1) {
    const distinct = new Set(parsed.map((p) => `${p.value}_${p.unit}`));
    if (distinct.size > 1) {
      ambiguities.push(`Conflicting durations found: ${parsed.map((p) => `${p.value} ${p.unit}`).join(', ')}`);
      return { duration: null, ambiguities };
    }
  }

  return { duration: parsed[0] ?? null, ambiguities };
}

function extractSpecialAndUnsupported(text: string): {
  specialInstructions: string | null;
  unsupportedInstructions: string[];
} {
  const unsupported: string[] = [];
  for (const pat of UNSUPPORTED_PATTERNS) {
    if (pat.regex.test(text)) {
      unsupported.push(pat.label);
    }
  }

  if (detectVoiceApprovalCommand(text)) {
    unsupported.push('Spoken prescription approval command is prohibited; Approve requires explicit manual action');
  }

  const notes: string[] = [];
  for (const pat of KNOWN_SPECIAL_INSTRUCTION_PATTERNS) {
    if (pat.regex.test(text)) {
      notes.push(pat.normalized);
    }
  }

  return {
    specialInstructions: notes.length > 0 ? notes.join('; ') : null,
    unsupportedInstructions: unsupported,
  };
}

export function extractPrescriptionSegment(segment: string, index: number): SegmentExtractionResult {
  const tokens = tokenizeSegment(segment);
  const ambiguities: string[] = [];

  // Step 4 & 5: Dictionary matching + Alias resolution
  const medMatch = extractMedicineCandidate(segment);
  const aliasResolved = medMatch.matchedBy === 'alias';
  const suggestions =
    !medMatch.entry && medMatch.candidateName ? suggestMedicines(medMatch.candidateName, 3) : [];

  // Step 6: Explicit field extraction
  const strengthRes = extractStrength(medMatch.remainingText);
  ambiguities.push(...strengthRes.ambiguities);

  const medicineForm = extractForm(segment);
  const regimen = extractRegimenNotation(strengthRes.textWithoutStrength);
  const qtyRes = extractQuantityAndUnit(
    strengthRes.textWithoutStrength,
    medicineForm,
    medMatch.entry,
    regimen.quantity
  );
  ambiguities.push(...qtyRes.ambiguities);

  const freqRes = extractFrequencyAndTiming(strengthRes.textWithoutStrength, regimen);
  ambiguities.push(...freqRes.ambiguities);

  const foodRes = extractFoodRelation(strengthRes.textWithoutStrength);
  ambiguities.push(...foodRes.ambiguities);

  const durRes = extractDuration(strengthRes.textWithoutStrength);
  ambiguities.push(...durRes.ambiguities);

  const instrRes = extractSpecialAndUnsupported(segment);

  const unknownFields: string[] = [];
  if (!medMatch.entry) unknownFields.push('medicineId');
  if (!medMatch.candidateName) unknownFields.push('displayName');
  if (!strengthRes.strength) unknownFields.push('strength');
  if (!medicineForm) unknownFields.push('medicineForm');
  if (qtyRes.quantity === null) unknownFields.push('prescribedQuantity');
  if (!qtyRes.unit) unknownFields.push('quantityUnit');
  if (!freqRes.frequency) unknownFields.push('frequency');
  if (freqRes.timing.length === 0 && freqRes.frequency !== 'SOS' && freqRes.frequency !== 'STAT' && freqRes.frequency !== 'WEEKLY') {
    unknownFields.push('timing');
  }
  if (!foodRes.foodRelation) unknownFields.push('foodRelation');
  if (!durRes.duration) unknownFields.push('duration');

  const item: PrescriptionItem = {
    itemId: `item_${index + 1}`,
    medicineId: medMatch.entry ? medMatch.entry.medicineId : null,
    displayName: medMatch.entry ? medMatch.entry.displayName : medMatch.candidateName,
    strength: strengthRes.strength,
    medicineForm,
    prescribedQuantity: qtyRes.quantity,
    quantityUnit: qtyRes.unit,
    frequency: freqRes.frequency,
    timing: freqRes.timing,
    foodRelation: foodRes.foodRelation,
    duration: durRes.duration,
    specialInstructions: instrRes.specialInstructions,
    dictionaryVersion: DICTIONARY_VERSION,
    parserVersion: PARSER_VERSION,
    rawSegment: segment,
    dictionarySuggestions: suggestions,
    ambiguities,
    unsupportedInstructions: instrRes.unsupportedInstructions,
    unknownFields,
  };

  return { item, aliasResolved, tokens };
}
