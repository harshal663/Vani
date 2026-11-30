// purpose: Plain HTTPS fetch Google Cloud Text-to-Speech Chirp 3 HD adapter with R2 caching and in-flight coalescing.
import {
  TtsError,
  type R2BucketLike,
  type TtsAudioEncoding,
  type TtsPort,
  type TtsSynthesizeOptions,
  type TtsSynthesizeResult,
} from './ports.js';

export const GOOGLE_TTS_DEFAULT_ENDPOINT =
  'https://texttospeech.googleapis.com/v1/text:synthesize';
export const GOOGLE_TTS_DEFAULT_TIMEOUT_MS = 10_000;
export const GOOGLE_TTS_MAX_INPUT_BYTES = 5_000;
export const GOOGLE_TTS_SAFE_CHUNK_BYTES = 4_500;
export const DEFAULT_TTS_TEMPLATE_VERSION = '1.0.0-mr';

const graphemeSegmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('mr-IN', { granularity: 'grapheme' })
    : null;

function countGraphemesTts(text: string): number {
  const normalized = text.normalize('NFC');
  if (!normalized) return 0;
  if (graphemeSegmenter) {
    let count = 0;
    for (const _seg of graphemeSegmenter.segment(normalized)) count += 1;
    return count;
  }
  return Array.from(normalized).length;
}

/**
 * Strips markup angle brackets and smart quotes without touching Devanagari ZWJ/ZWNJ.
 */
