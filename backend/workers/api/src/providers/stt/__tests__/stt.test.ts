// purpose: Comprehensive Vitest suite for MU-1..MU-10 WAV validation, keywords, normalization, MockStt, and MetaMuseStt.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { DRUG_DICTIONARY } from '@vani/parser';
import {
  buildDeterministicLargeFixtureStream,
  buildDeterministicWavBytes,
  buildWavHeader,
  makeStreamFromBytes,
  type FixtureExpectation,
} from '../../../../../../../tests/fixtures/wav/stream-builder.js';
import utterancesJson from '../../../../../../../tests/fixtures/utterances.json' with { type: 'json' };
import {
  MAX_MUSE_KEYWORDS,
  META_MUSE_DEFAULT_ENDPOINT,
  MetaMuseStt,
  MockStt,
  SttError,
  buildKeywords,
  createSttProvider,
  isSttError,
  normalizeTranscript,
  parseSttLanguages,
  validateWavStream,
} from '../index.js';

const CURRENT_DIR = dirname(fileURLToPath(import.meta.url));
const WAV_FIXTURES_DIR = resolve(CURRENT_DIR, '../../../../../../../tests/fixtures/wav');
const expectedManifest = JSON.parse(
  readFileSync(resolve(WAV_FIXTURES_DIR, 'expected.json'), 'utf8')
) as { version: number; fixtures: FixtureExpectation[] };

function installBufferTraps(target: object): {
  arrayBufferTrap: ReturnType<typeof vi.fn>;
  textTrap: ReturnType<typeof vi.fn>;
  blobTrap: ReturnType<typeof vi.fn>;
} {
  const arrayBufferTrap = vi.fn(() => {
    throw new Error('arrayBuffer() must never be called on streaming audio');
  });
  const textTrap = vi.fn(() => {
    throw new Error('text() must never be called on streaming audio');
  });
  const blobTrap = vi.fn(() => {
    throw new Error('blob() must never be called on streaming audio');
  });
  Object.defineProperty(target, 'arrayBuffer', { value: arrayBufferTrap, configurable: true });
  Object.defineProperty(target, 'text', { value: textTrap, configurable: true });
  Object.defineProperty(target, 'blob', { value: blobTrap, configurable: true });
  return { arrayBufferTrap, textTrap, blobTrap };
}

function openFixtureStream(
  fixture: FixtureExpectation,
  chunkSize = 65_536
): { stream: ReadableStream<Uint8Array>; contentLength: number } {
  if (fixture.storage === 'file') {
    const fileBytes = readFileSync(resolve(WAV_FIXTURES_DIR, fixture.fileName!));
    return {
      stream: makeStreamFromBytes(new Uint8Array(fileBytes), chunkSize),
      contentLength: fileBytes.byteLength,
    };
  }
  return buildDeterministicLargeFixtureStream(
    fixture.name as '11-minutes' | '31-MB-boundary',
    chunkSize
  );
}

async function drainReadableStream(stream: ReadableStream<Uint8Array>): Promise<{
  totalBytes: number;
  headText: string;
}> {
  const reader = stream.getReader();
  const headChunks: Uint8Array[] = [];
  let headBytes = 0;
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      totalBytes += value.byteLength;
      if (headBytes < 2048) {
        const take = value.subarray(0, Math.min(value.byteLength, 2048 - headBytes));
        headChunks.push(take);
        headBytes += take.byteLength;
      }
    }
  }

  const headBuf = new Uint8Array(headBytes);
  let offset = 0;
  for (const c of headChunks) {
    headBuf.set(c, offset);
    offset += c.byteLength;
  }
  return {
    totalBytes,
    headText: new TextDecoder().decode(headBuf),
  };
}

