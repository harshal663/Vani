// purpose: Verify prerendered patient TTS manifests and MP3 audio files against template text hashes, length bounds, duration plausibility, and optional Muse roundtrip CER.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LangCode } from '../backend/packages/schema/src/index.js';
import { getTemplateLibrary } from '../backend/packages/templates/src/index.js';
import { computeTtsCacheKey } from '../backend/workers/api/src/providers/tts/index.js';
import { MetaMuseStt, normalizeTextForMatching } from '../backend/workers/api/src/providers/stt/index.js';
import { assertWithinLiveBudget, consumeLiveBudget } from './live-budget.js';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..');
const PUBLIC_TTS_ROOT = resolve(REPO_ROOT, 'frontend/patient/public/tts');
const ENV_PATH = resolve(REPO_ROOT, '.env');

interface ManifestEntry {
  promptId: string;
  lang: LangCode;
  voice: string;
  chars: number;
  cacheKey: string;
  file: string;
  url: string;
}

interface ManifestFile {
  templateVersion: string;
  generatedAt: number;
  totalChars: number;
  entries: ManifestEntry[];
}

function parseDotEnv(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) &&
      val.length >= 2
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function resolveEnv(): Record<string, string | undefined> {
  const fileValues = existsSync(ENV_PATH) ? parseDotEnv(readFileSync(ENV_PATH, 'utf8')) : {};
  return { ...fileValues, ...process.env };
}

function countGraphemes(text: string): number {
  const norm = text.normalize('NFC');
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    let n = 0;
    for (const _seg of new Intl.Segmenter('mr-IN', { granularity: 'grapheme' }).segment(norm)) n += 1;
    return n;
  }
  return Array.from(norm).length;
}

function resolvePromptText(lang: LangCode, promptId: string): string {
  const lib = getTemplateLibrary(lang);
  if (promptId === 'consent') return lib.consentText;
  if (promptId === 'affirmation_pass') return lib.affirmations.pass;
  if (promptId === 'affirmation_retry' || promptId === 'affirmation_retry_once' || promptId === 'teachback_retry') {
    return lib.affirmations.retryOnce;
  }
  if (promptId === 'affirmation_needs_human' || promptId === 'teachback_needs_human') {
    return lib.affirmations.needsHuman;
  }
  if (promptId === 'teachback_pass') return lib.affirmations.pass;
  const q = lib.followupQuestions.find((f) => f.id === promptId);
  if (!q) {
    throw new Error(`Unknown promptId "${promptId}" for ${lang}`);
  }
  return q.marathi;
}

