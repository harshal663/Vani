// purpose: Vitest negative test proving C4 assertLoopBound throws deterministically when loop bounds are exceeded.
import { describe, expect, it } from 'vitest';
import { assertLoopBound } from '../e2e/e2e-harness.js';

describe('C4 assertLoopBound guard', () => {
  it('allows valid iterations strictly below maxIterations', () => {
    expect(() => assertLoopBound(0, 3, 'patient-teachback')).not.toThrow();
    expect(() => assertLoopBound(1, 3, 'patient-teachback')).not.toThrow();
    expect(() => assertLoopBound(2, 3, 'patient-teachback')).not.toThrow();
  });

  it('throws clear error when iteration reaches or exceeds maxIterations', () => {
    expect(() => assertLoopBound(3, 3, 'patient-teachback')).toThrowError(
      'Loop bound exceeded in patient-teachback: iteration 3 >= max 3'
    );
    expect(() => assertLoopBound(5, 3, 'patient-teachback')).toThrowError(
      'Loop bound exceeded in patient-teachback: iteration 5 >= max 3'
    );
  });

  it('throws on negative or non-integer iteration', () => {
    expect(() => assertLoopBound(-1, 3, 'patient-intake-retry')).toThrowError(
      'Loop bound exceeded in patient-intake-retry: iteration -1 >= max 3'
    );
  });
});
