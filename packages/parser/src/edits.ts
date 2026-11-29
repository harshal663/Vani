// purpose: Spoken edit command interpreter for "Vani, ..." commands returning updated cards, diff chip, and undo snapshot.
import {
  lookupDrugById,
  lookupExactDrug,
  normalizeDrugKey,
  suggestNearestDrugs,
} from './dictionary.js';
import {
  extractPrescriptionSegment,
  validateParsedCards,
  type ParsedCard,
} from './extractor.js';
import { normalizePrescriptionText } from './normalizer.js';

export interface DiffChip {
  cardIdx: number;
  drugName: string;
  action: 'updated' | 'removed' | 'replaced' | 'added';
  summary: string;
  fieldsChanged: string[];
}

export interface SpokenEditResult {
  applied: boolean;
  command: string;
  error?: string;
  cards: ParsedCard[];
  diffChip: DiffChip | null;
  undoSnapshot: ParsedCard[];
}

function cloneCards(cards: readonly ParsedCard[]): ParsedCard[] {
  return cards.map((card) => ({
    ...card,
    slots: [...card.slots],
    missingFields: [...card.missingFields],
    errors: [...card.errors],
    warnings: [...card.warnings],
    suggestions: card.suggestions.map((s) => ({
      ...s,
      brandAliases: [...s.brandAliases],
      allowedStrengths: [...s.allowedStrengths],
    })),
    rxItem: card.rxItem
      ? { ...card.rxItem, slots: [...card.rxItem.slots] }
      : null,
  }));
}

export function isSpokenEditCommand(text: string): boolean {
  return /^\s*vani\b[\s,:-]*/i.test(text);
}

function findTargetCardIndex(cards: readonly ParsedCard[], drugQuery: string): number {
  const normQuery = normalizeDrugKey(drugQuery);
  if (!normQuery) return -1;

  // 1. Direct match on card.drugName or rawSegment
  const exactIdx = cards.findIndex((c) => {
    const cName = normalizeDrugKey(c.drugName);
    if (cName === normQuery || cName.includes(normQuery) || normQuery.includes(cName)) {
      return cName.length > 0;
    }
    return normalizeDrugKey(c.rawSegment).includes(normQuery);
  });
  if (exactIdx !== -1) return exactIdx;

  // 2. Resolve query via dictionary (e.g. "crocin" -> Paracetamol card)
  const dictMatch = lookupExactDrug(drugQuery);
  if (dictMatch) {
    const byId = cards.findIndex((c) => c.drugId === dictMatch.entry.drugId);
    if (byId !== -1) return byId;
  }

  return -1;
}

