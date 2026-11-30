// purpose: Convert and normalize audio files to Chrome fake-capture mono 16-bit PCM 16 kHz WAV with 0.5s leading and 3.0s trailing silence.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const TARGET_SAMPLE_RATE = 16_000;
export const TARGET_CHANNELS = 1;
export const TARGET_BITS_PER_SAMPLE = 16;
export const DEFAULT_LEADING_SILENCE_SEC = 0.5;
export const DEFAULT_TRAILING_SILENCE_SEC = 3.0;

export interface ParsedPcmWav {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  audioFormat: number;
  monoSamples: Float32Array;
}

export interface PrepLiveSampleOptions {
  leadingSilenceSec?: number;
  trailingSilenceSec?: number;
}

export interface PrepLiveSampleResult {
  wavBytes: Uint8Array;
  sampleRate: 16000;
  channels: 1;
  bitsPerSample: 16;
  durationSec: number;
  sourceSampleRate: number;
  sourceChannels: number;
  usedFfmpeg: boolean;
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

export function isRiffWav(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 12 && readFourCC(bytes, 0) === 'RIFF' && readFourCC(bytes, 8) === 'WAVE';
}

export function parseWavToMonoFloat32(bytes: Uint8Array): ParsedPcmWav {
  if (!isRiffWav(bytes)) {
    throw new Error('Input is not a valid RIFF/WAVE file.');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;

  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let fmtFound = false;
  let dataStart = -1;
  let dataEnd = -1;

  while (offset + 8 <= bytes.byteLength) {
    const chunkId = readFourCC(bytes, offset);
    const chunkSize = view.getUint32(offset + 4, true);
    const payloadStart = offset + 8;
    const payloadEnd = Math.min(bytes.byteLength, payloadStart + chunkSize);

    if (chunkId === 'fmt ') {
      if (chunkSize < 16 || payloadStart + 16 > bytes.byteLength) {
        throw new Error('Truncated WAV fmt chunk.');
      }
      audioFormat = view.getUint16(payloadStart, true);
      channels = view.getUint16(payloadStart + 2, true);
      sampleRate = view.getUint32(payloadStart + 4, true);
      bitsPerSample = view.getUint16(payloadStart + 14, true);
      if (audioFormat === 0xfffe && chunkSize >= 40 && payloadStart + 26 <= bytes.byteLength) {
        // WAVE_FORMAT_EXTENSIBLE: subformat GUID starts at offset 24 (first 2 bytes = format tag)
        audioFormat = view.getUint16(payloadStart + 24, true);
      }
      fmtFound = true;
    } else if (chunkId === 'data') {
      dataStart = payloadStart;
      dataEnd = payloadEnd;
      break;
    }

    offset = payloadStart + chunkSize + (chunkSize % 2);
  }

  if (!fmtFound || dataStart < 0 || dataEnd < dataStart) {
    throw new Error('WAV file is missing fmt or data chunk.');
  }
  if (channels < 1 || sampleRate <= 0) {
    throw new Error(`Invalid WAV geometry: channels=${channels}, sampleRate=${sampleRate}`);
  }
  if (audioFormat !== 1 && audioFormat !== 3) {
    throw new Error(`Unsupported WAV format tag ${audioFormat} (expected PCM=1 or Float=3).`);
  }

  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = channels * bytesPerSample;
  if (!Number.isInteger(bytesPerSample) || blockAlign <= 0) {
    throw new Error(`Unsupported WAV bit depth: ${bitsPerSample}`);
  }

  const frameCount = Math.floor((dataEnd - dataStart) / blockAlign);
  const mono = new Float32Array(frameCount);

  for (let i = 0; i < frameCount; i += 1) {
    let sum = 0;
    const frameOffset = dataStart + i * blockAlign;
    for (let ch = 0; ch < channels; ch += 1) {
      const sampleOffset = frameOffset + ch * bytesPerSample;
      let val = 0;
      if (audioFormat === 3 && bitsPerSample === 32) {
        val = view.getFloat32(sampleOffset, true);
      } else if (audioFormat === 1 && bitsPerSample === 8) {
        val = (bytes[sampleOffset]! - 128) / 128;
      } else if (audioFormat === 1 && bitsPerSample === 16) {
        val = view.getInt16(sampleOffset, true) / 32768;
      } else if (audioFormat === 1 && bitsPerSample === 24) {
        const b0 = bytes[sampleOffset]!;
        const b1 = bytes[sampleOffset + 1]!;
        const b2 = bytes[sampleOffset + 2]!;
        let int24 = b0 | (b1 << 8) | (b2 << 16);
        if (int24 & 0x800000) int24 |= ~0xffffff;
        val = int24 / 8388608;
      } else if (audioFormat === 1 && bitsPerSample === 32) {
        val = view.getInt32(sampleOffset, true) / 2147483648;
      } else {
        throw new Error(`Unsupported PCM format=${audioFormat} bitsPerSample=${bitsPerSample}`);
      }
      sum += val;
    }
    mono[i] = Math.max(-1, Math.min(1, sum / channels));
  }

  return { sampleRate, channels, bitsPerSample, audioFormat, monoSamples: mono };
}

export function resampleMonoFloat32(
  samples: Float32Array,
  srcRate: number,
  dstRate: number = TARGET_SAMPLE_RATE
): Float32Array {
  if (samples.length === 0 || srcRate === dstRate) {
    return new Float32Array(samples);
  }
  const ratio = srcRate / dstRate;
  const outLength = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLength);

  for (let i = 0; i < outLength; i += 1) {
    const pos = i * ratio;
    const idx0 = Math.floor(pos);
    const idx1 = Math.min(samples.length - 1, idx0 + 1);
    const frac = pos - idx0;
    const s0 = samples[idx0] ?? 0;
    const s1 = samples[idx1] ?? 0;
    out[i] = s0 + (s1 - s0) * frac;
  }

  return out;
}

export function encodePcm16Mono16kWithSilence(
  monoSamples16k: Float32Array,
  leadingSilenceSec: number = DEFAULT_LEADING_SILENCE_SEC,
  trailingSilenceSec: number = DEFAULT_TRAILING_SILENCE_SEC
): Uint8Array {
  const leadFrames = Math.max(0, Math.round(leadingSilenceSec * TARGET_SAMPLE_RATE));
  const trailFrames = Math.max(0, Math.round(trailingSilenceSec * TARGET_SAMPLE_RATE));
  const totalFrames = leadFrames + monoSamples16k.length + trailFrames;
  const dataSize = totalFrames * TARGET_CHANNELS * (TARGET_BITS_PER_SAMPLE / 8);

  const out = new Uint8Array(44 + dataSize);
  const view = new DataView(out.buffer);
  const byteRate = TARGET_SAMPLE_RATE * TARGET_CHANNELS * (TARGET_BITS_PER_SAMPLE / 8);
  const blockAlign = TARGET_CHANNELS * (TARGET_BITS_PER_SAMPLE / 8);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, (36 + dataSize) >>> 0, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, TARGET_CHANNELS, true);
  view.setUint32(24, TARGET_SAMPLE_RATE, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, TARGET_BITS_PER_SAMPLE, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize >>> 0, true);

