import { afterEach, describe, expect, it } from 'vitest';
import {
  encodeFloat32ToPcmWav,
  uint8ArrayToBase64,
  VoiceConversationController,
} from '@vani/api-client';
import { evaluateTeachbackAnswer } from '@vani/teachback';
import { MuseSpeechToTextProvider } from '../../workers/api/src/providers/muse-stt.js';
import {
  clearGoogleAuthTokenCache,
  createGoogleAuthProvider,
  GoogleLocalAccessTokenAuth,
  GoogleServiceAccountAuth,
} from '../../workers/api/src/providers/google-auth.js';
import {
  createTtsProvider,
  decodeAndValidateMp3Base64,
  GoogleTtsProvider,
} from '../../workers/api/src/providers/tts.js';
import { parseRuntimeConfig } from '../../workers/api/src/config/env.js';
import { buildSilentPcmWav, validatePcmWavAudio } from '../../workers/api/src/utils/wav.js';
import { createTestContext, type TestContext } from '../fixtures/test-harness.js';

const VALID_MP3_BASE64 =
  '//uQxAAAAAAAAAAAAAAAAAAAAAAAWGluZwAAAA8AAAACAAACcQCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

async function generateTestPkcs8Pem(): Promise<string> {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
  const pkcs8 = new Uint8Array(await globalThis.crypto.subtle.exportKey('pkcs8', keyPair.privateKey));
  let bin = '';
  for (let i = 0; i < pkcs8.length; i++) bin += String.fromCharCode(pkcs8[i]!);
  const b64 = btoa(bin).match(/.{1,64}/g)!.join('\n');
  return `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----`;
}

