// purpose: Deterministic fidelity checks (NUM/DRUG/NEG/TOO_LONG/SCRIPT_MISMATCH/EMPTY) for intake refinement outputs.
import type { FidelityFailureCode, IntakeFields, RefineFidelityCheck } from '@vani/schema';
import { countGraphemes, extractNumbers, REFINE_HARD_CAP_GRAPHEMES } from './grapheme.js';

export interface RefineCandidateOutput {
  fields: IntakeFields;
  clean_mr: string;
}

export interface DrugMatcher {
  findDrugs(text: string): string[];
}

export interface CheckRefineDeps {
  drugMatcher?: DrugMatcher;
}

export interface DrugMatcherEntry {
  id: string;
  terms: string[];
}

const BUILTIN_DRUG_ENTRIES: readonly DrugMatcherEntry[] = [
  {
    id: 'paracetamol',
    terms: ['paracetamol', 'acetaminophen', 'crocin', 'dolo', 'calpol', 'pcm', 'metacin', 'pacimol', 'पॅरासिटामॉल', 'डोलो', 'क्रोसिन', 'क्रोसीन', 'काल्पोल'],
  },
  {
    id: 'amoxicillin',
    terms: ['amoxicillin', 'amox', 'mox', 'novamox', 'almox', 'cipmox', 'अमोक्सिसिलिन', 'ॲमोक्सिसिलिन', 'अ‍ॅमोक्सिसिलिन', 'मोक्स'],
  },
  {
    id: 'azithromycin',
    terms: ['azithromycin', 'azithro', 'azee', 'azithral', 'zithromax', 'aziwok', 'अझिथ्रोमायसिन', 'ॲझिथ्रोमायसिन', 'अ‍ॅझिथ्रोमायसिन', 'अझी'],
  },
  {
    id: 'cetirizine',
    terms: ['cetirizine', 'cetzine', 'okacet', 'alerid', 'zyrtec', 'ctz', 'सेटिरिझिन', 'ओकासेट'],
  },
  {
    id: 'levocetirizine',
    terms: ['levocetirizine', 'levocet', 'xyzal', '1-al', 'lcz', 'leczine', 'लेव्होसेटिरिझिन'],
  },
  {
    id: 'metformin',
    terms: ['metformin', 'glycomet', 'glucophage', 'मेटफॉर्मिन', 'ग्लायकोमेट'],
  },
  {
    id: 'amlodipine',
    terms: ['amlodipine', 'amlodac', 'stamlo', 'amlong', 'अम्लोडिपिन', 'ॲम्लोडिपिन', 'अ‍ॅम्लोडिपिन', 'स्टॅम्लो'],
  },
  {
    id: 'pantoprazole',
    terms: ['pantoprazole', 'pantocid', 'pan-d', 'pan40', 'pan 40', 'पँटोप्राझोल', 'पॅन्टोसिड'],
  },
  {
    id: 'omeprazole',
    terms: ['omeprazole', 'omez', 'ओमेप्राझोल', 'ओमेझ'],
  },
  {
    id: 'ibuprofen',
    terms: ['ibuprofen', 'brufen', 'combiflam', 'आयबुप्रोफेन', 'ब्रुफेन', 'कॉम्बिफ्लाम'],
  },
  {
    id: 'aspirin',
    terms: ['aspirin', 'ecosprin', 'disprin', 'ॲस्पिरिन', 'अ‍ॅस्पिरिन', 'अस्पिरिन', 'इकोस्प्रिन'],
  },
  {
    id: 'telmisartan',
    terms: ['telmisartan', 'telma', 'टेल्मिसार्टन', 'टेल्मा'],
  },
  {
    id: 'atorvastatin',
    terms: ['atorvastatin', 'atorva', 'ॲटोरव्हास्टॅटिन', 'अ‍ॅटोरव्हास्टॅटिन', 'अटोरव्हा'],
  },
  {
    id: 'montelukast',
    terms: ['montelukast', 'montair', 'मॉन्टेलुकास्ट', 'मॉन्टेअर'],
  },
  {
    id: 'salbutamol',
    terms: ['salbutamol', 'asthalin', 'साल्बुटामॉल', 'अस्थालिन'],
  },
  {
    id: 'diclofenac',
    terms: ['diclofenac', 'voveran', 'डायक्लोफेनाक', 'व्होव्हेरॉन'],
  },
  {
    id: 'cefixime',
    terms: ['cefixime', 'taxim-o', 'zifi', 'सेफिक्झिम'],
  },
  {
    id: 'ciprofloxacin',
    terms: ['ciprofloxacin', 'ciplox', 'सिप्रोफ्लॉक्सासिन', 'सिप्लॉक्स'],
  },
  {
    id: 'penicillin',
    terms: ['penicillin', 'पेनिसिलिन'],
  },
  {
    id: 'insulin',
    terms: ['insulin', 'इन्सुलिन'],
  },
  {
    id: 'ors',
    terms: ['ors', 'electral', 'ओआरएस', 'इलेक्ट्रल'],
  },
];

