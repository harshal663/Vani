/**
 * Pure browser-compatible 16-bit mono PCM WAV encoder and Web Audio converter for Meta Muse STT.
 * - Produces genuine signed 16-bit PCM WAV (mono, 24000 Hz preferred or 16000 Hz).
 * - Never renames compressed WebM/OGG/M4A files to .wav.
 * - Zero FFmpeg, Node, or external server dependencies.
 */

export type MuseTargetSampleRate = 24000 | 16000;

export interface EncodedWavAudio {
  wavBytes: Uint8Array;
  audioBase64: string;
  encoding: 'WAV';
  sampleRateHertz: MuseTargetSampleRate;
  channels: 1;
  bitsPerSample: 16;
  durationSeconds: number;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    for (let j = 0; j < slice.length; j++) {
      binary += String.fromCharCode(slice[j]!);
    }
  }
  return btoa(binary);
}

/**
 * Mixes multi-channel Float32 PCM arrays down to mono.
 */
export function mixToMono(channels: readonly Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  if (channels.length === 1) return channels[0]!;
  const length = channels[0]!.length;
  const mono = new Float32Array(length);
  const scale = 1 / channels.length;
  for (let i = 0; i < length; i++) {
    let sum = 0;
    for (let ch = 0; ch < channels.length; ch++) {
      sum += channels[ch]![i] ?? 0;
    }
    mono[i] = sum * scale;
  }
  return mono;
}

/**
 * Deterministic linear resampler for mono Float32 PCM samples.
 */
export function resampleMonoPcm(
  samples: Float32Array,
  sourceSampleRate: number,
  targetSampleRate: MuseTargetSampleRate
): Float32Array {
  if (samples.length === 0 || sourceSampleRate === targetSampleRate) {
    return samples;
  }
  const ratio = sourceSampleRate / targetSampleRate;
  const outLength = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLength);

  for (let i = 0; i < outLength; i++) {
    const srcIdx = i * ratio;
    const low = Math.floor(srcIdx);
    const high = Math.min(samples.length - 1, low + 1);
    const frac = srcIdx - low;
    const s0 = samples[low] ?? 0;
    const s1 = samples[high] ?? s0;
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

/**
 * Encodes mono Float32 PCM samples into a genuine 44-byte RIFF/WAVE signed 16-bit PCM WAV buffer.
 */
export function encodeFloat32ToPcmWav(
  monoSamples: Float32Array,
  sourceSampleRate: number,
  targetSampleRate: MuseTargetSampleRate = 24000,
  maxDurationSeconds = 55
): EncodedWavAudio {
  const resampled = resampleMonoPcm(monoSamples, sourceSampleRate, targetSampleRate);
  const durationSeconds = Number((resampled.length / targetSampleRate).toFixed(3));

  if (durationSeconds > maxDurationSeconds) {
    throw new Error(
      `Recorded audio duration (${durationSeconds}s) exceeds maximum allowed ${maxDurationSeconds}s.`
    );
  }

  const dataByteLength = resampled.length * 2;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (linear PCM)
  view.setUint16(22, 1, true); // NumChannels = 1 (mono)
  view.setUint32(24, targetSampleRate, true);
  view.setUint32(28, targetSampleRate * 2, true); // ByteRate = sampleRate * channels * bits/8
  view.setUint16(32, 2, true); // BlockAlign = channels * bits/8
  view.setUint16(34, 16, true); // BitsPerSample = 16
  writeAscii(36, 'data');
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let i = 0; i < resampled.length; i++) {
    const clamped = Math.max(-1, Math.min(1, resampled[i] ?? 0));
    const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(offset, int16, true);
    offset += 2;
  }

  const wavBytes = new Uint8Array(buffer);
  return {
    wavBytes,
    audioBase64: uint8ArrayToBase64(wavBytes),
    encoding: 'WAV',
    sampleRateHertz: targetSampleRate,
    channels: 1,
    bitsPerSample: 16,
    durationSeconds,
  };
}

interface MinimalAudioBufferLike {
  numberOfChannels: number;
  sampleRate: number;
  duration: number;
  getChannelData(channel: number): Float32Array;
}

interface MinimalAudioContextLike {
  decodeAudioData(audioData: ArrayBuffer): Promise<MinimalAudioBufferLike>;
  close?: () => Promise<void>;
}

/**
 * Converts a browser-recorded compressed Blob (e.g. audio/webm, audio/ogg, audio/mp4)
 * into a validated 16-bit mono PCM WAV payload at 24 kHz (or 16 kHz) using Web Audio APIs.
 */
export async function convertAudioBlobToPcmWav(
  blob: Blob,
  options: { targetSampleRate?: MuseTargetSampleRate; maxDurationSeconds?: number } = {}
): Promise<EncodedWavAudio> {
  const targetSampleRate = options.targetSampleRate ?? 24000;
  const maxDurationSeconds = options.maxDurationSeconds ?? 55;

  const AudioCtxCtor = (
    globalThis as unknown as {
      AudioContext?: new () => MinimalAudioContextLike;
      webkitAudioContext?: new () => MinimalAudioContextLike;
    }
  ).AudioContext ??
    (globalThis as unknown as { webkitAudioContext?: new () => MinimalAudioContextLike })
      .webkitAudioContext;

  if (!AudioCtxCtor) {
    throw new Error('Web Audio API (AudioContext) is unavailable in this runtime.');
  }

  const arrayBuffer = await blob.arrayBuffer();
  const ctx = new AudioCtxCtor();
  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer);
    const channels: Float32Array[] = [];
    for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
      channels.push(decoded.getChannelData(ch));
    }
    const mono = mixToMono(channels);
    return encodeFloat32ToPcmWav(mono, decoded.sampleRate, targetSampleRate, maxDurationSeconds);
  } finally {
    await ctx.close?.();
  }
}
