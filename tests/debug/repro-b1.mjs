// purpose: Throwaway Playwright repro script for B1 consent audio bug across mr/hi/en and root vs token routes.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, '../..');
const API_URL = 'http://127.0.0.1:8787';
const PATIENT_URL = 'http://localhost:3000';
const CLINIC_ID = 'clinic_demo_pune';

function readPasscodeFromDotEnv() {
  const envPath = resolve(REPO_ROOT, '.env');
  if (!existsSync(envPath)) return 'vani-demo-2026';
  for (const raw of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (key === 'CLINIC_DEV_PASSCODE' || key === 'CLINIC_DEMO_PASSCODE') {
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (val) return val;
    }
  }
  return 'vani-demo-2026';
}

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function inspectMp3WithAfinfo(filePath) {
  try {
    const out = execFileSync('afinfo', [filePath], { encoding: 'utf8' });
    const durMatch = /estimated duration:\s*([\d.]+)\s*sec/.exec(out);
    const bytesMatch = /audio bytes:\s*(\d+)/.exec(out);
    const brMatch = /bit rate:\s*(\d+)/.exec(out);
    return {
      durationSec: durMatch ? Number(durMatch[1]) : null,
      audioBytes: bytesMatch ? Number(bytesMatch[1]) : null,
      bitRate: brMatch ? Number(brMatch[1]) : null,
    };
  } catch (err) {
    return { error: String(err) };
  }
}

async function createSession(doctorToken, lang) {
  const res = await fetch(`${API_URL}/v1/sessions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${doctorToken}`,
    },
    body: JSON.stringify({ patientLabel: `B1 Repro ${lang}`, lang }),
  });
  if (!res.ok) throw new Error(`Create session failed ${res.status}: ${await res.text()}`);
  return res.json();
}

async function runTokenRouteCheck(browser, session, shortLang) {
  const context = await browser.newContext();
  const page = await context.newPage();

  await page.addInitScript(() => {
    window.__speechCalls = [];
    if (typeof window.speechSynthesis !== 'undefined') {
      const origSpeak = window.speechSynthesis.speak.bind(window.speechSynthesis);
      window.speechSynthesis.speak = (utter) => {
        window.__speechCalls.push({
          text: utter?.text ?? '',
          lang: utter?.lang ?? '',
          voice: utter?.voice?.name ?? null,
          ts: Date.now(),
        });
        return origSpeak(utter);
      };
    }
  });

  const ttsPosts = [];
  const audioGets = [];

  page.on('response', async (res) => {
    const req = res.request();
    const url = res.url();
    if (req.method() === 'POST' && url.includes('/v1/tts')) {
      let json = null;
      try {
        json = await res.json();
      } catch {}
      ttsPosts.push({
        url,
        method: req.method(),
        requestBody: req.postDataJSON(),
        status: res.status(),
        xCache: res.headers()['x-cache'] ?? null,
        responseJson: json,
      });
    } else if (req.method() === 'GET' && (url.includes('/v1/tts/audio/') || url.includes('/tts/'))) {
      let buf = null;
      try {
        buf = await res.body();
      } catch {}
      audioGets.push({
        url,
        status: res.status(),
        contentType: res.headers()['content-type'] ?? null,
        xCache: res.headers()['x-cache'] ?? null,
        byteLength: buf ? buf.byteLength : 0,
        sha256: buf ? sha256Hex(buf) : null,
      });
    }
  });

  const targetUrl = `${PATIENT_URL}/s/${encodeURIComponent(session.patientToken)}?s=${encodeURIComponent(session.sessionId)}`;
  await page.goto(targetUrl, { waitUntil: 'networkidle' });
  await page.getByTestId('consent-screen').waitFor({ state: 'visible', timeout: 15000 });
  // Wait briefly for preload / health capabilities to settle
  await page.waitForTimeout(800);

  const preClickBadgeVisible = await page.getByTestId('sync-text-only-audio-badge').isVisible().catch(() => false);
  const preClickSpeechCalls = await page.evaluate(() => window.__speechCalls || []);
  const renderedConsentText = await page.locator('.paper-card p').textContent();

  await page.getByTestId('consent-play-btn').click();
  await page.waitForTimeout(1500);

  const postClickSpeechCalls = await page.evaluate(() => window.__speechCalls || []);
  const audioState = await page.getByTestId('consent-audio-controls').getAttribute('data-audio-state');
  const audioElInfo = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('audio'));
    return els.map((el) => ({
      src: el.src,
      currentSrc: el.currentSrc,
      duration: Number.isFinite(el.duration) ? el.duration : String(el.duration),
      readyState: el.readyState,
      networkState: el.networkState,
      paused: el.paused,
      ended: el.ended,
      error: el.error ? { code: el.error.code, message: el.error.message } : null,
    }));
  });

  // Also fetch the audioUrl directly from API if returned
  let directFetchInfo = null;
  const lastPost = ttsPosts[ttsPosts.length - 1];
  if (lastPost?.responseJson?.audioUrl) {
    const fullAudioUrl = lastPost.responseJson.audioUrl.startsWith('http')
      ? lastPost.responseJson.audioUrl
      : `${API_URL}${lastPost.responseJson.audioUrl}`;
    const audioRes = await fetch(fullAudioUrl);
    const bytes = Buffer.from(await audioRes.arrayBuffer());
    const savePath = resolve(THIS_DIR, `api-${shortLang}-consent.mp3`);
    writeFileSync(savePath, bytes);
    directFetchInfo = {
      url: fullAudioUrl,
      status: audioRes.status,
      contentType: audioRes.headers.get('content-type'),
      xCache: audioRes.headers.get('x-cache'),
      bytes: bytes.byteLength,
      sha256: sha256Hex(bytes),
      afinfo: inspectMp3WithAfinfo(savePath),
    };
  }

  await context.close();
  return {
    lang: shortLang,
    url: targetUrl,
    preClickBadgeVisible,
    renderedConsentText,
    audioState,
    preClickSpeechCalls,
    postClickSpeechCalls,
    ttsPosts,
    audioGets,
    audioElInfo,
    directFetchInfo,
  };
}

