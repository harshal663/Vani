// purpose: Unit and contract tests for GeminiRefine, RefinePort factory, safety/timeout/retry/malformed-JSON/fidelity fallbacks using local mock fetch.
import { describe, expect, it, vi } from 'vitest';
import { RefineResultSchema } from '@vani/schema';
import {
  GEMINI_DEFAULT_MODEL,
  GEMINI_DEFAULT_TIMEOUT_MS,
  GeminiRefine,
  createRefineProvider,
  type GeminiFallbackEvent,
} from '../index.js';

const LONG_MARATHI_TRANSCRIPT =
  'मला ३ दिवसांपासून खूप ताप आणि डोकेदुखी आहे, मी Crocin घेतली आहे, मला Amoxicillin ची ॲलर्जी आहे, खोकला नाही. ' +
  'तसेच मला चालताना खूप थकवा येतो आणि रात्री झोप नीट लागत नाही आणि घसा थोडा खवखवतो आणि जेवण कमी जाते आहे आणि अंगात कणकण वाटते आणि सकाळी उठल्यावर डोकं जड वाटतं आणि दुपारी थंडी वाजून येते आणि पाणी प्यायल्यावर थोडं बरं वाटतं आणि घरात कोणी आजारी नाही आणि काल संध्याकाळी पण अंग गरम होते आणि संध्याकाळनंतर डोकं जास्त ठणकतं आणि आज सकाळपासून जास्त थकवा जाणवतो आहे.';

function makeValidGeminiEnvelope(candidateObj: unknown, usage = { promptTokenCount: 240, candidatesTokenCount: 95, thoughtsTokenCount: 12 }) {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          finishReason: 'STOP',
          content: {
            parts: [{ text: JSON.stringify(candidateObj) }],
          },
        },
      ],
      usageMetadata: usage,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

const VALID_LONG_CANDIDATE = {
  clean_mr: '३ दिवसांपासून ताप, डोकेदुखी आणि थकवा आहे. Crocin घेतली, Amoxicillin ची ॲलर्जी आहे, खोकला नाही.',
  fields: {
    complaint: 'ताप',
    duration_text: '३ दिवस',
    duration_days: 3,
    severity: 'तीव्र',
    associated: ['डोकेदुखी', 'थकवा'],
    negatives: ['खोकला नाही', 'घरात कोणी आजारी नाही'],
    allergies: ['Amoxicillin'],
    current_meds: ['Crocin'],
    other: null,
  },
};

