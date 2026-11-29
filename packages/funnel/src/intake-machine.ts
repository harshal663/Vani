// purpose: Pure deterministic state machine reducer for the v2 patient intake funnel.
import type {
  BriefBadge,
  ConfirmDecision,
  IntakeState,
  TranslateStatus,
} from '@vani/schema';

export const MAX_INTAKE_RETRIES = 2 as const;
export const INTAKE_CONFIRM_TIMEOUT_S = 120 as const;

export const INTAKE_STATES: readonly IntakeState[] = [
  'recorded',
  'transcribed',
  'refined',
  'awaiting_confirm',
  'confirmed',
  'edited',
  'rejected',
  'timed_out',
  'delivered',
] as const;

export const INTAKE_EVENT_TYPES = [
  'STT_OK',
  'STT_FAIL',
  'REFINE_OK',
  'REFINE_FAIL',
  'CONFIRM_APPROVE',
  'CONFIRM_EDIT',
  'CONFIRM_REJECT',
  'TIMEOUT',
  'RETRY_LIMIT',
  'TRANSLATE_READY',
  'TRANSLATE_PENDING',
  'TRANSLATE_UNAVAILABLE',
] as const;

export type IntakeEventType = (typeof INTAKE_EVENT_TYPES)[number];

export interface IntakeMachineState {
  state: IntakeState;
  rev: number;
  retries: number;
  badge: BriefBadge | null;
  confirmDecision: ConfirmDecision | null;
  confirmedAt: number | null;
  confirmRev: number | null;
  confirmDeadlineAt: number | null;
  translateStatus: TranslateStatus;
  briefEn: string | null;
  translateProvider: string | null;
  lastError: string | null;
  timedOut: boolean;
}

export type IntakeEvent =
  | { type: 'STT_OK'; now?: number }
  | { type: 'STT_FAIL'; error?: string }
  | { type: 'REFINE_OK'; now?: number; timeoutSec?: number }
  | { type: 'REFINE_FAIL'; now?: number; timeoutSec?: number; error?: string }
  | { type: 'CONFIRM_APPROVE'; rev: number; now?: number }
  | { type: 'CONFIRM_EDIT'; rev: number; now?: number }
  | { type: 'CONFIRM_REJECT'; rev: number; now?: number }
  | { type: 'TIMEOUT'; now?: number }
  | { type: 'RETRY_LIMIT'; now?: number }
  | {
      type: 'TRANSLATE_READY';
      briefEn: string;
      provider?: string | null;
      status?: 'ready' | 'unavailable_mismatch';
    }
  | { type: 'TRANSLATE_PENDING'; provider?: string | null }
  | {
      type: 'TRANSLATE_UNAVAILABLE';
      provider?: string | null;
      status?: 'unavailable' | 'unavailable_mismatch';
    };

export type IntakeTransitionResult =
  | {
      ok: true;
      state: IntakeMachineState;
      idempotent: boolean;
      intermediateState: IntakeState | null;
    }
  | {
      ok: false;
      code: 'INTAKE_STALE' | 'INVALID_STATE';
      httpStatus: 409;
      message: string;
      state: IntakeMachineState;
    };

export function createInitialIntakeState(
  overrides: Partial<IntakeMachineState> = {}
): IntakeMachineState {
  return {
    state: 'recorded',
    rev: 0,
    retries: 0,
    badge: null,
    confirmDecision: null,
    confirmedAt: null,
    confirmRev: null,
    confirmDeadlineAt: null,
    translateStatus: 'pending',
    briefEn: null,
    translateProvider: null,
    lastError: null,
    timedOut: false,
    ...overrides,
  };
}

function decisionFromConfirmEvent(
  type: 'CONFIRM_APPROVE' | 'CONFIRM_EDIT' | 'CONFIRM_REJECT'
): ConfirmDecision {
  if (type === 'CONFIRM_APPROVE') return 'approve';
  if (type === 'CONFIRM_EDIT') return 'edit';
  return 'reject';
}

function okResult(
  state: IntakeMachineState,
  idempotent = false,
  intermediateState: IntakeState | null = null
): IntakeTransitionResult {
  return { ok: true, state, idempotent, intermediateState };
}

function errorResult(
  stateObj: IntakeMachineState,
  code: 'INTAKE_STALE' | 'INVALID_STATE',
  message: string
): IntakeTransitionResult {
  return { ok: false, code, httpStatus: 409, message, state: stateObj };
}

