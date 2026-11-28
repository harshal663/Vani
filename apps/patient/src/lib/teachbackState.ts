import type { TeachbackOutcome } from "../types/vani.ts";

export type TeachbackUiPhase = "asking" | "pass" | "retry_once" | "flagged";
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
 * Deterministic 2-strike teach-back state transition used by TeachBackScreen.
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
