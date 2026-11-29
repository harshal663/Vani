// purpose: Deterministic intake chip builder, chip edit applier, and Marathi story composer without LLM calls.
import type {
  IntakeChip,
  IntakeChipKind,
  IntakeEditAction,
  IntakeFields,
  LangCode,
  ShortLangCode,
} from '@vani/schema';

export type SupportedChipLang = LangCode | ShortLangCode;

export interface ApplyChipEditsResult {
  fields: IntakeFields;
  chips: IntakeChip[];
  clean_mr: string;
  cleanMr: string;
  appliedEdits: number;
}

interface ChipMeta {
  icon: string;
  prefixMr: string;
  prefixHi: string;
  prefixEn: string;
}

const CHIP_META: Record<IntakeChipKind, ChipMeta> = {
  complaint: {
    icon: 'thermometer',
    prefixMr: 'तक्रार',
    prefixHi: 'शिकायत',
    prefixEn: 'Complaint',
  },
  duration: {
    icon: 'clock',
    prefixMr: 'कालावधी',
    prefixHi: 'अवधि',
    prefixEn: 'Duration',
  },
  severity: {
    icon: 'gauge',
    prefixMr: 'तीव्रता',
    prefixHi: 'तीव्रता',
    prefixEn: 'Severity',
  },
  associated: {
    icon: 'plus-circle',
    prefixMr: 'सोबत',
    prefixHi: 'साथ में',
    prefixEn: 'Associated',
  },
  negative: {
    icon: 'ban',
    prefixMr: 'नाही',
    prefixHi: 'नहीं',
    prefixEn: 'No',
  },
  allergy: {
    icon: 'alert-triangle',
    prefixMr: 'ॲलर्जी',
    prefixHi: 'एलर्जी',
    prefixEn: 'Allergy',
  },
  medicine: {
    icon: 'pill',
    prefixMr: 'औषध',
    prefixHi: 'दवा',
    prefixEn: 'Medicine',
  },
  other: {
    icon: 'file-text',
    prefixMr: 'इतर',
    prefixHi: 'अन्य',
    prefixEn: 'Other',
  },
};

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

const WORD_TO_NUM: Record<string, number> = {
  एक: 1,
  one: 1,
  दोन: 2,
  दो: 2,
  two: 2,
  तीन: 3,
  three: 3,
  चार: 4,
  four: 4,
  पाच: 5,
  पांच: 5,
  five: 5,
  सहा: 6,
  छह: 6,
  six: 6,
  सात: 7,
  seven: 7,
  आठ: 8,
  eight: 8,
  नऊ: 9,
  नौ: 9,
  nine: 9,
  दहा: 10,
  दस: 10,
  ten: 10,
  अकरा: 11,
  ग्यारह: 11,
  eleven: 11,
  बारा: 12,
  बारह: 12,
  twelve: 12,
  पंधरा: 15,
  पंद्रह: 15,
  fifteen: 15,
  वीस: 20,
  बीस: 20,
  twenty: 20,
  तीस: 30,
  thirty: 30,
};

export const MAX_CLEAN_MR_GRAPHEMES = 300 as const;

export function normalizeShortLang(lang?: SupportedChipLang): ShortLangCode {
  if (!lang) return 'mr';
  if (lang.startsWith('hi')) return 'hi';
  if (lang.startsWith('en')) return 'en';
  return 'mr';
}

function makeChip(id: string, kind: IntakeChipKind, value: string, editable = true): IntakeChip {
  const meta = CHIP_META[kind];
  return {
    id,
    kind,
    label_mr: `${meta.prefixMr}: ${value}`,
    label_hi: `${meta.prefixHi}: ${value}`,
    label_en: `${meta.prefixEn}: ${value}`,
    icon: meta.icon,
    value,
    editable,
  };
}

export function getChipLabel(chip: IntakeChip, lang?: SupportedChipLang): string {
  const shortLang = normalizeShortLang(lang);
  if (shortLang === 'hi' && chip.label_hi) return chip.label_hi;
  if (shortLang === 'en' && chip.label_en) return chip.label_en;
  return chip.label_mr;
}

export function buildChipsFromFields(
  fields: IntakeFields,
  _lang: SupportedChipLang = 'mr'
): IntakeChip[] {
  const chips: IntakeChip[] = [];
  let seq = 1;
  const push = (kind: IntakeChipKind, raw: string | null | undefined): void => {
    const val = raw?.trim();
    if (!val) return;
    chips.push(makeChip(`c_${seq++}`, kind, val, true));
  };

  push('complaint', fields.complaint);
  push('duration', fields.duration_text);
  push('severity', fields.severity);
  for (const item of fields.associated) push('associated', item);
  for (const item of fields.negatives) push('negative', item);
  for (const item of fields.allergies) push('allergy', item);
  for (const item of fields.current_meds) push('medicine', item);
  push('other', fields.other);

  return chips;
}

