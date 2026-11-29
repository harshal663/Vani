// purpose: Deterministic MockStt adapter running MU-1..MU-3 WAV stream validation and scripted utterances.
import { normalizeTranscript } from './normalize.js';
import type { SttPort, SttTranscribeInput, SttTranscribeResult } from './types.js';
import { validateWavStream } from './wav-validator.js';

export const DEFAULT_MOCK_TRANSCRIPT = 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.';

export interface MockUtteranceEntry {
  text: string;
  detectedLanguage: string | null;
}

export const BUILTIN_MOCK_UTTERANCE_ENTRIES: Readonly<Record<string, MockUtteranceEntry>> = {
  default: { text: DEFAULT_MOCK_TRANSCRIPT, detectedLanguage: 'Marathi' },
  intake: { text: DEFAULT_MOCK_TRANSCRIPT, detectedLanguage: 'Marathi' },
  intake_fever: { text: DEFAULT_MOCK_TRANSCRIPT, detectedLanguage: 'Marathi' },
  followup: {
    text: 'दोन दिवसांपासून ताप आहे, कोणतीही अ‍ॅलर्जी नाही.',
    detectedLanguage: 'Marathi',
  },
  followup_duration: { text: 'दोन दिवसांपासून त्रास आहे.', detectedLanguage: 'Marathi' },
  followup_allergy: { text: 'कोणतीही अ‍ॅलर्जी नाही.', detectedLanguage: 'Marathi' },
  teachback: { text: 'सकाळी आणि रात्री जेवणानंतर.', detectedLanguage: 'Marathi' },
  teachback_pass: { text: 'सकाळी आणि रात्री जेवणानंतर.', detectedLanguage: 'Marathi' },
  teachback_morning_night_after: {
    text: 'सकाळी आणि रात्री जेवणानंतर.',
    detectedLanguage: 'Marathi',
  },
  teachback_wrong: { text: 'दुपारी जेवणापूर्वी.', detectedLanguage: 'Marathi' },
  teachback_miss: { text: 'दुपारी जेवणापूर्वी.', detectedLanguage: 'Marathi' },
  uncertain: { text: 'अं... हं...', detectedLanguage: 'Marathi' },
  mr_plain: {
    text: 'मला ३ दिवसांपासून खोकला आणि घसादुखी आहे.',
    detectedLanguage: 'Marathi',
  },
  hi_plain: {
    text: 'मुझे २ दिन से बुखार और सिरदर्द है।',
    detectedLanguage: 'Hindi',
  },
  en_plain: {
    text: 'I have fever and cough for 2 days, no allergies.',
    detectedLanguage: 'English',
  },
  mixed_mr_en: {
    text: 'मला २ दिवसांपासून fever आहे आणि Paracetamol ५०० घेतोय.',
    detectedLanguage: 'Marathi',
  },
  drug_in_devanagari: {
    text: 'सकाळी आणि रात्री जेवणानंतर पॅरासिटामॉल ५०० गोळी घेतोय.',
    detectedLanguage: 'Marathi',
  },
  drug_amoxicillin_mr: {
    text: 'अ‍ॅमोक्सिसिलिन ५०० कॅप्सूल सकाळी जेवणानंतर घेतो आहे.',
    detectedLanguage: 'Marathi',
  },
  teachback_hi: {
    text: 'सुबह और रात को खाने के बाद।',
    detectedLanguage: 'Hindi',
  },
  teachback_en: {
    text: 'Morning and night after food.',
    detectedLanguage: 'English',
  },
};

export const BUILTIN_MOCK_UTTERANCES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(BUILTIN_MOCK_UTTERANCE_ENTRIES).map(([k, v]) => [k, v.text])
);

export interface MockSttConfig {
  latencyMs?: number;
  utterances?: Record<string, string | MockUtteranceEntry>;
  defaultTranscript?: string;
}

export class MockStt implements SttPort {
  readonly providerId = 'mock';
  private readonly latencyMs: number;
  private readonly utterances: Record<string, MockUtteranceEntry>;
  private readonly defaultTranscript: string;

  constructor(config: MockSttConfig = {}) {
    this.latencyMs = Math.max(0, config.latencyMs ?? 0);
    const customEntries: Record<string, MockUtteranceEntry> = {};
    if (config.utterances) {
      for (const [key, value] of Object.entries(config.utterances)) {
        customEntries[key] =
          typeof value === 'string' ? { text: value, detectedLanguage: null } : value;
      }
    }
    this.utterances = { ...BUILTIN_MOCK_UTTERANCE_ENTRIES, ...customEntries };
    this.defaultTranscript = config.defaultTranscript ?? DEFAULT_MOCK_TRANSCRIPT;
  }

  async transcribe(input: SttTranscribeInput): Promise<SttTranscribeResult> {
    const startedAt = Date.now();

    const validated = await validateWavStream(input.audio, {
      contentLength: input.contentLength,
      maxAudioSeconds: input.maxAudioSeconds,
    });

    await validated.stream.cancel().catch(() => {});

    if (this.latencyMs > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, this.latencyMs));
    }

    const key = input.mockUtteranceKey?.trim();
    const byKey = key ? this.utterances[key] : undefined;
    const byPurpose = input.purpose ? this.utterances[input.purpose] : undefined;
    const resolved = byKey ?? byPurpose ?? {
      text: this.defaultTranscript,
      detectedLanguage: 'Marathi',
    };

    const normalized = normalizeTranscript({
      text: resolved.text,
      detectedLanguage: resolved.detectedLanguage,
      durationSec: validated.meta.durationSec,
    });

    return {
      text: normalized.text,
      normalizedText: normalized.normalizedText,
      detectedLanguage: normalized.detectedLanguage,
      turns: normalized.turns,
      durationSec: validated.meta.durationSec,
      sampleRate: validated.meta.sampleRate,
      channels: validated.meta.channels,
      bitsPerSample: validated.meta.bitsPerSample,
      provider: this.providerId,
      ms: Math.max(0, Date.now() - startedAt),
      confidence: null,
      confidenceAvailable: false,
    };
  }
}
