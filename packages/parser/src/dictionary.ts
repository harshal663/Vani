// purpose: Indian drug dictionary loader with O(1) exact/alias lookup and Levenshtein + phonetic nearest-match suggester.
import type { DrugEntry, MedForm } from '@vani/schema';
import drugsSeedJson from '../data/drugs.seed.json' with { type: 'json' };

export const DICTIONARY_VERSION = '1.0.0-synthetic' as const;

export const DRUG_DICTIONARY: readonly DrugEntry[] = drugsSeedJson as DrugEntry[];

export type DrugMatchSource = 'genericName' | 'brandAlias' | 'devanagariAlias';

export interface ExactDrugMatch {
  entry: DrugEntry;
  matchedBy: DrugMatchSource;
  matchedTerm: string;
}

export interface DrugMention {
  drugId: string;
  genericName: string;
  matchedTerm: string;
  start: number;
  end: number;
}

export interface DrugSuggestion {
  drugId: string;
  genericName: string;
  brandAliases: string[];
  form: MedForm;
  allowedStrengths: string[];
  marathiHint: string;
  score: number;
  reason: string;
}

export interface KnownDrugTerm {
  term: string;
  phonetic: string;
  rawTerm: string;
  entry: DrugEntry;
  matchedBy: DrugMatchSource;
  isDevanagari: boolean;
}

interface PrecomputedCandidate {
  raw: string;
  norm: string;
  phon: string;
  isDevanagari: boolean;
}

interface IndexedDrugCandidates {
  entry: DrugEntry;
  candidates: PrecomputedCandidate[];
}

const DEVANAGARI_CHAR_RE = /[\u0900-\u097F]/;

export function normalizeDrugKey(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/[\u200C\u200D]/g, '')
    .replace(/\u0972/g, 'अॅ')
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u0963\u0966-\u096F\u0971-\u097F\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Deterministic Indian-English & Marathi-accented phonetic normalization:
 * ph->f, z->j, v->w, aspirated consonants, soft c, vowel collapse, double-letter collapse.
 * Used ONLY for ranking nearest-match suggestions on unknown drugs — never for auto-substitution.
 */
export function phoneticNormalize(raw: string): string {
  let s = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!s) return '';

  s = s
    .replace(/ph/g, 'f')
    .replace(/gh/g, 'g')
    .replace(/kh/g, 'k')
    .replace(/th/g, 't')
    .replace(/dh/g, 'd')
    .replace(/bh/g, 'b')
    .replace(/sh/g, 's')
    .replace(/ck/g, 'k')
    .replace(/c([eiy])/g, 's$1')
    .replace(/c/g, 'k')
    .replace(/q/g, 'k')
    .replace(/z/g, 'j')
    .replace(/v/g, 'w')
    .replace(/x/g, 'ks')
    .replace(/y/g, 'i')
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/ae/g, 'e')
    .replace(/([a-z0-9])\1+/g, '$1');

  if (s.length > 4 && s.endsWith('e')) {
    s = s.slice(0, -1);
  }
  return s;
}

const DRUG_BY_ID = new Map<string, DrugEntry>();
const DRUG_BY_NORM_TERM = new Map<string, ExactDrugMatch>();
const KNOWN_DRUG_TERMS: KnownDrugTerm[] = [];
const INDEXED_DRUG_CANDIDATES: IndexedDrugCandidates[] = [];
let MAX_TERM_WORDS = 1;

