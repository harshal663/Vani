// purpose: Playwright negative test proving C4 assertLoopBound throws deterministically when loop bounds are exceeded.
import { expect, test } from '@playwright/test';
import { assertLoopBound } from './e2e-harness.js';

test('C4 assertLoopBound allows valid iterations and throws when bound is exceeded', () => {
  expect(() => assertLoopBound(0, 3, 'patient-teachback')).not.toThrow();
  expect(() => assertLoopBound(2, 3, 'patient-teachback')).not.toThrow();

  expect(() => assertLoopBound(3, 3, 'patient-teachback')).toThrow(
    'Loop bound exceeded in patient-teachback: iteration 3 >= max 3'
  );
  expect(() => assertLoopBound(5, 3, 'patient-teachback')).toThrow(
    'Loop bound exceeded in patient-teachback: iteration 5 >= max 3'
  );
  expect(() => assertLoopBound(-1, 3, 'patient-intake-retry')).toThrow(
    'Loop bound exceeded in patient-intake-retry: iteration -1 >= max 3'
  );
});