function handleConfirmEvent(
  stateObj: IntakeMachineState,
  event: Extract<IntakeEvent, { type: 'CONFIRM_APPROVE' | 'CONFIRM_EDIT' | 'CONFIRM_REJECT' }>
): IntakeTransitionResult {
  const decision = decisionFromConfirmEvent(event.type);

  // Idempotent replay when identical (rev, decision) was already applied.
  if (
    stateObj.confirmRev !== null &&
    event.rev === stateObj.confirmRev &&
    stateObj.confirmDecision === decision
  ) {
    return okResult(stateObj, true, null);
  }

  // Older revision is always stale.
  if (event.rev < stateObj.rev) {
    return errorResult(
      stateObj,
      'INTAKE_STALE',
      `Stale intake rev ${event.rev}; current rev is ${stateObj.rev}.`
    );
  }

  const canConfirm = stateObj.state === 'awaiting_confirm' || stateObj.state === 'refined';
  if (!canConfirm) {
    return errorResult(
      stateObj,
      'INVALID_STATE',
      `Cannot apply ${event.type} in state '${stateObj.state}'.`
    );
  }

  if (event.rev > stateObj.rev) {
    return errorResult(
      stateObj,
      'INVALID_STATE',
      `Unexpected future intake rev ${event.rev}; current rev is ${stateObj.rev}.`
    );
  }

  const now = event.now ?? 0;

  if (decision === 'approve' || decision === 'edit') {
    const intermediate: IntakeState = decision === 'approve' ? 'confirmed' : 'edited';
    const badge: BriefBadge = decision === 'approve' ? 'confirmed' : 'edited';
    return okResult(
      {
        ...stateObj,
        state: 'delivered',
        rev: stateObj.rev + 1,
        badge,
        confirmDecision: decision,
        confirmedAt: now,
        confirmRev: event.rev,
        confirmDeadlineAt: null,
        lastError: null,
      },
      false,
      intermediate
    );
  }

  // CONFIRM_REJECT: allow up to MAX_INTAKE_RETRIES (2) re-records before delivering unconfirmed.
  if (stateObj.retries < MAX_INTAKE_RETRIES) {
    return okResult(
      {
        ...stateObj,
        state: 'rejected',
        rev: stateObj.rev + 1,
        retries: stateObj.retries + 1,
        confirmDecision: 'reject',
        confirmRev: event.rev,
        confirmDeadlineAt: null,
        lastError: null,
      },
      false,
      null
    );
  }

  return okResult(
    {
      ...stateObj,
      state: 'delivered',
      rev: stateObj.rev + 1,
      badge: 'unconfirmed',
      confirmDecision: 'reject',
      confirmedAt: now,
      confirmRev: event.rev,
      confirmDeadlineAt: null,
      timedOut: true,
      lastError: null,
    },
    false,
    'timed_out'
  );
}

function deliverUnconfirmed(
  stateObj: IntakeMachineState,
  now?: number
): IntakeTransitionResult {
  return okResult(
    {
      ...stateObj,
      state: 'delivered',
      rev: stateObj.rev + 1,
      badge: 'unconfirmed',
      confirmedAt: stateObj.confirmedAt ?? now ?? 0,
      confirmDeadlineAt: null,
      timedOut: true,
    },
    false,
    'timed_out'
  );
}

export function transitionIntake(
  stateObj: IntakeMachineState,
  event: IntakeEvent
): IntakeTransitionResult {
  if (
    event.type === 'CONFIRM_APPROVE' ||
    event.type === 'CONFIRM_EDIT' ||
    event.type === 'CONFIRM_REJECT'
  ) {
    return handleConfirmEvent(stateObj, event);
  }

  switch (stateObj.state) {
    case 'recorded': {
      if (event.type === 'STT_OK') {
        return okResult({
          ...stateObj,
          state: 'transcribed',
          rev: stateObj.rev + 1,
          confirmRev: null,
          confirmDecision: null,
          lastError: null,
        });
      }
      if (event.type === 'STT_FAIL') {
        return okResult({
          ...stateObj,
          state: 'recorded',
          lastError: event.error ?? 'STT failed',
        });
      }
      return errorResult(
        stateObj,
        'INVALID_STATE',
        `Event ${event.type} is not allowed in state 'recorded'.`
      );
    }

    case 'rejected': {
      if (event.type === 'STT_OK') {
        return okResult({
          ...stateObj,
          state: 'transcribed',
          rev: stateObj.rev + 1,
          confirmRev: null,
          confirmDecision: null,
          lastError: null,
        });
      }
      return errorResult(
        stateObj,
        'INVALID_STATE',
        `Event ${event.type} is not allowed in state 'rejected'.`
      );
    }

    case 'transcribed': {
      if (event.type === 'REFINE_OK' || event.type === 'REFINE_FAIL') {
        const timeoutSec = event.timeoutSec ?? INTAKE_CONFIRM_TIMEOUT_S;
        const baseNow = event.now ?? 0;
        return okResult({
          ...stateObj,
          state: 'awaiting_confirm',
          rev: stateObj.rev + 1,
          confirmDeadlineAt: baseNow + timeoutSec,
          confirmRev: null,
          confirmDecision: null,
          lastError: event.type === 'REFINE_FAIL' ? event.error ?? 'Refine fell back to rules' : null,
        });
      }
      return errorResult(
        stateObj,
        'INVALID_STATE',
        `Event ${event.type} is not allowed in state 'transcribed'.`
      );
    }

    case 'refined':
    case 'awaiting_confirm': {
      if (event.type === 'TIMEOUT' || event.type === 'RETRY_LIMIT') {
        return deliverUnconfirmed(stateObj, event.now);
      }
      return errorResult(
        stateObj,
        'INVALID_STATE',
        `Event ${event.type} is not allowed in state '${stateObj.state}'.`
      );
    }

    case 'confirmed':
    case 'edited':
    case 'timed_out': {
      return errorResult(
        stateObj,
        'INVALID_STATE',
        `Event ${event.type} is not allowed in transitional state '${stateObj.state}'.`
      );
    }

    case 'delivered': {
      if (event.type === 'TRANSLATE_READY') {
        return okResult({
          ...stateObj,
          translateStatus: event.status ?? 'ready',
          briefEn: event.briefEn,
          translateProvider: event.provider ?? stateObj.translateProvider,
        });
      }
      if (event.type === 'TRANSLATE_PENDING') {
        return okResult({
          ...stateObj,
          translateStatus: 'pending',
          translateProvider: event.provider ?? stateObj.translateProvider,
        });
      }
      if (event.type === 'TRANSLATE_UNAVAILABLE') {
        return okResult({
          ...stateObj,
          translateStatus: event.status ?? 'unavailable',
          translateProvider: event.provider ?? stateObj.translateProvider,
        });
      }
      return errorResult(
        stateObj,
        'INVALID_STATE',
        `Event ${event.type} is not allowed in terminal state 'delivered'.`
      );
    }
  }
}
