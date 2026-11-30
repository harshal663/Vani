// purpose: Live Go-Live Playwright E2E suite (@live) verifying journey assertions (a-j) and negative probes (n1-n5) with zero sleep() calls.
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  chromium,
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
  type Request as PwRequest,
  type Response as PwResponse,
} from '@playwright/test';
import { countGraphemes } from '../../backend/packages/refine/src/index.js';
import { resolvedLiveBrowserChannel } from '../../playwright.live.config.js';
import {
  buildFakeAudioCaptureArgs,
  parseWavToMonoFloat32,
  prepLiveSampleFile,
} from '../../scripts/prep-live-sample.js';
import { computeCer } from '../../scripts/live-muse.js';
import { LiveMetricsCollector, type SampleOrigin } from './report-metrics.js';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, '../..');
const SAMPLES_DIR = resolve(THIS_DIR, 'samples');
const CACHE_WAV_DIR = resolve(THIS_DIR, '.cache-wav');

const PATIENT_URL = (process.env.PATIENT_URL || 'http://localhost:3000').replace(/\/+$/, '');
const DOCTOR_URL = (process.env.DOCTOR_URL || 'http://localhost:3001').replace(/\/+$/, '');
const API_URL = (process.env.API_URL || 'http://localhost:8787').replace(/\/+$/, '');
const CLINIC_ID = process.env.CLINIC_ID || 'clinic_demo_pune';
const CLINIC_PASSCODE =
  process.env.CLINIC_DEV_PASSCODE || process.env.CLINIC_DEMO_PASSCODE || 'vani-demo-2026';

const FORBIDDEN_UPSTREAM_HOSTS = [
  'api.meta.ai',
  'generativelanguage.googleapis.com',
  'texttospeech.googleapis.com',
  'translation.googleapis.com',
];

const SECRET_ENV_NAMES = [
  'META_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_TTS_API_KEY',
  'GOOGLE_TRANSLATE_API_KEY',
  'GOOGLE_CLOUD_API_KEY',
] as const;

interface UtteranceSpec {
  id: string;
  file: string;
  bucket: string;
  lang: 'mr-IN' | 'hi-IN' | 'en-IN';
  shortLang: string;
  purpose: 'intake' | 'followup' | 'teachback';
  text: string;
  reference: string;
  origin: SampleOrigin;
}

interface NetworkAudit {
  wavUploads: Array<{
    url: string;
    sampleRate: number;
    channels: number;
    bitsPerSample: number;
    audioFormat: number;
    byteLength: number;
  }>;
  ttsRequests: Array<{
    url: string;
    body: Record<string, unknown>;
    status: number;
    xCache: string | null;
    cachedField: boolean | null;
  }>;
  leaks: string[];
}

function loadUtteranceSpecs(): UtteranceSpec[] {
  const path = resolve(THIS_DIR, 'utterances.json');
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as { utterances: UtteranceSpec[] };
  return parsed.utterances;
}

function readExpectedOrigin(filename: string): SampleOrigin {
  const expectedPath = resolve(SAMPLES_DIR, 'expected.json');
  if (!existsSync(expectedPath)) return 'synthetic';
  try {
    const parsed = JSON.parse(readFileSync(expectedPath, 'utf8')) as {
      samples?: Array<{ file?: string; origin?: SampleOrigin }>;
    };
    const match = (parsed.samples ?? []).find((s) => s.file === filename);
    if (match?.origin === 'real' || match?.origin === 'synthetic') return match.origin;
  } catch {
    // fallback below
  }
  return 'synthetic';
}

function resolveCaptureWav(
  filename: string,
  cacheName: string
): { wavPath: string; origin: SampleOrigin } {
  const candidate = resolve(SAMPLES_DIR, filename);
  const fallback = resolve(REPO_ROOT, 'tests/fixtures/wav/valid-16k-mono-pcm16.wav');
  const src = existsSync(candidate) ? candidate : fallback;
  const origin: SampleOrigin = existsSync(candidate) ? readExpectedOrigin(filename) : 'synthetic';
  const outPath = resolve(CACHE_WAV_DIR, cacheName);
  prepLiveSampleFile(src, outPath, { leadingSilenceSec: 0.5, trailingSilenceSec: 3.0 });
  return { wavPath: outPath, origin };
}

function collectActiveSecrets(): string[] {
  const out: string[] = [];
  for (const name of SECRET_ENV_NAMES) {
    const val = process.env[name]?.trim();
    if (val && val.length >= 8) out.push(val);
  }
  return out;
}

