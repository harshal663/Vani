// purpose: Hardened STT port, input, WAV metadata, and normalized transcript result types.
import type { SttPurpose, SttTurn } from '@vani/schema';

export type { SttPurpose, SttTurn };

export interface ValidatedWavMeta {
  sampleRate: 16000 | 24000;
  channels: 1;
  bitsPerSample: 16;
  audioFormat: 1;
  dataSize: number;
  dataOffset: number;
  contentLength: number;
  durationSec: number;
}

export interface SttTranscribeInput {
  audio: ReadableStream<Uint8Array>;
  contentLength?: number | null;
  maxAudioSeconds?: number;
  lang?: string;
  bias?: string[];
  keywords?: string[];
  mockUtteranceKey?: string;
  purpose?: SttPurpose;
  qid?: string | null;
  contentType?: string;
  signal?: AbortSignal;
}

export interface SttTranscribeResult {
  text: string;
  normalizedText: string;
  detectedLanguage: string | null;
  turns: SttTurn[];
  durationSec: number;
  sampleRate: 16000 | 24000;
  channels: 1;
  bitsPerSample: 16;
  provider: string;
  ms: number;
  confidence: null;
  confidenceAvailable: false;
}

export interface SttPort {
  readonly providerId: string;
  transcribe(input: SttTranscribeInput): Promise<SttTranscribeResult>;
}
