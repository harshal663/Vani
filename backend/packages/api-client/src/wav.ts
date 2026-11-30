// purpose: Browser microphone capture, silence trimming, 16 kHz resampling, and PCM16 WAV encoder.

export const TARGET_WAV_SAMPLE_RATE = 16000;
export const DEFAULT_MAX_CAPTURE_MS = 60000;
export const DEFAULT_SILENCE_STOP_MS = 3000;
export const DEFAULT_MIN_SPEECH_MS = 1000;
export const DEFAULT_NOISE_CALIBRATION_MS = 300;
export const DEFAULT_SILENCE_THRESHOLD_RMS = 0.015;

export class PermissionDeniedAudioError extends Error {
  readonly code = 'PERMISSION_DENIED' as const;

  constructor(message = 'Microphone permission was denied.') {
    super(message);
    this.name = 'PermissionDeniedAudioError';
  }
}

export class NoMicrophoneError extends Error {
  readonly code = 'NO_MICROPHONE' as const;

  constructor(message = 'No microphone device is available.') {
    super(message);
    this.name = 'NoMicrophoneError';
  }
}

interface AudioBufferLike {
  numberOfChannels: number;
  sampleRate: number;
  getChannelData(channel: number): Float32Array;
}

interface AudioNodeLike {
  connect(destination: AudioNodeLike): AudioNodeLike | void;
  disconnect?(): void;
}

interface ScriptProcessorNodeLike extends AudioNodeLike {
  onaudioprocess: ((event: { inputBuffer: AudioBufferLike }) => void) | null;
}

interface GainNodeLike extends AudioNodeLike {
  gain: { value: number };
}

interface AudioContextLike {
  state?: string;
  sampleRate?: number;
  destination: AudioNodeLike;
  resume?(): Promise<void>;
  close(): Promise<void>;
  decodeAudioData(audioData: ArrayBuffer): Promise<AudioBufferLike>;
  createMediaStreamSource?(stream: MediaStream): AudioNodeLike;
  createScriptProcessor?(
    bufferSize: number,
    numberOfInputChannels: number,
    numberOfOutputChannels: number
  ): ScriptProcessorNodeLike;
  createGain?(): GainNodeLike;
}

interface AudioContextConstructorLike {
  new (): AudioContextLike;
}

interface OfflineAudioContextLike {
  destination: AudioNodeLike;
  createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBufferLike;
  createBufferSource(): {
    buffer: AudioBufferLike | null;
    connect(destination: AudioNodeLike): void;
    start(when?: number): void;
  };
  startRendering(): Promise<AudioBufferLike>;
}

interface OfflineAudioContextConstructorLike {
  new (numberOfChannels: number, length: number, sampleRate: number): OfflineAudioContextLike;
}

export interface TrimSilenceOptions {
  threshold?: number;
  windowMs?: number;
  padMs?: number;
  trimLeading?: boolean;
  trimTrailing?: boolean;
}

export interface WavCaptureOptions {
  maxDurationMs?: number;
  silenceDurationMs?: number;
  minSpeechMs?: number;
  noiseCalibrationMs?: number;
  silenceThresholdRms?: number;
  autoStopInitialSilence?: boolean;
  trimLeadingSilence?: boolean;
  trimTrailingSilence?: boolean;
  trimThreshold?: number;
  trimPadMs?: number;
  onLevel?: (rms: number) => void;
  onAutoStop?: (reason: 'max_duration' | 'silence') => void;
  signal?: AbortSignal;
}

export interface WavCaptureResult {
  blob: Blob;
  durationSec: number;
  sampleRate: number;
  stopReason: 'manual' | 'max_duration' | 'silence' | 'aborted';
}

export interface WavCaptureSession {
  stop(): Promise<WavCaptureResult>;
  cancel(): void;
  readonly finished: Promise<WavCaptureResult>;
}