describe('GeminiRefine adapter and RefinePort factory', () => {
  it('calls Gemini generateContent with x-goog-api-key, minimal thinking, JSON responseSchema, and user-last turn', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const fakeFetch: typeof fetch = vi.fn(async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return makeValidGeminiEnvelope(VALID_LONG_CANDIDATE);
    });

    const adapter = new GeminiRefine({
      apiKey: 'test-gemini-key',
      fetchImpl: fakeFetch,
      retryBaseDelayMs: 0,
    });

    const result = await adapter.refine({
      transcript: LONG_MARATHI_TRANSCRIPT,
      languageHint: 'mr',
    });

    expect(RefineResultSchema.parse(result)).toBeTruthy();
    expect(result.source).toBe('llm');
    expect(result.model).toBe(GEMINI_DEFAULT_MODEL);
    expect(result.usage).toEqual({ tokens_in: 240, tokens_out: 107 });
    expect(result.checks.pass).toBe(true);

    expect(capturedUrl).toBe(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_DEFAULT_MODEL}:generateContent`
    );
    const headers = capturedInit?.headers as Record<string, string>;
    expect(headers['x-goog-api-key']).toBe('test-gemini-key');

    const body = JSON.parse(String(capturedInit?.body)) as {
      contents: Array<{ role: string; parts: Array<{ text: string }> }>;
      generationConfig: {
        temperature: number;
        maxOutputTokens: number;
        responseMimeType: string;
        responseSchema: Record<string, unknown>;
        thinkingConfig: { thinkingLevel: string };
      };
    };
    expect(body.contents[body.contents.length - 1]?.role).toBe('user');
    expect(body.generationConfig.temperature).toBe(0);
    expect(body.generationConfig.maxOutputTokens).toBeLessThanOrEqual(512);
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(body.generationConfig.responseSchema).toBeTruthy();
    expect(body.generationConfig.thinkingConfig.thinkingLevel).toBe('minimal');
  });

  it('skips Gemini call for <=250 grapheme inputs and returns source=rules-short', async () => {
    const fakeFetch = vi.fn();
    const adapter = new GeminiRefine({
      apiKey: 'test-gemini-key',
      fetchImpl: fakeFetch as unknown as typeof fetch,
    });

    const result = await adapter.refine({
      transcript: 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे, खोकला नाही.',
    });

    expect(fakeFetch).not.toHaveBeenCalled();
    expect(result.source).toBe('rules-short');
    expect(result.checks.pass).toBe(true);
  });

  it('falls back to RulesRefine on SAFETY or MAX_TOKENS or promptFeedback block without logging raw text', async () => {
    const events: GeminiFallbackEvent[] = [];
    const responses = [
      new Response(
        JSON.stringify({ candidates: [{ finishReason: 'SAFETY' }] }),
        { status: 200 }
      ),
      new Response(
        JSON.stringify({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"clean_mr":' }] } }] }),
        { status: 200 }
      ),
      new Response(
        JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' }, candidates: [] }),
        { status: 200 }
      ),
    ];

    let idx = 0;
    const adapter = new GeminiRefine({
      apiKey: 'test-gemini-key',
      fetchImpl: vi.fn(async () => responses[idx++]!) as unknown as typeof fetch,
      onFallback: (ev) => events.push(ev),
    });

    for (let i = 0; i < 3; i += 1) {
      const res = await adapter.refine({ transcript: LONG_MARATHI_TRANSCRIPT });
      expect(RefineResultSchema.parse(res).source).toBe('rules');
      expect(res.checks.pass).toBe(true);
    }

    expect(events).toHaveLength(3);
    expect(events.map((e) => e.code)).toEqual(['REFINE_BLOCKED', 'REFINE_BLOCKED', 'REFINE_BLOCKED']);
    expect(JSON.stringify(events)).not.toContain('Crocin');
    expect(JSON.stringify(events)).not.toContain('डोकेदुखी');
  });

  it('performs 1 jittered retry on 429/5xx and zero retry on non-429 4xx', async () => {
    const retry429Fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('rate limited', { status: 429 }))
      .mockResolvedValueOnce(makeValidGeminiEnvelope(VALID_LONG_CANDIDATE));

    const retryAdapter = new GeminiRefine({
      apiKey: 'test-gemini-key',
      fetchImpl: retry429Fetch as unknown as typeof fetch,
      retryBaseDelayMs: 1,
    });
    const okAfterRetry = await retryAdapter.refine({ transcript: LONG_MARATHI_TRANSCRIPT });
    expect(retry429Fetch).toHaveBeenCalledTimes(2);
    expect(okAfterRetry.source).toBe('llm');

    const fail503Fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
    const fail503Adapter = new GeminiRefine({
      apiKey: 'test-gemini-key',
      fetchImpl: fail503Fetch as unknown as typeof fetch,
      retryBaseDelayMs: 1,
    });
    const fallback503 = await fail503Adapter.refine({ transcript: LONG_MARATHI_TRANSCRIPT });
    expect(fail503Fetch).toHaveBeenCalledTimes(2);
    expect(fallback503.source).toBe('rules');

    const fail400Fetch = vi.fn().mockResolvedValueOnce(new Response('bad request', { status: 400 }));
    const fail400Adapter = new GeminiRefine({
      apiKey: 'test-gemini-key',
      fetchImpl: fail400Fetch as unknown as typeof fetch,
      retryBaseDelayMs: 1,
    });
    const fallback400 = await fail400Adapter.refine({ transcript: LONG_MARATHI_TRANSCRIPT });
    expect(fail400Fetch).toHaveBeenCalledTimes(1);
    expect(fallback400.source).toBe('rules');
  });

  it('aborts on timeout (default 8s) and falls back cleanly on timeout, malformed JSON, or fidelity check failure', async () => {
    expect(GEMINI_DEFAULT_TIMEOUT_MS).toBe(8_000);

    const hangingFetch: typeof fetch = vi.fn(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('Timed out');
            err.name = 'AbortError';
            reject(err);
          });
        })
    );

    const timeoutAdapter = new GeminiRefine({
      apiKey: 'test-gemini-key',
      timeoutMs: 20,
      fetchImpl: hangingFetch,
    });
    const timeoutRes = await timeoutAdapter.refine({ transcript: LONG_MARATHI_TRANSCRIPT });
    expect(timeoutRes.source).toBe('rules');
    expect(timeoutRes.checks.pass).toBe(true);

    const malformedAdapter = new GeminiRefine({
      apiKey: 'test-gemini-key',
      fetchImpl: vi.fn(async () =>
        new Response(
          JSON.stringify({
            candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{not-valid-json' }] } }],
          }),
          { status: 200 }
        )
      ) as unknown as typeof fetch,
    });
    const malformedRes = await malformedAdapter.refine({ transcript: LONG_MARATHI_TRANSCRIPT });
    expect(malformedRes.source).toBe('rules');

    const fidelityFailCandidate = {
      ...VALID_LONG_CANDIDATE,
      clean_mr: '३ दिवसांपासून ताप आणि डोकेदुखी आहे, खोकला आहे.',
      fields: {
        ...VALID_LONG_CANDIDATE.fields,
        negatives: [],
        current_meds: [],
      },
    };
    const fidelityFailAdapter = new GeminiRefine({
      apiKey: 'test-gemini-key',
      fetchImpl: vi.fn(async () => makeValidGeminiEnvelope(fidelityFailCandidate)) as unknown as typeof fetch,
    });
    const fidelityFallback = await fidelityFailAdapter.refine({ transcript: LONG_MARATHI_TRANSCRIPT });
    expect(fidelityFallback.source).toBe('rules');
    expect(fidelityFallback.checks.pass).toBe(true);
  });

  it('wires rules, mock, and gemini providers via createRefineProvider without touching route code', async () => {
    const rulesProvider = createRefineProvider({ REFINE_PROVIDER: 'rules' });
    expect(rulesProvider.providerId).toBe('rules');
    const r1 = await rulesProvider.refine({ transcript: 'मला दोन दिवसांपासून ताप आहे.' });
    expect(r1.source).toBe('rules-short');

    const mockProvider = createRefineProvider({ REFINE_PROVIDER: 'mock' });
    expect(mockProvider.providerId).toBe('mock');
    const r2 = await mockProvider.refine({
      transcript: 'मला दोन दिवसांपासून ताप आहे, खोकला नाही.',
      fixtureId: 'neg_lost',
    });
    expect(r2.source).toBe('rules');

    const geminiMissingKey = createRefineProvider({ REFINE_PROVIDER: 'gemini', GEMINI_API_KEY: '' });
    expect(geminiMissingKey.providerId).toBe('gemini');
    const r3 = await geminiMissingKey.refine({ transcript: LONG_MARATHI_TRANSCRIPT });
    expect(r3.source).toBe('rules');

    // Configurable REFINE_SKIP_MAX_GRAPHEMES triggers Gemini on short utterances and records typed fallback reasons
    const reasons: string[] = [];
    const customSkip = createRefineProvider(
      {
        REFINE_PROVIDER: 'gemini',
        REFINE_SKIP_MAX_GRAPHEMES: '10',
        GEMINI_API_KEY: 'test-gemini-key',
      },
      {
        fetchImpl: (async () =>
          new Response(JSON.stringify({ error: { message: 'rate limited' } }), { status: 429 })) as typeof fetch,
        retryBaseDelayMs: 1,
        onFallback: (evt) => reasons.push(evt.reason),
      }
    );
    const r4 = await customSkip.refine({ transcript: 'मला दोन दिवसांपासून ताप आहे.' });
    expect(r4.source).toBe('rules');
    expect(reasons[0]).toBe('REFINE_UPSTREAM_ERROR:http_429');
  });
});
