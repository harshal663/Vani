// purpose: Dev-only in-memory per-session pipeline trace store, streaming WAV stats tap, and secret-safe redaction.
import { EXAMPLE_RESPONSES } from '@vani/schema';
import { countGraphemes } from '../../../../packages/refine/src/index.js';
import type { Env } from '../middleware/context.js';
import { parseSttLanguages } from '../providers/stt/index.js';

const MAX_TRACED_SESSIONS = 200;
const MAX_EVENTS_PER_SESSION = 100;

export interface ProvidersDebugMeta {
  sttProvider: string;
  refineProvider: string;
  translateProvider: string;
  ttsEnabled: boolean;
  sttLanguages: string[];
  bannerSummary: string;
}

export interface SttTraceEvent {
  stage: 'stt';
  ts: number;
  status: 'ok' | 'error';
  provider: string;
  purpose: string;
  qid: string | null;
  bytes: number | null;
  durationSec: number | null;
  sampleRate: number | null;
  channels: number | null;
  bitsPerSample: number | null;
  peak: number | null;
  rms: number | null;
  clippingCount: number | null;
  sttLanguages: string[];
  keywordsCount: number;
  ms: number;
  text: string | null;
  normalizedText: string | null;
  detectedLanguage: string | null;
  errorCode: string | null;
}

export interface RefineTraceEvent {
  stage: 'refine';
  ts: number;
  provider: string;
  source: 'llm' | 'rules' | 'rules-short' | 'mock';
  skipReason: string | null;
  fidelityPass: boolean;
  fidelityFailures: string[];
  fallbackCode: string | null;
  finishReason: string | null;
  usage: {
    tokens_in: number;
    tokens_out: number;
  };
  model: string | null;
  promptVersion: string;
  graphemeLength: number;
  inputGraphemeLength: number;
  rev: number;
  state: string;
}

export interface TranslateEntityCheckTrace {
  ok: boolean;
  status: string;
  reasons: string[];
  sourceNumberCount: number;
  translatedNumberCount: number;
  sourceDrugCount: number;
  translatedDrugCount: number;
}

export interface TranslateTraceEvent {
  stage: 'translate';
  ts: number;
  provider: string;
  translateStatus: string;
  hasBriefEn: boolean;
  briefEnLength: number;
  entityCheck: TranslateEntityCheckTrace | null;
}

export interface TtsTraceEvent {
  stage: 'tts';
  ts: number;
  status: 'ok' | 'error';
  kind: 'rx_item' | 'prompt';
  promptId: string | null;
  itemIndex: number | null;
  purpose: string | null;
  textSha256: string;
  graphemeLength: number;
  voice: string | null;
  cacheStatus: 'HIT' | 'MISS' | null;
  audioBytes: number | null;
  durationEstimateSec: number | null;
  errorCode: string | null;
}

export type PipelineTraceEvent =
  | SttTraceEvent
  | RefineTraceEvent
  | TranslateTraceEvent
  | TtsTraceEvent;

export interface SessionTraceSnapshot {
  sessionId: string;
  clinicId: string | null;
  debugTrace: true;
  providers: ProvidersDebugMeta;
  stages: {
    stt: SttTraceEvent[];
    refine: RefineTraceEvent[];
    translate: TranslateTraceEvent[];
    tts: TtsTraceEvent[];
  };
  events: PipelineTraceEvent[];
  updatedAt: number;
}

interface SessionTraceBucket {
  sessionId: string;
  clinicId: string | null;
  events: PipelineTraceEvent[];
  updatedAt: number;
}

const traceStore = new Map<string, SessionTraceBucket>();

export function isDebugTraceEnabled(env?: Partial<Env>): boolean {
  return env?.DEBUG_TRACE === 'true';
}