function normalizeForDrugSearch(text: string): string {
  return text
    .normalize('NFC')
    .replace(/\u200D/g, '')
    .replace(/\u0905\u094D\u0945/g, '\u0972')
    .toLowerCase();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function createDrugMatcher(entries: readonly DrugMatcherEntry[]): DrugMatcher {
  const compiled = entries.map((entry) => ({
    id: entry.id,
    patterns: entry.terms
      .map((term) => normalizeForDrugSearch(term).trim())
      .filter((term) => term.length >= 2)
      .map((term) => {
        const boundaryStart = '(?:^|[\\s,.;:!?()\\-/|।\'\\"\\[\\]{}])';
        const boundaryEnd = '(?=$|[\\s,.;:!?()\\-/|।\'\\"\\[\\]{}0-9])';
        return new RegExp(`${boundaryStart}${escapeRegExp(term)}${boundaryEnd}`, 'i');
      }),
  }));

  return {
    findDrugs(text: string): string[] {
      const normalized = normalizeForDrugSearch(text);
      if (!normalized.trim()) return [];
      const found: string[] = [];
      for (const item of compiled) {
        if (item.patterns.some((re) => re.test(normalized))) {
          found.push(item.id);
        }
      }
      return found;
    },
  };
}

export const DEFAULT_DRUG_MATCHER: DrugMatcher = createDrugMatcher(BUILTIN_DRUG_ENTRIES);

const NEGATION_PATTERN =
  /(?:^|[\s,.;:!?()\-/|।'"\[\]{}])(?:नाहीत?|नाहीये|नाहीस|नको|नव्हता|नव्हती|नव्हते|नसतो|नसते|नसतात|नहीं|नही|nahi|naahi|nako|no|not|without|never|none|don't|doesn't|didn't|cannot|can't)(?=$|[\s,.;:!?()\-/|।'"\[\]{}])/i;

export function hasNegationMarker(text: string): boolean {
  const normalized = text.normalize('NFC');
  if (!normalized.trim()) return false;
  return NEGATION_PATTERN.test(normalized);
}

export function isPredominantlyDevanagari(text: string): boolean {
  const normalized = text.normalize('NFC');
  let devanagariCount = 0;
  let latinCount = 0;

  for (const ch of normalized) {
    const code = ch.codePointAt(0) ?? 0;
    if ((code >= 0x0900 && code <= 0x0963) || (code >= 0x0971 && code <= 0x097f)) {
      devanagariCount += 1;
    } else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) {
      latinCount += 1;
    }
  }

  return devanagariCount > 0 && devanagariCount >= latinCount;
}

function collectOutputAllText(output: RefineCandidateOutput): string {
  const f = output.fields;
  return [
    output.clean_mr,
    f.complaint ?? '',
    f.duration_text ?? '',
    f.duration_days !== null && f.duration_days !== undefined ? String(f.duration_days) : '',
    f.severity ?? '',
    ...(f.associated ?? []),
    ...(f.negatives ?? []),
    ...(f.allergies ?? []),
    ...(f.current_meds ?? []),
    f.other ?? '',
  ].join(' ');
}

export function checkRefine(
  raw: string,
  output: RefineCandidateOutput,
  deps: CheckRefineDeps = {}
): RefineFidelityCheck {
  const drugMatcher = deps.drugMatcher ?? DEFAULT_DRUG_MATCHER;
  const failures: FidelityFailureCode[] = [];

  const complaintEmpty = !output.fields.complaint || output.fields.complaint.trim().length === 0;
  const cleanEmpty = output.clean_mr.trim().length === 0;
  if (complaintEmpty && cleanEmpty) {
    failures.push('EMPTY');
  }

  if (countGraphemes(output.clean_mr) > REFINE_HARD_CAP_GRAPHEMES) {
    failures.push('TOO_LONG');
  }

  if (!cleanEmpty && isPredominantlyDevanagari(raw) && !isPredominantlyDevanagari(output.clean_mr)) {
    failures.push('SCRIPT_MISMATCH');
  }

  const allOutputText = collectOutputAllText(output);
  const rawNumbers = new Set(extractNumbers(raw));
  const outputNumbers = new Set(extractNumbers(allOutputText));

  for (const num of rawNumbers) {
    if (!outputNumbers.has(num)) {
      failures.push('NUM_LOST');
      break;
    }
  }

  for (const num of outputNumbers) {
    if (!rawNumbers.has(num)) {
      failures.push('NUM_INVENTED');
      break;
    }
  }

  const rawDrugs = new Set(drugMatcher.findDrugs(raw));
  const medFieldsText = [
    ...(output.fields.current_meds ?? []),
    ...(output.fields.allergies ?? []),
    output.fields.other ?? '',
  ].join(' ');
  const outputMedDrugs = new Set(drugMatcher.findDrugs(medFieldsText));
  const cleanMrDrugs = new Set(drugMatcher.findDrugs(output.clean_mr));
  const negativeDrugs = new Set(
    drugMatcher.findDrugs((output.fields.negatives ?? []).filter((n) => n.trim().length > 0).join(' '))
  );
  const rawHasNegation = hasNegationMarker(raw);

  for (const drug of rawDrugs) {
    const accountedInMedFields = outputMedDrugs.has(drug);
    const accountedAsNegated = rawHasNegation && negativeDrugs.has(drug) && cleanMrDrugs.has(drug);
    if (!accountedInMedFields && !accountedAsNegated) {
      failures.push('DRUG_LOST');
      break;
    }
  }

  const outputAllDrugs = new Set(drugMatcher.findDrugs(allOutputText));
  for (const drug of outputAllDrugs) {
    if (!rawDrugs.has(drug)) {
      failures.push('DRUG_INVENTED');
      break;
    }
  }

  if (hasNegationMarker(raw)) {
    const hasNegField = (output.fields.negatives ?? []).some((item) => item.trim().length > 0);
    const hasCleanNeg = hasNegationMarker(output.clean_mr);
    if (!hasNegField || !hasCleanNeg) {
      failures.push('NEG_LOST');
    }
  }

  return {
    pass: failures.length === 0,
    failures,
  };
}
