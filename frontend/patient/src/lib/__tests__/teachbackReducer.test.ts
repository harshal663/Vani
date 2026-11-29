// purpose: Unit tests for the synchronous teachbackReducer state machine across 1..N medicines, double-taps, stale responses, and Rx amendments.
import assert from "node:assert/strict";
import {
  createInitialTeachbackState,
  teachbackReducer,
  type TeachbackReducerState,
} from "../teachbackState.ts";
import type { DoseSlot, FoodRelation } from "../../types/vani.ts";

function submitAttempt(
  state: TeachbackReducerState,
  params: {
    requestId: number;
    rxVersion?: number;
    rxId: string;
    drugLabel: string;
    isCorrect: boolean;
    slots?: DoseSlot[];
    food?: FoodRelation;
  }
): TeachbackReducerState {
  const rxVersion = params.rxVersion ?? state.rxVersion;
  let next = teachbackReducer(state, {
    type: "BEGIN_SUBMIT",
    requestId: params.requestId,
    rxVersion,
  });
  next = teachbackReducer(next, {
    type: "RESOLVE_ATTEMPT",
    requestId: params.requestId,
    rxVersion,
    rxId: params.rxId,
    drugLabel: params.drugLabel,
    isCorrect: params.isCorrect,
    lastAnswer: {
      slots: params.slots ?? ["M"],
      food: params.food ?? "after",
    },
  });
  return next;
}

// 1. 4 medicines in sequence with zero state leak across NEXT_MEDICINE
{
  const ids = ["rx-1", "rx-2", "rx-3", "rx-4"];
  let s = createInitialTeachbackState({ rxVersion: 1, itemIds: ids });

  for (let i = 0; i < ids.length; i += 1) {
    assert.equal(s.medIndex, i);
    assert.equal(s.attempts, 0);
    assert.equal(s.phase, "asking");
    assert.deepEqual(s.tapSlots, []);
    assert.equal(s.tapFood, null);
    assert.equal(s.revealStripDuringReplay, false);
    assert.equal(s.isSubmitting, false);
    assert.equal(s.activeRequestId, null);

    s = teachbackReducer(s, { type: "TOGGLE_TAP_SLOT", slot: "M" });
    s = teachbackReducer(s, { type: "SET_TAP_FOOD", food: "after" });
    assert.deepEqual(s.tapSlots, ["M"]);
    assert.equal(s.tapFood, "after");

    s = submitAttempt(s, {
      requestId: i + 1,
      rxId: ids[i],
      drugLabel: `Drug ${i + 1}`,
      isCorrect: true,
    });
    assert.equal(s.phase, "pass");
    assert.equal(s.attempts, 1);
    assert.equal(s.outcomesByRxId[ids[i]].outcome, "pass");

    if (i < ids.length - 1) {
      s = teachbackReducer(s, { type: "NEXT_MEDICINE", totalMedicines: ids.length });
    }
  }

  // Final completion fires once
  s = teachbackReducer(s, { type: "MARK_COMPLETED", rxVersion: 1 });
  assert.equal(s.completedOnce, true);
  assert.equal(Object.keys(s.outcomesByRxId).length, 4);
  const sDuplicateComplete = teachbackReducer(s, { type: "MARK_COMPLETED", rxVersion: 1 });
  assert.equal(sDuplicateComplete, s);
}

