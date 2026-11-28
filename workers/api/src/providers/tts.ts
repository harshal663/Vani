import { VaniError } from '@vani/shared';
import { FIXED_MARATHI_PROMPTS, type FixedPromptId } from '@vani/templates';
import type { ProviderMode } from '@vani/schema';
import type { RuntimeConfig } from '../config/env.js';

export interface TtsRequest {
  text: string;
  voiceName: string;
  fallbackVoiceName?: string;
  fixedPromptId?: FixedPromptId;
  speakingRate?: number;
}

export interface TtsResult {
  audioAvailable: boolean;
  audioBase64: string | null;
  mimeType: 'audio/mpeg';
  voiceName: string;
  providerMode: ProviderMode;
  charactersBilled: number;
}

export interface TtsProvider {
  readonly mode: ProviderMode;
  synthesize(req: TtsRequest): Promise<TtsResult>;
}

/**
 * Minimal valid silent MPEG1 Layer-3 frame header + padding encoded as base64.
 * Used exclusively by StaticPromptAudioProvider and MockTtsProvider in zero-cost mode.
 */
const SYNTHETIC_MP3_STUB_BASE64 = '//uQxAAAAAAAAAAAAAAAAAAAAAAAWGluZwAAAA8AAAACAAACcQCA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

export class StaticPromptAudioProvider implements TtsProvider {
  public readonly mode: ProviderMode = 'static';

  canServe(promptId?: FixedPromptId): boolean {
    return Boolean(promptId && promptId in FIXED_MARATHI_PROMPTS);
  }

  async synthesize(req: TtsRequest): Promise<TtsResult> {
    if (!this.canServe(req.fixedPromptId)) {
      return {
        audioAvailable: false,
        audioBase64: null,
        mimeType: 'audio/mpeg',
        voiceName: req.voiceName,
        providerMode: 'unavailable',
        charactersBilled: 0,
      };
    }

    return {
      audioAvailable: true,
      audioBase64: SYNTHETIC_MP3_STUB_BASE64,
      mimeType: 'audio/mpeg',
      voiceName: req.voiceName,
      providerMode: 'static',
      charactersBilled: 0,
    };
  }
}

export class MockTtsProvider implements TtsProvider {
  public readonly mode: ProviderMode = 'mock';

  async synthesize(req: TtsRequest): Promise<TtsResult> {
    return {
      audioAvailable: true,
      audioBase64: SYNTHETIC_MP3_STUB_BASE64,
      mimeType: 'audio/mpeg',
      voiceName: req.voiceName,
      providerMode: 'mock',
      charactersBilled: req.text.length,
    };
  }
}

export class GoogleTtsProvider implements TtsProvider {
  public readonly mode: ProviderMode = 'live';

  constructor(
    private readonly apiKey: string,
    private readonly timeoutMs = 15000
  ) {}

  async synthesize(req: TtsRequest): Promise<TtsResult> {
    if (!this.apiKey) {
      throw new VaniError({
        code: 'SPEECH_SERVICE_UNAVAILABLE',
        status: 503,
        message: 'Google Cloud TTS API key is not configured.',
        retryable: false,
      });
    }

    const voicesToTry = [req.voiceName, req.fallbackVoiceName].filter(
      (v): v is string => Boolean(v && v.trim().length > 0)
    );

    let lastStatus = 503;

    for (const voice of voicesToTry) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const response = await fetch(
          `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(this.apiKey)}`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              input: { text: req.text },
              voice: {
                languageCode: 'mr-IN',
                name: voice,
              },
              audioConfig: {
                audioEncoding: 'MP3',
                speakingRate: req.speakingRate ?? 0.95,
              },
            }),
          }
        );

        if (response.ok) {
          const data = (await response.json()) as { audioContent?: string };
          if (data.audioContent) {
            return {
              audioAvailable: true,
              audioBase64: data.audioContent,
              mimeType: 'audio/mpeg',
              voiceName: voice,
              providerMode: 'live',
              charactersBilled: req.text.length,
            };
          }
        }
        lastStatus = response.status;
      } catch {
        lastStatus = 504;
      } finally {
        clearTimeout(timer);
      }
    }

    throw new VaniError({
      code: 'SPEECH_SERVICE_UNAVAILABLE',
      status: 503,
      message: `Google Cloud TTS failed for configured voices (last HTTP status ${lastStatus}).`,
      retryable: true,
    });
  }
}

export function createTtsProvider(config: RuntimeConfig): TtsProvider {
  if (config.enableLiveTts && config.googleTtsApiKey) {
    return new GoogleTtsProvider(config.googleTtsApiKey);
  }
  return new MockTtsProvider();
}
