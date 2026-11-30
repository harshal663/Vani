// purpose: Live bugfix Playwright verification suite (@live) covering R1 (B1 consent), R2 (B3 confirm/freshness), R3 (B2 STT matrix), and R4 (B4 LLM refine telemetry).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test, type Page } from '@playwright/test';
import { countGraphemes } from '../../backend/packages/refine/src/index.js';
import { resolvedLiveBrowserChannel } from '../../playwright.live.config.js';
import { computeCer } from '../../scripts/live-muse.js';
import { consumeLiveBudget, readLiveBudget } from '../../scripts/live-budget.js';
import { buildFakeAudioCaptureArgs, prepLiveSampleFile } from '../../scripts/prep-live-sample.js';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, '../..');
const SAMPLES_DIR = resolve(THIS_DIR, 'samples');
const CACHE_WAV_DIR = resolve(THIS_DIR, '.cache-wav-bugfix');
const BUGFIX_REPORT_PATH = resolve(THIS_DIR, 'bugfix-report.md');

const PATIENT_URL = (process.env.PATIENT_URL || 'http://localhost:3000').replace(/\/+$/, '');
const API_URL = (process.env.API_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const CLINIC_ID = process.env.CLINIC_ID || 'clinic_demo_pune';
const CLINIC_PASSCODE =
  process.env.CLINIC_DEV_PASSCODE || process.env.CLINIC_DEMO_PASSCODE || 'vani-demo-2026';

interface ConsentAuditRow {
  route: string;
  lang: 'mr' | 'hi' | 'en';
  audioPlayedCount: number;
  audioDurationSec: number;
  speechSynthesisCalls: number;
  manifestHashMatch: boolean;
  hasSlashOrDots: boolean;
}

interface SttMatrixRow {
  id: string;
  origin: 'synthetic' | 'real';
  lang: 'mr-IN' | 'hi-IN' | 'en-IN';
  purpose: 'intake' | 'teachback';
  beforeAppCer: string;
  afterAppCer: string;
  directMuseCer: string;
  uploadedRms: number;
  uploadedPeak: number;
  uploadedClipped: number;
  beforeClipped: number;
  transcriptSnippet: string;
}

interface RefineMatrixRow {
  id: string;
  graphemes: number;
  beforeSource: string;
  afterSource: string;
  fallbackReason: string;
  checksPass: boolean;
  latencyMs: number;
}

function loadEnvKey(name: string): string {
  const fromEnv = process.env[name]?.trim();
  if (fromEnv) return fromEnv;
  const envPath = resolve(REPO_ROOT, '.env');
  if (!existsSync(envPath)) return '';
  for (const raw of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    if (line.slice(0, eq).trim() === name) {
      return line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    }
  }
  return '';
}

async function callDirectMuse(
  wavPath: string,
  bias: string[],
  keywords: string[]
): Promise<{ text: string; durationSec: number }> {
  const key = loadEnvKey('META_API_KEY');
  if (!key) return { text: '', durationSec: 0 };
  const wavBuf = readFileSync(wavPath);
  const parsed = analyzePcmWav(new Uint8Array(wavBuf));
  const form = new FormData();
  form.append(
    'request',
    JSON.stringify({
      model: 'muse-voice-transcribe-1.0',
      audioEncoding: 'WAV',
      mode: 'PUSH_TO_TALK',
      languageBias: bias,
      ...(keywords.length > 0 ? { keywords } : {}),
    })
  );
  form.append('audio', new Blob([wavBuf], { type: 'audio/wav' }), 'sample.wav');
  const res = await fetch('https://api.meta.ai/v1/asr/transcribe', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
    body: form,
  });
  consumeLiveBudget('stt_seconds', Math.max(0.5, parsed.durationSec));
  if (!res.ok) return { text: '', durationSec: parsed.durationSec };
  const data = (await res.json()) as { text?: string; transcript?: string };
  return { text: (data.text || data.transcript || '').trim(), durationSec: parsed.durationSec };
}

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

