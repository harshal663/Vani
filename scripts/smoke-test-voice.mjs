/**
 * Minimal live smoke-test procedure for Google Cloud TTS Chirp 3 HD (`mr-IN-Chirp3-HD-Kore`, MP3)
 * and Meta Muse STT (`muse-voice-transcribe-1.0`).
 *
 * Non-clinical Marathi test sentence:
 *   "नमस्कार, आज आपण वाणी प्रणालीची चाचणी करत आहोत."
 *
 * SAFETY & QUOTA GATES:
 *   1. Dry-run by default: makes ZERO external requests unless `--authorize-live` is passed.
 *   2. Requires the corresponding live flag (`ENABLE_LIVE_TTS=true` or `ENABLE_LIVE_STT=true`).
 *   3. Mandatory atomic reservation in the local D1 `api_usage` SQLite table (`BEGIN IMMEDIATE` +
 *      compare-and-increment) BEFORE any external provider call.
 *   4. Uses exact same character-counting method (`text.length`) as `QuotaService` / `AudioService`.
 *   5. Conservative accounting: reserved units are NOT refunded if an upstream call fails/times out.
 *   6. Bounded `AbortController` timeout, zero automatic retries, zero secret logging.
 *
 * Usage:
 *   # 1. Dry-run / preflight check (INR 0, zero external calls):
 *   node scripts/smoke-test-voice.mjs
 *
 *   # 2. Authorized Chirp 3 HD TTS live smoke test (writes /tmp/vani-chirp3-smoke.mp3):
 *   node scripts/smoke-test-voice.mjs --authorize-live --tts
 *
 *   # 3. Authorized Meta Muse STT live smoke test (only when ENABLE_LIVE_STT=true & QUOTA_MUSE_MONTHLY_SECONDS>0):
 *   node scripts/smoke-test-voice.mjs --authorize-live --stt --wav /path/to/marathi-test.wav
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID, webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

export const TEST_SENTENCE_MR = 'नमस्कार, आज आपण वाणी प्रणालीची चाचणी करत आहोत.';
const DEFAULT_D1_DIR = resolve(process.cwd(), '.wrangler/state/v3/d1/miniflare-D1DatabaseObject');

export class SmokeTestError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SmokeTestError';
    this.code = code;
  }
}

export function computeCurrentMonthKey(date = new Date()) {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function loadDevVarsObject(devVarsPath = resolve(process.cwd(), '.dev.vars')) {
  const vars = {};
  if (!existsSync(devVarsPath)) return vars;
  const content = readFileSync(devVarsPath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const rawVal = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    vars[key] = rawVal;
  }
  return vars;
}

export function locateLocalD1SqliteFile(d1Dir = DEFAULT_D1_DIR) {
  if (!existsSync(d1Dir)) {
    throw new SmokeTestError(
      'D1_UNAVAILABLE',
      `Local D1 directory not found at ${d1Dir}. Run 'npm run db:migrate:local' first.`
    );
  }
  const files = readdirSync(d1Dir).filter((f) => f.endsWith('.sqlite'));
  if (files.length === 0) {
    throw new SmokeTestError(
      'D1_UNAVAILABLE',
      `No local D1 SQLite database found in ${d1Dir}. Run 'npm run db:migrate:local' first.`
    );
  }

  // Prefer a SQLite file that actually contains the `api_usage` table
  for (const file of files) {
    const fullPath = join(d1Dir, file);
    let db;
    try {
      db = new DatabaseSync(fullPath, { readOnly: true });
      const table = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='api_usage'")
        .get();
      if (table) return fullPath;
    } catch {
      // Check next candidate
    } finally {
      db?.close();
    }
  }

  throw new SmokeTestError(
    'D1_UNAVAILABLE',
    `Local D1 database in ${d1Dir} does not contain the required 'api_usage' table. Run 'npm run db:migrate:local'.`
  );
}

function parseStrictQuotaLimit(rawValue, defaultValue) {
  const effective = rawValue === undefined || rawValue === '' ? String(defaultValue) : String(rawValue).trim();
  if (!/^\d+$/.test(effective)) {
    return NaN;
  }
  const parsed = Number(effective);
  return Number.isSafeInteger(parsed) ? parsed : NaN;
}

/**
 * Mandatory atomic quota reservation against local D1 `api_usage` table.
 * Matches `QuotaService.reserveOrThrow` semantics using SQLite `BEGIN IMMEDIATE`
 * so concurrent requests (across processes or promises) can never exceed `limitUnits`.
 */
