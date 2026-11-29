// purpose: Deterministic teach-back reducer state machine and 2-strike attempt transition helpers.
import type {
  DoseSlot,
  FoodRelation,
  TeachbackAnswer,
  TeachbackOutcome,
  TeachbackResult,
} from "../types/vani.ts";

export type TeachbackUiPhase = "asking" | "pass" | "retry_once" | "flagged";
export type TeachbackStepPhase = "asking" | "pass" | "retry_once" | "needs_human";
export type TeachbackPostView = "quiz" | "escalation" | "reminder_setup";
export type TeachbackSessionNextStatus = "pending" | "passed" | "needs_followup";

export interface TeachbackStepTransition {
  nextAttempts: number;
  phase: TeachbackUiPhase;
  outcome: TeachbackOutcome;
  nextStatus: TeachbackSessionNextStatus;
  view: TeachbackPostView;
  shouldRevealStrip: boolean;
}

/**
 * Deterministic 2-strike teach-back state transition helper.
 */
export function resolveTeachbackAttempt(params: {
  isCorrect: boolean;
  priorAttempts: number;
  medIndex: number;
  totalMedicines: number;
}): TeachbackStepTransition {
  const { isCorrect, priorAttempts, medIndex, totalMedicines } = params;
  const nextAttempts = priorAttempts + 1;
  const isLastMedicine = medIndex + 1 >= totalMedicines;

  if (isCorrect) {
    return {
      nextAttempts,
      phase: "pass",
      outcome: priorAttempts === 0 ? "pass" : "pass_after_replay",
      nextStatus: isLastMedicine ? "passed" : "pending",
      view: isLastMedicine ? "reminder_setup" : "quiz",
      shouldRevealStrip: true,
    };
  }

  if (priorAttempts === 0) {
    return {
      nextAttempts,
      phase: "retry_once",
      outcome: "retry_once",
      nextStatus: "pending",
      view: "quiz",
      shouldRevealStrip: true,
    };
  }

  return {
    nextAttempts,
    phase: "flagged",
    outcome: "flagged",
    nextStatus: "needs_followup",
    view: "escalation",
    shouldRevealStrip: true,
  };
}

export interface TeachbackReducerState {
  rxVersion: number;
  rxItemIds: string[];
  medIndex: number;
  attempts: number;
  phase: TeachbackStepPhase;
  tapSlots: DoseSlot[];
  tapFood: FoodRelation | null;
  revealStripDuringReplay: boolean;
  isSubmitting: boolean;
  activeRequestId: number | null;
  nextRequestSeq: number;
  outcomesByRxId: Record<string, TeachbackResult>;
  completedOnce: boolean;
}

export type TeachbackAction =
  | {
      type: "SYNC_RX_VERSION";
      rxVersion: number;
      itemIds: string[];
    }
  | {
      type: "TOGGLE_TAP_SLOT";
      slot: DoseSlot;
    }
  | {
      type: "SET_TAP_FOOD";
      food: FoodRelation;
    }
  | {
      type: "BEGIN_SUBMIT";
      requestId: number;
      rxVersion: number;
    }
  | {
      type: "RESOLVE_ATTEMPT";
      requestId: number;
      rxVersion: number;
      rxId: string;
      drugLabel: string;
      isCorrect: boolean;
      lastAnswer?: TeachbackAnswer;
      lastTranscript?: string;
    }
  | {
      type: "NEXT_MEDICINE";
      totalMedicines: number;
    }
  | {
      type: "MARK_COMPLETED";
      rxVersion: number;
    };

export function areSameItemIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function isQuizInteractivePhase(phase: TeachbackStepPhase): boolean {
  return phase === "asking" || phase === "retry_once";
}

function resetPerMedicineFields(
  state: TeachbackReducerState,
  overrides: Partial<TeachbackReducerState>
): TeachbackReducerState {
  return {
    ...state,
    attempts: 0,
    phase: "asking",
    tapSlots: [],
    tapFood: null,
    revealStripDuringReplay: false,
    isSubmitting: false,
    activeRequestId: null,
    ...overrides,
  };
}

export function createInitialTeachbackState(params: {
  rxVersion: number;
  itemIds: string[];
}): TeachbackReducerState {
  return {
    rxVersion: params.rxVersion,
    rxItemIds: [...params.itemIds],
    medIndex: 0,
    attempts: 0,
    phase: "asking",
    tapSlots: [],
    tapFood: null,
    revealStripDuringReplay: false,
    isSubmitting: false,
    activeRequestId: null,
    nextRequestSeq: 0,
    outcomesByRxId: {},
    completedOnce: false,
  };
}

/**
 * Synchronous state machine for multi-medicine (1..N) teach-back.
 * Resets per-medicine state atomically on NEXT_MEDICINE and SYNC_RX_VERSION,
 * guards against duplicate submissions, and ignores stale async requestId/rxVersion responses.
 */
