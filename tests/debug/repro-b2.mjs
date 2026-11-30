// purpose: Playwright fake-mic script capturing exact patient-uploaded WAVs vs original samples and checking B2 STT behavior.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, '../..');
const SAMPLES_DIR = resolve(REPO_ROOT, 'tests/live/samples');
const CAPTURES_DIR = resolve(REPO_ROOT, '.debug-captures');
const BUDGET_PATH = resolve(REPO_ROOT, '.live-budget.json');
const HARD_STT_CAP_SEC = 250;

const API_URL = (process.env.API_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const PATIENT_URL = (process.env.PATIENT_URL || 'http://localhost:3000').replace(/\/+$/, '');
const CLINIC_ID = process.env.CLINIC_ID || 'clinic_demo_pune';

const DEFAULT_SAMPLES = [
  { id: 'synth-mr-01', file: 'synth-mr-01.wav', lang: 'mr-IN' },
  { id: 'synth-hi-01', file: 'synth-hi-01.wav', lang: 'hi-IN' },
  { id: 'synth-en-01', file: 'synth-en-01.wav', lang: 'en-IN' },
  { id: 'synth-mix-02', file: 'synth-mix-02.wav', lang: 'mr-IN' },
  { id: 'synth-tb-mr-01', file: 'synth-tb-mr-01.wav', lang: 'mr-IN' },
  { id: 'synth-tb-en-01', file: 'synth-tb-en-01.wav', lang: 'en-IN' },
];

function loadDotEnv() {
  const envPath = resolve(REPO_ROOT, '.env');
  if (!existsSync(envPath)) return;
  for (const raw of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

function readBudget() {
  if (!existsSync(BUDGET_PATH)) {
    return {
      caps: { stt_seconds: 900, gemini_calls: 100, tts_chars: 30000, translate_chars: 30000 },
      usage: { stt_seconds: 0, gemini_calls: 0, tts_chars: 0, translate_chars: 0 },
    };
  }
  return JSON.parse(readFileSync(BUDGET_PATH, 'utf8'));
}

function recordBudgetStt(sec) {
  const state = readBudget();
  const projected = Number((Number(state.usage.stt_seconds || 0) + sec).toFixed(3));
  if (projected > HARD_STT_CAP_SEC || projected > Number(state.caps.stt_seconds || 900)) {
    throw new Error(`Budget cap would be exceeded: ${projected} > ${HARD_STT_CAP_SEC}`);
  }
  state.usage.stt_seconds = projected;
  writeFileSync(BUDGET_PATH, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  return state;
}

function writeAscii(view, offset, text) {
  for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
}

function readFourCC(bytes, offset) {
  return String.fromCharCode(bytes[offset] ?? 0, bytes[offset + 1] ?? 0, bytes[offset + 2] ?? 0, bytes[offset + 3] ?? 0);
}

function analyzeWav(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= bytes.byteLength) {
    const id = readFourCC(bytes, offset);
    const size = view.getUint32(offset + 4, true);
    const payloadStart = offset + 8;
    if (id === 'fmt ') {
      audioFormat = view.getUint16(payloadStart, true);
      channels = view.getUint16(payloadStart + 2, true);
      sampleRate = view.getUint32(payloadStart + 4, true);
      bitsPerSample = view.getUint16(payloadStart + 14, true);
    } else if (id === 'data') {
      dataOffset = payloadStart;
      dataSize = Math.min(size, bytes.byteLength - payloadStart);
      break;
    }
    offset = payloadStart + size + (size % 2);
  }

  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = channels * bytesPerSample;
  const sampleCount = Math.floor(dataSize / blockAlign);
  const samples = new Float32Array(sampleCount);

  let sum = 0;
  let sumSq = 0;
  let peak = 0;
  let clippingSamples = 0;

  for (let i = 0; i < sampleCount; i += 1) {
    const i16 = view.getInt16(dataOffset + i * blockAlign, true);
    if (i16 === 32767 || i16 === -32768) clippingSamples += 1;
    const val = i16 / 32768;
    samples[i] = val;
    sum += val;
    sumSq += val * val;
    const abs = Math.abs(val);
    if (abs > peak) peak = abs;
  }

  const durationSec = sampleCount / sampleRate;
  const rms = sampleCount > 0 ? Math.sqrt(sumSq / sampleCount) : 0;
  const dcOffset = sampleCount > 0 ? sum / sampleCount : 0;

  const winSamples = Math.max(1, Math.round((sampleRate * 20) / 1000));
  const frameCount = Math.ceil(sampleCount / winSamples);
  let firstActive = -1;
  let lastActive = -1;
  for (let f = 0; f < frameCount; f += 1) {
    const start = f * winSamples;
    const end = Math.min(sampleCount, start + winSamples);
    let fSq = 0;
    for (let i = start; i < end; i += 1) fSq += samples[i] * samples[i];
    if (Math.sqrt(fSq / (end - start)) >= 0.01) {
      if (firstActive === -1) firstActive = f;
      lastActive = f;
    }
  }

  const firstSpeechMs = firstActive >= 0 ? Math.round(((firstActive * winSamples) / sampleRate) * 1000) : null;
  const lastSpeechMs = lastActive >= 0 ? Math.round((((lastActive + 1) * winSamples) / sampleRate) * 1000) : null;

  return {
    sampleRate,
    channels,
    bitsPerSample,
    audioFormat,
    byteLength: bytes.byteLength,
    dataSize,
    durationSec: Number(durationSec.toFixed(3)),
    rms: Number(rms.toFixed(5)),
    peak: Number(peak.toFixed(5)),
    dcOffset: Number(dcOffset.toFixed(6)),
    clippingSamples,
    firstSpeechMs,
    lastSpeechMs,
  };
}

function buildFakeMicPaddedWav(srcPath, dstPath, leadSec = 0.5, trailSec = 3.0) {
  const srcBytes = new Uint8Array(readFileSync(srcPath));
  const meta = analyzeWav(srcBytes);
  const view = new DataView(srcBytes.buffer, srcBytes.byteOffset, srcBytes.byteLength);
  let offset = 12;
  let dataOffset = 44;
  let dataSize = meta.dataSize;
  while (offset + 8 <= srcBytes.byteLength) {
    const id = readFourCC(srcBytes, offset);
    const size = view.getUint32(offset + 4, true);
    if (id === 'data') {
      dataOffset = offset + 8;
      dataSize = Math.min(size, srcBytes.byteLength - dataOffset);
      break;
    }
    offset = offset + 8 + size + (size % 2);
  }
  const leadBytes = Math.round(leadSec * meta.sampleRate) * 2;
  const trailBytes = Math.round(trailSec * meta.sampleRate) * 2;
  const totalData = leadBytes + dataSize + trailBytes;
  const out = new Uint8Array(44 + totalData);
  const ov = new DataView(out.buffer);
  writeAscii(ov, 0, 'RIFF');
  ov.setUint32(4, 36 + totalData, true);
  writeAscii(ov, 8, 'WAVE');
  writeAscii(ov, 12, 'fmt ');
  ov.setUint32(16, 16, true);
  ov.setUint16(20, 1, true);
  ov.setUint16(22, 1, true);
  ov.setUint32(24, meta.sampleRate, true);
  ov.setUint32(28, meta.sampleRate * 2, true);
  ov.setUint16(32, 2, true);
  ov.setUint16(34, 16, true);
  writeAscii(ov, 36, 'data');
  ov.setUint32(40, totalData, true);
  out.set(srcBytes.subarray(dataOffset, dataOffset + dataSize), 44 + leadBytes);
  writeFileSync(dstPath, out);
  return { meta, paddedDurationSec: totalData / (meta.sampleRate * 2) };
}

async function loginDoctorApi() {
  const passcode = process.env.CLINIC_DEV_PASSCODE || process.env.CLINIC_DEMO_PASSCODE || 'vani-demo-2026';
  const res = await fetch(`${API_URL}/v1/clinics/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clinicId: CLINIC_ID, passcode }),
  });
  if (!res.ok) throw new Error(`Clinic login failed: HTTP ${res.status}`);
  const data = await res.json();
  return data.token;
}

async function createSessionApi(doctorToken, lang, label) {
  const res = await fetch(`${API_URL}/v1/sessions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${doctorToken}`,
    },
    body: JSON.stringify({ patientLabel: label, lang }),
  });
  if (!res.ok) throw new Error(`Create session failed: HTTP ${res.status}`);
  return res.json();
}

async function deleteSessionApi(doctorToken, sessionId) {
  await fetch(`${API_URL}/v1/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${doctorToken}` },
  }).catch(() => {});
}

function loadExpectedMap() {
  const path = resolve(SAMPLES_DIR, 'expected.json');
  const parsed = JSON.parse(readFileSync(path, 'utf8'));
  const map = new Map();
  for (const s of parsed.samples || []) map.set(s.file, s);
  return map;
}

function resolveChannel() {
  return existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome') ? 'chrome' : undefined;
}

async function runSampleThroughPatientApp(doctorToken, spec, expected) {
  const srcPath = resolve(SAMPLES_DIR, spec.file);
  const fakeMicPath = resolve(CAPTURES_DIR, `${spec.id}.fakemic.wav`);
  const uploadedPath = resolve(CAPTURES_DIR, `${spec.id}.uploaded.wav`);
  const { meta: origStats } = buildFakeMicPaddedWav(srcPath, fakeMicPath, 0.5, 3.0);

  const budgetBefore = readBudget();
  if (budgetBefore.usage.stt_seconds + origStats.durationSec + 1 > HARD_STT_CAP_SEC) {
    throw new Error(`Budget guard stopped before ${spec.id}: ${budgetBefore.usage.stt_seconds}s used`);
  }

  const session = await createSessionApi(doctorToken, spec.lang, `B2-${spec.id}`);
  const channel = resolveChannel();
  const browser = await chromium.launch({
    ...(channel ? { channel } : {}),
    headless: true,
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${fakeMicPath}%noloop`,
    ],
  });

  try {
    const context = await browser.newContext({ permissions: ['microphone'] });
    const page = await context.newPage();

    let capturedReq = null;
    let capturedRes = null;

    page.on('request', async (req) => {
      if (req.method() === 'POST' && req.url().includes(`/v1/sessions/${session.sessionId}/stt`)) {
        const buf = req.postDataBuffer();
        const headers = await req.allHeaders().catch(() => req.headers());
        capturedReq = {
          url: req.url(),
          contentType: headers['content-type'] || null,
          contentLengthHeader: headers['content-length'] || null,
          bodyByteLength: buf ? buf.byteLength : 0,
          buf,
        };
      }
    });

    page.on('response', async (res) => {
      if (res.request().method() === 'POST' && res.url().includes(`/v1/sessions/${session.sessionId}/stt`)) {
        let json = null;
        try {
          json = await res.json();
        } catch {
          json = null;
        }
        capturedRes = { status: res.status(), json };
      }
    });

    page.on('console', (msg) => {
      if (msg.type() === 'error') console.error('[browser error]', msg.text());
    });
    page.on('pageerror', (err) => {
      console.error('[pageerror]', err.message);
    });

    const targetUrl = `${PATIENT_URL}/s/${encodeURIComponent(session.patientToken)}?s=${encodeURIComponent(session.sessionId)}`;
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('consent-accept-btn').waitFor({ state: 'visible', timeout: 15000 });
    const consentResPromise = page.waitForResponse(
      (r) => r.url().includes(`/v1/sessions/${session.sessionId}/consent`) && r.request().method() === 'POST',
      { timeout: 15000 }
    );
    await page.getByTestId('consent-accept-btn').click();
    await consentResPromise;

    await page.getByTestId('voice-mic-btn').waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForFunction(
      () => {
        const btn = document.querySelector('[data-testid="voice-mic-btn"]');
        return Boolean(btn && !btn.hasAttribute('disabled'));
      },
      null,
      { timeout: 15000 }
    );

    const sttResPromise = page.waitForResponse(
      (r) => r.url().includes(`/v1/sessions/${session.sessionId}/stt`) && r.request().method() === 'POST',
      { timeout: 30000 }
    );
    console.error(`[repro-b2] ${spec.id}: clicking voice-mic-btn`);
    await page.getByTestId('voice-mic-btn').click();
    const isListeningNow = await page.evaluate(() => Boolean(document.querySelector('[data-testid="voice-mic-btn"].is-listening')));
    console.error(`[repro-b2] ${spec.id}: clicked mic, isListening=${isListeningNow}`);
    const sttRes = await sttResPromise;
    console.error(`[repro-b2] ${spec.id}: stt response HTTP ${sttRes.status()}`);

    await page.getByTestId('transcript-confirm-card').waitFor({ state: 'visible', timeout: 15000 });
    const uiTranscriptText = await page.locator('[data-testid="transcript-confirm-card"] .transcript-mr').innerText();

    // Test multi-step transition (confirm -> intake_q1 -> verify transcript card clears without stale text)
    await page.getByTestId('confirm-approve-btn').click();
    await page.waitForTimeout(300);
    const staleCardCountAfterConfirm = await page.getByTestId('transcript-confirm-card').count();

    if (!capturedReq || !capturedReq.buf) {
      throw new Error(`Did not capture STT POST bytes for ${spec.id}`);
    }
    writeFileSync(uploadedPath, capturedReq.buf);
    const uploadedStats = analyzeWav(new Uint8Array(capturedReq.buf));

    const billedSec = capturedRes?.json?.durationSec ?? uploadedStats.durationSec;
    const budgetAfter = recordBudgetStt(billedSec);

    return {
      id: spec.id,
      lang: spec.lang,
      reference: expected?.reference ?? null,
      origWavPath: srcPath,
      uploadedWavPath: uploadedPath,
      origStats,
      uploadedStats,
      http: {
        status: capturedRes?.status ?? null,
        contentType: capturedReq.contentType,
        contentLengthHeader: capturedReq.contentLengthHeader,
        bodyByteLength: capturedReq.bodyByteLength,
        contentLengthMatchesBody:
          capturedReq.contentLengthHeader === null
            ? 'HEADER_ABSENT_IN_PLAYWRIGHT'
            : Number(capturedReq.contentLengthHeader) === capturedReq.bodyByteLength,
      },
      appSttResponse: capturedRes?.json ?? null,
      uiTranscriptText,
      staleCardCountAfterConfirm,
      budgetSttSeconds: budgetAfter.usage.stt_seconds,
    };
  } finally {
    await browser.close();
    await deleteSessionApi(doctorToken, session.sessionId);
  }
}

export async function runReproB2(selectedIds = null) {
  loadDotEnv();
  mkdirSync(CAPTURES_DIR, { recursive: true });
  const specs = selectedIds ? DEFAULT_SAMPLES.filter((s) => selectedIds.has(s.id)) : DEFAULT_SAMPLES;

  const expectedMap = loadExpectedMap();
  const doctorToken = await loginDoctorApi();
  const results = [];
  for (const spec of specs) {
    const out = await runSampleThroughPatientApp(doctorToken, spec, expectedMap.get(spec.file));
    results.push(out);
  }
  return results;
}

const isMain =
  typeof process.argv[1] === 'string' &&
  import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href;

if (isMain) {
  const onlyArg = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
  const selectedIds = onlyArg ? new Set(onlyArg.split(',').map((s) => s.trim())) : null;
  runReproB2(selectedIds)
    .then((results) => {
      console.log(JSON.stringify({ results }, null, 2));
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