export function reserveLocalD1Quota({
  sqlitePath,
  service,
  units,
  limitUnits,
  unitLabel,
  monthKey = computeCurrentMonthKey(),
}) {
  if (!Number.isSafeInteger(units) || units <= 0) {
    throw new SmokeTestError('INVALID_QUOTA_UNITS', `Invalid requested quota units: ${units}`);
  }
  if (!Number.isSafeInteger(limitUnits) || limitUnits <= 0) {
    throw new SmokeTestError(
      'SPEECH_QUOTA_EXHAUSTED',
      `Configured monthly quota for ${service.toUpperCase()} is zero or invalid (${limitUnits}). Live request blocked.`
    );
  }
  if (!sqlitePath || !existsSync(sqlitePath)) {
    throw new SmokeTestError(
      'D1_UNAVAILABLE',
      'Local D1 SQLite database is unavailable; mandatory quota reservation cannot proceed.'
    );
  }

  let db;
  try {
    db = new DatabaseSync(sqlitePath);
    db.exec('PRAGMA busy_timeout = 5000;');
    db.exec('BEGIN IMMEDIATE;');

    const table = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='api_usage'")
      .get();
    if (!table) {
      db.exec('ROLLBACK;');
      throw new SmokeTestError(
        'D1_UNAVAILABLE',
        "Local D1 database is missing the 'api_usage' table."
      );
    }

    const now = new Date().toISOString();
    const bucketId = `usg_${randomUUID().replace(/-/g, '')}`;

    db.prepare(
      `INSERT OR IGNORE INTO api_usage (id, month_key, service, used_units, limit_units, unit_label, updated_at)
       VALUES (?, ?, ?, 0, ?, ?, ?)`
    ).run(bucketId, monthKey, service, limitUnits, unitLabel, now);

    db.prepare(
      `UPDATE api_usage SET limit_units = ? WHERE month_key = ? AND service = ?`
    ).run(limitUnits, monthKey, service);

    const updateInfo = db
      .prepare(
        `UPDATE api_usage
         SET used_units = used_units + ?, updated_at = ?
         WHERE month_key = ? AND service = ? AND (used_units + ?) <= limit_units`
      )
      .run(units, now, monthKey, service, units);

    const row = db
      .prepare(`SELECT used_units, limit_units FROM api_usage WHERE month_key = ? AND service = ?`)
      .get(monthKey, service);

    if (Number(updateInfo.changes ?? 0) !== 1) {
      db.exec('ROLLBACK;');
      const used = Number(row?.used_units ?? 0);
      const remaining = Math.max(0, limitUnits - used);
      throw new SmokeTestError(
        'SPEECH_QUOTA_EXHAUSTED',
        `Monthly ${service.toUpperCase()} quota exhausted (requested ${units}, remaining ${remaining}, limit ${limitUnits} ${unitLabel}).`
      );
    }

    db.exec('COMMIT;');
    return {
      monthKey,
      service,
      reservedUnits: units,
      usedUnits: Number(row?.used_units ?? units),
      limitUnits: Number(row?.limit_units ?? limitUnits),
      remainingUnits: Math.max(0, Number(row?.limit_units ?? limitUnits) - Number(row?.used_units ?? units)),
    };
  } catch (err) {
    if (db) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // Ignore if no active transaction
      }
    }
    if (err instanceof SmokeTestError) throw err;
    throw new SmokeTestError(
      'D1_UNAVAILABLE',
      `Failed to reserve quota atomically in local D1: ${err instanceof Error ? err.message : 'SQLite error'}`
    );
  } finally {
    db?.close();
  }
}

