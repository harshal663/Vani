// purpose: Wispr Flow TextAreaSource wrapper with 400ms debounced @vani/parser parsing, spoken edits, undo, and voice-lock guard.
import {
  TextAreaSource,
  applySpokenEdit,
  detectVoiceApprovalCommand,
  extractPrescriptionSegment,
  isSpokenEditCommand,
  parsePrescription,
  validateParsedCards,
  type DictationTextEvent,
  type DiffChip,
  type FocusableTextTarget,
  type ParsePrescriptionResult,
  type ParsedCard,
  type SpokenEditResult,
} from '@vani/parser';
import type { FoodRelation, RxItem, SlotCode } from '@vani/schema';
import type { MedicationItem } from './mockPatients';

export const DEFAULT_PARSE_DEBOUNCE_MS = 400;

export const VOICE_LOCK_BLOCKED_MESSAGE =
  'Voice lock is disabled for clinical safety. Tap "Approve & Send to Patient" or press Ctrl+Enter.';

export interface DictationProcessingResult {
  blockedVoiceLock: boolean;
  voiceLockMessage: string | null;
  parseResult: ParsePrescriptionResult | null;
  editResult: SpokenEditResult | null;
}

export interface DebouncedPrescriptionParser {
  schedule: (rawText: string) => void;
  flush: (rawText: string) => ParsePrescriptionResult;
  cancel: () => void;
}

/**
 * Binds @vani/parser's TextAreaSource to a focused textarea/input element
 * where Wispr Flow or manual keyboard input inserts prescription text.
 */
export function bindWisprTextArea(
  target: FocusableTextTarget,
  onEvent: (event: DictationTextEvent) => void
): { source: TextAreaSource; cleanup: () => void } {
  const source = new TextAreaSource(target);
  const unsubscribe = source.subscribe(onEvent);
  source.start();

  return {
    source,
    cleanup: () => {
      unsubscribe();
      source.stop();
    },
  };
}

/**
 * Creates a 400ms debounced deterministic parser around @vani/parser's parsePrescription.
 */
export function createDebouncedPrescriptionParser(
  onParsed: (result: ParsePrescriptionResult) => void,
  delayMs = DEFAULT_PARSE_DEBOUNCE_MS
): DebouncedPrescriptionParser {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const flush = (rawText: string): ParsePrescriptionResult => {
    cancel();
    const result = parsePrescription(rawText);
    onParsed(result);
    return result;
  };

  const schedule = (rawText: string) => {
    cancel();
    timer = setTimeout(() => {
      timer = null;
      const result = parsePrescription(rawText);
      onParsed(result);
    }, delayMs);
  };

  return { schedule, flush, cancel };
}

/**
 * Processes dictation or edit command text deterministically:
 * 1. Blocks any voice lock/approval command (PRD DR-9).
 * 2. Interprets "Vani, ..." spoken edit commands via applySpokenEdit (diff chip + undo).
 * 3. Otherwise runs parsePrescription to produce structured medication cards.
 */
export function processDictationText(
  rawText: string,
  currentCards: readonly ParsedCard[]
): DictationProcessingResult {
  if (detectVoiceApprovalCommand(rawText)) {
    return {
      blockedVoiceLock: true,
      voiceLockMessage: VOICE_LOCK_BLOCKED_MESSAGE,
      parseResult: null,
      editResult: null,
    };
  }

  if (isSpokenEditCommand(rawText)) {
    const editResult = applySpokenEdit(currentCards, rawText);
    return {
      blockedVoiceLock: false,
      voiceLockMessage: null,
      parseResult: null,
      editResult,
    };
  }

  const parseResult = parsePrescription(rawText);
  if (parseResult.isVoiceApprovalAttempt) {
    return {
      blockedVoiceLock: true,
      voiceLockMessage: VOICE_LOCK_BLOCKED_MESSAGE,
      parseResult,
      editResult: null,
    };
  }

  return {
    blockedVoiceLock: false,
    voiceLockMessage: null,
    parseResult,
    editResult: null,
  };
}

function formatFoodLabel(food: FoodRelation | null): string {
  switch (food) {
    case 'empty':
      return 'Empty stomach';
    case 'before':
      return 'Before food';
    case 'after':
      return 'After food';
    case 'with':
      return 'With food';
    default:
      return '';
  }
}

function formatSlotsAsFrequency(
  slots: readonly SlotCode[],
  dosePerIntake: number | null,
  prn: boolean,
  frequencyLabel: ParsedCard['frequencyLabel']
): string {
  if (prn) {
    return 'SOS';
  }
  if (slots.length > 0) {
    const dose = dosePerIntake ?? 1;
    return (['M', 'A', 'N'] as const)
      .map((slot) => (slots.includes(slot) ? String(dose) : '0'))
      .join('-');
  }
  return frequencyLabel ?? '';
}

export function parsedCardToMedicationItem(
  card: ParsedCard,
  existingId?: string
): MedicationItem {
  const foodLabel = formatFoodLabel(card.food);
  const notes = [foodLabel, card.note].filter(Boolean).join(' · ');

  return {
    id: existingId || `parsed-${card.idx}-${Date.now()}`,
    medicineName: card.drugName,
    dosage: card.strength ?? '',
    frequency: formatSlotsAsFrequency(
      card.slots,
      card.dosePerIntake,
      card.prn,
      card.frequencyLabel
    ),
    duration: card.days ? `${card.days} days` : '',
    specialNotes: notes,
  };
}

export function parsedCardsToMedicationItems(
  cards: readonly ParsedCard[],
  existingItems: readonly MedicationItem[] = []
): MedicationItem[] {
  return cards.map((card, idx) =>
    parsedCardToMedicationItem(card, existingItems[idx]?.id)
  );
}

export function medicationItemToSegmentText(item: MedicationItem): string {
  return [
    item.medicineName.trim(),
    item.dosage.trim(),
    item.frequency.trim(),
    item.duration.trim(),
    item.specialNotes.trim(),
  ]
    .filter(Boolean)
    .join(' ');
}

export function validateMedicationItemsWithParser(
  items: readonly MedicationItem[]
): {
  cards: ParsedCard[];
  rxItems: RxItem[];
  canLock: boolean;
  hasRedFlags: boolean;
  hasAmberWarnings: boolean;
} {
  const nonEmpty = items.filter((item) => item.medicineName.trim().length > 0);
  const rawCards = nonEmpty.map((item, idx) =>
    extractPrescriptionSegment(medicationItemToSegmentText(item), idx)
  );
  const validated = validateParsedCards(rawCards);
  const rxItems = validated.cards
    .map((card) => card.rxItem)
    .filter((rxItem): rxItem is RxItem => rxItem !== null);

  return {
    ...validated,
    rxItems,
  };
}

export {
  applySpokenEdit,
  detectVoiceApprovalCommand,
  isSpokenEditCommand,
  parsePrescription,
  TextAreaSource,
  type DictationTextEvent,
  type DiffChip,
  type ParsePrescriptionResult,
  type ParsedCard,
  type SpokenEditResult,
};