  const dataOffset = 44;
  for (let i = 0; i < monoSamples16k.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, monoSamples16k[i] ?? 0));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    view.setInt16(dataOffset + (leadFrames + i) * 2, int16, true);
  }

  return out;
}

export function normalizeWavBytesForChrome(
  wavBytes: Uint8Array,
  options: PrepLiveSampleOptions = {}
): PrepLiveSampleResult {
  const parsed = parseWavToMonoFloat32(wavBytes);
  const resampled = resampleMonoFloat32(parsed.monoSamples, parsed.sampleRate, TARGET_SAMPLE_RATE);
  const leadingSilenceSec = options.leadingSilenceSec ?? DEFAULT_LEADING_SILENCE_SEC;
  const trailingSilenceSec = options.trailingSilenceSec ?? DEFAULT_TRAILING_SILENCE_SEC;
  const outBytes = encodePcm16Mono16kWithSilence(resampled, leadingSilenceSec, trailingSilenceSec);
  const durationSec = Number(((outBytes.byteLength - 44) / (TARGET_SAMPLE_RATE * 2)).toFixed(3));

  return {
    wavBytes: outBytes,
    sampleRate: TARGET_SAMPLE_RATE,
    channels: TARGET_CHANNELS,
    bitsPerSample: TARGET_BITS_PER_SAMPLE,
    durationSec,
    sourceSampleRate: parsed.sampleRate,
    sourceChannels: parsed.channels,
    usedFfmpeg: false,
  };
}