export function getProvidersMetadata(env?: Partial<Env>): ProvidersDebugMeta {
  const sttProvider = env?.STT_PROVIDER?.trim() || EXAMPLE_RESPONSES.health.sttProvider;
  const refineProvider = env?.REFINE_PROVIDER?.trim() || EXAMPLE_RESPONSES.health.refineProvider;
  const translateProvider =
    env?.TRANSLATE_PROVIDER?.trim() || EXAMPLE_RESPONSES.health.translateProvider;
  const ttsEnabled = env?.TTS_ENABLED === 'true';
  const sttLanguages = parseSttLanguages(env?.STT_LANGUAGES);
  const bannerSummary = `stt=${sttProvider}; refine=${refineProvider}; translate=${translateProvider}; tts=${ttsEnabled ? 'on' : 'off'}; langs=${sttLanguages.join(',')}`;

  return {
    sttProvider,
    refineProvider,
    translateProvider,
    ttsEnabled,
    sttLanguages,
    bannerSummary,
  };
}

export function formatProvidersBanner(env?: Partial<Env>): string {
  return getProvidersMetadata(env).bannerSummary;
}

export function sanitizeTraceText(value: string, maxLen = 500): string {
  const redacted = value
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\bAIza[0-9A-Za-z_-]{16,}\b/g, '[REDACTED_API_KEY]')
    .replace(/\bsk-[0-9A-Za-z_-]{16,}\b/g, '[REDACTED_API_KEY]')
    .replace(/(x-goog-api-key|authorization|x-session-token|api_?key)\s*[:=]\s*\S+/gi, '$1=[REDACTED]');
  return redacted.length > maxLen ? `${redacted.slice(0, maxLen)}…` : redacted;
}

export function countTraceGraphemes(text: string): number {
  return countGraphemes(text);
}

export function clearSessionTraces(): void {
  traceStore.clear();
}

export function recordSessionTrace(
  env: Partial<Env> | undefined,
  sessionId: string,
  event: PipelineTraceEvent,
  clinicId?: string | null
): void {
  if (!isDebugTraceEnabled(env) || !sessionId) return;

  let bucket = traceStore.get(sessionId);
  if (!bucket) {
    if (traceStore.size >= MAX_TRACED_SESSIONS) {
      const oldestKey = traceStore.keys().next().value;
      if (oldestKey) traceStore.delete(oldestKey);
    }
    bucket = {
      sessionId,
      clinicId: clinicId ?? null,
      events: [],
      updatedAt: event.ts,
    };
    traceStore.set(sessionId, bucket);
  } else {
    if (!bucket.clinicId && clinicId) {
      bucket.clinicId = clinicId;
    }
    bucket.updatedAt = event.ts;
    // Refresh insertion order for FIFO/LRU-style eviction.
    traceStore.delete(sessionId);
    traceStore.set(sessionId, bucket);
  }

  if (bucket.events.length >= MAX_EVENTS_PER_SESSION) {
    bucket.events.shift();
  }
  bucket.events.push(event);
}

export function getSessionTrace(
  env: Partial<Env> | undefined,
  sessionId: string,
  fallbackClinicId?: string | null
): SessionTraceSnapshot | null {
  if (!isDebugTraceEnabled(env)) return null;
  const bucket = traceStore.get(sessionId);
  if (!bucket && !fallbackClinicId) return null;

  const events = bucket ? [...bucket.events] : [];
  return {
    sessionId,
    clinicId: bucket?.clinicId ?? fallbackClinicId ?? null,
    debugTrace: true,
    providers: getProvidersMetadata(env),
    stages: {
      stt: events.filter((e): e is SttTraceEvent => e.stage === 'stt'),
      refine: events.filter((e): e is RefineTraceEvent => e.stage === 'refine'),
      translate: events.filter((e): e is TranslateTraceEvent => e.stage === 'translate'),
      tts: events.filter((e): e is TtsTraceEvent => e.stage === 'tts'),
    },
    events,
    updatedAt: bucket?.updatedAt ?? Math.floor(Date.now() / 1000),
  };
}

