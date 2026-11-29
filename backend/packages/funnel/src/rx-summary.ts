// purpose: Deterministic <=400-character English prescription summary builder with progressive tightening.
import type { DrugEntry, FoodRelation, MedForm, RxItem, SlotCode } from '@vani/schema';

export const RX_SUMMARY_MAX_CHARS = 400 as const;

export type RxDictionaryInput =
  | readonly DrugEntry[]
  | ReadonlyMap<string, DrugEntry>
  | Readonly<Record<string, DrugEntry>>;

export interface RxSummaryResult {
  summary400: string;
  summarySource: 'deterministic';
}

const ABBR_FORMS: Record<MedForm, string> = {
  tablet: 'tab',
  capsule: 'cap',
  syrup: 'syp',
  suspension: 'susp',
  drops: 'drops',
  inhaler: 'inh',
  ointment: 'oint',
  cream: 'crm',
  gel: 'gel',
  injection: 'inj',
  sachet: 'sach',
  spray: 'spr',
};

const FULL_FOOD: Record<FoodRelation, string> = {
  after: 'after food',
  before: 'before food',
  with: 'with food',
  empty: 'empty stomach',
};

const ABBR_FOOD: Record<FoodRelation, string> = {
  after: 'after',
  before: 'before',
  with: 'with',
  empty: 'empty',
};

const SLOT_ORDER: Record<SlotCode, number> = { M: 0, A: 1, N: 2 };

function buildDictionaryIndex(
  dictionary?: RxDictionaryInput
): { byId: Map<string, DrugEntry>; byName: Map<string, DrugEntry> } {
  const byId = new Map<string, DrugEntry>();
  const byName = new Map<string, DrugEntry>();
  if (!dictionary) return { byId, byName };

  const add = (entry: DrugEntry): void => {
    byId.set(entry.drugId, entry);
    byName.set(entry.genericName.trim().toLowerCase(), entry);
    for (const alias of entry.brandAliases) {
      byName.set(alias.trim().toLowerCase(), entry);
    }
  };

  if (Array.isArray(dictionary)) {
    for (const entry of dictionary) add(entry);
  } else if (dictionary instanceof Map) {
    for (const entry of dictionary.values()) add(entry);
  } else {
    for (const entry of Object.values(dictionary as Record<string, DrugEntry>)) {
      add(entry);
    }
  }

  return { byId, byName };
}

function resolveGenericName(
  item: RxItem,
  index: { byId: Map<string, DrugEntry>; byName: Map<string, DrugEntry> }
): string {
  const byId = index.byId.get(item.drugId);
  if (byId) return byId.genericName;
  const byName = index.byName.get(item.drugName.trim().toLowerCase());
  if (byName) return byName.genericName;
  return item.drugName.trim();
}

function sortSlots(slots: readonly SlotCode[]): SlotCode[] {
  const unique = Array.from(new Set(slots));
  unique.sort((a, b) => SLOT_ORDER[a] - SLOT_ORDER[b]);
  return unique;
}