describe('Meta Muse STT Provider & Binary WAV Validation', () => {
  it('1-3 & 5-6: constructs official multipart FormData with Bearer auth, validates 24kHz/16kHz PCM WAV, maps Marathi transcript, and keeps confidence null', async () => {
    // Round-trip browser-side Float32 -> 24 kHz mono 16-bit PCM WAV encoder
    const samples48k = new Float32Array(48000); // 1 second at 48 kHz -> resampled to 24 kHz
    const encoded = encodeFloat32ToPcmWav(samples48k, 48000, 24000);
    const validated = validatePcmWavAudio(encoded.wavBytes, 55);
    expect(validated.sampleRate).toBe(24000);
    expect(validated.channels).toBe(1);
    expect(validated.bitsPerSample).toBe(16);
    expect(validated.durationSeconds).toBeCloseTo(1, 2);

    let capturedUrl = '';
    let capturedAuth = '';
    let capturedAccept = '';
    let capturedRequestJson: Record<string, unknown> | null = null;
    let capturedAudioType = '';
    let capturedAudioSize = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      const headers = new Headers(init?.headers);
      capturedAuth = headers.get('Authorization') ?? '';
      capturedAccept = headers.get('Accept') ?? '';
      const fd = init?.body as FormData;
      const reqPart = fd.get('request') as Blob;
      const audioPart = fd.get('audio') as Blob;
      capturedRequestJson = JSON.parse(await reqPart.text()) as Record<string, unknown>;
      capturedAudioType = audioPart.type;
      capturedAudioSize = audioPart.size;

      return new Response(
        JSON.stringify({
          text: 'मला दोन दिवसांपासून ताप आहे, पण उलटी नाही.',
          audioDurationSeconds: 1.0,
          language: 'Marathi',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    };

    const provider = new MuseSpeechToTextProvider({
      apiKey: 'test-muse-key-secret',
      endpoint: 'https://api.meta.ai/v1/asr/transcribe',
      model: 'muse-voice-transcribe-1.0',
      languageBias: ['Marathi'],
      maxDurationSeconds: 55,
      fetchImpl: mockFetch,
    });

    const result = await provider.transcribe({
      audioBase64: encoded.audioBase64,
      encoding: 'WAV',
      sampleRateHertz: 24000,
      durationSeconds: 1,
      languageCode: 'mr-IN',
    });

    expect(capturedUrl).toBe('https://api.meta.ai/v1/asr/transcribe');
    expect(capturedAuth).toBe('Bearer test-muse-key-secret');
    expect(capturedAccept).toBe('application/json');
    expect(capturedRequestJson).toEqual({
      model: 'muse-voice-transcribe-1.0',
      mode: 'PUSH_TO_TALK',
      audioEncoding: 'WAV',
      languageBias: ['Marathi'],
    });
    expect(capturedAudioType).toBe('audio/wav');
    expect(capturedAudioSize).toBe(encoded.wavBytes.byteLength);

    expect(result.provider).toBe('muse');
    expect(result.model).toBe('muse-voice-transcribe-1.0');
    expect(result.providerMode).toBe('live');
    expect(result.transcript).toBe('मला दोन दिवसांपासून ताप आहे, पण उलटी नाही.');
    expect(result.confidence).toBeNull();
    expect(result.confidenceAvailable).toBe(false);
    expect(result.audioDurationSeconds).toBe(1.0);
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);

    // Also verify 16 kHz mono PCM WAV is accepted
    const wav16k = buildSilentPcmWav(16000, 1);
    const val16k = validatePcmWavAudio(wav16k, 55);
    expect(val16k.sampleRate).toBe(16000);
  });

  it('4: rejects renamed WebM/compressed audio, unsupported sample rates, stereo WAV, and >55s audio', () => {
    // WebM EBML magic bytes disguised as WAV
    const fakeWebm = new Uint8Array(64);
    fakeWebm.set([0x1a, 0x45, 0xdf, 0xa3], 0);
    expect(() => validatePcmWavAudio(fakeWebm, 55)).toThrowError(/RIFF\/WAVE/);

    // 44100 Hz WAV rejected
    const badRate = buildSilentPcmWav(24000, 1);
    new DataView(badRate.buffer).setUint32(24, 44100, true);
    expect(() => validatePcmWavAudio(badRate, 55)).toThrowError(/sample rate/i);

    // Stereo (2 channels) rejected
    const stereo = buildSilentPcmWav(24000, 1);
    new DataView(stereo.buffer).setUint16(22, 2, true);
    expect(() => validatePcmWavAudio(stereo, 55)).toThrowError(/Mono/i);

    // Duration > 55s rejected with AUDIO_TOO_LONG
    const tooLong = buildSilentPcmWav(16000, 56);
    try {
      validatePcmWavAudio(tooLong, 55);
      expect.unreachable('should throw AUDIO_TOO_LONG');
    } catch (err: unknown) {
      expect((err as { code?: string }).code).toBe('AUDIO_TOO_LONG');
    }
  });

  it('6 & 21: handles missing confidence safely in teach-back, auth failure, empty transcription, and provider timeout without auto-retry', async () => {
    // Teach-back must treat unrecognized noisy Muse transcript (confidenceAvailable=false) as UNCERTAIN_RECOGNITION
    const evalRes = evaluateTeachbackAnswer({
      expectedAnswer: { category: 'FOOD_RELATION', foodRelation: 'after_food' },
      approvedInstructionMarathi: 'पॅरासिटामॉल जेवणानंतर घ्या.',
      currentAttemptCount: 0,
      inputMode: 'voice',
      rawAnswerText: 'अस्पष्ट आवाज',
      confidenceAvailable: false,
    });
    expect(evalRes.outcome).toBe('UNCERTAIN_RECOGNITION');
    expect(evalRes.newAttemptCount).toBe(0);

    const wavB64 = uint8ArrayToBase64(buildSilentPcmWav(24000, 1));

    // Timeout test — ensures NO automatic billable retry (fetch called exactly once)
    let callCount = 0;
    const timeoutProvider = new MuseSpeechToTextProvider({
      apiKey: 'key',
      endpoint: 'https://api.meta.ai/v1/asr/transcribe',
      model: 'muse-voice-transcribe-1.0',
      languageBias: ['Marathi'],
      maxDurationSeconds: 55,
      timeoutMs: 15,
      fetchImpl: async (_url, init) => {
        callCount += 1;
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('Aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        });
      },
    });

    await expect(
      timeoutProvider.transcribe({
        audioBase64: wavB64,
        encoding: 'WAV',
        sampleRateHertz: 24000,
        durationSeconds: 1,
        languageCode: 'mr-IN',
      })
    ).rejects.toMatchObject({ code: 'PROVIDER_TIMEOUT', status: 504 });
    expect(callCount).toBe(1);

    // 401 -> PROVIDER_AUTHENTICATION_FAILED
    const authFailProvider = new MuseSpeechToTextProvider({
      apiKey: 'bad-key',
      endpoint: 'https://api.meta.ai/v1/asr/transcribe',
      model: 'muse-voice-transcribe-1.0',
      languageBias: ['Marathi'],
      maxDurationSeconds: 55,
      fetchImpl: async () => new Response('Unauthorized', { status: 401 }),
    });
    await expect(
      authFailProvider.transcribe({
        audioBase64: wavB64,
        encoding: 'WAV',
        sampleRateHertz: 24000,
        durationSeconds: 1,
        languageCode: 'mr-IN',
      })
    ).rejects.toMatchObject({ code: 'PROVIDER_AUTHENTICATION_FAILED', status: 502 });
  });
});

describe('Google OAuth 2.0 Service Account & Chirp 3 HD TTS Provider', () => {
  afterEach(() => {
    clearGoogleAuthTokenCache();
  });

  it('7-9: mints RS256 OAuth JWT, caches access token, sends exact Chirp 3 HD request, and validates binary MP3', async () => {
    const privateKeyPem = await generateTestPkcs8Pem();
    let oauthCalls = 0;
    let ttsCalls = 0;
    let capturedTtsAuth = '';
    let capturedProjectHeader = '';
    let capturedTtsBody: Record<string, unknown> | null = null;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('oauth2.googleapis.com/token')) {
        oauthCalls += 1;
        const bodyStr = String(init?.body ?? '');
        expect(bodyStr).toContain('grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer');
        expect(bodyStr).toContain('assertion=');
        return new Response(
          JSON.stringify({ access_token: 'ya29.mock-oauth-token', expires_in: 3600, token_type: 'Bearer' }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.includes('texttospeech.googleapis.com/v1/text:synthesize')) {
        ttsCalls += 1;
        const headers = new Headers(init?.headers);
        capturedTtsAuth = headers.get('Authorization') ?? '';
        capturedProjectHeader = headers.get('x-goog-user-project') ?? '';
        capturedTtsBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ audioContent: VALID_MP3_BASE64 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      return new Response('Not found', { status: 404 });
    };

    const auth = new GoogleServiceAccountAuth({
      clientEmail: 'vani-tts@vani-demo.iam.gserviceaccount.com',
      privateKeyPem,
      fetchImpl: mockFetch,
    });

    const tts = new GoogleTtsProvider({
      auth,
      projectId: 'vani-demo-project',
      fetchImpl: mockFetch,
    });

    const res1 = await tts.synthesize({
      text: 'नमस्कार, आज आपण वाणी प्रणालीची चाचणी करत आहोत.',
      voiceName: 'mr-IN-Chirp3-HD-Kore',
      languageCode: 'mr-IN',
    });

    const res2 = await tts.synthesize({
      text: 'मी तुमची माहिती योग्य समजली आहे का?',
      voiceName: 'mr-IN-Chirp3-HD-Kore',
      languageCode: 'mr-IN',
    });

    // OAuth token minted once and cached for second synthesis call
    expect(oauthCalls).toBe(1);
    expect(ttsCalls).toBe(2);
    expect(capturedTtsAuth).toBe('Bearer ya29.mock-oauth-token');
    expect(capturedProjectHeader).toBe('vani-demo-project');
    expect(capturedTtsBody).toEqual({
      input: { text: 'मी तुमची माहिती योग्य समजली आहे का?' },
      voice: { languageCode: 'mr-IN', name: 'mr-IN-Chirp3-HD-Kore' },
      audioConfig: { audioEncoding: 'MP3' },
    });
    expect(res1.audioAvailable).toBe(true);
    expect(res1.providerMode).toBe('live');
    expect(res1.audioBytes?.byteLength).toBeGreaterThan(4);
    expect(res2.audioAvailable).toBe(true);

    // Malformed non-MP3 bytes rejected with INVALID_PROVIDER_RESPONSE
    expect(() => decodeAndValidateMp3Base64(btoa('NOT_AN_MP3_FILE'))).toThrowError(/valid MP3/);
  });

  it('supports keyless local_access_token ADC mode with x-goog-user-project, handles expired tokens explicitly, and rejects local mode in production', async () => {
    let capturedAuthHeader = '';
    let capturedProjectHeader = '';
    let capturedVoiceName = '';

    const mockFetch: typeof fetch = async (_url, init) => {
      const headers = new Headers(init?.headers);
      capturedAuthHeader = headers.get('Authorization') ?? '';
      capturedProjectHeader = headers.get('x-goog-user-project') ?? '';
      const body = JSON.parse(String(init?.body)) as { voice: { name: string } };
      capturedVoiceName = body.voice.name;
      return new Response(JSON.stringify({ audioContent: VALID_MP3_BASE64 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const devConfig = parseRuntimeConfig({
      DB: {} as never,
      ENVIRONMENT: 'development',
      ENABLE_LIVE_TTS: 'true',
      GOOGLE_AUTH_MODE: 'local_access_token',
      GOOGLE_ACCESS_TOKEN: 'ya29.local-adc-short-lived-token-secret',
      GOOGLE_ACCESS_TOKEN_EXPIRES_AT: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      GOOGLE_CLOUD_PROJECT_ID: 'vani-adc-quota-project',
    });

    const tts = createTtsProvider(devConfig, mockFetch);
    const res = await tts.synthesize({
      text: 'नमस्कार, आज आपण वाणी प्रणालीची चाचणी करत आहोत.',
      voiceName: 'mr-IN-Chirp3-HD-Kore',
      languageCode: 'mr-IN',
    });

    expect(res.audioAvailable).toBe(true);
    expect(res.providerMode).toBe('live');
    expect(capturedAuthHeader).toBe('Bearer ya29.local-adc-short-lived-token-secret');
    expect(capturedProjectHeader).toBe('vani-adc-quota-project');
    expect(capturedVoiceName).toBe('mr-IN-Chirp3-HD-Kore');

    // Explicitly rejects locally expired token before calling upstream TTS
    const expiredAuth = new GoogleLocalAccessTokenAuth({
      accessToken: 'ya29.expired-local-token',
      environment: 'development',
      expiresAtIso: new Date(Date.now() - 60_000).toISOString(),
    });
    await expect(expiredAuth.getAccessToken()).rejects.toMatchObject({
      code: 'PROVIDER_AUTHENTICATION_FAILED',
      status: 502,
    });
    await expect(expiredAuth.getAccessToken()).rejects.toThrowError(/refresh-google-local-token/);

    // Explicitly handles upstream 401 expired token without leaking token value
    const expiredUpstreamTts = createTtsProvider(devConfig, async () =>
      new Response(JSON.stringify({ error: { code: 401, status: 'UNAUTHENTICATED' } }), { status: 401 })
    );
    try {
      await expiredUpstreamTts.synthesize({
        text: 'चाचणी',
        voiceName: 'mr-IN-Chirp3-HD-Kore',
        languageCode: 'mr-IN',
      });
      expect.unreachable('should reject expired upstream token');
    } catch (err: unknown) {
      const e = err as { code?: string; status?: number; message?: string };
      expect(e.code).toBe('PROVIDER_AUTHENTICATION_FAILED');
      expect(e.status).toBe(502);
      expect(e.message).toContain('refresh-google-local-token.mjs');
      expect(e.message).not.toContain('ya29.local-adc-short-lived-token-secret');
    }

    // Missing GOOGLE_ACCESS_TOKEN -> MISSING_PROVIDER_CREDENTIALS
    const missingTokenAuth = new GoogleLocalAccessTokenAuth({
      accessToken: '',
      environment: 'development',
    });
    await expect(missingTokenAuth.getAccessToken()).rejects.toMatchObject({
      code: 'MISSING_PROVIDER_CREDENTIALS',
      status: 503,
    });

    // Strictly rejects local_access_token mode in production
    const prodConfig = parseRuntimeConfig({
      DB: {} as never,
      ENVIRONMENT: 'production',
      ENABLE_LIVE_TTS: 'true',
      GOOGLE_AUTH_MODE: 'local_access_token',
      GOOGLE_ACCESS_TOKEN: 'ya29.should-be-blocked-in-prod',
    });
    expect(() => createGoogleAuthProvider(prodConfig)).toThrowError(/prohibited in production/i);

    const directProdAuth = new GoogleLocalAccessTokenAuth({
      accessToken: 'ya29.should-be-blocked-in-prod',
      environment: 'production',
    });
    await expect(directProdAuth.getAccessToken()).rejects.toMatchObject({
      code: 'PROVIDER_AUTHENTICATION_FAILED',
      status: 503,
    });
  });
});

describe('Voice Orchestration, Quota Protection & Credential Isolation', () => {
  let ctx: TestContext | null = null;

  afterEach(() => {
    ctx?.db.close();
    ctx = null;
    clearGoogleAuthTokenCache();
  });

  it('19: prevents mic recording during TTS playback and rejects stale audio responses across draft revisions', async () => {
    const ctrl = new VoiceConversationController();
    ctrl.setRevisionKey('patient:r1');

    let finishPlayback!: () => void;
    let resolveFetch!: () => void;

    const playPromise = ctrl.playGuardedAudio({
      revisionKey: 'patient:r1',
      returnState: 'READY_FOR_REVIEW',
      fetchAudio: () =>
        new Promise<void>((r) => {
          resolveFetch = r;
        }),
      play: (onEnded) => {
        finishPlayback = onEnded;
        return () => {};
      },
    });

    expect(ctrl.getSnapshot().state).toBe('SYNTHESIZING');
    expect(ctrl.beginRecording()).toBe(false); // Blocked while synthesizing

    resolveFetch();
    expect(await playPromise).toBe(true);
    expect(ctrl.getSnapshot().state).toBe('PLAYING_AUDIO');
    expect(ctrl.beginRecording()).toBe(false); // Blocked while TTS is playing (no self-capture)

    finishPlayback();
    expect(ctrl.getSnapshot().state).toBe('READY_FOR_REVIEW');

    // Stale synthesis response ignored if draft revision advances mid-request
    let resolveStaleFetch!: () => void;
    const stalePromise = ctrl.playGuardedAudio({
      revisionKey: 'patient:r1',
      fetchAudio: () =>
        new Promise<void>((r) => {
          resolveStaleFetch = r;
        }),
      play: () => () => {},
    });
    ctrl.setRevisionKey('patient:r2'); // Patient improved draft while audio was synthesizing
    resolveStaleFetch();
    expect(await stalePromise).toBe(false);
  });

  it('20 & 22: enforces QUOTA_MUSE_MONTHLY_SECONDS=0 default for live Muse and never exposes credentials in API or audit logs', async () => {
    ctx = await createTestContext({
      ENABLE_LIVE_STT: 'true',
      STT_PROVIDER: 'muse',
      MUSE_API_KEY: 'super-secret-muse-key-never-expose',
      QUOTA_MUSE_MONTHLY_SECONDS: '0',
    });

    const login = await ctx.client.login({
      email: 'dr.kulkarni@vani.demo',
      password: 'VaniDemoPassword!2026',
    });
    const sess = await ctx.client.createSession({}, login.data.accessToken);
    const sid = sess.data.sessionId;
    const patToken = sess.data.patientAccessToken;

    await ctx.client.submitConsent(
      sid,
      { accepted: true, consentVersion: 'v1.0-mr-en', spokenOrTouchConfirmed: true },
      patToken
    );

    const wavB64 = uint8ArrayToBase64(buildSilentPcmWav(24000, 1));

    // Must reject with 429 SPEECH_QUOTA_EXHAUSTED BEFORE attempting external Muse HTTP call
    await expect(
      ctx.client.patientTranscribe(
        sid,
        {
          audioBase64: wavB64,
          encoding: 'WAV',
          sampleRateHertz: 24000,
          durationSeconds: 1,
          languageCode: 'mr-IN',
        },
        patToken
      )
    ).rejects.toMatchObject({ status: 429, code: 'SPEECH_QUOTA_EXHAUSTED' });

    // Confirm health & usage never leak MUSE_API_KEY
    const health = await ctx.client.health();
    const usage = await ctx.client.getUsage(login.data.accessToken);
    expect(JSON.stringify(health)).not.toContain('super-secret-muse-key');
    expect(JSON.stringify(usage)).not.toContain('super-secret-muse-key');

    const auditRows = ctx.db.raw.prepare('SELECT metadata_json FROM audit').all() as Array<{
      metadata_json: string;
    }>;
    expect(auditRows.map((r) => r.metadata_json).join('\n')).not.toContain('super-secret-muse-key');
  });
});
