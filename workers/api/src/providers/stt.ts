import { VaniError } from '@vani/shared';
import type { AudioEncoding, ProviderMode } from '@vani/schema';
import type { RuntimeConfig } from '../config/env.js';
import { decodeBase64Audio, validatePcmWavAudio } from '../utils/wav.js';
import { MuseSpeechToTextProvider } from './muse-stt.js';

export type SttModelName = 'muse-voice-transcribe-1.0' | 'latest_long' | 'latest_short';

export interface SttRequest {
  audioBase64?: string;
  encoding: AudioEncoding;
  sampleRateHertz: number;
  durationSeconds: number;
  languageCode: 'mr-IN';
  model?: SttModelName;
  purpose?: 'patient_intake' | 'patient_improve' | 'teachback_answer';
  mockTranscript?: string;
  mockConfidence?: number;
  browserFallbackTranscript?: string;
  simulateProviderFailure?: boolean;
}

export interface SttResult {
  transcript: string;
  provider: string;
  model: string;
  languageCode: 'mr-IN';
  confidence: number | null;
  confidenceAvailable: boolean;
  audioDurationSeconds: number | null;
  latencyMs: number;
  providerMode: ProviderMode;
  fallbackUsed: boolean;
  billableSeconds: number;
  warnings: string[];
}

export interface SttProvider {
  readonly mode: ProviderMode;
  readonly providerId: string;
  transcribe(req: SttRequest): Promise<SttResult>;
}

/**
 * Conservative STT billable duration calculation.
 * - For Muse STT (metered per audio second): rounds up to whole seconds.
 * - For mock compatibility: keeps predictable conservative second accounting.
 */
export function computeSttBillableSeconds(durationSeconds: number, provider: 'muse' | 'mock' = 'muse'): number {
  const clamped = Math.max(1, Math.ceil(durationSeconds));
  if (provider === 'muse') {
    return clamped;
  }
  return Math.ceil(clamped / 15) * 15;
}

export class MockSttProvider implements SttProvider {
  public readonly mode: ProviderMode = 'mock';
  public readonly providerId = 'mock';

  constructor(private readonly maxDurationSeconds = 55) {}

  async transcribe(req: SttRequest): Promise<SttResult> {
    const startedAt = Date.now();
    if (req.simulateProviderFailure) {
      throw new VaniError({
        code: 'STT_PROVIDER_UNAVAILABLE',
        status: 503,
        message: 'Simulated speech-to-text service failure. Use browser speech or text input fallback.',
        retryable: true,
      });
    }

    let validatedDuration: number = req.durationSeconds;

    // Even in mock mode, validate real binary WAV headers whenever audioBase64 is submitted with WAV encoding
    if (req.audioBase64 && req.encoding === 'WAV') {
      const bytes = decodeBase64Audio(req.audioBase64);
      const wav = validatePcmWavAudio(bytes, this.maxDurationSeconds);
      validatedDuration = wav.durationSeconds;
    }

    if (req.browserFallbackTranscript && req.browserFallbackTranscript.trim().length > 0) {
      return {
        transcript: req.browserFallbackTranscript.trim(),
        provider: 'browser_fallback',
        model: 'browser-speech-fallback',
        languageCode: 'mr-IN',
        confidence: null,
        confidenceAvailable: false,
        audioDurationSeconds: validatedDuration,
        latencyMs: Math.max(0, Date.now() - startedAt),
        providerMode: 'fallback',
        fallbackUsed: true,
        billableSeconds: 0,
        warnings: ['Used browser/text fallback transcript (no cloud STT billed).'],
      };
    }

    const isTeachback = req.purpose === 'teachback_answer' || req.model === 'latest_short';
    const defaultMock = isTeachback
      ? 'जेवणानंतर'
      : 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे, पण उलटी नाही.';

    const transcript = (req.mockTranscript ?? defaultMock).trim();
    const confidenceProvided = typeof req.mockConfidence === 'number';
    const billableSeconds = computeSttBillableSeconds(validatedDuration, 'mock');

    return {
      transcript,
      provider: 'mock',
      model: req.model ?? 'muse-voice-transcribe-1.0',
      languageCode: 'mr-IN',
      confidence: confidenceProvided ? req.mockConfidence! : null,
      confidenceAvailable: confidenceProvided,
      audioDurationSeconds: validatedDuration,
      latencyMs: Math.max(0, Date.now() - startedAt),
      providerMode: 'mock',
      fallbackUsed: false,
      billableSeconds,
      warnings: ['SIMULATED_MOCK_STT: Live Meta Muse STT is disabled under zero-cost policy.'],
    };
  }
}

export function createSttProvider(config: RuntimeConfig, fetchImpl?: typeof fetch): SttProvider {
  if (config.enableLiveStt) {
    if (config.sttProvider !== 'muse') {
      throw new VaniError({
        code: 'STT_PROVIDER_DISABLED',
        status: 503,
        message: 'Configured STT provider is disabled.',
        retryable: false,
      });
    }
    return new MuseSpeechToTextProvider({
      apiKey: config.museApiKey,
      endpoint: config.museSttEndpoint,
      model: config.museSttModel,
      languageBias: [config.museSttLanguage || 'Marathi'],
      maxDurationSeconds: config.sttMaxDurationSeconds,
      fetchImpl,
    });
  }
  return new MockSttProvider(config.sttMaxDurationSeconds);
}

export { MuseSpeechToTextProvider } from './muse-stt.js';
