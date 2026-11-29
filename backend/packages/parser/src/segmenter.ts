// purpose: Deterministic multi-medicine segmenter handling newlines, commas, list numbers, and inline conjunctions.
import { getAllKnownDrugTerms, normalizeDrugKey } from './dictionary.js';

const FORM_START_REGEX =
  /^(?:tab(?:let)?s?|cap(?:sule)?s?|syp|syrup|susp(?:ension)?|inj(?:ection)?|eye\s+drops?|ear\s+drops?|nasal\s+drops?|drops?|inhaler|oint(?:ment)?|cream|gel|sachet|spray)\b/i;

const KNOWN_TERMS = getAllKnownDrugTerms();

function startsWithMedicineBoundary(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (FORM_START_REGEX.test(trimmed)) return true;

  const norm = normalizeDrugKey(trimmed);
  for (const known of KNOWN_TERMS) {
    if (norm === known.term || norm.startsWith(`${known.term} `)) {
      return true;
    }
  }
  return false;
}

/**
 * Splits a multi-medicine prescription dictation into individual medicine segments.
 * Preserves phrases like "morning and night" or "before food and after food" within a single segment.
 */
export function identifyMedicineSegments(normalizedText: string): string[] {
  if (!normalizedText.trim()) return [];

  const roughLines = normalizedText
    .split(/[\n;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const segments: string[] = [];

  for (const line of roughLines) {
    const cleaned = line
      .replace(/^\s*(?:rx\s*:?\s*)/i, '')
      .replace(/^\s*\d+\s*[.)]\s*/, '')
      .trim();
    if (!cleaned) continue;

    // Split on comma or inline conjunctions (and/aur/plus/then) only when followed by a form or known drug boundary,
    // OR on comma whenever the comma separates non-empty clauses where the right side isn't just timing/food/notes.
    const splitCandidates = cleaned.split(/\s*(?:,|(?:\.\s+)|\s+(?:and|aur|plus|then)\s+)\s*/i);
    if (splitCandidates.length === 1) {
      const single = cleaned.replace(/\.$/, '').trim();
      if (single) segments.push(single);
      continue;
    }

    // Reconstruct delimiters carefully: only break when the right-hand piece starts a new medicine segment
    // (form keyword, known drug name, or preceded by comma/period with a capitalized/drug-like head).
    const delimiterRegex = /(\s*,\s*|\s*\.\s+|\s+(?:and|aur|plus|then)\s+)/gi;
    const tokens = cleaned.split(delimiterRegex);
    let current = tokens[0] ?? '';

    for (let i = 1; i < tokens.length; i += 2) {
      const delim = tokens[i] ?? '';
      const nextPart = tokens[i + 1] ?? '';
      const isCommaOrPeriod = delim.includes(',') || delim.includes('.');
      const nextTrimmed = nextPart.trim();

      const looksLikeNewMedicine =
        startsWithMedicineBoundary(nextTrimmed) ||
        (isCommaOrPeriod &&
          /^(?:\d+\s*[.)]\s*)?[A-Za-z][A-Za-z0-9-]{2,}/.test(nextTrimmed) &&
          !/^(?:after|before|with|empty|khane|subah|shaam|raat|morning|afternoon|evening|night|for|x\s*\d|\d+\s*(?:days?|din|weeks?|months?)|with\s+warm\s+water|shake\s+well|for\s+fever|for\s+pain)/i.test(
            nextTrimmed
          ));

      if (looksLikeNewMedicine) {
        const finalized = current.replace(/^\s*\d+\s*[.)]\s*/, '').replace(/\.$/, '').trim();
        if (finalized) segments.push(finalized);
        current = nextPart;
      } else {
        current += delim + nextPart;
      }
    }

    const tail = current.replace(/^\s*\d+\s*[.)]\s*/, '').replace(/\.$/, '').trim();
    if (tail) segments.push(tail);
  }

  return segments;
}
