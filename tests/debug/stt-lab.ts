// purpose: CLI tool for inspecting WAV stats, validating PCM16/mono/16k|24k, testing Meta Muse parameters, and computing CER.
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DRUG_DICTIONARY } from '../../backend/packages/parser/src/index.js';
import {
  META_MUSE_DEFAULT_ENDPOINT,
  META_MUSE_DEFAULT_MODEL,
  MetaMuseStt,
  buildKeywords,
  normalizeTextForMatching,
  normalizeTranscript,
  validateWavStream,
} from '../../backend/workers/api/src/providers/stt/index.js';
import { assertWithinLiveBudget, consumeLiveBudget, readLiveBudget } from '../../scripts/live-budget.js';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, '../..');
const HARD_STT_CAP_SEC = 250;

export interface WavStats {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  audioFormat: number;
  byteLength: number;
  dataOffset: number;
  dataSize: number;
  sampleCount: number;
  durationSec: number;
  rms: number;
  peak: number;
  dcOffset: number;
  clippingSamples: number;
  firstSpeechMs: number | null;
  lastSpeechMs: number | null;
  leadingSilenceMs: number | null;
  trailingSilenceMs: number | null;
}

export function loadDotEnvIfNeeded(): void {
  const envPath = resolve(REPO_ROOT, '.env');
  if (!existsSync(envPath)) return;
  const lines = readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

function makeStreamFromBytes(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

function readFourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0
  );
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

export function analyzeWavBytes(bytes: Uint8Array): { stats: WavStats; samples: Float32Array } {
  if (bytes.byteLength < 44 || readFourCC(bytes, 0) !== 'RIFF' || readFourCC(bytes, 8) !== 'WAVE') {
    throw new Error('Not a valid RIFF/WAVE file');
  }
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

  if (dataOffset < 0 || sampleRate <= 0 || channels <= 0 || bitsPerSample <= 0) {
    throw new Error('Missing fmt or data chunk in WAV');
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
    const sOffset = dataOffset + i * blockAlign;
    let val = 0;
    if (audioFormat === 1 && bitsPerSample === 16) {
      const i16 = view.getInt16(sOffset, true);
      if (i16 === 32767 || i16 === -32768) clippingSamples += 1;
      val = i16 / 32768;
    } else if (audioFormat === 1 && bitsPerSample === 8) {
      val = (bytes[sOffset]! - 128) / 128;
    } else if (audioFormat === 3 && bitsPerSample === 32) {
      val = view.getFloat32(sOffset, true);
      if (Math.abs(val) >= 0.999) clippingSamples += 1;
    }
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
  let firstActiveFrame = -1;
  let lastActiveFrame = -1;
  for (let f = 0; f < frameCount; f += 1) {
    const start = f * winSamples;
    const end = Math.min(sampleCount, start + winSamples);
    let fSq = 0;
    for (let i = start; i < end; i += 1) {
      const s = samples[i] ?? 0;
      fSq += s * s;
    }
    const fRms = Math.sqrt(fSq / (end - start));
    if (fRms >= 0.01) {
      if (firstActiveFrame === -1) firstActiveFrame = f;
      lastActiveFrame = f;
    }
  }

  const firstSpeechMs = firstActiveFrame >= 0 ? Math.round(((firstActiveFrame * winSamples) / sampleRate) * 1000) : null;
  const lastSpeechMs =
    lastActiveFrame >= 0 ? Math.round((((lastActiveFrame + 1) * winSamples) / sampleRate) * 1000) : null;
  const totalMs = Math.round(durationSec * 1000);
  const leadingSilenceMs = firstSpeechMs;
  const trailingSilenceMs = lastSpeechMs !== null ? Math.max(0, totalMs - lastSpeechMs) : null;

  return {
    stats: {
      sampleRate,
      channels,
      bitsPerSample,
      audioFormat,
      byteLength: bytes.byteLength,
      dataOffset,
      dataSize,
      sampleCount,
      durationSec: Number(durationSec.toFixed(3)),
      rms: Number(rms.toFixed(5)),
      peak: Number(peak.toFixed(5)),
      dcOffset: Number(dcOffset.toFixed(6)),
      clippingSamples,
      firstSpeechMs,
      lastSpeechMs,
      leadingSilenceMs,
      trailingSilenceMs,
    },
    samples,
  };
}

export function resampleLinearMonoPcm16Wav(
  samples: Float32Array,
  srcRate: number,
  dstRate: 16000 | 24000
): Uint8Array {
  let outSamples: Float32Array;
  if (srcRate === dstRate) {
    outSamples = samples;
  } else {
    const ratio = srcRate / dstRate;
    const outLen = Math.max(1, Math.round(samples.length / ratio));
    outSamples = new Float32Array(outLen);
    const lastIdx = samples.length - 1;
    for (let i = 0; i < outLen; i += 1) {
      const pos = i * ratio;
      const i0 = Math.floor(pos);
      const i1 = Math.min(lastIdx, i0 + 1);
      const frac = pos - i0;
      const s0 = samples[i0] ?? 0;
      const s1 = samples[i1] ?? s0;
      outSamples[i] = s0 + (s1 - s0) * frac;
    }
  }

  const dataSize = outSamples.length * 2;
  const out = new Uint8Array(44 + dataSize);
  const view = new DataView(out.buffer);
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, dstRate, true);
  view.setUint32(28, dstRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);
  for (let i = 0; i < outSamples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, outSamples[i] ?? 0));
    const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, int16)), true);
  }
  return out;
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
  for (let j = 0; j <= n; j += 1) dp[j] = j;
  for (let i = 1; i <= m; i += 1) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= n; j += 1) {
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
  return Number((levenshteinChars(ref, hyp) / refLen).toFixed(4));
}

