// purpose: Throwaway Playwright repro script investigating B3 confirmation auto-read (C1), aria-live (C2), and rev/re-record freshness (C3).
import { chromium } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PATIENT_URL = 'http://127.0.0.1:3000';
const API_URL = 'http://127.0.0.1:8787';
const CLINIC_ID = 'clinic_demo_pune';

function readEnvPasscode() {
  if (process.env.CLINIC_DEV_PASSCODE) return process.env.CLINIC_DEV_PASSCODE.trim();
  const envPath = resolve(process.cwd(), '.env');
  if (existsSync(envPath)) {
    const lines = readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const m = /^CLINIC_DEV_PASSCODE=(.+)$/.exec(line.trim());
      if (m?.[1]) return m[1].trim().replace(/^["']|["']$/g, '');
    }
  }
  return 'vani-demo-2026';
}

async function createLiveSession(lang = 'mr-IN') {
  const passcode = readEnvPasscode();
  const loginRes = await fetch(`${API_URL}/v1/clinics/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clinicId: CLINIC_ID, passcode }),
  });
  if (!loginRes.ok) throw new Error(`Login failed: ${loginRes.status}`);
  const { token: doctorToken } = await loginRes.json();

  const sessRes = await fetch(`${API_URL}/v1/sessions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${doctorToken}`,
    },
    body: JSON.stringify({ patientLabel: 'B3 Debug Patient', lang }),
  });
  if (!sessRes.ok) throw new Error(`Session create failed: ${sessRes.status}`);
  return await sessRes.json();
}

async function installAudioSpies(context) {
  await context.addInitScript(() => {
    window.__b3Events = [];
    const getScreen = () => {
      const main = document.querySelector('main[data-testid]');
      return main ? main.getAttribute('data-testid') : 'unknown';
    };
    const getRefineState = () => ({
      hasSkeleton: Boolean(document.querySelector('[aria-busy="true"]')),
      hasChipCard: Boolean(document.querySelector('[data-testid="chip-confirm-card"]')),
      storyText: document.querySelector('[data-testid="refined-story-text"] .transcript-mr')?.textContent ?? null,
    });

    const origSpeak = window.speechSynthesis?.speak?.bind(window.speechSynthesis);
    if (origSpeak) {
      window.speechSynthesis.speak = function (utterance) {
        window.__b3Events.push({
          type: 'speechSynthesis.speak',
          ts: Date.now(),
          screen: getScreen(),
          refineState: getRefineState(),
          text: utterance?.text ?? '',
          lang: utterance?.lang ?? '',
        });
        // Prevent OS speech queue hang in headless Chrome while letting callbacks run cleanly
        try {
          utterance?.onstart?.(new Event('start'));
        } catch {}
        return origSpeak(utterance);
      };
    }

    const origCancel = window.speechSynthesis?.cancel?.bind(window.speechSynthesis);
    if (origCancel) {
      window.speechSynthesis.cancel = function () {
        window.__b3Events.push({
          type: 'speechSynthesis.cancel',
          ts: Date.now(),
          screen: getScreen(),
        });
        return origCancel();
      };
    }

    const origPlay = HTMLAudioElement.prototype.play;
    HTMLAudioElement.prototype.play = function () {
      window.__b3Events.push({
        type: 'HTMLAudioElement.play',
        ts: Date.now(),
        screen: getScreen(),
        src: this.src || null,
      });
      return origPlay.apply(this, arguments);
    };
  });
}

async function inspectAriaLive(page, label) {
  const nodes = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('[aria-live], [role="status"], [role="alert"]'));
    return els.map((el) => ({
      tag: el.tagName.toLowerCase(),
      testId: el.getAttribute('data-testid'),
      role: el.getAttribute('role'),
      ariaLive: el.getAttribute('aria-live'),
      ariaBusy: el.getAttribute('aria-busy'),
      text: (el.textContent || '').trim().slice(0, 140),
    }));
  });
  return { label, nodes };
}

async function recordThreeVoiceSteps(page, stepTexts) {
  const stages = ['chief', 'q1', 'q2'];
  for (let i = 0; i < 3; i += 1) {
    // Wait for voice-mic-btn to be enabled (not vani_speaking, or wait up to 8s)
    const micBtn = page.getByTestId('voice-mic-btn');
    await micBtn.waitFor({ state: 'visible', timeout: 10_000 });
    // If disabled due to speechSynthesis speaking, wait until enabled or click stopSpeaking
    await page.waitForFunction(() => {
      const btn = document.querySelector('[data-testid="voice-mic-btn"]');
      return btn && !btn.hasAttribute('disabled');
    }, null, { timeout: 15_000 });

    await micBtn.click();
    // Wait 1200ms so fake WAV audio frames are captured, then stop if still listening
    await page.waitForTimeout(1200);
    const stillListening = await page.evaluate(() =>
      document.querySelector('[data-testid="voice-mic-btn"]')?.classList.contains('is-listening') ?? false
    );
    if (stillListening) {
      await micBtn.click();
    }

    await page.getByTestId('transcript-confirm-card').waitFor({ state: 'visible', timeout: 15_000 });
    await page.getByTestId('confirm-approve-btn').click();
  }
}

async function run() {
  const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const wavPath = resolve(process.cwd(), 'tests/live/samples/synth-mr-01.wav');
  const browser = await chromium.launch({
    ...(existsSync(macChrome) ? { channel: 'chrome' } : {}),
    headless: true,
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${wavPath}`,
    ],
  });

  // --- SESSION 1: 3-step voice -> refine rev 1 -> reject (re-record) -> 3-step voice -> refine rev 3 -> edit & approve ---
  const session1 = await createLiveSession('mr-IN');
  const ctx1 = await browser.newContext({ permissions: ['microphone'] });
  await installAudioSpies(ctx1);
  const page1 = await ctx1.newPage();

  const ttsCalls = [];
  const refineLogs = [];
  const confirmLogs = [];
  const sttScripts1 = [
    // Round 1
    'मला दोन दिवसांपासून खूप ताप आणि डोकेदुखी आहे',
    'दोन दिवसांपासून खूप ताप आहे',
    'मला पेनिसिलिन ची ॲलर्जी आहे आणि क्रोसिन ६५० चालू आहे',
    // Round 2 (completely different!)
    'मला पाच दिवसांपासून जुलाब आणि पोटदुखी आहे, खोकला नाही',
    'पाच दिवसांपासून आहे, ताप नाही',
    'कोणतीही ॲलर्जी नाही, दुसऱ्या गोळ्या चालू नाहीत',
  ];
  let sttIdx1 = 0;

  await page1.route('**/v1/sessions/*/stt**', async (route) => {
    const text = sttScripts1[sttIdx1++] ?? 'पोटदुखी आहे';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        text,
        normalizedText: text,
        detectedLanguage: 'Marathi',
        turns: [{ text, startSec: 0, endSec: 1.5 }],
        durationSec: 1.5,
        budgetRemainingSec: 230,
        provider: 'mock-debug',
        ms: 5,
        purpose: 'intake',
        qid: null,
      }),
    });
  });

  // Delay POST /intake/refine by 400ms on Round 2 ONLY? No, keep real latency first, just log!
  page1.on('request', (req) => {
    if (req.url().includes('/v1/tts')) {
      ttsCalls.push({ url: req.url(), method: req.method(), body: req.postData() });
    }
  });
  page1.on('response', async (res) => {
    const url = res.url();
    if (url.includes('/intake/refine') && res.request().method() === 'POST') {
      const json = await res.json().catch(() => null);
      refineLogs.push({ status: res.status(), reqBody: res.request().postDataJSON(), resBody: json });
    }
    if (url.includes('/intake/confirm') && res.request().method() === 'POST') {
      const json = await res.json().catch(() => null);
      confirmLogs.push({ status: res.status(), reqBody: res.request().postDataJSON(), resBody: json });
    }
  });

  await page1.goto(`${PATIENT_URL}/s/${encodeURIComponent(session1.patientToken)}?s=${encodeURIComponent(session1.sessionId)}`);
  await page1.getByTestId('consent-screen').waitFor({ state: 'visible', timeout: 15_000 });
  // Wait for /v1/health so ttsEnabled settles
  await page1.waitForTimeout(500);
  const ariaConsent = await inspectAriaLive(page1, 'consent');

  await page1.getByTestId('consent-accept-btn').click();
  await page1.getByTestId('intake-screen').waitFor({ state: 'visible', timeout: 10_000 });

  // Round 1
  await recordThreeVoiceSteps(page1);
  // Immediately check aria-live while possibly refining
  await page1.getByTestId('intake-confirm-screen').waitFor({ state: 'visible', timeout: 10_000 });
  const ariaConfirmLoading1 = await inspectAriaLive(page1, 'confirm-round1-loading-or-ready');
  await page1.getByTestId('chip-confirm-card').waitFor({ state: 'visible', timeout: 15_000 });
  await page1.waitForTimeout(300);
  const ariaConfirmReady1 = await inspectAriaLive(page1, 'confirm-round1-ready');
  const domRound1 = await page1.evaluate(() => ({
    story: document.querySelector('[data-testid="refined-story-text"] .transcript-mr')?.textContent ?? '',
    chips: Array.from(document.querySelectorAll('[data-testid^="chip-item-"] span')).map((s) => s.textContent),
  }));

  // Click Re-record (reject rev 1 -> rev 2)
  await page1.getByTestId('retry-record-btn').click();
  await page1.getByTestId('intake-screen').waitFor({ state: 'visible', timeout: 10_000 });

  // Round 2
  await recordThreeVoiceSteps(page1);
  await page1.getByTestId('intake-confirm-screen').waitFor({ state: 'visible', timeout: 10_000 });
  const ariaConfirmLoading2 = await inspectAriaLive(page1, 'confirm-round2-loading');
  await page1.getByTestId('chip-confirm-card').waitFor({ state: 'visible', timeout: 15_000 });
  await page1.waitForTimeout(300);
  const domRound2 = await page1.evaluate(() => ({
    story: document.querySelector('[data-testid="refined-story-text"] .transcript-mr')?.textContent ?? '',
    chips: Array.from(document.querySelectorAll('[data-testid^="chip-item-"] span')).map((s) => s.textContent),
  }));

  // Click Replay button on confirm screen
  await page1.locator('[data-testid="chip-confirm-card"] button[aria-label]').first().click();
  await page1.waitForTimeout(200);

  // Edit duration chip and approve
  await page1.getByTestId('duration-preset-2').click();
  const domAfterChipEdit = await page1.evaluate(() => ({
    story: document.querySelector('[data-testid="refined-story-text"] .transcript-mr')?.textContent ?? '',
    chips: Array.from(document.querySelectorAll('[data-testid^="chip-item-"] span')).map((s) => s.textContent),
  }));
  await page1.getByTestId('confirm-approve-btn').click();
  await page1.getByTestId('waiting-screen').waitFor({ state: 'visible', timeout: 15_000 });

  const events1 = await page1.evaluate(() => window.__b3Events);

  // --- SESSION 2: Voice Round 1 (fever + penicillin allergy + crocin) -> Reject -> Tap Fallback Round 2 (stomach_pain only!) ---
  const session2 = await createLiveSession('mr-IN');
  const ctx2 = await browser.newContext({ permissions: ['microphone'] });
  await installAudioSpies(ctx2);
  const page2 = await ctx2.newPage();
  const refineLogs2 = [];
  const sttScripts2 = [
    'मला दोन दिवसांपासून ताप आहे',
    'दोन दिवसांपासून ताप आहे',
    'मला पेनिसिलिन ची ॲलर्जी आहे आणि क्रोसिन ६५० चालू आहे',
  ];
  let sttIdx2 = 0;

  await page2.route('**/v1/sessions/*/stt**', async (route) => {
    const text = sttScripts2[sttIdx2++] ?? 'ताप आहे';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        text,
        normalizedText: text,
        detectedLanguage: 'Marathi',
        turns: [{ text, startSec: 0, endSec: 1.5 }],
        durationSec: 1.5,
        budgetRemainingSec: 230,
        provider: 'mock-debug',
        ms: 5,
        purpose: 'intake',
        qid: null,
      }),
    });
  });

  page2.on('response', async (res) => {
    if (res.url().includes('/intake/refine') && res.request().method() === 'POST') {
      const json = await res.json().catch(() => null);
      refineLogs2.push({ status: res.status(), reqBody: res.request().postDataJSON(), resBody: json });
    }
  });

  await page2.goto(`${PATIENT_URL}/s/${encodeURIComponent(session2.patientToken)}?s=${encodeURIComponent(session2.sessionId)}`);
  await page2.getByTestId('consent-screen').waitFor({ state: 'visible', timeout: 15_000 });
  await page2.waitForTimeout(300);
  await page2.getByTestId('consent-accept-btn').click();
  await page2.getByTestId('intake-screen').waitFor({ state: 'visible', timeout: 10_000 });

  await recordThreeVoiceSteps(page2);
  await page2.getByTestId('chip-confirm-card').waitFor({ state: 'visible', timeout: 15_000 });
  await page2.getByTestId('retry-record-btn').click();
  await page2.getByTestId('intake-screen').waitFor({ state: 'visible', timeout: 10_000 });

  // Now on Round 2, use Tap Fallback (select ONLY stomach_pain, 3-5 days)
  await page2.waitForFunction(() => {
    const btn = document.querySelector('[data-testid="voice-mic-btn"]');
    return btn && !btn.hasAttribute('disabled');
  }, null, { timeout: 15_000 });
  await page2.getByTestId('tap-fallback-toggle').click();
  await page2.getByTestId('symptom-opt-stomach_pain').click();
  await page2.getByTestId('duration-chip-1').click();
  await page2.getByTestId('tap-fallback-submit').click();
  await page2.getByTestId('chip-confirm-card').waitFor({ state: 'visible', timeout: 15_000 });
  const domSession2Round2 = await page2.evaluate(() => ({
    story: document.querySelector('[data-testid="refined-story-text"] .transcript-mr')?.textContent ?? '',
    chips: Array.from(document.querySelectorAll('[data-testid^="chip-item-"] span')).map((s) => s.textContent),
  }));

  console.log(JSON.stringify({
    session1Id: session1.sessionId,
    ttsCallsCount: ttsCalls.length,
    ttsCalls,
    events1,
    ariaSnapshots: [ariaConsent, ariaConfirmLoading1, ariaConfirmReady1, ariaConfirmLoading2],
    refineLogs1: refineLogs,
    confirmLogs1: confirmLogs,
    domRound1,
    domRound2,
    domAfterChipEdit,
    session2Id: session2.sessionId,
    refineLogs2,
    domSession2Round2,
  }, null, 2));

  await ctx1.close();
  await ctx2.close();
  await browser.close();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
