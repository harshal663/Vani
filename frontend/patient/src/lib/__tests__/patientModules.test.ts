import assert from "node:assert/strict";
import { generatePrescriptionICS } from "../icsGenerator.ts";
import { TRANSLATIONS, isDevanagari } from "../i18n.ts";
import { resolveTeachbackAttempt } from "../teachbackState.ts";
import {
  getChipConfirmControlsState,
  isIntakeFallbackTimedOut,
} from "../intakeConfirmState.ts";
import {
  hasSessionQueryParam,
  isStandaloneDemoMode,
  shouldShowDemoLockButton,
} from "../demoMode.ts";

// 1. ICS Calendar Generator (RFC 5545)
const ics = generatePrescriptionICS("Meera Deshmukh", [
  {
    name: "Azithromycin",
    dosage: "500 mg",
    frequency: "1-0-0",
    durationDays: 5,
    timing: ["M"],
  },
  {
    name: "Paracetamol",
    dosage: "650 mg",
    frequency: "1-1-1",
    durationDays: 3,
    timing: ["M", "A", "N"],
  },
]);

assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\n"));
assert.ok(ics.includes("VERSION:2.0\r\n"));
assert.ok(ics.includes("END:VCALENDAR"));
assert.ok(ics.includes("BEGIN:VEVENT\r\n"));
assert.ok(ics.includes("END:VEVENT\r\n"));
assert.ok(ics.includes("BEGIN:VALARM\r\n"));
assert.ok(ics.includes("ACTION:DISPLAY\r\n"));
assert.ok(ics.includes("TRIGGER:-PT0M\r\n"));
assert.ok(ics.includes("RRULE:FREQ=DAILY;COUNT=5\r\n"));
assert.ok(ics.includes("RRULE:FREQ=DAILY;COUNT=3\r\n"));
// Morning 08:00, Afternoon 13:00, Night 21:00
assert.ok(ics.includes("T080000\r\n"));
assert.ok(ics.includes("T130000\r\n"));
assert.ok(ics.includes("T210000\r\n"));
assert.ok(ics.includes("Azithromycin 500 mg"));
assert.ok(ics.includes("Paracetamol 650 mg"));

// 2. 2-Strike Teach-Back State Machine Transitions
// Attempt 1 fail -> retry_once
const strike1 = resolveTeachbackAttempt({
  isCorrect: false,
  priorAttempts: 0,
  medIndex: 0,
  totalMedicines: 2,
});
assert.deepEqual(strike1, {
  nextAttempts: 1,
  phase: "retry_once",
  outcome: "retry_once",
  nextStatus: "pending",
  view: "quiz",
  shouldRevealStrip: true,
});

// Attempt 2 fail -> needs_followup escalation
const strike2 = resolveTeachbackAttempt({
  isCorrect: false,
  priorAttempts: 1,
  medIndex: 0,
  totalMedicines: 2,
});
assert.deepEqual(strike2, {
  nextAttempts: 2,
  phase: "flagged",
  outcome: "flagged",
  nextStatus: "needs_followup",
  view: "escalation",
  shouldRevealStrip: true,
});

// Pass on intermediate medicine -> stays in quiz & pending
const intermediatePass = resolveTeachbackAttempt({
  isCorrect: true,
  priorAttempts: 1,
  medIndex: 0,
  totalMedicines: 2,
});
assert.deepEqual(intermediatePass, {
  nextAttempts: 2,
  phase: "pass",
  outcome: "pass_after_replay",
  nextStatus: "pending",
  view: "quiz",
  shouldRevealStrip: true,
});

// Pass on final medicine -> passed + reminder_setup
const finalPass = resolveTeachbackAttempt({
  isCorrect: true,
  priorAttempts: 0,
  medIndex: 1,
  totalMedicines: 2,
});
assert.deepEqual(finalPass, {
  nextAttempts: 1,
  phase: "pass",
  outcome: "pass",
  nextStatus: "passed",
  view: "reminder_setup",
  shouldRevealStrip: true,
});

