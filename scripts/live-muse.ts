// purpose: Opt-in live Meta Muse Voice Transcribe accuracy (CER), L1 health, L2 conformance probes, and live-budget enforcement.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HealthResponseSchema } from '../backend/packages/schema/src/index.js';
import { DRUG_DICTIONARY } from '../backend/packages/parser/src/index.js';
import { buildDeterministicWavBytes, makeStreamFromBytes } from '../tests/fixtures/wav/stream-builder.js';
import {
  META_MUSE_DEFAULT_ENDPOINT,
  MetaMuseStt,
  buildKeywords,
  isSttError,
  normalizeTextForMatching,
  parseSttLanguages,
} from '../backend/workers/api/src/providers/stt/index.js';
import { assertWithinLiveBudget, consumeLiveBudget, readLiveBudget } from './live-budget.js';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..');
const SAMPLES_DIR = resolve(REPO_ROOT, 'tests/live/samples');
const REPORT_PATH = resolve(REPO_ROOT, 'tests/live/report.md');
const CER_THRESHOLD = 0.15;

interface SampleExpectedEntry {
  file: string;
  bucket?: string;
  origin?: 'synthetic' | 'real';
  reference: string;
  purpose?: 'intake' | 'followup' | 'teachback';
}

interface HealthCheckResult {
  status: 'PASS' | 'SKIP' | 'FAIL';
  detail: string;
}

function cleanForCer(raw: string): string {
  return normalizeTextForMatching(raw)
    .toLowerCase()
    .replace(/[.,!?।,;:'"()\-–—]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshteinChars(a: string, b: string): number {
  const aChars = Array.from(a);
  const bChars = Array.from(b);
  const m = aChars.length;
  const n = bChars.length;
  const dp = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;

  for (let i = 1; i <= m; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j]!;
      const cost = aChars[i - 1] === bChars[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n]!;
}

export function computeCer(reference: string, hypothesis: string): number {
  const ref = cleanForCer(reference);
  const hyp = cleanForCer(hypothesis);
  const refLen = Array.from(ref).length;
  if (refLen === 0) return Array.from(hyp).length === 0 ? 0 : 1;
  return levenshteinChars(ref, hyp) / refLen;
}

function percentile(values: number[], pct: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

function median(values: number[]): number {
  if (values.length === 0) return 1;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function estimateWavDurationSec(bytes: Uint8Array): number {
  if (bytes.byteLength >= 44) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const sampleRate = view.getUint32(24, true);
    const byteRate = view.getUint32(28, true);
    if (byteRate > 0 && sampleRate > 0) {
      return Math.max(0.5, Number(((bytes.byteLength - 44) / byteRate).toFixed(3)));
    }
  }
  return Math.max(0.5, Number((bytes.byteLength / 32_000).toFixed(3)));
}

async function runL1HealthCheck(): Promise<HealthCheckResult> {
  const explicitUrl = process.env.VANI_API_URL?.trim();
  const baseUrl = (explicitUrl || 'http://127.0.0.1:8787').replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetch(`${baseUrl}/v1/health`, { signal: controller.signal });
    if (!res.ok) {
      return { status: 'FAIL', detail: `${baseUrl}/v1/health returned HTTP ${res.status}` };
    }
    const parsed = HealthResponseSchema.parse(await res.json());
    const langs = (parsed.sttLanguages ?? []).join(',');
    return {
      status: 'PASS',
      detail: `sttProvider=${parsed.sttProvider}, refineProvider=${parsed.refineProvider ?? 'n/a'}, ttsEnabled=${parsed.ttsEnabled}, translateProvider=${parsed.translateProvider}, sttLanguages=[${langs}]`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!explicitUrl) {
      return { status: 'SKIP', detail: `API server not reachable at ${baseUrl} (${msg})` };
    }
    return { status: 'FAIL', detail: `${baseUrl}/v1/health error: ${msg}` };
  } finally {
    clearTimeout(timer);
  }
}

async function rawMuseProbe(
  apiKey: string,
  wavBytes: Uint8Array,
  requestMeta: Record<string, unknown>
): Promise<{ status: number; detail: string; ms: number }> {
  const estSec = estimateWavDurationSec(wavBytes);
  assertWithinLiveBudget('stt_seconds', estSec);

  const form = new FormData();
  form.append(
    'request',
    new Blob([JSON.stringify(requestMeta)], { type: 'application/json' }),
    'request.json'
  );
  form.append('audio', new Blob([new Uint8Array(wavBytes)], { type: 'audio/wav' }), 'probe.wav');

  const t0 = performance.now();
  const res = await fetch(META_MUSE_DEFAULT_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
    },
    body: form,
  });
  const ms = Math.round(performance.now() - t0);
  await res.body?.cancel().catch(() => {});
  consumeLiveBudget('stt_seconds', estSec);
  return { status: res.status, detail: `HTTP ${res.status}`, ms };
}