function attachNetworkAuditors(context: BrowserContext): NetworkAudit {
  const audit: NetworkAudit = {
    wavUploads: [],
    ttsRequests: [],
    leaks: [],
  };
  const secrets = collectActiveSecrets();

  const scanTextForLeaks = (source: string, label: string) => {
    for (const secret of secrets) {
      if (source.includes(secret)) {
        audit.leaks.push(`Secret value leaked in ${label}`);
      }
    }
    if (/AIza[0-9A-Za-z_-]{20,}/.test(source)) {
      audit.leaks.push(`Google API key pattern leaked in ${label}`);
    }
  };

  context.on('request', (req: PwRequest) => {
    const url = req.url();
    for (const host of FORBIDDEN_UPSTREAM_HOSTS) {
      if (url.includes(host)) {
        audit.leaks.push(`Direct upstream provider request from browser: ${url}`);
      }
    }
    scanTextForLeaks(url, `request URL ${url}`);
    scanTextForLeaks(JSON.stringify(req.headers()), `request headers ${url}`);

    const postBuf = req.postDataBuffer();
    if (postBuf && req.method() === 'POST' && url.includes('/v1/sessions/') && url.includes('/stt')) {
      const parsed = parseWavToMonoFloat32(new Uint8Array(postBuf));
      audit.wavUploads.push({
        url,
        sampleRate: parsed.sampleRate,
        channels: parsed.channels,
        bitsPerSample: parsed.bitsPerSample,
        audioFormat: parsed.audioFormat,
        byteLength: postBuf.byteLength,
      });
    } else if (postBuf) {
      scanTextForLeaks(postBuf.toString('utf8'), `request body ${url}`);
    }
  });

  context.on('response', async (res: PwResponse) => {
    const url = res.url();
    scanTextForLeaks(JSON.stringify(res.headers()), `response headers ${url}`);

    const req = res.request();
    if (req.method() === 'POST' && url.includes('/v1/tts')) {
      let body: Record<string, unknown> = {};
      try {
        body = (req.postDataJSON() as Record<string, unknown>) ?? {};
      } catch {
        body = {};
      }
      let cachedField: boolean | null = null;
      try {
        const json = (await res.json()) as { cached?: boolean };
        if (typeof json.cached === 'boolean') cachedField = json.cached;
      } catch {
        // non-JSON or empty response
      }
      audit.ttsRequests.push({
        url,
        body,
        status: res.status(),
        xCache: res.headers()['x-cache'] ?? null,
        cachedField,
      });
    }
  });

  return audit;
}

async function launchFakeMicBrowser(wavPath: string): Promise<Browser> {
  return chromium.launch({
    ...(resolvedLiveBrowserChannel ? { channel: resolvedLiveBrowserChannel } : {}),
    headless: process.env.PLAYWRIGHT_HEADLESS !== 'false',
    args: buildFakeAudioCaptureArgs(wavPath),
  });
}

async function waitForAudioReady(page: Page): Promise<{ readyState: number; duration: number }> {
  const handle = await page.waitForFunction(
    () => {
      const els = Array.from(document.querySelectorAll('audio'));
      const ready = els.find((el) => el.readyState >= 2 && Number.isFinite(el.duration) && el.duration > 0);
      return ready ? { readyState: ready.readyState, duration: ready.duration } : null;
    },
    null,
    { timeout: 15_000 }
  );
  const val = await handle.jsonValue();
  if (!val) throw new Error('Audio element never became ready');
  return val;
}

async function loginDoctorOnPage(page: Page, clinicId: string, passcode: string): Promise<string> {
  await page.goto(`${DOCTOR_URL}/login`);
  await page.getByTestId('login-clinic-id').fill(clinicId);
  await page.getByTestId('login-passcode').fill(passcode);
  const loginResPromise = page.waitForResponse(
    (res) => res.url().includes('/v1/clinics/login') && res.request().method() === 'POST',
    { timeout: 15_000 }
  );
  await page.getByTestId('login-submit').click();
  const loginRes = await loginResPromise;
  expect(loginRes.status()).toBe(200);
  await expect(page.getByTestId('patient-queue')).toBeVisible({ timeout: 15_000 });
  const json = (await loginRes.json()) as { token: string };
  return json.token;
}