function mergePatchOntoCard(target: ParsedCard, patchText: string): { updated: ParsedCard; fieldsChanged: string[]; summaryParts: string[] } {
  const patchProbeText = `${target.drugName || ''} ${patchText}`.trim();
  const patch = extractPrescriptionSegment(patchProbeText, target.idx);
  const fieldsChanged: string[] = [];
  const summaryParts: string[] = [];

  const next: ParsedCard = {
    ...target,
    slots: [...target.slots],
    errors: [],
    warnings: [],
  };

  // Detect what the patch explicitly mentioned
  const mentionsStrength =
    /\b\d+(?:\.\d+)?\s*(?:mg|mcg|ug|gm|g|iu|%)\b/i.test(patchText) ||
    (patch.strength !== null && /^\s*\d+(?:\.\d+)?\s*$/.test(patchText.trim()));
  const mentionsForm = /\b(?:tab(?:let)?s?|cap(?:sule)?s?|syp|syrup|susp(?:ension)?|inj(?:ection)?|drops?|inhaler|oint(?:ment)?|cream|gel|sachet|spray|goli)\b/i.test(
    patchText
  );
  const mentionsSlotsOrFreq =
    /\b(?:\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?|od|bd|bid|tds|tid|qid|hs|sos|prn|stat|weekly|once|twice|thrice|morning|afternoon|evening|night|subah|dopahar|shaam|raat|bedtime)\b/i.test(
      patchText
    );
  const mentionsDose =
    /\b(?:\d+(?:\.\d+)?|half|one|ek|two|do)\s*(?:tab(?:let)?s?|goli|cap(?:sule)?s?|ml|drops?|boond|puffs?|sachets?|units?)\b/i.test(
      patchText
    ) || /\b\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?/.test(patchText);
  const mentionsFood =
    /\b(?:empty\s+stomach|khali\s+pet|bhookhe\s+pet|before\s+(?:food|meals?|dinner|lunch|breakfast)|after\s+(?:food|meals?|dinner|lunch|breakfast)|with\s+(?:food|meals?)|khane\s+se\s+pehle|khane\s+ke\s+baad|khane\s+ke\s+saath|\bac\b|\bpc\b)\b/i.test(
      patchText
    );
  const mentionsDays =
    /\b(?:x|×)?\s*(?:\d+|one|ek|two|do|three|teen|four|chaar|five|paanch|six|seven|saat|ten|das|fourteen|fifteen|thirty)\s*(?:days?|d\b|din|divas|weeks?|wks?|w\b|hafte?|months?|mos?|mahin[ae])\b/i.test(
      patchText
    );

  if (mentionsStrength && patch.strength) {
    summaryParts.push(`strength: ${target.strength ?? 'missing'} → ${patch.strength}`);
    next.strength = patch.strength;
    fieldsChanged.push('strength');
  }
  if (mentionsForm && patch.form) {
    summaryParts.push(`form: ${target.form ?? 'missing'} → ${patch.form}`);
    next.form = patch.form;
    fieldsChanged.push('form');
  }
  if (mentionsSlotsOrFreq) {
    if (patch.prn) {
      summaryParts.push(`timing: ${target.slots.join('-') || 'missing'} → SOS`);
      next.prn = true;
      next.slots = [];
      next.frequencyLabel = 'SOS';
      next.isFourPartRegimen = false;
      fieldsChanged.push('slots', 'prn');
    } else if (patch.slots.length > 0) {
      summaryParts.push(`slots: ${target.slots.join('-') || 'missing'} → ${patch.slots.join('-')}`);
      next.prn = false;
      next.slots = patch.slots;
      next.frequencyLabel = patch.frequencyLabel;
      next.isFourPartRegimen = patch.isFourPartRegimen;
      fieldsChanged.push('slots');
    }
  }
  if (mentionsDose && patch.dosePerIntake !== null) {
    summaryParts.push(`dose: ${target.dosePerIntake ?? 'missing'} → ${patch.dosePerIntake}`);
    next.dosePerIntake = patch.dosePerIntake;
    fieldsChanged.push('dosePerIntake');
  }
  if (mentionsFood && patch.food) {
    summaryParts.push(`food: ${target.food ?? 'missing'} → ${patch.food}`);
    next.food = patch.food;
    fieldsChanged.push('food');
  }
  if (mentionsDays && patch.days !== null) {
    summaryParts.push(`days: ${target.days ?? 'missing'} → ${patch.days}d`);
    next.days = patch.days;
    fieldsChanged.push('days');
  }
  if (patch.note) {
    summaryParts.push(`note: +${patch.note}`);
    next.note = target.note ? `${target.note}; ${patch.note}` : patch.note;
    fieldsChanged.push('note');
  }

  // Propagate any blocking errors or warnings from the patch itself
  if (patch.errors.length > 0) {
    next.errors.push(...patch.errors);
  }
  if (patch.warnings.length > 0) {
    next.warnings.push(...patch.warnings);
  }

  next.rawSegment = `${target.rawSegment} [edit: ${patchText}]`;

  return { updated: next, fieldsChanged, summaryParts };
}

/**
 * Applies a spoken edit command beginning with "Vani" to the current prescription cards.
 * Supports:
 * - "Vani, change/set/update <drug> to <value>"
 * - "Vani, add <value> to <drug>"
 * - "Vani, remove/delete <drug>"
 * - "Vani, replace <oldDrug> with <newDrug [details]>"
 */
