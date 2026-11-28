import { VaniError } from '@vani/shared';
import { FIXED_MARATHI_PROMPTS, type FixedPromptId } from '@vani/templates';
import type { ProviderMode } from '@vani/schema';
import type { RuntimeConfig } from '../config/env.js';
import { createGoogleAuthProvider, type GoogleAuthProvider } from './google-auth.js';

export interface TtsRequest {
  text: string;
  voiceName: string;
  languageCode?: string;
  fixedPromptId?: FixedPromptId;
}

export interface TtsResult {
  audioAvailable: boolean;
  audioBase64: string | null;
  audioBytes: Uint8Array | null;
  mimeType: 'audio/mpeg';
  voiceName: string;
  provider: string;
  providerMode: ProviderMode;
  charactersBilled: number;
  latencyMs: number;
}

export interface TtsProvider {
  readonly mode: ProviderMode;
  readonly providerId: string;
  synthesize(req: TtsRequest): Promise<TtsResult>;
}

/**
 * Minimal valid silent MPEG1 Layer-3 frame header + padding encoded as base64.
 * Used exclusively by StaticPromptAudioProvider and MockTtsProvider in zero-cost mode.
 */
const SYNTHETIC_MP3_STUB_BASE64 =
  '//uQxAAAAAAAAAAAAAAAAAAAAAAAWGluZwAAAA8AAAACAAACcQCA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

