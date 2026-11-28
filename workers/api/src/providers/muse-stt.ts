import { VaniError } from '@vani/shared';
import type { ProviderMode } from '@vani/schema';
import { decodeBase64Audio, validatePcmWavAudio } from '../utils/wav.js';
import type { SttProvider, SttRequest, SttResult } from './stt.js';

export interface MuseSttProviderConfig {
  apiKey: string;
  endpoint: string;
  model: string;
  languageBias: string[];
  maxDurationSeconds: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface MuseTranscribeResponseBody {
  text?: unknown;
  transcript?: unknown;
  turns?: Array<{ text?: unknown; speaker?: unknown; startMs?: unknown; endMs?: unknown }>;
  audioDurationSeconds?: unknown;
  durationSeconds?: unknown;
  duration_seconds?: unknown;
  language?: unknown;
  sessionId?: unknown;
}

/**
 * Official Meta Muse Speech-to-Text provider (`muse-voice-transcribe-1.0`).
 * - Endpoint: POST https://api.meta.ai/v1/asr/transcribe
 * - Auth: Authorization: Bearer <MUSE_API_KEY>
 * - Payload: Native multipart/form-data (`request` JSON blob + `audio` validated PCM WAV blob)
 * - Confidence: Muse does not return conventional confidence scores; confidence is explicitly `null` (`confidenceAvailable: false`).
 * - Cost safety: Never auto-retries potentially billable requests. Never persists raw audio.
 */
export class MuseSpeechToTextProvider implements SttProvider {
  public readonly mode: ProviderMode = 'live';
  public readonly providerId = 'muse';
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly cfg: MuseSttProviderConfig) {
    this.fetchImpl = cfg.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.timeoutMs = cfg.timeoutMs ?? 20000;
  }

  async transcribe(req: SttRequest): Promise<SttResult> {
    if (!this.cfg.apiKey || this.cfg.apiKey.trim().length === 0) {
      throw new VaniError({
        code: 'MISSING_PROVIDER_CREDENTIALS',
        status: 503,
        message: 'Meta Muse API key (MUSE_API_KEY) is not configured on the server.',
        retryable: false,
      });
    }

    if (!req.audioBase64) {
      throw new VaniError({
        code: 'INVALID_AUDIO_PAYLOAD',
        status: 400,
        message: 'PCM WAV audio payload (audioBase64) is required for Meta Muse transcription.',
        retryable: false,
      });
    }

    // Validate actual binary WAV header (never trust filename extensions or client metadata)
    const rawBytes = decodeBase64Audio(req.audioBase64);
    const validatedWav = validatePcmWavAudio(rawBytes, this.cfg.maxDurationSeconds);
    const billableSeconds = Math.max(1, Math.ceil(validatedWav.durationSeconds));

    // Construct official multipart FormData using native Web APIs (no manual multipart boundaries)
    const requestMeta = {
      model: this.cfg.model,
      mode: 'PUSH_TO_TALK',
      audioEncoding: 'WAV',
      languageBias: this.cfg.languageBias.length > 0 ? this.cfg.languageBias : ['Marathi'],
    };

    const formData = new FormData();
    formData.append(
      'request',
      new Blob([JSON.stringify(requestMeta)], { type: 'application/json' }),
      'request.json'
    );
    formData.append(
      'audio',
      new Blob([validatedWav.bytes.buffer as ArrayBuffer], { type: 'audio/wav' }),
      'recording.wav'
    );

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const startedAt = Date.now();

    try {
      const response = await this.fetchImpl(this.cfg.endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.cfg.apiKey}`,
          Accept: 'application/json',
        },
        body: formData,
        signal: controller.signal,
      });

      const latencyMs = Math.max(0, Date.now() - startedAt);

      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          throw new VaniError({
            code: 'PROVIDER_AUTHENTICATION_FAILED',
            status: 502,
            message: 'Meta Muse STT authentication failed. Verify MUSE_API_KEY.',
            retryable: false,
          });
        }
        if (response.status === 400) {
          throw new VaniError({
            code: 'UNSUPPORTED_AUDIO_FORMAT',
            status: 400,
            message: 'Meta Muse rejected the audio format or request payload (HTTP 400).',
            retryable: false,
          });
        }
        if (response.status === 413) {
          throw new VaniError({
            code: 'PAYLOAD_TOO_LARGE',
            status: 413,
            message: 'Audio payload exceeded Meta Muse size limits (HTTP 413).',
            retryable: false,
          });
        }
        if (response.status === 429) {
          throw new VaniError({
            code: 'PROVIDER_RATE_LIMITED',
            status: 429,
            message: 'Meta Muse rate or concurrency limit reached. Please try again shortly or use text/touch input.',
            retryable: true,
          });
        }
        throw new VaniError({
          code: 'STT_PROVIDER_UNAVAILABLE',
          status: 503,
          message: `Meta Muse STT returned HTTP ${response.status}.`,
          retryable: response.status >= 500,
        });
      }

      let body: MuseTranscribeResponseBody;
      try {
        body = (await response.json()) as MuseTranscribeResponseBody;
      } catch {
        throw new VaniError({
          code: 'INVALID_PROVIDER_RESPONSE',
          status: 502,
          message: 'Meta Muse STT returned malformed JSON.',
          retryable: false,
        });
      }

      const transcript = extractMuseTranscript(body);
      if (!transcript) {
        throw new VaniError({
          code: 'EMPTY_TRANSCRIPTION',
          status: 422,
          message: 'No speech could be transcribed from the recording. Please speak clearly and try again.',
          retryable: true,
        });
      }

      const providerDuration = extractMuseDuration(body) ?? validatedWav.durationSeconds;

      return {
        transcript,
        provider: 'muse',
        model: this.cfg.model,
        languageCode: 'mr-IN',
        confidence: null, // Muse does not provide conventional confidence scores; never fabricate.
        confidenceAvailable: false,
        audioDurationSeconds: providerDuration,
        latencyMs,
        providerMode: 'live',
        fallbackUsed: false,
        billableSeconds,
        warnings: [],
      };
    } catch (err) {
      if (err instanceof VaniError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new VaniError({
          code: 'PROVIDER_TIMEOUT',
          status: 504,
          message: `Meta Muse STT request timed out after ${this.timeoutMs}ms.`,
          retryable: true,
        });
      }
      throw new VaniError({
        code: 'STT_PROVIDER_UNAVAILABLE',
        status: 503,
        message: 'Meta Muse STT request failed due to a network or upstream error.',
        retryable: true,
      });
    } finally {
      clearTimeout(timer);
    }
  }
}

function extractMuseTranscript(body: MuseTranscribeResponseBody): string {
  if (typeof body.text === 'string' && body.text.trim().length > 0) {
    return body.text.trim();
  }
  if (typeof body.transcript === 'string' && body.transcript.trim().length > 0) {
    return body.transcript.trim();
  }
  if (Array.isArray(body.turns)) {
    const joined = body.turns
      .map((t) => (typeof t?.text === 'string' ? t.text.trim() : ''))
      .filter((s) => s.length > 0)
      .join(' ')
      .trim();
    if (joined.length > 0) return joined;
  }
  return '';
}

function extractMuseDuration(body: MuseTranscribeResponseBody): number | null {
  for (const cand of [body.audioDurationSeconds, body.durationSeconds, body.duration_seconds]) {
    if (typeof cand === 'number' && Number.isFinite(cand) && cand >= 0) {
      return cand;
    }
  }
  return null;
}