// 2. Wrong then right (retry_once clears tapSlots/tapFood, then pass_after_replay)
{
  let s = createInitialTeachbackState({ rxVersion: 1, itemIds: ["rx-1", "rx-2"] });
  s = teachbackReducer(s, { type: "TOGGLE_TAP_SLOT", slot: "A" });
  s = teachbackReducer(s, { type: "SET_TAP_FOOD", food: "empty" });

  // 1st miss -> retry_once, clears tap selections synchronously
  s = submitAttempt(s, {
    requestId: 1,
    rxId: "rx-1",
    drugLabel: "Paracetamol 650 mg",
    isCorrect: false,
    slots: ["A"],
    food: "empty",
  });
  assert.equal(s.phase, "retry_once");
  assert.equal(s.attempts, 1);
  assert.deepEqual(s.tapSlots, []);
  assert.equal(s.tapFood, null);
  assert.equal(s.revealStripDuringReplay, true);
  assert.equal(s.outcomesByRxId["rx-1"].outcome, "retry_once");

  // 2nd try right -> pass_after_replay
  s = teachbackReducer(s, { type: "TOGGLE_TAP_SLOT", slot: "M" });
  s = teachbackReducer(s, { type: "TOGGLE_TAP_SLOT", slot: "N" });
  s = teachbackReducer(s, { type: "SET_TAP_FOOD", food: "after" });
  s = submitAttempt(s, {
    requestId: 2,
    rxId: "rx-1",
    drugLabel: "Paracetamol 650 mg",
    isCorrect: true,
    slots: ["M", "N"],
    food: "after",
  });
  assert.equal(s.phase, "pass");
  assert.equal(s.attempts, 2);
  assert.equal(s.outcomesByRxId["rx-1"].outcome, "pass_after_replay");

  // Advance to medicine 2 resets synchronously
  s = teachbackReducer(s, { type: "NEXT_MEDICINE", totalMedicines: 2 });
  assert.equal(s.medIndex, 1);
  assert.equal(s.attempts, 0);
  assert.equal(s.phase, "asking");
  assert.deepEqual(s.tapSlots, []);
  assert.equal(s.tapFood, null);
  assert.equal(s.revealStripDuringReplay, false);
}

// 3. Wrong twice -> needs_human and advances through all remaining medicines to summary
{
  const ids = ["rx-1", "rx-2", "rx-3", "rx-4"];
  let s = createInitialTeachbackState({ rxVersion: 1, itemIds: ids });

  // Med 0: wrong twice -> needs_human
  s = submitAttempt(s, {
    requestId: 1,
    rxId: "rx-1",
    drugLabel: "Med 1",
    isCorrect: false,
  });
  assert.equal(s.phase, "retry_once");
  s = submitAttempt(s, {
    requestId: 2,
    rxId: "rx-1",
    drugLabel: "Med 1",
    isCorrect: false,
  });
  assert.equal(s.phase, "needs_human");
  assert.equal(s.attempts, 2);
  assert.equal(s.outcomesByRxId["rx-1"].outcome, "flagged");

  // Patient must still move through medicines 2, 3, and 4
  s = teachbackReducer(s, { type: "NEXT_MEDICINE", totalMedicines: 4 });
  assert.equal(s.medIndex, 1);
  assert.equal(s.phase, "asking");
  assert.equal(s.attempts, 0);

  s = submitAttempt(s, { requestId: 3, rxId: "rx-2", drugLabel: "Med 2", isCorrect: true });
  s = teachbackReducer(s, { type: "NEXT_MEDICINE", totalMedicines: 4 });
  assert.equal(s.medIndex, 2);

  s = submitAttempt(s, { requestId: 4, rxId: "rx-3", drugLabel: "Med 3", isCorrect: true });
  s = teachbackReducer(s, { type: "NEXT_MEDICINE", totalMedicines: 4 });
  assert.equal(s.medIndex, 3);

  s = submitAttempt(s, { requestId: 5, rxId: "rx-4", drugLabel: "Med 4", isCorrect: true });
  assert.equal(s.phase, "pass");

  s = teachbackReducer(s, { type: "MARK_COMPLETED", rxVersion: 1 });
  assert.equal(s.completedOnce, true);
  assert.equal(s.outcomesByRxId["rx-1"].outcome, "flagged");
  assert.equal(s.outcomesByRxId["rx-2"].outcome, "pass");
  assert.equal(s.outcomesByRxId["rx-3"].outcome, "pass");
  assert.equal(s.outcomesByRxId["rx-4"].outcome, "pass");
}

