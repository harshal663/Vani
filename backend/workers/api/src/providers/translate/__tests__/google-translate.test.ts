// purpose: Unit tests for GoogleTranslate adapter (v2 REST contract, header auth, HTML entities, timeout/retry, and verifyTranslationEntities).
import { describe, expect, it, vi } from 'vitest';
import { verifyTranslationEntities } from '@vani/funnel';
import { DRUG_DICTIONARY } from '@vani/parser';
import {
  GOOGLE_TRANSLATE_DEFAULT_ENDPOINT,
  GoogleTranslate,
  createTranslateProvider,
  decodeHtmlEntities,
} from '../index.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('GoogleTranslate', () => {
  it('translates Marathi (mr-IN -> mr) to English using X-Goog-Api-Key header and format=text', async () => {
    let capturedUrl = '';
    let capturedHeaders = new Headers();
    let capturedBody: Record<string, unknown> = {};

    const fakeFetch: typeof fetch = async (input, init) => {
      capturedUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      capturedHeaders = new Headers(init?.headers);
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return jsonResponse({
        data: {
          translations: [{ translatedText: 'Fever and headache for 2 days.' }],
        },
      });
    };

    const adapter = createTranslateProvider(
      {
        TRANSLATE_PROVIDER: 'google',
        GOOGLE_TRANSLATE_API_KEY: 'secret-translate-key',
      },
      { fetchImpl: fakeFetch }
    );

    const res = await adapter.translate({
      text: 'दोन दिवसांपासून ताप आणि डोकेदुखी आहे.',
      sourceLang: 'mr-IN',
      targetLang: 'en-IN',
    });

    expect(res).toEqual({
      translateStatus: 'ready',
      briefEn: 'Fever and headache for 2 days.',
      provider: 'google',
    });
    expect(capturedUrl).toBe(GOOGLE_TRANSLATE_DEFAULT_ENDPOINT);
    expect(capturedUrl).not.toContain('key=');
    expect(capturedHeaders.get('X-Goog-Api-Key')).toBe('secret-translate-key');
    expect(capturedBody).toEqual({
      q: 'दोन दिवसांपासून ताप आणि डोकेदुखी आहे.',
      source: 'mr',
      target: 'en',
      format: 'text',
    });
  });

  it('translates Hindi (hi-IN -> hi) to English cleanly', async () => {
    let capturedBody: Record<string, unknown> = {};

    const adapter = new GoogleTranslate({
      apiKey: 'secret-hi-key',
      fetchImpl: async (_url, init) => {
        capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return jsonResponse({
          data: {
            translations: [{ translatedText: 'Cough and throat pain for 3 days.' }],
          },
        });
      },
    });

    const res = await adapter.translate({
      text: 'तीन दिन से खांसी और गले में दर्द है।',
      sourceLang: 'hi-IN',
      targetLang: 'en-IN',
    });

    expect(res).toEqual({
      translateStatus: 'ready',
      briefEn: 'Cough and throat pain for 3 days.',
      provider: 'google',
    });
    expect(capturedBody).toEqual({
      q: 'तीन दिन से खांसी और गले में दर्द है।',
      source: 'hi',
      target: 'en',
      format: 'text',
    });
  });

  it('skips upstream fetch and returns ready cleanly when sourceLang is en-IN or en', async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const adapter = new GoogleTranslate({
      apiKey: 'secret-key',
      fetchImpl: fetchSpy,
    });

    const res = await adapter.translate({
      text: '  Fever for 2 days, no allergy.  ',
      sourceLang: 'en-IN',
      targetLang: 'en-IN',
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(res).toEqual({
      translateStatus: 'ready',
      briefEn: 'Fever for 2 days, no allergy.',
      provider: 'google',
    });
  });

  it('decodes stray named and numeric HTML entities cleanly without double-decoding', async () => {
    expect(
      decodeHtmlEntities('Doctor&#39;s note: &quot;BP &lt; 120 &amp; pulse &gt; 60&quot; &#x27;ok&#65; &amp;lt;')
    ).toBe('Doctor\'s note: "BP < 120 & pulse > 60" \'okA &lt;');

    const adapter = new GoogleTranslate({
      apiKey: 'k',
      fetchImpl: async () =>
        jsonResponse({
          data: {
            translations: [
              { translatedText: 'Patient&#39;s temp &gt; 101 &amp; says &quot;weak&quot; &#x28;2d&#41;' },
            ],
          },
        }),
    });

    const res = await adapter.translate({
      text: 'दोन दिवस ताप आणि अशक्तपणा.',
      sourceLang: 'mr',
      targetLang: 'en',
    });

    expect(res).toEqual({
      translateStatus: 'ready',
      briefEn: 'Patient\'s temp > 101 & says "weak" (2d)',
      provider: 'google',
    });
  });

  it('retries once with jitter on 500 and succeeds if retry returns 200, or returns unavailable if retry fails', async () => {
    let calls = 0;
    const retrySucceeds = new GoogleTranslate({
      apiKey: 'k',
      retryBaseDelayMs: 5,
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) {
          return new Response('upstream error', { status: 500 });
        }
        return jsonResponse({
          data: { translations: [{ translatedText: 'Recovered after retry.' }] },
        });
      },
    });

    const okRes = await retrySucceeds.translate({ text: 'ताप आहे.', sourceLang: 'mr' });
    expect(calls).toBe(2);
    expect(okRes).toEqual({
      translateStatus: 'ready',
      briefEn: 'Recovered after retry.',
      provider: 'google',
    });

    let failCalls = 0;
    const retryFails = new GoogleTranslate({
      apiKey: 'k',
      retryBaseDelayMs: 5,
      fetchImpl: async () => {
        failCalls += 1;
        return new Response('still failing', { status: 503 });
      },
    });

    const errRes = await retryFails.translate({ text: 'ताप आहे.', sourceLang: 'mr' });
    expect(failCalls).toBe(2);
    expect(errRes).toEqual({
      translateStatus: 'unavailable',
      briefEn: null,
      provider: 'google',
    });
  });

  it('aborts on timeout and retries once before returning unavailable cleanly', async () => {
    let calls = 0;
    let sawAbort = false;

    const adapter = new GoogleTranslate({
      apiKey: 'k',
      timeoutMs: 20,
      retryBaseDelayMs: 5,
      fetchImpl: async (_url, init) => {
        calls += 1;
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => {
              sawAbort = true;
              reject(new DOMException('Aborted', 'AbortError'));
            },
            { once: true }
          );
        });
      },
    });

    const res = await adapter.translate({ text: 'खोकला आहे.', sourceLang: 'mr' });
    expect(calls).toBe(2);
    expect(sawAbort).toBe(true);
    expect(res).toEqual({
      translateStatus: 'unavailable',
      briefEn: null,
      provider: 'google',
    });
  });

  it('does zero retries on 401 and 403 and returns unavailable cleanly', async () => {
    for (const status of [401, 403]) {
      let calls = 0;
      const adapter = new GoogleTranslate({
        apiKey: 'bad-key',
        retryBaseDelayMs: 5,
        fetchImpl: async () => {
          calls += 1;
          return jsonResponse({ error: { code: status, message: 'denied' } }, status);
        },
      });

      const res = await adapter.translate({ text: 'ताप आहे.', sourceLang: 'mr' });
      expect(calls).toBe(1);
      expect(res).toEqual({
        translateStatus: 'unavailable',
        briefEn: null,
        provider: 'google',
      });
    }
  });

  it('returns unavailable cleanly with zero fetch calls when GOOGLE_TRANSLATE_API_KEY is missing', async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const adapter = new GoogleTranslate({
      apiKey: '',
      fetchImpl: fetchSpy,
    });

    const res = await adapter.translate({ text: 'ताप आहे.', sourceLang: 'mr' });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(res).toEqual({
      translateStatus: 'unavailable',
      briefEn: null,
      provider: 'google',
    });
  });

  it('passes verifyTranslationEntities with Devanagari digits and Devanagari drug names', async () => {
    const sourceText = '३ दिवसांपासून १०२ ताप आहे, पॅरासिटामॉल ५००mg घेतली.';
    const adapter = new GoogleTranslate({
      apiKey: 'k',
      fetchImpl: async () =>
        jsonResponse({
          data: {
            translations: [{ translatedText: 'Fever 102 for 3 days, took Paracetamol 500mg.' }],
          },
        }),
    });

    const tr = await adapter.translate({ text: sourceText, sourceLang: 'mr-IN', targetLang: 'en-IN' });
    expect(tr.translateStatus).toBe('ready');

    const check = verifyTranslationEntities({
      sourceText,
      translatedText: tr.briefEn ?? '',
      drugMatcher: DRUG_DICTIONARY,
    });

    expect(check.status).toBe('ready');
    expect(check.ok).toBe(true);
    expect(check.sourceNumbers).toEqual([3, 102, 500]);
    expect(check.translatedNumbers).toEqual([3, 102, 500]);
    expect(check.sourceDrugs).toEqual(['Paracetamol']);
    expect(check.translatedDrugs).toEqual(['Paracetamol']);
  });

  it('yields unavailable_mismatch via verifyTranslationEntities when numbers or drugs mismatch', async () => {
    const doseSource = 'पॅरासिटामॉल ५००mg ३ दिवस घेतले.';
    const doseAdapter = new GoogleTranslate({
      apiKey: 'k',
      fetchImpl: async () =>
        jsonResponse({
          data: {
            translations: [{ translatedText: 'Took Paracetamol 650mg for 3 days.' }],
          },
        }),
    });

    const doseTr = await doseAdapter.translate({ text: doseSource, sourceLang: 'mr-IN' });
    const doseCheck = verifyTranslationEntities({
      sourceText: doseSource,
      translatedText: doseTr.briefEn ?? '',
      drugMatcher: DRUG_DICTIONARY,
    });
    expect(doseCheck.status).toBe('unavailable_mismatch');
    expect(doseCheck.reasons).toContain('NUMBER_MISSING_IN_TRANSLATION: 500');
    expect(doseCheck.reasons).toContain('NUMBER_ADDED_IN_TRANSLATION: 650');

    const drugSource = 'अमोक्सिसिलिन ५००mg घेतले.';
    const drugAdapter = new GoogleTranslate({
      apiKey: 'k',
      fetchImpl: async () =>
        jsonResponse({
          data: {
            translations: [{ translatedText: 'Took Azithromycin 500mg.' }],
          },
        }),
    });

    const drugTr = await drugAdapter.translate({ text: drugSource, sourceLang: 'mr-IN' });
    const drugCheck = verifyTranslationEntities({
      sourceText: drugSource,
      translatedText: drugTr.briefEn ?? '',
      drugMatcher: DRUG_DICTIONARY,
    });
    expect(drugCheck.status).toBe('unavailable_mismatch');
    expect(drugCheck.reasons).toContain('DRUG_MISSING_IN_TRANSLATION: Amoxicillin');
    expect(drugCheck.reasons).toContain('DRUG_ADDED_IN_TRANSLATION: Azithromycin');
  });
});
