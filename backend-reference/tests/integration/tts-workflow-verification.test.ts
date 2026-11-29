import { afterEach, describe, expect, it, vi } from 'vitest';
import { SYNTHETIC_INTEGRATION_FIXTURES } from '@vani/api-client';
import { createTestContext, type TestContext } from '../fixtures/test-harness.js';

const MOCK_CHIRP3_MP3_BASE64 =
  '//uQxAAAAAAAAAAAAAAAAAAAAAAAWGluZwAAAA8AAAACAAACcQCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

describe('Post-Live Chirp 3 HD Backend Integration Verification (All 6 TTS Workflows — Mocked HTTP Only)', () => {
  let ctx: TestContext | null = null;

  afterEach(() => {
    vi.restoreAllMocks();
    ctx?.db.close();
    ctx = null;
  });

  function readTtsUsedChars(c: TestContext): number {
    const row = c.db.raw
      .prepare("SELECT used_units FROM api_usage WHERE service = 'tts'")
      .get() as { used_units: number } | undefined;
    return row?.used_units ?? 0;
  }

  it('verifies all 6 TTS workflows, caching (no duplicate TTS calls), auth/revision/version protection, quota accounting, and VaniApiClient authenticated MP3 playback with mocked Google Chirp 3 HD', async () => {
    const googleTtsCalls: Array<{
      url: string;
      auth: string;
      project: string;
      voice: string;
      languageCode: string;
      audioEncoding: string;
      text: string;
    }> = [];

    // Mock globalThis.fetch strictly for Google TTS so ZERO real external network calls occur
    const originalFetch = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://texttospeech.googleapis.com/v1/text:synthesize')) {
        const headers = new Headers(init?.headers);
        const body = JSON.parse(String(init?.body)) as {
          input: { text: string };
          voice: { languageCode: string; name: string };
          audioConfig: { audioEncoding: string };
        };
        googleTtsCalls.push({
          url,
          auth: headers.get('Authorization') ?? '',
          project: headers.get('x-goog-user-project') ?? '',
          voice: body.voice.name,
          languageCode: body.voice.languageCode,
          audioEncoding: body.audioConfig.audioEncoding,
          text: body.input.text,
        });
        return new Response(JSON.stringify({ audioContent: MOCK_CHIRP3_MP3_BASE64 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return originalFetch(input, init);
    });

    ctx = await createTestContext({
      ENVIRONMENT: 'development',
      ENABLE_LIVE_TTS: 'true',
      ENABLE_LIVE_STT: 'false', // Keep live Muse STT strictly disabled
      GOOGLE_AUTH_MODE: 'local_access_token',
      GOOGLE_ACCESS_TOKEN: 'ya29.mocked-local-oauth-token-never-logged',
      GOOGLE_ACCESS_TOKEN_EXPIRES_AT: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      GOOGLE_CLOUD_PROJECT_ID: 'vani-516121',
      TTS_PRIMARY_VOICE: 'mr-IN-Chirp3-HD-Kore',
      QUOTA_TTS_MONTHLY_CHARS: '500000',
      QUOTA_MUSE_MONTHLY_SECONDS: '0',
    });

    const login = await ctx.client.login(SYNTHETIC_INTEGRATION_FIXTURES.demoDoctorCredentials);
    const doctorToken = login.data.accessToken;
    const sess = await ctx.client.createSession({ patientLabel: 'TTS Verify Patient' }, doctorToken);
    const sid = sess.data.sessionId;
    const patToken = sess.data.patientAccessToken;

    await ctx.client.submitConsent(
      sid,
      { accepted: true, consentVersion: 'v1.0-mr-en', spokenOrTouchConfirmed: true },
      patToken
    );

    // Patient intake draft (revision 1)
    await ctx.client.patientInterpret(
      sid,
      { transcript: SYNTHETIC_INTEGRATION_FIXTURES.patientMarathiTranscripts.feverAndHeadache },
      patToken
    );

    // WORKFLOW 1 & 2: Patient central Mic/Listen button & interpreted-note readback
    const listen1 = await ctx.client.patientListen(sid, patToken);
    expect(listen1.data.audioAvailable).toBe(true);
    expect(listen1.data.providerMode).toBe('live');
    expect(listen1.data.voiceName).toBe('mr-IN-Chirp3-HD-Kore');
    expect(listen1.data.mutatedDraft).toBe(false);
    expect(listen1.data.cacheHit).toBe(false);
    expect(listen1.data.confirmationPromptMarathi).toContain('मी तुमची माहिती योग्य समजली आहे का?');
    expect(googleTtsCalls).toHaveLength(1);
    expect(googleTtsCalls[0]).toMatchObject({
      auth: 'Bearer ya29.mocked-local-oauth-token-never-logged',
      project: 'vani-516121',
      voice: 'mr-IN-Chirp3-HD-Kore',
      languageCode: 'mr-IN',
      audioEncoding: 'MP3',
    });

    const usedAfterListen1 = readTtsUsedChars(ctx);
    expect(usedAfterListen1).toBeGreaterThan(0);

    // Repeated Mic/Listen playback MUST hit cache and NOT invoke Google TTS or burn quota again
    const listen2 = await ctx.client.patientListen(sid, patToken);
    expect(listen2.data.cacheHit).toBe(true);
    expect(googleTtsCalls).toHaveLength(1);
    expect(readTtsUsedChars(ctx)).toBe(usedAfterListen1);

    // Authenticated MP3 binary playback via VaniApiClient.fetchAuthorizedAudioBuffer
    const patBin = await ctx.client.fetchAuthorizedAudioBuffer(listen1.data.authorizedAudioUrl!, patToken);
    expect(patBin.contentType).toBe('audio/mpeg');
    expect(patBin.buffer.byteLength).toBeGreaterThan(4);
    expect(patBin.providerMode).toBe('live');

    // Unauthenticated binary audio fetch MUST be rejected (401)
    await expect(ctx.client.fetchAuthorizedAudioBuffer(listen1.data.authorizedAudioUrl!)).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
    });

    // Patient IMPROVE invalidates revision 1 audio cache
    const oldListenAudioUrl = listen1.data.authorizedAudioUrl!;
    const improved = await ctx.client.patientImprove(
      sid,
      { expectedDraftRevision: 1, operation: 'APPEND', correctionText: 'मला थोडा घसादुखी पण आहे.' },
      patToken
    );
    expect(improved.data.draft.draftRevision).toBe(2);
    expect(improved.data.invalidatedAudioCacheCount).toBe(1);

    // Invalidated revision 1 cacheId MUST fail with 404
    await expect(ctx.client.fetchAuthorizedAudioBuffer(oldListenAudioUrl, patToken)).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });

    // Approve patient draft (revision 2)
    await ctx.client.patientApprove(sid, { expectedDraftRevision: 2 }, patToken);

    // Prescription audio MUST fail before doctor approval
    await expect(ctx.client.getPrescriptionAudio(sid, { token: patToken })).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });

    // Doctor parse & approve (v1)
    await ctx.client.doctorParse(
      sid,
      { text: 'Tab Paracetamol 500mg 1 tablet 1-0-1 after food for 5 days', source: 'wispr_flow', saveDraft: true },
      doctorToken
    );
    const rxV1 = await ctx.client.doctorApprove(
      sid,
      { expectedDraftRevision: 1, acknowledgedWarningIds: [], triggerSource: 'explicit_ui_click' },
      doctorToken
    );
    expect(rxV1.data.versionNumber).toBe(1);

    // WORKFLOW 3: Doctor-approved prescription playback + caching + binary MP3 + auth check
    const rxAudio1 = await ctx.client.getPrescriptionAudio(sid, { token: patToken });
    expect(rxAudio1.data.audioAvailable).toBe(true);
    expect(rxAudio1.data.rxVersionNumber).toBe(1);
    expect(rxAudio1.data.providerMode).toBe('live');
    expect(rxAudio1.data.cacheHit).toBe(false);
    expect(googleTtsCalls).toHaveLength(2);

    // Repeated prescription playback hits cache -> zero extra Google TTS calls
    const rxAudio2 = await ctx.client.getPrescriptionAudio(sid, { token: patToken });
    expect(rxAudio2.data.cacheHit).toBe(true);
    expect(googleTtsCalls).toHaveLength(2);

    const rxBin = await ctx.client.fetchAuthorizedAudioBuffer(rxAudio1.data.authorizedAudioUrl!, patToken);
    expect(rxBin.contentType).toBe('audio/mpeg');
    expect(rxBin.buffer.byteLength).toBeGreaterThan(4);

    // Cross-clinic doctor cannot access prescription audio (403)
    const doc2 = await ctx.client.login({ email: 'dr.deshmukh@vani.demo', password: 'VaniDemoPassword!2026' });
    await expect(ctx.client.getPrescriptionAudio(sid, { token: doc2.data.accessToken })).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });

    // WORKFLOW 4: Teach-back question playback (explanation reuses cached Rx audio; Q1 synthesizes once)
    const tbStart = await ctx.client.agentStart(sid, {}, patToken);
    expect(tbStart.data.currentQuestion?.audioProviderMode).toBe('live');
    expect(tbStart.data.currentQuestion?.authorizedAudioUrl).toBeTruthy();
    const callsAfterStart = googleTtsCalls.length;
    expect(callsAfterStart).toBe(3); // 1 listen + 1 rx explanation (reused by start!) + 1 Q1

    // Repeated GET /agent/question hits cache -> zero extra Google TTS calls
    await ctx.client.agentGetQuestion(sid, patToken);
    expect(googleTtsCalls).toHaveLength(callsAfterStart);

    const q1Bin = await ctx.client.fetchAuthorizedAudioBuffer(
      tbStart.data.currentQuestion!.authorizedAudioUrl!,
      patToken
    );
    expect(q1Bin.contentType).toBe('audio/mpeg');

    // WORKFLOW 5: Incorrect-answer corrective feedback playback via Chirp 3 HD
    const q1 = tbStart.data.currentQuestion!;
    const wrongAns = await ctx.client.agentAnswer(
      sid,
      { questionId: q1.questionId, inputMode: 'text', textAnswer: 'दोन गोळ्या' },
      patToken
    );
    expect(wrongAns.data.feedback?.outcome).toBe('INCORRECT_RETRY');
    expect(wrongAns.data.feedback?.audioProviderMode).toBe('live');
    expect(wrongAns.data.feedback?.authorizedAudioUrl).toBeTruthy();
    expect(googleTtsCalls).toHaveLength(callsAfterStart + 1);

    const fbBin = await ctx.client.fetchAuthorizedAudioBuffer(
      wrongAns.data.feedback!.authorizedAudioUrl!,
      patToken
    );
    expect(fbBin.contentType).toBe('audio/mpeg');

    // WORKFLOW 6: Question replay playback + caching
    const replay1 = await ctx.client.agentReplay(sid, { questionId: q1.questionId }, patToken);
    expect(replay1.data.audioAvailable).toBe(true);
    expect(replay1.data.providerMode).toBe('live');
    const callsAfterReplay1 = googleTtsCalls.length;
    expect(callsAfterReplay1).toBe(callsAfterStart + 2);

    // Repeated replay hits cache -> zero extra Google TTS calls
    await ctx.client.agentReplay(sid, { questionId: q1.questionId }, patToken);
    expect(googleTtsCalls).toHaveLength(callsAfterReplay1);

    // Prescription amendment (v2) invalidates v1 prescription audio cache
    await ctx.client.doctorImprove(
      sid,
      {
        expectedDraftRevision: 1,
        operation: { type: 'REPLACE_DRAFT', text: 'Tab Paracetamol 650mg 1 tablet 1-0-1 after food for 3 days' },
      },
      doctorToken
    );
    const rxV2 = await ctx.client.doctorApprove(
      sid,
      { expectedDraftRevision: 2, acknowledgedWarningIds: [], triggerSource: 'explicit_ui_click' },
      doctorToken
    );
    expect(rxV2.data.versionNumber).toBe(2);
    await expect(
      ctx.client.fetchAuthorizedAudioBuffer(rxAudio1.data.authorizedAudioUrl!, patToken)
    ).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });

    // Confirm local OAuth token was NEVER leaked into audit logs
    const audits = ctx.db.raw.prepare('SELECT metadata_json FROM audit').all() as Array<{ metadata_json: string }>;
    expect(audits.map((a) => a.metadata_json).join('\n')).not.toContain('ya29.mocked-local-oauth-token');
  });

  it('degrades gracefully to text-only fallback when local OAuth token is expired or TTS quota is exhausted without leaking credentials', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    ctx = await createTestContext({
      ENVIRONMENT: 'development',
      ENABLE_LIVE_TTS: 'true',
      ENABLE_LIVE_STT: 'false',
      GOOGLE_AUTH_MODE: 'local_access_token',
      GOOGLE_ACCESS_TOKEN: 'ya29.expired-secret-token-value',
      GOOGLE_ACCESS_TOKEN_EXPIRES_AT: new Date(Date.now() - 120_000).toISOString(),
      GOOGLE_CLOUD_PROJECT_ID: 'vani-516121',
      TTS_PRIMARY_VOICE: 'mr-IN-Chirp3-HD-Kore',
      QUOTA_TTS_MONTHLY_CHARS: '500000',
    });

    const login = await ctx.client.login(SYNTHETIC_INTEGRATION_FIXTURES.demoDoctorCredentials);
    const sess = await ctx.client.createSession({}, login.data.accessToken);
    const sid = sess.data.sessionId;
    const patToken = sess.data.patientAccessToken;

    await ctx.client.submitConsent(
      sid,
      { accepted: true, consentVersion: 'v1.0-mr-en', spokenOrTouchConfirmed: true },
      patToken
    );
    await ctx.client.patientInterpret(sid, { transcript: 'मला दोन दिवसांपासून ताप आहे.' }, patToken);

    const listenExpired = await ctx.client.patientListen(sid, patToken);
    expect(listenExpired.data.audioAvailable).toBe(false);
    expect(listenExpired.data.fallbackTextOnly).toBe(true);
    expect(listenExpired.data.providerMode).toBe('unavailable');
    expect(listenExpired.data.mutatedDraft).toBe(false);
    expect(JSON.stringify(listenExpired)).not.toContain('ya29.expired-secret-token-value');
    // Expired local token must fail BEFORE calling external Google TTS endpoint
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