async function runConformanceProbes(apiKey: string): Promise<string[]> {
  const stt = new MetaMuseStt({
    apiKey,
    defaultLanguageBias: parseSttLanguages(process.env.STT_LANGUAGES),
    dictionary: DRUG_DICTIONARY,
  });

  const lines: string[] = [];

  // 1. 16kHz acceptance probe
  try {
    const wav16 = buildDeterministicWavBytes('valid-16k-mono-pcm16');
    const est16 = estimateWavDurationSec(wav16);
    assertWithinLiveBudget('stt_seconds', est16);
    const r16 = await stt.transcribe({
      audio: makeStreamFromBytes(wav16),
      contentLength: wav16.byteLength,
      purpose: 'intake',
    });
    consumeLiveBudget('stt_seconds', r16.durationSec ?? est16);
    lines.push(`- **L2 16kHz mono PCM16**: PASS (${r16.ms} ms, text length ${r16.text.length})`);
  } catch (err) {
    lines.push(
      `- **L2 16kHz mono PCM16**: FAIL (${isSttError(err) ? `${err.code} ${err.status}` : err instanceof Error ? err.message : 'error'})`
    );
  }

  // 2. 24kHz acceptance probe
  try {
    const wav24 = buildDeterministicWavBytes('valid-24k-mono-pcm16');
    const est24 = estimateWavDurationSec(wav24);
    assertWithinLiveBudget('stt_seconds', est24);
    const r24 = await stt.transcribe({
      audio: makeStreamFromBytes(wav24),
      contentLength: wav24.byteLength,
      purpose: 'intake',
    });
    consumeLiveBudget('stt_seconds', r24.durationSec ?? est24);
    lines.push(`- **L2 24kHz mono PCM16**: PASS (${r24.ms} ms, text length ${r24.text.length})`);
  } catch (err) {
    lines.push(
      `- **L2 24kHz mono PCM16**: FAIL (${isSttError(err) ? `${err.code} ${err.status}` : err instanceof Error ? err.message : 'error'})`
    );
  }

  // 3. 8-bit rejection probe (local MU-1 validator + direct upstream check)
  const wav8 = buildDeterministicWavBytes('pcm8');
  let localRejected = false;
  try {
    await stt.transcribe({
      audio: makeStreamFromBytes(wav8),
      contentLength: wav8.byteLength,
    });
  } catch (err) {
    localRejected = isSttError(err) && err.code === 'STT_BAD_AUDIO' && err.reason === 'bit_depth';
  }
  const upstream8 = await rawMuseProbe(apiKey, wav8, {
    model: 'muse-voice-transcribe-1.0',
    audioEncoding: 'WAV',
    mode: 'PUSH_TO_TALK',
    languageBias: ['Marathi'],
  });
  lines.push(
    `- **L2 8-bit PCM rejection**: local=${localRejected ? 'REJECTED (STT_BAD_AUDIO:bit_depth)' : 'FAILED'}, upstream=${upstream8.detail} (${upstream8.ms} ms)`
  );

  // 4. Language bias + keywords acceptance probe (valid vs unrecognized language name)
  const wavValid = buildDeterministicWavBytes('valid-16k-mono-pcm16');
  const biasProbe = await rawMuseProbe(apiKey, wavValid, {
    model: 'muse-voice-transcribe-1.0',
    audioEncoding: 'WAV',
    mode: 'PUSH_TO_TALK',
    languageBias: ['Marathi', 'Hindi', 'English'],
    keywords: buildKeywords(DRUG_DICTIONARY, 'intake'),
  });
  const unknownLangProbe = await rawMuseProbe(apiKey, wavValid, {
    model: 'muse-voice-transcribe-1.0',
    audioEncoding: 'WAV',
    mode: 'PUSH_TO_TALK',
    languageBias: ['KlingonInvalidLang'],
  });
  lines.push(
    `- **L2 languageBias + keywords acceptance**: valid=${biasProbe.detail} (${biasProbe.ms} ms), unrecognized_language=${unknownLangProbe.detail} (${unknownLangProbe.ms} ms)`
  );

  return lines;
}

