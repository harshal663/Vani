// purpose: Verify required .env keys and config variables are present and non-placeholder without printing values.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..');
const ENV_PATH = resolve(REPO_ROOT, '.env');

const REQUIRED_VARS = [
  'STT_PROVIDER',
  'REFINE_PROVIDER',
  'TRANSLATE_PROVIDER',
  'TTS_ENABLED',
  'META_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_TTS_API_KEY',
  'GOOGLE_TRANSLATE_API_KEY',
  'SESSION_SECRET',
  'CLINIC_PASSCODE_SALT',
  'CLINIC_DEV_PASSCODE',
  'GEMINI_MODEL',
  'STT_LANGUAGES',
  'TTS_VOICE_MR',
  'TTS_VOICE_HI',
  'TTS_VOICE_EN',
  'GOOGLE_CLOUD_PROJECT',
  'ALLOWED_ORIGINS',
  'NEXT_PUBLIC_API_BASE',
  'INTAKE_CONFIRM_TIMEOUT_S',
  'MAX_AUDIO_SECONDS',
  'MAX_STT_SECONDS_PER_SESSION',
  'LIVE_MAX_STT_SECONDS',
  'LIVE_MAX_GEMINI_CALLS',
  'LIVE_MAX_TTS_CHARS',
  'LIVE_MAX_TRANSLATE_CHARS',
] as const;

const PLACEHOLDER_PATTERNS = [
  /^<.*>$/,
  /^your[-_]/i,
  /^replace[-_]/i,
  /^changeme$/i,
  /^todo$/i,
  /^xxx+$/i,
];

function parseDotEnv(raw: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const rawValue = trimmed.slice(eqIndex + 1);
    let value = rawValue.trim();
    const isQuoted =
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"));
    if (isQuoted && value.length >= 2) {
      value = value.slice(1, -1);
    } else if (value.startsWith('#')) {
      value = '';
    } else {
      const commentIndex = value.indexOf(' #');
      if (commentIndex >= 0) {
        value = value.slice(0, commentIndex).trim();
      }
    }
    result[key] = value;
  }
  return result;
}

function isPlaceholder(val: string): boolean {
  return PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(val));
}

function main(): void {
  const fileValues = existsSync(ENV_PATH) ? parseDotEnv(readFileSync(ENV_PATH, 'utf8')) : {};
  let missingCount = 0;

  for (const name of REQUIRED_VARS) {
    const raw = process.env[name] ?? fileValues[name] ?? '';
    const value = raw.trim();
    if (value.length === 0 || isPlaceholder(value)) {
      console.log(`${name}: MISSING (0 chars)`);
      missingCount += 1;
    } else {
      console.log(`${name}: OK (${value.length} chars)`);
    }
  }

  if (missingCount > 0) {
    console.error(`env-check failed: ${missingCount} required variable(s) missing.`);
    process.exit(1);
  }
  console.log(`env-check passed: ${REQUIRED_VARS.length} variables set.`);
}

main();