function getAudioContextConstructor(): AudioContextConstructorLike {
  const g = globalThis as {
    AudioContext?: AudioContextConstructorLike;
    webkitAudioContext?: AudioContextConstructorLike;
  };
  const Ctor = g.AudioContext ?? g.webkitAudioContext;
  if (!Ctor) {
    throw new Error('Web Audio API AudioContext is not available in this environment.');
  }
  return Ctor;
}

function getOfflineAudioContextConstructor(): OfflineAudioContextConstructorLike | undefined {
  const g = globalThis as {
    OfflineAudioContext?: OfflineAudioContextConstructorLike;
    webkitOfflineAudioContext?: OfflineAudioContextConstructorLike;
  };
  return g.OfflineAudioContext ?? g.webkitOfflineAudioContext;
}

export function computeRms(samples: Float32Array): number {
  if (samples.length === 0) {
    return 0;
  }
  let sumSquares = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i] ?? 0;
    sumSquares += s * s;
  }
  return Math.sqrt(sumSquares / samples.length);
}

export function mergeFloat32Chunks(chunks: readonly Float32Array[]): Float32Array {
  if (chunks.length === 0) {
    return new Float32Array(0);
  }
  if (chunks.length === 1) {
    return chunks[0]!;
  }
  let totalLength = 0;
  for (const chunk of chunks) {
    totalLength += chunk.length;
  }
  const merged = new Float32Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

export function mixToMono(channels: readonly Float32Array[]): Float32Array {
  if (channels.length === 0) {
    return new Float32Array(0);
  }
  if (channels.length === 1) {
    return channels[0]!;
  }
  const length = channels[0]!.length;
  const mono = new Float32Array(length);
  const count = channels.length;
  for (let i = 0; i < length; i++) {
    let sum = 0;
    for (let c = 0; c < count; c++) {
      sum += channels[c]![i] ?? 0;
    }
    mono[i] = sum / count;
  }
  return mono;
}

export function trimSilence(
  samples: Float32Array,
  sampleRate: number,
  options: TrimSilenceOptions = {}
): Float32Array {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError(`sampleRate must be a positive number, got ${sampleRate}`);
  }
  const trimLeading = options.trimLeading ?? true;
  const trimTrailing = options.trimTrailing ?? true;
  if (samples.length === 0 || (!trimLeading && !trimTrailing)) {
    return samples;
  }

  const threshold = options.threshold ?? 0.01;
  const windowMs = options.windowMs ?? 20;
  const padMs = options.padMs ?? 200;

  const windowSamples = Math.max(1, Math.round((sampleRate * windowMs) / 1000));
  const frameCount = Math.ceil(samples.length / windowSamples);

  let firstActive = -1;
  let lastActive = -1;

  for (let f = 0; f < frameCount; f++) {
    const frameStart = f * windowSamples;
    const frameEnd = Math.min(samples.length, frameStart + windowSamples);
    let sumSquares = 0;
    for (let i = frameStart; i < frameEnd; i++) {
      const s = samples[i] ?? 0;
      sumSquares += s * s;
    }
    const rms = Math.sqrt(sumSquares / (frameEnd - frameStart));
    if (rms >= threshold) {
      if (firstActive === -1) {
        firstActive = f;
      }
      lastActive = f;
    }
  }

  if (firstActive === -1) {
    return new Float32Array(0);
  }

  const padSamples = Math.max(0, Math.round((sampleRate * padMs) / 1000));
  const startSample = trimLeading ? Math.max(0, firstActive * windowSamples - padSamples) : 0;
  const endSample = trimTrailing
    ? Math.min(samples.length, (lastActive + 1) * windowSamples + padSamples)
    : samples.length;

  return samples.slice(startSample, endSample);
}