function indexTerm(
  entry: DrugEntry,
  rawTerm: string,
  matchedBy: DrugMatchSource,
  candidates: PrecomputedCandidate[]
): void {
  const norm = normalizeDrugKey(rawTerm);
  if (!norm) return;
  const isDevanagari = DEVANAGARI_CHAR_RE.test(norm);
  const phon = isDevanagari ? '' : phoneticNormalize(rawTerm);

  if (!DRUG_BY_NORM_TERM.has(norm)) {
    DRUG_BY_NORM_TERM.set(norm, {
      entry,
      matchedBy,
      matchedTerm: rawTerm,
    });
  }

  const wordCount = norm.split(/[\s-]+/).filter(Boolean).length;
  if (wordCount > MAX_TERM_WORDS) {
    MAX_TERM_WORDS = wordCount;
  }

  KNOWN_DRUG_TERMS.push({
    term: norm,
    phonetic: phon,
    rawTerm,
    entry,
    matchedBy,
    isDevanagari,
  });
  candidates.push({ raw: rawTerm, norm, phon, isDevanagari });
}

function buildDictionaryIndices(): void {
  for (const entry of DRUG_DICTIONARY) {
    DRUG_BY_ID.set(entry.drugId, entry);
    const candidates: PrecomputedCandidate[] = [];

    indexTerm(entry, entry.genericName, 'genericName', candidates);
    for (const alias of entry.brandAliases) {
      indexTerm(entry, alias, 'brandAlias', candidates);
    }
    for (const devAlias of entry.devanagariAliases ?? []) {
      indexTerm(entry, devAlias, 'devanagariAlias', candidates);
    }

    INDEXED_DRUG_CANDIDATES.push({ entry, candidates });
  }

  // Longest-first deterministic order so multi-word drugs/brands match before prefixes.
  KNOWN_DRUG_TERMS.sort((a, b) => b.term.length - a.term.length);
}

buildDictionaryIndices();

export function lookupDrugById(drugId: string): DrugEntry | null {
  return DRUG_BY_ID.get(drugId) ?? null;
}

export function lookupExactDrug(query: string): ExactDrugMatch | null {
  const norm = normalizeDrugKey(query);
  if (!norm) return null;
  return DRUG_BY_NORM_TERM.get(norm) ?? null;
}

export function getAllKnownDrugTerms(): readonly KnownDrugTerm[] {
  return KNOWN_DRUG_TERMS;
}

const WORD_TOKEN_RE =
  /[a-zA-Z0-9\u0900-\u0963\u0966-\u096F\u0971-\u097F](?:[a-zA-Z0-9\u0900-\u0963\u0966-\u096F\u0971-\u097F\u200C\u200D]*[a-zA-Z0-9\u0900-\u0963\u0966-\u096F\u0971-\u097F])?/g;
const ALLOWED_JOINER_RE = /^[\s-]+$/;
const MARATHI_SUFFIX_RE = /(च्या|ची|चा|चे|ला|ने)$/;

/**
 * Deterministically detects all Latin and Devanagari dictionary drug mentions in text
 * using O(1) normalized token-window lookups (longest-match-first, non-overlapping).
 */
export function findDrugMentions(text: string): DrugMention[] {
  if (!text) return [];

  const tokens: Array<{ start: number; end: number; raw: string }> = [];
  WORD_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = WORD_TOKEN_RE.exec(text)) !== null) {
    tokens.push({
      start: match.index,
      end: match.index + match[0].length,
      raw: match[0],
    });
  }

  if (tokens.length === 0) return [];

  const mentions: DrugMention[] = [];
  let i = 0;

  while (i < tokens.length) {
    let matchedLen = 0;
    const maxLen = Math.min(MAX_TERM_WORDS, tokens.length - i);

    for (let len = maxLen; len >= 1; len--) {
      let contiguous = true;
      for (let k = 0; k < len - 1; k++) {
        const gap = text.slice(tokens[i + k]!.end, tokens[i + k + 1]!.start);
        if (!ALLOWED_JOINER_RE.test(gap)) {
          contiguous = false;
          break;
        }
      }
      if (!contiguous) continue;

      const spanStart = tokens[i]!.start;
      const spanEnd = tokens[i + len - 1]!.end;
      const rawSlice = text.slice(spanStart, spanEnd);
      const normKey = normalizeDrugKey(rawSlice);
      const exact = normKey ? DRUG_BY_NORM_TERM.get(normKey) : undefined;

      if (exact) {
        mentions.push({
          drugId: exact.entry.drugId,
          genericName: exact.entry.genericName,
          matchedTerm: rawSlice,
          start: spanStart,
          end: spanEnd,
        });
        matchedLen = len;
        break;
      }

      if (len === 1 && DEVANAGARI_CHAR_RE.test(rawSlice)) {
        const suffixMatch = MARATHI_SUFFIX_RE.exec(rawSlice);
        if (suffixMatch) {
          const stemRaw = rawSlice.slice(0, rawSlice.length - suffixMatch[0].length);
          const stemNorm = normalizeDrugKey(stemRaw);
          if (stemNorm.length >= 4) {
            const stemExact = DRUG_BY_NORM_TERM.get(stemNorm);
            if (stemExact) {
              mentions.push({
                drugId: stemExact.entry.drugId,
                genericName: stemExact.entry.genericName,
                matchedTerm: stemRaw,
                start: spanStart,
                end: spanStart + stemRaw.length,
              });
              matchedLen = 1;
              break;
            }
          }
        }
      }
    }

    i += matchedLen > 0 ? matchedLen : 1;
  }

  return mentions;
}

