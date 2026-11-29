// purpose: Comprehensive unit and property tests for @vani/funnel state machine, chip editor, Rx summary, and translation check.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { DrugEntry, IntakeFields, RxItem } from '@vani/schema';
import {
  INTAKE_CONFIRM_TIMEOUT_S,
  INTAKE_EVENT_TYPES,
  INTAKE_STATES,
  MAX_CLEAN_MR_GRAPHEMES,
  MAX_INTAKE_RETRIES,
  RX_SUMMARY_MAX_CHARS,
  applyChipEdits,
  buildChipsFromFields,
  buildRxSummary,
  composeCleanMarathiStory,
  createInitialIntakeState,
  extractEntityNumbers,
  getChipLabel,
  normalizeShortLang,
  transitionIntake,
  verifyTranslationEntities,
  type DrugMatcherEntry,
  type IntakeEvent,
  type IntakeEventType,
  type IntakeMachineState,
} from '../index.js';

const testDir = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(testDir, '../..');

function makeFields(overrides: Partial<IntakeFields> = {}): IntakeFields {
  return {
    complaint: null,
    duration_text: null,
    duration_days: null,
    severity: null,
    associated: [],
    negatives: [],
    allergies: [],
    current_meds: [],
    other: null,
    ...overrides,
  };
}

function makeRxItem(overrides: Partial<RxItem> = {}): RxItem {
  return {
    idx: 0,
    drugId: 'SYN_MED_001',
    drugName: 'Paracetamol',
    strength: '500mg',
    form: 'tablet',
    dosePerIntake: 1,
    slots: ['M', 'N'],
    food: 'after',
    days: 5,
    prn: false,
    note: null,
    ...overrides,
  };
}

