// purpose: Deterministic MockStt adapter for local development and automated tests.
import type { SttPort, SttTranscribeInput, SttTranscribeResult } from './ports.js';

export const DEFAULT_MOCK_TRANSCRIPT = 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.';

export const BUILTIN_MOCK_UTTERANCES: Readonly<Record<string, string>> = {
  default: DEFAULT_MOCK_TRANSCRIPT,
  intake: DEFAULT_MOCK_TRANSCRIPT,
  intake_fever: DEFAULT_MOCK_TRANSCRIPT,
  followup: 'दोन दिवसांपासून ताप आहे, कोणतीही अ‍ॅलर्जी नाही.',
  followup_duration: 'दोन दिवसांपासून त्रास आहे.',
  followup_allergy: 'कोणतीही अ‍ॅलर्जी नाही.',
  teachback: 'सकाळी आणि रात्री जेवणानंतर.',
  teachback_pass: 'सकाळी आणि रात्री जेवणानंतर.',
  teachback_morning_night_after: 'सकाळी आणि रात्री जेवणानंतर.',
  teachback_wrong: 'दुपारी जेवणापूर्वी.',
  teachback_miss: 'दुपारी जेवणापूर्वी.',
  uncertain: 'अं... हं...',
};

export interface MockSttConfig {
  latencyMs?: number;
  utterances?: Record<string, string>;
  defaultTranscript?: string;
}

export class MockStt implements SttPort {
  readonly providerId = 'mock';
  private readonly latencyMs: number;
  private readonly utterances: Record<string, string>;
  private readonly defaultTranscript: string;

  constructor(config: MockSttConfig = {}) {
    this.latencyMs = Math.max(0, config.latencyMs ?? 0);
    this.utterances = { ...BUILTIN_MOCK_UTTERANCES, ...(config.utterances ?? {}) };
    this.defaultTranscript = config.defaultTranscript ?? DEFAULT_MOCK_TRANSCRIPT;
  }

  async transcribe(input: SttTranscribeInput): Promise<SttTranscribeResult> {
    const startedAt = Date.now();

    if (input.audio && typeof input.audio.cancel === 'function') {
      await input.audio.cancel().catch(() => {});
    }

    if (this.latencyMs > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, this.latencyMs));
    }

    const key = input.mockUtteranceKey?.trim();
    const byKey = key ? this.utterances[key] : undefined;
    const byPurpose = input.purpose ? this.utterances[input.purpose] : undefined;
    const text = byKey ?? byPurpose ?? this.defaultTranscript;

    return {
      text,
      provider: this.providerId,
      ms: Math.max(0, Date.now() - startedAt),
      confidence: null,
      confidenceAvailable: false,
    };
  }
}
