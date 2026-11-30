// purpose: Unit tests for ChirpHdTts adapter, R2 caching, in-flight coalescing, base64 CPU budget, and factory.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  ChirpHdTts,
  GOOGLE_TTS_DEFAULT_ENDPOINT,
  NullTts,
  TtsError,
  TtsNotIntegratedError,
  computeTtsCacheKey,
  createTtsProvider,
  decodeBase64Audio,
  type R2BucketLike,
  type R2ObjectBodyLike,
  type R2PutOptionsLike,
} from '../index.js';

function createInMemoryR2(): {
  bucket: R2BucketLike;
  store: Map<string, { bytes: Uint8Array; contentType?: string; customMetadata?: Record<string, string> }>;
} {
  const store = new Map<
    string,
    { bytes: Uint8Array; contentType?: string; customMetadata?: Record<string, string> }
  >();
  const bucket: R2BucketLike = {
    async head(key: string) {
      const entry = store.get(key);
      if (!entry) return null;
      return {
        httpMetadata: entry.contentType ? { contentType: entry.contentType } : undefined,
      };
    },
    async get(key: string): Promise<R2ObjectBodyLike | null> {
      const entry = store.get(key);
      if (!entry) return null;
      return {
        body: entry.bytes,
        httpMetadata: entry.contentType ? { contentType: entry.contentType } : undefined,
      };
    },
    async put(key: string, value: Uint8Array | ArrayBuffer | ReadableStream<Uint8Array> | string, options?: R2PutOptionsLike) {
      let bytes: Uint8Array;
      if (value instanceof Uint8Array) {
        bytes = new Uint8Array(value);
      } else if (value instanceof ArrayBuffer) {
        bytes = new Uint8Array(value);
      } else if (typeof value === 'string') {
        bytes = new TextEncoder().encode(value);
      } else {
        const buf = await new Response(value).arrayBuffer();
        bytes = new Uint8Array(buf);
      }
      store.set(key, {
        bytes,
        contentType: options?.httpMetadata?.contentType,
        customMetadata: options?.customMetadata,
      });
    },
  };
  return { bucket, store };
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin);
}