describe('@vani/funnel purity & dependency invariants', () => {
  it('has zero runtime dependencies in package.json and zero @vani/refine imports', () => {
    const pkg = JSON.parse(readFileSync(resolve(pkgRoot, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    expect(pkg.dependencies ?? {}).toEqual({});

    for (const file of ['index.ts', 'intake-machine.ts', 'chips.ts', 'rx-summary.ts', 'translation-check.ts']) {
      const src = readFileSync(resolve(pkgRoot, 'src', file), 'utf8');
      expect(src).not.toMatch(/@vani\/refine/);
      expect(src).not.toMatch(/^\s*import\s+(?!type\b)/m);
      expect(src).toMatch(/^\/\/ purpose: /);
    }
  });
});

describe('intake-machine property & transition tests', () => {
  function buildEventForState(stateObj: IntakeMachineState, eventType: IntakeEventType): IntakeEvent {
    switch (eventType) {
      case 'STT_OK':
        return { type: 'STT_OK', now: 100 };
      case 'STT_FAIL':
        return { type: 'STT_FAIL', error: 'mic timeout' };
      case 'REFINE_OK':
        return { type: 'REFINE_OK', now: 110 };
      case 'REFINE_FAIL':
        return { type: 'REFINE_FAIL', now: 110, error: 'llm blocked' };
      case 'CONFIRM_APPROVE':
        return { type: 'CONFIRM_APPROVE', rev: stateObj.rev, now: 120 };
      case 'CONFIRM_EDIT':
        return { type: 'CONFIRM_EDIT', rev: stateObj.rev, now: 120 };
      case 'CONFIRM_REJECT':
        return { type: 'CONFIRM_REJECT', rev: stateObj.rev, now: 120 };
      case 'TIMEOUT':
        return { type: 'TIMEOUT', now: 240 };
      case 'RETRY_LIMIT':
        return { type: 'RETRY_LIMIT', now: 240 };
      case 'TRANSLATE_READY':
        return { type: 'TRANSLATE_READY', briefEn: 'Fever for 2 days.', provider: 'mock' };
      case 'TRANSLATE_PENDING':
        return { type: 'TRANSLATE_PENDING', provider: 'pending' };
      case 'TRANSLATE_UNAVAILABLE':
        return { type: 'TRANSLATE_UNAVAILABLE', provider: 'none', status: 'unavailable' };
    }
  }

  const EXPECTED_ALLOWED: Record<string, readonly IntakeEventType[]> = {
    recorded: ['STT_OK', 'STT_FAIL'],
    transcribed: ['REFINE_OK', 'REFINE_FAIL'],
    refined: ['CONFIRM_APPROVE', 'CONFIRM_EDIT', 'CONFIRM_REJECT', 'TIMEOUT', 'RETRY_LIMIT'],
    awaiting_confirm: ['CONFIRM_APPROVE', 'CONFIRM_EDIT', 'CONFIRM_REJECT', 'TIMEOUT', 'RETRY_LIMIT'],
    confirmed: [],
    edited: [],
    rejected: ['STT_OK'],
    timed_out: [],
    delivered: ['TRANSLATE_READY', 'TRANSLATE_PENDING', 'TRANSLATE_UNAVAILABLE'],
  };

  it('satisfies total transition table across every (state, event) pair (9x12 = 108 cases)', () => {
    expect(INTAKE_STATES).toHaveLength(9);
    expect(INTAKE_EVENT_TYPES).toHaveLength(12);

    for (const stateName of INTAKE_STATES) {
      for (const eventType of INTAKE_EVENT_TYPES) {
        const base = createInitialIntakeState({
          state: stateName,
          rev: 3,
          retries: 0,
          confirmRev: stateName === 'delivered' ? 2 : null,
          confirmDecision: stateName === 'delivered' ? 'approve' : null,
          badge: stateName === 'delivered' ? 'confirmed' : null,
        });
        const event = buildEventForState(base, eventType);
        const res = transitionIntake(base, event);
        const isAllowed = (EXPECTED_ALLOWED[stateName] ?? []).includes(eventType);

        if (isAllowed) {
          expect(res.ok, `Expected ${stateName} + ${eventType} to succeed`).toBe(true);
          if (res.ok) {
            expect(res.state.rev).toBeGreaterThanOrEqual(base.rev);
            if (stateName === 'delivered') {
              expect(res.state.state).toBe('delivered');
              expect(res.state.rev).toBe(base.rev);
              expect(res.state.badge).toBe(base.badge);
            }
          }
        } else {
          expect(res.ok, `Expected ${stateName} + ${eventType} to fail`).toBe(false);
          if (!res.ok) {
            expect(res.code).toBe('INVALID_STATE');
            expect(res.httpStatus).toBe(409);
            expect(res.state).toBe(base);
          }
        }
      }
    }
  });

  it('enforces monotonic rev across happy path recorded -> transcribed -> awaiting_confirm -> delivered', () => {
    const s0 = createInitialIntakeState();
    const r1 = transitionIntake(s0, { type: 'STT_OK', now: 10 });
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    expect(r1.state.state).toBe('transcribed');
    expect(r1.state.rev).toBe(1);

    const r2 = transitionIntake(r1.state, { type: 'REFINE_OK', now: 20 });
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    expect(r2.state.state).toBe('awaiting_confirm');
    expect(r2.state.rev).toBe(2);
    expect(r2.state.confirmDeadlineAt).toBe(20 + INTAKE_CONFIRM_TIMEOUT_S);

    const r3 = transitionIntake(r2.state, { type: 'CONFIRM_APPROVE', rev: 2, now: 30 });
    expect(r3.ok).toBe(true);
    if (!r3.ok) return;
    expect(r3.state.state).toBe('delivered');
    expect(r3.intermediateState).toBe('confirmed');
    expect(r3.state.rev).toBe(3);
    expect(r3.state.badge).toBe('confirmed');
    expect(r3.state.confirmedAt).toBe(30);
  });

  it('keeps recorded state and preserves retries on STT_FAIL', () => {
    const s0 = createInitialIntakeState({ retries: 1 });
    const res = transitionIntake(s0, { type: 'STT_FAIL', error: 'noise' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.state).toBe('recorded');
    expect(res.state.retries).toBe(1);
    expect(res.state.rev).toBe(0);
    expect(res.state.lastError).toBe('noise');
  });

  it('falls back to awaiting_confirm on REFINE_FAIL and starts confirm timer', () => {
    const s1 = createInitialIntakeState({ state: 'transcribed', rev: 1 });
    const res = transitionIntake(s1, { type: 'REFINE_FAIL', now: 50, error: 'REFINE_BLOCKED' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.state).toBe('awaiting_confirm');
    expect(res.state.rev).toBe(2);
    expect(res.state.confirmDeadlineAt).toBe(50 + INTAKE_CONFIRM_TIMEOUT_S);
    expect(res.state.lastError).toBe('REFINE_BLOCKED');
  });

  it('supports CONFIRM_APPROVE from refined state', () => {
    const s = createInitialIntakeState({ state: 'refined', rev: 4 });
    const res = transitionIntake(s, { type: 'CONFIRM_APPROVE', rev: 4, now: 200 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.state).toBe('delivered');
    expect(res.state.badge).toBe('confirmed');
    expect(res.state.rev).toBe(5);
  });

  it('transitions awaiting_confirm + CONFIRM_EDIT -> delivered with badge edited', () => {
    const s = createInitialIntakeState({ state: 'awaiting_confirm', rev: 2 });
    const res = transitionIntake(s, { type: 'CONFIRM_EDIT', rev: 2, now: 75 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.state).toBe('delivered');
    expect(res.intermediateState).toBe('edited');
    expect(res.state.badge).toBe('edited');
    expect(res.state.confirmDecision).toBe('edit');
    expect(res.state.rev).toBe(3);
  });

  it('replays identical (rev, decision) idempotently without mutating rev or retries', () => {
    const s = createInitialIntakeState({ state: 'awaiting_confirm', rev: 2 });
    const first = transitionIntake(s, { type: 'CONFIRM_APPROVE', rev: 2, now: 100 });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const replay = transitionIntake(first.state, { type: 'CONFIRM_APPROVE', rev: 2, now: 999 });
    expect(replay.ok).toBe(true);
    if (!replay.ok) return;
    expect(replay.idempotent).toBe(true);
    expect(replay.state).toEqual(first.state);
    expect(replay.state.confirmedAt).toBe(100);
  });

  it('replays identical (rev, reject) idempotently without double-incrementing retries', () => {
    const s = createInitialIntakeState({ state: 'awaiting_confirm', rev: 2, retries: 0 });
    const first = transitionIntake(s, { type: 'CONFIRM_REJECT', rev: 2, now: 100 });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.state.state).toBe('rejected');
    expect(first.state.retries).toBe(1);

    const replay = transitionIntake(first.state, { type: 'CONFIRM_REJECT', rev: 2, now: 105 });
    expect(replay.ok).toBe(true);
    if (!replay.ok) return;
    expect(replay.idempotent).toBe(true);
    expect(replay.state.retries).toBe(1);
    expect(replay.state.rev).toBe(first.state.rev);
  });

  it('returns 409 INTAKE_STALE when confirm rev is stale', () => {
    const s = createInitialIntakeState({ state: 'awaiting_confirm', rev: 5 });
    const stale = transitionIntake(s, { type: 'CONFIRM_APPROVE', rev: 4, now: 100 });
    expect(stale.ok).toBe(false);
    if (stale.ok) return;
    expect(stale.code).toBe('INTAKE_STALE');
    expect(stale.httpStatus).toBe(409);

    const afterConfirm = transitionIntake(s, { type: 'CONFIRM_APPROVE', rev: 5, now: 100 });
    expect(afterConfirm.ok).toBe(true);
    if (!afterConfirm.ok) return;

    const wrongDecisionSameRev = transitionIntake(afterConfirm.state, {
      type: 'CONFIRM_EDIT',
      rev: 5,
      now: 101,
    });
    expect(wrongDecisionSameRev.ok).toBe(false);
    if (wrongDecisionSameRev.ok) return;
    expect(wrongDecisionSameRev.code).toBe('INTAKE_STALE');
  });

  it('allows at most 2 retries then delivers unconfirmed on 3rd reject', () => {
    expect(MAX_INTAKE_RETRIES).toBe(2);
    let cur = createInitialIntakeState({ state: 'awaiting_confirm', rev: 2, retries: 0 });

    // Reject #1 -> rejected, retries = 1
    let res = transitionIntake(cur, { type: 'CONFIRM_REJECT', rev: cur.rev, now: 10 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.state).toBe('rejected');
    expect(res.state.retries).toBe(1);

    // Re-record #1
    res = transitionIntake(res.state, { type: 'STT_OK', now: 20 });
    if (!res.ok) throw new Error('unexpected');
    res = transitionIntake(res.state, { type: 'REFINE_OK', now: 30 });
    if (!res.ok) throw new Error('unexpected');
    cur = res.state;
    expect(cur.state).toBe('awaiting_confirm');

    // Reject #2 -> rejected, retries = 2
    res = transitionIntake(cur, { type: 'CONFIRM_REJECT', rev: cur.rev, now: 40 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.state).toBe('rejected');
    expect(res.state.retries).toBe(2);

    // Re-record #2
    res = transitionIntake(res.state, { type: 'STT_OK', now: 50 });
    if (!res.ok) throw new Error('unexpected');
    res = transitionIntake(res.state, { type: 'REFINE_OK', now: 60 });
    if (!res.ok) throw new Error('unexpected');
    cur = res.state;

    // Reject #3 (retries >= 2) -> timed_out -> delivered badge unconfirmed
    res = transitionIntake(cur, { type: 'CONFIRM_REJECT', rev: cur.rev, now: 70 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.state).toBe('delivered');
    expect(res.intermediateState).toBe('timed_out');
    expect(res.state.badge).toBe('unconfirmed');
    expect(res.state.timedOut).toBe(true);
    expect(res.state.retries).toBe(2);
  });

  it('delivers unconfirmed on TIMEOUT and RETRY_LIMIT from awaiting_confirm', () => {
    const s = createInitialIntakeState({ state: 'awaiting_confirm', rev: 2 });
    const timedOut = transitionIntake(s, { type: 'TIMEOUT', now: 200 });
    expect(timedOut.ok).toBe(true);
    if (timedOut.ok) {
      expect(timedOut.state.state).toBe('delivered');
      expect(timedOut.intermediateState).toBe('timed_out');
      expect(timedOut.state.badge).toBe('unconfirmed');
      expect(timedOut.state.timedOut).toBe(true);
    }

    const retryLimit = transitionIntake(s, { type: 'RETRY_LIMIT', now: 201 });
    expect(retryLimit.ok).toBe(true);
    if (retryLimit.ok) {
      expect(retryLimit.state.state).toBe('delivered');
      expect(retryLimit.state.badge).toBe('unconfirmed');
    }
  });

  it('only updates translation fields in terminal delivered state', () => {
    const delivered = createInitialIntakeState({
      state: 'delivered',
      rev: 5,
      retries: 1,
      badge: 'confirmed',
      confirmDecision: 'approve',
      confirmedAt: 500,
      confirmRev: 4,
    });

    const rReady = transitionIntake(delivered, {
      type: 'TRANSLATE_READY',
      briefEn: 'Fever for 2 days.',
      provider: 'sarvam-mock',
    });
    expect(rReady.ok).toBe(true);
    if (!rReady.ok) return;
    expect(rReady.state.state).toBe('delivered');
    expect(rReady.state.rev).toBe(5);
    expect(rReady.state.badge).toBe('confirmed');
    expect(rReady.state.briefEn).toBe('Fever for 2 days.');
    expect(rReady.state.translateStatus).toBe('ready');
    expect(rReady.state.translateProvider).toBe('sarvam-mock');

    const rMismatch = transitionIntake(rReady.state, {
      type: 'TRANSLATE_UNAVAILABLE',
      status: 'unavailable_mismatch',
      provider: 'sarvam-mock',
    });
    expect(rMismatch.ok).toBe(true);
    if (!rMismatch.ok) return;
    expect(rMismatch.state.translateStatus).toBe('unavailable_mismatch');
    expect(rMismatch.state.rev).toBe(5);
  });
});

describe('chips & deterministic Marathi composition tests (>=20 cases)', () => {
  const fullFields = makeFields({
    complaint: 'ताप आणि डोकेदुखी',
    duration_text: '२ दिवस',
    duration_days: 2,
    severity: 'तीव्र',
    associated: ['खोकला', 'थकवा'],
    negatives: ['उलटी'],
    allergies: ['Amoxicillin'],
    current_meds: ['Paracetamol'],
    other: 'रात्री झोप येत नाही',
  });

  it('01. builds chips for all 8 kinds with mr/hi/en labels, icons, and editable=true', () => {
    const chips = buildChipsFromFields(fullFields);
    expect(chips.map((c) => c.kind)).toEqual([
      'complaint',
      'duration',
      'severity',
      'associated',
      'associated',
      'negative',
      'allergy',
      'medicine',
      'other',
    ]);
    for (const chip of chips) {
      expect(chip.label_mr.length).toBeGreaterThan(2);
      expect(chip.label_hi?.length).toBeGreaterThan(2);
      expect(chip.label_en?.length).toBeGreaterThan(2);
      expect(chip.icon.length).toBeGreaterThan(0);
      expect(chip.editable).toBe(true);
    }
  });

  it('02. getChipLabel returns localized label for mr, hi, en, and BCP-47 tags', () => {
    const [chip] = buildChipsFromFields(makeFields({ complaint: 'ताप' }));
    expect(chip).toBeDefined();
    if (!chip) return;
    expect(getChipLabel(chip, 'mr')).toBe('तक्रार: ताप');
    expect(getChipLabel(chip, 'mr-IN')).toBe('तक्रार: ताप');
    expect(getChipLabel(chip, 'hi')).toBe('शिकायत: ताप');
    expect(getChipLabel(chip, 'hi-IN')).toBe('शिकायत: ताप');
    expect(getChipLabel(chip, 'en')).toBe('Complaint: ताप');
    expect(getChipLabel(chip, 'en-IN')).toBe('Complaint: ताप');
  });

  it('03. normalizeShortLang maps full and short codes deterministically', () => {
    expect(normalizeShortLang(undefined)).toBe('mr');
    expect(normalizeShortLang('mr-IN')).toBe('mr');
    expect(normalizeShortLang('hi-IN')).toBe('hi');
    expect(normalizeShortLang('en-IN')).toBe('en');
  });

  it('04. skips null/whitespace-only fields when building chips', () => {
    const chips = buildChipsFromFields(makeFields({ complaint: '  ', duration_text: null }));
    expect(chips).toEqual([]);
  });

  it('05. assigns sequential deterministic chip ids c_1, c_2, ...', () => {
    const chips = buildChipsFromFields(makeFields({ complaint: 'ताप', duration_text: '२ दिवस' }));
    expect(chips.map((c) => c.id)).toEqual(['c_1', 'c_2']);
  });

  it('06. remove_chip removes complaint and regenerates clean_mr without it', () => {
    const fields = makeFields({ complaint: 'ताप', duration_text: '२ दिवस', duration_days: 2 });
    const chips = buildChipsFromFields(fields);
    const res = applyChipEdits(fields, chips, [{ op: 'remove_chip', chipId: 'c_1' }]);
    expect(res.fields.complaint).toBeNull();
    expect(res.clean_mr).not.toContain('ताप');
    expect(res.clean_mr).toContain('२ दिवसांपासून');
  });

  it('07. remove_chip removes duration and clears duration_days', () => {
    const fields = makeFields({ complaint: 'ताप', duration_text: '३ दिवस', duration_days: 3 });
    const chips = buildChipsFromFields(fields);
    const res = applyChipEdits(fields, chips, [{ op: 'remove_chip', chipId: 'c_2' }]);
    expect(res.fields.duration_text).toBeNull();
    expect(res.fields.duration_days).toBeNull();
    expect(res.clean_mr).toBe('ताप आहे.');
  });

  it('08. remove_chip removes associated symptom only matching that chip', () => {
    const fields = makeFields({ complaint: 'ताप', associated: ['खोकला', 'सर्दी'] });
    const chips = buildChipsFromFields(fields);
    const coughChip = chips.find((c) => c.value === 'खोकला')!;
    const res = applyChipEdits(fields, chips, [{ op: 'remove_chip', chipId: coughChip.id }]);
    expect(res.fields.associated).toEqual(['सर्दी']);
    expect(res.clean_mr).toContain('सर्दी');
    expect(res.clean_mr).not.toContain('खोकला');
  });

  it('09. remove_chip removes negative, allergy, medicine, severity, and other chips', () => {
    const chips = buildChipsFromFields(fullFields);
    const idsToRemove = chips
      .filter((c) => ['negative', 'allergy', 'medicine', 'severity', 'other'].includes(c.kind))
      .map((c) => ({ op: 'remove_chip' as const, chipId: c.id }));
    const res = applyChipEdits(fullFields, chips, idsToRemove);
    expect(res.fields.severity).toBeNull();
    expect(res.fields.negatives).toEqual([]);
    expect(res.fields.allergies).toEqual([]);
    expect(res.fields.current_meds).toEqual([]);
    expect(res.fields.other).toBeNull();
    expect(res.appliedEdits).toBe(5);
  });

  it('10. remove_chip ignores unknown chipId safely', () => {
    const fields = makeFields({ complaint: 'ताप' });
    const chips = buildChipsFromFields(fields);
    const res = applyChipEdits(fields, chips, [{ op: 'remove_chip', chipId: 'c_999' }]);
    expect(res.appliedEdits).toBe(0);
    expect(res.fields.complaint).toBe('ताप');
  });

  it('11. remove_chip respects editable=false flag', () => {
    const fields = makeFields({ complaint: 'ताप' });
    const chips = buildChipsFromFields(fields).map((c) => ({ ...c, editable: false }));
    const res = applyChipEdits(fields, chips, [{ op: 'remove_chip', chipId: 'c_1' }]);
    expect(res.appliedEdits).toBe(0);
    expect(res.fields.complaint).toBe('ताप');
    expect(res.chips[0]?.editable).toBe(false);
  });

  it('12. set_duration updates duration_text and parses Devanagari digit days', () => {
    const fields = makeFields({ complaint: 'ताप' });
    const chips = buildChipsFromFields(fields);
    const res = applyChipEdits(fields, chips, [{ op: 'set_duration', durationText: '५ दिवस' }]);
    expect(res.fields.duration_text).toBe('५ दिवस');
    expect(res.fields.duration_days).toBe(5);
    expect(res.clean_mr).toContain('५ दिवसांपासून ताप आहे.');
  });

  it('13. set_duration parses Marathi word duration and weeks', () => {
    const fields = makeFields({ complaint: 'खोकला' });
    const chips = buildChipsFromFields(fields);
    const res = applyChipEdits(fields, chips, [{ op: 'set_duration', durationText: 'दोन आठवडे' }]);
    expect(res.fields.duration_days).toBe(14);
    expect(res.clean_mr).toContain('दोन आठवड्यांपासून खोकला आहे.');
  });

  it('14. set_duration respects explicit durationDays override', () => {
    const fields = makeFields({ complaint: 'ताप' });
    const chips = buildChipsFromFields(fields);
    const res = applyChipEdits(fields, chips, [
      { op: 'set_duration', durationText: 'कालपासून', durationDays: 1 },
    ]);
    expect(res.fields.duration_days).toBe(1);
    expect(res.clean_mr).toContain('कालपासून ताप आहे.');
  });

  it('15. set_duration clears duration when passed empty string', () => {
    const fields = makeFields({ complaint: 'ताप', duration_text: '२ दिवस', duration_days: 2 });
    const chips = buildChipsFromFields(fields);
    const res = applyChipEdits(fields, chips, [{ op: 'set_duration', durationText: '   ' }]);
    expect(res.fields.duration_text).toBeNull();
    expect(res.fields.duration_days).toBeNull();
  });

  it('16. add_symptom adds associated symptom and updates clean_mr', () => {
    const fields = makeFields({ complaint: 'ताप' });
    const chips = buildChipsFromFields(fields);
    const res = applyChipEdits(fields, chips, [
      { op: 'add_symptom', value: 'अंगदुखी', kind: 'associated' },
    ]);
    expect(res.fields.associated).toEqual(['अंगदुखी']);
    expect(res.clean_mr).toBe('ताप आहे. सोबत अंगदुखी आहे.');
  });

  it('17. add_symptom deduplicates associated symptom and complaint matches', () => {
    const fields = makeFields({ complaint: 'ताप', associated: ['खोकला'] });
    const chips = buildChipsFromFields(fields);
    const res = applyChipEdits(fields, chips, [
      { op: 'add_symptom', value: 'खोकला', kind: 'associated' },
      { op: 'add_symptom', value: 'ताप', kind: 'associated' },
    ]);
    expect(res.fields.associated).toEqual(['खोकला']);
  });

  it('18. add_symptom with kind=complaint sets or appends complaint', () => {
    const f1 = makeFields();
    const r1 = applyChipEdits(f1, [], [{ op: 'add_symptom', value: 'ताप', kind: 'complaint' }]);
    expect(r1.fields.complaint).toBe('ताप');

    const r2 = applyChipEdits(r1.fields, r1.chips, [
      { op: 'add_symptom', value: 'डोकेदुखी', kind: 'complaint' },
    ]);
    expect(r2.fields.complaint).toBe('ताप आणि डोकेदुखी');
  });

  it('19. does not mutate input fields or input chips arrays', () => {
    const fields = makeFields({ complaint: 'ताप', associated: ['खोकला'] });
    const chips = buildChipsFromFields(fields);
    const snapshotFields = structuredClone(fields);
    const snapshotChips = structuredClone(chips);

    applyChipEdits(fields, chips, [
      { op: 'add_symptom', value: 'सर्दी', kind: 'associated' },
      { op: 'set_duration', durationText: '४ दिवस' },
    ]);

    expect(fields).toEqual(snapshotFields);
    expect(chips).toEqual(snapshotChips);
  });

  it('20. composeCleanMarathiStory handles empty fields and respects 300-grapheme cap', () => {
    expect(composeCleanMarathiStory(makeFields())).toBe('तक्रार नमूद नाही.');

    const huge = makeFields({
      complaint: 'ताप '.repeat(120),
      other: 'अतिरिक्त माहिती '.repeat(60),
    });
    const composed = composeCleanMarathiStory(huge);
    const graphemes = Array.from(new Intl.Segmenter('mr', { granularity: 'grapheme' }).segment(composed));
    expect(graphemes.length).toBeLessThanOrEqual(MAX_CLEAN_MR_GRAPHEMES);
  });

  it('21. returns identical clean_mr and cleanMr properties deterministically', () => {
    const chips = buildChipsFromFields(fullFields);
    const res = applyChipEdits(fullFields, chips, [{ op: 'set_duration', durationText: '३ महिने' }]);
    expect(res.clean_mr).toBe(res.cleanMr);
    expect(res.fields.duration_days).toBe(90);
  });
});

describe('rx-summary tests (>=25 cases)', () => {
  const dict: DrugEntry[] = [
    {
      drugId: 'SYN_MED_001',
      genericName: 'Paracetamol',
      brandAliases: ['Crocin', 'Dolo'],
      devanagariAliases: ['पॅरासिटामॉल'],
      form: 'tablet',
      allowedForms: ['tablet'],
      allowedStrengths: ['500mg', '650mg'],
      maxDailyMg: 4000,
      maxDailyMgSource: 'synthetic',
      marathiHint: 'तापासाठी',
      reviewStatus: 'NEEDS_CLINICAL_REVIEW',
    },
    {
      drugId: 'SYN_MED_002',
      genericName: 'Amoxicillin',
      brandAliases: ['Mox'],
      devanagariAliases: [],
      form: 'capsule',
      allowedForms: ['capsule'],
      allowedStrengths: ['500mg'],
      maxDailyMg: 1500,
      maxDailyMgSource: 'synthetic',
      marathiHint: 'अँटिबायोटिक',
      reviewStatus: 'NEEDS_CLINICAL_REVIEW',
    },
  ];

  it('01. matches canonical openapi.ts example exactly', () => {
    const res = buildRxSummary([makeRxItem()]);
    expect(res.summarySource).toBe('deterministic');
    expect(res.summary400).toBe('Paracetamol 500mg tablet: M-N, after food, 5d');
  });

  it('02. handles empty items list safely', () => {
    const res = buildRxSummary([]);
    expect(res).toEqual({ summary400: 'No medications prescribed', summarySource: 'deterministic' });
  });

  it('03. resolves generic name from array dictionary by drugId', () => {
    const res = buildRxSummary([makeRxItem({ drugId: 'SYN_MED_001', drugName: 'Crocin' })], dict);
    expect(res.summary400).toContain('Paracetamol 500mg');
  });

  it('04. resolves generic name from Map dictionary', () => {
    const map = new Map(dict.map((d) => [d.drugId, d]));
    const res = buildRxSummary([makeRxItem({ drugId: 'SYN_MED_002', drugName: 'Mox', form: 'capsule' })], map);
    expect(res.summary400).toContain('Amoxicillin 500mg capsule');
  });

  it('05. resolves generic name from Record dictionary by brand alias', () => {
    const rec = { SYN_MED_001: dict[0]! };
    const res = buildRxSummary([makeRxItem({ drugId: 'OTHER', drugName: 'Dolo' })], rec);
    expect(res.summary400).toContain('Paracetamol');
  });

  it('06. falls back to item.drugName when drug is absent from dictionary', () => {
    const res = buildRxSummary([makeRxItem({ drugId: 'UNKNOWN', drugName: 'Cetirizine', strength: '10mg' })], dict);
    expect(res.summary400).toContain('Cetirizine 10mg');
  });

  it('07. sorts slots deterministically M-A-N regardless of input order', () => {
    const res = buildRxSummary([makeRxItem({ slots: ['N', 'M', 'A'] })]);
    expect(res.summary400).toContain('M-A-N');
  });

  it('08. deduplicates duplicate slots', () => {
    const res = buildRxSummary([makeRxItem({ slots: ['M', 'M', 'N'] })]);
    expect(res.summary400).toContain('M-N');
  });

  it('09. prefixes dosePerIntake when !== 1', () => {
    const res = buildRxSummary([makeRxItem({ dosePerIntake: 2, slots: ['M', 'N'] })]);
    expect(res.summary400).toContain('2x M-N');
  });

  it('10. renders SOS for prn item with empty slots and null days', () => {
    const res = buildRxSummary([makeRxItem({ slots: [], days: null, prn: true })]);
    expect(res.summary400).toBe('Paracetamol 500mg tablet: SOS, after food');
  });

  it('11. renders slots + SOS + days for prn item with slots and days', () => {
    const res = buildRxSummary([makeRxItem({ slots: ['M', 'N'], days: 3, prn: true })]);
    expect(res.summary400).toBe('Paracetamol 500mg tablet: M-N SOS, after food, 3d');
  });

  it('12. renders slots + SOS when prn=true, slots non-empty, days=null', () => {
    const res = buildRxSummary([makeRxItem({ slots: ['N'], days: null, prn: true })]);
    expect(res.summary400).toBe('Paracetamol 500mg tablet: N, after food, SOS');
  });

  it('13. renders OD when slots empty and prn=false', () => {
    const res = buildRxSummary([makeRxItem({ slots: [], prn: false, days: 7 })]);
    expect(res.summary400).toBe('Paracetamol 500mg tablet: OD, after food, 7d');
  });

  it('14. formats all four food relations in stage 0', () => {
    expect(buildRxSummary([makeRxItem({ food: 'after' })]).summary400).toContain('after food');
    expect(buildRxSummary([makeRxItem({ food: 'before' })]).summary400).toContain('before food');
    expect(buildRxSummary([makeRxItem({ food: 'with' })]).summary400).toContain('with food');
    expect(buildRxSummary([makeRxItem({ food: 'empty' })]).summary400).toContain('empty stomach');
  });

  it('15. includes note in stage 0 when total <= 400 chars', () => {
    const res = buildRxSummary([makeRxItem({ note: 'if fever > 100F' })]);
    expect(res.summary400).toBe('Paracetamol 500mg tablet: M-N, after food, 5d (if fever > 100F)');
  });

  it('16. handles 6-item Rx cleanly under 400 chars', () => {
    const sixItems: RxItem[] = [
      makeRxItem({ idx: 0, drugName: 'Paracetamol', strength: '500mg', form: 'tablet', slots: ['M', 'N'], food: 'after', days: 5 }),
      makeRxItem({ idx: 1, drugName: 'Amoxicillin', strength: '500mg', form: 'capsule', slots: ['M', 'A', 'N'], food: 'after', days: 5 }),
      makeRxItem({ idx: 2, drugName: 'Cetirizine', strength: '10mg', form: 'tablet', slots: ['N'], food: 'after', days: 5 }),
      makeRxItem({ idx: 3, drugName: 'Pantoprazole', strength: '40mg', form: 'tablet', slots: ['M'], food: 'before', days: 7 }),
      makeRxItem({ idx: 4, drugName: 'Ondansetron', strength: '4mg', form: 'tablet', slots: [], food: 'before', days: null, prn: true }),
      makeRxItem({ idx: 5, drugName: 'Azithromycin', strength: '500mg', form: 'tablet', slots: ['M'], food: 'after', days: 3 }),
    ];
    const res = buildRxSummary(sixItems);
    expect(res.summary400.length).toBeLessThanOrEqual(RX_SUMMARY_MAX_CHARS);
    expect(res.summary400).toContain('Paracetamol');
    expect(res.summary400).toContain('Azithromycin');
  });

  it('17. stage 1 abbreviates forms, food, mg spacing, and note words when stage 0 > 400 chars', () => {
    const items: RxItem[] = Array.from({ length: 6 }, (_, idx) =>
      makeRxItem({
        idx,
        drugName: `MedicationName${idx + 1}`,
        strength: '500 mg',
        form: idx % 2 === 0 ? 'tablet' : 'capsule',
        slots: ['M', 'A', 'N'],
        food: 'empty',
        days: 5,
        note: 'morning and afternoon for 5 days',
      })
    );
    // Stage 0 > 400 chars, Stage 1 abbreviations bring it <= 400 or Stage 2 drops notes
    const res = buildRxSummary(items);
    expect(res.summary400.length).toBeLessThanOrEqual(RX_SUMMARY_MAX_CHARS);
    expect(res.summary400).toContain('500mg');
    expect(res.summary400).toMatch(/\b(?:tab|cap)\b/);
  });

  it('18. stage 1 keeps abbreviated notes when stage 1 fits <= 400 chars', () => {
    const items: RxItem[] = Array.from({ length: 6 }, (_, idx) =>
      makeRxItem({
        idx,
        drugName: `Med${idx + 1}`,
        strength: '500 mg',
        form: 'tablet',
        slots: ['M', 'N'],
        food: 'empty',
        days: 5,
        note: 'morning tablet for 3 days',
      })
    );
    const res = buildRxSummary(items);
    expect(res.summary400.length).toBeLessThanOrEqual(RX_SUMMARY_MAX_CHARS);
    expect(res.summary400).toContain('morn tab for 3d');
    expect(res.summary400).toContain('empty');
  });

  it('19. stage 2 drops notes when abbreviated notes still exceed 400 chars', () => {
    const items: RxItem[] = Array.from({ length: 6 }, (_, idx) =>
      makeRxItem({
        idx,
        drugName: `CefiximeCombo${idx + 1}`,
        strength: '200mg',
        form: 'tablet',
        slots: ['M', 'N'],
        food: 'after',
        days: 5,
        note: 'take strictly with plenty of warm water after meals',
      })
    );
    const res = buildRxSummary(items);
    expect(res.summary400.length).toBeLessThanOrEqual(RX_SUMMARY_MAX_CHARS);
    expect(res.summary400).not.toContain('plenty');
    expect(res.summary400).toContain('CefiximeCombo6');
  });

  it('20. stage 3 keeps first N complete items + "+k more (see record)" for 10+ items', () => {
    const items: RxItem[] = Array.from({ length: 12 }, (_, idx) =>
      makeRxItem({
        idx,
        drugName: `SyntheticMedicationTitle${idx + 1}`,
        strength: '500mg',
        form: 'tablet',
        slots: ['M', 'A', 'N'],
        food: 'after',
        days: 5,
      })
    );
    const res = buildRxSummary(items);
    expect(res.summary400.length).toBeLessThanOrEqual(RX_SUMMARY_MAX_CHARS);
    expect(res.summary400).toMatch(/\+\d+ more \(see record\)$/);
    expect(res.summary400).toContain('SyntheticMedicationTitle1 500mg tab: M-A-N, after, 5d');
  });

  it('21. never drops drug, strength, frequency, or duration of kept items in stage 3', () => {
    const items: RxItem[] = Array.from({ length: 9 }, (_, idx) =>
      makeRxItem({
        idx,
        drugName: `LongGenericCompound${idx + 1}`,
        strength: `${100 + idx * 50}mg`,
        form: 'capsule',
        slots: ['M', 'N'],
        food: 'before',
        days: 7,
      })
    );
    const res = buildRxSummary(items);
    expect(res.summary400.length).toBeLessThanOrEqual(RX_SUMMARY_MAX_CHARS);
    const keptParts = res.summary400.split('; ').filter((part) => !part.startsWith('+'));
    expect(keptParts.length).toBeGreaterThanOrEqual(4);
    for (const [idx, part] of keptParts.entries()) {
      expect(part).toContain(`LongGenericCompound${idx + 1}`);
      expect(part).toContain(`${100 + idx * 50}mg`);
      expect(part).toContain('M-N');
      expect(part).toContain('7d');
    }
  });

  it('22. abbreviates all 12 MedForms cleanly when stage 1 activates', () => {
    const forms: RxItem['form'][] = [
      'tablet',
      'capsule',
      'syrup',
      'suspension',
      'drops',
      'inhaler',
      'ointment',
      'cream',
      'gel',
      'injection',
      'sachet',
      'spray',
    ];
    const items = forms.map((form, idx) =>
      makeRxItem({ idx, drugName: `Drug${idx}`, strength: '10mg', form, slots: ['M'], days: 3 })
    );
    const res = buildRxSummary(items);
    expect(res.summary400.length).toBeLessThanOrEqual(RX_SUMMARY_MAX_CHARS);
    expect(res.summary400).toContain('tab');
    expect(res.summary400).toContain('cap');
    expect(res.summary400).toContain('syp');
  });

  it('23. handles single absurdly long drug name without exceeding 400 chars', () => {
    const res = buildRxSummary([makeRxItem({ drugName: 'A'.repeat(450) })]);
    expect(res.summary400.length).toBeLessThanOrEqual(RX_SUMMARY_MAX_CHARS);
  });

  it('24. formats half-dose (0.5) dosePerIntake cleanly', () => {
    const res = buildRxSummary([makeRxItem({ dosePerIntake: 0.5, slots: ['N'] })]);
    expect(res.summary400).toBe('Paracetamol 500mg tablet: 0.5x N, after food, 5d');
  });

  it('25. stays deterministic across repeated invocations', () => {
    const items = [makeRxItem(), makeRxItem({ idx: 1, drugName: 'Cetirizine', strength: '10mg', slots: ['N'] })];
    expect(buildRxSummary(items, dict)).toEqual(buildRxSummary(items, dict));
  });
});

describe('translation-check tests (>=20 cases)', () => {
  const sampleEntries: DrugMatcherEntry[] = [
    {
      drugId: 'SYN_MED_001',
      genericName: 'Paracetamol',
      brandAliases: ['Crocin', 'Dolo'],
      devanagariAliases: ['पॅरासिटामॉल', 'क्रोसिन', 'डोलो'],
    },
    {
      drugId: 'SYN_MED_002',
      genericName: 'Amoxicillin',
      brandAliases: ['Mox'],
      devanagariAliases: ['अमॉक्सिसिलिन'],
    },
    {
      drugId: 'SYN_MED_003',
      genericName: 'Metformin',
      brandAliases: ['Glycomet'],
      devanagariAliases: ['मेटफॉर्मिन'],
    },
  ];

  it('01. returns ready when numbers and drugs match cleanly', () => {
    const res = verifyTranslationEntities({
      sourceText: 'दोन दिवसांपासून ताप आहे, Paracetamol ५०० mg घेतली.',
      translatedText: 'Fever for 2 days, took Paracetamol 500 mg.',
      drugMatcher: sampleEntries,
    });
    expect(res.status).toBe('ready');
    expect(res.ok).toBe(true);
    expect(res.reasons).toEqual([]);
    expect(res.sourceNumbers).toEqual([2, 500]);
    expect(res.translatedNumbers).toEqual([2, 500]);
    expect(res.sourceDrugs).toEqual(['Paracetamol']);
  });

  it('02. matches Devanagari digits in Marathi against ASCII digits in English', () => {
    const res = verifyTranslationEntities({
      sourceText: 'मला ३ दिवसांपासून १०२ ताप आहे.',
      translatedText: 'I have had 102 fever for 3 days.',
    });
    expect(res.status).toBe('ready');
  });

  it('03. matches Marathi number words against English digits', () => {
    const res = verifyTranslationEntities({
      sourceText: 'पाच दिवसांपासून खोकला आहे.',
      translatedText: 'Cough for 5 days.',
    });
    expect(res.status).toBe('ready');
    expect(res.sourceNumbers).toEqual([5]);
  });

  it('04. matches Hindi number words against English number words', () => {
    const res = verifyTranslationEntities({
      sourceText: 'चार दिन से सिरदर्द है।',
      translatedText: 'Headache for four days.',
    });
    expect(res.status).toBe('ready');
  });

  it('05. flags unavailable_mismatch when a number is dropped in translation', () => {
    const res = verifyTranslationEntities({
      sourceText: '३ दिवसांपासून ताप आहे.',
      translatedText: 'Fever for a few days.',
    });
    expect(res.status).toBe('unavailable_mismatch');
    expect(res.reasons).toContain('NUMBER_MISSING_IN_TRANSLATION: 3');
  });

  it('06. flags unavailable_mismatch when a number is hallucinated in translation', () => {
    const res = verifyTranslationEntities({
      sourceText: 'मला ताप आहे.',
      translatedText: 'Fever for 5 days.',
    });
    expect(res.status).toBe('unavailable_mismatch');
    expect(res.reasons).toContain('NUMBER_ADDED_IN_TRANSLATION: 5');
  });

  it('07. flags unavailable_mismatch when a number is altered (2 -> 3)', () => {
    const res = verifyTranslationEntities({
      sourceText: '२ दिवसांपासून ताप आहे.',
      translatedText: 'Fever for 3 days.',
    });
    expect(res.status).toBe('unavailable_mismatch');
    expect(res.reasons).toEqual([
      'NUMBER_MISSING_IN_TRANSLATION: 2',
      'NUMBER_ADDED_IN_TRANSLATION: 3',
    ]);
  });

  it('08. flags unavailable_mismatch when strength number changes (500 -> 650)', () => {
    const res = verifyTranslationEntities({
      sourceText: 'Paracetamol 500mg घेतली.',
      translatedText: 'Took Paracetamol 650mg.',
      drugMatcher: sampleEntries,
    });
    expect(res.status).toBe('unavailable_mismatch');
    expect(res.reasons).toContain('NUMBER_MISSING_IN_TRANSLATION: 500');
    expect(res.reasons).toContain('NUMBER_ADDED_IN_TRANSLATION: 650');
  });

  it('09. matches decimal numbers accurately', () => {
    const res = verifyTranslationEntities({
      sourceText: 'ताप १०१.४ आहे.',
      translatedText: 'Temperature is 101.4.',
    });
    expect(res.status).toBe('ready');
    expect(res.sourceNumbers).toEqual([101.4]);
  });

  it('10. does not mistake Marathi adverb एकदम for number 1', () => {
    const res = verifyTranslationEntities({
      sourceText: 'एकदम चक्कर आली.',
      translatedText: 'Felt dizzy suddenly.',
    });
    expect(res.status).toBe('ready');
    expect(res.sourceNumbers).toEqual([]);
  });

  it('11. does not mistake English "a" or "someone" for number 1', () => {
    const res = verifyTranslationEntities({
      sourceText: 'मला सर्दी आहे.',
      translatedText: 'I have a cold and someone saw me.',
    });
    expect(res.status).toBe('ready');
    expect(res.translatedNumbers).toEqual([]);
  });

  it('12. matches Devanagari drug alias with Marathi suffix against English generic name', () => {
    const res = verifyTranslationEntities({
      sourceText: 'पॅरासिटामॉलची गोळी घेतली.',
      translatedText: 'Took a Paracetamol tablet.',
      drugMatcher: sampleEntries,
    });
    expect(res.status).toBe('ready');
    expect(res.sourceDrugs).toEqual(['Paracetamol']);
    expect(res.translatedDrugs).toEqual(['Paracetamol']);
  });

  it('13. matches brand alias in source against generic name in translation', () => {
    const res = verifyTranslationEntities({
      sourceText: 'डोलो 650 घेतली.',
      translatedText: 'Took Paracetamol 650.',
      drugMatcher: sampleEntries,
    });
    expect(res.status).toBe('ready');
  });

  it('14. flags unavailable_mismatch when drug is dropped in translation', () => {
    const res = verifyTranslationEntities({
      sourceText: 'मला Amoxicillin ची ॲलर्जी आहे.',
      translatedText: 'I have a medicine allergy.',
      drugMatcher: sampleEntries,
    });
    expect(res.status).toBe('unavailable_mismatch');
    expect(res.reasons).toContain('DRUG_MISSING_IN_TRANSLATION: Amoxicillin');
  });

  it('15. flags unavailable_mismatch when a drug is hallucinated in translation', () => {
    const res = verifyTranslationEntities({
      sourceText: 'मला ताप आणि खोकला आहे.',
      translatedText: 'Fever and cough, taking Metformin.',
      drugMatcher: sampleEntries,
    });
    expect(res.status).toBe('unavailable_mismatch');
    expect(res.reasons).toContain('DRUG_ADDED_IN_TRANSLATION: Metformin');
  });

  it('16. flags unavailable_mismatch when drug is swapped (Amoxicillin -> Paracetamol)', () => {
    const res = verifyTranslationEntities({
      sourceText: 'मला अमॉक्सिसिलिनची ॲलर्जी आहे.',
      translatedText: 'Allergic to Paracetamol.',
      drugMatcher: sampleEntries,
    });
    expect(res.status).toBe('unavailable_mismatch');
    expect(res.reasons).toEqual([
      'DRUG_MISSING_IN_TRANSLATION: Amoxicillin',
      'DRUG_ADDED_IN_TRANSLATION: Paracetamol',
    ]);
  });

  it('17. supports custom callback drugMatcher returning strings', () => {
    const res = verifyTranslationEntities({
      sourceText: 'Crocin घेतली.',
      translatedText: 'Took crocin.',
      drugMatcher: (text) => (/crocin/i.test(text) ? ['Crocin'] : []),
    });
    expect(res.status).toBe('ready');
  });

  it('18. supports object { extractDrugs } drugMatcher returning DrugMatchResult', () => {
    const res = verifyTranslationEntities({
      sourceText: 'मेटफॉर्मिन चालू आहे.',
      translatedText: 'Metformin is ongoing.',
      drugMatcher: {
        extractDrugs: (text) =>
          /मेटफॉर्मिन|metformin/i.test(text)
            ? [{ drugId: 'SYN_MED_003', canonicalName: 'Metformin' }]
            : [],
      },
    });
    expect(res.status).toBe('ready');
  });

  it('19. flags EMPTY_TRANSLATION when translatedText is blank for non-empty source', () => {
    const res = verifyTranslationEntities({
      sourceText: 'मला ताप आहे.',
      translatedText: '   ',
    });
    expect(res.status).toBe('unavailable_mismatch');
    expect(res.reasons).toContain('EMPTY_TRANSLATION');
  });

  it('20. handles multiple drugs and multiple numbers matching cleanly', () => {
    const res = verifyTranslationEntities({
      sourceText: '१० दिवसांपासून Metformin 500mg आणि २ दिवस Paracetamol घेतली.',
      translatedText: 'Taking Metformin 500mg for 10 days and Paracetamol for 2 days.',
      drugMatcher: sampleEntries,
    });
    expect(res.status).toBe('ready');
    expect(res.sourceNumbers).toEqual([2, 10, 500]);
    expect(res.sourceDrugs).toEqual(['Metformin', 'Paracetamol']);
  });

  it('21. extractEntityNumbers handles all Marathi/Hindi/English 1..15, 20, 30 words', () => {
    expect(extractEntityNumbers('एक बारा पंधरा वीस तीस')).toEqual([1, 12, 15, 20, 30]);
    expect(extractEntityNumbers('eleven twelve fifteen twenty thirty')).toEqual([11, 12, 15, 20, 30]);
  });
});
