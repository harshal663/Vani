// purpose: Streaming Meta Muse Voice Transcribe (muse-voice-transcribe-1.0) SttPort adapter.
import { SttUpstreamError, type SttPort, type SttTranscribeInput, type SttTranscribeResult } from './ports.js';

export const META_MUSE_DEFAULT_ENDPOINT = 'https://api.meta.ai/v1/asr/transcribe';
export const META_MUSE_DEFAULT_MODEL = 'muse-voice-transcribe-1.0';

export interface MetaMuseSttConfig {
  apiKey: string;
  endpoint?: string;
  model?: string;
  defaultLanguageBias?: string[];
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

type StreamingRequestInit = RequestInit & { duplex: 'half' };

export class MetaMuseStt implements SttPort {
  readonly providerId = 'meta-muse';
  private readonly apiKey: string;
  private readonly endpoint: string;
  private readonly model: string;
  private readonly defaultLanguageBias: string[];
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(config: MetaMuseSttConfig) {
    this.apiKey = config.apiKey;
    this.endpoint = config.endpoint ?? META_MUSE_DEFAULT_ENDPOINT;
    this.model = config.model ?? META_MUSE_DEFAULT_MODEL;
    this.defaultLanguageBias =
      config.defaultLanguageBias && config.defaultLanguageBias.length > 0
        ? config.defaultLanguageBias
        : ['Marathi'];
    this.timeoutMs = config.timeoutMs ?? 20_000;
    this.fetchImpl = config.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async transcribe(input: SttTranscribeInput): Promise<SttTranscribeResult> {
    if (!this.apiKey || this.apiKey.trim().length === 0) {
      throw new SttUpstreamError('Meta Muse API key (META_API_KEY) is not configured.');
    }
    if (!input.audio || typeof input.audio.getReader !== 'function') {
      throw new SttUpstreamError('ReadableStream audio input is required for Meta Muse STT.');
    }

    const languageBias =
      input.bias && input.bias.length > 0
        ? input.bias.filter((item) => item.trim().length > 0)
        : this.defaultLanguageBias;

    const requestMeta = {
      model: this.model,
      audioEncoding: 'WAV',
      mode: 'PUSH_TO_TALK',
      languageBias: languageBias.length > 0 ? languageBias : this.defaultLanguageBias,
    };

    const boundary = `----VaniMuse${crypto.randomUUID().replace(/-/g, '')}`;
    const bodyStream = createMultipartAudioStream(
      input.audio,
      boundary,
      requestMeta,
      input.contentType ?? 'audio/wav'
    );

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const onExternalAbort = () => controller.abort();
    if (input.signal) {
      if (input.signal.aborted) {
        clearTimeout(timer);
        throw new SttUpstreamError('Meta Muse STT request was aborted before dispatch.');
      }
      input.signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    const startedAt = Date.now();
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
      const ms = Math.max(0, Date.now() - startedAt);

      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new SttUpstreamError(`Meta Muse STT returned HTTP ${response.status}.`, {
          upstreamStatus: response.status,
        });
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch (err) {
        throw new SttUpstreamError('Meta Muse STT returned invalid JSON payload.', { cause: err });
      }

      const text = extractMuseTranscript(payload);
      if (!text) {
        throw new SttUpstreamError('Meta Muse STT returned an empty transcript.');
      }

      return {
        text,
        provider: this.providerId,
        ms,
        confidence: null,
        confidenceAvailable: false,
      };
    } catch (err) {
      if (err instanceof SttUpstreamError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new SttUpstreamError(`Meta Muse STT request timed out after ${this.timeoutMs}ms.`, {
          cause: err,
        });
      }
      throw new SttUpstreamError('Meta Muse STT upstream request failed.', { cause: err });
    } finally {
      clearTimeout(timer);
      input.signal?.removeEventListener('abort', onExternalAbort);
    }
  }
}

function createMultipartAudioStream(
  audio: ReadableStream<Uint8Array>,
  boundary: string,
  requestMeta: Record<string, unknown>,
  audioContentType: string
): ReadableStream<Uint8Array> {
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

  return new ReadableStream<Uint8Array>({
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
        reader.releaseLock();
        reader = null;
      }
    },
  });
}

function extractMuseTranscript(body: unknown): string {
  if (!body || typeof body !== 'object') return '';
  const obj = body as {
    text?: unknown;
    transcript?: unknown;
    turns?: Array<{ text?: unknown }>;
  };

  if (typeof obj.text === 'string' && obj.text.trim().length > 0) {
    return obj.text.trim();
  }
  if (typeof obj.transcript === 'string' && obj.transcript.trim().length > 0) {
    return obj.transcript.trim();
  }
  if (Array.isArray(obj.turns)) {
    const joined = obj.turns
      .map((turn) => (turn && typeof turn.text === 'string' ? turn.text.trim() : ''))
      .filter((s) => s.length > 0)
      .join(' ')
      .trim();
    if (joined.length > 0) return joined;
  }
  return '';
}