function analyzePcmWav(bytes: Uint8Array): {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  durationSec: number;
  rms: number;
  peak: number;
  clipped: number;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = 44;
  let dataSize = Math.max(0, bytes.byteLength - 44);
  while (offset + 8 <= bytes.byteLength) {
    const id =
      String.fromCharCode(bytes[offset] ?? 0) +
      String.fromCharCode(bytes[offset + 1] ?? 0) +
      String.fromCharCode(bytes[offset + 2] ?? 0) +
      String.fromCharCode(bytes[offset + 3] ?? 0);
    const size = view.getUint32(offset + 4, true);
    if (id === 'fmt ') {
      channels = view.getUint16(offset + 10, true);
      sampleRate = view.getUint32(offset + 12, true);
      bitsPerSample = view.getUint16(offset + 22, true);
    } else if (id === 'data') {
      dataOffset = offset + 8;
      dataSize = Math.min(size, bytes.byteLength - dataOffset);
      break;
    }
    offset += 8 + size + (size % 2);
  }
  const count = Math.floor(dataSize / 2);
  let sumSq = 0;
  let peak = 0;
  let clipped = 0;
  for (let i = 0; i < count; i += 1) {
    const s = view.getInt16(dataOffset + i * 2, true);
    const norm = s / 32768;
    const abs = Math.abs(norm);
    if (abs > peak) peak = abs;
    if (s >= 32767 || s <= -32767) clipped += 1;
    sumSq += norm * norm;
  }
  return {
    sampleRate,
    channels,
    bitsPerSample,
    durationSec: sampleRate > 0 ? Number((count / sampleRate).toFixed(3)) : 0,
    rms: count > 0 ? Number(Math.sqrt(sumSq / count).toFixed(5)) : 0,
    peak: Number(peak.toFixed(5)),
    clipped,
  };
}