describe('WAV Fixtures Matrix (MU-1..MU-3) through MockStt & MetaMuseStt', () => {
  it('loads all 13 deterministic fixtures from expected.json', () => {
    expect(expectedManifest.fixtures.length).toBe(13);
  });

  for (const fixture of expectedManifest.fixtures) {
    it(`[MockStt] handles fixture "${fixture.name}" (${fixture.expectedStatus}) without buffering`, async () => {
      const { stream, contentLength } = openFixtureStream(fixture, 1024);
      const traps = installBufferTraps(stream);
      const req = new Request('https://vani.local/v1/sessions/s1/stt', {
        method: 'POST',
        headers: { 'Content-Type': 'audio/wav', 'Content-Length': String(contentLength) },
        body: stream,
        duplex: 'half',
      } as RequestInit & { duplex: 'half' });
      const reqTraps = installBufferTraps(req);

      const mockStt = new MockStt();

      if (fixture.expectedStatus === 200) {
        const result = await mockStt.transcribe({
          audio: req.body as ReadableStream<Uint8Array>,
          contentLength: Number(req.headers.get('Content-Length')),
          mockUtteranceKey: 'intake_fever',
        });
        expect(result.provider).toBe('mock');
        expect(result.sampleRate).toBe(fixture.expectedSampleRate);
        expect(result.durationSec).toBe(fixture.expectedDurationSec);
        expect(result.channels).toBe(1);
        expect(result.bitsPerSample).toBe(16);
        expect(result.turns.length).toBeGreaterThan(0);
      } else {
        let caught: unknown;
        try {
          await mockStt.transcribe({
            audio: req.body as ReadableStream<Uint8Array>,
            contentLength: Number(req.headers.get('Content-Length')),
          });
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(SttError);
        const sttErr = caught as SttError;
        expect(sttErr.code).toBe(fixture.expectedCode);
        expect(sttErr.status).toBe(fixture.expectedStatus);
        if (fixture.expectedReason) {
          expect(sttErr.reason).toBe(fixture.expectedReason);
        }
      }

      expect(traps.arrayBufferTrap).not.toHaveBeenCalled();
      expect(traps.textTrap).not.toHaveBeenCalled();
      expect(traps.blobTrap).not.toHaveBeenCalled();
      expect(reqTraps.arrayBufferTrap).not.toHaveBeenCalled();
      expect(reqTraps.textTrap).not.toHaveBeenCalled();
      expect(reqTraps.blobTrap).not.toHaveBeenCalled();
    });

    it(`[MetaMuseStt] handles fixture "${fixture.name}" (${fixture.expectedStatus}) with streaming fetch`, async () => {
      const { stream, contentLength } = openFixtureStream(fixture, 65_536);
      const traps = installBufferTraps(stream);
      let fetchCalled = false;
      let streamedTotal = 0;

      const fakeFetch: typeof fetch = async (_input, init) => {
        fetchCalled = true;
        expect(init?.body).toBeInstanceOf(ReadableStream);
        const drained = await drainReadableStream(init!.body as ReadableStream<Uint8Array>);
        streamedTotal = drained.totalBytes;
        expect(drained.headText).toContain('muse-voice-transcribe-1.0');
        return new Response(
          JSON.stringify({
            text: 'मला २ दिवसांपासून ताप आहे.',
            detectedLanguage: 'Marathi',
            turns: [{ startMs: 0, endMs: 1200, text: 'मला २ दिवसांपासून ताप आहे.', speaker: null }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      };

      const museStt = new MetaMuseStt({
        apiKey: 'test-meta-key',
        dictionary: DRUG_DICTIONARY,
        fetchImpl: fakeFetch,
      });

      if (fixture.expectedStatus === 200) {
        const result = await museStt.transcribe({
          audio: stream,
          contentLength,
          purpose: 'intake',
        });
        expect(fetchCalled).toBe(true);
        expect(streamedTotal).toBeGreaterThan(contentLength);
        expect(result.provider).toBe('meta-muse');
        expect(result.sampleRate).toBe(fixture.expectedSampleRate);
        expect(result.durationSec).toBe(fixture.expectedDurationSec);
        expect(result.text).toBe('मला २ दिवसांपासून ताप आहे.');
        expect(result.normalizedText).toBe('मला 2 दिवसांपासून ताप आहे.');
        expect(result.detectedLanguage).toBe('Marathi');
      } else {
        let caught: unknown;
        try {
          await museStt.transcribe({
            audio: stream,
            contentLength,
            purpose: 'intake',
          });
        } catch (err) {
          caught = err;
        }
        expect(fetchCalled).toBe(false);
        expect(caught).toBeInstanceOf(SttError);
        const sttErr = caught as SttError;
        expect(sttErr.code).toBe(fixture.expectedCode);
        expect(sttErr.status).toBe(fixture.expectedStatus);
        if (fixture.expectedReason) {
          expect(sttErr.reason).toBe(fixture.expectedReason);
        }
      }

      expect(traps.arrayBufferTrap).not.toHaveBeenCalled();
      expect(traps.textTrap).not.toHaveBeenCalled();
      expect(traps.blobTrap).not.toHaveBeenCalled();
    });
  }
});

describe('WAV validator edge cases (MU-1..MU-3)', () => {
  it('enforces maxAudioSeconds cap and required Content-Length', async () => {
    const validBytes = buildDeterministicWavBytes('valid-16k-mono-pcm16');

    await expect(
      validateWavStream(makeStreamFromBytes(validBytes), { contentLength: null })
    ).rejects.toMatchObject({ code: 'STT_BAD_AUDIO', status: 400, reason: 'container' });

    await expect(
      validateWavStream(makeStreamFromBytes(validBytes), {
        contentLength: validBytes.byteLength,
        maxAudioSeconds: 0.25,
      })
    ).rejects.toMatchObject({ code: 'STT_TOO_LONG', status: 413 });
  });

  it('reconstructs full stream when WAV header arrives in tiny 10-byte chunks', async () => {
    const validBytes = buildDeterministicWavBytes('valid-with-LIST-chunk');
    const validated = await validateWavStream(makeStreamFromBytes(validBytes, 10), {
      contentLength: validBytes.byteLength,
    });
    expect(validated.meta.sampleRate).toBe(16_000);
    const drained = await drainReadableStream(validated.stream);
    expect(drained.totalBytes).toBe(validBytes.byteLength);
  });

  it('rejects WAV whose metadata chunks push data beyond 4 KB peek limit', async () => {
    const hugeJunk = new Uint8Array(4500);
    const header = buildWavHeader({
      sampleRate: 16_000,
      channels: 1,
      bitsPerSample: 16,
      audioFormat: 1,
      dataSize: 1600,
      junkChunkBeforeDataBytes: hugeJunk,
    });
    const full = new Uint8Array(header.byteLength + 1600);
    full.set(header, 0);

    await expect(
      validateWavStream(makeStreamFromBytes(full, 512), { contentLength: full.byteLength })
    ).rejects.toMatchObject({ code: 'STT_BAD_AUDIO', status: 400, reason: 'container' });
  });

  it('rejects Content-Length = 33_554_433 (1 byte over 32 MB) with 413 STT_TOO_LONG in MockStt and MetaMuseStt without calling fetch', async () => {
    const OVER_32_MB_BYTES = 33_554_433;
    const validBytes = buildDeterministicWavBytes('valid-16k-mono-pcm16');

    const mockStt = new MockStt();
    let mockErr: unknown;
    try {
      await mockStt.transcribe({
        audio: makeStreamFromBytes(validBytes),
        contentLength: OVER_32_MB_BYTES,
      });
    } catch (err) {
      mockErr = err;
    }
    expect(isSttError(mockErr)).toBe(true);
    expect(mockErr).toMatchObject({ code: 'STT_TOO_LONG', status: 413 });

    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ text: 'ok' }), { status: 200 }));
    const museStt = new MetaMuseStt({ apiKey: 'test-meta-key', fetchImpl: fetchSpy });
    let museErr: unknown;
    try {
      await museStt.transcribe({
        audio: makeStreamFromBytes(validBytes),
        contentLength: OVER_32_MB_BYTES,
      });
    } catch (err) {
      museErr = err;
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(isSttError(museErr)).toBe(true);
    expect(museErr).toMatchObject({ code: 'STT_TOO_LONG', status: 413 });
  });
});

describe('MetaMuseStt retries, timeouts, auth & rate-limit mapping (MU-4..MU-7)', () => {
  it('throws STT_NOT_CONFIGURED (503) when META_API_KEY is missing', async () => {
    const stt = new MetaMuseStt({ apiKey: '' });
    const bytes = buildDeterministicWavBytes('valid-16k-mono-pcm16');
    await expect(
      stt.transcribe({ audio: makeStreamFromBytes(bytes), contentLength: bytes.byteLength })
    ).rejects.toMatchObject({ code: 'STT_NOT_CONFIGURED', status: 503 });
  });

  it('maps 401/403 to STT_UNAUTHORIZED (502) with zero retries', async () => {
    const bytes = buildDeterministicWavBytes('valid-16k-mono-pcm16');
    const fetchSpy = vi.fn(async () => new Response('secret upstream body', { status: 401 }));
    const stt = new MetaMuseStt({ apiKey: 'k', fetchImpl: fetchSpy });

    let caught: unknown;
    try {
      await stt.transcribe({ audio: makeStreamFromBytes(bytes), contentLength: bytes.byteLength });
    } catch (err) {
      caught = err;
    }

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(caught).toMatchObject({ code: 'STT_UNAUTHORIZED', status: 502 });
    expect((caught as Error).message).not.toContain('secret upstream body');
  });

  it('maps 429 to STT_RATE_LIMITED (429), preserves Retry-After, and does not retry', async () => {
    const bytes = buildDeterministicWavBytes('valid-16k-mono-pcm16');
    const fetchSpy = vi.fn(
      async () =>
        new Response('slow down', {
          status: 429,
          headers: { 'Retry-After': '42' },
        })
    );
    const stt = new MetaMuseStt({ apiKey: 'k', fetchImpl: fetchSpy });

    await expect(
      stt.transcribe({ audio: makeStreamFromBytes(bytes), contentLength: bytes.byteLength })
    ).rejects.toMatchObject({
      code: 'STT_RATE_LIMITED',
      status: 429,
      retryAfterSec: 42,
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('performs 1 jittered retry on 5xx and network error, replaying the full WAV stream', async () => {
    const bytes = buildDeterministicWavBytes('valid-16k-mono-pcm16');
    const seenSizes: number[] = [];

    let callCount = 0;
    const fetch5xx: typeof fetch = async (_input, init) => {
      callCount++;
      const drained = await drainReadableStream(init!.body as ReadableStream<Uint8Array>);
      seenSizes.push(drained.totalBytes);
      if (callCount === 1) {
        return new Response('upstream oops secret', { status: 503 });
      }
      return new Response(JSON.stringify({ text: 'सकाळी आणि रात्री' }), { status: 200 });
    };

    const stt5xx = new MetaMuseStt({
      apiKey: 'k',
      retryBaseDelayMs: 1,
      retryJitterMs: 2,
      fetchImpl: fetch5xx,
    });
    const res1 = await stt5xx.transcribe({
      audio: makeStreamFromBytes(bytes, 512),
      contentLength: bytes.byteLength,
    });
    expect(callCount).toBe(2);
    expect(seenSizes[0]).toBe(seenSizes[1]);
    expect(res1.text).toBe('सकाळी आणि रात्री');

    let netCalls = 0;
    const fetchNet: typeof fetch = async (_input, init) => {
      netCalls++;
      await drainReadableStream(init!.body as ReadableStream<Uint8Array>);
      if (netCalls === 1) {
        throw new TypeError('network reset');
      }
      return new Response(JSON.stringify({ transcript: 'जेवणानंतर' }), { status: 200 });
    };

    const sttNet = new MetaMuseStt({
      apiKey: 'k',
      retryBaseDelayMs: 1,
      retryJitterMs: 2,
      fetchImpl: fetchNet,
    });
    const res2 = await sttNet.transcribe({
      audio: makeStreamFromBytes(bytes, 512),
      contentLength: bytes.byteLength,
    });
    expect(netCalls).toBe(2);
    expect(res2.text).toBe('जेवणानंतर');
  });

  it('never leaks upstream body on repeated 500 and honors AbortController timeout', async () => {
    const bytes = buildDeterministicWavBytes('valid-16k-mono-pcm16');
    const stt500 = new MetaMuseStt({
      apiKey: 'super-secret-key',
      retryBaseDelayMs: 1,
      retryJitterMs: 1,
      fetchImpl: async () => new Response('sensitive-internal-stack-trace', { status: 500 }),
    });

    let err500: unknown;
    try {
      await stt500.transcribe({
        audio: makeStreamFromBytes(bytes),
        contentLength: bytes.byteLength,
      });
    } catch (err) {
      err500 = err;
    }
    expect(err500).toMatchObject({ code: 'STT_UPSTREAM_ERROR', status: 502 });
    expect((err500 as Error).message).not.toContain('sensitive-internal-stack-trace');
    expect((err500 as Error).message).not.toContain('super-secret-key');

    const sttTimeout = new MetaMuseStt({
      apiKey: 'k',
      timeoutMs: 25,
      fetchImpl: (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('Aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        }),
    });

    await expect(
      sttTimeout.transcribe({
        audio: makeStreamFromBytes(bytes),
        contentLength: bytes.byteLength,
      })
    ).rejects.toMatchObject({ code: 'STT_UPSTREAM_ERROR', status: 502 });
  });

  it('sends STT_LANGUAGES and deterministic keywords in multipart request JSON', async () => {
    const bytes = buildDeterministicWavBytes('valid-24k-mono-pcm16');
    let requestPart = '';

    const stt = new MetaMuseStt({
      apiKey: 'k',
      defaultLanguageBias: parseSttLanguages('Marathi,Hindi,English'),
      dictionary: DRUG_DICTIONARY,
      fetchImpl: async (url, init) => {
        expect(url).toBe(META_MUSE_DEFAULT_ENDPOINT);
        const drained = await drainReadableStream(init!.body as ReadableStream<Uint8Array>);
        requestPart = drained.headText;
        return new Response(JSON.stringify({ text: 'पॅरासिटामॉल' }), { status: 200 });
      },
    });

    await stt.transcribe({
      audio: makeStreamFromBytes(bytes),
      contentLength: bytes.byteLength,
      purpose: 'teachback',
    });

    expect(requestPart).toContain('"languageBias":["Marathi","Hindi","English"]');
    expect(requestPart).toContain('"keywords":[');
    expect(requestPart).toContain('जेवणानंतर');
  });
});

describe('Keywords (MU-5), Normalization (MU-10), MockStt utterances & Factory', () => {
  it('buildKeywords is deterministic across shuffled dictionaries and capped at MAX_MUSE_KEYWORDS', () => {
    const reversed = [...DRUG_DICTIONARY].reverse();
    const k1 = buildKeywords(DRUG_DICTIONARY, 'intake');
    const k2 = buildKeywords(reversed, 'intake');
    const kTeachback = buildKeywords(DRUG_DICTIONARY, 'teachback');

    expect(k1).toEqual(k2);
    expect(k1.length).toBeLessThanOrEqual(MAX_MUSE_KEYWORDS);
    expect(kTeachback.length).toBeLessThanOrEqual(MAX_MUSE_KEYWORDS);
    // Contains Latin drug, Devanagari drug, and Marathi time/food word
    expect(k1.some((w) => /^[A-Za-z]/.test(w))).toBe(true);
    expect(k1.some((w) => /[\u0900-\u097F]/.test(w))).toBe(true);
    expect(kTeachback).toContain('सकाळी');
    expect(kTeachback).toContain('जेवणानंतर');
  });

  it('normalizes NFC, strips zero-width chars, maps Devanagari digits, and preserves raw text/turns', () => {
    const res = normalizeTranscript({
      text: 'मला\u200B २\u200D दिवसांपासून   e\u0301 ताप आहे.',
      detectedLanguage: 'Marathi',
      turns: [{ startMs: 10, endMs: 1200, text: 'मला २ दिवसांपासून ताप आहे.', speaker: '0' }],
    });

    expect(res.text).toBe('मला\u200B २\u200D दिवसांपासून   e\u0301 ताप आहे.');
    expect(res.normalizedText).toBe('मला 2 दिवसांपासून \u00e9 ताप आहे.');
    expect(res.detectedLanguage).toBe('Marathi');
    expect(res.turns).toEqual([
      { startMs: 10, endMs: 1200, text: 'मला २ दिवसांपासून ताप आहे.', speaker: '0' },
    ]);
  });

  it('MockStt resolves all utterances.json keys plus mr/hi/en/mixed/Devanagari drug built-ins', async () => {
    const stt = new MockStt();
    const bytes = buildDeterministicWavBytes('valid-16k-mono-pcm16');

    for (const item of [...utterancesJson.intake, ...utterancesJson.teachback]) {
      const res = await stt.transcribe({
        audio: makeStreamFromBytes(bytes),
        contentLength: bytes.byteLength,
        mockUtteranceKey: item.mockKey,
      });
      expect(res.text).toBe(item.transcript);
    }

    const extraKeys = ['mr_plain', 'hi_plain', 'en_plain', 'mixed_mr_en', 'drug_in_devanagari'];
    for (const key of extraKeys) {
      const res = await stt.transcribe({
        audio: makeStreamFromBytes(bytes),
        contentLength: bytes.byteLength,
        mockUtteranceKey: key,
      });
      expect(res.text.length).toBeGreaterThan(0);
      expect(res.detectedLanguage).not.toBeNull();
    }
  });

  it('createSttProvider selects MockStt/MetaMuseStt from env and rejects invalid providers', () => {
    expect(createSttProvider({})).toBeInstanceOf(MockStt);
    expect(
      createSttProvider({ STT_PROVIDER: 'meta-muse', META_API_KEY: 'k', STT_LANGUAGES: 'Marathi,English' })
    ).toBeInstanceOf(MetaMuseStt);
    expect(() => createSttProvider({ STT_PROVIDER: 'google' })).toThrow(/Unsupported STT_PROVIDER/);
  });

  it('scopes keywords per session.lang, preserves Devanagari ZWJ in raw text, and concatenates all turns', async () => {
    expect(buildKeywords(DRUG_DICTIONARY, 'teachback', { lang: 'en-IN' })).toEqual([]);
    const enIntakeKw = buildKeywords(DRUG_DICTIONARY, 'intake', { lang: 'en-IN' });
    expect(enIntakeKw.some((w) => /[\u0900-\u097F]/.test(w))).toBe(false);
    expect(enIntakeKw.some((w) => /^[a-z]/i.test(w))).toBe(true);

    const zwjSample = 'मला अ\u200Dॅलर्जी आणि पुण्यार्\u200Dया डॉक्टरांची गोळी आहे.';
    const fakeFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          text: 'मला अ\u200Dॅलर्जी',
          turns: [
            { startMs: 0, endMs: 900, text: 'मला अ\u200Dॅलर्जी आणि', speaker: '0' },
            { startMs: 950, endMs: 1900, text: 'पुण्यार्\u200Dया डॉक्टरांची गोळी आहे.', speaker: '0' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    const muse = new MetaMuseStt({ apiKey: 'k', fetchImpl: fakeFetch });
    const bytes = buildDeterministicWavBytes('valid-16k-mono-pcm16');
    const out = await muse.transcribe({
      audio: makeStreamFromBytes(bytes),
      contentLength: bytes.byteLength,
      lang: 'mr-IN',
      bias: ['Marathi'],
      purpose: 'intake',
    });
    expect(out.text).toBe(zwjSample);
    expect(out.text).toContain('\u200D');
    expect(out.normalizedText).not.toContain('\u200D');
    expect(out.turns).toHaveLength(2);
  });
});