async function main(): Promise<void> {
  const apiKey = process.env.META_API_KEY?.trim() ?? '';
  if (!apiKey) {
    console.log('SKIP pnpm live:muse — META_API_KEY is not set.');
    process.exit(0);
  }

  const probesOnly =
    process.argv.includes('--probes-only') || process.env.LIVE_MUSE_PROBES_ONLY === '1';

  const expectedFile = resolve(SAMPLES_DIR, 'expected.json');
  let entries: SampleExpectedEntry[] = [];
  if (existsSync(SAMPLES_DIR)) {
    if (existsSync(expectedFile)) {
      const parsed = JSON.parse(readFileSync(expectedFile, 'utf8')) as
        | SampleExpectedEntry[]
        | { samples?: SampleExpectedEntry[]; utterances?: SampleExpectedEntry[] };
      entries = Array.isArray(parsed)
        ? parsed
        : parsed.samples ?? parsed.utterances ?? [];
    } else {
      entries = readdirSync(SAMPLES_DIR)
        .filter((f: string) => f.toLowerCase().endsWith('.wav'))
        .sort()
        .map((file: string) => ({ file, reference: '' }));
    }
  }

  if (entries.length === 0 && !probesOnly) {
    console.log(`SKIP pnpm live:muse — no .wav samples found in ${SAMPLES_DIR}.`);
    process.exit(0);
  }

  const l1Health = await runL1HealthCheck();
  if (l1Health.status === 'FAIL') {
    throw new Error(`L1 /v1/health check failed: ${l1Health.detail}`);
  }

  const stt = new MetaMuseStt({
    apiKey,
    defaultLanguageBias: parseSttLanguages(process.env.STT_LANGUAGES),
    dictionary: DRUG_DICTIONARY,
  });

  const rows: string[] = [];
  const cers: number[] = [];
  const latenciesMs: number[] = [];

  for (const entry of entries) {
    const samplePath = resolve(SAMPLES_DIR, entry.file);
    if (!existsSync(samplePath)) {
      rows.push(`| ${entry.file} | ${entry.origin ?? 'real'} | ${entry.bucket ?? '-'} | MISSING | - | - | - |`);
      continue;
    }
    const bytes = new Uint8Array(readFileSync(samplePath));
    const estSec = estimateWavDurationSec(bytes);
    assertWithinLiveBudget('stt_seconds', estSec);
    try {
      const res = await stt.transcribe({
        audio: makeStreamFromBytes(bytes),
        contentLength: bytes.byteLength,
        purpose: entry.purpose ?? 'intake',
      });
      consumeLiveBudget('stt_seconds', res.durationSec ?? estSec);
      latenciesMs.push(res.ms);
      const cer = entry.reference ? computeCer(entry.reference, res.normalizedText) : null;
      if (cer !== null) cers.push(cer);
      rows.push(
        `| ${entry.file} | ${entry.origin ?? 'real'} | ${entry.bucket ?? '-'} | ${res.ms} ms | ${res.detectedLanguage ?? 'null'} | ${cer !== null ? cer.toFixed(3) : 'n/a'} | ${res.text.replace(/\|/g, '\\|')} |`
      );
    } catch (err) {
      consumeLiveBudget('stt_seconds', estSec);
      const code = isSttError(err) ? `${err.code} (${err.status})` : 'ERROR';
      rows.push(`| ${entry.file} | ${entry.origin ?? 'real'} | ${entry.bucket ?? '-'} | ${code} | - | - | - |`);
    }
  }

  const conformanceLines = await runConformanceProbes(apiKey);
  const medianCer = cers.length > 0 ? median(cers) : null;
  const p50Ms = latenciesMs.length > 0 ? Math.round(percentile(latenciesMs, 50)) : 0;
  const p95Ms = latenciesMs.length > 0 ? Math.round(percentile(latenciesMs, 95)) : 0;
  const budgetState = readLiveBudget();
  const verdict =
    medianCer === null
      ? probesOnly
        ? 'PROBES_ONLY (NO_SAMPLES)'
        : 'NEEDS_REFERENCE_TRANSCRIPTS'
      : medianCer <= CER_THRESHOLD
        ? 'GO (median CER <= 0.15)'
        : 'NO-GO (median CER > 0.15)';

  mkdirSync(dirname(REPORT_PATH), { recursive: true });
  const report = [
    '# Meta Muse Live Evaluation Report',
    '',
    `- **Endpoint**: \`${META_MUSE_DEFAULT_ENDPOINT}\``,
    `- **STT_LANGUAGES**: \`${parseSttLanguages(process.env.STT_LANGUAGES).join(',')}\``,
    `- **L1 /v1/health**: ${l1Health.status} (${l1Health.detail})`,
    `- **Samples Evaluated**: ${entries.length}`,
    `- **Latency (p50 / p95)**: ${p50Ms} ms / ${p95Ms} ms`,
    `- **Median Normalized CER**: ${medianCer !== null ? medianCer.toFixed(3) : 'n/a'} (threshold <= ${CER_THRESHOLD})`,
    `- **Budget Usage (\`stt_seconds\`)**: ${budgetState.usage.stt_seconds}s / ${budgetState.caps.stt_seconds}s`,
    `- **Recommendation**: **${verdict}**`,
    '',
    '## L2 Conformance Probes',
    ...conformanceLines,
    '',
    '## Sample Results',
    '| File | Origin | Bucket | Latency / Status | Detected Language | Normalized CER | Transcript |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...(rows.length > 0 ? rows : ['| (none) | - | - | - | - | - | - |']),
    '',
  ].join('\n');

  writeFileSync(REPORT_PATH, report, 'utf8');
  console.log(`Wrote live Muse evaluation report to ${REPORT_PATH} (${verdict})`);
}

const isMain =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