// 4. Fast double tap / duplicate submit ignored
{
  let s = createInitialTeachbackState({ rxVersion: 1, itemIds: ["rx-1", "rx-2"] });
  s = teachbackReducer(s, { type: "BEGIN_SUBMIT", requestId: 1, rxVersion: 1 });
  assert.equal(s.isSubmitting, true);
  assert.equal(s.activeRequestId, 1);

  // Duplicate BEGIN_SUBMIT while in-flight is ignored
  const sDupBegin = teachbackReducer(s, {
    type: "BEGIN_SUBMIT",
    requestId: 2,
    rxVersion: 1,
  });
  assert.equal(sDupBegin, s);

  // Resolve req 1 -> pass
  s = teachbackReducer(s, {
    type: "RESOLVE_ATTEMPT",
    requestId: 1,
    rxVersion: 1,
    rxId: "rx-1",
    drugLabel: "Med 1",
    isCorrect: true,
  });
  assert.equal(s.phase, "pass");
  assert.equal(s.attempts, 1);

  // Duplicate submit after already passed (before clicking Next) is ignored
  const sAfterPass = teachbackReducer(s, {
    type: "BEGIN_SUBMIT",
    requestId: 3,
    rxVersion: 1,
  });
  assert.equal(sAfterPass, s);
}

// 5. Stale requestId / rxVersion response ignored
{
  let s = createInitialTeachbackState({ rxVersion: 1, itemIds: ["rx-1", "rx-2"] });
  s = teachbackReducer(s, { type: "BEGIN_SUBMIT", requestId: 10, rxVersion: 1 });

  // Stale requestId ignored while in-flight
  const sWrongReq = teachbackReducer(s, {
    type: "RESOLVE_ATTEMPT",
    requestId: 9,
    rxVersion: 1,
    rxId: "rx-1",
    drugLabel: "Med 1",
    isCorrect: false,
  });
  assert.equal(sWrongReq, s);

  // Stale rxVersion ignored while in-flight
  const sWrongVer = teachbackReducer(s, {
    type: "RESOLVE_ATTEMPT",
    requestId: 10,
    rxVersion: 0,
    rxId: "rx-1",
    drugLabel: "Med 1",
    isCorrect: false,
  });
  assert.equal(sWrongVer, s);

  // Resolve req 10, pass, advance to med 2; late response for req 10 must be ignored
  s = teachbackReducer(s, {
    type: "RESOLVE_ATTEMPT",
    requestId: 10,
    rxVersion: 1,
    rxId: "rx-1",
    drugLabel: "Med 1",
    isCorrect: true,
  });
  s = teachbackReducer(s, { type: "NEXT_MEDICINE", totalMedicines: 2 });
  const sLateAfterNext = teachbackReducer(s, {
    type: "RESOLVE_ATTEMPT",
    requestId: 10,
    rxVersion: 1,
    rxId: "rx-1",
    drugLabel: "Med 1",
    isCorrect: false,
  });
  assert.equal(sLateAfterNext, s);
  assert.equal(sLateAfterNext.medIndex, 1);
  assert.equal(sLateAfterNext.phase, "asking");

  // Start req 11 on v1, then Rx amends to v2; late req 11 from v1 is ignored
  s = teachbackReducer(s, { type: "BEGIN_SUBMIT", requestId: 11, rxVersion: 1 });
  s = teachbackReducer(s, {
    type: "SYNC_RX_VERSION",
    rxVersion: 2,
    itemIds: ["rx-1", "rx-2", "rx-3"],
  });
  assert.equal(s.rxVersion, 2);
  assert.equal(s.medIndex, 0);
  assert.equal(s.isSubmitting, false);
  assert.equal(s.activeRequestId, null);

  const sLateV1 = teachbackReducer(s, {
    type: "RESOLVE_ATTEMPT",
    requestId: 11,
    rxVersion: 1,
    rxId: "rx-2",
    drugLabel: "Med 2",
    isCorrect: false,
  });
  assert.equal(sLateV1, s);
}

