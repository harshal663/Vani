import { VaniError } from '@vani/shared';
import type { AudioEncoding, ProviderMode } from '@vani/schema';
import type { RuntimeConfig } from '../config/env.js';

export type SttModelName = 'latest_long' | 'latest_short';

export interface SttRequest {
  audioBase64?: string;
  encoding: AudioEncoding;
  sampleRateHertz: number;
  durationSeconds: number;
  languageCode: 'mr-IN';
  model: SttModelName;
  mockTranscript?: string;
  mockConfidence?: number;
  browserFallbackTranscript?: string;
  simulateProviderFailure?: boolean;
}

export interface SttResult {
  transcript: string;
  confidence: number;
  languageCode: 'mr-IN';
  model: SttModelName;
  providerMode: ProviderMode;
  fallbackUsed: boolean;
  billableSeconds: number;
  warnings: string[];
}

export interface SttProvider {
  readonly mode: ProviderMode;
  transcribe(req: SttRequest): Promise<SttResult>;
}

/**
 * Google STT V1 bills in 15-second rounded-up increments.
 */
export function computeSttBillableSeconds(durationSeconds: number): number {
  const clamped = Math.max(1, Math.ceil(durationSeconds));
  return Math.ceil(clamped / 15) * 15;
}

export class MockSttProvider implements SttProvider {
  public readonly mode: ProviderMode = 'mock';

  async transcribe(req: SttRequest): Promise<SttResult> {
    if (req.simulateProviderFailure) {
      throw new VaniError({
        code: 'SPEECH_SERVICE_UNAVAILABLE',
        status: 503,
        message: 'Simulated speech-to-text service failure. Use browser speech or text input fallback.',
        retryable: true,
      });
    }

    const billableSeconds = computeSttBillableSeconds(req.durationSeconds);

    if (req.browserFallbackTranscript && req.browserFallbackTranscript.trim().length > 0) {
      return {
        transcript: req.browserFallbackTranscript.trim(),
        confidence: 0.9,
        languageCode: 'mr-IN',
        model: req.model,
        providerMode: 'fallback',
        fallbackUsed: true,
        billableSeconds: 0,
        warnings: ['Used browser/text fallback transcript (no cloud STT billed).'],
      };
    }

    const defaultMock =
      req.model === 'latest_long'
        ? 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे, पण उलटी नाही.'
        : 'जेवणानंतर';

    const transcript = (req.mockTranscript ?? defaultMock).trim();

    return {
      transcript,
      confidence: req.mockConfidence ?? 0.94,
      languageCode: 'mr-IN',
      model: req.model,
      providerMode: 'mock',
      fallbackUsed: false,
      billableSeconds,
      warnings: ['SIMULATED_MOCK_STT: Live Google STT V1 is disabled under zero-cost policy.'],
    };
  }
}

export class GoogleSttV1Provider implements SttProvider {
  public readonly mode: ProviderMode = 'live';

  constructor(
    private readonly apiKey: string,
    private readonly timeoutMs = 15000
  ) {}

  async transcribe(req: SttRequest): Promise<SttResult> {
    if (!this.apiKey) {
      throw new VaniError({
        code: 'SPEECH_SERVICE_UNAVAILABLE',
        status: 503,
        message: 'Google STT V1 API key is not configured.',
        retryable: false,
      });
    }
    if (!req.audioBase64) {
      throw new VaniError({
        code: 'INVALID_INPUT',
        status: 400,
        message: 'audioBase64 is required for live Google STT V1 transcription.',
        retryable: false,
      });
    }

    const billableSeconds = computeSttBillableSeconds(req.durationSeconds);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(
        `https://speech.googleapis.com/v1/speech:recognize?key=${encodeURIComponent(this.apiKey)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            config: {
              encoding: req.encoding,
              sampleRateHertz: req.sampleRateHertz,
              languageCode: req.languageCode,
              model: req.model,
              enableAutomaticPunctuation: true,
            },
            audio: {
              // Processed in-memory only; never persisted to D1, R2, or logs.
              content: req.audioBase64,
            },
          }),
        }
      );

      if (!response.ok) {
        throw new VaniError({
          code: 'SPEECH_SERVICE_UNAVAILABLE',
          status: 503,
          message: `Google STT V1 request failed with HTTP ${response.status}.`,
          retryable: response.status >= 500 || response.status === 429,
        });
      }

      const data = (await response.json()) as {
        results?: Array<{ alternatives?: Array<{ transcript?: string; confidence?: number }> }>;
      };

      const alternatives = (data.results ?? [])
        .map((r) => r.alternatives?.[0])
        .filter((a): a is { transcript?: string; confidence?: number } => Boolean(a?.transcript));

      const transcript = alternatives.map((a) => a.transcript ?? '').join(' ').trim();
      const confidence =
        alternatives.length > 0
          ? alternatives.reduce((acc, a) => acc + (a.confidence ?? 0.5), 0) / alternatives.length
          : 0;

      return {
        transcript,
        confidence,
        languageCode: 'mr-IN',
        model: req.model,
        providerMode: 'live',
        fallbackUsed: false,
        billableSeconds,
        warnings: [],
      };
    } catch (err) {
      if (err instanceof VaniError) throw err;
      throw new VaniError({
        code: 'SPEECH_SERVICE_UNAVAILABLE',
        status: 503,
        message: 'Google STT V1 request timed out or encountered a network error.',
        retryable: true,
      });
    } finally {
      clearTimeout(timer);
    }
  }
}

export function createSttProvider(config: RuntimeConfig): SttProvider {
  if (config.enableLiveStt && config.googleSttApiKey) {
    return new GoogleSttV1Provider(config.googleSttApiKey);
  }
  return new MockSttProvider();
}
