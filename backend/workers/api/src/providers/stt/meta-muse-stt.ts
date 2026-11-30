// purpose: Hardened streaming Meta Muse Voice Transcribe (muse-voice-transcribe-1.0) SttPort adapter.
import type { DrugEntry, SttTurn } from '@vani/schema';
import { SttError } from './errors.js';
import { MAX_MUSE_KEYWORD_CHARS, MAX_MUSE_KEYWORDS, buildKeywords } from './keywords.js';
import { normalizeTranscript } from './normalize.js';
import type { SttPort, SttTranscribeInput, SttTranscribeResult } from './types.js';
import { validateWavStream } from './wav-validator.js';

export const META_MUSE_DEFAULT_ENDPOINT = 'https://api.meta.ai/v1/asr/transcribe';
export const META_MUSE_DEFAULT_MODEL = 'muse-voice-transcribe-1.0';
export const DEFAULT_STT_LANGUAGES: readonly string[] = ['Marathi', 'Hindi', 'English'];
export const DEFAULT_MUSE_TIMEOUT_MS = 15_000;
export const MAX_RETRY_TEE_BYTES = 4 * 1024 * 1024;

export interface MetaMuseSttConfig {
  apiKey: string;
  endpoint?: string;
  model?: string;
  defaultLanguageBias?: readonly string[];
  dictionary?: readonly DrugEntry[];
  defaultKeywords?: readonly string[];
  timeoutMs?: number;
  retryBaseDelayMs?: number;
  retryJitterMs?: number;
  fetchImpl?: typeof fetch;
}

type StreamingRequestInit = RequestInit & { duplex: 'half' };

function parseRetryAfter(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    return Math.max(0, Number.parseInt(trimmed, 10));
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, Math.ceil((dateMs - Date.now()) / 1000));
  }
  return null;
}

function sanitizeKeywords(terms: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of terms) {
    const clean = raw.normalize('NFC').replace(/[\u200B\u200C\u2060\uFEFF]/g, '').trim();
    if (!clean || clean.length > MAX_MUSE_KEYWORD_CHARS) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= MAX_MUSE_KEYWORDS) break;
  }
  return out;
}