export function applySpokenEdit(
  cards: readonly ParsedCard[],
  commandText: string
): SpokenEditResult {
  const normalizedCmd = normalizePrescriptionText(commandText);
  const undoSnapshot = cloneCards(cards);

  if (!isSpokenEditCommand(normalizedCmd)) {
    return {
      applied: false,
      command: normalizedCmd,
      error: 'Spoken edit command must begin with "Vani"',
      cards: cloneCards(cards),
      diffChip: null,
      undoSnapshot,
    };
  }

  const body = normalizedCmd.replace(/^\s*vani\b[\s,:-]*/i, '').replace(/[.!?]+$/, '').trim();
  const working = cloneCards(cards);

  // 1. REMOVE / DELETE: "remove cetirizine"
  const removeMatch = body.match(/^(?:remove|delete|hatado|hatao)\s+(.+)$/i);
  if (removeMatch) {
    const targetQuery = removeMatch[1]!.trim();
    const idx = findTargetCardIndex(working, targetQuery);
    if (idx === -1) {
      return {
        applied: false,
        command: normalizedCmd,
        error: `Could not find medicine matching "${targetQuery}" to remove`,
        cards: working,
        diffChip: null,
        undoSnapshot,
      };
    }
    const removed = working.splice(idx, 1)[0]!;
    const validated = validateParsedCards(working);
    return {
      applied: true,
      command: normalizedCmd,
      cards: validated.cards,
      diffChip: {
        cardIdx: idx,
        drugName: removed.drugName || targetQuery,
        action: 'removed',
        summary: `Removed ${removed.drugName || targetQuery}`,
        fieldsChanged: ['removed'],
      },
      undoSnapshot,
    };
  }

  // 2. REPLACE: "replace crocin with dolo" / "replace cetirizine with fexofenadine 120mg"
  const replaceMatch = body.match(/^(?:replace|swap)\s+(.+?)\s+with\s+(.+)$/i);
  if (replaceMatch) {
    const oldQuery = replaceMatch[1]!.trim();
    const newPhrase = replaceMatch[2]!.trim();
    const idx = findTargetCardIndex(working, oldQuery);
    if (idx === -1) {
      return {
        applied: false,
        command: normalizedCmd,
        error: `Could not find medicine matching "${oldQuery}" to replace`,
        cards: working,
        diffChip: null,
        undoSnapshot,
      };
    }

    const oldCard = working[idx]!;
    const newExtracted = extractPrescriptionSegment(newPhrase, idx);
    const dictMatch = lookupExactDrug(newPhrase) ?? (newExtracted.drugId ? { entry: lookupDrugById(newExtracted.drugId)!, matchedTerm: newExtracted.drugName } : null);

    let replacedCard: ParsedCard;
    if (dictMatch && dictMatch.entry) {
      const entry = dictMatch.entry;
      const keepStrength =
        newExtracted.strength ??
        (oldCard.strength && entry.allowedStrengths.includes(oldCard.strength)
          ? oldCard.strength
          : null);
      const keepForm = newExtracted.form ?? (entry.allowedForms.includes(oldCard.form ?? entry.form) ? (oldCard.form ?? entry.form) : entry.form);
      replacedCard = {
        ...oldCard,
        rawSegment: `${newPhrase} (replaced ${oldCard.drugName})`,
        drugId: entry.drugId,
        drugName: entry.genericName,
        strength: keepStrength,
        form: keepForm,
        dosePerIntake: newExtracted.dosePerIntake ?? oldCard.dosePerIntake,
        slots: newExtracted.slots.length > 0 ? newExtracted.slots : oldCard.slots,
        food: newExtracted.food ?? oldCard.food,
        days: newExtracted.days ?? oldCard.days,
        prn: newExtracted.prn || oldCard.prn,
        note: newExtracted.note ?? oldCard.note,
        suggestions: [],
        errors: [],
        warnings: [],
      };
    } else {
      const candidateName = newExtracted.drugName || newPhrase;
      replacedCard = {
        ...oldCard,
        rawSegment: newPhrase,
        drugId: null,
        drugName: candidateName,
        suggestions: suggestNearestDrugs(candidateName, 3),
        errors: [`Unknown drug "${candidateName}" — select from dictionary suggestions`],
        warnings: [],
      };
    }

    working[idx] = replacedCard;
    const validated = validateParsedCards(working);
    const updatedCard = validated.cards[idx]!;
    return {
      applied: true,
      command: normalizedCmd,
      cards: validated.cards,
      diffChip: {
        cardIdx: idx,
        drugName: updatedCard.drugName,
        action: 'replaced',
        summary: `Replaced ${oldCard.drugName || oldQuery} → ${updatedCard.drugName}`,
        fieldsChanged: ['drugId', 'drugName'],
      },
      undoSnapshot,
    };
  }

  // 3. CHANGE / SET / UPDATE: "change paracetamol to 3 days"
  const changeMatch = body.match(/^(?:change|set|update|make)\s+(.+?)\s+(?:to|as)\s+(.+)$/i);
  if (changeMatch) {
    const targetQuery = changeMatch[1]!.trim();
    const valuePhrase = changeMatch[2]!.trim();
    const idx = findTargetCardIndex(working, targetQuery);
    if (idx === -1) {
      return {
        applied: false,
        command: normalizedCmd,
        error: `Could not find medicine matching "${targetQuery}" to update`,
        cards: working,
        diffChip: null,
        undoSnapshot,
      };
    }

    const { updated, fieldsChanged, summaryParts } = mergePatchOntoCard(working[idx]!, valuePhrase);
    if (fieldsChanged.length === 0 && updated.errors.length === 0) {
      return {
        applied: false,
        command: normalizedCmd,
        error: `No recognizable prescription field in "${valuePhrase}"`,
        cards: working,
        diffChip: null,
        undoSnapshot,
      };
    }

    working[idx] = updated;
    const validated = validateParsedCards(working);
    const finalCard = validated.cards[idx]!;
    return {
      applied: true,
      command: normalizedCmd,
      cards: validated.cards,
      diffChip: {
        cardIdx: idx,
        drugName: finalCard.drugName,
        action: 'updated',
        summary: summaryParts.join(', ') || `Updated ${finalCard.drugName}`,
        fieldsChanged,
      },
      undoSnapshot,
    };
  }

  // 4. ADD FIELD TO DRUG: "add after food to paracetamol" / "add five days to paracetamol"
  const addToDrugMatch = body.match(/^add\s+(.+?)\s+(?:to|for|in)\s+([a-zA-Z0-9\s-]+)$/i);
  if (addToDrugMatch) {
    const valuePhrase = addToDrugMatch[1]!.trim();
    const targetQuery = addToDrugMatch[2]!.trim();
    const idx = findTargetCardIndex(working, targetQuery);
    if (idx !== -1) {
      const { updated, fieldsChanged, summaryParts } = mergePatchOntoCard(working[idx]!, valuePhrase);
      if (fieldsChanged.length === 0 && updated.errors.length === 0) {
        return {
          applied: false,
          command: normalizedCmd,
          error: `No recognizable field in "${valuePhrase}"`,
          cards: working,
          diffChip: null,
          undoSnapshot,
        };
      }
      working[idx] = updated;
      const validated = validateParsedCards(working);
      const finalCard = validated.cards[idx]!;
      return {
        applied: true,
        command: normalizedCmd,
        cards: validated.cards,
        diffChip: {
          cardIdx: idx,
          drugName: finalCard.drugName,
          action: 'updated',
          summary: summaryParts.join(', ') || `Updated ${finalCard.drugName}`,
          fieldsChanged,
        },
        undoSnapshot,
      };
    }
  }

  // 5. ADD NEW MEDICINE: "add cetirizine 10mg night after food 5 days"
  const addNewMatch = body.match(/^add\s+(.+)$/i);
  if (addNewMatch) {
    const newSegment = addNewMatch[1]!.trim();
    const newCard = extractPrescriptionSegment(newSegment, working.length);
    if (newCard.drugId || newCard.drugName) {
      working.push(newCard);
      const validated = validateParsedCards(working);
      const addedCard = validated.cards[validated.cards.length - 1]!;
      return {
        applied: true,
        command: normalizedCmd,
        cards: validated.cards,
        diffChip: {
          cardIdx: addedCard.idx,
          drugName: addedCard.drugName,
          action: 'added',
          summary: `Added ${addedCard.drugName}`,
          fieldsChanged: ['added'],
        },
        undoSnapshot,
      };
    }
  }

  return {
    applied: false,
    command: normalizedCmd,
    error: `Unrecognized spoken edit command: "${body}"`,
    cards: working,
    diffChip: null,
    undoSnapshot,
  };
}