export function teachbackReducer(
  state: TeachbackReducerState,
  action: TeachbackAction
): TeachbackReducerState {
  switch (action.type) {
    case "SYNC_RX_VERSION": {
      const sameVersion = action.rxVersion === state.rxVersion;
      const sameItems = areSameItemIds(state.rxItemIds, action.itemIds);
      if (sameVersion && sameItems) {
        return state;
      }

      if (!sameVersion) {
        return resetPerMedicineFields(state, {
          rxVersion: action.rxVersion,
          rxItemIds: [...action.itemIds],
          medIndex: 0,
          outcomesByRxId: {},
          completedOnce: false,
        });
      }

      const validIds = new Set(action.itemIds);
      const prunedOutcomes: Record<string, TeachbackResult> = {};
      for (const [rxId, res] of Object.entries(state.outcomesByRxId)) {
        if (validIds.has(rxId)) {
          prunedOutcomes[rxId] = res;
        }
      }

      const clampedIndex =
        action.itemIds.length === 0
          ? 0
          : Math.min(state.medIndex, action.itemIds.length - 1);
      const prevActiveId = state.rxItemIds[state.medIndex];
      const nextActiveId = action.itemIds[clampedIndex];
      const activeItemChanged = prevActiveId !== nextActiveId;
      const listGrew = action.itemIds.length > state.rxItemIds.length;

      if (activeItemChanged) {
        return resetPerMedicineFields(state, {
          rxItemIds: [...action.itemIds],
          medIndex: clampedIndex,
          outcomesByRxId: prunedOutcomes,
          completedOnce: false,
        });
      }

      return {
        ...state,
        rxItemIds: [...action.itemIds],
        medIndex: clampedIndex,
        outcomesByRxId: prunedOutcomes,
        completedOnce: listGrew ? false : state.completedOnce,
      };
    }

    case "TOGGLE_TAP_SLOT": {
      if (state.isSubmitting || !isQuizInteractivePhase(state.phase)) {
        return state;
      }
      const exists = state.tapSlots.includes(action.slot);
      return {
        ...state,
        tapSlots: exists
          ? state.tapSlots.filter((s) => s !== action.slot)
          : [...state.tapSlots, action.slot],
      };
    }

    case "SET_TAP_FOOD": {
      if (state.isSubmitting || !isQuizInteractivePhase(state.phase)) {
        return state;
      }
      return {
        ...state,
        tapFood: action.food,
      };
    }

    case "BEGIN_SUBMIT": {
      if (
        state.isSubmitting ||
        !isQuizInteractivePhase(state.phase) ||
        action.rxVersion !== state.rxVersion ||
        state.rxItemIds.length === 0
      ) {
        return state;
      }
      return {
        ...state,
        isSubmitting: true,
        activeRequestId: action.requestId,
        nextRequestSeq: Math.max(state.nextRequestSeq, action.requestId),
      };
    }

    case "RESOLVE_ATTEMPT": {
      if (
        !state.isSubmitting ||
        state.activeRequestId !== action.requestId ||
        state.rxVersion !== action.rxVersion ||
        !isQuizInteractivePhase(state.phase)
      ) {
        return state;
      }

      const expectedRxId = state.rxItemIds[state.medIndex];
      if (expectedRxId && action.rxId !== expectedRxId) {
        return state;
      }

      const transition = resolveTeachbackAttempt({
        isCorrect: action.isCorrect,
        priorAttempts: state.attempts,
        medIndex: state.medIndex,
        totalMedicines: Math.max(1, state.rxItemIds.length),
      });

      const recordedResult: TeachbackResult = {
        rxId: action.rxId,
        drug: action.drugLabel,
        attempts: transition.nextAttempts,
        outcome: transition.outcome,
        lastTranscript: action.lastTranscript,
        lastAnswer: action.lastAnswer,
      };

      const nextOutcomes = {
        ...state.outcomesByRxId,
        [action.rxId]: recordedResult,
      };

      if (transition.phase === "pass") {
        return {
          ...state,
          attempts: transition.nextAttempts,
          phase: "pass",
          revealStripDuringReplay: transition.shouldRevealStrip,
          isSubmitting: false,
          activeRequestId: null,
          outcomesByRxId: nextOutcomes,
        };
      }

      if (transition.phase === "retry_once") {
        return {
          ...state,
          attempts: transition.nextAttempts,
          phase: "retry_once",
          tapSlots: [],
          tapFood: null,
          revealStripDuringReplay: transition.shouldRevealStrip,
          isSubmitting: false,
          activeRequestId: null,
          outcomesByRxId: nextOutcomes,
        };
      }

      return {
        ...state,
        attempts: transition.nextAttempts,
        phase: "needs_human",
        revealStripDuringReplay: transition.shouldRevealStrip,
        isSubmitting: false,
        activeRequestId: null,
        outcomesByRxId: nextOutcomes,
      };
    }

    case "NEXT_MEDICINE": {
      const total = Math.min(action.totalMedicines, state.rxItemIds.length || action.totalMedicines);
      if (state.medIndex + 1 >= total) {
        return state;
      }
      if (state.phase !== "pass" && state.phase !== "needs_human") {
        return state;
      }
      return resetPerMedicineFields(state, {
        medIndex: state.medIndex + 1,
      });
    }

    case "MARK_COMPLETED": {
      if (action.rxVersion !== state.rxVersion || state.completedOnce) {
        return state;
      }
      return {
        ...state,
        completedOnce: true,
        isSubmitting: false,
        activeRequestId: null,
      };
    }
  }
}