export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j]!;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n]!;
}

/**
 * Returns up to `limit` (default 3) nearest dictionary matches for an unknown drug name
 * using Levenshtein + Indian-English phonetic normalization.
 * NEVER auto-substitutes; meant strictly for one-tap doctor selection.
 */
export function suggestNearestDrugs(query: string, limit = 3): DrugSuggestion[] {
  const norm = normalizeDrugKey(query);
  const queryIsDevanagari = DEVANAGARI_CHAR_RE.test(norm);
  const phon = queryIsDevanagari ? '' : phoneticNormalize(query);
  if (norm.length < 2 && phon.length < 2) return [];

  const scored: DrugSuggestion[] = [];

  for (const { entry, candidates } of INDEXED_DRUG_CANDIDATES) {
    let bestScore = 0;
    let bestReason = '';

    for (const cand of candidates) {
      if (cand.isDevanagari !== queryIsDevanagari) continue;
      const cNorm = cand.norm;
      const cPhon = cand.phon;

      if (phon && cPhon && phon === cPhon) {
        bestScore = 0.96;
        bestReason = `Phonetic match to ${cand.raw}`;
        break;
      }

      const isPrefix = cNorm.startsWith(norm) || norm.startsWith(cNorm);
      const maxLexLen = Math.max(norm.length, cNorm.length);
      const maxPhonLen = Math.max(phon.length, cPhon.length);

      let lexScore = 0;
      if (maxLexLen > 0 && Math.abs(norm.length - cNorm.length) / maxLexLen <= 0.55) {
        lexScore = 1 - levenshteinDistance(norm, cNorm) / maxLexLen;
      }

      let phonScore = 0;
      if (maxPhonLen > 0 && Math.abs(phon.length - cPhon.length) / maxPhonLen <= 0.55) {
        phonScore = (1 - levenshteinDistance(phon, cPhon) / maxPhonLen) * 0.96;
      }

      let score = Math.max(lexScore, phonScore);
      let reason =
        phonScore > lexScore
          ? `Phonetic match to ${cand.raw}`
          : `Similar spelling to ${cand.raw}`;

      if (isPrefix) {
        score = Math.max(score, 0.75);
        reason = `Prefix match with ${cand.raw}`;
      }

      if (score > bestScore) {
        bestScore = score;
        bestReason = reason;
      }
    }

    if (bestScore >= 0.45) {
      scored.push({
        drugId: entry.drugId,
        genericName: entry.genericName,
        brandAliases: [...entry.brandAliases],
        form: entry.form,
        allowedStrengths: [...entry.allowedStrengths],
        marathiHint: entry.marathiHint,
        score: Number(bestScore.toFixed(2)),
        reason: bestReason,
      });
    }
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}