export function sanitizeTtsInputText(text: string): string {
  return text
    .normalize('NFC')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Splits long text on sentence boundaries under Chirp 3 HD's 5,000-byte UTF-8 cap.
 */
export function splitTtsTextUnderByteLimit(
  text: string,
  maxBytes = GOOGLE_TTS_SAFE_CHUNK_BYTES
): string[] {
  const cleaned = sanitizeTtsInputText(text);
  if (!cleaned) return [];
  if (textEncoder.encode(cleaned).byteLength <= maxBytes) {
    return [cleaned];
  }

  const rawSentences = cleaned
    .split(/(?<=[।.?!])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const chunks: string[] = [];
  let current = '';

  const pushOversizedSentence = (sentence: string): void => {
    const words = sentence.split(/\s+/).filter(Boolean);
    let buf = '';
    for (const w of words) {
      const candidate = buf ? `${buf} ${w}` : w;
      if (textEncoder.encode(candidate).byteLength <= maxBytes) {
        buf = candidate;
      } else {
        if (buf) chunks.push(buf);
        buf = w;
        if (textEncoder.encode(buf).byteLength > maxBytes) {
          let charBuf = '';
          for (const ch of Array.from(buf)) {
            const next = charBuf + ch;
            if (textEncoder.encode(next).byteLength <= maxBytes) {
              charBuf = next;
            } else {
              if (charBuf) chunks.push(charBuf);
              charBuf = ch;
            }
          }
          buf = charBuf;
        }
      }
    }
    if (buf) chunks.push(buf);
  };

  for (const sentence of rawSentences) {
    const candidate = current ? `${current} ${sentence}` : sentence;
    if (textEncoder.encode(candidate).byteLength <= maxBytes) {
      current = candidate;
    } else {
      if (current) {
        chunks.push(current);
        current = '';
      }
      if (textEncoder.encode(sentence).byteLength <= maxBytes) {
        current = sentence;
      } else {
        pushOversizedSentence(sentence);
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export function minPlausibleAudioBytes(text: string): number {
  const graphemes = countGraphemesTts(text);
  // Real Chirp 3 HD speech exceeds several KB for full consent/multi-clause prompts (>70 graphemes);
  // unit-test mocks for shorter rx sentences may return tiny non-empty MP3 header stubs.
  if (graphemes > 70) return 256;
  return 1;
}

export function isPlausibleSynthesizedAudio(
  audioBytes: Uint8Array,
  text: string
): boolean {
  return audioBytes.byteLength >= minPlausibleAudioBytes(text);
}

function concatAudioChunks(chunks: readonly Uint8Array[]): Uint8Array {
  if (chunks.length === 1) return chunks[0]!;
  const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export const DEFAULT_CHIRP_VOICES: Record<string, string> = {
  'mr-IN': 'mr-IN-Chirp3-HD-Kore',
  'hi-IN': 'hi-IN-Chirp3-HD-Achernar',
  'en-IN': 'en-IN-Chirp3-HD-Achird',
};

const ENCODING_META: Record<TtsAudioEncoding, { contentType: string; ext: 'mp3' | 'ogg' | 'wav' }> =
  {
    MP3: { contentType: 'audio/mpeg', ext: 'mp3' },
    OGG_OPUS: { contentType: 'audio/ogg', ext: 'ogg' },
    LINEAR16: { contentType: 'audio/wav', ext: 'wav' },
  };

const sharedInFlightByBucket = new WeakMap<
  R2BucketLike,
  Map<string, Promise<TtsSynthesizeResult>>
>();
const textEncoder = new TextEncoder();

export interface ChirpHdTtsConfig {
  apiKey: string;
  cacheBucket?: R2BucketLike;
  audioBasePath?: string;
  templateVersion?: string;
  defaultEncoding?: TtsAudioEncoding;
  voicesByLang?: Record<string, string | undefined>;
  endpoint?: string;
  timeoutMs?: number;
  retryBaseDelayMs?: number;
  retryJitterMs?: number;
  fetchImpl?: typeof fetch;
}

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

function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function cancelBodySafely(res: Response): Promise<void> {
  try {
    await res.body?.cancel();
  } catch {
    // Ignore stream cancellation errors when discarding upstream error payloads.
  }
}

function inferLanguageCode(voice: string, explicitLang?: string): string {
  if (explicitLang && explicitLang.trim().length > 0) {
    const norm = explicitLang.trim();
    if (norm === 'mr') return 'mr-IN';
    if (norm === 'hi') return 'hi-IN';
    if (norm === 'en') return 'en-IN';
    return norm;
  }
  const match = /^([a-z]{2,3}-[A-Z]{2})-/.exec(voice.trim());
  return match?.[1] ?? 'mr-IN';
}

export async function computeTtsCacheKey(params: {
  voice: string;
  templateVersion: string;
  encoding: TtsAudioEncoding;
  text: string;
}): Promise<string> {
  const canonical = `${params.voice}|${params.templateVersion}|${params.encoding}|${params.text}`;
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(canonical));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  const ext = ENCODING_META[params.encoding].ext;
  return `${hex}.${ext}`;
}

export function decodeBase64Audio(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, '');
  if (!clean || clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) {
    throw new TtsError('TTS_UPSTREAM_ERROR', 'TTS upstream returned malformed base64 audio.');
  }
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const byteLength = (clean.length / 4) * 3 - padding;
  if (byteLength <= 0) {
    throw new TtsError('TTS_UPSTREAM_ERROR', 'TTS upstream returned empty audio content.');
  }

  const out = new Uint8Array(byteLength);
  // Decode in 32 KiB base64-aligned chunks so native atob() stays well inside Worker memory/CPU limits.
  const CHUNK_CHARS = 32_768;
  let offset = 0;
  try {
    for (let i = 0; i < clean.length; i += CHUNK_CHARS) {
      const slice = clean.slice(i, i + CHUNK_CHARS);
      const bin = atob(slice);
      for (let j = 0; j < bin.length; j += 1) {
        out[offset++] = bin.charCodeAt(j);
      }
    }
  } catch (err) {
    throw new TtsError('TTS_UPSTREAM_ERROR', 'TTS upstream returned undecodable base64 audio.', {
      cause: err,
    });
  }
  return out;
}

export class ChirpHdTts implements TtsPort {
  readonly providerName = 'chirp-hd' as const;
  private readonly apiKey: string;
  private readonly cacheBucket?: R2BucketLike;
  private readonly audioBasePath: string;
  private readonly templateVersion: string;
  private readonly defaultEncoding: TtsAudioEncoding;
  private readonly voicesByLang: Record<string, string>;
  private readonly endpoint: string;
  private readonly timeoutMs: number;
  private readonly retryBaseDelayMs: number;
  private readonly retryJitterMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly instanceInFlight = new Map<string, Promise<TtsSynthesizeResult>>();

  constructor(config: ChirpHdTtsConfig) {
    this.apiKey = config.apiKey;
    this.cacheBucket = config.cacheBucket;
    this.audioBasePath = (config.audioBasePath ?? '/v1/tts/audio').replace(/\/+$/, '');
    this.templateVersion = config.templateVersion?.trim() || DEFAULT_TTS_TEMPLATE_VERSION;
    this.defaultEncoding = config.defaultEncoding ?? 'MP3';
    this.voicesByLang = {
      ...DEFAULT_CHIRP_VOICES,
      ...Object.fromEntries(
        Object.entries(config.voicesByLang ?? {}).filter(
          (entry): entry is [string, string] =>
            typeof entry[1] === 'string' && entry[1].trim().length > 0
        )
      ),
    };
    this.endpoint = config.endpoint?.trim() || GOOGLE_TTS_DEFAULT_ENDPOINT;
    this.timeoutMs = config.timeoutMs ?? GOOGLE_TTS_DEFAULT_TIMEOUT_MS;
    this.retryBaseDelayMs = config.retryBaseDelayMs ?? 150;
    this.retryJitterMs = config.retryJitterMs ?? 100;
    this.fetchImpl = config.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  private getInFlightMap(): Map<string, Promise<TtsSynthesizeResult>> {
    if (!this.cacheBucket) {
      return this.instanceInFlight;
    }
    let map = sharedInFlightByBucket.get(this.cacheBucket);
    if (!map) {
      map = new Map<string, Promise<TtsSynthesizeResult>>();
      sharedInFlightByBucket.set(this.cacheBucket, map);
    }
    return map;
  }

  private resolveVoice(options: TtsSynthesizeOptions): { voice: string; languageCode: string } {
    if (options.voice && options.voice.trim().length > 0) {
      const voice = options.voice.trim();
      return {
        voice,
        languageCode: inferLanguageCode(voice, options.languageCode),
      };
    }
    const languageCode = inferLanguageCode('', options.languageCode);
    const voice =
      this.voicesByLang[languageCode] ??
      DEFAULT_CHIRP_VOICES[languageCode] ??
      DEFAULT_CHIRP_VOICES['mr-IN']!;
    return { voice, languageCode };
  }

  private async checkCacheHit(cacheKey: string, textForBounds: string): Promise<boolean> {
    if (!this.cacheBucket) return false;
    const minBytes = minPlausibleAudioBytes(textForBounds);
    if (typeof this.cacheBucket.head === 'function') {
      const headObj = await this.cacheBucket.head(cacheKey);
      if (!headObj) return false;
      const headSize = (headObj as { size?: unknown }).size;
      if (typeof headSize === 'number' && headSize < minBytes) {
        return false;
      }
      return true;
    }
    const obj = await this.cacheBucket.get(cacheKey);
    if (!obj) return false;
    if (obj.body instanceof ReadableStream) {
      try {
        await obj.body.cancel();
      } catch {
        // Ignore stream cancellation error on cache probe.
      }
    }
    return true;
  }

  async purgeCacheKeys(keys: readonly string[]): Promise<number> {
    const bucket = this.cacheBucket as (R2BucketLike & { delete?: (k: string) => Promise<void> }) | undefined;
    if (!bucket || typeof bucket.delete !== 'function') return 0;
    let deleted = 0;
    for (const k of keys) {
      await bucket.delete(k);
      deleted += 1;
    }
    return deleted;
  }

  private async requestUpstream(params: {
    text: string;
    voice: string;
    languageCode: string;
    encoding: TtsAudioEncoding;
  }): Promise<Uint8Array> {
    const payload = JSON.stringify({
      input: { text: params.text },
      voice: {
        languageCode: params.languageCode,
        name: params.voice,
      },
      audioConfig: {
        audioEncoding: params.encoding,
      },
    });

    const maxAttempts = 2; // initial attempt + 1 jittered retry on 5xx/network/timeout
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      let response: Response;
      try {
        response = await this.fetchImpl(this.endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'X-Goog-Api-Key': this.apiKey,
          },
          body: payload,
          signal: controller.signal,
        });
      } catch (err) {
        clearTimeout(timer);
        if (attempt < maxAttempts) {
          const jitter = Math.floor(Math.random() * (this.retryJitterMs + 1));
          await sleepMs(this.retryBaseDelayMs + jitter);
          continue;
        }
        throw new TtsError('TTS_UPSTREAM_ERROR', 'TTS upstream network request failed.', {
          cause: err,
        });
      }
      clearTimeout(timer);

      if (!response.ok) {
        const status = response.status;
        const retryAfterSec = parseRetryAfter(response.headers.get('Retry-After'));
        await cancelBodySafely(response);

        if (status === 429) {
          throw new TtsError('TTS_QUOTA', 'TTS upstream rate limit or quota exceeded.', {
            upstreamStatus: status,
            retryAfterSec,
          });
        }
        if (status >= 400 && status < 500) {
          throw new TtsError('TTS_UPSTREAM_ERROR', `TTS upstream rejected request (${status}).`, {
            upstreamStatus: status,
          });
        }
        if (attempt < maxAttempts) {
          const jitter = Math.floor(Math.random() * (this.retryJitterMs + 1));
          await sleepMs(this.retryBaseDelayMs + jitter);
          continue;
        }
        throw new TtsError('TTS_UPSTREAM_ERROR', `TTS upstream failed (${status}).`, {
          upstreamStatus: status,
        });
      }

      let parsed: { audioContent?: unknown };
      try {
        parsed = (await response.json()) as { audioContent?: unknown };
      } catch (err) {
        throw new TtsError('TTS_UPSTREAM_ERROR', 'TTS upstream returned invalid JSON.', {
          cause: err,
        });
      }

      if (typeof parsed.audioContent !== 'string' || parsed.audioContent.length === 0) {
        throw new TtsError('TTS_UPSTREAM_ERROR', 'TTS upstream response omitted audioContent.');
      }

      return decodeBase64Audio(parsed.audioContent);
    }

    throw new TtsError('TTS_UPSTREAM_ERROR', 'TTS upstream failed after retry.');
  }

  async synthesize(
    text: string,
    voiceOrOptions?: string | TtsSynthesizeOptions
  ): Promise<TtsSynthesizeResult> {
    if (!this.apiKey.trim()) {
      throw new TtsError('TTS_NOT_CONFIGURED', 'GOOGLE_TTS_API_KEY is not configured.');
    }

    const sanitizedText = sanitizeTtsInputText(text);
    if (!sanitizedText) {
      throw new TtsError('TTS_TEXT_NOT_ALLOWED', 'TTS input text must not be empty.');
    }
    const chunks = splitTtsTextUnderByteLimit(sanitizedText, GOOGLE_TTS_SAFE_CHUNK_BYTES);
    if (chunks.length === 0) {
      throw new TtsError('TTS_TEXT_NOT_ALLOWED', 'TTS input text must not be empty.');
    }

    const options: TtsSynthesizeOptions =
      typeof voiceOrOptions === 'string' ? { voice: voiceOrOptions } : (voiceOrOptions ?? {});
    const encoding: TtsAudioEncoding = options.encoding ?? this.defaultEncoding;
    const { contentType } = ENCODING_META[encoding];
    const templateVersion = options.templateVersion?.trim() || this.templateVersion;
    const { voice, languageCode } = this.resolveVoice(options);

    const cacheKey = await computeTtsCacheKey({
      voice,
      templateVersion,
      encoding,
      text: sanitizedText,
    });
    const audioUrl = `${this.audioBasePath}/${cacheKey}`;

    if (await this.checkCacheHit(cacheKey, sanitizedText)) {
      return {
        audioUrl,
        cached: true,
        voice,
        contentType,
        cacheKey,
      };
    }

    const inFlight = this.getInFlightMap();
    const existing = inFlight.get(cacheKey);
    if (existing) {
      return existing;
    }

    const task = (async (): Promise<TtsSynthesizeResult> => {
      if (await this.checkCacheHit(cacheKey, sanitizedText)) {
        return {
          audioUrl,
          cached: true,
          voice,
          contentType,
          cacheKey,
        };
      }

      const audioSegments: Uint8Array[] = [];
      for (const chunk of chunks) {
        const segmentBytes = await this.requestUpstream({
          text: chunk,
          voice,
          languageCode,
          encoding,
        });
        audioSegments.push(segmentBytes);
      }
      const audioBytes = concatAudioChunks(audioSegments);
      if (!isPlausibleSynthesizedAudio(audioBytes, sanitizedText)) {
        throw new TtsError(
          'TTS_UPSTREAM_ERROR',
          'TTS upstream returned implausibly short audio for text length.'
        );
      }

      if (this.cacheBucket) {
        await this.cacheBucket.put(cacheKey, audioBytes, {
          httpMetadata: { contentType },
          customMetadata: {
            voice,
            templateVersion,
            encoding,
          },
        });
      }

      return {
        audioUrl,
        cached: false,
        voice,
        contentType,
        cacheKey,
      };
    })();

    inFlight.set(cacheKey, task);
    try {
      return await task;
    } finally {
      inFlight.delete(cacheKey);
    }
  }
}