function lookupReference(wavPath: string): string | undefined {
  const expectedPath = resolve(REPO_ROOT, 'tests/live/samples/expected.json');
  if (!existsSync(expectedPath)) return undefined;
  const parsed = JSON.parse(readFileSync(expectedPath, 'utf8')) as {
    samples?: Array<{ file?: string; reference?: string }>;
  };
  const name = basename(wavPath);
  return parsed.samples?.find((s) => s.file === name)?.reference;
}

function inspectZeroWidth(text: string): { zwjCount: number; zwnjCount: number; zwspCount: number } {
  let zwjCount = 0;
  let zwnjCount = 0;
  let zwspCount = 0;
  for (const ch of text) {
    if (ch === '\u200D') zwjCount += 1;
    else if (ch === '\u200C') zwnjCount += 1;
    else if (ch === '\u200B') zwspCount += 1;
  }
  return { zwjCount, zwnjCount, zwspCount };
}

export async function callMuseDirect(params: {
  apiKey: string;
  wavBytes: Uint8Array;
  bias: string[] | null;
  keywords: string[] | null;
}): Promise<{
  text: string;
  normalizedText: string;
  detectedLanguage: string | null;
  turns: unknown[];
  durationSec: number;
  ms: number;
}> {
  const validated = await validateWavStream(makeStreamFromBytes(params.wavBytes), {
    contentLength: params.wavBytes.byteLength,
    maxAudioSeconds: 90,
  });

  if (params.bias !== null) {
    // Use MetaMuseStt adapter when languageBias is provided (matches production path).
    const stt = new MetaMuseStt({
      apiKey: params.apiKey,
      defaultLanguageBias: params.bias,
      defaultKeywords: params.keywords ?? [],
    });
    const res = await stt.transcribe({
      audio: makeStreamFromBytes(params.wavBytes),
      contentLength: params.wavBytes.byteLength,
      bias: params.bias,
      keywords: params.keywords ?? [],
    });
    return {
      text: res.text,
      normalizedText: res.normalizedText,
      detectedLanguage: res.detectedLanguage,
      turns: res.turns,
      durationSec: res.durationSec,
      ms: res.ms,
    };
  }

  // Direct multipart request when languageBias is explicitly omitted ('off').
  const requestMeta: Record<string, unknown> = {
    model: META_MUSE_DEFAULT_MODEL,
    audioEncoding: 'WAV',
    mode: 'PUSH_TO_TALK',
  };
  if (params.keywords && params.keywords.length > 0) {
    requestMeta.keywords = params.keywords;
  }
  const form = new FormData();
  form.append('request', new Blob([JSON.stringify(requestMeta)], { type: 'application/json' }), 'request.json');
  form.append('audio', new Blob([new Uint8Array(params.wavBytes)], { type: 'audio/wav' }), 'recording.wav');

  const t0 = performance.now();
  const res = await fetch(META_MUSE_DEFAULT_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.apiKey}`,
      Accept: 'application/json',
    },
    body: form,
  });
  const ms = Math.round(performance.now() - t0);
  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    throw new Error(`Meta Muse HTTP ${res.status}: ${bodyText.slice(0, 200)}`);
  }
  const json = (await res.json()) as {
    text?: string;
    transcript?: string;
    detectedLanguage?: string | null;
    turns?: Array<{ text?: string; startMs?: number; endMs?: number; speaker?: string | null }>;
  };
  const rawText = (json.text ?? json.transcript ?? '').trim();
  const norm = normalizeTranscript({
    text: rawText,
    turns: json.turns,
    detectedLanguage: json.detectedLanguage ?? null,
    durationSec: validated.meta.durationSec,
  });
  return {
    text: norm.text,
    normalizedText: norm.normalizedText,
    detectedLanguage: norm.detectedLanguage,
    turns: norm.turns,
    durationSec: validated.meta.durationSec,
    ms,
  };
}

function parseCli(argv: string[]) {
  let wavPath = '';
  let keywordsMode: 'on' | 'off' | 'intake' | 'teachback' = 'on';
  let biasArg = 'Marathi,Hindi,English';
  let targetRate: 16000 | 24000 | null = null;
  let refText: string | undefined;
  let dryRun = false;

  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]!;
    if ((a === '--wav' || a === '-i') && argv[i + 1]) {
      wavPath = argv[++i]!;
    } else if (a === '--keywords' && argv[i + 1]) {
      keywordsMode = argv[++i]! as typeof keywordsMode;
    } else if (a === '--bias' && argv[i + 1]) {
      biasArg = argv[++i]!;
    } else if (a === '--rate' && argv[i + 1]) {
      const r = Number(argv[++i]!);
      if (r !== 16000 && r !== 24000) throw new Error(`Unsupported --rate ${r}`);
      targetRate = r;
    } else if (a === '--ref' && argv[i + 1]) {
      refText = argv[++i]!;
    } else if (a === '--dry-run') {
      dryRun = true;
    } else if (!a.startsWith('-') && !wavPath) {
      wavPath = a;
    }
  }

  if (!wavPath) {
    throw new Error(
      'Usage: pnpm tsx tests/debug/stt-lab.ts <wav> [--keywords on|off|intake|teachback] [--bias Marathi,Hindi,English|Marathi|off] [--rate 16000|24000] [--ref "..."] [--dry-run]'
    );
  }

  return { wavPath: resolve(wavPath), keywordsMode, biasArg, targetRate, refText, dryRun };
}

async function main(): Promise<void> {
  loadDotEnvIfNeeded();
  const opts = parseCli(process.argv.slice(2));
  const rawBytes = new Uint8Array(readFileSync(opts.wavPath));
  const initialAnalysis = analyzeWavBytes(rawBytes);

  let workingBytes = rawBytes;
  if (opts.targetRate && opts.targetRate !== initialAnalysis.stats.sampleRate) {
    workingBytes = resampleLinearMonoPcm16Wav(
      initialAnalysis.samples,
      initialAnalysis.stats.sampleRate,
      opts.targetRate
    );
  }
  const activeAnalysis = analyzeWavBytes(workingBytes);

  // Validate PCM16/mono/16k|24k using production validator
  const validated = await validateWavStream(makeStreamFromBytes(workingBytes), {
    contentLength: workingBytes.byteLength,
    maxAudioSeconds: 90,
  });
  await validated.stream.cancel();

  const reference = opts.refText ?? lookupReference(opts.wavPath);
  const bias: string[] | null =
    opts.biasArg.trim().toLowerCase() === 'off'
      ? null
      : opts.biasArg
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);

  const keywords: string[] | null =
    opts.keywordsMode === 'off'
      ? null
      : buildKeywords(DRUG_DICTIONARY, opts.keywordsMode === 'teachback' ? 'teachback' : 'intake');

  const budgetBefore = readLiveBudget();
  if (opts.dryRun) {
    console.log(
      JSON.stringify(
        {
          file: opts.wavPath,
          dryRun: true,
          stats: activeAnalysis.stats,
          config: {
            rate: activeAnalysis.stats.sampleRate,
            bias: bias ?? 'OMITTED',
            keywordsCount: keywords?.length ?? 0,
          },
          budget: budgetBefore.usage,
        },
        null,
        2
      )
    );
    return;
  }

  const apiKey = process.env.META_API_KEY?.trim() ?? '';
  if (!apiKey) {
    throw new Error('META_API_KEY is required for live Meta Muse calls (use --dry-run for offline WAV inspection).');
  }

  const projected = budgetBefore.usage.stt_seconds + activeAnalysis.stats.durationSec;
  if (projected > HARD_STT_CAP_SEC) {
    throw new Error(
      `Hard B2 STT cap (${HARD_STT_CAP_SEC}s) would be exceeded: ${budgetBefore.usage.stt_seconds} + ${activeAnalysis.stats.durationSec} = ${projected.toFixed(2)}s`
    );
  }
  assertWithinLiveBudget('stt_seconds', activeAnalysis.stats.durationSec);

  const sttRes = await callMuseDirect({
    apiKey,
    wavBytes: workingBytes,
    bias,
    keywords,
  });
  const budgetAfter = consumeLiveBudget('stt_seconds', activeAnalysis.stats.durationSec);

  const cerRaw = reference ? computeCer(reference, sttRes.text) : null;
  const cerNorm = reference ? computeCer(reference, sttRes.normalizedText) : null;

  console.log(
    JSON.stringify(
      {
        file: opts.wavPath,
        stats: activeAnalysis.stats,
        config: {
          rate: activeAnalysis.stats.sampleRate,
          bias: bias ?? 'OMITTED',
          keywordsCount: keywords?.length ?? 0,
        },
        muse: {
          ms: sttRes.ms,
          detectedLanguage: sttRes.detectedLanguage,
          turnsCount: sttRes.turns.length,
          text: sttRes.text,
          normalizedText: sttRes.normalizedText,
          zwRaw: inspectZeroWidth(sttRes.text),
          zwNorm: inspectZeroWidth(sttRes.normalizedText),
        },
        reference: reference ?? null,
        cerRaw,
        cerNorm,
        budgetSttSeconds: `${budgetAfter.usage.stt_seconds}/${HARD_STT_CAP_SEC} (cap ${budgetAfter.caps.stt_seconds})`,
      },
      null,
      2
    )
  );
}

const isMain =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
