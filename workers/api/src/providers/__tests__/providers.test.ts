// purpose: Unit and contract tests for STT, translation, and TTS provider adapters and factory.
import { describe, expect, it, vi } from 'vitest';
import {
  BUILTIN_MOCK_UTTERANCES,
  DEFAULT_MOCK_TRANSCRIPT,
  META_MUSE_DEFAULT_ENDPOINT,
  MetaMuseStt,
  MockStt,
  NullTts,
  PassthroughTranslate,
  SttUpstreamError,
  TtsNotIntegratedError,
  createProviders,
} from '../index.js';

function makePcm16WavChunk(sampleRate = 16_000, durationMs = 100): Uint8Array {
  const numSamples = Math.floor((sampleRate * durationMs) / 1000);
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);
  return new Uint8Array(buffer);
}

function makeStreamFromChunks(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  let idx = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (idx < chunks.length) {
        controller.enqueue(chunks[idx++]!);
      } else {
        controller.close();
      }
    },
  });
}

async function readStreamToBytes(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

describe('MockStt', () => {
  it('returns default Marathi transcript and cancels incoming stream without buffering', async () => {
    const stream = makeStreamFromChunks([new Uint8Array([1, 2, 3])]);
    const cancelSpy = vi.spyOn(stream, 'cancel');
    const stt = new MockStt();

    const result = await stt.transcribe({ audio: stream });

    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(result.text).toBe(DEFAULT_MOCK_TRANSCRIPT);
    expect(result.provider).toBe('mock');
    expect(result.confidence).toBeNull();
    expect(result.confidenceAvailable).toBe(false);
  });

  it('resolves mockUtteranceKey from custom utterances or built-in map with configurable latency', async () => {
    const stt = new MockStt({
      latencyMs: 15,
      utterances: { custom_key: 'मला फक्त खोकला आहे.' },
    });

    const custom = await stt.transcribe({
      audio: makeStreamFromChunks([]),
      mockUtteranceKey: 'custom_key',
    });
    expect(custom.text).toBe('मला फक्त खोकला आहे.');
    expect(custom.ms).toBeGreaterThanOrEqual(10);

    const builtin = await stt.transcribe({
      audio: makeStreamFromChunks([]),
      mockUtteranceKey: 'teachback_morning_night_after',
    });
    expect(builtin.text).toBe(BUILTIN_MOCK_UTTERANCES.teachback_morning_night_after);
  });
});

describe('MetaMuseStt', () => {
  it('streams audio ReadableStream directly into multipart/form-data without calling arrayBuffer', async () => {
    const wavChunk1 = makePcm16WavChunk(16_000, 50);
    const wavChunk2 = new Uint8Array([9, 8, 7, 6]);
    const inputStream = makeStreamFromChunks([wavChunk1, wavChunk2]);

    const arrayBufferTrap = vi.fn(() => {
      throw new Error('arrayBuffer must not be called');
    });
    Object.defineProperty(inputStream, 'arrayBuffer', { value: arrayBufferTrap });

    let capturedUrl = '';
    let capturedHeaders = new Headers();
    let capturedBodyText = '';
    let capturedBytes: Uint8Array = new Uint8Array(0);
    let bodyWasReadableStream = false;

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      capturedHeaders = new Headers(init?.headers);
      bodyWasReadableStream = init?.body instanceof ReadableStream;
      if (init?.body instanceof ReadableStream) {
        expect((init.body as unknown as { arrayBuffer?: unknown }).arrayBuffer).toBeUndefined();
        capturedBytes = await readStreamToBytes(init.body);
        capturedBodyText = new TextDecoder().decode(capturedBytes);
      }
      return new Response(JSON.stringify({ text: 'सकाळी आणि रात्री जेवणानंतर' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const stt = new MetaMuseStt({
      apiKey: 'test-meta-key',
      fetchImpl: mockFetch,
    });

    const result = await stt.transcribe({
      audio: inputStream,
      bias: ['Marathi', 'Paracetamol'],
    });

    expect(arrayBufferTrap).not.toHaveBeenCalled();
    expect(bodyWasReadableStream).toBe(true);
    expect(capturedUrl).toBe(META_MUSE_DEFAULT_ENDPOINT);
    expect(capturedHeaders.get('Authorization')).toBe('Bearer test-meta-key');
    expect(capturedHeaders.get('Accept')).toBe('application/json');

    const contentType = capturedHeaders.get('Content-Type') ?? '';
    expect(contentType.startsWith('multipart/form-data; boundary=')).toBe(true);
    const boundary = contentType.split('boundary=')[1]!;

    expect(capturedBodyText).toContain(`--${boundary}\r\n`);
    expect(capturedBodyText).toContain('name="request"; filename="request.json"');
    expect(capturedBodyText).toContain('Content-Type: application/json');
    expect(capturedBodyText).toContain(
      JSON.stringify({
        model: 'muse-voice-transcribe-1.0',
        audioEncoding: 'WAV',
        mode: 'PUSH_TO_TALK',
        languageBias: ['Marathi', 'Paracetamol'],
      })
    );
    expect(capturedBodyText).toContain('name="audio"; filename="recording.wav"');
    expect(capturedBodyText).toContain('Content-Type: audio/wav');
    expect(capturedBodyText).toContain(`\r\n--${boundary}--\r\n`);

    // Verify raw audio tail bytes streamed intact
    const expectedTail = new Uint8Array([9, 8, 7, 6]);
    const epilogueMarker = new TextEncoder().encode(`\r\n--${boundary}--\r\n`);
    const tailSlice = capturedBytes.slice(
      capturedBytes.length - epilogueMarker.length - expectedTail.length,
      capturedBytes.length - epilogueMarker.length
    );
    expect(Array.from(tailSlice)).toEqual(Array.from(expectedTail));

    expect(result).toMatchObject({
      text: 'सकाळी आणि रात्री जेवणानंतर',
      provider: 'meta-muse',
      confidence: null,
      confidenceAvailable: false,
    });
  });

  it('extracts transcript from transcript and turns response shapes', async () => {
    const sttTranscript = new MetaMuseStt({
      apiKey: 'k',
      fetchImpl: async () =>
        new Response(JSON.stringify({ transcript: 'दोन दिवस ताप' }), { status: 200 }),
    });
    const res1 = await sttTranscript.transcribe({ audio: makeStreamFromChunks([new Uint8Array([1])]) });
    expect(res1.text).toBe('दोन दिवस ताप');

    const sttTurns = new MetaMuseStt({
      apiKey: 'k',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            turns: [{ text: 'सकाळी' }, { text: 'रात्री जेवणानंतर' }],
          }),
          { status: 200 }
        ),
    });
    const res2 = await sttTurns.transcribe({ audio: makeStreamFromChunks([new Uint8Array([1])]) });
    expect(res2.text).toBe('सकाळी रात्री जेवणानंतर');
  });

  it('maps non-OK HTTP, network errors, invalid JSON, and empty transcripts to SttUpstreamError', async () => {
    const errBodyStream = makeStreamFromChunks([new TextEncoder().encode('rate limited')]);
    const errCancelSpy = vi.spyOn(errBodyStream, 'cancel');
    const httpErrStt = new MetaMuseStt({
      apiKey: 'k',
      fetchImpl: async () => new Response(errBodyStream, { status: 429 }),
    });
    await expect(
      httpErrStt.transcribe({ audio: makeStreamFromChunks([new Uint8Array([1])]) })
    ).rejects.toMatchObject({
      name: 'SttUpstreamError',
      code: 'STT_UPSTREAM_ERROR',
      status: 502,
      upstreamStatus: 429,
    });
    expect(errCancelSpy).toHaveBeenCalledTimes(1);

    const netErrStt = new MetaMuseStt({
      apiKey: 'k',
      fetchImpl: async () => {
        throw new TypeError('network down');
      },
    });
    await expect(
      netErrStt.transcribe({ audio: makeStreamFromChunks([new Uint8Array([1])]) })
    ).rejects.toBeInstanceOf(SttUpstreamError);

    const badJsonStt = new MetaMuseStt({
      apiKey: 'k',
      fetchImpl: async () => new Response('not-json', { status: 200 }),
    });
    await expect(
      badJsonStt.transcribe({ audio: makeStreamFromChunks([new Uint8Array([1])]) })
    ).rejects.toBeInstanceOf(SttUpstreamError);

    const emptyStt = new MetaMuseStt({
      apiKey: 'k',
      fetchImpl: async () => new Response(JSON.stringify({ text: '   ' }), { status: 200 }),
    });
    await expect(
      emptyStt.transcribe({ audio: makeStreamFromChunks([new Uint8Array([1])]) })
    ).rejects.toBeInstanceOf(SttUpstreamError);

    const missingKeyStt = new MetaMuseStt({ apiKey: '' });
    await expect(
      missingKeyStt.transcribe({ audio: makeStreamFromChunks([new Uint8Array([1])]) })
    ).rejects.toBeInstanceOf(SttUpstreamError);
  });
});

describe('PassthroughTranslate & NullTts & createProviders', () => {
  it('PassthroughTranslate returns original text with translated=false', async () => {
    const translator = new PassthroughTranslate();
    const result = await translator.translate({ text: 'मला ताप आहे.', sourceLang: 'mr', targetLang: 'en' });
    expect(result).toEqual({ text: 'मला ताप आहे.', translated: false });
  });

  it('NullTts always throws TtsNotIntegratedError (501 NOT_INTEGRATED)', async () => {
    const tts = new NullTts();
    await expect(tts.synthesize('नमस्कार')).rejects.toBeInstanceOf(TtsNotIntegratedError);
    await expect(tts.synthesize('नमस्कार')).rejects.toMatchObject({
      code: 'NOT_INTEGRATED',
      status: 501,
    });
  });

  it('createProviders selects adapters by env and rejects unsupported configs', () => {
    const defaults = createProviders({});
    expect(defaults.stt).toBeInstanceOf(MockStt);
    expect(defaults.translate).toBeInstanceOf(PassthroughTranslate);
    expect(defaults.tts).toBeInstanceOf(NullTts);

    const live = createProviders({
      STT_PROVIDER: 'meta-muse',
      TRANSLATE_PROVIDER: 'passthrough',
      TTS_ENABLED: 'false',
      META_API_KEY: 'secret',
    });
    expect(live.stt).toBeInstanceOf(MetaMuseStt);
    expect(live.translate).toBeInstanceOf(PassthroughTranslate);
    expect(live.tts).toBeInstanceOf(NullTts);

    expect(() => createProviders({ STT_PROVIDER: 'whisper' })).toThrow(/Unsupported STT_PROVIDER/);
    expect(() => createProviders({ TRANSLATE_PROVIDER: 'google' })).toThrow(
      /Unsupported TRANSLATE_PROVIDER/
    );
    expect(() => createProviders({ TTS_ENABLED: 'true' })).toThrow(/TTS_ENABLED=true/);
  });
});

const liveMetaApiKey = (
  globalThis as { process?: { env?: Record<string, string | undefined> } }
).process?.env?.META_API_KEY;

describe('MetaMuseStt live opt-in smoke', () => {
  it.skipIf(!liveMetaApiKey)('calls live Meta Muse API when META_API_KEY is set', async () => {
    const stt = new MetaMuseStt({ apiKey: liveMetaApiKey! });
    const wav = makePcm16WavChunk(16_000, 500);
    const stream = makeStreamFromChunks([wav]);
    const result = await stt.transcribe({ audio: stream, bias: ['Marathi'] });
    expect(result.provider).toBe('meta-muse');
    expect(result.confidence).toBeNull();
  });
});
