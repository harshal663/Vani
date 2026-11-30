// purpose: Deterministic translation entity verifier ensuring numbers and drug names match between Marathi source and English translation.
import type { DrugEntry } from '@vani/schema';

export interface DrugMatchResult {
  drugId?: string;
  canonicalName: string;
}

export type DrugMatcherFn = (text: string) => readonly (string | DrugMatchResult)[];

export type DrugMatcherEntry = Pick<
  DrugEntry,
  'drugId' | 'genericName' | 'brandAliases' | 'devanagariAliases'
>;

export type DrugMatcher =
  | DrugMatcherFn
  | readonly DrugMatcherEntry[]
  | {
      extractDrugs?: DrugMatcherFn;
      entries?: readonly DrugMatcherEntry[];
    };

export interface VerifyTranslationEntitiesInput {
  sourceText: string;
  translatedText: string;
  drugMatcher?: DrugMatcher;
}

export interface TranslationEntityCheckResult {
  status: 'ready' | 'unavailable_mismatch';
  ok: boolean;
  reasons: string[];
  sourceNumbers: number[];
  translatedNumbers: number[];
  sourceDrugs: string[];
  translatedDrugs: string[];
}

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

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  // Marathi
  एक: 1,
  दोन: 2,
  तीन: 3,
  चार: 4,
  पाच: 5,
  सहा: 6,
  सात: 7,
  आठ: 8,
  नऊ: 9,
  दहा: 10,
  अकरा: 11,
  बारा: 12,
  तेरा: 13,
  चौदा: 14,
  पंधरा: 15,
  वीस: 20,
  तीस: 30,
  // Hindi
  दो: 2,
  पांच: 5,
  पाँच: 5,
  छह: 6,
  नौ: 9,
  दस: 10,
  ग्यारह: 11,
  बारह: 12,
  तेरह: 13,
  चौदह: 14,
  पंद्रह: 15,
  बीस: 20,
  // English
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function extractEntityNumbers(text: string): number[] {
  const normalized = text.normalize('NFC').replace(/[०-९]/g, (d) => DEVANAGARI_DIGITS[d] ?? d);
  const found = new Set<number>();

  // 1. Numeric literals (integers and decimals)
  const digitMatches = normalized.match(/\d+(?:\.\d+)?/g) ?? [];
  for (const raw of digitMatches) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      found.add(parsed);
    }
  }

  // 2. Cardinal number words across mr / hi / en with Unicode word boundaries
  const tokens = normalized.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  for (const token of tokens) {
    const val = NUMBER_WORDS[token.toLowerCase()];
    if (val !== undefined) {
      found.add(val);
    }
  }

  return Array.from(found).sort((a, b) => a - b);
}

function matchDrugsFromEntries(
  text: string,
  entries: readonly DrugMatcherEntry[]
): DrugMatchResult[] {
  const normalizedText = text.normalize('NFC');
  const results: DrugMatchResult[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    const terms = [
      entry.genericName,
      ...entry.brandAliases,
      ...(entry.devanagariAliases ?? []),
    ]
      .map((t) => t.normalize('NFC').trim())
      .filter((t) => t.length >= 2);

    const matched = terms.some((term) => {
      const isShortLatin = term.length <= 3 && /^[A-Za-z0-9]+$/.test(term);
      const pattern = new RegExp(
        `(?<![\\p{L}\\p{M}\\p{N}])${escapeRegExp(term)}(?:चा|ची|चे|च्या|ला|ने|नी|मुळे|पासून)?(?![\\p{L}\\p{M}\\p{N}])`,
        isShortLatin ? 'u' : 'iu'
      );
      return pattern.test(normalizedText);
    });

    if (matched) {
      const key = entry.drugId.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        results.push({ drugId: entry.drugId, canonicalName: entry.genericName });
      }
    }
  }

  return results;
}

function resolveMatchedDrugs(
  text: string,
  drugMatcher?: DrugMatcher
): Map<string, string> {
  const map = new Map<string, string>();
  if (!drugMatcher || !text.trim()) return map;

  let rawMatches: readonly (string | DrugMatchResult)[] = [];
  if (typeof drugMatcher === 'function') {
    rawMatches = drugMatcher(text);
  } else if (Array.isArray(drugMatcher)) {
    rawMatches = matchDrugsFromEntries(text, drugMatcher);
  } else {
    const obj = drugMatcher as {
      extractDrugs?: DrugMatcherFn;
      entries?: readonly DrugMatcherEntry[];
    };
    if (obj.extractDrugs) {
      rawMatches = obj.extractDrugs(text);
    } else if (obj.entries) {
      rawMatches = matchDrugsFromEntries(text, obj.entries);
    }
  }

  for (const item of rawMatches) {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (trimmed) {
        map.set(trimmed.toLowerCase(), trimmed);
      }
    } else {
      const key = (item.drugId ?? item.canonicalName).trim().toLowerCase();
      if (key) {
        map.set(key, item.canonicalName.trim() || key);
      }
    }
  }

  return map;
}

export function verifyTranslationEntities(
  input: VerifyTranslationEntitiesInput
): TranslationEntityCheckResult {
  const sourceText = input.sourceText.trim();
  const translatedText = input.translatedText.trim();

  const sourceNumbers = extractEntityNumbers(sourceText);
  const translatedNumbers = extractEntityNumbers(translatedText);
  const sourceDrugMap = resolveMatchedDrugs(sourceText, input.drugMatcher);
  const translatedDrugMap = resolveMatchedDrugs(translatedText, input.drugMatcher);

  const reasons: string[] = [];

  if (sourceText.length > 0 && translatedText.length === 0) {
    reasons.push('EMPTY_TRANSLATION');
  }

  const translatedNumberSet = new Set(translatedNumbers);
  const sourceNumberSet = new Set(sourceNumbers);

  for (const num of sourceNumbers) {
    if (!translatedNumberSet.has(num)) {
      reasons.push(`NUMBER_MISSING_IN_TRANSLATION: ${num}`);
    }
  }

  for (const num of translatedNumbers) {
    if (!sourceNumberSet.has(num)) {
      reasons.push(`NUMBER_ADDED_IN_TRANSLATION: ${num}`);
    }
  }

  for (const [key, label] of sourceDrugMap.entries()) {
    if (!translatedDrugMap.has(key)) {
      reasons.push(`DRUG_MISSING_IN_TRANSLATION: ${label}`);
    }
  }

  for (const [key, label] of translatedDrugMap.entries()) {
    if (!sourceDrugMap.has(key)) {
      reasons.push(`DRUG_ADDED_IN_TRANSLATION: ${label}`);
    }
  }

  const ok = reasons.length === 0;
  return {
    status: ok ? 'ready' : 'unavailable_mismatch',
    ok,
    reasons,
    sourceNumbers,
    translatedNumbers,
    sourceDrugs: Array.from(sourceDrugMap.values()).sort(),
    translatedDrugs: Array.from(translatedDrugMap.values()).sort(),
  };
}