async function createSessionViaDoctorPage(
  page: Page,
  patientKey: string,
  patientLabel: string,
  lang: 'mr-IN' | 'hi-IN' | 'en-IN'
): Promise<{
  sessionId: string;
  patientToken: string;
  patientUrl: string;
  expiresAt: number;
}> {
  return page.evaluate(
    async ({ apiBase, key, label, sessionLang }) => {
      const authRaw = window.localStorage.getItem('vani.doctor.auth.v1');
      const auth = authRaw ? (JSON.parse(authRaw) as { token: string }) : null;
      if (!auth?.token) throw new Error('Missing doctor auth token in localStorage');
      const res = await fetch(`${apiBase}/v1/sessions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({ patientLabel: label, lang: sessionLang }),
      });
      if (!res.ok) throw new Error(`Create session failed (${res.status}): ${await res.text()}`);
      const session = (await res.json()) as {
        sessionId: string;
        patientToken: string;
        patientUrl: string;
        expiresAt: number;
      };
      const existingRaw = window.localStorage.getItem('vani.doctor.sessionMap.v1');
      const existing = existingRaw ? (JSON.parse(existingRaw) as Record<string, unknown>) : {};
      existing[key] = session;
      window.localStorage.setItem('vani.doctor.sessionMap.v1', JSON.stringify(existing));
      return session;
    },
    { apiBase: API_URL, key: patientKey, label: patientLabel, sessionLang: lang }
  );
}

test.describe('@live Go-Live Journey & Negative Probes', () => {
  const metrics = new LiveMetricsCollector();
  let utterances: UtteranceSpec[] = [];

  test.beforeAll(() => {
    mkdirSync(CACHE_WAV_DIR, { recursive: true });
    utterances = loadUtteranceSpecs();
  });

  test.afterAll(() => {
    metrics.writeReport();
    rmSync(CACHE_WAV_DIR, { recursive: true, force: true });
  });

  test('(a) L1 /v1/health reports live providers enabled', async ({ request }) => {
    const t0 = performance.now();
    const res = await request.get(`${API_URL}/v1/health`);
    metrics.recordLatency('health', performance.now() - t0, 'real');
    expect(res.status()).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      sttProvider: string;
      refineProvider?: string;
      ttsEnabled: boolean;
      translateProvider: string;
      sttLanguages?: string[];
    };
    expect(body.ok).toBe(true);
    expect(body.sttProvider).toBe('meta-muse');
    expect(body.refineProvider).toBe('gemini');
    expect(body.ttsEnabled).toBe(true);
    expect(body.translateProvider).toBe('google');
    expect(body.sttLanguages ?? []).toEqual(expect.arrayContaining(['Marathi', 'Hindi', 'English']));
    metrics.recordCheck('a-health', 'PASS', JSON.stringify(body), 'real');
  });

  test('(b-h) Full Marathi live journey: fake-mic WAV 16kHz -> Gemini refine -> chip edit -> doctor WS translation -> 3-med lock -> TTS cache HIT -> 3-med teach-back (w/ voice mic)', async () => {
    const intakeWav = resolveCaptureWav('synth-mr-urgent.wav', 'intake-mr-urgent.wav');
    const tbWav = resolveCaptureWav('synth-tb-mr-01.wav', 'tb-mr-01.wav');
    const intakeUtt = utterances.find((u) => u.id === 'synth-mr-urgent');

    const doctorBrowser = await launchFakeMicBrowser(intakeWav.wavPath);
    const patientBrowser = await launchFakeMicBrowser(intakeWav.wavPath);
    const doctorContext = await doctorBrowser.newContext({ permissions: ['microphone'] });
    const patientContext = await patientBrowser.newContext({ permissions: ['microphone'] });
    const doctorAudit = attachNetworkAuditors(doctorContext);
    const patientAudit = attachNetworkAuditors(patientContext);

    const doctorPage = await doctorContext.newPage();
    const patientPage = await patientContext.newPage();

    try {
      // (c) Doctor login & create mr-IN session
      await loginDoctorOnPage(doctorPage, CLINIC_ID, CLINIC_PASSCODE);
      const session = await createSessionViaDoctorPage(doctorPage, 'pt-meera', 'Meera Deshmukh', 'mr-IN');
      await doctorPage.goto(`${DOCTOR_URL}/patient/pt-meera`);
      await expect(doctorPage.getByTestId('dictation-textarea')).toBeVisible({ timeout: 15_000 });

      // Patient opens token route & consents
      await patientPage.goto(
        `${PATIENT_URL}/s/${encodeURIComponent(session.patientToken)}?s=${encodeURIComponent(session.sessionId)}`
      );
      await expect(patientPage.getByTestId('consent-screen')).toBeVisible({ timeout: 15_000 });
      const consentPromise = patientPage.waitForResponse(
        (res) => res.url().includes(`/v1/sessions/${session.sessionId}/consent`) && res.request().method() === 'POST',
        { timeout: 15_000 }
      );
      await patientPage.getByTestId('consent-accept-btn').click();
      expect((await consentPromise).status()).toBe(200);

      // Fake-mic WAV capture -> RMS silence auto-stop -> POST /v1/sessions/:id/stt
      await expect(patientPage.getByTestId('intake-screen')).toBeVisible({ timeout: 15_000 });
      const sttPromise = patientPage.waitForResponse(
        (res) => res.url().includes(`/v1/sessions/${session.sessionId}/stt`) && res.request().method() === 'POST',
        { timeout: 25_000 }
      );
      const sttT0 = performance.now();
      await patientPage.getByTestId('voice-mic-btn').click();
      const sttRes = await sttPromise;
      metrics.recordLatency('stt', performance.now() - sttT0, intakeWav.origin);
      expect(sttRes.status()).toBe(200);
      const sttJson = (await sttRes.json()) as { text: string; normalizedText?: string };
      const sttTranscript = (sttJson.normalizedText ?? sttJson.text).trim();
      expect(sttTranscript.length).toBeGreaterThan(0);
      if (intakeUtt?.reference) {
        metrics.recordCer('intake-mr-urgent', computeCer(intakeUtt.reference, sttTranscript), intakeWav.origin);
      }

      // Verify uploaded WAV header is mono, 16-bit PCM, 16 kHz
      expect(patientAudit.wavUploads.length).toBeGreaterThanOrEqual(1);
      const uploadedWav = patientAudit.wavUploads[0]!;
      expect(uploadedWav.channels).toBe(1);
      expect(uploadedWav.bitsPerSample).toBe(16);
      expect(uploadedWav.audioFormat).toBe(1);
      expect(uploadedWav.sampleRate).toBe(16_000);
      metrics.recordCheck('c-wav-header', 'PASS', '16kHz mono PCM16 verified', intakeWav.origin);

      // (d) Confirm spoken intake_chief transcript -> intake_q1 -> submit tap follow-up -> refine
      await expect(patientPage.getByTestId('transcript-confirm-card')).toBeVisible({ timeout: 10_000 });
      await patientPage.getByTestId('confirm-approve-btn').click();
      await expect(patientPage.getByTestId('intake-screen')).toBeVisible({ timeout: 10_000 });

      const tapCard = patientPage.getByTestId('tap-fallback-card');
      if (!(await tapCard.isVisible())) {
        await patientPage.getByTestId('tap-fallback-toggle').click();
      }
      await patientPage.getByTestId('symptom-opt-fever').click();
      await patientPage.getByTestId('duration-chip-1').click();

      const refinePromise = patientPage.waitForResponse(
        (res) => res.url().includes(`/v1/sessions/${session.sessionId}/intake/refine`) && res.request().method() === 'POST',
        { timeout: 20_000 }
      );
      const refineT0 = performance.now();
      await patientPage.getByTestId('tap-fallback-submit').click();
      const refineRes = await refinePromise;
      metrics.recordLatency('refine', performance.now() - refineT0, intakeWav.origin);
      expect(refineRes.status()).toBe(200);
      const refineJson = (await refineRes.json()) as { cleanMr: string; source: string; checks: { pass: boolean } };
      const cleanGraphemes = countGraphemes(refineJson.cleanMr);
      expect(cleanGraphemes).toBeGreaterThan(0);
      expect(cleanGraphemes).toBeLessThanOrEqual(300);
      expect(refineJson.checks.pass).toBe(true);
      metrics.recordCheck(
        'd-gemini-refine',
        'PASS',
        `source=${refineJson.source}, graphemes=${cleanGraphemes}`,
        intakeWav.origin
      );

      await expect(patientPage.getByTestId('chip-confirm-card')).toBeVisible({ timeout: 15_000 });
      await expect(doctorPage.getByTestId('patient-confirming-indicator')).toBeVisible({ timeout: 15_000 });

      // (e) Patient edits chip + confirms -> Doctor sees brief, translation ready, audited original
      await patientPage.getByTestId('duration-preset-2').click();
      const confirmPromise = patientPage.waitForResponse(
        (res) => res.url().includes(`/v1/sessions/${session.sessionId}/intake/confirm`) && res.request().method() === 'POST',
        { timeout: 20_000 }
      );
      await patientPage.getByTestId('confirm-approve-btn').click();
      const confirmRes = await confirmPromise;
      expect(confirmRes.status()).toBe(200);

      await expect(patientPage.getByTestId('waiting-screen')).toBeVisible({ timeout: 15_000 });
      await expect(doctorPage.getByTestId('brief-delivery-badge')).toBeVisible({ timeout: 15_000 });
      await expect(doctorPage.getByTestId('translation-pending-badge')).toBeHidden({ timeout: 15_000 });
      await expect(doctorPage.getByText('English Brief')).toBeVisible({ timeout: 15_000 });

      const originalPromise = doctorPage.waitForResponse(
        (res) => res.url().includes(`/v1/sessions/${session.sessionId}/intake/original`) && res.request().method() === 'GET',
        { timeout: 10_000 }
      );
      await doctorPage.getByTestId('show-original-button').click();
      expect((await originalPromise).status()).toBe(200);
      await expect(doctorPage.getByTestId('original-transcript-panel')).toBeVisible({ timeout: 5_000 });
      metrics.recordCheck('e-brief-translation', 'PASS', 'edited chip + translation ready + original audited', intakeWav.origin);

      // (f) 3-med dictation + red-flag gate + spoken "Vani" edit + voice lock blocked + manual lock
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

      await textarea.fill('Vani, change paracetamol to 3 days');
      await expect(doctorPage.getByTestId('spoken-edit-diff-chip')).toBeVisible({ timeout: 5_000 });
      await expect(doctorPage.getByTestId('spoken-edit-undo-btn')).toBeVisible({ timeout: 5_000 });

      await textarea.fill('Vani, lock prescription');
      await expect(doctorPage.getByTestId('voice-lock-prohibited-alert')).toBeVisible({ timeout: 5_000 });

      const lockPromise = doctorPage.waitForResponse(
        (res) => res.url().includes(`/v1/sessions/${session.sessionId}/rx/lock`) && res.request().method() === 'POST',
        { timeout: 15_000 }
      );
      const lockT0 = performance.now();
      await doctorPage.getByTestId('manual-lock-button').click();
      const lockRes = await lockPromise;
      metrics.recordLatency('rx_lock', performance.now() - lockT0, 'real');
      expect(lockRes.status()).toBe(201);
      const lockJson = (await lockRes.json()) as { summary400?: string };
      expect((lockJson.summary400 ?? '').length).toBeGreaterThan(0);
      expect((lockJson.summary400 ?? '').length).toBeLessThanOrEqual(400);
      await expect(doctorPage.getByTestId('locked-summary-400')).toBeVisible({ timeout: 5_000 });
      metrics.recordCheck('f-rx-lock', 'PASS', `summary400=${lockJson.summary400?.length ?? 0}`, 'real');

      // (g) Patient receives care plan via WS + /v1/tts kind-only body + <audio> ready + repeat X-Cache: HIT
      await expect(patientPage.getByTestId('care-plan-screen')).toBeVisible({ timeout: 15_000 });
      await expect(patientPage.getByTestId('medicine-plan-card')).toHaveCount(3);

      const firstTtsBtn = patientPage.getByTestId('rx-card-play-0');
      const ttsFirstPromise = patientPage.waitForResponse(
        (res) => res.url().includes('/v1/tts') && res.request().method() === 'POST',
        { timeout: 15_000 }
      );
      const ttsT0 = performance.now();
      await firstTtsBtn.click();
      const ttsFirstRes = await ttsFirstPromise;
      metrics.recordLatency('tts_first', performance.now() - ttsT0, 'real');
      expect(ttsFirstRes.status()).toBe(200);
      const firstAudio = await waitForAudioReady(patientPage);
      expect(firstAudio.readyState).toBeGreaterThanOrEqual(2);
      expect(firstAudio.duration).toBeGreaterThan(0);

      // Repeat same rx_item via API (browser caches URL in memory) -> expect X-Cache: HIT from R2
      const repeatTtsRes = await patientPage.request.post(`${API_URL}/v1/tts`, {
        headers: {
          'Content-Type': 'application/json',
          'X-Session-Token': session.patientToken,
        },
        data: {
          kind: 'rx_item',
          sessionId: session.sessionId,
          itemIndex: 0,
          lang: 'mr-IN',
          purpose: 'instruction',
        },
      });
      expect(repeatTtsRes.status()).toBe(200);
      expect(repeatTtsRes.headers()['x-cache']?.toUpperCase()).toBe('HIT');

      for (const ttsReq of patientAudit.ttsRequests) {
        expect(typeof ttsReq.body.kind).toBe('string');
        expect(ttsReq.body.text).toBeUndefined();
      }
      metrics.recordCheck('g-tts-cache', 'PASS', 'kind-only /v1/tts + audio duration>0 + X-Cache HIT', 'real');

      // (h) 3-med teach-back: Med1 wrong->right w/ replay audio, Med2 wrongx2->needs_human, Med3 right 1st time w/ fake mic voice answer!
      await patientPage.getByTestId('start-teachback-btn').click();
      await expect(patientPage.getByTestId('teachback-screen')).toBeVisible({ timeout: 15_000 });

      // Med 1: wrong -> retry banner + replay audio -> right -> pass
      await patientPage.getByTestId('teachback-tap-toggle').click();
      await patientPage.getByTestId('teachback-slot-A').click();
      await patientPage.getByTestId('teachback-food-before').click();
      await patientPage.getByTestId('teachback-submit-btn').click();
      await expect(patientPage.getByTestId('teachback-retry-banner')).toBeVisible({ timeout: 10_000 });
      const replayAudio = await waitForAudioReady(patientPage);
      expect(replayAudio.duration).toBeGreaterThan(0);

      await patientPage.getByTestId('teachback-slot-M').click();
      await patientPage.getByTestId('teachback-slot-N').click();
      await patientPage.getByTestId('teachback-food-after').click();
      await patientPage.getByTestId('teachback-submit-btn').click();
      await expect(patientPage.getByTestId('teachback-pass-banner')).toBeVisible({ timeout: 10_000 });
      await patientPage.getByTestId('teachback-next-btn').click();

      // Med 2: wrong x2 -> needs_human
      if (!(await patientPage.getByTestId('teachback-tap-card').isVisible())) {
        await patientPage.getByTestId('teachback-tap-toggle').click();
      }
      await patientPage.getByTestId('teachback-slot-M').click();
      await patientPage.getByTestId('teachback-food-before').click();
      await patientPage.getByTestId('teachback-submit-btn').click();
      await expect(patientPage.getByTestId('teachback-retry-banner')).toBeVisible({ timeout: 10_000 });

      await patientPage.getByTestId('teachback-slot-A').click();
      await patientPage.getByTestId('teachback-food-empty').click();
      await patientPage.getByTestId('teachback-submit-btn').click();
      await expect(patientPage.getByTestId('teachback-needs-human-banner')).toBeVisible({ timeout: 10_000 });
      await patientPage.getByTestId('teachback-next-btn').click();

      // Med 3: right first time using fake mic voice answer in a fresh page bound to tbWav
      const tbVoiceBrowser = await launchFakeMicBrowser(tbWav.wavPath);
      const tbVoiceContext = await tbVoiceBrowser.newContext({ permissions: ['microphone'] });
      const tbAudit = attachNetworkAuditors(tbVoiceContext);
      const tbPage = await tbVoiceContext.newPage();
      try {
        await tbPage.goto(
          `${PATIENT_URL}/s/${encodeURIComponent(session.patientToken)}?s=${encodeURIComponent(session.sessionId)}`
        );
        await expect(tbPage.getByTestId('care-plan-screen')).toBeVisible({ timeout: 15_000 });
        await tbPage.getByTestId('start-teachback-btn').click();
        await expect(tbPage.getByTestId('teachback-screen')).toBeVisible({ timeout: 15_000 });

        const tbSttPromise = tbPage.waitForResponse(
          (res) =>
            res.url().includes(`/v1/sessions/${session.sessionId}/stt`) &&
            res.url().includes('purpose=teachback') &&
            res.request().method() === 'POST',
          { timeout: 25_000 }
        );
        await tbPage.getByTestId('voice-mic-btn').click();
        const tbSttRes = await tbSttPromise;
        expect(tbSttRes.status()).toBe(200);

        const tbSubmitPromise = tbPage.waitForResponse(
          (res) => res.url().includes(`/v1/sessions/${session.sessionId}/teachback`) && res.request().method() === 'POST',
          { timeout: 15_000 }
        );
        await expect(tbPage.getByTestId('transcript-confirm-card')).toBeVisible({ timeout: 10_000 });
        await tbPage.getByTestId('confirm-approve-btn').click();
        const tbSubmitRes = await tbSubmitPromise;
        expect(tbSubmitRes.status()).toBe(200);
        await expect(tbPage.getByTestId('teachback-pass-banner')).toBeVisible({ timeout: 10_000 });
        expect(tbAudit.leaks).toEqual([]);
      } finally {
        await tbVoiceContext.close();
        await tbVoiceBrowser.close();
      }

      // Finish Med 3 on original patientPage -> escalation summary + doctor needs_human via WS
      if (!(await patientPage.getByTestId('teachback-tap-card').isVisible())) {
        await patientPage.getByTestId('teachback-tap-toggle').click();
      }
      await patientPage.getByTestId('teachback-slot-M').click();
      await patientPage.getByTestId('teachback-food-after').click();
      await patientPage.getByTestId('teachback-submit-btn').click();
      await expect(patientPage.getByTestId('teachback-pass-banner')).toBeVisible({ timeout: 10_000 });
      await patientPage.getByTestId('teachback-next-btn').click();

      await expect(patientPage.getByTestId('teachback-summary-screen')).toBeVisible({ timeout: 15_000 });
      await expect(patientPage.getByTestId('teachback-escalation-card')).toBeVisible({ timeout: 10_000 });
      await expect(doctorPage.getByTestId('doctor-teachback-panel')).toBeVisible({ timeout: 15_000 });
      await expect(doctorPage.getByTestId('doctor-teachback-needs-human')).toBeVisible({ timeout: 10_000 });

      // (b) Assert zero leaks across both browser contexts
      expect(doctorAudit.leaks).toEqual([]);
      expect(patientAudit.leaks).toEqual([]);
      metrics.recordCheck('b-no-secret-leaks', 'PASS', '0 upstream calls or secret leaks from browser', 'real');
      metrics.recordCheck('h-teachback-3med', 'PASS', 'wrong->right replay, wrongx2 needs_human, voice mic pass', tbWav.origin);
    } finally {
      await patientContext.close();
      await doctorContext.close();
      await patientBrowser.close();
      await doctorBrowser.close();
    }
  });

  test('(i-j) Hindi (hi-IN) & Marathi+English mixed drug-name variants preserve drugs and translate cleanly', async ({
    request,
  }) => {
    const loginRes = await request.post(`${API_URL}/v1/clinics/login`, {
      data: { clinicId: CLINIC_ID, passcode: CLINIC_PASSCODE },
    });
    expect(loginRes.status()).toBe(200);
    const { token: doctorToken } = (await loginRes.json()) as { token: string };

    // (i) Hindi variant
    const hiSessRes = await request.post(`${API_URL}/v1/sessions`, {
      headers: { Authorization: `Bearer ${doctorToken}` },
      data: { patientLabel: 'Hindi Variant Patient', lang: 'hi-IN' },
    });
    expect(hiSessRes.status()).toBe(201);
    const hiSess = (await hiSessRes.json()) as { sessionId: string; patientToken: string };
    expect(
      (
        await request.post(`${API_URL}/v1/sessions/${hiSess.sessionId}/consent`, {
          headers: { 'X-Session-Token': hiSess.patientToken },
          data: { accepted: true, consentVersion: 'v2.0-hi', disclosedProviders: ['Meta Muse STT', 'Google Cloud Translation'] },
        })
      ).status()
    ).toBe(200);

    const hiRefineRes = await request.post(`${API_URL}/v1/sessions/${hiSess.sessionId}/intake/refine`, {
      headers: { 'X-Session-Token': hiSess.patientToken },
      data: {
        transcript: 'मुझे तीन दिन से बुखार और सिरदर्द है, खांसी नहीं है।',
        languageHint: 'hi',
      },
    });
    expect(hiRefineRes.status()).toBe(200);
    const hiRefine = (await hiRefineRes.json()) as { rev: number; cleanMr: string };
    expect(countGraphemes(hiRefine.cleanMr)).toBeLessThanOrEqual(300);

    const hiConfirmRes = await request.post(`${API_URL}/v1/sessions/${hiSess.sessionId}/intake/confirm`, {
      headers: { 'X-Session-Token': hiSess.patientToken },
      data: { rev: hiRefine.rev, decision: 'approve', edits: [] },
    });
    expect(hiConfirmRes.status()).toBe(200);
    metrics.recordCheck('i-hindi-variant', 'PASS', 'hi-IN consent->refine->confirm passed', 'synthetic');

    // (j) Marathi+English mixed drug names variant
    const mixSessRes = await request.post(`${API_URL}/v1/sessions`, {
      headers: { Authorization: `Bearer ${doctorToken}` },
      data: { patientLabel: 'Mixed Drug Patient', lang: 'mr-IN' },
    });
    expect(mixSessRes.status()).toBe(201);
    const mixSess = (await mixSessRes.json()) as { sessionId: string; patientToken: string };
    await request.post(`${API_URL}/v1/sessions/${mixSess.sessionId}/consent`, {
      headers: { 'X-Session-Token': mixSess.patientToken },
      data: { accepted: true, consentVersion: 'v2.0-mr', disclosedProviders: ['Meta Muse STT', 'Google Cloud Translation'] },
    });

    const mixRefineRes = await request.post(`${API_URL}/v1/sessions/${mixSess.sessionId}/intake/refine`, {
      headers: { 'X-Session-Token': mixSess.patientToken },
      data: {
        transcript: 'मला तीन दिवसांपासून ताप आहे, मी Crocin 650 घेतली आणि मला Amoxicillin ची ॲलर्जी आहे.',
        languageHint: 'mr',
      },
    });
    expect(mixRefineRes.status()).toBe(200);
    const mixRefine = (await mixRefineRes.json()) as { rev: number; cleanMr: string };
    expect(countGraphemes(mixRefine.cleanMr)).toBeLessThanOrEqual(300);

    const mixConfirmRes = await request.post(`${API_URL}/v1/sessions/${mixSess.sessionId}/intake/confirm`, {
      headers: { 'X-Session-Token': mixSess.patientToken },
      data: { rev: mixRefine.rev, decision: 'approve', edits: [] },
    });
    expect(mixConfirmRes.status()).toBe(200);
    const mixConfirm = (await mixConfirmRes.json()) as {
      translateStatus: string;
      brief: { briefEn?: string | null } | null;
    };
    expect(mixConfirm.translateStatus).toBe('ready');
    expect(mixConfirm.brief?.briefEn?.toLowerCase() ?? '').toContain('amoxicillin');
    metrics.recordCheck('j-mixed-drugs', 'PASS', `translateStatus=${mixConfirm.translateStatus}`, 'synthetic');
  });

  test('(n1-n5) Negative probes: STT_BAD_AUDIO, /v1/tts 422/403/404, INTAKE_STALE, Idempotency-Key replay, VOICE_LOCK_PROHIBITED', async ({
    request,
  }) => {
    const loginRes = await request.post(`${API_URL}/v1/clinics/login`, {
      data: { clinicId: CLINIC_ID, passcode: CLINIC_PASSCODE },
    });
    expect(loginRes.status()).toBe(200);
    const { token: doctorToken } = (await loginRes.json()) as { token: string };

    const sessRes = await request.post(`${API_URL}/v1/sessions`, {
      headers: { Authorization: `Bearer ${doctorToken}` },
      data: { patientLabel: 'Negative Probe Patient', lang: 'mr-IN' },
    });
    expect(sessRes.status()).toBe(201);
    const sess = (await sessRes.json()) as { sessionId: string; patientToken: string };

    await request.post(`${API_URL}/v1/sessions/${sess.sessionId}/consent`, {
      headers: { 'X-Session-Token': sess.patientToken },
      data: { accepted: true, consentVersion: 'v2.0-mr', disclosedProviders: ['Meta Muse STT', 'Google Cloud Translation'] },
    });

    // n1: STT_BAD_AUDIO on invalid WAV formats
    for (const badFile of ['pcm8.wav', '44100hz.wav', 'stereo.wav', 'lying-header.wav']) {
      const badBytes = readFileSync(resolve(REPO_ROOT, 'tests/fixtures/wav', badFile));
      const badRes = await request.post(`${API_URL}/v1/sessions/${sess.sessionId}/stt?purpose=intake`, {
        headers: { 'Content-Type': 'audio/wav', 'X-Session-Token': sess.patientToken },
        data: badBytes,
      });
      expect(badRes.status()).toBe(400);
      const errJson = (await badRes.json()) as { code: string };
      expect(errJson.code).toBe('STT_BAD_AUDIO');
    }
    metrics.recordCheck('n1-stt-bad-audio', 'PASS', 'pcm8/44100hz/stereo/lying-header -> 400 STT_BAD_AUDIO', 'synthetic');

    // n3: INTAKE_STALE on stale rev
    const refRes = await request.post(`${API_URL}/v1/sessions/${sess.sessionId}/intake/refine`, {
      headers: { 'X-Session-Token': sess.patientToken },
      data: { transcript: 'मला दोन दिवसांपासून ताप आहे.', languageHint: 'mr' },
    });
    expect(refRes.status()).toBe(200);
    const refJson = (await refRes.json()) as { rev: number };
    const staleRes = await request.post(`${API_URL}/v1/sessions/${sess.sessionId}/intake/confirm`, {
      headers: { 'X-Session-Token': sess.patientToken },
      data: { rev: Math.max(0, refJson.rev - 1), decision: 'approve', edits: [] },
    });
    expect(staleRes.status()).toBe(409);
    expect(((await staleRes.json()) as { code: string }).code).toBe('INTAKE_STALE');
    metrics.recordCheck('n3-intake-stale', 'PASS', 'stale rev -> 409 INTAKE_STALE', 'synthetic');

    // Approve valid rev before rx/lock probes
    expect(
      (
        await request.post(`${API_URL}/v1/sessions/${sess.sessionId}/intake/confirm`, {
          headers: { 'X-Session-Token': sess.patientToken },
          data: { rev: refJson.rev, decision: 'approve', edits: [] },
        })
      ).status()
    ).toBe(200);

    const rxPayload = {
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
      ],
    };

    // n5: VOICE_LOCK_PROHIBITED
    const voiceLockRes = await request.post(`${API_URL}/v1/sessions/${sess.sessionId}/rx/lock`, {
      headers: {
        Authorization: `Bearer ${doctorToken}`,
        'Idempotency-Key': `voice-lock-${sess.sessionId}`,
      },
      data: { ...rxPayload, triggerSource: 'voice' },
    });
    expect(voiceLockRes.status()).toBe(403);
    expect(((await voiceLockRes.json()) as { code: string }).code).toBe('VOICE_LOCK_PROHIBITED');
    metrics.recordCheck('n5-voice-lock-prohibited', 'PASS', '403 VOICE_LOCK_PROHIBITED', 'synthetic');

    // n4: Idempotency-Key replay -> 200 same version, conflict -> 409
    const idemKey = `live-idem-${sess.sessionId}`;
    const lock1 = await request.post(`${API_URL}/v1/sessions/${sess.sessionId}/rx/lock`, {
      headers: { Authorization: `Bearer ${doctorToken}`, 'Idempotency-Key': idemKey },
      data: rxPayload,
    });
    expect(lock1.status()).toBe(201);
    const lock1Json = (await lock1.json()) as { version: number; summary400: string };

    const lockReplay = await request.post(`${API_URL}/v1/sessions/${sess.sessionId}/rx/lock`, {
      headers: { Authorization: `Bearer ${doctorToken}`, 'Idempotency-Key': idemKey },
      data: rxPayload,
    });
    expect(lockReplay.status()).toBe(200);
    const lockReplayJson = (await lockReplay.json()) as { version: number; summary400: string };
    expect(lockReplayJson.version).toBe(lock1Json.version);
    expect(lockReplayJson.summary400).toBe(lock1Json.summary400);

    const lockConflict = await request.post(`${API_URL}/v1/sessions/${sess.sessionId}/rx/lock`, {
      headers: { Authorization: `Bearer ${doctorToken}`, 'Idempotency-Key': idemKey },
      data: {
        ...rxPayload,
        items: [{ ...rxPayload.items[0]!, days: 7 }],
      },
    });
    expect(lockConflict.status()).toBe(409);
    expect(((await lockConflict.json()) as { code: string }).code).toBe('IDEMPOTENCY_CONFLICT');
    metrics.recordCheck('n4-idempotency', 'PASS', 'replay 200 + conflict 409 IDEMPOTENCY_CONFLICT', 'synthetic');

    // n2: /v1/tts 422 (raw text / invalid kind), 403 (role/cross-session), 404 (missing session/item)
    const tts422 = await request.post(`${API_URL}/v1/tts`, {
      headers: { 'X-Session-Token': sess.patientToken },
      data: { sessionId: sess.sessionId, text: 'Arbitrary unapproved text', lang: 'mr-IN' },
    });
    expect([400, 422]).toContain(tts422.status());

    const otherSessRes = await request.post(`${API_URL}/v1/sessions`, {
      headers: { Authorization: `Bearer ${doctorToken}` },
      data: { patientLabel: 'Other Session Patient', lang: 'mr-IN' },
    });
    expect(otherSessRes.status()).toBe(201);
    const otherSess = (await otherSessRes.json()) as { sessionId: string; patientToken: string };

    const tts403 = await request.post(`${API_URL}/v1/tts`, {
      headers: { 'X-Session-Token': otherSess.patientToken },
      data: { sessionId: sess.sessionId, kind: 'rx_item', itemIndex: 0, lang: 'mr-IN' },
    });
    expect(tts403.status()).toBe(403);

    const tts404 = await request.post(`${API_URL}/v1/tts`, {
      headers: { 'X-Session-Token': sess.patientToken },
      data: { sessionId: sess.sessionId, kind: 'rx_item', itemIndex: 99, lang: 'mr-IN' },
    });
    expect(tts404.status()).toBe(404);
    metrics.recordCheck(
      'n2-tts-guards',
      'PASS',
      `statuses=[${tts422.status()}, ${tts403.status()}, ${tts404.status()}]`,
      'synthetic'
    );
  });
});