export function resampleLinear(
  samples: Float32Array,
  sourceRate: number,
  targetRate: number = TARGET_WAV_SAMPLE_RATE
): Float32Array {
  if (!Number.isFinite(sourceRate) || sourceRate <= 0) {
    throw new RangeError(`sourceRate must be a positive number, got ${sourceRate}`);
  }
  if (!Number.isFinite(targetRate) || targetRate <= 0) {
    throw new RangeError(`targetRate must be a positive number, got ${targetRate}`);
  }
  if (samples.length === 0 || sourceRate === targetRate) {
    return samples;
  }

  const ratio = sourceRate / targetRate;
  const outputLength = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outputLength);
  const lastIdx = samples.length - 1;

  for (let i = 0; i < outputLength; i++) {
    const srcPos = i * ratio;
    const i0 = Math.floor(srcPos);
    const i1 = Math.min(i0 + 1, lastIdx);
    const frac = srcPos - i0;
    const s0 = samples[i0] ?? 0;
    const s1 = samples[i1] ?? s0;
    out[i] = s0 + (s1 - s0) * frac;
  }

  return out;
}

export async function resampleTo16kOffline(
  samples: Float32Array,
  sourceRate: number,
  targetRate: number = TARGET_WAV_SAMPLE_RATE
): Promise<Float32Array> {
  if (!Number.isFinite(sourceRate) || sourceRate <= 0) {
    throw new RangeError(`sourceRate must be a positive number, got ${sourceRate}`);
  }
  if (!Number.isFinite(targetRate) || targetRate <= 0) {
    throw new RangeError(`targetRate must be a positive number, got ${targetRate}`);
  }
  if (samples.length === 0 || sourceRate === targetRate) {
    return samples;
  }

  const OfflineCtx = getOfflineAudioContextConstructor();
  if (!OfflineCtx) {
    return resampleLinear(samples, sourceRate, targetRate);
  }

  try {
    const targetLength = Math.max(1, Math.round((samples.length * targetRate) / sourceRate));
    const offline = new OfflineCtx(1, targetLength, targetRate);
    const buffer = offline.createBuffer(1, samples.length, sourceRate);
    buffer.getChannelData(0).set(samples);
    const source = offline.createBufferSource();
    source.buffer = buffer;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();
    return new Float32Array(rendered.getChannelData(0));
  } catch {
    return resampleLinear(samples, sourceRate, targetRate);
  }
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

export function encodePcm16WavBuffer(
  samples: Float32Array,
  sampleRate: number = TARGET_WAV_SAMPLE_RATE
): ArrayBuffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataByteLength = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM subchunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataByteLength, true);

  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, int16)), true);
  }

  return buffer;
}

export function encodeFloat32SamplesToWav16k(
  samples: Float32Array | readonly Float32Array[],
  sampleRate: number
): Blob {
  const mono = samples instanceof Float32Array ? samples : mixToMono(samples);
  const resampled = resampleLinear(mono, sampleRate, TARGET_WAV_SAMPLE_RATE);
  const wavBuffer = encodePcm16WavBuffer(resampled, TARGET_WAV_SAMPLE_RATE);
  return new Blob([wavBuffer], { type: 'audio/wav' });
}

