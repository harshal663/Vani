// purpose: Deterministic Marathi/Hindi/English sentence composer emitting only reviewed templates and drug names.
import type { FoodRelation, LangCode, MedForm, RxItem, SlotCode } from '@vani/schema';
import { getTemplateLibrary, TIMING_JOINERS } from './library.js';

export const SLOT_ORDER: readonly SlotCode[] = ['M', 'A', 'N'] as const;

const MARATHI_DIGITS = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'] as const;

export type ComposableRxItem = Pick<RxItem, 'drugName' | 'form' | 'slots' | 'food' | 'days'> &
  Partial<Pick<RxItem, 'prn'>>;

export interface SunMoonSlot {
  slot: SlotCode;
  active: boolean;
  labelMr: string;
  icon: 'morning-sun' | 'noon-sun' | 'night-moon';
}

const SLOT_ICONS: Record<SlotCode, SunMoonSlot['icon']> = {
  M: 'morning-sun',
  A: 'noon-sun',
  N: 'night-moon',
};

export function normalizeSlots(slots: readonly SlotCode[]): SlotCode[] {
  const unique = new Set<SlotCode>(slots);
  return SLOT_ORDER.filter((slot) => unique.has(slot));
}

export function toMarathiDigits(value: number | string): string {
  return String(value).replace(/\d/g, (digit) => MARATHI_DIGITS[Number(digit)] ?? digit);
}

function formatDurationNumber(days: number, lang: LangCode): string {
  const truncated = Math.trunc(days);
  return lang === 'en-IN' ? String(truncated) : toMarathiDigits(truncated);
}

export function formatTiming(slots: readonly SlotCode[], lang: LangCode = 'mr-IN'): string {
  const lib = getTemplateLibrary(lang);
  const joiner = TIMING_JOINERS[lang] ?? TIMING_JOINERS['mr-IN'];
  const ordered = normalizeSlots(slots);
  const words = ordered.map((slot) => lib.slots[slot]);
  if (words.length === 0) return '';
  if (words.length === 1) return words[0] ?? '';
  if (words.length === 2) return `${words[0]} ${joiner} ${words[1]}`;
  return `${words.slice(0, -1).join(', ')} ${joiner} ${words[words.length - 1]}`;
}

export function formatTimingMr(slots: readonly SlotCode[]): string {
  return formatTiming(slots, 'mr-IN');
}

function sanitizeDrugName(raw: string): string {
  // Strip curly braces to prevent any placeholder collision while preserving drug text.
  return raw.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
}

export function composePrescriptionSentence(
  item: ComposableRxItem,
  lang: LangCode = 'mr-IN'
): string {
  const lib = getTemplateLibrary(lang);
  const orderedSlots = normalizeSlots(item.slots);
  const isPrn = Boolean(item.prn);
  const drug = sanitizeDrugName(item.drugName);
  const form: string = lib.forms[item.form satisfies MedForm] ?? '';
  const food: string = lib.food[item.food satisfies FoodRelation] ?? '';
  const timing =
    orderedSlots.length > 0
      ? formatTiming(orderedSlots, lang)
      : isPrn
        ? lib.ifNeeded
        : '';

  const [doseFrame = '', durationFrame = ''] = lib.sentenceFrame.split(/(?:\.|।)\s+/);
  const doseBase =
    doseFrame.endsWith('.') || doseFrame.endsWith('।') ? doseFrame : `${doseFrame}.`;

  const doseTokens: Record<'drug' | 'form' | 'timing' | 'food', string> = {
    drug,
    form,
    timing,
    food,
  };

  // Single-pass replacement guarantees drugName cannot trigger recursive template expansion.
  const doseSentence = doseBase
    .replace(/\{(drug|form|timing|food)\}/g, (_match: string, key: string) => {
      return doseTokens[key as keyof typeof doseTokens];
    })
    .replace(/\s+/g, ' ')
    .trim();

  const parts = [doseSentence];

  if (item.days !== null && Number.isFinite(item.days) && item.days > 0) {
    const durationSentence = durationFrame
      .replace(/\{n\}/g, formatDurationNumber(item.days, lang))
      .replace(/\s+/g, ' ')
      .trim();
    if (durationSentence) {
      parts.push(durationSentence);
    }
  }

  if (isPrn && orderedSlots.length > 0) {
    parts.push(`${lib.ifNeeded}.`);
  }

  return parts.join(' ');
}

export function composeTeachbackQuestion(
  item: Pick<RxItem, 'form'>,
  lang: LangCode = 'mr-IN'
): string {
  const lib = getTemplateLibrary(lang);
  const form = lib.forms[item.form] ?? '';
  return lib.teachbackFrame.replace(/\{form\}/g, form);
}

export function slotsToSunMoonStrip(
  slots: readonly SlotCode[],
  lang: LangCode = 'mr-IN'
): SunMoonSlot[] {
  const lib = getTemplateLibrary(lang);
  const activeSet = new Set(normalizeSlots(slots));
  return SLOT_ORDER.map((slot) => ({
    slot,
    active: activeSet.has(slot),
    labelMr: lib.slots[slot] ?? '',
    icon: SLOT_ICONS[slot],
  }));
}
