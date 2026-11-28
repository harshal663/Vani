/**
 * Minimal live smoke-test procedure for Meta Muse STT (`muse-voice-transcribe-1.0`)
 * and Google Cloud TTS Chirp 3 HD (`mr-IN-Chirp3-HD-Kore`, MP3).
 *
 * Non-clinical Marathi test sentence:
 *   "नमस्कार, आज आपण वाणी प्रणालीची चाचणी करत आहोत."
 *
 * SAFETY GATE:
 *   This script will NOT call external metered APIs unless `--authorize-live` is passed
 *   AND credentials are provided via environment variables (or `.dev.vars`).
 *
 * Usage:
 *   # 1. Dry-run / preflight check (INR 0, makes zero external calls):
 *   node scripts/smoke-test-voice.mjs
 *
 *   # 2. Authorized Chirp 3 HD TTS live smoke test (writes /tmp/vani-chirp3-smoke.mp3):
 *   node scripts/smoke-test-voice.mjs --authorize-live --tts
 *
 *   # 3. Authorized Meta Muse STT live smoke test (with a developer-recorded 24kHz/16kHz mono PCM WAV):
 *   node scripts/smoke-test-voice.mjs --authorize-live --stt --wav /path/to/marathi-test.wav
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { webcrypto } from 'node:crypto';

const TEST_SENTENCE_MR = 'नमस्कार, आज आपण वाणी प्रणालीची चाचणी करत आहोत.';

function loadDevVarsIfPresent() {
  const path = resolve(process.cwd(), '.dev.vars');
  if (!existsSync(path)) return;
  const content = readFileSync(path, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const rawVal = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (!process.env[key]) {
      process.env[key] = rawVal;
    }
  }
}

function base64Url(bytes) {
  return Buffer.from(bytes).toString('base64url');
}

async function mintGoogleAccessToken(email, privateKeyPem) {
  const iat = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64Url(
    JSON.stringify({
      iss: email,
      scope: 'https://www.googleapis.com/auth/cloud-platform',
      aud: 'https://oauth2.googleapis.com/token',
      iat,
      exp: iat + 3600,
    })
  );
  const signingInput = `${header}.${payload}`;
  const pemClean = privateKeyPem
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN [A-Z ]+-----/g, '')
    .replace(/-----END [A-Z ]+-----/g, '')
    .replace(/\s+/g, '');
  const keyDer = Buffer.from(pemClean, 'base64');
  const cryptoKey = await webcrypto.subtle.importKey(
    'pkcs8',
    keyDer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await webcrypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(signingInput)
  );
  const jwt = `${signingInput}.${base64Url(new Uint8Array(sig))}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }).toString(),
  });
  if (!tokenRes.ok) {
    throw new Error(`Google OAuth token exchange failed with HTTP ${tokenRes.status}`);
  }
  const tokenJson = await tokenRes.json();
  return tokenJson.access_token;
}

async function resolveGoogleAccessToken() {
  const authMode = (process.env.GOOGLE_AUTH_MODE || 'service_account').toLowerCase().trim();
  const environment = (process.env.ENVIRONMENT || 'development').toLowerCase().trim();

  if (authMode === 'local_access_token') {
    if (environment === 'production') {
      throw new Error('GOOGLE_AUTH_MODE=local_access_token is strictly prohibited in production.');
    }
    const token = (process.env.GOOGLE_ACCESS_TOKEN || '').trim();
    if (!token) {
      throw new Error(
        'Missing GOOGLE_ACCESS_TOKEN for local_access_token mode. Refresh silently with: node scripts/refresh-google-local-token.mjs'
      );
    }
    const expiresAt = (process.env.GOOGLE_ACCESS_TOKEN_EXPIRES_AT || '').trim();
    if (expiresAt && Date.parse(expiresAt) <= Date.now()) {
      throw new Error(
        'Local GOOGLE_ACCESS_TOKEN has expired. Refresh silently with: node scripts/refresh-google-local-token.mjs'
      );
    }
    return { accessToken: token, authMode };
  }

  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const key = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY;
  if (!email || !key) {
    throw new Error('Missing GOOGLE_SERVICE_ACCOUNT_EMAIL or GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY.');
  }
  const accessToken = await mintGoogleAccessToken(email, key);
  return { accessToken, authMode: 'service_account' };
}

async function runTtsSmokeTest() {
  const projectId = process.env.GOOGLE_CLOUD_PROJECT_ID;
  const voice = process.env.TTS_PRIMARY_VOICE || 'mr-IN-Chirp3-HD-Kore';

  const startedAt = Date.now();
  const { accessToken, authMode } = await resolveGoogleAccessToken();
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    'content-type': 'application/json',
  };
  if (projectId) headers['x-goog-user-project'] = projectId;

  const res = await fetch('https://texttospeech.googleapis.com/v1/text:synthesize', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      input: { text: TEST_SENTENCE_MR },
      voice: { languageCode: 'mr-IN', name: voice },
      audioConfig: { audioEncoding: 'MP3' },
    }),
  });
  const latencyMs = Date.now() - startedAt;
  if (!res.ok) {
    if (res.status === 401 && authMode === 'local_access_token') {
      throw new Error(
        'Google Chirp 3 HD TTS rejected the local OAuth token (HTTP 401 — expired or invalid). Refresh with: node scripts/refresh-google-local-token.mjs'
      );
    }
    throw new Error(`Google Chirp 3 HD TTS failed with HTTP ${res.status}`);
  }
  const json = await res.json();
  const mp3Bytes = Buffer.from(json.audioContent, 'base64');
  const outPath = '/tmp/vani-chirp3-smoke.mp3';
  writeFileSync(outPath, mp3Bytes);

  console.log(
    JSON.stringify(
      {
        provider: 'google_chirp3_hd',
        googleAuthMode: authMode,
        voice,
        sentence: TEST_SENTENCE_MR,
        latencyMs,
        audioSizeBytes: mp3Bytes.byteLength,
        savedTo: outPath,
      },
      null,
      2
    )
  );
}

async function runSttSmokeTest(wavPath) {
  const apiKey = process.env.MUSE_API_KEY;
  const endpoint = process.env.MUSE_STT_ENDPOINT || 'https://api.meta.ai/v1/asr/transcribe';
  const model = process.env.MUSE_STT_MODEL || 'muse-voice-transcribe-1.0';
  const language = process.env.MUSE_STT_LANGUAGE || 'Marathi';

  if (!apiKey) {
    throw new Error('Missing MUSE_API_KEY.');
  }
  if (!wavPath || !existsSync(wavPath)) {
    throw new Error('Provide a valid mono 16-bit PCM WAV file (24kHz or 16kHz) via --wav /path/to/file.wav');
  }

  const wavBytes = readFileSync(wavPath);
  const formData = new FormData();
  formData.append(
    'request',
    new Blob(
      [JSON.stringify({ model, mode: 'PUSH_TO_TALK', audioEncoding: 'WAV', languageBias: [language] })],
      { type: 'application/json' }
    ),
    'request.json'
  );
  formData.append('audio', new Blob([wavBytes], { type: 'audio/wav' }), 'smoke-test.wav');

  const startedAt = Date.now();
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
    },
    body: formData,
  });
  const latencyMs = Date.now() - startedAt;
  if (!res.ok) {
    throw new Error(`Meta Muse STT failed with HTTP ${res.status}`);
  }
  const json = await res.json();
  const transcript = json.text || (Array.isArray(json.turns) ? json.turns.map((t) => t.text).join(' ') : '');

  console.log(
    JSON.stringify(
      {
        provider: 'muse',
        model,
        expectedSentence: TEST_SENTENCE_MR,
        actualTranscript: transcript,
        confidenceAvailable: false,
        latencyMs,
      },
      null,
      2
    )
  );
}

loadDevVarsIfPresent();
const args = process.argv.slice(2);
const authorized = args.includes('--authorize-live');
const wantTts = args.includes('--tts');
const wantStt = args.includes('--stt');
const wavIdx = args.indexOf('--wav');
const wavPath = wavIdx !== -1 ? args[wavIdx + 1] : undefined;

if (!authorized) {
  const googleAuthMode = (process.env.GOOGLE_AUTH_MODE || 'service_account').toLowerCase().trim();
  const expiresAt = (process.env.GOOGLE_ACCESS_TOKEN_EXPIRES_AT || '').trim();
  const localTokenExpired = Boolean(expiresAt && Date.parse(expiresAt) <= Date.now());
  console.log(
    JSON.stringify(
      {
        mode: 'DRY_RUN_PREFLIGHT',
        testSentenceMarathi: TEST_SENTENCE_MR,
        museApiKeyConfigured: Boolean(process.env.MUSE_API_KEY),
        googleAuthMode,
        googleLocalAccessTokenConfigured: Boolean(process.env.GOOGLE_ACCESS_TOKEN),
        googleLocalAccessTokenExpired: localTokenExpired,
        googleServiceAccountConfigured: Boolean(
          process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL && process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY
        ),
        googleCloudProjectIdConfigured: Boolean(process.env.GOOGLE_CLOUD_PROJECT_ID),
        enableLiveStt: process.env.ENABLE_LIVE_STT === 'true',
        enableLiveTts: process.env.ENABLE_LIVE_TTS === 'true',
        quotaMuseMonthlySeconds: Number(process.env.QUOTA_MUSE_MONTHLY_SECONDS ?? 0),
        quotaTtsMonthlyChars: Number(process.env.QUOTA_TTS_MONTHLY_CHARS ?? 500000),
        note: 'No external calls made. Re-run with --authorize-live --tts and/or --authorize-live --stt --wav <file.wav> once credentials and quotas are explicitly authorized.',
      },
      null,
      2
    )
  );
  process.exit(0);
}

if (wantTts) await runTtsSmokeTest();
if (wantStt) await runSttSmokeTest(wavPath);
if (!wantTts && !wantStt) {
  console.error('Specify --tts and/or --stt --wav <path> alongside --authorize-live.');
  process.exit(1);
}
