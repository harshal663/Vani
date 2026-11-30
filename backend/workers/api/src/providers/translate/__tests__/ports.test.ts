// purpose: Unit tests for modular translate and tts ports, adapters, entity-mismatch fixtures, and env factories.
import { describe, expect, it, vi } from 'vitest';
import { TranslateStatusSchema } from '@vani/schema';
import {
  BUILTIN_TRANSLATE_FIXTURES,
  FixtureTranslate,
  GoogleTranslate,
  MISMATCH_DOSE_SOURCE_MR,
  MISMATCH_DRUG_SOURCE_MR,
  PendingTranslate,
  createTranslateProvider,
} from '../index.js';
import {
  NullTts,
  TtsNotIntegratedError,
  createTtsProvider,
} from '../../tts/index.js';

describe('PendingTranslate', () => {
  it('returns pending status with null briefEn and zero external calls', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const adapter = new PendingTranslate();

    expect(adapter.providerName).toBe('pending');

    const result = await adapter.translate({
      text: 'दोन दिवसांपासून ताप आणि डोकेदुखी आहे.',
      sourceLang: 'mr-IN',
      targetLang: 'en-IN',
    });

    expect(result).toEqual({
      translateStatus: 'pending',
      briefEn: null,
      provider: 'pending',
    });
    expect(TranslateStatusSchema.parse(result.translateStatus)).toBe('pending');
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe('FixtureTranslate', () => {
  it('resolves built-in Marathi->English clinical brief fixtures deterministically by text and fixtureKey', async () => {
    const adapter = new FixtureTranslate();
    expect(adapter.providerName).toBe('fixture');

    const byText = await adapter.translate({
      text: '  दोन दिवसांपासून ताप आणि डोकेदुखी आहे.  ',
      sourceLang: 'mr',
      targetLang: 'en',
    });
    expect(byText).toEqual({
      translateStatus: 'ready',
      briefEn: 'Fever and headache for 2 days.',
      provider: 'fixture',
    });

    const byKey = await adapter.translate({
      text: 'anything',
      fixtureKey: 'paracetamol_500',
    });
    expect(byKey).toEqual({
      translateStatus: 'ready',
      briefEn: BUILTIN_TRANSLATE_FIXTURES.paracetamol_500,
      provider: 'fixture',
    });
  });

  it('includes explicit mismatched-entity fixtures (dose number and drug name) for translation-check tests', async () => {
    const adapter = new FixtureTranslate();

    const doseMismatch = await adapter.translate({ text: MISMATCH_DOSE_SOURCE_MR });
    expect(doseMismatch.translateStatus).toBe('ready');
    expect(doseMismatch.provider).toBe('fixture');
    expect(doseMismatch.briefEn).toContain('650mg');
    expect(doseMismatch.briefEn).not.toContain('500mg');

    const drugMismatch = await adapter.translate({ text: MISMATCH_DRUG_SOURCE_MR });
    expect(drugMismatch.translateStatus).toBe('ready');
    expect(drugMismatch.provider).toBe('fixture');
    expect(drugMismatch.briefEn).toContain('Azithromycin');
    expect(drugMismatch.briefEn).not.toContain('Amoxicillin');

    const byKeyMismatch = await adapter.translate({ text: 'unused', fixtureKey: 'mismatch_dose' });
    expect(byKeyMismatch.briefEn).toBe(doseMismatch.briefEn);
  });

  it('returns unavailable for unknown text and supports custom fixture overrides', async () => {
    const adapter = new FixtureTranslate({
      fixtures: {
        custom_case: 'Mild cough for 1 day.',
        explicit_mismatch: {
          briefEn: 'Taking Aspirin 100mg.',
          translateStatus: 'unavailable_mismatch',
        },
      },
    });

    const unknown = await adapter.translate({ text: 'अनोळखी वाक्य आहे.' });
    expect(unknown).toEqual({
      translateStatus: 'unavailable',
      briefEn: null,
      provider: 'fixture',
    });

    const custom = await adapter.translate({ text: 'custom_case' });
    expect(custom).toEqual({
      translateStatus: 'ready',
      briefEn: 'Mild cough for 1 day.',
      provider: 'fixture',
    });

    const explicitMismatch = await adapter.translate({
      text: 'x',
      fixtureKey: 'explicit_mismatch',
    });
    expect(explicitMismatch).toEqual({
      translateStatus: 'unavailable_mismatch',
      briefEn: 'Taking Aspirin 100mg.',
      provider: 'fixture',
    });
  });
});

describe('createTranslateProvider', () => {
  it('defaults to PendingTranslate, selects FixtureTranslate or GoogleTranslate, and rejects unsupported providers', () => {
    expect(createTranslateProvider({})).toBeInstanceOf(PendingTranslate);
    expect(createTranslateProvider({ TRANSLATE_PROVIDER: '' })).toBeInstanceOf(PendingTranslate);
    expect(createTranslateProvider({ TRANSLATE_PROVIDER: 'pending' })).toBeInstanceOf(PendingTranslate);
    expect(createTranslateProvider({ TRANSLATE_PROVIDER: 'FIXTURE' })).toBeInstanceOf(FixtureTranslate);
    expect(
      createTranslateProvider({
        TRANSLATE_PROVIDER: 'google',
        GOOGLE_TRANSLATE_API_KEY: 'test-key',
      })
    ).toBeInstanceOf(GoogleTranslate);

    expect(() => createTranslateProvider({ TRANSLATE_PROVIDER: 'deepl' })).toThrow(
      /Unsupported TRANSLATE_PROVIDER/
    );
  });
});

describe('NullTts & createTtsProvider', () => {
  it('NullTts always throws TtsNotIntegratedError (501 NOT_INTEGRATED)', async () => {
    const tts = new NullTts();
    expect(tts.providerName).toBe('null');

    await expect(tts.synthesize('सकाळी आणि रात्री जेवणानंतर घ्या.')).rejects.toBeInstanceOf(
      TtsNotIntegratedError
    );
    await expect(tts.synthesize('नमस्कार', 'mr-IN-Chirp3-HD-Kore')).rejects.toMatchObject({
      name: 'TtsNotIntegratedError',
      code: 'NOT_INTEGRATED',
      status: 501,
    });
  });

  it('createTtsProvider returns NullTts when TTS_ENABLED=false and throws when TTS_ENABLED=true', () => {
    expect(createTtsProvider({})).toBeInstanceOf(NullTts);
    expect(createTtsProvider({ TTS_ENABLED: false })).toBeInstanceOf(NullTts);
    expect(createTtsProvider({ TTS_ENABLED: 'false' })).toBeInstanceOf(NullTts);

    expect(() => createTtsProvider({ TTS_ENABLED: 'true' })).toThrow(TtsNotIntegratedError);
    expect(() => createTtsProvider({ TTS_ENABLED: true })).toThrow(/TTS_ENABLED=true/);
  });
});