function readLocalD1UsageSnapshot(sqlitePath, monthKey = computeCurrentMonthKey()) {
  if (!sqlitePath || !existsSync(sqlitePath)) return null;
  let db;
  try {
    db = new DatabaseSync(sqlitePath, { readOnly: true });
    const rows = db
      .prepare(`SELECT service, used_units, limit_units, unit_label FROM api_usage WHERE month_key = ?`)
      .all(monthKey);
    return rows;
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

function base64Url(bytes) {
  return Buffer.from(bytes).toString('base64url');
}

async function mintGoogleAccessToken(email, privateKeyPem, fetchImpl, timeoutMs) {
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

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const tokenRes = await fetchImpl('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: jwt,
      }).toString(),
      signal: controller.signal,
    });
    if (!tokenRes.ok) {
      throw new SmokeTestError(
        'PROVIDER_AUTHENTICATION_FAILED',
        `Google OAuth token exchange failed with HTTP ${tokenRes.status}`
      );
    }
    const tokenJson = await tokenRes.json();
    return tokenJson.access_token;
  } catch (err) {
    if (err instanceof SmokeTestError) throw err;
    if (err instanceof Error && err.name === 'AbortError') {
      throw new SmokeTestError('PROVIDER_TIMEOUT', `Google OAuth token request timed out after ${timeoutMs}ms.`);
    }
    throw new SmokeTestError('PROVIDER_AUTHENTICATION_FAILED', 'Google OAuth token exchange failed.');
  } finally {
    clearTimeout(timer);
  }
}

async function resolveGoogleAccessToken(env, fetchImpl, timeoutMs, nowMs = Date.now()) {
  const authMode = (env.GOOGLE_AUTH_MODE || 'service_account').toLowerCase().trim();
  const environment = (env.ENVIRONMENT || 'development').toLowerCase().trim();

  if (authMode === 'local_access_token') {
    if (environment === 'production') {
      throw new SmokeTestError(
        'PROVIDER_AUTHENTICATION_FAILED',
        'GOOGLE_AUTH_MODE=local_access_token is strictly prohibited in production.'
      );
    }
    const token = (env.GOOGLE_ACCESS_TOKEN || '').trim();
    if (!token) {
      throw new SmokeTestError(
        'MISSING_PROVIDER_CREDENTIALS',
        'Missing GOOGLE_ACCESS_TOKEN for local_access_token mode. Refresh silently with: node scripts/refresh-google-local-token.mjs'
      );
    }
    const expiresAt = (env.GOOGLE_ACCESS_TOKEN_EXPIRES_AT || '').trim();
    if (expiresAt && Date.parse(expiresAt) <= nowMs) {
      throw new SmokeTestError(
        'PROVIDER_AUTHENTICATION_FAILED',
        'Local GOOGLE_ACCESS_TOKEN has expired. Refresh silently with: node scripts/refresh-google-local-token.mjs'
      );
    }
    return { accessToken: token, authMode };
  }

  const email = (env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '').trim();
  const key = (env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY || '').trim();
  if (!email || !key) {
    throw new SmokeTestError(
      'MISSING_PROVIDER_CREDENTIALS',
      'Missing GOOGLE_SERVICE_ACCOUNT_EMAIL or GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY.'
    );
  }
  const accessToken = await mintGoogleAccessToken(email, key, fetchImpl, timeoutMs);
  return { accessToken, authMode: 'service_account' };
}

function validateWavDurationSeconds(wavBytes, maxDurationSeconds) {
  if (wavBytes.byteLength < 44) {
    throw new SmokeTestError('INVALID_AUDIO_PAYLOAD', 'WAV file is too small to be valid PCM WAV.');
  }
  const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
  const riff = Buffer.from(wavBytes.subarray(0, 4)).toString('ascii');
  const wave = Buffer.from(wavBytes.subarray(8, 12)).toString('ascii');
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new SmokeTestError('UNSUPPORTED_AUDIO_FORMAT', 'Audio file must be valid RIFF/WAVE PCM WAV.');
  }
  const audioFormat = view.getUint16(20, true);
  const channels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const bitsPerSample = view.getUint16(34, true);
  if (audioFormat !== 1 || channels !== 1 || bitsPerSample !== 16 || (sampleRate !== 24000 && sampleRate !== 16000)) {
    throw new SmokeTestError('UNSUPPORTED_AUDIO_FORMAT', 'Muse STT requires mono 16-bit PCM WAV at 24000 Hz or 16000 Hz.');
  }
  const dataSize = view.getUint32(40, true);
  const durationSeconds = dataSize / (sampleRate * channels * (bitsPerSample / 8));
  if (durationSeconds <= 0 || durationSeconds > maxDurationSeconds) {
    throw new SmokeTestError('AUDIO_TOO_LONG', `WAV duration (${durationSeconds.toFixed(2)}s) exceeds allowed limit (${maxDurationSeconds}s).`);
  }
  return Math.max(1, Math.ceil(durationSeconds));
}