export function decodeAndValidateMp3Base64(base64Input: string): Uint8Array {
  const cleaned = base64Input.replace(/\s+/g, '');
  if (!cleaned) {
    throw new VaniError({
      code: 'INVALID_PROVIDER_RESPONSE',
      status: 502,
      message: 'TTS provider returned empty audioContent.',
      retryable: false,
    });
  }

  let binary: string;
  try {
    binary = atob(cleaned);
  } catch {
    throw new VaniError({
      code: 'INVALID_PROVIDER_RESPONSE',
      status: 502,
      message: 'TTS provider returned malformed base64 audioContent.',
      retryable: false,
    });
  }

  if (binary.length < 4) {
    throw new VaniError({
      code: 'INVALID_PROVIDER_RESPONSE',
      status: 502,
      message: 'TTS provider returned truncated MP3 audio payload.',
      retryable: false,
    });
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  // Validate ID3 header ("ID3") or MPEG audio frame sync (0xFF followed by 0xE0..0xFF)
  const isId3 = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33;
  const isMpegFrameSync = bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0;
  if (!isId3 && !isMpegFrameSync) {
    throw new VaniError({
      code: 'INVALID_PROVIDER_RESPONSE',
      status: 502,
      message: 'TTS provider response did not decode to valid MP3 audio frames.',
      retryable: false,
    });
  }

  return bytes;
}

export class StaticPromptAudioProvider implements TtsProvider {
  public readonly mode: ProviderMode = 'static';
  public readonly providerId = 'static';

  canServe(promptId?: FixedPromptId): boolean {
    return Boolean(promptId && promptId in FIXED_MARATHI_PROMPTS);
  }

  async synthesize(req: TtsRequest): Promise<TtsResult> {
    if (!this.canServe(req.fixedPromptId)) {
      return {
        audioAvailable: false,
        audioBase64: null,
        audioBytes: null,
        mimeType: 'audio/mpeg',
        voiceName: req.voiceName,
        provider: 'static',
        providerMode: 'unavailable',
        charactersBilled: 0,
        latencyMs: 0,
      };
    }

    const bytes = decodeAndValidateMp3Base64(SYNTHETIC_MP3_STUB_BASE64);
    return {
      audioAvailable: true,
      audioBase64: SYNTHETIC_MP3_STUB_BASE64,
      audioBytes: bytes,
      mimeType: 'audio/mpeg',
      voiceName: req.voiceName,
      provider: 'static',
      providerMode: 'static',
      charactersBilled: 0,
      latencyMs: 0,
    };
  }
}

export class MockTtsProvider implements TtsProvider {
  public readonly mode: ProviderMode = 'mock';
  public readonly providerId = 'mock';

  async synthesize(req: TtsRequest): Promise<TtsResult> {
    const bytes = decodeAndValidateMp3Base64(SYNTHETIC_MP3_STUB_BASE64);
    return {
      audioAvailable: true,
      audioBase64: SYNTHETIC_MP3_STUB_BASE64,
      audioBytes: bytes,
      mimeType: 'audio/mpeg',
      voiceName: req.voiceName,
      provider: 'mock',
      providerMode: 'mock',
      charactersBilled: req.text.length,
      latencyMs: 0,
    };
  }
}

export interface GoogleChirpTtsConfig {
  auth: GoogleAuthProvider;
  projectId?: string;
  endpoint?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

const GOOGLE_TTS_ENDPOINT = 'https://texttospeech.googleapis.com/v1/text:synthesize';

/**
 * Official Google Cloud Text-to-Speech Chirp 3 HD provider (`mr-IN-Chirp3-HD-Kore`, MP3).
 * - Uses official server-side OAuth 2.0 Service Account authentication (`GoogleServiceAccountAuth`).
 * - Sends the exact documented Chirp 3 HD request structure.
 * - Validates returned base64 and decoded MP3 audio bytes.
 * - Never auto-retries or switches to another metered provider on failure.
 */
export class GoogleTtsProvider implements TtsProvider {
  public readonly mode: ProviderMode = 'live';
  public readonly providerId = 'google_chirp3_hd';
  private readonly endpoint: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly cfg: GoogleChirpTtsConfig) {
    this.endpoint = cfg.endpoint ?? GOOGLE_TTS_ENDPOINT;
    this.timeoutMs = cfg.timeoutMs ?? 15000;
    this.fetchImpl = cfg.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  async synthesize(req: TtsRequest): Promise<TtsResult> {
    if (!req.text || req.text.trim().length === 0) {
      throw new VaniError({
        code: 'INVALID_INPUT',
        status: 400,
        message: 'Text input is required for TTS synthesis.',
        retryable: false,
      });
    }

    const accessToken = await this.cfg.auth.getAccessToken();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const startedAt = Date.now();

    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${accessToken}`,
        'content-type': 'application/json',
        accept: 'application/json',
      };
      if (this.cfg.projectId && this.cfg.projectId.trim().length > 0) {
        headers['x-goog-user-project'] = this.cfg.projectId.trim();
      }

      const response = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          input: {
            text: req.text,
          },
          voice: {
            languageCode: req.languageCode ?? 'mr-IN',
            name: req.voiceName,
          },
          audioConfig: {
            audioEncoding: 'MP3',
          },
        }),
      });

      const latencyMs = Math.max(0, Date.now() - startedAt);

      if (!response.ok) {
        if (response.status === 401) {
          throw new VaniError({
            code: 'PROVIDER_AUTHENTICATION_FAILED',
            status: 502,
            message:
              this.cfg.auth.authMode === 'local_access_token'
                ? 'Local Google OAuth access token was rejected or has expired (HTTP 401). Refresh it locally via: node scripts/refresh-google-local-token.mjs'
                : 'Google Cloud TTS authentication failed (HTTP 401). Verify service account credentials.',
            retryable: false,
          });
        }
        if (response.status === 403) {
          throw new VaniError({
            code: 'PROVIDER_AUTHENTICATION_FAILED',
            status: 502,
            message:
              this.cfg.auth.authMode === 'local_access_token'
                ? 'Google Cloud TTS rejected authorization (HTTP 403). Verify ADC login, x-goog-user-project quota project, and Text-to-Speech API enablement.'
                : 'Google Cloud TTS permission denied (HTTP 403). Verify IAM roles and x-goog-user-project.',
            retryable: false,
          });
        }
        if (response.status === 429) {
          throw new VaniError({
            code: 'PROVIDER_RATE_LIMITED',
            status: 429,
            message: 'Google Cloud TTS rate limit reached.',
            retryable: true,
          });
        }
        throw new VaniError({
          code: 'TTS_PROVIDER_UNAVAILABLE',
          status: 503,
          message: `Google Cloud TTS failed with HTTP ${response.status}.`,
          retryable: response.status >= 500,
        });
      }

      let data: { audioContent?: unknown };
      try {
        data = (await response.json()) as { audioContent?: unknown };
      } catch {
        throw new VaniError({
          code: 'INVALID_PROVIDER_RESPONSE',
          status: 502,
          message: 'Google Cloud TTS returned malformed JSON.',
          retryable: false,
        });
      }

      if (typeof data.audioContent !== 'string' || data.audioContent.trim().length === 0) {
        throw new VaniError({
          code: 'INVALID_PROVIDER_RESPONSE',
          status: 502,
          message: 'Google Cloud TTS response missing audioContent.',
          retryable: false,
        });
      }

      const audioBytes = decodeAndValidateMp3Base64(data.audioContent);

      return {
        audioAvailable: true,
        audioBase64: data.audioContent.replace(/\s+/g, ''),
        audioBytes,
        mimeType: 'audio/mpeg',
        voiceName: req.voiceName,
        provider: this.providerId,
        providerMode: 'live',
        charactersBilled: req.text.length,
        latencyMs,
      };
    } catch (err) {
      if (err instanceof VaniError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new VaniError({
          code: 'PROVIDER_TIMEOUT',
          status: 504,
          message: `Google Cloud TTS request timed out after ${this.timeoutMs}ms.`,
          retryable: true,
        });
      }
      throw new VaniError({
        code: 'TTS_PROVIDER_UNAVAILABLE',
        status: 503,
        message: 'Google Cloud TTS request encountered a network error.',
        retryable: true,
      });
    } finally {
      clearTimeout(timer);
    }
  }
}

export function createTtsProvider(config: RuntimeConfig, fetchImpl?: typeof fetch): TtsProvider {
  if (config.enableLiveTts) {
    if (config.ttsProvider !== 'google') {
      throw new VaniError({
        code: 'TTS_PROVIDER_DISABLED',
        status: 503,
        message: 'Configured TTS provider is disabled.',
        retryable: false,
      });
    }
    const auth = createGoogleAuthProvider(config, fetchImpl);
    return new GoogleTtsProvider({
      auth,
      projectId: config.googleCloudProjectId,
      fetchImpl,
    });
  }
  return new MockTtsProvider();
}
