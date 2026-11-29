// purpose: Grapheme segmentation, length thresholds, and multilingual number extraction/normalization (mr/hi/en).

export const REFINE_TARGET_MIN_GRAPHEMES = 200 as const;
export const REFINE_TARGET_MAX_GRAPHEMES = 250 as const;
export const REFINE_SHORT_SKIP_GRAPHEMES = 250 as const;
export const REFINE_HARD_CAP_GRAPHEMES = 300 as const;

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

const UNIT_HINT =
  '(?:din|divas|diwas|days?|d|hafte|hafta|weeks?|mahine|mahina|months?|saal|varsha|years?|goli|golya|tablets?|capsules?|times?|bar|baar|baje|mg|ml|दिवस|दिन|आठवडे|महिने|गोळ्या)';

const NUMBER_WORD_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?:^|[\s,.;:!?()\-/|।'"\[\]{}])(?:one|ek|एक)(?=$|[\s,.;:!?()\-/|।'"\[\]{}])/gi, '1'],
  [/(?:^|[\s,.;:!?()\-/|।'"\[\]{}])(?:two|don|donhi|दोन|दोन्ही|दो)(?=$|[\s,.;:!?()\-/|।'"\[\]{}])/gi, '2'],
  [new RegExp(`(?:^|[\\s,.;:!?()\\-/|।'"\\[\\]{}])do(?=\\s+${UNIT_HINT}(?:$|[\\s,.;:!?()\\-/|।'"\\[\\]{}]))`, 'gi'), '2'],
  [/(?:^|[\s,.;:!?()\-/|।'"\[\]{}])(?:three|teen|तीन)(?=$|[\s,.;:!?()\-/|।'"\[\]{}])/gi, '3'],
  [/(?:^|[\s,.;:!?()\-/|।'"\[\]{}])(?:four|chaar|char|चार)(?=$|[\s,.;:!?()\-/|।'"\[\]{}])/gi, '4'],
  [/(?:^|[\s,.;:!?()\-/|।'"\[\]{}])(?:five|panch|paach|पाच|पाँच|पांच)(?=$|[\s,.;:!?()\-/|।'"\[\]{}])/gi, '5'],
  [/(?:^|[\s,.;:!?()\-/|।'"\[\]{}])(?:six|saha|chhe|chhah|सहा|छह|छे)(?=$|[\s,.;:!?()\-/|।'"\[\]{}])/gi, '6'],
  [/(?:^|[\s,.;:!?()\-/|।'"\[\]{}])(?:seven|saat|सात)(?=$|[\s,.;:!?()\-/|।'"\[\]{}])/gi, '7'],
  [new RegExp(`(?:^|[\\s,.;:!?()\\-/|।'"\\[\\]{}])sat(?=\\s+${UNIT_HINT}(?:$|[\\s,.;:!?()\\-/|।'"\\[\\]{}]))`, 'gi'), '7'],
  [/(?:^|[\s,.;:!?()\-/|।'"\[\]{}])(?:eight|aath|आठ)(?=$|[\s,.;:!?()\-/|।'"\[\]{}])/gi, '8'],
  [/(?:^|[\s,.;:!?()\-/|।'"\[\]{}])(?:nine|nau|नऊ|नौ)(?=$|[\s,.;:!?()\-/|।'"\[\]{}])/gi, '9'],
  [/(?:^|[\s,.;:!?()\-/|।'"\[\]{}])(?:ten|daha|das|दहा|दस)(?=$|[\s,.;:!?()\-/|।'"\[\]{}])/gi, '10'],
  [/(?:^|[\s,.;:!?()\-/|।'"\[\]{}])(?:eleven|akra|gyarah|अकरा|ग्यारह)(?=$|[\s,.;:!?()\-/|।'"\[\]{}])/gi, '11'],
  [/(?:^|[\s,.;:!?()\-/|।'"\[\]{}])(?:twelve|bara|barah|बारा|बारह)(?=$|[\s,.;:!?()\-/|।'"\[\]{}])/gi, '12'],
  [/(?:^|[\s,.;:!?()\-/|।'"\[\]{}])(?:thirteen|tera|terah|तेरा|तेरह)(?=$|[\s,.;:!?()\-/|।'"\[\]{}])/gi, '13'],
  [/(?:^|[\s,.;:!?()\-/|।'"\[\]{}])(?:fourteen|chauda|chaudah|चौदा|चौदह)(?=$|[\s,.;:!?()\-/|।'"\[\]{}])/gi, '14'],
  [/(?:^|[\s,.;:!?()\-/|।'"\[\]{}])(?:fifteen|pandhra|pandrah|पंधरा|पंद्रह)(?=$|[\s,.;:!?()\-/|।'"\[\]{}])/gi, '15'],
  [/(?:^|[\s,.;:!?()\-/|।'"\[\]{}])(?:twenty|vis|vees|bees|वीस|बीस)(?=$|[\s,.;:!?()\-/|।'"\[\]{}])/gi, '20'],
  [/(?:^|[\s,.;:!?()\-/|।'"\[\]{}])(?:thirty|tis|tees|तीस)(?=$|[\s,.;:!?()\-/|।'"\[\]{}])/gi, '30'],
];

const graphemeSegmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('mr-IN', { granularity: 'grapheme' })
    : null;

export function segmentGraphemes(text: string): string[] {
  const normalized = text.normalize('NFC');
  if (!normalized) return [];
  if (graphemeSegmenter) {
    const parts: string[] = [];
    for (const seg of graphemeSegmenter.segment(normalized)) {
      parts.push(seg.segment);
    }
    return parts;
  }
  return Array.from(normalized);
}

export function countGraphemes(text: string): number {
  return segmentGraphemes(text).length;
}

export function truncateGraphemes(text: string, maxGraphemes: number): string {
  if (maxGraphemes <= 0) return '';
  const segments = segmentGraphemes(text);
  if (segments.length <= maxGraphemes) {
    return text.normalize('NFC');
  }
  return segments.slice(0, maxGraphemes).join('').trimEnd();
}

export function normalizeDevanagariDigits(text: string): string {
  return text.normalize('NFC').replace(/[०-९]/g, (ch) => DEVANAGARI_DIGITS[ch] ?? ch);
}

function canonicalizeNumberToken(rawToken: string): string {
  if (rawToken.includes('.')) {
    const [intPart = '0', decPart = '0'] = rawToken.split('.');
    const cleanInt = intPart.replace(/^0+(?=\d)/, '') || '0';
    const cleanDec = decPart.replace(/0+$/, '');
    return cleanDec ? `${cleanInt}.${cleanDec}` : cleanInt;
  }
  return rawToken.replace(/^0+(?=\d)/, '') || '0';
}

export function extractNumbers(text: string): string[] {
  const normalized = normalizeDevanagariDigits(text);
  if (!normalized.trim()) return [];

  const seen = new Set<string>();

  const digitMatches = normalized.matchAll(/\d+(?:\.\d+)?/g);
  for (const match of digitMatches) {
    if (match[0]) {
      seen.add(canonicalizeNumberToken(match[0]));
    }
  }

  for (const [pattern, canonical] of NUMBER_WORD_PATTERNS) {
    pattern.lastIndex = 0;
    if (pattern.test(normalized)) {
      seen.add(canonical);
    }
  }

  return Array.from(seen).sort((a, b) => Number(a) - Number(b));
}