describe('ChirpHdTts', () => {
  it('calls Google TTS REST API with X-Goog-Api-Key, stores in R2 on MISS, and returns HIT on repeat', async () => {
    const { bucket, store } = createInMemoryR2();
    const audioSample = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0x01, 0x02, 0x03]);
    const audioB64 = bytesToBase64(audioSample);

    let capturedUrl = '';
    let capturedHeaders = new Headers();
    let capturedBody: Record<string, unknown> = {};
    let fetchCount = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      fetchCount += 1;
      capturedUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      capturedHeaders = new Headers(init?.headers);
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ audioContent: audioB64 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const tts = new ChirpHdTts({
      apiKey: 'fake-google-tts-key',
      cacheBucket: bucket,
      templateVersion: '1.0.0-mr',
      fetchImpl: mockFetch,
    });

    const text = 'ही गोळी तुम्ही कधी घ्याल?';
    const voice = 'mr-IN-Chirp3-HD-Kore';
    const expectedKey = await computeTtsCacheKey({
      voice,
      templateVersion: '1.0.0-mr',
      encoding: 'MP3',
      text,
    });

    const first = await tts.synthesize(text, voice);
    expect(fetchCount).toBe(1);
    expect(capturedUrl).toBe(GOOGLE_TTS_DEFAULT_ENDPOINT);
    expect(capturedHeaders.get('X-Goog-Api-Key')).toBe('fake-google-tts-key');
    expect(capturedBody).toEqual({
      input: { text },
      voice: { languageCode: 'mr-IN', name: voice },
      audioConfig: { audioEncoding: 'MP3' },
    });
    expect(first).toEqual({
      audioUrl: `/v1/tts/audio/${expectedKey}`,
      cached: false,
      voice,
      contentType: 'audio/mpeg',
      cacheKey: expectedKey,
    });
    expect(Array.from(store.get(expectedKey)?.bytes ?? [])).toEqual(Array.from(audioSample));
    expect(store.get(expectedKey)?.contentType).toBe('audio/mpeg');

    const second = await tts.synthesize(text, voice);
    expect(fetchCount).toBe(1);
    expect(second).toEqual({
      audioUrl: `/v1/tts/audio/${expectedKey}`,
      cached: true,
      voice,
      contentType: 'audio/mpeg',
      cacheKey: expectedKey,
    });
  });

  it('supports OGG_OPUS and LINEAR16 encoding overrides', async () => {
    const { bucket } = createInMemoryR2();
    const b64 = bytesToBase64(new Uint8Array([1, 2, 3, 4]));
    const tts = new ChirpHdTts({
      apiKey: 'key',
      cacheBucket: bucket,
      fetchImpl: async () => new Response(JSON.stringify({ audioContent: b64 }), { status: 200 }),
    });

    const ogg = await tts.synthesize('Take after food.', {
      languageCode: 'en-IN',
      voice: 'en-IN-Chirp3-HD-Achird',
      encoding: 'OGG_OPUS',
    });
    expect(ogg.cacheKey.endsWith('.ogg')).toBe(true);
    expect(ogg.contentType).toBe('audio/ogg');

    const wav = await tts.synthesize('Take after food.', {
      languageCode: 'en-IN',
      voice: 'en-IN-Chirp3-HD-Achird',
      encoding: 'LINEAR16',
    });
    expect(wav.cacheKey.endsWith('.wav')).toBe(true);
    expect(wav.contentType).toBe('audio/wav');
  });

  it('coalesces concurrent misses for the same cache key into a single upstream call', async () => {
    const { bucket } = createInMemoryR2();
    const b64 = bytesToBase64(new Uint8Array([9, 8, 7, 6]));
    let fetchCount = 0;

    const mockFetch: typeof fetch = async () => {
      fetchCount += 1;
      await new Promise((r) => setTimeout(r, 20));
      return new Response(JSON.stringify({ audioContent: b64 }), { status: 200 });
    };

    // Simulate separate worker requests creating separate ChirpHdTts instances sharing one R2Bucket binding.
    const tts1 = new ChirpHdTts({ apiKey: 'k', cacheBucket: bucket, fetchImpl: mockFetch });
    const tts2 = new ChirpHdTts({ apiKey: 'k', cacheBucket: bucket, fetchImpl: mockFetch });
    const tts3 = new ChirpHdTts({ apiKey: 'k', cacheBucket: bucket, fetchImpl: mockFetch });

    const results = await Promise.all([
      tts1.synthesize('सकाळी जेवणानंतर घ्या.', 'mr-IN-Chirp3-HD-Kore'),
      tts2.synthesize('सकाळी जेवणानंतर घ्या.', 'mr-IN-Chirp3-HD-Kore'),
      tts3.synthesize('सकाळी जेवणानंतर घ्या.', 'mr-IN-Chirp3-HD-Kore'),
    ]);

    expect(fetchCount).toBe(1);
    expect(results[0]!.cacheKey).toBe(results[1]!.cacheKey);
    expect(results[1]!.cacheKey).toBe(results[2]!.cacheKey);
  });

  it('decodes multi-chunk base64 audio cleanly within the 10ms Worker CPU budget', () => {
    const payload = new Uint8Array(64 * 1024);
    for (let i = 0; i < payload.length; i += 1) {
      payload[i] = i % 251;
    }
    const b64 = bytesToBase64(payload);

    const t0 = performance.now();
    const decoded = decodeBase64Audio(b64);
    const elapsedMs = performance.now() - t0;

    expect(decoded.byteLength).toBe(payload.byteLength);
    expect(decoded[0]).toBe(0);
    expect(decoded[65535]).toBe(65535 % 251);
    expect(elapsedMs).toBeLessThan(10);
  });

  it('maps missing key to 503, 429 to TTS_QUOTA (0 retries), 4xx to 502 (0 retries), and 5xx/network to 1 retry with redacted upstream body', async () => {
    const noKey = new ChirpHdTts({ apiKey: '' });
    await expect(noKey.synthesize('नमस्कार')).rejects.toMatchObject({
      code: 'TTS_NOT_CONFIGURED',
      status: 503,
    });

    // 429 -> 0 retries, TTS_QUOTA, secret body redacted
    let calls429 = 0;
    const tts429 = new ChirpHdTts({
      apiKey: 'k',
      fetchImpl: async () => {
        calls429 += 1;
        return new Response('SECRET_UPSTREAM_QUOTA_STACKTRACE', {
          status: 429,
          headers: { 'Retry-After': '17' },
        });
      },
    });
    try {
      await tts429.synthesize('नमस्कार');
      expect.unreachable('should throw');
    } catch (err) {
      expect(err).toBeInstanceOf(TtsError);
      expect((err as TtsError).code).toBe('TTS_QUOTA');
      expect((err as TtsError).status).toBe(429);
      expect((err as TtsError).retryAfterSec).toBe(17);
      expect((err as TtsError).message).not.toContain('SECRET_UPSTREAM_QUOTA_STACKTRACE');
    }
    expect(calls429).toBe(1);

    // 403 -> 0 retries, 502 TTS_UPSTREAM_ERROR, body redacted
    let calls403 = 0;
    const tts403 = new ChirpHdTts({
      apiKey: 'k',
      fetchImpl: async () => {
        calls403 += 1;
        return new Response('SENSITIVE_API_KEY_REJECTED_BODY', { status: 403 });
      },
    });
    try {
      await tts403.synthesize('नमस्कार');
      expect.unreachable('should throw');
    } catch (err) {
      expect(err).toBeInstanceOf(TtsError);
      expect((err as TtsError).code).toBe('TTS_UPSTREAM_ERROR');
      expect((err as TtsError).status).toBe(502);
      expect((err as TtsError).message).not.toContain('SENSITIVE_API_KEY_REJECTED_BODY');
    }
    expect(calls403).toBe(1);

    // 500 -> 1 jittered retry recovers on 2nd attempt
    let calls500Recover = 0;
    const ttsRecover = new ChirpHdTts({
      apiKey: 'k',
      retryBaseDelayMs: 1,
      retryJitterMs: 1,
      fetchImpl: async () => {
        calls500Recover += 1;
        if (calls500Recover === 1) {
          return new Response('transient 500', { status: 500 });
        }
        return new Response(JSON.stringify({ audioContent: bytesToBase64(new Uint8Array([1, 2])) }), {
          status: 200,
        });
      },
    });
    const recovered = await ttsRecover.synthesize('नमस्कार');
    expect(calls500Recover).toBe(2);
    expect(recovered.cached).toBe(false);

    // 503 x2 -> fails with 502 TTS_UPSTREAM_ERROR after 1 retry
    let calls503 = 0;
    const tts503 = new ChirpHdTts({
      apiKey: 'k',
      retryBaseDelayMs: 1,
      retryJitterMs: 1,
      fetchImpl: async () => {
        calls503 += 1;
        return new Response('INTERNAL_UPSTREAM_TRACE_DO_NOT_LEAK', { status: 503 });
      },
    });
    try {
      await tts503.synthesize('नमस्कार');
      expect.unreachable('should throw');
    } catch (err) {
      expect((err as TtsError).code).toBe('TTS_UPSTREAM_ERROR');
      expect((err as TtsError).status).toBe(502);
      expect((err as TtsError).message).not.toContain('INTERNAL_UPSTREAM_TRACE_DO_NOT_LEAK');
    }
    expect(calls503).toBe(2);

    // Timeout / AbortError -> 1 retry -> 502 TTS_UPSTREAM_ERROR
    let callsTimeout = 0;
    const ttsTimeout = new ChirpHdTts({
      apiKey: 'k',
      timeoutMs: 10,
      retryBaseDelayMs: 1,
      retryJitterMs: 1,
      fetchImpl: (_input, init) => {
        callsTimeout += 1;
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      },
    });
    await expect(ttsTimeout.synthesize('नमस्कार')).rejects.toMatchObject({
      code: 'TTS_UPSTREAM_ERROR',
      status: 502,
    });
    expect(callsTimeout).toBe(2);
  });

  it('selects NullTts vs ChirpHdTts in createTtsProvider and has zero Google SDK dependencies', () => {
    expect(createTtsProvider({ TTS_ENABLED: 'false' })).toBeInstanceOf(NullTts);
    expect(() => createTtsProvider({ TTS_ENABLED: 'true' })).toThrow(TtsNotIntegratedError);

    const enabled = createTtsProvider({
      TTS_ENABLED: 'true',
      GOOGLE_TTS_API_KEY: 'test-key',
      TTS_VOICE_MR: 'mr-IN-Chirp3-HD-Kore',
    });
    expect(enabled).toBeInstanceOf(ChirpHdTts);
    expect(enabled.providerName).toBe('chirp-hd');

    const pkgPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const deps = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];
    expect(deps.filter((d) => /google/i.test(d))).toEqual([]);
  });

  it('sanitizes SSML tags, splits >5000-byte text into chunks sequentially, and rejects implausible short audio before R2 caching', async () => {
    const { bucket, store } = createInMemoryR2();
    const sentTexts: string[] = [];
    const validChunk = new Uint8Array(600).fill(0xaa);
    const tts = new ChirpHdTts({
      apiKey: 'k',
      cacheBucket: bucket,
      fetchImpl: async (_url, init) => {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { input?: { text?: string } };
        sentTexts.push(parsed.input?.text ?? '');
        return new Response(JSON.stringify({ audioContent: bytesToBase64(validChunk) }), { status: 200 });
      },
    });

    const longSentence = 'नमस्कार तुमचा त्रास आणि औषधांची माहिती डॉक्टर व तुम्हाला समजण्यासाठी वापरली जाईल. ';
    const oversized = `<speak>${longSentence.repeat(30)}</speak>`;
    const res = await tts.synthesize(oversized, { languageCode: 'mr-IN' });
    expect(res.cached).toBe(false);
    expect(sentTexts.length).toBeGreaterThan(1);
    expect(sentTexts.every((s) => !s.includes('<speak>') && new TextEncoder().encode(s).byteLength <= 4_500)).toBe(true);
    expect(store.get(res.cacheKey)?.bytes.byteLength).toBe(sentTexts.length * validChunk.byteLength);

    // Implausibly short (<512B) audio for >40 grapheme sentence must fail & NOT poison R2
    const tinyStore = createInMemoryR2();
    const tinyTts = new ChirpHdTts({
      apiKey: 'k',
      cacheBucket: tinyStore.bucket,
      fetchImpl: async () =>
        new Response(JSON.stringify({ audioContent: bytesToBase64(new Uint8Array([1, 2, 3, 4])) }), {
          status: 200,
        }),
    });
    const longConsent =
      'नमस्कार, तुमचा त्रास आणि औषधांची माहिती डॉक्टर आणि तुम्हाला समजण्यासाठी तुमचा आवाज फक्त आत्तापुरता वापरला जाईल, आवाज कुठेही साठवला जाणार नाही.';
    await expect(tinyTts.synthesize(longConsent, { languageCode: 'mr-IN' })).rejects.toMatchObject({
      code: 'TTS_UPSTREAM_ERROR',
      status: 502,
    });
    expect(tinyStore.store.size).toBe(0);
  });
});