async function runRootRouteCheck(browser) {
  const context = await browser.newContext();
  const page = await context.newPage();

  await page.addInitScript(() => {
    window.__speechCalls = [];
    if (typeof window.speechSynthesis !== 'undefined') {
      const origSpeak = window.speechSynthesis.speak.bind(window.speechSynthesis);
      window.speechSynthesis.speak = (utter) => {
        window.__speechCalls.push({
          text: utter?.text ?? '',
          lang: utter?.lang ?? '',
          voice: utter?.voice?.name ?? null,
          voicesCount: window.speechSynthesis.getVoices().length,
          ts: Date.now(),
        });
        return origSpeak(utter);
      };
    }
  });

  const ttsPosts = [];
  page.on('request', (req) => {
    if (req.url().includes('/v1/tts')) {
      ttsPosts.push({ url: req.url(), method: req.method() });
    }
  });

  await page.goto(PATIENT_URL, { waitUntil: 'networkidle' });
  await page.getByTestId('consent-screen').waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForTimeout(500);
  await page.getByTestId('consent-play-btn').click().catch(() => {});
  await page.waitForTimeout(500);

  const speechCalls = await page.evaluate(() => ({
    calls: window.__speechCalls || [],
    availableVoices:
      typeof window.speechSynthesis !== 'undefined'
        ? window.speechSynthesis.getVoices().map((v) => ({ name: v.name, lang: v.lang, default: v.default }))
        : [],
  }));
  const audioElCount = await page.locator('audio').count();
  await context.close();
  return { route: PATIENT_URL, ttsPosts, audioElCount, speechCalls };
}

async function main() {
  const passcode = readPasscodeFromDotEnv();
  const loginRes = await fetch(`${API_URL}/v1/clinics/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clinicId: CLINIC_ID, passcode }),
  });
  if (!loginRes.ok) throw new Error(`Login failed: ${loginRes.status}`);
  const { token: doctorToken } = await loginRes.json();

  const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const browser = await chromium.launch({
    ...(existsSync(macChrome) ? { channel: 'chrome' } : {}),
    headless: true,
  });
  const results = {};
  try {
    for (const [shortLang, fullLang] of [
      ['mr', 'mr-IN'],
      ['hi', 'hi-IN'],
      ['en', 'en-IN'],
    ]) {
      const sess = await createSession(doctorToken, fullLang);
      results[shortLang] = await runTokenRouteCheck(browser, sess, shortLang);
      await fetch(`${API_URL}/v1/sessions/${sess.sessionId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${doctorToken}` },
      }).catch(() => {});
    }
    results.root = await runRootRouteCheck(browser);
  } finally {
    await browser.close();
  }

  // Compare with prerendered public/tts files
  const prerendered = {};
  for (const [shortLang, fullLang] of [
    ['mr', 'mr-IN'],
    ['hi', 'hi-IN'],
    ['en', 'en-IN'],
  ]) {
    const p = resolve(REPO_ROOT, `frontend/patient/public/tts/1.0.0-${shortLang}/${fullLang}/consent.mp3`);
    if (existsSync(p)) {
      const buf = readFileSync(p);
      prerendered[shortLang] = {
        path: p,
        bytes: buf.byteLength,
        sha256: sha256Hex(buf),
        afinfo: inspectMp3WithAfinfo(p),
      };
    }
  }
  results.prerendered = prerendered;
  console.log(JSON.stringify(results, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