export async function encodeWav16k(blob: Blob): Promise<Blob> {
  const AudioCtx = getAudioContextConstructor();
  const ctx = new AudioCtx();
  try {
    const rawBuffer = await blob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(rawBuffer);
    const channels: Float32Array[] = [];
    for (let c = 0; c < decoded.numberOfChannels; c++) {
      channels.push(decoded.getChannelData(c));
    }
    const mono = mixToMono(channels);
    const resampled = await resampleTo16kOffline(mono, decoded.sampleRate, TARGET_WAV_SAMPLE_RATE);
    const wavBuffer = encodePcm16WavBuffer(resampled, TARGET_WAV_SAMPLE_RATE);
    return new Blob([wavBuffer], { type: 'audio/wav' });
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

function mapGetUserMediaError(error: unknown): Error {
  const name =
    typeof error === 'object' && error !== null && 'name' in error
      ? String((error as { name: unknown }).name)
      : '';
  const message = error instanceof Error ? error.message : String(error ?? 'Audio capture failed');

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return new PermissionDeniedAudioError(message);
  }
  if (
    name === 'NotFoundError' ||
    name === 'DevicesNotFoundError' ||
    name === 'NotReadableError' ||
    name === 'TrackStartError' ||
    name === 'OverconstrainedError'
  ) {
    return new NoMicrophoneError(message);
  }
  return error instanceof Error ? error : new Error(message);
}

export async function startWavCapture(options: WavCaptureOptions = {}): Promise<WavCaptureSession> {
  const mediaDevices = (globalThis as { navigator?: { mediaDevices?: MediaDevices } }).navigator
    ?.mediaDevices;
  if (!mediaDevices || typeof mediaDevices.getUserMedia !== 'function') {
    throw new NoMicrophoneError('MediaDevices.getUserMedia is not supported in this browser.');
  }

  // Instantiate and resume AudioContext immediately while still inside the user gesture call stack.
  const AudioCtx = getAudioContextConstructor();
  const audioCtx = new AudioCtx();
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume?.().catch(() => undefined);
  }

  let stream: MediaStream;
  try {
    stream = await mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
  } catch (error) {
    await audioCtx.close().catch(() => undefined);
    throw mapGetUserMediaError(error);
  }

  if (audioCtx.state === 'suspended') {
    await audioCtx.resume?.().catch(() => undefined);
  }

  if (!audioCtx.createMediaStreamSource || !audioCtx.createScriptProcessor) {
    stream.getTracks().forEach((track) => track.stop());
    await audioCtx.close().catch(() => undefined);
    throw new NoMicrophoneError('Web Audio capture nodes are unavailable in this environment.');
  }

  const sourceRate = audioCtx.sampleRate ?? 48000;
  const maxDurationMs = options.maxDurationMs ?? DEFAULT_MAX_CAPTURE_MS;
  const silenceDurationMs = options.silenceDurationMs ?? DEFAULT_SILENCE_STOP_MS;
  const minSpeechMs = options.minSpeechMs ?? DEFAULT_MIN_SPEECH_MS;
  const noiseCalibrationMs = options.noiseCalibrationMs ?? DEFAULT_NOISE_CALIBRATION_MS;
  const baseSilenceThresholdRms = options.silenceThresholdRms ?? DEFAULT_SILENCE_THRESHOLD_RMS;
  const autoStopInitialSilence = options.autoStopInitialSilence ?? false;
  const trimLeading = options.trimLeadingSilence ?? true;
  const trimTrailing = options.trimTrailingSilence ?? true;
  const trimThreshold = options.trimThreshold ?? 0.01;
  const trimPadMs = options.trimPadMs ?? 200;

  const source = audioCtx.createMediaStreamSource(stream);
  const processor = audioCtx.createScriptProcessor(4096, 1, 1);
  const sink: AudioNodeLike = audioCtx.createGain ? audioCtx.createGain() : audioCtx.destination;
  if ('gain' in sink) {
    (sink as GainNodeLike).gain.value = 0;
    sink.connect(audioCtx.destination);
  }

  const chunks: Float32Array[] = [];
  let totalSamples = 0;
  let hasHeardSpeech = false;
  let heardSpeechMs = 0;
  let trailingSilenceMs = 0;
  let calibratedMs = 0;
  let noiseFloorSum = 0;
  let noiseFloorCount = 0;
  let effectiveSilenceThreshold = baseSilenceThresholdRms;
  let finalized = false;
  let maxTimer: ReturnType<typeof setTimeout> | null = null;

  let resolveFinished!: (result: WavCaptureResult) => void;
  const finished = new Promise<WavCaptureResult>((resolve) => {
    resolveFinished = resolve;
  });

  const cleanupNodes = async () => {
    if (maxTimer !== null) {
      clearTimeout(maxTimer);
      maxTimer = null;
    }
    options.signal?.removeEventListener('abort', onAbort);
    processor.onaudioprocess = null;
    try {
      source.disconnect?.();
      processor.disconnect?.();
      sink.disconnect?.();
    } catch {
      // Ignore disconnect failures during teardown.
    }
    stream.getTracks().forEach((track) => track.stop());
    await audioCtx.close().catch(() => undefined);
  };

  const finalize = async (
    stopReason: WavCaptureResult['stopReason']
  ): Promise<WavCaptureResult> => {
    if (finalized) {
      return finished;
    }
    finalized = true;
    await cleanupNodes();

    if (stopReason === 'max_duration' || stopReason === 'silence') {
      options.onAutoStop?.(stopReason);
    }

    if (stopReason === 'aborted') {
      const emptyBuffer = encodePcm16WavBuffer(new Float32Array(0), TARGET_WAV_SAMPLE_RATE);
      const emptyResult: WavCaptureResult = {
        blob: new Blob([emptyBuffer], { type: 'audio/wav' }),
        durationSec: 0,
        sampleRate: TARGET_WAV_SAMPLE_RATE,
        stopReason: 'aborted',
      };
      resolveFinished(emptyResult);
      return emptyResult;
    }

    const merged = mergeFloat32Chunks(chunks);
    const trimmed = trimSilence(merged, sourceRate, {
      trimLeading,
      trimTrailing,
      threshold: trimThreshold,
      padMs: trimPadMs,
    });
    const resampled = await resampleTo16kOffline(trimmed, sourceRate, TARGET_WAV_SAMPLE_RATE);
    const wavBuffer = encodePcm16WavBuffer(resampled, TARGET_WAV_SAMPLE_RATE);
    const result: WavCaptureResult = {
      blob: new Blob([wavBuffer], { type: 'audio/wav' }),
      durationSec: resampled.length / TARGET_WAV_SAMPLE_RATE,
      sampleRate: TARGET_WAV_SAMPLE_RATE,
      stopReason,
    };
    resolveFinished(result);
    return result;
  };

  const onAbort = () => {
    void finalize('aborted');
  };

  if (options.signal?.aborted) {
    await finalize('aborted');
    return {
      stop: () => finished,
      cancel: () => undefined,
      finished,
    };
  }
  options.signal?.addEventListener('abort', onAbort, { once: true });

  processor.onaudioprocess = (event) => {
    if (finalized) {
      return;
    }
    const { inputBuffer } = event;
    const channels: Float32Array[] = [];
    for (let c = 0; c < inputBuffer.numberOfChannels; c++) {
      channels.push(inputBuffer.getChannelData(c));
    }
    const mono = mixToMono(channels);
    const copy = new Float32Array(mono);
    chunks.push(copy);
    totalSamples += copy.length;

    const rms = computeRms(copy);
    options.onLevel?.(rms);

    const chunkMs = (copy.length / sourceRate) * 1000;
    if (calibratedMs < noiseCalibrationMs) {
      calibratedMs += chunkMs;
      if (rms < 0.08) {
        noiseFloorSum += rms;
        noiseFloorCount += 1;
        const avgNoise = noiseFloorSum / noiseFloorCount;
        effectiveSilenceThreshold = Math.min(0.15, Math.max(baseSilenceThresholdRms, avgNoise * 2.5));
      }
    }

    if (rms >= effectiveSilenceThreshold) {
      hasHeardSpeech = true;
      heardSpeechMs += chunkMs;
      trailingSilenceMs = 0;
    } else if ((hasHeardSpeech && heardSpeechMs >= minSpeechMs) || autoStopInitialSilence) {
      trailingSilenceMs += chunkMs;
    }

    if (((hasHeardSpeech && heardSpeechMs >= minSpeechMs) || autoStopInitialSilence) && trailingSilenceMs >= silenceDurationMs) {
      void finalize('silence');
      return;
    }

    const totalMs = (totalSamples / sourceRate) * 1000;
    if (totalMs >= maxDurationMs) {
      void finalize('max_duration');
    }
  };

  source.connect(processor);
  processor.connect(sink);

  if (Number.isFinite(maxDurationMs) && maxDurationMs > 0) {
    maxTimer = setTimeout(() => {
      void finalize('max_duration');
    }, maxDurationMs);
  }

  return {
    stop: () => finalize('manual'),
    cancel: () => {
      void finalize('aborted');
    },
    finished,
  };
}