// 3. i18n Key Parity across mr, hi, and en
function collectLeafKeys(obj: unknown, prefix = ""): string[] {
  if (Array.isArray(obj)) {
    return obj.flatMap((item, idx) => collectLeafKeys(item, `${prefix}[${idx}]`));
  }
  if (obj && typeof obj === "object") {
    return Object.keys(obj)
      .sort()
      .flatMap((key) =>
        collectLeafKeys(
          (obj as Record<string, unknown>)[key],
          prefix ? `${prefix}.${key}` : key
        )
      );
  }
  assert.equal(typeof obj, "string", `Expected string at ${prefix}`);
  assert.ok((obj as string).trim().length > 0, `Empty translation at ${prefix}`);
  return [prefix];
}

const mrKeys = collectLeafKeys(TRANSLATIONS.mr);
const hiKeys = collectLeafKeys(TRANSLATIONS.hi);
const enKeys = collectLeafKeys(TRANSLATIONS.en);

assert.deepEqual(hiKeys, mrKeys, "Hindi translation keys must match Marathi");
assert.deepEqual(enKeys, mrKeys, "English translation keys must match Marathi");
assert.equal(isDevanagari("mr"), true);
assert.equal(isDevanagari("hi"), true);
assert.equal(isDevanagari("en"), false);

// 4. B-3: 2-retry intake confirmation allows 3rd attempt Approve/Edit (only disables Re-record)
assert.equal(
  isIntakeFallbackTimedOut({ state: "awaiting_confirm" }),
  false
);
assert.equal(
  isIntakeFallbackTimedOut({ state: "delivered", badge: "confirmed" }),
  false
);
assert.equal(
  isIntakeFallbackTimedOut({ state: "timed_out" }),
  true
);
assert.equal(
  isIntakeFallbackTimedOut({ state: "delivered", badge: "unconfirmed" }),
  true
);
assert.deepEqual(
  getChipConfirmControlsState({
    timedOutFallback: false,
    retries: 2,
    maxRetries: 2,
  }),
  {
    retriesLeft: 0,
    isReRecordDisabled: true,
    isFallbackLocked: false,
  }
);
assert.deepEqual(
  getChipConfirmControlsState({
    timedOutFallback: true,
    retries: 2,
    maxRetries: 2,
  }),
  {
    retriesLeft: 0,
    isReRecordDisabled: true,
    isFallbackLocked: true,
  }
);

// 5. B-1: Demo controls & demo-lock-btn gated off on liveSync / token / ?s= sessions
assert.equal(hasSessionQueryParam(""), false);
assert.equal(hasSessionQueryParam("?demo=1"), false);
assert.equal(hasSessionQueryParam("?s=sess_123"), true);
assert.equal(hasSessionQueryParam("?token=tok_123"), true);
assert.equal(hasSessionQueryParam("?sync=1"), true);
assert.equal(hasSessionQueryParam("", "/s/tok_123"), true);

assert.equal(
  isStandaloneDemoMode({ liveSync: false, isTokenRoute: false, hasSessionQuery: false }),
  true
);
assert.equal(
  isStandaloneDemoMode({ liveSync: true, isTokenRoute: false, hasSessionQuery: false }),
  false
);
assert.equal(
  isStandaloneDemoMode({ liveSync: false, isTokenRoute: true, hasSessionQuery: false }),
  false
);
assert.equal(
  isStandaloneDemoMode({ liveSync: false, isTokenRoute: false, hasSessionQuery: true }),
  false
);
assert.equal(
  shouldShowDemoLockButton({
    liveSync: true,
    isTokenRoute: false,
    hasHandler: true,
  }),
  false
);
assert.equal(
  shouldShowDemoLockButton({
    liveSync: false,
    isTokenRoute: true,
    hasHandler: true,
  }),
  false
);
assert.equal(
  shouldShowDemoLockButton({
    liveSync: false,
    isTokenRoute: false,
    hasHandler: true,
  }),
  true
);

console.log(
  `All ICS (${mrKeys.length} i18n keys), 2-strike teach-back, demo-gate, and i18n parity assertions passed.`
);