function createMultipartAudioStream(
  audio: ReadableStream<Uint8Array>,
  boundary: string,
  requestMeta: Record<string, unknown>,
  audioContentType: string
): { stream: ReadableStream<Uint8Array>; cleanup: () => Promise<void> } {
  const encoder = new TextEncoder();
  const preamble = encoder.encode(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="request"; filename="request.json"\r\n` +
      `Content-Type: application/json\r\n\r\n` +
      `${JSON.stringify(requestMeta)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="audio"; filename="recording.wav"\r\n` +
      `Content-Type: ${audioContentType}\r\n\r\n`
  );
  const epilogue = encoder.encode(`\r\n--${boundary}--\r\n`);

  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let preambleSent = false;
  let finished = false;

  const stream = new ReadableStream<Uint8Array>({
    start() {
      reader = audio.getReader();
    },
    async pull(controller) {
      if (finished) return;
      if (!preambleSent) {
        preambleSent = true;
        controller.enqueue(preamble);
        return;
      }
      if (!reader) {
        finished = true;
        controller.enqueue(epilogue);
        controller.close();
        return;
      }
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            finished = true;
            reader.releaseLock();
            reader = null;
            controller.enqueue(epilogue);
            controller.close();
            return;
          }
          if (value && value.byteLength > 0) {
            controller.enqueue(value);
            return;
          }
        }
      } catch (err) {
        finished = true;
        reader?.releaseLock();
        reader = null;
        controller.error(err);
      }
    },
    async cancel(reason) {
      finished = true;
      if (reader) {
        await reader.cancel(reason).catch(() => {});
        try {
          reader.releaseLock();
        } catch {
          // Ignore already-released lock.
        }
        reader = null;
      }
    },
  });

  const cleanup = async () => {
    finished = true;
    if (reader) {
      const r = reader;
      reader = null;
      // Do not await r.cancel() here: on a tee() branch, cancel() waits until the sibling branch also cancels/closes.
      void r
        .cancel()
        .catch(() => {})
        .finally(() => {
          try {
            r.releaseLock();
          } catch {
            // Ignore already-released lock.
          }
        });
    }
  };

  return { stream, cleanup };
}

function extractMusePayload(body: unknown): {
  text: string;
  turns: Array<Partial<SttTurn>>;
  detectedLanguage: string | null;
} {
  if (!body || typeof body !== 'object') {
    return { text: '', turns: [], detectedLanguage: null };
  }
  const obj = body as {
    text?: unknown;
    transcript?: unknown;
    detectedLanguage?: unknown;
    turns?: Array<{ text?: unknown; startMs?: unknown; endMs?: unknown; speaker?: unknown }>;
  };

  const turns: Array<Partial<SttTurn>> = Array.isArray(obj.turns)
    ? obj.turns
        .filter((t): t is NonNullable<typeof t> => Boolean(t && typeof t === 'object'))
        .map((t) => ({
          startMs: typeof t.startMs === 'number' ? t.startMs : 0,
          endMs: typeof t.endMs === 'number' ? t.endMs : 0,
          text: typeof t.text === 'string' ? t.text : '',
          speaker: typeof t.speaker === 'string' ? t.speaker : null,
        }))
    : [];

  const joinedTurns = turns
    .map((t) => (t.text ?? '').trim())
    .filter((s) => s.length > 0)
    .join(' ')
    .trim();

  let text = '';
  if (turns.length > 1 && joinedTurns.length > 0) {
    const rawPrimary =
      typeof obj.text === 'string' && obj.text.trim().length > 0
        ? obj.text.trim()
        : typeof obj.transcript === 'string'
          ? obj.transcript.trim()
          : '';
    text = joinedTurns.length >= rawPrimary.length ? joinedTurns : rawPrimary;
  } else if (typeof obj.text === 'string' && obj.text.trim().length > 0) {
    text = obj.text.trim();
  } else if (typeof obj.transcript === 'string' && obj.transcript.trim().length > 0) {
    text = obj.transcript.trim();
  } else if (joinedTurns.length > 0) {
    text = joinedTurns;
  }

  const detectedLanguage =
    typeof obj.detectedLanguage === 'string' && obj.detectedLanguage.trim().length > 0
      ? obj.detectedLanguage.trim()
      : null;

  return { text, turns, detectedLanguage };
}

function mapHttpError(status: number, headers: Headers): { error: SttError; retryable: boolean } {
  if (status === 401 || status === 403) {
    return {
      error: new SttError('STT_UNAUTHORIZED', 'Meta Muse credentials were rejected.', {
        upstreamStatus: status,
      }),
      retryable: false,
    };
  }
  if (status === 429) {
    return {
      error: new SttError('STT_RATE_LIMITED', 'Meta Muse rate limit exceeded.', {
        upstreamStatus: 429,
        retryAfterSec: parseRetryAfter(headers.get('Retry-After')),
      }),
      retryable: false,
    };
  }
  if (status === 400) {
    return {
      error: new SttError('STT_BAD_AUDIO', 'Upstream STT rejected audio payload.', {
        reason: 'container',
        upstreamStatus: 400,
      }),
      retryable: false,
    };
  }
  if (status === 413) {
    return {
      error: new SttError('STT_TOO_LONG', 'Upstream STT rejected audio length.', {
        upstreamStatus: 413,
      }),
      retryable: false,
    };
  }
  if (status >= 400 && status < 500) {
    return {
      error: new SttError('STT_UPSTREAM_ERROR', `Meta Muse STT returned client status ${status}.`, {
        upstreamStatus: status,
      }),
      retryable: false,
    };
  }
  return {
    error: new SttError('STT_UPSTREAM_ERROR', `Meta Muse STT returned upstream status ${status}.`, {
      upstreamStatus: status,
    }),
    retryable: true,
  };
}

export class MetaMuseStt implements SttPort {
  readonly providerId = 'meta-muse';
  private readonly apiKey: string;
  private readonly endpoint: string;
  private readonly model: string;
  private readonly defaultLanguageBias: string[];
  private readonly dictionary?: readonly DrugEntry[];
  private readonly defaultKeywords?: string[];
  private readonly timeoutMs: number;
  private readonly retryBaseDelayMs: number;
  private readonly retryJitterMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(config: MetaMuseSttConfig) {
    this.apiKey = config.apiKey;
    this.endpoint = config.endpoint ?? META_MUSE_DEFAULT_ENDPOINT;
    this.model = config.model ?? META_MUSE_DEFAULT_MODEL;
    this.defaultLanguageBias =
      config.defaultLanguageBias && config.defaultLanguageBias.length > 0
        ? config.defaultLanguageBias.map((s) => s.trim()).filter(Boolean)
        : [...DEFAULT_STT_LANGUAGES];
    this.dictionary = config.dictionary;
    this.defaultKeywords = config.defaultKeywords ? sanitizeKeywords(config.defaultKeywords) : undefined;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_MUSE_TIMEOUT_MS;
    this.retryBaseDelayMs = config.retryBaseDelayMs ?? 60;
    this.retryJitterMs = config.retryJitterMs ?? 80;
    this.fetchImpl = config.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async transcribe(input: SttTranscribeInput): Promise<SttTranscribeResult> {
    if (!this.apiKey || this.apiKey.trim().length === 0) {
      throw new SttError('STT_NOT_CONFIGURED', 'Meta Muse API key (META_API_KEY) is not configured.');
    }

    const validated = await validateWavStream(input.audio, {
      contentLength: input.contentLength,
      maxAudioSeconds: input.maxAudioSeconds,
    });

    const languageBias =
      input.bias && input.bias.length > 0
        ? input.bias.map((s) => s.trim()).filter(Boolean)
        : this.defaultLanguageBias;

    const keywords = input.keywords
      ? sanitizeKeywords(input.keywords)
      : this.defaultKeywords
        ? this.defaultKeywords
        : this.dictionary
          ? buildKeywords(this.dictionary, input.purpose ?? 'intake', { lang: input.lang })
          : [];

    const requestMeta: Record<string, unknown> = {
      model: this.model,
      audioEncoding: 'WAV',
      mode: 'PUSH_TO_TALK',
      languageBias: languageBias.length > 0 ? languageBias : [...DEFAULT_STT_LANGUAGES],
    };
    if (keywords.length > 0) {
      requestMeta.keywords = keywords;
    }

    const canRetryStream = validated.meta.contentLength <= MAX_RETRY_TEE_BYTES;
    const streams = canRetryStream ? validated.stream.tee() : [validated.stream, null];
    const primaryStream = streams[0]!;
    let backupStream = streams[1] ?? null;

    const startedAt = Date.now();
    try {
      const maxAttempts = backupStream ? 2 : 1;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const audioForAttempt = attempt === 1 ? primaryStream : backupStream!;
        if (attempt === 2) {
          backupStream = null;
        }

        const attemptResult = await this.dispatchAttempt({
          audio: audioForAttempt,
          requestMeta,
          contentType: input.contentType ?? 'audio/wav',
          externalSignal: input.signal,
        });

        if (attemptResult.ok) {
          if (backupStream) {
            const pendingCancel = backupStream;
            backupStream = null;
            void pendingCancel.cancel().catch(() => {});
          }
          const normalized = normalizeTranscript({
            text: attemptResult.payload.text,
            turns: attemptResult.payload.turns,
            detectedLanguage: attemptResult.payload.detectedLanguage,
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

        if (!attemptResult.retryable || attempt >= maxAttempts) {
          if (backupStream) {
            const pendingCancel = backupStream;
            backupStream = null;
            await pendingCancel.cancel().catch(() => {});
          }
          throw attemptResult.error;
        }

        const delayMs = this.retryBaseDelayMs + Math.floor(Math.random() * (this.retryJitterMs + 1));
        if (delayMs > 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
        }
      }

      throw new SttError('STT_UPSTREAM_ERROR', 'Meta Muse STT upstream request failed.');
    } finally {
      if (backupStream) {
        void backupStream.cancel().catch(() => {});
      }
    }
  }

  private async dispatchAttempt(params: {
    audio: ReadableStream<Uint8Array>;
    requestMeta: Record<string, unknown>;
    contentType: string;
    externalSignal?: AbortSignal;
  }): Promise<
    | { ok: true; payload: { text: string; turns: Array<Partial<SttTurn>>; detectedLanguage: string | null } }
    | { ok: false; error: SttError; retryable: boolean }
  > {
    const boundary = `----VaniMuse${crypto.randomUUID().replace(/-/g, '')}`;
    const { stream: bodyStream, cleanup } = createMultipartAudioStream(
      params.audio,
      boundary,
      params.requestMeta,
      params.contentType
    );

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const onExternalAbort = () => controller.abort();

    if (params.externalSignal) {
      if (params.externalSignal.aborted) {
        clearTimeout(timer);
        await cleanup();
        await bodyStream.cancel().catch(() => {});
        return {
          ok: false,
          error: new SttError('STT_UPSTREAM_ERROR', 'Meta Muse STT request was aborted before dispatch.'),
          retryable: false,
        };
      }
      params.externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }

    try {
      const init: StreamingRequestInit = {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          Accept: 'application/json',
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
        },
        body: bodyStream,
        signal: controller.signal,
        duplex: 'half',
      };

      const response = await this.fetchImpl(this.endpoint, init);
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        await cleanup();
        const mapped = mapHttpError(response.status, response.headers);
        return { ok: false, error: mapped.error, retryable: mapped.retryable };
      }

      let rawJson: unknown;
      try {
        rawJson = await response.json();
      } catch (err) {
        return {
          ok: false,
          error: new SttError('STT_UPSTREAM_ERROR', 'Meta Muse STT returned invalid JSON payload.', {
            cause: err,
          }),
          retryable: false,
        };
      }

      const extracted = extractMusePayload(rawJson);
      if (!extracted.text) {
        return {
          ok: false,
          error: new SttError('STT_UPSTREAM_ERROR', 'Meta Muse STT returned an empty transcript.'),
          retryable: false,
        };
      }

      return { ok: true, payload: extracted };
    } catch (err) {
      if (err instanceof SttError) {
        return { ok: false, error: err, retryable: false };
      }
      if (err instanceof Error && err.name === 'AbortError') {
        return {
          ok: false,
          error: new SttError(
            'STT_UPSTREAM_ERROR',
            `Meta Muse STT request timed out after ${this.timeoutMs}ms.`,
            { cause: err }
          ),
          retryable: false,
        };
      }
      return {
        ok: false,
        error: new SttError('STT_UPSTREAM_ERROR', 'Meta Muse STT network request failed.', {
          cause: err,
        }),
        retryable: true,
      };
    } finally {
      clearTimeout(timer);
      params.externalSignal?.removeEventListener('abort', onExternalAbort);
      await cleanup();
    }
  }
}