function abbreviateTextTokens(text: string): string {
  return text
    .replace(/\s+(mg|mcg|ug|ml|gm|g|iu|%)\b/gi, '$1')
    .replace(/\bmilligrams?\b/gi, 'mg')
    .replace(/\btablets?\b/gi, 'tab')
    .replace(/\bcapsules?\b/gi, 'cap')
    .replace(/\bmorning\b/gi, 'morn')
    .replace(/\bafternoon\b/gi, 'noon')
    .replace(/\bnight\b/gi, 'night')
    .replace(/\b(\d+)\s*days?\b/gi, '$1d')
    .replace(/\bdays?\b/gi, 'd')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatStrength(strength: string, abbreviate: boolean): string {
  const cleaned = strength.trim();
  if (!abbreviate) return cleaned;
  return cleaned.replace(/\s+(mg|mcg|ug|ml|gm|g|iu|%)\b/gi, '$1');
}

function formatSlotsSegment(item: RxItem): { slotsPart: string; sosInSlots: boolean } {
  const ordered = sortSlots(item.slots);
  const dosePrefix = item.dosePerIntake !== 1 ? `${item.dosePerIntake}x ` : '';

  if (ordered.length === 0) {
    return item.prn
      ? { slotsPart: `${dosePrefix}SOS`.trim(), sosInSlots: true }
      : { slotsPart: `${dosePrefix}OD`.trim(), sosInSlots: false };
  }

  const joined = `${dosePrefix}${ordered.join('-')}`;
  if (item.prn && item.days !== null) {
    return { slotsPart: `${joined} SOS`, sosInSlots: true };
  }
  return { slotsPart: joined, sosInSlots: false };
}

function formatItem(
  item: RxItem,
  genericName: string,
  options: { abbreviate: boolean; includeNote: boolean }
): string {
  const strength = formatStrength(item.strength, options.abbreviate);
  const form = options.abbreviate ? ABBR_FORMS[item.form] : item.form;
  const { slotsPart, sosInSlots } = formatSlotsSegment(item);
  const food = options.abbreviate ? ABBR_FOOD[item.food] : FULL_FOOD[item.food];

  const tailParts: string[] = [slotsPart, food];
  if (item.days !== null) {
    tailParts.push(`${item.days}d`);
  } else if (item.prn && !sosInSlots) {
    tailParts.push('SOS');
  }

  let line = `${genericName} ${strength} ${form}: ${tailParts.join(', ')}`;

  if (options.includeNote && item.note?.trim()) {
    const noteText = options.abbreviate
      ? abbreviateTextTokens(item.note)
      : item.note.trim();
    if (noteText) {
      line += ` (${noteText})`;
    }
  }

  return line;
}

export function buildRxSummary(
  items: readonly RxItem[],
  dictionary?: RxDictionaryInput
): RxSummaryResult {
  if (items.length === 0) {
    return { summary400: 'No medications prescribed', summarySource: 'deterministic' };
  }

  const index = buildDictionaryIndex(dictionary);
  const resolvedNames = items.map((item) => resolveGenericName(item, index));

  // Stage 0: Full readable English summary
  const stage0 = items
    .map((item, i) => formatItem(item, resolvedNames[i] ?? item.drugName, { abbreviate: false, includeNote: true }))
    .join('; ');
  if (stage0.length <= RX_SUMMARY_MAX_CHARS) {
    return { summary400: stage0, summarySource: 'deterministic' };
  }

  // Stage 1: Progressive tightening (1) abbreviate
  const stage1 = items
    .map((item, i) => formatItem(item, resolvedNames[i] ?? item.drugName, { abbreviate: true, includeNote: true }))
    .join('; ');
  if (stage1.length <= RX_SUMMARY_MAX_CHARS) {
    return { summary400: stage1, summarySource: 'deterministic' };
  }

  // Stage 2: Progressive tightening (2) drop notes
  const compactLines = items.map((item, i) =>
    formatItem(item, resolvedNames[i] ?? item.drugName, { abbreviate: true, includeNote: false })
  );
  const stage2 = compactLines.join('; ');
  if (stage2.length <= RX_SUMMARY_MAX_CHARS) {
    return { summary400: stage2, summarySource: 'deterministic' };
  }

  // Stage 3: Progressive tightening (3) keep first N complete items + "+k more (see record)"
  for (let keep = compactLines.length - 1; keep >= 1; keep -= 1) {
    const remaining = compactLines.length - keep;
    const suffix = `; +${remaining} more (see record)`;
    const candidate = `${compactLines.slice(0, keep).join('; ')}${suffix}`;
    if (candidate.length <= RX_SUMMARY_MAX_CHARS) {
      return { summary400: candidate, summarySource: 'deterministic' };
    }
  }

  // Extreme fallback if even a single item exceeds 400 chars
  const moreSuffix = compactLines.length > 1 ? ` (+${compactLines.length - 1} more (see record))` : '';
  const maxBody = RX_SUMMARY_MAX_CHARS - moreSuffix.length - 3;
  const head = (compactLines[0] ?? '').slice(0, Math.max(0, maxBody)).trimEnd();
  return {
    summary400: `${head}...${moreSuffix}`.slice(0, RX_SUMMARY_MAX_CHARS),
    summarySource: 'deterministic',
  };
}