// 6. Medicine list shrinking (4 -> 2) and growing (2 -> 4) on Rx amendment (version 2)
{
  // Shrink 4 -> 2 while at medIndex 3
  let sShrink = createInitialTeachbackState({
    rxVersion: 1,
    itemIds: ["rx-1", "rx-2", "rx-3", "rx-4"],
  });
  for (let i = 0; i < 3; i += 1) {
    sShrink = submitAttempt(sShrink, {
      requestId: i + 1,
      rxId: `rx-${i + 1}`,
      drugLabel: `Med ${i + 1}`,
      isCorrect: true,
    });
    sShrink = teachbackReducer(sShrink, {
      type: "NEXT_MEDICINE",
      totalMedicines: 4,
    });
  }
  assert.equal(sShrink.medIndex, 3);
  sShrink = teachbackReducer(sShrink, { type: "TOGGLE_TAP_SLOT", slot: "N" });

  sShrink = teachbackReducer(sShrink, {
    type: "SYNC_RX_VERSION",
    rxVersion: 2,
    itemIds: ["rx-1", "rx-2"],
  });
  assert.equal(sShrink.rxVersion, 2);
  assert.deepEqual(sShrink.rxItemIds, ["rx-1", "rx-2"]);
  assert.equal(sShrink.medIndex, 0);
  assert.equal(sShrink.attempts, 0);
  assert.equal(sShrink.phase, "asking");
  assert.deepEqual(sShrink.tapSlots, []);
  assert.equal(sShrink.tapFood, null);
  assert.deepEqual(sShrink.outcomesByRxId, {});
  assert.equal(sShrink.completedOnce, false);

  // Grow 2 -> 4 on version 2 after completing version 1
  let sGrow = createInitialTeachbackState({
    rxVersion: 1,
    itemIds: ["rx-1", "rx-2"],
  });
  sGrow = submitAttempt(sGrow, {
    requestId: 1,
    rxId: "rx-1",
    drugLabel: "Med 1",
    isCorrect: true,
  });
  sGrow = teachbackReducer(sGrow, { type: "NEXT_MEDICINE", totalMedicines: 2 });
  sGrow = submitAttempt(sGrow, {
    requestId: 2,
    rxId: "rx-2",
    drugLabel: "Med 2",
    isCorrect: true,
  });
  sGrow = teachbackReducer(sGrow, { type: "MARK_COMPLETED", rxVersion: 1 });
  assert.equal(sGrow.completedOnce, true);

  sGrow = teachbackReducer(sGrow, {
    type: "SYNC_RX_VERSION",
    rxVersion: 2,
    itemIds: ["rx-1", "rx-2", "rx-3", "rx-4"],
  });
  assert.equal(sGrow.rxVersion, 2);
  assert.deepEqual(sGrow.rxItemIds, ["rx-1", "rx-2", "rx-3", "rx-4"]);
  assert.equal(sGrow.medIndex, 0);
  assert.equal(sGrow.attempts, 0);
  assert.equal(sGrow.phase, "asking");
  assert.deepEqual(sGrow.outcomesByRxId, {});
  assert.equal(sGrow.completedOnce, false);

  // Same-version shrink 4 -> 2 while at medIndex 3 clamps safely without out-of-bounds
  const sSameVerShrink = teachbackReducer(
    {
      ...createInitialTeachbackState({
        rxVersion: 2,
        itemIds: ["rx-1", "rx-2", "rx-3", "rx-4"],
      }),
      medIndex: 3,
      attempts: 1,
      phase: "retry_once",
      tapSlots: ["M"],
    },
    {
      type: "SYNC_RX_VERSION",
      rxVersion: 2,
      itemIds: ["rx-1", "rx-2"],
    }
  );
  assert.equal(sSameVerShrink.medIndex, 1);
  assert.equal(sSameVerShrink.attempts, 0);
  assert.equal(sSameVerShrink.phase, "asking");
  assert.deepEqual(sSameVerShrink.tapSlots, []);
}

console.log("All teachbackReducer state machine assertions passed.");