function normalizeDigits(text: string): string {
  return text.replace(/[०-९]/g, (d) => DEVANAGARI_DIGITS[d] ?? d);
}

function parseDurationDays(durationText: string): number | null {
  const normalized = normalizeDigits(durationText).trim().toLowerCase();
  if (!normalized) return null;

  let base: number | null = null;
  const digitMatch = normalized.match(/\b(\d+)\b/);
  if (digitMatch?.[1]) {
    base = Number.parseInt(digitMatch[1], 10);
  } else {
    for (const token of normalized.split(/\s+/)) {
      const cleaned = token.replace(/[^\p{L}\p{M}]/gu, '');
      if (cleaned && WORD_TO_NUM[cleaned] !== undefined) {
        base = WORD_TO_NUM[cleaned];
        break;
      }
    }
  }

  if (base === null || !Number.isFinite(base) || base < 0) return null;
  if (/आठवड|week|wk|hafta|हफ्त/.test(normalized)) return base * 7;
  if (/महिन|month|mahin/.test(normalized)) return base * 30;
  return base;
}

function cloneFields(fields: IntakeFields): IntakeFields {
  return {
    complaint: fields.complaint,
    duration_text: fields.duration_text,
    duration_days: fields.duration_days,
    severity: fields.severity,
    associated: [...fields.associated],
    negatives: [...fields.negatives],
    allergies: [...fields.allergies],
    current_meds: [...fields.current_meds],
    other: fields.other,
  };
}

function removeChipFromFields(fields: IntakeFields, chip: IntakeChip): void {
  const needle = chip.value.trim().toLowerCase();
  const matches = (candidate: string): boolean => candidate.trim().toLowerCase() === needle;

  switch (chip.kind) {
    case 'complaint':
      if (fields.complaint && matches(fields.complaint)) {
        fields.complaint = null;
      }
      break;
    case 'duration':
      fields.duration_text = null;
      fields.duration_days = null;
      break;
    case 'severity':
      if (fields.severity && matches(fields.severity)) {
        fields.severity = null;
      }
      break;
    case 'associated':
      fields.associated = fields.associated.filter((item) => !matches(item));
      break;
    case 'negative':
      fields.negatives = fields.negatives.filter((item) => !matches(item));
      break;
    case 'allergy':
      fields.allergies = fields.allergies.filter((item) => !matches(item));
      break;
    case 'medicine':
      fields.current_meds = fields.current_meds.filter((item) => !matches(item));
      break;
    case 'other':
      if (fields.other && matches(fields.other)) {
        fields.other = null;
      }
      break;
  }
}

function formatDurationPhraseMr(durationText: string): string {
  const trimmed = durationText.trim();
  if (!trimmed) return '';
  if (/पासून/.test(trimmed)) return trimmed;
  if (/दिवस$/.test(trimmed)) return trimmed.replace(/दिवस$/, 'दिवसांपासून');
  if (/आठवडा$|आठवडे$/.test(trimmed)) return trimmed.replace(/आठवड[ाे]$/, 'आठवड्यांपासून');
  if (/महिना$|महिने$/.test(trimmed)) return trimmed.replace(/महिन[ाे]$/, 'महिन्यांपासून');
  if (/तास$/.test(trimmed)) return trimmed.replace(/तास$/, 'तासांपासून');
  return `${trimmed} पासून`;
}

function ensureSentenceEnd(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  if (/[.।!?]$/.test(trimmed)) return trimmed;
  return `${trimmed}.`;
}

function truncateGraphemes(text: string, maxGraphemes: number): string {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter('mr', { granularity: 'grapheme' });
    const segments = Array.from(segmenter.segment(text), (s) => s.segment);
    if (segments.length <= maxGraphemes) return text;
    return `${segments.slice(0, maxGraphemes - 1).join('').trimEnd()}…`;
  }
  const chars = Array.from(text);
  if (chars.length <= maxGraphemes) return text;
  return `${chars.slice(0, maxGraphemes - 1).join('').trimEnd()}…`;
}