function transcodeToTempWavWithFfmpeg(inputPath: string): Uint8Array {
  const workDir = mkdtempSync(join(tmpdir(), 'vani-prep-wav-'));
  const tmpOut = join(workDir, 'decoded.wav');
  try {
    const proc = spawnSync(
      'ffmpeg',
      ['-y', '-i', inputPath, '-ac', '1', '-ar', String(TARGET_SAMPLE_RATE), '-c:a', 'pcm_s16le', tmpOut],
      { encoding: 'utf8' }
    );
    if (proc.error) {
      throw new Error(
        `Non-WAV input "${inputPath}" requires ffmpeg on PATH, or provide a RIFF/WAV file (${proc.error.message}).`
      );
    }
    if (proc.status !== 0 || !existsSync(tmpOut)) {
      throw new Error(`ffmpeg failed (${proc.status}): ${proc.stderr || proc.stdout}`);
    }
    return new Uint8Array(readFileSync(tmpOut));
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

export function prepLiveSampleFile(
  inputPath: string,
  outputPath?: string,
  options: PrepLiveSampleOptions = {}
): { outputPath: string; result: PrepLiveSampleResult } {
  const absIn = resolve(inputPath);
  if (!existsSync(absIn)) {
    throw new Error(`Input audio file not found: ${absIn}`);
  }
  const rawBytes = new Uint8Array(readFileSync(absIn));
  let usedFfmpeg = false;
  let wavInput: Uint8Array = rawBytes;
  if (!isRiffWav(rawBytes)) {
    wavInput = transcodeToTempWavWithFfmpeg(absIn);
    usedFfmpeg = true;
  }

  const normalized = normalizeWavBytesForChrome(wavInput, options);
  const result: PrepLiveSampleResult = { ...normalized, usedFfmpeg };

  const defaultOut = join(
    dirname(absIn),
    `${basename(absIn, extname(absIn))}.chrome16k.wav`
  );
  const absOut = resolve(outputPath ?? defaultOut);
  mkdirSync(dirname(absOut), { recursive: true });
  writeFileSync(absOut, result.wavBytes);

  return { outputPath: absOut, result };
}

/**
 * Verified Chromium flags for deterministic fake-microphone WAV playback without looping.
 */
export function buildFakeAudioCaptureArgs(wavPath: string): string[] {
  return [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-audio-capture=${resolve(wavPath)}%noloop`,
  ];
}

function parseCliArgs(argv: string[]): {
  input: string;
  output?: string;
  leadSec: number;
  trailSec: number;
} {
  let input = '';
  let output: string | undefined;
  let leadSec = DEFAULT_LEADING_SILENCE_SEC;
  let trailSec = DEFAULT_TRAILING_SILENCE_SEC;

  const positional: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--in' && argv[i + 1]) {
      input = argv[++i]!;
    } else if (arg === '--out' && argv[i + 1]) {
      output = argv[++i]!;
    } else if (arg === '--lead' && argv[i + 1]) {
      leadSec = Number(argv[++i]!);
    } else if (arg === '--trail' && argv[i + 1]) {
      trailSec = Number(argv[++i]!);
    } else if (!arg.startsWith('-')) {
      positional.push(arg);
    }
  }

  if (!input && positional[0]) input = positional[0];
  if (!output && positional[1]) output = positional[1];
  if (!input) {
    throw new Error(
      'Usage: pnpm tsx scripts/prep-live-sample.ts <input-audio> [output-16k.wav] [--lead 0.5] [--trail 3.0]'
    );
  }
  return { input, output, leadSec, trailSec };
}

const isMain =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  const args = parseCliArgs(process.argv.slice(2));
  const { outputPath, result } = prepLiveSampleFile(args.input, args.output, {
    leadingSilenceSec: args.leadSec,
    trailingSilenceSec: args.trailSec,
  });
  console.log(
    `Prepared Chrome fake-capture WAV: ${outputPath} (${result.sampleRate} Hz, ${result.channels} ch, ${result.bitsPerSample}-bit, ${result.durationSec}s, src=${result.sourceSampleRate}Hz/${result.sourceChannels}ch)`
  );
}
