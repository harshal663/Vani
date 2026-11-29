// purpose: Opt-in live Meta Muse Voice Transcribe accuracy (CER) and conformance probe script.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..');
const SAMPLES_DIR = resolve(REPO_ROOT, 'tests/live/samples');
const REPORT_PATH = resolve(REPO_ROOT, 'tests/live/report.md');
const CER_THRESHOLD = 0.15;

interface SampleExpectedEntry {
  file: string;
  bucket?: string;
  reference: string;
  purpose?: 'intake' | 'followup' | 'teachback';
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

function computeCer(reference: string, hypothesis: string): number {
  const ref = cleanForCer(reference);
  const hyp = cleanForCer(hypothesis);
  const refLen = Array.from(ref).length;
  if (refLen === 0) return Array.from(hyp).length === 0 ? 0 : 1;
  return levenshteinChars(ref, hyp) / refLen;
}

function median(values: number[]): number {
  if (values.length === 0) return 1;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

async function rawMuseProbe(
  apiKey: string,
  wavBytes: Uint8Array,
  requestMeta: Record<string, unknown>
): Promise<{ status: number; detail: string }> {
  const form = new FormData();
  form.append(
    'request',
    new Blob([JSON.stringify(requestMeta)], { type: 'application/json' }),
    'request.json'
  );
  form.append('audio', new Blob([new Uint8Array(wavBytes)], { type: 'audio/wav' }), 'probe.wav');

  const res = await fetch(META_MUSE_DEFAULT_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
    },
    body: form,
  });
  await res.body?.cancel().catch(() => {});
  return { status: res.status, detail: `HTTP ${res.status}` };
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
    const r16 = await stt.transcribe({
      audio: makeStreamFromBytes(wav16),
      contentLength: wav16.byteLength,
      purpose: 'intake',
    });
    lines.push(`- **16kHz mono PCM16**: PASS (${r16.ms} ms, text length ${r16.text.length})`);
  } catch (err) {
    lines.push(
      `- **16kHz mono PCM16**: FAIL (${isSttError(err) ? `${err.code} ${err.status}` : 'error'})`
    );
  }

  // 2. 24kHz acceptance probe
  try {
    const wav24 = buildDeterministicWavBytes('valid-24k-mono-pcm16');
    const r24 = await stt.transcribe({
      audio: makeStreamFromBytes(wav24),
      contentLength: wav24.byteLength,
      purpose: 'intake',
    });
    lines.push(`- **24kHz mono PCM16**: PASS (${r24.ms} ms, text length ${r24.text.length})`);
  } catch (err) {
    lines.push(
      `- **24kHz mono PCM16**: FAIL (${isSttError(err) ? `${err.code} ${err.status}` : 'error'})`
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
    `- **8-bit PCM rejection**: local=${localRejected ? 'REJECTED (STT_BAD_AUDIO:bit_depth)' : 'FAILED'}, upstream=${upstream8.detail}`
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
    `- **languageBias + keywords acceptance**: valid=${biasProbe.detail}, unrecognized_language=${unknownLangProbe.detail}`
  );

  return lines;
}

async function main(): Promise<void> {
  const apiKey = process.env.META_API_KEY?.trim() ?? '';
  if (!apiKey) {
    console.log('SKIP pnpm live:muse — META_API_KEY is not set.');
    process.exit(0);
  }
  if (!existsSync(SAMPLES_DIR)) {
    console.log(`SKIP pnpm live:muse — samples directory absent (${SAMPLES_DIR}).`);
    process.exit(0);
  }

  const expectedFile = resolve(SAMPLES_DIR, 'expected.json');
  let entries: SampleExpectedEntry[] = [];
  if (existsSync(expectedFile)) {
    const parsed = JSON.parse(readFileSync(expectedFile, 'utf8')) as
      | SampleExpectedEntry[]
      | { samples?: SampleExpectedEntry[] };
    entries = Array.isArray(parsed) ? parsed : parsed.samples ?? [];
  } else {
    entries = readdirSync(SAMPLES_DIR)
      .filter((f: string) => f.toLowerCase().endsWith('.wav'))
      .sort()
      .map((file: string) => ({ file, reference: '' }));
  }

  if (entries.length === 0) {
    console.log(`SKIP pnpm live:muse — no .wav samples found in ${SAMPLES_DIR}.`);
    process.exit(0);
  }

  const stt = new MetaMuseStt({
    apiKey,
    defaultLanguageBias: parseSttLanguages(process.env.STT_LANGUAGES),
    dictionary: DRUG_DICTIONARY,
  });

  const rows: string[] = [];
  const cers: number[] = [];

  for (const entry of entries) {
    const samplePath = resolve(SAMPLES_DIR, entry.file);
    if (!existsSync(samplePath)) {
      rows.push(`| ${entry.file} | ${entry.bucket ?? '-'} | MISSING | - | - | - |`);
      continue;
    }
    const bytes = new Uint8Array(readFileSync(samplePath));
    try {
      const res = await stt.transcribe({
        audio: makeStreamFromBytes(bytes),
        contentLength: bytes.byteLength,
        purpose: entry.purpose ?? 'intake',
      });
      const cer = entry.reference ? computeCer(entry.reference, res.normalizedText) : null;
      if (cer !== null) cers.push(cer);
      rows.push(
        `| ${entry.file} | ${entry.bucket ?? '-'} | ${res.ms} ms | ${res.detectedLanguage ?? 'null'} | ${cer !== null ? cer.toFixed(3) : 'n/a'} | ${res.text.replace(/\|/g, '\\|')} |`
      );
    } catch (err) {
      const code = isSttError(err) ? `${err.code} (${err.status})` : 'ERROR';
      rows.push(`| ${entry.file} | ${entry.bucket ?? '-'} | ${code} | - | - | - |`);
    }
  }

  const conformanceLines = await runConformanceProbes(apiKey);
  const medianCer = cers.length > 0 ? median(cers) : null;
  const verdict =
    medianCer === null
      ? 'NEEDS_REFERENCE_TRANSCRIPTS'
      : medianCer <= CER_THRESHOLD
        ? 'GO (median CER <= 0.15)'
        : 'NO-GO (median CER > 0.15)';

  mkdirSync(dirname(REPORT_PATH), { recursive: true });
  const report = [
    '# Meta Muse Live Evaluation Report',
    '',
    `- **Endpoint**: \`${META_MUSE_DEFAULT_ENDPOINT}\``,
    `- **STT_LANGUAGES**: \`${parseSttLanguages(process.env.STT_LANGUAGES).join(',')}\``,
    `- **Samples Evaluated**: ${entries.length}`,
    `- **Median Normalized CER**: ${medianCer !== null ? medianCer.toFixed(3) : 'n/a'} (threshold <= ${CER_THRESHOLD})`,
    `- **Recommendation**: **${verdict}**`,
    '',
    '## Conformance Probes',
    ...conformanceLines,
    '',
    '## Sample Results',
    '| File | Bucket | Latency / Status | Detected Language | Normalized CER | Transcript |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');

  writeFileSync(REPORT_PATH, report, 'utf8');
  console.log(`Wrote live Muse evaluation report to ${REPORT_PATH} (${verdict})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
