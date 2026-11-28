import { VaniError } from '@vani/shared';

export interface ValidatedWavAudio {
  bytes: Uint8Array;
  audioFormat: 1;
  channels: 1;
  sampleRate: 16000 | 24000;
  bitsPerSample: 16;
  dataByteLength: number;
  durationSeconds: number;
}

const SUPPORTED_MUSE_SAMPLE_RATES = new Set([16000, 24000]);
const MAX_WAV_PAYLOAD_BYTES = 4_500_000; // ~55s of 24kHz 16-bit mono PCM is ~2.64MB

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[offset + i] ?? 0);
  }
  return out;
}

export function decodeBase64Audio(base64Input: string): Uint8Array {
  const cleaned = base64Input.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  if (!cleaned || cleaned.length % 4 === 1 || !/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
    throw new VaniError({
      code: 'INVALID_AUDIO_PAYLOAD',
      status: 400,
      message: 'Audio payload is not valid base64.',
      retryable: false,
    });
  }
  try {
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    throw new VaniError({
      code: 'INVALID_AUDIO_PAYLOAD',
      status: 400,
      message: 'Failed to decode base64 audio payload.',
      retryable: false,
    });
  }
}

/**
 * Inspects actual binary WAV RIFF/WAVE/fmt/data headers.
 * Never trusts filename extensions or client-provided metadata alone.
 * Enforces Muse-supported format: uncompressed signed 16-bit PCM, mono, 24 kHz (preferred) or 16 kHz, <= maxDurationSeconds.
 */
export function validatePcmWavAudio(
  bytes: Uint8Array,
  maxDurationSeconds = 55
): ValidatedWavAudio {
  if (bytes.byteLength < 44) {
    throw new VaniError({
      code: 'INVALID_AUDIO_PAYLOAD',
      status: 400,
      message: 'Audio payload is too small to be a valid PCM WAV file.',
    });
  }

  if (bytes.byteLength > MAX_WAV_PAYLOAD_BYTES) {
    throw new VaniError({
      code: 'PAYLOAD_TOO_LARGE',
      status: 413,
      message: `WAV payload (${bytes.byteLength} bytes) exceeds maximum allowed size (${MAX_WAV_PAYLOAD_BYTES} bytes).`,
    });
  }

  const riff = readAscii(bytes, 0, 4);
  const wave = readAscii(bytes, 8, 4);
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new VaniError({
      code: 'UNSUPPORTED_AUDIO_FORMAT',
      status: 400,
      message: 'Audio must be a valid RIFF/WAVE PCM WAV file (compressed WebM/OGG/MP3/M4A must be converted to 16-bit mono PCM WAV before upload).',
    });
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  let audioFormat: number | null = null;
  let channels: number | null = null;
  let sampleRate: number | null = null;
  let bitsPerSample: number | null = null;
  let dataByteLength: number | null = null;

  while (offset + 8 <= bytes.byteLength) {
    const chunkId = readAscii(bytes, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkDataStart = offset + 8;

    if (chunkDataStart + chunkSize > bytes.byteLength) {
      throw new VaniError({
        code: 'INVALID_AUDIO_PAYLOAD',
        status: 400,
        message: `Truncated WAV chunk "${chunkId}" in audio payload.`,
      });
    }

    if (chunkId === 'fmt ') {
      if (chunkSize < 16) {
        throw new VaniError({
          code: 'INVALID_AUDIO_PAYLOAD',
          status: 400,
          message: 'Malformed WAV fmt chunk.',
        });
      }
      audioFormat = view.getUint16(chunkDataStart, true);
      channels = view.getUint16(chunkDataStart + 2, true);
      sampleRate = view.getUint32(chunkDataStart + 4, true);
      bitsPerSample = view.getUint16(chunkDataStart + 14, true);
    } else if (chunkId === 'data') {
      dataByteLength = chunkSize;
    }

    // WAV chunks are word-aligned (padded to even byte boundary)
    offset = chunkDataStart + chunkSize + (chunkSize % 2);
  }

  if (
    audioFormat === null ||
    channels === null ||
    sampleRate === null ||
    bitsPerSample === null ||
    dataByteLength === null
  ) {
    throw new VaniError({
      code: 'INVALID_AUDIO_PAYLOAD',
      status: 400,
      message: 'WAV file is missing required fmt or data chunks.',
    });
  }

  if (audioFormat !== 1) {
    throw new VaniError({
      code: 'UNSUPPORTED_AUDIO_FORMAT',
      status: 400,
      message: `Unsupported WAV encoding format (${audioFormat}). Signed 16-bit PCM (format 1) is required.`,
    });
  }

  if (channels !== 1) {
    throw new VaniError({
      code: 'UNSUPPORTED_AUDIO_FORMAT',
      status: 400,
      message: `Unsupported WAV channel count (${channels}). Mono (1 channel) audio is required for Meta Muse.`,
    });
  }

  if (bitsPerSample !== 16) {
    throw new VaniError({
      code: 'UNSUPPORTED_AUDIO_FORMAT',
      status: 400,
      message: `Unsupported WAV bit depth (${bitsPerSample}-bit). Signed 16-bit PCM is required.`,
    });
  }

  if (!SUPPORTED_MUSE_SAMPLE_RATES.has(sampleRate)) {
    throw new VaniError({
      code: 'UNSUPPORTED_AUDIO_FORMAT',
      status: 400,
      message: `Unsupported WAV sample rate (${sampleRate} Hz). Meta Muse requires 24000 Hz (preferred) or 16000 Hz.`,
    });
  }

  if (dataByteLength <= 0) {
    throw new VaniError({
      code: 'INVALID_AUDIO_PAYLOAD',
      status: 400,
      message: 'WAV audio contains zero audio frames.',
    });
  }

  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const durationSeconds = Number((dataByteLength / byteRate).toFixed(3));

  if (durationSeconds > maxDurationSeconds) {
    throw new VaniError({
      code: 'AUDIO_TOO_LONG',
      status: 400,
      message: `Recorded WAV audio duration (${durationSeconds}s) exceeds maximum allowed limit of ${maxDurationSeconds} seconds.`,
    });
  }

  return {
    bytes,
    audioFormat: 1,
    channels: 1,
    sampleRate: sampleRate as 16000 | 24000,
    bitsPerSample: 16,
    dataByteLength,
    durationSeconds,
  };
}

/**
 * Helper to generate a minimal valid silent 16-bit mono PCM WAV buffer (for tests & smoke-test fixtures).
 */
export function buildSilentPcmWav(sampleRate: 16000 | 24000 = 24000, durationSeconds = 1): Uint8Array {
  const numSamples = Math.max(1, Math.floor(sampleRate * durationSeconds));
  const dataByteLength = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byteRate
  view.setUint16(32, 2, true); // blockAlign
  view.setUint16(34, 16, true); // bitsPerSample
  writeStr(36, 'data');
  view.setUint32(40, dataByteLength, true);

  return new Uint8Array(buffer);
}
