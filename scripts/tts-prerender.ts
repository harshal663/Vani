// purpose: Opt-in live pre-rendering of fixed mr/hi/en patient prompts via ChirpHdTts to frontend/patient/public/tts/{template_version}/.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LangCode } from '../backend/packages/schema/src/index.js';
import { getTemplateLibrary } from '../backend/packages/templates/src/index.js';
import {
  ChirpHdTts,
  computeTtsCacheKey,
  type R2BucketLike,
  type R2ObjectBodyLike,
  type R2PutOptionsLike,
} from '../backend/workers/api/src/providers/tts/index.js';
import { assertWithinLiveBudget, consumeLiveBudget } from './live-budget.js';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..');
const ENV_PATH = resolve(REPO_ROOT, '.env');
const PUBLIC_TTS_ROOT = resolve(REPO_ROOT, 'frontend/patient/public/tts');

interface PrerenderManifestEntry {
  promptId: string;
  lang: LangCode;
  voice: string;
  chars: number;
  cacheKey: string;
  file: string;
  url: string;
}

interface PrerenderManifest {
  templateVersion: string;
  generatedAt: number;
  totalChars: number;
  entries: PrerenderManifestEntry[];
}

function parseDotEnv(raw: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let value = trimmed.slice(eqIndex + 1).trim();
    if (
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) &&
      value.length >= 2
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

function resolveEnv(): Record<string, string | undefined> {
  const fileValues = existsSync(ENV_PATH) ? parseDotEnv(readFileSync(ENV_PATH, 'utf8')) : {};
  return {
    ...fileValues,
    ...process.env,
  };
}

function buildPromptEntries(lang: LangCode): Array<{ promptId: string; text: string }> {
  const lib = getTemplateLibrary(lang);
  return [
    { promptId: 'consent', text: lib.consentText },
    ...lib.followupQuestions.map((q) => ({ promptId: q.id, text: q.marathi })),
    { promptId: 'affirmation_pass', text: lib.affirmations.pass },
    { promptId: 'affirmation_retry', text: lib.affirmations.retryOnce },
    { promptId: 'affirmation_needs_human', text: lib.affirmations.needsHuman },
  ];
}

async function main(): Promise<void> {
  const env = resolveEnv();
  const apiKey = env.GOOGLE_TTS_API_KEY?.trim() ?? '';
  const voicesByLang: Record<LangCode, string> = {
    'mr-IN': env.TTS_VOICE_MR?.trim() ?? '',
    'hi-IN': env.TTS_VOICE_HI?.trim() ?? '',
    'en-IN': env.TTS_VOICE_EN?.trim() ?? '',
  };

  const missing: string[] = [];
  if (!apiKey) missing.push('GOOGLE_TTS_API_KEY');
  if (!voicesByLang['mr-IN']) missing.push('TTS_VOICE_MR');
  if (!voicesByLang['hi-IN']) missing.push('TTS_VOICE_HI');
  if (!voicesByLang['en-IN']) missing.push('TTS_VOICE_EN');

  if (missing.length > 0) {
    console.log(`tts:prerender skipped (${missing.join(', ')} not set). Exiting 0.`);
    return;
  }

  const force = process.argv.includes('--force');
  let totalPromptChars = 0;
  let chargedChars = 0;
  let synthesizedCount = 0;
  let skippedExistingCount = 0;

  for (const lang of ['mr-IN', 'hi-IN', 'en-IN'] as const) {
    const lib = getTemplateLibrary(lang);
    const voice = voicesByLang[lang];
    const versionDir = resolve(PUBLIC_TTS_ROOT, lib.version);
    const langDir = resolve(versionDir, lang);
    const manifestPath = resolve(versionDir, 'manifest.json');
    const existingKeys = new Map<string, string>();
    if (!force && existsSync(manifestPath)) {
      try {
        const prev = JSON.parse(readFileSync(manifestPath, 'utf8')) as Partial<PrerenderManifest>;
        for (const entry of prev.entries ?? []) {
          if (entry && typeof entry.promptId === 'string' && typeof entry.cacheKey === 'string') {
            existingKeys.set(`${entry.lang}:${entry.promptId}`, entry.cacheKey);
          }
        }
      } catch {
        // Ignore unreadable manifest; regenerate cleanly.
      }
    }

    const manifestEntries: PrerenderManifestEntry[] = [];
    let versionChars = 0;

    for (const prompt of buildPromptEntries(lang)) {
      const charCount = Array.from(prompt.text.trim()).length;
      totalPromptChars += charCount;
      versionChars += charCount;

      const cacheKey = await computeTtsCacheKey({
        voice,
        templateVersion: lib.version,
        encoding: 'MP3',
        text: prompt.text.trim(),
      });
      const outFile = resolve(langDir, `${prompt.promptId}.mp3`);
      const relativeFile = `${lang}/${prompt.promptId}.mp3`;
      const publicUrl = `/tts/${encodeURIComponent(lib.version)}/${encodeURIComponent(lang)}/${encodeURIComponent(prompt.promptId)}.mp3`;
      const matchesManifest = existingKeys.get(`${lang}:${prompt.promptId}`) === cacheKey;

      if (!force && matchesManifest && existsSync(outFile)) {
        skippedExistingCount += 1;
      } else {
        assertWithinLiveBudget('tts_chars', charCount);

        let capturedBytes: Uint8Array | null = null;
        const singleFileBucket: R2BucketLike = {
          async head() {
            return null;
          },
          async get(): Promise<R2ObjectBodyLike | null> {
            return null;
          },
          async put(_key: string, value: Uint8Array | ArrayBuffer | ReadableStream<Uint8Array> | string, _opts?: R2PutOptionsLike) {
            if (value instanceof Uint8Array) {
              capturedBytes = value;
            } else if (value instanceof ArrayBuffer) {
              capturedBytes = new Uint8Array(value);
            }
          },
        };

        const tts = new ChirpHdTts({
          apiKey,
          cacheBucket: singleFileBucket,
          templateVersion: lib.version,
          defaultEncoding: 'MP3',
          voicesByLang,
        });

        await tts.synthesize(prompt.text, {
          voice,
          languageCode: lang,
          encoding: 'MP3',
          templateVersion: lib.version,
        });

        if (!capturedBytes) {
          throw new Error(`No audio bytes written for ${lang}/${prompt.promptId}`);
        }
        consumeLiveBudget('tts_chars', charCount);
        mkdirSync(langDir, { recursive: true });
        writeFileSync(outFile, capturedBytes);
        chargedChars += charCount;
        synthesizedCount += 1;
      }

      manifestEntries.push({
        promptId: prompt.promptId,
        lang,
        voice,
        chars: charCount,
        cacheKey,
        file: relativeFile,
        url: publicUrl,
      });
    }

    const manifest: PrerenderManifest = {
      templateVersion: lib.version,
      generatedAt: Math.floor(Date.now() / 1000),
      totalChars: versionChars,
      entries: manifestEntries,
    };
    writeFileSync(resolve(versionDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  }

  console.log(
    `tts:prerender completed: synthesized=${synthesizedCount}, existing=${skippedExistingCount}, totalChars=${totalPromptChars}, chargedChars=${chargedChars}.`
  );
}

main().catch((err) => {
  console.error('tts:prerender failed:', err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