function estimateOrMeasureMp3DurationSec(filePath: string, byteLength: number): number | null {
  try {
    const out = execFileSync('afinfo', [filePath], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const m = /estimated duration:\s*([\d.]+)\s*sec/.exec(out);
    if (m?.[1]) return Number(m[1]);
  } catch {
    // Non-macOS fallback: Chirp 3 HD MP3 is ~32 kbps (4,000 bytes/sec).
  }
  return Number((byteLength / 4000).toFixed(3));
}

function normalizedCer(refText: string, hypText: string): number {
  const a = Array.from(
    normalizeTextForMatching(refText)
      .toLowerCase()
      .replace(/[.,!?।|'"`~()\-]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  );
  const b = Array.from(
    normalizeTextForMatching(hypText)
      .toLowerCase()
      .replace(/[.,!?।|'"`~()\-]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  );
  if (a.length === 0) return b.length === 0 ? 0 : 1;
  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i += 1) dp[i]![0] = i;
  for (let j = 0; j <= b.length; j += 1) dp[0]![j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i]![j] = Math.min(dp[i - 1]![j]! + 1, dp[i]![j - 1]! + 1, dp[i - 1]![j - 1]! + cost);
    }
  }
  return Number((dp[a.length]![b.length]! / a.length).toFixed(3));
}

function mp3ToWav16k(mp3Path: string, outWavPath: string): void {
  execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', mp3Path, outWavPath], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function main(): Promise<void> {
  const roundtrip = process.argv.includes('--roundtrip');
  const env = resolveEnv();
  const failures: string[] = [];
  const verified: Array<{ lang: LangCode; promptId: string; bytes: number; durationSec: number; graphemes: number }> = [];

  for (const lang of ['mr-IN', 'hi-IN', 'en-IN'] as const) {
    const lib = getTemplateLibrary(lang);
    const manifestPath = resolve(PUBLIC_TTS_ROOT, lib.version, 'manifest.json');
    if (!existsSync(manifestPath)) {
      failures.push(`Missing manifest: ${manifestPath}`);
      continue;
    }
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as ManifestFile;
    if (manifest.templateVersion !== lib.version) {
      failures.push(`Manifest templateVersion "${manifest.templateVersion}" !== "${lib.version}"`);
    }

    const requiredIds = ['consent', 'q_duration', 'q_fever', 'q_allergy', 'q_meds', 'affirmation_pass', 'affirmation_retry', 'affirmation_needs_human'];
    for (const id of requiredIds) {
      const entry = manifest.entries.find((e) => e.promptId === id && e.lang === lang);
      if (!entry) {
        failures.push(`Missing prompt "${id}" in ${lang} manifest`);
        continue;
      }

      const expectedText = resolvePromptText(lang, id).trim();
      const graphemes = countGraphemes(expectedText);
      if (!expectedText || /^[\s.…]+$/.test(expectedText) || /(?:tbd|coming later|placeholder)/i.test(expectedText)) {
        failures.push(`Invalid placeholder/ellipsis prompt text for ${lang}/${id}`);
      }
      if (graphemes < 8) {
        failures.push(`Prompt text too short (${graphemes} graphemes) for ${lang}/${id}`);
      }

      const expectedHash = await computeTtsCacheKey({
        voice: entry.voice,
        templateVersion: lib.version,
        encoding: 'MP3',
        text: expectedText,
      });
      if (entry.cacheKey !== expectedHash) {
        failures.push(`Stale manifest cacheKey for ${lang}/${id}: got ${entry.cacheKey.slice(0, 12)}, expected ${expectedHash.slice(0, 12)}`);
      }

      const audioPath = resolve(PUBLIC_TTS_ROOT, lib.version, entry.file);
      if (!existsSync(audioPath)) {
        failures.push(`Missing MP3 file: ${audioPath}`);
        continue;
      }
      const audioBuf = readFileSync(audioPath);
      if (audioBuf.byteLength < 1000) {
        failures.push(`Audio file too small (${audioBuf.byteLength}B): ${audioPath}`);
      }
      const dur = estimateOrMeasureMp3DurationSec(audioPath, audioBuf.byteLength) ?? 0;
      if (graphemes > 45 && dur < 1.5) {
        failures.push(`Implausible short duration (${dur}s) for ${graphemes} graphemes in ${lang}/${id}`);
      }
      verified.push({ lang, promptId: id, bytes: audioBuf.byteLength, durationSec: dur, graphemes });
    }
  }

  if (failures.length > 0) {
    console.error('tts:verify FAILED:\n' + failures.map((f) => `  - ${f}`).join('\n'));
    process.exitCode = 1;
    return;
  }

  console.log(`tts:verify static PASS (${verified.length}/24 prompts verified across mr-IN, hi-IN, en-IN).`);

  if (roundtrip) {
    const metaKey = env.META_API_KEY?.trim() ?? '';
    if (!metaKey) {
      console.log('tts:verify --roundtrip skipped (META_API_KEY not set).');
      return;
    }
    const stt = new MetaMuseStt({ apiKey: metaKey, timeoutMs: 30_000 });
    for (const lang of ['mr-IN', 'hi-IN', 'en-IN'] as const) {
      const lib = getTemplateLibrary(lang);
      const consentMp3 = resolve(PUBLIC_TTS_ROOT, lib.version, lang, 'consent.mp3');
      const tmpWav = resolve(tmpdir(), `vani-verify-${lang}-${Date.now()}.wav`);
      try {
        mp3ToWav16k(consentMp3, tmpWav);
        const wavBytes = readFileSync(tmpWav);
        const dur = (wavBytes.byteLength - 44) / 32_000;
        assertWithinLiveBudget('stt_seconds', dur);
        const stream = new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(wavBytes);
            c.close();
          },
        });
        const bias = lang === 'mr-IN' ? ['Marathi'] : lang === 'hi-IN' ? ['Hindi'] : ['English'];
        const res = await stt.transcribe({
          audio: stream,
          contentLength: wavBytes.byteLength,
          lang,
          bias,
          keywords: [],
          purpose: 'intake',
        });
        consumeLiveBudget('stt_seconds', dur);
        const cer = normalizedCer(lib.consentText, res.text);
        console.log(`tts:verify roundtrip ${lang}/consent: cer=${cer.toFixed(3)} dur=${dur.toFixed(2)}s text="${res.text}"`);
        if (cer > 0.3) {
          console.error(`tts:verify roundtrip FAILED for ${lang}/consent: CER ${cer} > 0.30`);
          process.exitCode = 1;
        }
      } finally {
        try {
          unlinkSync(tmpWav);
        } catch {
          // Ignore temp cleanup.
        }
      }
    }
  }
}

main().catch((err) => {
  console.error('tts:verify error:', err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