export function composeCleanMarathiStory(fields: IntakeFields): string {
  const sentences: string[] = [];
  const complaint = fields.complaint?.trim() || null;
  const duration = fields.duration_text?.trim() || null;
  const severity = fields.severity?.trim() || null;

  if (complaint || duration || severity) {
    const parts: string[] = [];
    if (duration) parts.push(formatDurationPhraseMr(duration));
    if (severity) parts.push(severity);
    parts.push(complaint ?? 'त्रास');
    sentences.push(`${parts.join(' ')} आहे.`);
  }

  if (fields.associated.length > 0) {
    sentences.push(`सोबत ${fields.associated.join(', ')} आहे.`);
  }

  if (fields.negatives.length > 0) {
    sentences.push(`${fields.negatives.join(', ')} नाही.`);
  }

  if (fields.allergies.length > 0) {
    sentences.push(`ॲलर्जी: ${fields.allergies.join(', ')}.`);
  }

  if (fields.current_meds.length > 0) {
    sentences.push(`सध्याचे औषध: ${fields.current_meds.join(', ')}.`);
  }

  if (fields.other?.trim()) {
    sentences.push(ensureSentenceEnd(fields.other));
  }

  if (sentences.length === 0) {
    return 'तक्रार नमूद नाही.';
  }

  return truncateGraphemes(sentences.join(' '), MAX_CLEAN_MR_GRAPHEMES);
}

export function applyChipEdits(
  fields: IntakeFields,
  chips: readonly IntakeChip[],
  edits: readonly IntakeEditAction[],
  lang: SupportedChipLang = 'mr'
): ApplyChipEditsResult {
  const nextFields = cloneFields(fields);
  const nonEditableKeys = new Set<string>();
  for (const chip of chips) {
    if (!chip.editable) {
      nonEditableKeys.add(`${chip.kind}::${chip.value.trim().toLowerCase()}`);
    }
  }

  let currentChips = chips.map((c) => ({ ...c }));
  let appliedEdits = 0;

  for (const edit of edits) {
    if (edit.op === 'remove_chip') {
      const target = currentChips.find((c) => c.id === edit.chipId);
      if (!target || !target.editable) continue;
      removeChipFromFields(nextFields, target);
      currentChips = currentChips.filter((c) => c.id !== edit.chipId);
      appliedEdits += 1;
      continue;
    }

    if (edit.op === 'set_duration') {
      const trimmed = edit.durationText.trim();
      if (!trimmed) {
        nextFields.duration_text = null;
        nextFields.duration_days = null;
      } else {
        nextFields.duration_text = trimmed;
        nextFields.duration_days =
          edit.durationDays !== undefined ? edit.durationDays : parseDurationDays(trimmed);
      }
      currentChips = buildChipsFromFields(nextFields, lang).map((c) =>
        nonEditableKeys.has(`${c.kind}::${c.value.trim().toLowerCase()}`)
          ? { ...c, editable: false }
          : c
      );
      appliedEdits += 1;
      continue;
    }

    if (edit.op === 'add_symptom') {
      const trimmed = edit.value.trim();
      if (!trimmed) continue;
      const targetKind = edit.kind ?? 'associated';
      const normalizedNew = trimmed.toLowerCase();

      if (targetKind === 'complaint') {
        if (!nextFields.complaint?.trim()) {
          nextFields.complaint = trimmed;
        } else if (!nextFields.complaint.toLowerCase().includes(normalizedNew)) {
          nextFields.complaint = `${nextFields.complaint.trim()} आणि ${trimmed}`;
        }
      } else {
        const alreadyAssociated = nextFields.associated.some(
          (item) => item.trim().toLowerCase() === normalizedNew
        );
        const sameAsComplaint = nextFields.complaint?.trim().toLowerCase() === normalizedNew;
        if (!alreadyAssociated && !sameAsComplaint) {
          nextFields.associated.push(trimmed);
        }
      }

      currentChips = buildChipsFromFields(nextFields, lang).map((c) =>
        nonEditableKeys.has(`${c.kind}::${c.value.trim().toLowerCase()}`)
          ? { ...c, editable: false }
          : c
      );
      appliedEdits += 1;
    }
  }

  const rebuiltChips = buildChipsFromFields(nextFields, lang).map((c) =>
    nonEditableKeys.has(`${c.kind}::${c.value.trim().toLowerCase()}`)
      ? { ...c, editable: false }
      : c
  );
  const cleanMr = composeCleanMarathiStory(nextFields);

  return {
    fields: nextFields,
    chips: rebuiltChips,
    clean_mr: cleanMr,
    cleanMr,
    appliedEdits,
  };
}