export async function runSmokeTest({
  authorized = false,
  wantTts = false,
  wantStt = false,
  wavPath = undefined,
  env = process.env,
  sqlitePath = undefined,
  d1Dir = DEFAULT_D1_DIR,
  fetchImpl = globalThis.fetch.bind(globalThis),
  ttsTimeoutMs = 15000,
  sttTimeoutMs = 20000,
  outputMp3Path = '/tmp/vani-chirp3-smoke.mp3',
  nowMs = Date.now(),
  monthKey = computeCurrentMonthKey(new Date(nowMs)),
} = {}) {
  // Default dry-run preflight: zero external API calls, zero D1 writes
  if (!authorized) {
    const googleAuthMode = (env.GOOGLE_AUTH_MODE || 'service_account').toLowerCase().trim();
    const expiresAt = (env.GOOGLE_ACCESS_TOKEN_EXPIRES_AT || '').trim();
    const localTokenExpired = Boolean(expiresAt && Date.parse(expiresAt) <= nowMs);
    let resolvedD1Path = sqlitePath ?? null;
    let d1Available = false;
    if (!resolvedD1Path) {
      try {
        resolvedD1Path = locateLocalD1SqliteFile(d1Dir);
        d1Available = true;
      } catch {
        d1Available = false;
      }
    } else {
      d1Available = existsSync(resolvedD1Path);
    }

    const usageSnapshot = d1Available ? readLocalD1UsageSnapshot(resolvedD1Path, monthKey) : null;

    return {
      mode: 'DRY_RUN_PREFLIGHT',
      testSentenceMarathi: TEST_SENTENCE_MR,
      testSentenceChars: TEST_SENTENCE_MR.length,
      d1Available,
      d1MonthlyUsage: usageSnapshot ?? [],
      museApiKeyConfigured: Boolean(env.MUSE_API_KEY),
      googleAuthMode,
      googleLocalAccessTokenConfigured: Boolean(env.GOOGLE_ACCESS_TOKEN),
      googleLocalAccessTokenExpired: localTokenExpired,
      googleServiceAccountConfigured: Boolean(
        env.GOOGLE_SERVICE_ACCOUNT_EMAIL && env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY
      ),
      googleCloudProjectIdConfigured: Boolean(env.GOOGLE_CLOUD_PROJECT_ID),
      enableLiveStt: env.ENABLE_LIVE_STT === 'true',
      enableLiveTts: env.ENABLE_LIVE_TTS === 'true',
      quotaMuseMonthlySeconds: parseStrictQuotaLimit(env.QUOTA_MUSE_MONTHLY_SECONDS, 0),
      quotaTtsMonthlyChars: parseStrictQuotaLimit(env.QUOTA_TTS_MONTHLY_CHARS, 500000),
      note: 'No external calls made. Re-run with --authorize-live --tts (with ENABLE_LIVE_TTS=true) once explicitly authorized.',
    };
  }

  if (!wantTts && !wantStt) {
    throw new SmokeTestError('INVALID_INPUT', 'Specify --tts and/or --stt --wav <path> alongside --authorize-live.');
  }

  const results = {};

  if (wantTts) {
    if (env.ENABLE_LIVE_TTS !== 'true') {
      throw new SmokeTestError(
        'TTS_PROVIDER_DISABLED',
        'Live TTS is disabled (ENABLE_LIVE_TTS !== "true"). Refusing to invoke Google Cloud TTS.'
      );
    }

    const ttsQuotaLimit = parseStrictQuotaLimit(env.QUOTA_TTS_MONTHLY_CHARS, 500000);
    if (!Number.isSafeInteger(ttsQuotaLimit) || ttsQuotaLimit <= 0) {
      throw new SmokeTestError(
        'SPEECH_QUOTA_EXHAUSTED',
        'QUOTA_TTS_MONTHLY_CHARS is zero or invalid. Live TTS request blocked.'
      );
    }

    // 1. Validate credentials & expiry BEFORE reserving quota or invoking provider
    const { accessToken, authMode } = await resolveGoogleAccessToken(env, fetchImpl, ttsTimeoutMs, nowMs);

    // 2. Mandatory atomic reservation in local D1 api_usage table BEFORE calling provider
    //    Character count uses `TEST_SENTENCE_MR.length`, matching QuotaService / AudioService.
    const resolvedSqlitePath = sqlitePath ?? locateLocalD1SqliteFile(d1Dir);
    const quotaReservation = reserveLocalD1Quota({
      sqlitePath: resolvedSqlitePath,
      service: 'tts',
      units: TEST_SENTENCE_MR.length,
      limitUnits: ttsQuotaLimit,
      unitLabel: 'characters',
      monthKey,
    });

    const projectId = (env.GOOGLE_CLOUD_PROJECT_ID || '').trim();
    const voice = (env.TTS_PRIMARY_VOICE || 'mr-IN-Chirp3-HD-Kore').trim();
    const headers = {
      Authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json',
      accept: 'application/json',
    };
    if (projectId) headers['x-goog-user-project'] = projectId;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ttsTimeoutMs);
    const startedAt = Date.now();

    // Conservative accounting: if fetch fails/times out, reservation is NOT refunded.
    // Zero automatic retries and zero fallback to another metered voice.
    try {
      const res = await fetchImpl('https://texttospeech.googleapis.com/v1/text:synthesize', {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          input: { text: TEST_SENTENCE_MR },
          voice: { languageCode: 'mr-IN', name: voice },
          audioConfig: { audioEncoding: 'MP3' },
        }),
      });
      const latencyMs = Math.max(0, Date.now() - startedAt);
      if (!res.ok) {
        if (res.status === 401 && authMode === 'local_access_token') {
          throw new SmokeTestError(
            'PROVIDER_AUTHENTICATION_FAILED',
            'Google Chirp 3 HD TTS rejected the local OAuth token (HTTP 401 — expired or invalid). Refresh with: node scripts/refresh-google-local-token.mjs'
          );
        }
        if (res.status === 429) {
          throw new SmokeTestError('PROVIDER_RATE_LIMITED', 'Google Cloud TTS rate limit reached (HTTP 429).');
        }
        throw new SmokeTestError('TTS_PROVIDER_UNAVAILABLE', `Google Chirp 3 HD TTS failed with HTTP ${res.status}`);
      }

      const json = await res.json();
      if (typeof json?.audioContent !== 'string' || json.audioContent.trim().length === 0) {
        throw new SmokeTestError('INVALID_PROVIDER_RESPONSE', 'Google Cloud TTS response missing audioContent.');
      }

      const mp3Bytes = Buffer.from(json.audioContent.replace(/\s+/g, ''), 'base64');
      const isId3 = mp3Bytes.length >= 4 && mp3Bytes[0] === 0x49 && mp3Bytes[1] === 0x44 && mp3Bytes[2] === 0x33;
      const isMpegSync = mp3Bytes.length >= 4 && mp3Bytes[0] === 0xff && (mp3Bytes[1] & 0xe0) === 0xe0;
      if (!isId3 && !isMpegSync) {
        throw new SmokeTestError('INVALID_PROVIDER_RESPONSE', 'Decoded TTS payload is not valid MP3 audio.');
      }

      if (outputMp3Path) {
        writeFileSync(outputMp3Path, mp3Bytes);
      }

      results.tts = {
        provider: 'google_chirp3_hd',
        googleAuthMode: authMode,
        projectId: projectId || null,
        voice,
        languageCode: 'mr-IN',
        audioEncoding: 'MP3',
        sentence: TEST_SENTENCE_MR,
        charactersReserved: quotaReservation.reservedUnits,
        monthlyUsedChars: quotaReservation.usedUnits,
        monthlyLimitChars: quotaReservation.limitUnits,
        latencyMs,
        audioSizeBytes: mp3Bytes.byteLength,
        savedTo: outputMp3Path,
      };
    } catch (err) {
      if (err instanceof SmokeTestError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new SmokeTestError('PROVIDER_TIMEOUT', `Google Chirp 3 HD TTS timed out after ${ttsTimeoutMs}ms.`);
      }
      throw new SmokeTestError('TTS_PROVIDER_UNAVAILABLE', 'Google Chirp 3 HD TTS request failed due to a network error.');
    } finally {
      clearTimeout(timer);
    }
  }

  if (wantStt) {
    if (env.ENABLE_LIVE_STT !== 'true') {
      throw new SmokeTestError(
        'STT_PROVIDER_DISABLED',
        'Live Muse STT is disabled (ENABLE_LIVE_STT !== "true"). Refusing to invoke Meta Muse.'
      );
    }

    const museQuotaLimit = parseStrictQuotaLimit(env.QUOTA_MUSE_MONTHLY_SECONDS, 0);
    if (!Number.isSafeInteger(museQuotaLimit) || museQuotaLimit <= 0) {
      throw new SmokeTestError(
        'SPEECH_QUOTA_EXHAUSTED',
        'QUOTA_MUSE_MONTHLY_SECONDS is zero or invalid. Live Muse STT request blocked.'
      );
    }

    const apiKey = (env.MUSE_API_KEY || '').trim();
    if (!apiKey) {
      throw new SmokeTestError('MISSING_PROVIDER_CREDENTIALS', 'Missing MUSE_API_KEY.');
    }
    if (!wavPath || !existsSync(wavPath)) {
      throw new SmokeTestError(
        'INVALID_AUDIO_PAYLOAD',
        'Provide a valid mono 16-bit PCM WAV file (24kHz or 16kHz) via --wav /path/to/file.wav'
      );
    }

    const maxDurationSeconds = parseStrictQuotaLimit(env.STT_MAX_DURATION_SECONDS, 55);
    const wavBytes = readFileSync(wavPath);
    const billableSeconds = validateWavDurationSeconds(wavBytes, maxDurationSeconds);

    const resolvedSqlitePath = sqlitePath ?? locateLocalD1SqliteFile(d1Dir);
    const quotaReservation = reserveLocalD1Quota({
      sqlitePath: resolvedSqlitePath,
      service: 'stt',
      units: billableSeconds,
      limitUnits: museQuotaLimit,
      unitLabel: 'billable_seconds',
      monthKey,
    });

    const endpoint = env.MUSE_STT_ENDPOINT || 'https://api.meta.ai/v1/asr/transcribe';
    const model = env.MUSE_STT_MODEL || 'muse-voice-transcribe-1.0';
    const language = env.MUSE_STT_LANGUAGE || 'Marathi';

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

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), sttTimeoutMs);
    const startedAt = Date.now();

    try {
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
        body: formData,
        signal: controller.signal,
      });
      const latencyMs = Math.max(0, Date.now() - startedAt);
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          throw new SmokeTestError('PROVIDER_AUTHENTICATION_FAILED', `Meta Muse STT auth failed (HTTP ${res.status}).`);
        }
        if (res.status === 429) {
          throw new SmokeTestError('PROVIDER_RATE_LIMITED', 'Meta Muse STT rate limited (HTTP 429).');
        }
        throw new SmokeTestError('STT_PROVIDER_UNAVAILABLE', `Meta Muse STT failed with HTTP ${res.status}`);
      }
      const json = await res.json();
      const transcript = json.text || (Array.isArray(json.turns) ? json.turns.map((t) => t.text).join(' ') : '');

      results.stt = {
        provider: 'muse',
        model,
        expectedSentence: TEST_SENTENCE_MR,
        actualTranscript: transcript,
        confidenceAvailable: false,
        secondsReserved: quotaReservation.reservedUnits,
        monthlyUsedSeconds: quotaReservation.usedUnits,
        monthlyLimitSeconds: quotaReservation.limitUnits,
        latencyMs,
      };
    } catch (err) {
      if (err instanceof SmokeTestError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new SmokeTestError('PROVIDER_TIMEOUT', `Meta Muse STT timed out after ${sttTimeoutMs}ms.`);
      }
      throw new SmokeTestError('STT_PROVIDER_UNAVAILABLE', 'Meta Muse STT request failed due to a network error.');
    } finally {
      clearTimeout(timer);
    }
  }

  return results;
}

// CLI entrypoint — only runs when invoked directly via `node scripts/smoke-test-voice.mjs`
const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isDirectRun) {
  const fileVars = loadDevVarsObject();
  const mergedEnv = { ...fileVars, ...process.env };
  const args = process.argv.slice(2);
  const authorized = args.includes('--authorize-live');
  const wantTts = args.includes('--tts');
  const wantStt = args.includes('--stt');
  const wavIdx = args.indexOf('--wav');
  const wavPath = wavIdx !== -1 ? args[wavIdx + 1] : undefined;

  runSmokeTest({
    authorized,
    wantTts,
    wantStt,
    wavPath,
    env: mergedEnv,
  })
    .then((output) => {
      console.log(JSON.stringify(output, null, 2));
    })
    .catch((err) => {
      console.error(
        JSON.stringify(
          {
            ok: false,
            code: err instanceof SmokeTestError ? err.code : 'SMOKE_TEST_FAILED',
            message: err instanceof Error ? err.message : String(err),
          },
          null,
          2
        )
      );
      process.exit(1);
    });
}
