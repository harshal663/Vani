// purpose: Deterministic Muse vocabulary keyword builder combining Latin/Devanagari drugs and Marathi clinical terms.
import type { DrugEntry, SttPurpose } from '@vani/schema';

export const MAX_MUSE_KEYWORDS = 50;
export const MAX_MUSE_KEYWORD_CHARS = 30;

const MARATHI_TIME_FOOD_KEYWORDS: readonly string[] = [
  'सकाळी',
  'दुपारी',
  'रात्री',
  'संध्याकाळी',
  'जेवणापूर्वी',
  'जेवणानंतर',
  'जेवणासोबत',
  'रिकाम्या पोटी',
  'नाश्त्यानंतर',
  'गोळी',
  'सिरप',
  'कॅप्सूल',
  'गरज असल्यास',
  'दिवस',
  'दिवसांपासून',
];

const MARATHI_INTAKE_CLINICAL_KEYWORDS: readonly string[] = [
  'ताप',
  'खोकला',
  'डोकेदुखी',
  'सर्दी',
  'पोटदुखी',
  'अशक्तपणा',
  'अ‍ॅलर्जी',
  'नाही',
];

export interface BuildKeywordsOptions {
  maxKeywords?: number;
  lang?: string;
}

const ENGLISH_TIME_FOOD_KEYWORDS: readonly string[] = [
  'morning',
  'afternoon',
  'night',
  'before food',
  'after food',
  'with food',
  'empty stomach',
  'days',
];

function compareCodePoints(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function sanitizeTerm(raw: string): string | null {
  const cleaned = raw.normalize('NFC').replace(/[\u200B\u200C\u2060\uFEFF]/g, '').trim();
  if (!cleaned || cleaned.length > MAX_MUSE_KEYWORD_CHARS) {
    return null;
  }
  return cleaned;
}

function uniqueSorted(values: Iterable<string>, caseInsensitiveLatin = false): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const clean = sanitizeTerm(raw);
    if (!clean) continue;
    const key = caseInsensitiveLatin ? clean.toLowerCase() : clean;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  out.sort(compareCodePoints);
  return out;
}

export function buildKeywords(
  dictionary: readonly DrugEntry[],
  mode: SttPurpose = 'intake',
  options: BuildKeywordsOptions = {}
): string[] {
  const cap = Math.max(
    1,
    Math.min(MAX_MUSE_KEYWORDS, Math.floor(options.maxKeywords ?? MAX_MUSE_KEYWORDS))
  );
  const shortLang = options.lang?.trim().toLowerCase().split(/[-_]/, 1)[0] ?? '';

  if (shortLang === 'en') {
    if (mode === 'teachback') {
      // S5 evidence: omitting Devanagari/drug keywords on English teach-back cuts CER from 0.893 to 0.000.
      return [];
    }
    const latinPool: string[] = [];
    for (const entry of dictionary) {
      if (entry.genericName) latinPool.push(entry.genericName);
      if (Array.isArray(entry.brandAliases)) {
        for (const b of entry.brandAliases) latinPool.push(b);
      }
    }
    return uniqueSorted([...ENGLISH_TIME_FOOD_KEYWORDS, ...latinPool], true).slice(0, cap);
  }

  const marathiClinicalPool = uniqueSorted(
    mode === 'teachback'
      ? MARATHI_TIME_FOOD_KEYWORDS
      : [...MARATHI_TIME_FOOD_KEYWORDS, ...MARATHI_INTAKE_CLINICAL_KEYWORDS]
  );

  if (mode === 'teachback') {
    return marathiClinicalPool.slice(0, cap);
  }

  const devanagariDrugsRaw: string[] = [];
  const latinGenericRaw: string[] = [];
  const latinBrandRaw: string[] = [];

  for (const entry of dictionary) {
    if (entry.marathiHint) {
      devanagariDrugsRaw.push(entry.marathiHint);
    }
    if (Array.isArray(entry.devanagariAliases)) {
      for (const alias of entry.devanagariAliases) {
        devanagariDrugsRaw.push(alias);
      }
    }
    if (entry.genericName) {
      latinGenericRaw.push(entry.genericName);
    }
    if (Array.isArray(entry.brandAliases)) {
      for (const brand of entry.brandAliases) {
        latinBrandRaw.push(brand);
      }
    }
  }

  const devanagariDrugs = uniqueSorted(devanagariDrugsRaw);
  const latinDrugs = uniqueSorted([...latinGenericRaw, ...latinBrandRaw], true);

  // Allocate deterministic quotas so Latin drugs, Devanagari drugs, and Marathi time/food words are all represented.
  const marathiQuota = Math.min(marathiClinicalPool.length, Math.ceil(cap * 0.3));
  const devanagariQuota = Math.min(devanagariDrugs.length, Math.ceil(cap * 0.35));

  const selected: string[] = [];
  const seen = new Set<string>();

  const pushTerm = (term: string) => {
    if (selected.length >= cap) return;
    const key = term.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    selected.push(term);
  };

  for (let i = 0; i < marathiQuota; i++) {
    pushTerm(marathiClinicalPool[i]!);
  }
  for (let i = 0; i < devanagariQuota; i++) {
    pushTerm(devanagariDrugs[i]!);
  }
  for (const term of latinDrugs) {
    if (selected.length >= cap) break;
    pushTerm(term);
  }
  for (const term of devanagariDrugs) {
    if (selected.length >= cap) break;
    pushTerm(term);
  }
  for (const term of marathiClinicalPool) {
    if (selected.length >= cap) break;
    pushTerm(term);
  }

  selected.sort(compareCodePoints);
  return selected;
}
