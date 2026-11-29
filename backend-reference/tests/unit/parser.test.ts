import { describe, expect, it } from 'vitest';
import { parsePrescription } from '@vani/parser';
import {
  detectVoiceApprovalCommand,
  ManualDictationSource,
  WisprFlowTextareaSource,
} from '@vani/dictation';
import { REVIEWED_PARSER_TEST_CASES, SEEDED_CRITICAL_ERROR_CASES } from '../fixtures/parser-cases.js';

describe('Prescription Parser — 60 Reviewed Cases', () => {
  it('contains at least 60 reviewed parser cases and 15 seeded critical error cases', () => {
    expect(REVIEWED_PARSER_TEST_CASES.length).toBeGreaterThanOrEqual(60);
    expect(SEEDED_CRITICAL_ERROR_CASES.length).toBeGreaterThanOrEqual(15);
  });

  for (const tc of REVIEWED_PARSER_TEST_CASES) {
    it(`${tc.id}: ${tc.description}`, () => {
      const result = parsePrescription(tc.input);
      expect(result.items.length).toBe(tc.expectedItemCount);
      expect(result.validationLevel).toBe(tc.expectedValidationLevel);

      const first = result.items[0];
      if (tc.expectedMedicineId !== undefined) {
        expect(first?.medicineId).toBe(tc.expectedMedicineId);
      }
      if (tc.expectedFrequency !== undefined) {
        expect(first?.frequency).toBe(tc.expectedFrequency);
      }
      if (tc.expectedFoodRelation !== undefined) {
        expect(first?.foodRelation).toBe(tc.expectedFoodRelation);
      }
      if (tc.expectedQuantity !== undefined) {
        expect(first?.prescribedQuantity).toBe(tc.expectedQuantity);
      }
      if (tc.expectedDurationValue !== undefined) {
        expect(first?.duration?.value).toBe(tc.expectedDurationValue);
      }
      if (tc.expectedDurationUnit !== undefined) {
        expect(first?.duration?.unit).toBe(tc.expectedDurationUnit);
      }
      if (tc.expectedIssueCode) {
        expect(result.validationIssues.some((i) => i.code === tc.expectedIssueCode)).toBe(true);
      }
    });
  }
});

describe('Prescription Parser — 15 Seeded Critical Error Cases', () => {
  for (const tc of SEEDED_CRITICAL_ERROR_CASES) {
    it(`${tc.id}: ${tc.description}`, () => {
      const result = parsePrescription(tc.input);
      expect(result.items.length).toBe(tc.expectedItemCount);
      expect(result.validationLevel).toBe('BLOCKING');
      expect(result.validationIssues.some((i) => i.severity === 'BLOCKING')).toBe(true);

      if (tc.expectedMedicineId !== undefined) {
        expect(result.items[0]?.medicineId).toBe(tc.expectedMedicineId);
      }
      if (tc.expectedIssueCode) {
        expect(result.validationIssues.some((i) => i.code === tc.expectedIssueCode)).toBe(true);
      }
    });
  }

  it('returns suggestions for misspelled unknown medicine without auto-substituting', () => {
    const result = parsePrescription('Tab Paracetamoll 500mg 1-0-1 after food 5 days');
    const item = result.items[0]!;
    expect(item.medicineId).toBeNull();
    expect(item.dictionarySuggestions.length).toBeGreaterThan(0);
    expect(item.dictionarySuggestions[0]?.displayName).toBe('Paracetamol');
    expect(result.validationLevel).toBe('BLOCKING');
  });

  it('never represents structural validity as proof of clinical safety', () => {
    const result = parsePrescription('Tab Paracetamol 500mg 1-0-1 after food 5 days');
    expect(result.validationLevel).toBe('STRUCTURALLY_VALID');
    expect(result.structuralSafetyDisclaimer.toLowerCase()).toContain('not proof of clinical safety');
  });
});

describe('DictationSource abstraction (Wispr Flow & Manual)', () => {
  it('captures Wispr Flow text inserted into a focused textarea without calling external APIs', () => {
    const listeners = new Map<string, Set<(event: unknown) => void>>();
    const mockTextarea = {
      value: '',
      focused: false,
      focus() {
        this.focused = true;
      },
      addEventListener(type: string, fn: (event: unknown) => void) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: (event: unknown) => void) {
        listeners.get(type)?.delete(fn);
      },
      dispatch(type: string) {
        for (const fn of listeners.get(type) ?? []) fn({});
      },
    };

    const source = new WisprFlowTextareaSource(mockTextarea);
    const events: string[] = [];
    source.subscribe((e) => events.push(e.text));

    source.start();
    expect(mockTextarea.focused).toBe(true);
    mockTextarea.value = 'Tab Paracetamol 500mg 1-0-1 after food 5 days';
    mockTextarea.dispatch('input');
    source.stop();

    expect(events[0]).toBe('Tab Paracetamol 500mg 1-0-1 after food 5 days');
    expect(source.kind).toBe('wispr_flow');
  });

  it('supports ManualDictationSource and detects prohibited voice approval commands', () => {
    const manual = new ManualDictationSource();
    let latest = '';
    manual.subscribe((e) => {
      latest = e.text;
    });
    manual.start();
    manual.setText('Tab Pantoprazole 40mg 1-0-0 empty stomach 7 days');
    expect(latest).toContain('Pantoprazole');

    expect(detectVoiceApprovalCommand('approve prescription now')).toBe(true);
    expect(detectVoiceApprovalCommand('Tab Paracetamol 500mg 1-0-1 after food 5 days')).toBe(false);
  });
});
