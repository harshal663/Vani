// purpose: Deterministic Playwright patient smoke spec covering consent, Mock STT, chip confirm/edit/retry, WS care plan, and 3-med teach-back escalation.
import { test, expect } from '@playwright/test';
import type { Env } from '../../backend/workers/api/src/middleware/context.js';
import { app } from '../../backend/workers/api/src/index.js';
import {
  assertLoopBound,
  attachInProcessWorkerRoutes,
  createInProcessWorkerEnv,
  createWorkerSession,
  loginDemoDoctor,
  readWavFixture,
  startSmokeServers,
  type SmokeAppServers,
} from './e2e-harness.js';

let servers: SmokeAppServers;
let workerEnv: Env;

test.beforeAll(async () => {
  servers = await startSmokeServers({ needPatient: true, needDoctor: false });
  workerEnv = createInProcessWorkerEnv([new URL(servers.patientBaseUrl).origin]);
});

test.afterAll(async () => {
  servers?.stop();
});

test('Patient smoke flow: consent -> Mock STT & tap/chip confirm/edit/retry -> WS care plan (3 meds) -> 3-med teach-back with escalation', async ({
  browser,
}) => {
  const doctorAuth = await loginDemoDoctor(workerEnv);
  const createdSession = await createWorkerSession(workerEnv, doctorAuth.token, 'Meera Deshmukh', 'mr-IN');
  const wavBytes = Array.from(readWavFixture('valid-16k-mono-pcm16.wav'));

  const patientContext = await browser.newContext();
  await attachInProcessWorkerRoutes(patientContext, workerEnv);
  const patientPage = await patientContext.newPage();

  try {
    // 1. Consent screen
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
    const consentRes = await consentPromise;
    expect(consentRes.status()).toBe(200);

    // 2. Verify Mock STT endpoint streams valid 16k PCM16 WAV cleanly, then complete tap/chip intake
    await expect(patientPage.getByTestId('intake-screen')).toBeVisible({ timeout: 10_000 });
    const sttPayload = await patientPage.evaluate(
      async ({ sessionId, patientToken, audioBytes }) => {
        const res = await fetch(`http://127.0.0.1:8787/v1/sessions/${sessionId}/stt?purpose=intake`, {
          method: 'POST',
          headers: {
            'Content-Type': 'audio/wav',
            'X-Session-Token': patientToken,
          },
          body: new Uint8Array(audioBytes),
        });
        if (!res.ok) {
          throw new Error(`Mock STT failed (${res.status}): ${await res.text()}`);
        }
        return (await res.json()) as { text: string; normalizedText?: string; langDetected?: string };
      },
      {
        sessionId: createdSession.sessionId,
        patientToken: createdSession.patientToken,
        audioBytes: wavBytes,
      }
    );
    expect((sttPayload.normalizedText ?? sttPayload.text).trim().length).toBeGreaterThan(0);

    const tapCard = patientPage.getByTestId('tap-fallback-card');
    if (!(await tapCard.isVisible())) {
      await patientPage.getByTestId('tap-fallback-toggle').click();
    }
    await patientPage.getByTestId('symptom-opt-fever').click();
    await patientPage.getByTestId('duration-chip-1').click();

    const firstRefinePromise = patientPage.waitForResponse(
      (res) =>
        res.url().includes(`/v1/sessions/${createdSession.sessionId}/intake/refine`) &&
        res.request().method() === 'POST',
      { timeout: 10_000 }
    );
    await patientPage.getByTestId('tap-fallback-submit').click();
    const firstRefineRes = await firstRefinePromise;
    expect(firstRefineRes.status()).toBe(200);

    // 3. Chip confirm -> apply 1 edit -> reject once (retry <= 2) -> re-submit & approve
    await expect(patientPage.getByTestId('intake-confirm-screen')).toBeVisible({ timeout: 10_000 });
    await expect(patientPage.getByTestId('chip-confirm-card')).toBeVisible({ timeout: 10_000 });
    await patientPage.getByTestId('duration-preset-2').click();

    const rejectPromise = patientPage.waitForResponse(
      (res) =>
        res.url().includes(`/v1/sessions/${createdSession.sessionId}/intake/confirm`) &&
        res.request().method() === 'POST',
      { timeout: 10_000 }
    );
    await patientPage.getByTestId('retry-record-btn').click();
    const rejectRes = await rejectPromise;
    expect(rejectRes.status()).toBe(200);
    const rejectJson = (await rejectRes.json()) as { retries: number };
    assertLoopBound(rejectJson.retries, 3, 'patient-intake-retry');
    expect(rejectJson.retries).toBeLessThanOrEqual(2);

    await expect(patientPage.getByTestId('intake-screen')).toBeVisible({ timeout: 10_000 });
    if (!(await tapCard.isVisible())) {
      await patientPage.getByTestId('tap-fallback-toggle').click();
    }
    const coughOpt = patientPage.getByTestId('symptom-opt-cough');
    if ((await coughOpt.getAttribute('aria-pressed')) !== 'true') {
      await coughOpt.click();
    }
    await expect(patientPage.getByTestId('tap-fallback-submit')).toBeEnabled();

    const secondRefinePromise = patientPage.waitForResponse(
      (res) =>
        res.url().includes(`/v1/sessions/${createdSession.sessionId}/intake/refine`) &&
        res.request().method() === 'POST',
      { timeout: 10_000 }
    );
    await patientPage.getByTestId('tap-fallback-submit').click();
    const secondRefineRes = await secondRefinePromise;
    expect(secondRefineRes.status()).toBe(200);

    await expect(patientPage.getByTestId('chip-confirm-card')).toBeVisible({ timeout: 10_000 });
    await patientPage.getByTestId('duration-preset-2').click();
    await patientPage.locator('[data-testid^="symptom-preset-"]:not([disabled])').first().click();

    const approvePromise = patientPage.waitForResponse(
      (res) =>
        res.url().includes(`/v1/sessions/${createdSession.sessionId}/intake/confirm`) &&
        res.request().method() === 'POST',
      { timeout: 10_000 }
    );
    await patientPage.getByTestId('confirm-approve-btn').click();
    const approveRes = await approvePromise;
    expect(approveRes.status()).toBe(200);

    // 4. Waiting screen -> Doctor locks 3 medicines via API -> Patient receives care plan via WS
    await expect(patientPage.getByTestId('waiting-screen')).toBeVisible({ timeout: 10_000 });

    const lockRes = await app.fetch(
      new Request(`http://127.0.0.1:8787/v1/sessions/${createdSession.sessionId}/rx/lock`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${doctorAuth.token}`,
          'Idempotency-Key': `patient-smoke-lock-${createdSession.sessionId}`,
        },
        body: JSON.stringify({
          triggerSource: 'tap',
          acknowledgedWarnings: [],
          items: [
            {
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
            },
            {
              idx: 1,
              drugId: 'SYN_MED_004',
              drugName: 'Cetirizine',
              strength: '10mg',
              form: 'tablet',
              dosePerIntake: 1,
              slots: ['N'],
              food: 'after',
              days: 5,
              prn: false,
              note: null,
            },
            {
              idx: 2,
              drugId: 'SYN_MED_003',
              drugName: 'Azithromycin',
              strength: '500mg',
              form: 'tablet',
              dosePerIntake: 1,
              slots: ['M'],
              food: 'after',
              days: 3,
              prn: false,
              note: null,
            },
          ],
        }),
      }),
      workerEnv
    );
    expect(lockRes.status).toBe(201);

    await expect(patientPage.getByTestId('care-plan-screen')).toBeVisible({ timeout: 10_000 });
    await expect(patientPage.getByTestId('medicine-plan-card')).toHaveCount(3);
    await expect(patientPage.getByTestId('audio-coming-later-badge')).toBeVisible();

    // 5. Teach-back for 3 medicines guarded by assertLoopBound
    await patientPage.getByTestId('start-teachback-btn').click();
    await expect(patientPage.getByTestId('teachback-screen')).toBeVisible({ timeout: 10_000 });

    const totalMeds = 3;
    for (let itemIdx = 0; itemIdx < totalMeds; itemIdx += 1) {
      assertLoopBound(itemIdx, totalMeds, 'patient-teachback');
      const tbTapCard = patientPage.getByTestId('teachback-tap-card');
      if (!(await tbTapCard.isVisible())) {
        await patientPage.getByTestId('teachback-tap-toggle').click();
      }

      if (itemIdx === 0) {
        // Med 1 (Paracetamol M+N after): pass directly
        await patientPage.getByTestId('teachback-slot-M').click();
        await patientPage.getByTestId('teachback-slot-N').click();
        await patientPage.getByTestId('teachback-food-after').click();
        await patientPage.getByTestId('teachback-submit-btn').click();
        await expect(patientPage.getByTestId('teachback-pass-banner')).toBeVisible({ timeout: 5_000 });
        await patientPage.getByTestId('teachback-next-btn').click();
      } else if (itemIdx === 1) {
        // Med 2 (Cetirizine N after): wrong answer -> retry banner -> right answer -> pass banner
        await patientPage.getByTestId('teachback-slot-M').click();
        await patientPage.getByTestId('teachback-food-before').click();
        await patientPage.getByTestId('teachback-submit-btn').click();
        await expect(patientPage.getByTestId('teachback-retry-banner')).toBeVisible({ timeout: 5_000 });

        await patientPage.getByTestId('teachback-slot-N').click();
        await patientPage.getByTestId('teachback-food-after').click();
        await patientPage.getByTestId('teachback-submit-btn').click();
        await expect(patientPage.getByTestId('teachback-pass-banner')).toBeVisible({ timeout: 5_000 });
        await patientPage.getByTestId('teachback-next-btn').click();
      } else {
        // Med 3 (Azithromycin M after): wrong twice -> retry banner -> needs_human banner -> next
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

    await expect(patientPage.getByTestId('teachback-summary-screen')).toBeVisible({ timeout: 10_000 });
    await expect(patientPage.getByTestId('teachback-escalation-card')).toBeVisible({ timeout: 5_000 });
  } finally {
    await patientContext.close();
  }
});
