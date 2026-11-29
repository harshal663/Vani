// purpose: Deterministic Playwright two-context doctor smoke spec covering live confirming, urgent/pending brief, audited original, dictation, Vani edit, voice lock guard, manual lock, and teach-back follow-up.
import { test, expect } from '@playwright/test';
import type { Env } from '../../backend/workers/api/src/middleware/context.js';
import {
  assertLoopBound,
  attachInProcessWorkerRoutes,
  createInProcessWorkerEnv,
  startSmokeServers,
  type SmokeAppServers,
} from './e2e-harness.js';

let servers: SmokeAppServers;
let workerEnv: Env;

test.beforeAll(async () => {
  servers = await startSmokeServers({ needPatient: true, needDoctor: true });
  workerEnv = createInProcessWorkerEnv(
    [new URL(servers.patientBaseUrl).origin, new URL(servers.doctorBaseUrl).origin],
    { translateProvider: 'pending' }
  );
});

test.afterAll(async () => {
  servers?.stop();
});

test('Doctor smoke flow: login -> live confirming -> urgent & translation-pending brief -> audited original -> 3 meds & Vani edit -> voice lock blocked -> manual lock -> teach-back needs_human', async ({
  browser,
}) => {
  const doctorContext = await browser.newContext();
  const patientContext = await browser.newContext();
  await attachInProcessWorkerRoutes(doctorContext, workerEnv);
  await attachInProcessWorkerRoutes(patientContext, workerEnv);

  const doctorPage = await doctorContext.newPage();
  const patientPage = await patientContext.newPage();

  try {
    // 1. Doctor login -> Queue -> Create session for pt-meera -> Open consultation
    await doctorPage.goto(`${servers.doctorBaseUrl}/login`);
    await doctorPage.getByTestId('login-clinic-id').fill('clinic_demo_pune');
    await doctorPage.getByTestId('login-passcode').fill('vani-demo-2026');
    await doctorPage.getByTestId('login-submit').click();
    await expect(doctorPage.getByTestId('patient-queue')).toBeVisible({ timeout: 10_000 });

    const createdSession = await doctorPage.evaluate(async () => {
      const authRaw = window.localStorage.getItem('vani.doctor.auth.v1');
      const auth = authRaw ? (JSON.parse(authRaw) as { token: string }) : null;
      if (!auth?.token) throw new Error('Missing doctor auth token in localStorage');
      const res = await fetch('http://127.0.0.1:8787/v1/sessions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({ patientLabel: 'Meera Deshmukh', lang: 'mr-IN' }),
      });
      if (!res.ok) throw new Error(`Create session failed: ${res.status}`);
      const session = (await res.json()) as {
        sessionId: string;
        patientToken: string;
        patientUrl: string;
        qrPayload: string;
        expiresAt: number;
      };
      const existingMapRaw = window.localStorage.getItem('vani.doctor.sessionMap.v1');
      const existingMap = existingMapRaw ? (JSON.parse(existingMapRaw) as Record<string, unknown>) : {};
      existingMap['pt-meera'] = session;
      window.localStorage.setItem('vani.doctor.sessionMap.v1', JSON.stringify(existingMap));
      return session;
    });

    await doctorPage.goto(`${servers.doctorBaseUrl}/patient/pt-meera`);
    await expect(doctorPage.getByTestId('dictation-textarea')).toBeVisible({ timeout: 10_000 });

    // 2. Patient consents and submits urgent intake -> Doctor sees "patient is confirming"
    await patientPage.goto(
      `${servers.patientBaseUrl}/s/${encodeURIComponent(createdSession.patientToken)}?s=${encodeURIComponent(createdSession.sessionId)}`
    );
    await expect(patientPage.getByTestId('consent-screen')).toBeVisible({ timeout: 10_000 });

    const consentPromise = patientPage.waitForResponse(
      (res) =>
        res.url().includes(`/v1/sessions/${createdSession.sessionId}/consent`) &&
        res.request().method() === 'POST',
      { timeout: 10_000 }
    );
    await patientPage.getByTestId('consent-accept-btn').click();
    expect((await consentPromise).status()).toBe(200);

    await expect(patientPage.getByTestId('intake-screen')).toBeVisible({ timeout: 10_000 });

    // Refine with urgent symptom ("छातीत दुखत आहे") so urgent-flags-callout is exercised deterministically
    await patientPage.evaluate(
      async ({ sessionId, patientToken }) => {
        const res = await fetch(`http://127.0.0.1:8787/v1/sessions/${sessionId}/intake/refine`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Session-Token': patientToken,
          },
          body: JSON.stringify({
            transcript: 'मला दोन दिवसांपासून ताप आहे आणि छातीत दुखत आहे.',
            followupAnswers: { fever: 'yes', duration: '२ दिवस' },
            languageHint: 'mr',
            usedTapFallback: false,
          }),
        });
        if (!res.ok) {
          throw new Error(`Intake refine failed (${res.status}): ${await res.text()}`);
        }
      },
      { sessionId: createdSession.sessionId, patientToken: createdSession.patientToken }
    );
    await patientPage.reload();

    await expect(patientPage.getByTestId('chip-confirm-card')).toBeVisible({ timeout: 10_000 });
    await expect(doctorPage.getByTestId('patient-confirming-indicator')).toBeVisible({ timeout: 10_000 });

    // 3. Patient edits & approves -> Doctor sees brief badge, urgent callout first, translation pending, audited original
    await patientPage.getByTestId('duration-preset-2').click();
    const confirmPromise = patientPage.waitForResponse(
      (res) =>
        res.url().includes(`/v1/sessions/${createdSession.sessionId}/intake/confirm`) &&
        res.request().method() === 'POST',
      { timeout: 10_000 }
    );
    await patientPage.getByTestId('confirm-approve-btn').click();
    expect((await confirmPromise).status()).toBe(200);

    await expect(patientPage.getByTestId('waiting-screen')).toBeVisible({ timeout: 10_000 });
    await expect(doctorPage.getByTestId('brief-delivery-badge')).toBeVisible({ timeout: 10_000 });
    await expect(doctorPage.getByTestId('urgent-flags-callout')).toBeVisible({ timeout: 5_000 });
    await expect(doctorPage.getByTestId('translation-pending-badge')).toBeVisible({ timeout: 5_000 });

    const originalPromise = doctorPage.waitForResponse(
      (res) =>
        res.url().includes(`/v1/sessions/${createdSession.sessionId}/intake/original`) &&
        res.request().method() === 'GET',
      { timeout: 10_000 }
    );
    await doctorPage.getByTestId('show-original-button').click();
    expect((await originalPromise).status()).toBe(200);
    await expect(doctorPage.getByTestId('original-transcript-panel')).toBeVisible({ timeout: 5_000 });

    // 4. Doctor dictates 3 medicines (1 incomplete -> validation-red-flag & lock disabled -> complete -> Cross-Check Passed)
    const textarea = doctorPage.getByTestId('dictation-textarea');
    await textarea.fill(
      'Paracetamol 500mg BD after food 5 days, Cetirizine 10mg HS after food 5 days, Azithromycin 500mg'
    );
    await expect(doctorPage.getByTestId('validation-red-flag')).toBeVisible({ timeout: 5_000 });
    await expect(doctorPage.getByTestId('manual-lock-button')).toBeDisabled();

    await textarea.fill(
      'Paracetamol 500mg BD after food 5 days, Cetirizine 10mg HS after food 5 days, Azithromycin 500mg OD after food 3 days'
    );
    await expect(doctorPage.getByText('Cross-Check Passed')).toBeVisible({ timeout: 5_000 });
    await expect(doctorPage.getByTestId('manual-lock-button')).toBeEnabled();

    // 5. Spoken edit ("Vani, change paracetamol to 3 days") -> diff chip & undo button visible
    await textarea.fill('Vani, change paracetamol to 3 days');
    await expect(doctorPage.getByTestId('spoken-edit-diff-chip')).toBeVisible({ timeout: 5_000 });
    await expect(doctorPage.getByTestId('spoken-edit-undo-btn')).toBeVisible({ timeout: 5_000 });

    // 6. Voice lock prohibited ("Vani, lock prescription") -> alert shown & Rx stays unlocked
    await textarea.fill('Vani, lock prescription');
    await expect(doctorPage.getByTestId('voice-lock-prohibited-alert')).toBeVisible({ timeout: 5_000 });
    await expect(doctorPage.getByTestId('locked-summary-400')).toBeHidden();

    // 7. Manual lock -> locked-summary-400 visible with <= 400 chars
    const lockPromise = doctorPage.waitForResponse(
      (res) =>
        res.url().includes(`/v1/sessions/${createdSession.sessionId}/rx/lock`) &&
        res.request().method() === 'POST',
      { timeout: 10_000 }
    );
    await doctorPage.getByTestId('manual-lock-button').click();
    const lockRes = await lockPromise;
    expect(lockRes.status()).toBe(201);
    const lockJson = (await lockRes.json()) as { summary400?: string };
    expect((lockJson.summary400 ?? '').length).toBeGreaterThan(0);
    expect((lockJson.summary400 ?? '').length).toBeLessThanOrEqual(400);

    const summaryCard = doctorPage.getByTestId('locked-summary-400');
    await expect(summaryCard).toBeVisible({ timeout: 5_000 });
    const renderedSummary = (await summaryCard.locator('p').last().innerText()).trim();
    expect(renderedSummary.length).toBeGreaterThan(0);
    expect(renderedSummary.length).toBeLessThanOrEqual(400);

    // 8. Patient receives locked plan -> completes 3-med teach-back with 1 needs_human -> Doctor sees teach-back panel & needs_human flag
    await expect(patientPage.getByTestId('care-plan-screen')).toBeVisible({ timeout: 10_000 });
    await expect(patientPage.getByTestId('medicine-plan-card')).toHaveCount(3);
    await patientPage.getByTestId('start-teachback-btn').click();
    await expect(patientPage.getByTestId('teachback-screen')).toBeVisible({ timeout: 10_000 });

    const totalMeds = 3;
    for (let itemIdx = 0; itemIdx < totalMeds; itemIdx += 1) {
      assertLoopBound(itemIdx, totalMeds, 'doctor-smoke-teachback');
      const tbTapCard = patientPage.getByTestId('teachback-tap-card');
      if (!(await tbTapCard.isVisible())) {
        await patientPage.getByTestId('teachback-tap-toggle').click();
      }
      if (itemIdx === 0) {
        // Paracetamol M+N after
        await patientPage.getByTestId('teachback-slot-M').click();
        await patientPage.getByTestId('teachback-slot-N').click();
        await patientPage.getByTestId('teachback-food-after').click();
        await patientPage.getByTestId('teachback-submit-btn').click();
        await expect(patientPage.getByTestId('teachback-pass-banner')).toBeVisible({ timeout: 5_000 });
        await patientPage.getByTestId('teachback-next-btn').click();
      } else if (itemIdx === 1) {
        // Cetirizine N after
        await patientPage.getByTestId('teachback-slot-N').click();
        await patientPage.getByTestId('teachback-food-after').click();
        await patientPage.getByTestId('teachback-submit-btn').click();
        await expect(patientPage.getByTestId('teachback-pass-banner')).toBeVisible({ timeout: 5_000 });
        await patientPage.getByTestId('teachback-next-btn').click();
      } else {
        // Azithromycin M after -> 2 wrong attempts -> needs_human
        await patientPage.getByTestId('teachback-slot-N').click();
        await patientPage.getByTestId('teachback-food-before').click();
        await patientPage.getByTestId('teachback-submit-btn').click();
        await expect(patientPage.getByTestId('teachback-retry-banner')).toBeVisible({ timeout: 5_000 });

        await patientPage.getByTestId('teachback-slot-A').click();
        await patientPage.getByTestId('teachback-food-empty').click();
        await patientPage.getByTestId('teachback-submit-btn').click();
        await expect(patientPage.getByTestId('teachback-needs-human-banner')).toBeVisible({
          timeout: 5_000,
        });
        await patientPage.getByTestId('teachback-next-btn').click();
      }
    }

    await expect(doctorPage.getByTestId('doctor-teachback-panel')).toBeVisible({ timeout: 10_000 });
    await expect(doctorPage.getByTestId('doctor-teachback-needs-human')).toBeVisible({
      timeout: 5_000,
    });
  } finally {
    await patientContext.close();
    await doctorContext.close();
  }
});