export interface WavTraceStats {
  observedBytes: number;
  completed: boolean;
  peak: number | null;
  rms: number | null;
  clippingCount: number | null;
}

function findWavDataOffset(headerBytes: Uint8Array, len: number): number {
  if (len < 12) return 44;
  if (
    headerBytes[0] !== 0x52 ||
    headerBytes[1] !== 0x49 ||
    headerBytes[2] !== 0x46 ||
    headerBytes[3] !== 0x46
  ) {
    return 44;
  }
  let offset = 12;
  const view = new DataView(headerBytes.buffer, headerBytes.byteOffset, len);
  while (offset + 8 <= len) {
    const id = String.fromCharCode(
      headerBytes[offset]!,
      headerBytes[offset + 1]!,
      headerBytes[offset + 2]!,
      headerBytes[offset + 3]!
    );
    const size = view.getUint32(offset + 4, true);
    if (id === 'data') {
      return offset + 8;
    }
    const next = offset + 8 + size + (size % 2);
    if (next <= offset) break;
    offset = next;
  }
  return 44;
}

export function createWavTraceStream(audioStream: ReadableStream<Uint8Array>): {
  stream: ReadableStream<Uint8Array>;
  getStats: () => WavTraceStats;
} {
  let observedBytes = 0;
  let completed = false;
  let dataOffset = 44;
  let headerCaptured = 0;
  const headerPeek = new Uint8Array(256);
  let headerAnalyzed = false;

  let pendingByte: number | null = null;
  let sampleCount = 0;
  let maxAbs = 0;
  let sumSquares = 0;
  let clippingCount = 0;

  const updateSample = (sample: number) => {
    const abs = sample < 0 ? -sample : sample;
    if (abs > maxAbs) maxAbs = abs;
    if (sample >= 32767 || sample <= -32768) {
      clippingCount += 1;
    }
    const norm = sample / 32768;
    sumSquares += norm * norm;
    sampleCount += 1;
  };

  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      const chunkStart = observedBytes;
      const chunkLen = chunk.byteLength;
      observedBytes += chunkLen;

      if (headerCaptured < headerPeek.byteLength) {
        const take = Math.min(chunkLen, headerPeek.byteLength - headerCaptured);
        headerPeek.set(chunk.subarray(0, take), headerCaptured);
        headerCaptured += take;
      }

      if (!headerAnalyzed && headerCaptured >= 44) {
        dataOffset = findWavDataOffset(headerPeek, headerCaptured);
        headerAnalyzed = true;
      }

      if (observedBytes > dataOffset) {
        const startInChunk = Math.max(0, dataOffset - chunkStart);
        let idx = startInChunk;

        if (pendingByte !== null && idx < chunkLen) {
          const raw = pendingByte | (chunk[idx]! << 8);
          const signed = raw >= 0x8000 ? raw - 0x10000 : raw;
          updateSample(signed);
          pendingByte = null;
          idx += 1;
        }

        while (idx + 1 < chunkLen) {
          const raw = chunk[idx]! | (chunk[idx + 1]! << 8);
          const signed = raw >= 0x8000 ? raw - 0x10000 : raw;
          updateSample(signed);
          idx += 2;
        }

        if (idx < chunkLen) {
          pendingByte = chunk[idx]!;
        }
      }

      controller.enqueue(chunk);
    },
    flush() {
      completed = true;
    },
  });

  const stream = audioStream.pipeThrough(transform);

  return {
    stream,
    getStats: (): WavTraceStats => ({
      observedBytes,
      completed,
      peak: completed && sampleCount > 0 ? Number((maxAbs / 32768).toFixed(4)) : null,
      rms:
        completed && sampleCount > 0
          ? Number(Math.sqrt(sumSquares / sampleCount).toFixed(4))
          : null,
      clippingCount: completed && sampleCount > 0 ? clippingCount : null,
    }),
  };
}