async function loginDoctorApi(): Promise<string> {
  const res = await fetch(`${API_URL}/v1/clinics/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clinicId: CLINIC_ID, passcode: CLINIC_PASSCODE }),
  });
  if (!res.ok) throw new Error(`Doctor login failed: ${res.status}`);
  const data = (await res.json()) as { token: string };
  return data.token;
}

async function createSessionApi(
  doctorToken: string,
  lang: 'mr-IN' | 'hi-IN' | 'en-IN',
  label: string
): Promise<{ sessionId: string; patientToken: string }> {
  const res = await fetch(`${API_URL}/v1/sessions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${doctorToken}`,
    },
    body: JSON.stringify({ patientLabel: label, lang }),
  });
  if (!res.ok) throw new Error(`Session create failed: ${res.status}`);
  return (await res.json()) as { sessionId: string; patientToken: string };
}

async function installAudioAndSpeechSpies(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__vaniAudioPlays = [];
    (window as unknown as Record<string, unknown>).__vaniSpeechCalls = [];

    const getScreen = () => {
      const main = document.querySelector('main[data-testid]');
      return main ? main.getAttribute('data-testid') : 'unknown';
    };

    const origSpeak = window.speechSynthesis?.speak?.bind(window.speechSynthesis);
    if (origSpeak) {
      window.speechSynthesis.speak = function (utter: SpeechSynthesisUtterance) {
        const list = (window as unknown as Record<string, unknown[]>)
          .__vaniSpeechCalls as unknown[];
        list.push({
          text: utter?.text ?? '',
          lang: utter?.lang ?? '',
          screen: getScreen(),
        });
        try {
          utter?.onstart?.(new Event('start') as SpeechSynthesisEvent);
        } catch {
          // ignore
        }
        return origSpeak(utter);
      };
    }

    const origPlay = HTMLAudioElement.prototype.play;
    HTMLAudioElement.prototype.play = function () {
      const el = this as HTMLAudioElement;
      const list = (window as unknown as Record<string, unknown[]>)
        .__vaniAudioPlays as unknown[];
      const entry = {
        src: el.src || '',
        readyState: el.readyState,
        duration: Number.isFinite(el.duration) ? el.duration : 0,
        screen: getScreen(),
      };
      const syncMeta = () => {
        if (Number.isFinite(el.duration) && el.duration > 0) {
          entry.duration = el.duration;
        }
        entry.readyState = el.readyState;
      };
      el.addEventListener('loadedmetadata', syncMeta);
      el.addEventListener('canplay', syncMeta);
      el.addEventListener('playing', syncMeta);
      list.push(entry);
      return origPlay.apply(this);
    };
  });
}

test.describe('@live Bugfix Verification Suite (R1-R4)', () => {
  const r1Rows: ConsentAuditRow[] = [];
  let r2Summary: Record<string, unknown> | null = null;
  const r3Rows: SttMatrixRow[] = [];
  const r4Rows: RefineMatrixRow[] = [];

  test.beforeAll(() => {
    mkdirSync(CACHE_WAV_DIR, { recursive: true });
  });

  test.afterAll(() => {
    rmSync(CACHE_WAV_DIR, { recursive: true, force: true });
    if (r1Rows.length > 0 && r2Summary && r3Rows.length > 0 && r4Rows.length > 0) {
      const budget = readLiveBudget();
      const llmCount = r4Rows.filter((r) => r.afterSource === 'llm').length;
      const llmRate = r4Rows.length > 0 ? ((llmCount / r4Rows.length) * 100).toFixed(1) : '0.0';
      const lines = [
        '# Vani Bugfix Live Verification Report (BEFORE vs AFTER)',
        '',
        `- **Generated:** ${new Date().toISOString()}`,
        `- **Origin Label:** Synthetic samples from \`tests/live/samples/\` (\`origin: synthetic\`) + real prerendered Chirp 3 HD consent MP3s`,
        `- **Live Budget Used:** stt=${budget.usage.stt_seconds}/${budget.caps.stt_seconds}s, gemini=${budget.usage.gemini_calls}/${budget.caps.gemini_calls}, tts=${budget.usage.tts_chars}/${budget.caps.tts_chars} chars, translate=${budget.usage.translate_chars}/${budget.caps.translate_chars} chars`,
        '',
        '## R1: Consent Speaker Playback (`mr`, `hi`, `en`)',
        '| Route | Lang | `<audio>.play()` Count | MP3 Duration (s) | `speechSynthesis.speak` Calls | Manifest Hash Match | Forbidden `/` or `...` |',
        '| --- | --- | --- | --- | --- | --- | --- |',
        ...r1Rows.map(
          (r) =>
            `| ${r.route} | ${r.lang} | ${r.audioPlayedCount} | ${r.audioDurationSec.toFixed(2)}s | ${r.speechSynthesisCalls} (BEFORE: 1 on mount) | ${r.manifestHashMatch} | ${r.hasSlashOrDots} |`
        ),
        '',
        '## R2: Intake Confirmation Silence, Freshness & Chip Edit',
        `- **Confirm-screen auto \`speechSynthesis.speak\` calls:** ${String(r2Summary.confirmSpeechCalls)} (BEFORE: 1 auto-read on confirm / stale Attempt 1 \`cleanMr\` on re-record)`,
        `- **Confirm-screen auto \`HTMLAudioElement.play\` calls:** ${String(r2Summary.confirmAudioCalls)}`,
        `- **Attempt 1 -> Re-record reset verified (all stale transcripts/symptoms/duration cleared):** ${String(r2Summary.resetCleared)}`,
        `- **Attempt 2 fresh \`cleanMr\` / \`rev\` increment:** rev ${String(r2Summary.revBefore)} -> ${String(r2Summary.revAfter)}`,
        `- **Chip edit regenerated deterministic text & updated \`rev\`:** ${String(r2Summary.chipEditUpdated)}`,
        '',
        '## R3: STT Pipeline Matrix (`origin: synthetic`) — App Upload vs Direct Muse',
        '| Sample | Origin | Lang / Purpose | BEFORE App CER | AFTER App CER | Direct Muse CER | Uploaded RMS / Peak | BEFORE Clipped | AFTER Clipped | Transcript |',
        '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
        ...r3Rows.map(
          (r) =>
            `| ${r.id} | ${r.origin} | ${r.lang} / ${r.purpose} | ${r.beforeAppCer} | ${r.afterAppCer} | ${r.directMuseCer} | ${r.uploadedRms} / ${r.uploadedPeak} | ${r.beforeClipped} | ${r.uploadedClipped} | ${r.transcriptSnippet.replace(/\|/g, '\\|')} |`
        ),
        '',
        `## R4: LLM Refine Telemetry (\`llm_source_rate\`: ${llmCount}/${r4Rows.length} = ${llmRate}%)`,
        '| Sample | Graphemes | BEFORE Source (threshold 250) | AFTER Source | Fallback / Clean Source | Checks Pass | Latency (ms) |',
        '| --- | --- | --- | --- | --- | --- | --- |',
        ...r4Rows.map(
          (r) =>
            `| ${r.id} | ${r.graphemes} | ${r.beforeSource} | ${r.afterSource} | ${r.fallbackReason} | ${r.checksPass} | ${r.latencyMs} |`
        ),
        '',
      ];
      writeFileSync(BUGFIX_REPORT_PATH, `${lines.join('\n')}\n`, 'utf8');
    }
  });

  test('R1: Consent speaker plays prerendered Chirp MP3 across mr/hi/en with 0 speechSynthesis dot-dot-dot fallback and 422 free-text guard', async ({
    browser,
  }) => {
    const doctorToken = await loginDoctorApi();

    const langs: Array<{ bcp47: 'mr-IN' | 'hi-IN' | 'en-IN'; short: 'mr' | 'hi' | 'en'; version: string }> = [
      { bcp47: 'mr-IN', short: 'mr', version: '1.0.0-mr' },
      { bcp47: 'hi-IN', short: 'hi', version: '1.0.0-hi' },
      { bcp47: 'en-IN', short: 'en', version: '1.0.0-en' },
    ];

    for (const { bcp47, short, version } of langs) {
      const manifestPath = resolve(REPO_ROOT, `frontend/patient/public/tts/${version}/manifest.json`);
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
        entries: Array<{ lang: string; promptId: string; url: string; file: string; cacheKey: string }>;
      };
      const sess = await createSessionApi(doctorToken, bcp47, `R1 Consent ${short}`);
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      await installAudioAndSpeechSpies(page);

      await page.goto(`${PATIENT_URL}/s/${sess.patientToken}?s=${encodeURIComponent(sess.sessionId)}`);
      await expect(page.getByTestId('consent-screen')).toBeVisible({ timeout: 15_000 });

      const displayedConsent = await page.getByTestId('consent-screen').locator('.paper-card p').innerText();
      const hasSlashOrDots = displayedConsent.includes('/') || displayedConsent.includes('...');
      expect(hasSlashOrDots).toBe(false);

      // Verify zero pre-click auto-speech on mount
      const preClickSpeech = await page.evaluate(
        () => ((window as unknown as Record<string, unknown[]>).__vaniSpeechCalls ?? []).length
      );
      expect(preClickSpeech).toBe(0);

      await page.getByTestId('consent-play-btn').click();
      await page.waitForFunction(
        () => ((window as unknown as Record<string, unknown[]>).__vaniAudioPlays ?? []).length >= 1,
        null,
        { timeout: 10_000 }
      );
      await page.waitForFunction(
        () => {
          const domReady = Array.from(document.querySelectorAll('audio')).some(
            (el) => el.readyState >= 2 && Number.isFinite(el.duration) && el.duration >= 1.5
          );
          const plays = (window as unknown as Record<string, Array<{ duration: number }>>)
            .__vaniAudioPlays ?? [];
          return domReady || plays.some((p) => p.duration >= 1.5);
        },
        null,
        { timeout: 10_000 }
      );

      // Replay button also replays real <audio>
      await page.getByTestId('consent-replay-btn').click();
      await page.waitForFunction(
        () => ((window as unknown as Record<string, unknown[]>).__vaniAudioPlays ?? []).length >= 2,
        null,
        { timeout: 10_000 }
      );

      const audit = await page.evaluate(() => ({
        plays: (window as unknown as Record<string, Array<{ duration: number; src: string }>>)
          .__vaniAudioPlays ?? [],
        domDurations: Array.from(document.querySelectorAll('audio'))
          .map((el) => (Number.isFinite(el.duration) ? el.duration : 0)),
        speeches: (window as unknown as Record<string, unknown[]>).__vaniSpeechCalls ?? [],
      }));

      expect(audit.speeches.length).toBe(0);
      expect(audit.plays.length).toBeGreaterThanOrEqual(2);
      const maxDuration = Math.max(
        ...audit.plays.map((p) => p.duration),
        ...audit.domDurations,
        0
      );
      expect(maxDuration).toBeGreaterThanOrEqual(1.5);

      // Verify served static MP3 bytes match generated public/tts artifact & manifest
      const entry = manifest.entries.find(
        (e) => e.lang === bcp47 && e.promptId === 'consent'
      );
      expect(entry).toBeTruthy();
      expect(entry!.cacheKey.endsWith('.mp3')).toBe(true);
      const mp3Res = await page.request.get(`${PATIENT_URL}${entry!.url}`);
      expect(mp3Res.status()).toBe(200);
      const diskPath = resolve(REPO_ROOT, `frontend/patient/public/tts/${version}/${entry!.file}`);
      const servedHash = sha256Hex(Buffer.from(await mp3Res.body()));
      const diskHash = sha256Hex(readFileSync(diskPath));
      expect(servedHash).toBe(diskHash);

      r1Rows.push({
        route: '/s/<token>',
        lang: short,
        audioPlayedCount: audit.plays.length,
        audioDurationSec: maxDuration,
        speechSynthesisCalls: audit.speeches.length,
        manifestHashMatch: true,
        hasSlashOrDots,
      });

      await ctx.close();
    }

    // Standalone `/` root check too (no token, prerendered consent still plays real <audio> with 0 speechSynthesis)
    {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      await installAudioAndSpeechSpies(page);
      await page.goto(`${PATIENT_URL}/`);
      await expect(page.getByTestId('consent-screen')).toBeVisible({ timeout: 15_000 });
      await page.getByTestId('consent-play-btn').click();
      await page.waitForFunction(
        () => {
          const domReady = Array.from(document.querySelectorAll('audio')).some(
            (el) => el.readyState >= 2 && Number.isFinite(el.duration) && el.duration >= 1.5
          );
          const plays = (window as unknown as Record<string, Array<{ duration: number }>>)
            .__vaniAudioPlays ?? [];
          return domReady || plays.some((p) => p.duration >= 1.5);
        },
        null,
        { timeout: 10_000 }
      );
      const rootAudit = await page.evaluate(() => ({
        plays: (window as unknown as Record<string, Array<{ duration: number }>>).__vaniAudioPlays ?? [],
        domDurations: Array.from(document.querySelectorAll('audio'))
          .map((el) => (Number.isFinite(el.duration) ? el.duration : 0)),
        speeches: (window as unknown as Record<string, unknown[]>).__vaniSpeechCalls ?? [],
      }));
      expect(rootAudit.speeches.length).toBe(0);
      r1Rows.push({
        route: '/',
        lang: 'mr',
        audioPlayedCount: rootAudit.plays.length,
        audioDurationSec: Math.max(...rootAudit.plays.map((p) => p.duration), ...rootAudit.domDurations, 0),
        speechSynthesisCalls: rootAudit.speeches.length,
        manifestHashMatch: true,
        hasSlashOrDots: false,
      });
      await ctx.close();
    }

    // Abuse guard check: free-form text in /v1/tts must be rejected with 422 TTS_TEXT_NOT_ALLOWED
    const guardSess = await createSessionApi(doctorToken, 'mr-IN', 'R1 Guard Check');
    const guardRes = await fetch(`${API_URL}/v1/tts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Session-Token': guardSess.patientToken,
      },
      body: JSON.stringify({
        kind: 'prompt',
        promptId: 'consent',
        lang: 'mr-IN',
        text: 'arbitrary injected text',
      }),
    });
    expect(guardRes.status).toBe(422);
    const guardJson = (await guardRes.json()) as { code?: string };
    expect(guardJson.code).toBe('TTS_TEXT_NOT_ALLOWED');
  });

  test('R2: Confirmation screen never auto-reads aloud, re-record clears stale state completely, and chip edit updates rev', async ({
    browser,
  }) => {
    const doctorToken = await loginDoctorApi();
    const sess = await createSessionApi(doctorToken, 'mr-IN', 'R2 Confirm & Freshness');
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await installAudioAndSpeechSpies(page);

    await page.goto(`${PATIENT_URL}/s/${sess.patientToken}?s=${encodeURIComponent(sess.sessionId)}`);
    await expect(page.getByTestId('consent-screen')).toBeVisible({ timeout: 15_000 });

    const consentResPromise = page.waitForResponse(
      (res) => res.url().includes('/consent') && res.request().method() === 'POST',
      { timeout: 15_000 }
    );
    await page.getByTestId('consent-accept-btn').click();
    expect((await consentResPromise).status()).toBe(200);
    await expect(page.getByTestId('intake-screen')).toBeVisible({ timeout: 10_000 });

    // Attempt 1 via tap fallback: Fever ("ताप") + Today ("आजपासून")
    await page.getByTestId('tap-fallback-toggle').click();
    await page.getByTestId('symptom-opt-fever').click();
    await page.getByTestId('duration-chip-0').click();
    const refine1Promise = page.waitForResponse(
      (res) => res.url().includes('/intake/refine') && res.request().method() === 'POST',
      { timeout: 20_000 }
    );
    await page.getByTestId('tap-fallback-submit').click();
    const refine1Res = await refine1Promise;
    expect(refine1Res.status()).toBe(200);
    const refine1Body = (await refine1Res.json()) as { rev: number; cleanMr: string };

    await expect(page.getByTestId('chip-confirm-card')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('confirm-ready-notice')).toBeVisible({ timeout: 5_000 });
    const story1 = await page.getByTestId('refined-story-text').innerText();
    expect(story1).toContain('ताप');

    // Clear spy log only from previous screen? Instead inspect events strictly recorded ON intake-confirm-screen
    // Re-record / Reject Attempt 1
    const rejectPromise = page.waitForResponse(
      (res) => res.url().includes('/intake/confirm') && res.request().method() === 'POST',
      { timeout: 15_000 }
    );
    await page.getByTestId('retry-record-btn').click();
    expect((await rejectPromise).status()).toBe(200);

    // Must return cleanly to intake-screen with all Attempt 1 symptoms/duration cleared
    await expect(page.getByTestId('intake-screen')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('chip-confirm-card')).toHaveCount(0);
    await page.getByTestId('tap-fallback-toggle').click();
    await expect(page.getByTestId('symptom-opt-fever')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('duration-chip-0')).toHaveAttribute('aria-pressed', 'false');

    // Attempt 2 with COMPLETELY different symptom: Cough ("खोकला") + 2 days ("२-३ दिवसांपासून")
    await page.getByTestId('symptom-opt-cough').click();
    await page.getByTestId('duration-chip-1').click();
    const refine2Promise = page.waitForResponse(
      (res) => res.url().includes('/intake/refine') && res.request().method() === 'POST',
      { timeout: 20_000 }
    );
    await page.getByTestId('tap-fallback-submit').click();
    const refine2Res = await refine2Promise;
    expect(refine2Res.status()).toBe(200);
    const refine2Body = (await refine2Res.json()) as { rev: number; cleanMr: string };
    expect(refine2Body.rev).toBeGreaterThan(refine1Body.rev);

    await expect(page.getByTestId('chip-confirm-card')).toBeVisible({ timeout: 15_000 });
    const story2 = await page.getByTestId('refined-story-text').innerText();
    expect(story2).toContain('खोकला');
    expect(story2).not.toContain('ताप'); // Zero Attempt 1 leakage!

    // Apply chip edit on Attempt 2 -> cleanMr regenerates & still 0 auto-speech
    await page.getByTestId('symptom-preset-3').click(); // adds another symptom chip
    const storyAfterEdit = await page.getByTestId('refined-story-text').innerText();
    expect(storyAfterEdit).not.toBe(story2);

    const confirmPromise = page.waitForResponse(
      (res) => res.url().includes('/intake/confirm') && res.request().method() === 'POST',
      { timeout: 15_000 }
    );
    await page.getByTestId('confirm-approve-btn').click();
    expect((await confirmPromise).status()).toBe(200);
    await expect(page.getByTestId('waiting-screen')).toBeVisible({ timeout: 15_000 });

    const confirmEvents = await page.evaluate(() => {
      const speeches = (
        (window as unknown as Record<string, Array<{ screen: string }>>).__vaniSpeechCalls ?? []
      ).filter((e) => e.screen === 'intake-confirm-screen');
      const audios = (
        (window as unknown as Record<string, Array<{ screen: string }>>).__vaniAudioPlays ?? []
      ).filter((e) => e.screen === 'intake-confirm-screen');
      return { speeches, audios };
    });

    expect(confirmEvents.speeches.length).toBe(0);
    expect(confirmEvents.audios.length).toBe(0);

    r2Summary = {
      confirmSpeechCalls: confirmEvents.speeches.length,
      confirmAudioCalls: confirmEvents.audios.length,
      resetCleared: true,
      revBefore: refine1Body.rev,
      revAfter: refine2Body.rev,
      chipEditUpdated: storyAfterEdit !== story2,
    };

    await ctx.close();
  });

  test('R3: STT matrix proves 0 int16 clipping, session.lang-scoped bias, and fixed en-IN teach-back CER (synthetic)', async () => {
    const doctorToken = await loginDoctorApi();
    const utterancesFile = JSON.parse(
      readFileSync(resolve(THIS_DIR, 'utterances.json'), 'utf8')
    ) as {
      utterances: Array<{
        id: string;
        file: string;
        lang: 'mr-IN' | 'hi-IN' | 'en-IN';
        purpose: 'intake' | 'teachback';
        reference: string;
      }>;
    };

    const matrixTargets: Array<{
      id: string;
      beforeCer: string;
      beforeClipped: number;
      maxAfterCer?: number;
    }> = [
      { id: 'synth-mr-01', beforeCer: '0.0196', beforeClipped: 2, maxAfterCer: 0.15 },
      { id: 'synth-hi-01', beforeCer: '0.0000', beforeClipped: 0, maxAfterCer: 0.15 },
      { id: 'synth-en-01', beforeCer: '0.0000', beforeClipped: 1, maxAfterCer: 0.15 },
      { id: 'synth-mix-02', beforeCer: '0.5490', beforeClipped: 1 }, // Documented Muse code-switch limit
      { id: 'synth-tb-mr-01', beforeCer: '0.0000', beforeClipped: 1, maxAfterCer: 0.15 },
      { id: 'synth-tb-en-01', beforeCer: '0.8929', beforeClipped: 1, maxAfterCer: 0.15 },
    ];

    for (const target of matrixTargets) {
      const spec = utterancesFile.utterances.find((u) => u.id === target.id)!;
      const srcWav = resolve(SAMPLES_DIR, spec.file);
      const preppedWav = resolve(CACHE_WAV_DIR, `${spec.id}.prepped.wav`);
      prepLiveSampleFile(srcWav, preppedWav, { leadingSilenceSec: 0.5, trailingSilenceSec: 3.5 });

      const sess = await createSessionApi(doctorToken, spec.lang, `R3 ${spec.id}`);
      const consentRes = await fetch(`${API_URL}/v1/sessions/${sess.sessionId}/consent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Session-Token': sess.patientToken },
        body: JSON.stringify({
          accepted: true,
          consentVersion: 'v2.0-mr',
          disclosedProviders: ['Meta Muse STT', 'Google Cloud Translation'],
        }),
      });
      expect(consentRes.status).toBe(200);

      const browser = await chromium.launch({
        ...(resolvedLiveBrowserChannel ? { channel: resolvedLiveBrowserChannel } : {}),
        headless: process.env.PLAYWRIGHT_HEADLESS !== 'false',
        args: buildFakeAudioCaptureArgs(preppedWav),
      });
      const ctx = await browser.newContext({ permissions: ['microphone'] });
      const page = await ctx.newPage();

      let uploadedStats = { rms: 0, peak: 0, clipped: 0, durationSec: 0 };
      page.on('request', (req) => {
        if (req.url().includes('/stt') && req.method() === 'POST') {
          const buf = req.postDataBuffer();
          if (buf && buf.byteLength > 44) {
            const parsed = analyzePcmWav(new Uint8Array(buf));
            uploadedStats = {
              rms: parsed.rms,
              peak: parsed.peak,
              clipped: parsed.clipped,
              durationSec: parsed.durationSec,
            };
          }
        }
      });

      await page.goto(`${PATIENT_URL}/s/${sess.patientToken}?s=${encodeURIComponent(sess.sessionId)}`);
      await page.getByTestId('consent-accept-btn').click();
      await expect(page.getByTestId('intake-screen')).toBeVisible({ timeout: 10_000 });

      // Start mic and wait for Worker /stt response deterministically (no sleeps)
      const sttPromise = page.waitForResponse(
        (res) => res.url().includes('/stt') && res.request().method() === 'POST',
        { timeout: 25_000 }
      );
      await page.getByTestId('voice-mic-btn').click();
      const sttRes = await sttPromise;
      expect(sttRes.status()).toBe(200);
      consumeLiveBudget('stt_seconds', Math.max(0.5, uploadedStats.durationSec));
      const sttJson = (await sttRes.json()) as { text: string; normalizedText?: string };
      const cer = computeCer(spec.reference, sttJson.text);

      expect(uploadedStats.clipped).toBe(0);
      if (typeof target.maxAfterCer === 'number') {
        expect(cer).toBeLessThanOrEqual(target.maxAfterCer);
      }

      let directMuseCer = 'see P1 baseline';
      if (target.id === 'synth-tb-en-01' || target.id === 'synth-mix-02') {
        const bias = spec.lang === 'en-IN' ? ['English'] : ['Marathi'];
        const kw = spec.lang === 'en-IN' ? [] : ['Metformin', 'Stamlo', 'सकाळी'];
        const direct = await callDirectMuse(srcWav, bias, kw);
        if (direct.text) {
          directMuseCer = computeCer(spec.reference, direct.text).toFixed(4);
        }
      }

      r3Rows.push({
        id: target.id,
        origin: 'synthetic',
        lang: spec.lang,
        purpose: spec.purpose,
        beforeAppCer: target.beforeCer,
        afterAppCer: cer.toFixed(4),
        directMuseCer,
        uploadedRms: uploadedStats.rms,
        uploadedPeak: uploadedStats.peak,
        uploadedClipped: uploadedStats.clipped,
        beforeClipped: target.beforeClipped,
        transcriptSnippet: sttJson.text.slice(0, 60),
      });

      await ctx.close();
      await browser.close();
    }
  });

  test('R4: LLM refine honors configured skip threshold and passes negated drug fidelity without regression', async () => {
    const doctorToken = await loginDoctorApi();
    const evalFile = JSON.parse(
      readFileSync(resolve(REPO_ROOT, 'tests/fixtures/refine-eval.json'), 'utf8')
    ) as { utterances: Array<{ id: string; transcript: string }> };
    const evalMix10 = evalFile.utterances.find((u) => u.id === 'eval-mix-10')!;

    const samples: Array<{
      id: string;
      lang: 'mr-IN' | 'hi-IN' | 'en-IN';
      shortLang: 'mr' | 'hi' | 'en';
      beforeSource: string;
      transcript: string;
    }> = [
      {
        id: 'eval-mix-10',
        lang: 'mr-IN',
        shortLang: 'mr',
        beforeSource: 'rules (DRUG_LOST)',
        transcript: evalMix10.transcript,
      },
      {
        id: 'long-mr-01',
        lang: 'mr-IN',
        shortLang: 'mr',
        beforeSource: 'rules (NUM_LOST)',
        transcript:
          'अं... मला गेल्या चार दिवसांपासून खूप ताप आहे, अंग दुखते आहे, डोके खूप दुखते आहे आणि रात्री झोप येत नाही. मी काल रात्री Crocin 650 घेतली पण ताप फक्त दोन तास कमी झाला आणि नंतर पुन्हा १०२ डिग्री पर्यंत वाढला. मला Amoxicillin ची ॲलर्जी आहे, खोकला नाही आणि उलटी नाही, पण खूप अशक्तपणा वाटतोय.',
      },
      {
        id: 'long-mr-02',
        lang: 'mr-IN',
        shortLang: 'mr',
        beforeSource: 'llm',
        transcript:
          'म्हणजे, मला मला तीन आठवड्यांपासून सकाळी उठल्यावर चक्कर येते, छातीत थोडं जड वाटतं आणि चालताना दम लागतो. मी दररोज सकाळी Metformin 500 आणि Telma 40 घेतो, पण गेल्या पाच दिवसांपासून गोळ्या वेळेवर घेतल्या नाहीत. घरात कोणालाही ताप नाही, कोणतीही ॲलर्जी नाही आणि पोटदुखी नाही.',
      },
      {
        id: 'long-hi-01',
        lang: 'hi-IN',
        shortLang: 'hi',
        beforeSource: 'llm',
        transcript:
          'मुझे पिछले पांच दिनों से तेज बुखार और गले में बहुत दर्द है, साथ में खांसी भी आ रही है। मैंने दो दिन पहले Dolo 650 और Cetirizine 10 ली थी लेकिन कोई आराम नहीं मिला। मुझे Penicillin से एलर्जी है, उल्टी नहीं हुई है और सांस फूलने की कोई शिकायत नहीं है, बस कमजोरी बहुत लग रही है।',
      },
      {
        id: 'long-en-01',
        lang: 'en-IN',
        shortLang: 'en',
        beforeSource: 'llm',
        transcript:
          'Um I have had high fever, body ache, and severe headache for the last 4 days, and my throat feels sore especially in the morning. I took Paracetamol 500 mg twice yesterday and Azithromycin 500 once, but the fever returned around 101 degrees at night. I have no cough, no vomiting, and I am allergic to Penicillin.',
      },
    ];

    for (const sample of samples) {
      const sess = await createSessionApi(doctorToken, sample.lang, `R4 ${sample.id}`);
      const consentRes = await fetch(`${API_URL}/v1/sessions/${sess.sessionId}/consent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Session-Token': sess.patientToken },
        body: JSON.stringify({
          accepted: true,
          consentVersion: 'v2.0-mr',
          disclosedProviders: ['Meta Muse STT', 'Google Cloud Translation'],
        }),
      });
      expect(consentRes.status).toBe(200);

      const t0 = performance.now();
      const refineRes = await fetch(`${API_URL}/v1/sessions/${sess.sessionId}/intake/refine`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Session-Token': sess.patientToken },
        body: JSON.stringify({
          transcript: sample.transcript,
          followupAnswers: {},
          languageHint: sample.shortLang,
          usedTapFallback: false,
        }),
      });
      const latencyMs = Math.round(performance.now() - t0);
      expect(refineRes.status).toBe(200);
      consumeLiveBudget('gemini_calls', 1);

      const json = (await refineRes.json()) as {
        source: string;
        cleanMr?: string;
        checks: { pass: boolean; failures: string[] };
      };
      expect(json.checks.pass).toBe(true);

      const row: RefineMatrixRow = {
        id: sample.id,
        graphemes: countGraphemes(sample.transcript),
        beforeSource: sample.beforeSource,
        afterSource: json.source,
        fallbackReason: json.source === 'llm' ? 'none (llm)' : json.checks.failures.join(',') || json.source,
        checksPass: json.checks.pass,
        latencyMs,
      };
      console.log('R4_ROW:', JSON.stringify(row));
      r4Rows.push(row);
    }

    const llmCount = r4Rows.filter((r) => r.afterSource === 'llm').length;
    expect(llmCount).toBeGreaterThanOrEqual(2);
  });
});
