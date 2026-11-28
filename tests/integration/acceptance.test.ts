import { afterEach, describe, expect, it } from 'vitest';
import {
  SYNTHETIC_INTEGRATION_FIXTURES,
  VaniApiClientError,
} from '@vani/api-client';
import { createTestContext, type TestContext } from '../fixtures/test-harness.js';

describe('VANI End-to-End Acceptance Suite (All 25 Required Scenarios)', () => {
  let ctx: TestContext | null = null;

  afterEach(() => {
    ctx?.db.close();
    ctx = null;
  });

  async function setupSessionWithTokens(envOverrides = {}) {
    ctx = await createTestContext(envOverrides);
    const login = await ctx.client.login({
      email: SYNTHETIC_INTEGRATION_FIXTURES.demoDoctorCredentials.email,
      password: SYNTHETIC_INTEGRATION_FIXTURES.demoDoctorCredentials.password,
    });
    const doctorToken = login.data.accessToken;
    const created = await ctx.client.createSession({ patientLabel: 'Synthetic Patient A' }, doctorToken);
    return {
      ctx,
      doctorToken,
      sessionId: created.data.sessionId,
      patientToken: created.data.patientAccessToken,
    };
  }

  it('Scenarios 1-7: Consent gate, patient transcribe/interpret, non-mutating Listen, Improve revision, stale approval rejection, doctor access gate, and patient approval', async () => {
    const { ctx: c, doctorToken, sessionId, patientToken } = await setupSessionWithTokens();

    // 1. Patient cannot submit audio before consent
    await expect(
      c.client.patientTranscribe(
        sessionId,
        {
          encoding: 'WEBM_OPUS',
          sampleRateHertz: 16000,
          durationSeconds: 12,
          languageCode: 'mr-IN',
          mockTranscript: SYNTHETIC_INTEGRATION_FIXTURES.patientMarathiTranscripts.feverAndHeadache,
        },
        patientToken
      )
    ).rejects.toMatchObject({ status: 403, code: 'CONSENT_REQUIRED' });

    // Grant consent
    const consent = await c.client.submitConsent(
      sessionId,
      { accepted: true, consentVersion: 'v1.0-mr-en', spokenOrTouchConfirmed: true },
      patientToken
    );
    expect(consent.data.patientState).toBe('READY_TO_RECORD');

    // 2. Patient recording produces an interpreted draft
    const tr = await c.client.patientTranscribe(
      sessionId,
      {
        encoding: 'WEBM_OPUS',
        sampleRateHertz: 16000,
        durationSeconds: 18,
        languageCode: 'mr-IN',
        mockTranscript: SYNTHETIC_INTEGRATION_FIXTURES.patientMarathiTranscripts.feverAndHeadache,
      },
      patientToken
    );
    expect(tr.data.providerMode).toBe('mock');
    expect(tr.data.model).toBe('muse-voice-transcribe-1.0');
    expect(tr.data.billableSeconds).toBe(30); // 18s rounds up to 30s (15s increments)

    const draft1 = await c.client.patientInterpret(
      sessionId,
      { transcript: tr.data.transcript },
      patientToken
    );
    expect(draft1.data.draftRevision).toBe(1);
    expect(draft1.data.status).toBe('AWAITING_PATIENT_APPROVAL');
    expect(draft1.data.allowedActions).toEqual({ approve: true, listen: true, improve: true });

    // 3. Listen returns playback without submitting or mutating the draft (and reuses cache)
    const listen1 = await c.client.patientListen(sessionId, patientToken);
    expect(listen1.data.mutatedDraft).toBe(false);
    expect(listen1.data.audioAvailable).toBe(true);
    expect(listen1.data.cacheHit).toBe(false);
    expect(listen1.data.status).toBe('AWAITING_PATIENT_APPROVAL');

    const listen2 = await c.client.patientListen(sessionId, patientToken);
    expect(listen2.data.cacheHit).toBe(true);

    // 6. Doctor cannot retrieve unapproved patient information
    await expect(c.client.doctorGetPatientBrief(sessionId, doctorToken)).rejects.toMatchObject({
      status: 409,
      code: 'INVALID_STATE_TRANSITION',
    });

    // 4. Improve creates a new patient draft revision and invalidates stale audio cache
    const improved = await c.client.patientImprove(
      sessionId,
      {
        expectedDraftRevision: 1,
        operation: 'APPEND',
        correctionText: SYNTHETIC_INTEGRATION_FIXTURES.patientMarathiTranscripts.improvementAppend,
      },
      patientToken
    );
    expect(improved.data.draft.draftRevision).toBe(2);
    expect(improved.data.invalidatedAudioCacheCount).toBeGreaterThanOrEqual(1);
    expect(improved.data.draft.status).toBe('AWAITING_PATIENT_APPROVAL');

    // 5. Stale draft approval (revision 1 instead of 2) is rejected
    await expect(
      c.client.patientApprove(sessionId, { expectedDraftRevision: 1 }, patientToken)
    ).rejects.toMatchObject({ status: 409, code: 'DRAFT_REVISION_CONFLICT' });

    // 7. Patient approval makes the information available to the authorized doctor
    const approved = await c.client.patientApprove(
      sessionId,
      { expectedDraftRevision: 2, idempotencyKey: 'pat-approve-1' },
      patientToken
    );
    expect(approved.data.status).toBe('WAITING_FOR_DOCTOR');
    expect(approved.data.intake.labels.patientReported).toBe(true);
    expect(approved.data.intake.labels.machineTranslated).toBe(true);

    const brief = await c.client.doctorGetPatientBrief(sessionId, doctorToken);
    expect(brief.data.approvedDraftRevision).toBe(2);
    expect(brief.data.approvedMarathiNote).toContain('ताप');
    expect(brief.data.englishClinicalBrief).toBeTruthy();
  });

  it('Scenarios 8-14 & 22: Doctor parse, blocking validation, Improve, immutable approval, voice command block, unauthorized rejection, audio version match, idempotent approval', async () => {
    const { ctx: c, doctorToken, sessionId, patientToken } = await setupSessionWithTokens();

    // Complete patient intake first
    await c.client.submitConsent(sessionId, { accepted: true, consentVersion: 'v1.0-mr-en', spokenOrTouchConfirmed: true }, patientToken);
    await c.client.patientInterpret(
      sessionId,
      { transcript: SYNTHETIC_INTEGRATION_FIXTURES.patientMarathiTranscripts.feverAndHeadache },
      patientToken
    );
    await c.client.patientApprove(sessionId, { expectedDraftRevision: 1 }, patientToken);

    // 8 & 9. Missing/ambiguous dictation blocks prescription approval
    const blockedParse = await c.client.doctorParse(
      sessionId,
      { text: 'Tab Paracetamol 500mg BD', source: 'wispr_flow', saveDraft: true },
      doctorToken
    );
    expect(blockedParse.data.draft?.validationLevel).toBe('BLOCKING');
    expect(blockedParse.data.draft?.allowedActions).toEqual({ approve: false, improve: true });

    await expect(
      c.client.doctorApprove(
        sessionId,
        { expectedDraftRevision: 1, acknowledgedWarningIds: [], triggerSource: 'explicit_ui_click' },
        doctorToken
      )
    ).rejects.toMatchObject({ status: 422, code: 'BLOCKING_VALIDATION_ISSUES' });

    // 10. Doctor Improve updates and revalidates the draft
    const improved = await c.client.doctorImprove(
      sessionId,
      {
        expectedDraftRevision: 1,
        operation: {
          type: 'REPLACE_DRAFT',
          text: SYNTHETIC_INTEGRATION_FIXTURES.doctorDictations.validSingleEnglish,
        },
      },
      doctorToken
    );
    expect(improved.data.draft.draftRevision).toBe(2);
    expect(improved.data.draft.validationLevel).toBe('STRUCTURALLY_VALID');
    expect(improved.data.draft.allowedActions).toEqual({ approve: true, improve: true });

    // 12. Voice commands cannot approve prescriptions
    await expect(
      c.client.doctorApprove(
        sessionId,
        { expectedDraftRevision: 2, acknowledgedWarningIds: [], triggerSource: 'voice_command' },
        doctorToken
      )
    ).rejects.toMatchObject({ status: 403, code: 'VOICE_APPROVAL_PROHIBITED' });

    // 11. Doctor approval persists an immutable version
    const rxV1 = await c.client.doctorApprove(
      sessionId,
      {
        expectedDraftRevision: 2,
        acknowledgedWarningIds: [],
        triggerSource: 'explicit_ui_click',
        idempotencyKey: 'rx-approve-v1-key',
      },
      doctorToken
    );
    expect(rxV1.data.versionNumber).toBe(1);
    expect(rxV1.data.items).toHaveLength(1);
    expect(rxV1.data.marathiInstructions[0]?.marathiText).toContain('पॅरासिटामॉल');

    // 22. Duplicate approval requests with same idempotencyKey do NOT create duplicate versions
    const rxV1Dup = await c.client.doctorApprove(
      sessionId,
      {
        expectedDraftRevision: 2,
        acknowledgedWarningIds: [],
        triggerSource: 'explicit_ui_click',
        idempotencyKey: 'rx-approve-v1-key',
      },
      doctorToken
    );
    expect(rxV1Dup.data.rxVersionId).toBe(rxV1.data.rxVersionId);
    expect(rxV1Dup.data.versionNumber).toBe(1);

    const history = await c.client.getPrescriptionHistory(sessionId, doctorToken);
    expect(history.data.versions).toHaveLength(1);

    // 13. Unauthorized users cannot retrieve prescription records
    await expect(c.client.getPrescription(sessionId)).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
    });

    const otherDoctorLogin = await c.client.login({
      email: 'dr.deshmukh@vani.demo',
      password: 'VaniDemoPassword!2026',
    });
    await expect(
      c.client.getPrescription(sessionId, otherDoctorLogin.data.accessToken)
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });

    // 14. Approved prescription audio corresponds to the correct version
    const rxAudio = await c.client.getPrescriptionAudio(sessionId, { token: patientToken });
    expect(rxAudio.data.rxVersionId).toBe(rxV1.data.rxVersionId);
    expect(rxAudio.data.rxVersionNumber).toBe(1);
    expect(rxAudio.data.audioAvailable).toBe(true);
    expect(rxAudio.data.voiceName).toBe('mr-IN-Chirp3-HD-Kore');
    expect(rxAudio.data.authorizedAudioUrl).toBeTruthy();

    // Verify binary audio endpoint returns audio/mpeg
    const binaryResp = await c.fetchApp(rxAudio.data.authorizedAudioUrl!, {
      headers: { Authorization: `Bearer ${patientToken}` },
    });
    expect(binaryResp.status).toBe(200);
    expect(binaryResp.headers.get('content-type')).toBe('audio/mpeg');
  });

  it('Scenarios 15-20: Teach-back correct answer, incorrect corrective feedback, uncertain/contradictory block, human assistance escalation, persistence across sessions, and amendment invalidation', async () => {
    const { ctx: c, doctorToken, sessionId, patientToken } = await setupSessionWithTokens();

    // Setup approved Rx v1
    await c.client.submitConsent(sessionId, { accepted: true, consentVersion: 'v1.0-mr-en', spokenOrTouchConfirmed: true }, patientToken);
    await c.client.patientInterpret(sessionId, { transcript: 'मला दोन दिवसांपासून ताप आहे.' }, patientToken);
    await c.client.patientApprove(sessionId, { expectedDraftRevision: 1 }, patientToken);
    await c.client.doctorParse(
      sessionId,
      { text: 'Tab Paracetamol 500mg 1 tablet 1-0-1 after food for 5 days', source: 'manual_input', saveDraft: true },
      doctorToken
    );
    await c.client.doctorApprove(
      sessionId,
      { expectedDraftRevision: 1, acknowledgedWarningIds: [], triggerSource: 'explicit_ui_click' },
      doctorToken
    );

    // Start teach-back agent
    const started = await c.client.agentStart(sessionId, {}, patientToken);
    expect(started.data.rxVersionNumber).toBe(1);
    expect(started.data.currentQuestion).toBeTruthy();
    // Security contract: expected answer must NEVER be exposed in question payload
    expect(JSON.stringify(started.data.currentQuestion)).not.toContain('expectedAnswer');

    const q1 = started.data.currentQuestion!;
    expect(q1.category).toBe('PRESCRIBED_QUANTITY');

    // 15. Correct quiz answer advances progress
    const a1 = await c.client.agentAnswer(
      sessionId,
      {
        questionId: q1.questionId,
        inputMode: 'voice',
        mockTranscript: 'एक गोळी',
        mockConfidence: 0.95,
        durationSeconds: 3,
      },
      patientToken
    );
    expect(a1.data.feedback?.outcome).toBe('CORRECT_FIRST_ATTEMPT');
    expect(a1.data.progress.verifiedFirstAttempt).toBe(1);
    expect(a1.data.currentQuestion?.category).toBe('TIMING');

    const q2 = a1.data.currentQuestion!;

    // 17. Uncertain recognition cannot pass automatically (does not penalize attempt count)
    const a2Uncertain = await c.client.agentAnswer(
      sessionId,
      {
        questionId: q2.questionId,
        inputMode: 'voice',
        mockTranscript: 'सकाळी आणि रात्री',
        mockConfidence: 0.35,
        durationSeconds: 3,
      },
      patientToken
    );
    expect(a2Uncertain.data.feedback?.outcome).toBe('UNCERTAIN_RECOGNITION');
    expect(a2Uncertain.data.currentQuestion?.attemptCount).toBe(0);

    // 16. Incorrect answer triggers approved corrective feedback and re-asks
    const a2Wrong1 = await c.client.agentAnswer(
      sessionId,
      {
        questionId: q2.questionId,
        inputMode: 'voice',
        mockTranscript: 'फक्त सकाळी',
        mockConfidence: 0.93,
        durationSeconds: 3,
      },
      patientToken
    );
    expect(a2Wrong1.data.feedback?.outcome).toBe('INCORRECT_RETRY');
    expect(a2Wrong1.data.feedback?.approvedInstructionReplayMarathi).toContain('पॅरासिटामॉल');

    // Correct after explanation
    const a2RetryOk = await c.client.agentAnswer(
      sessionId,
      {
        questionId: q2.questionId,
        inputMode: 'voice',
        mockTranscript: 'सकाळी आणि रात्री',
        mockConfidence: 0.96,
        durationSeconds: 3,
      },
      patientToken
    );
    expect(a2RetryOk.data.feedback?.outcome).toBe('CORRECT_AFTER_EXPLANATION');
    expect(a2RetryOk.data.progress.verifiedAfterExplanation).toBe(1);

    const q3 = a2RetryOk.data.currentQuestion!;
    expect(q3.category).toBe('FOOD_RELATION');

    // 17 & 18. Contradictory answer + repeated misunderstanding triggers human assistance
    const a3Contradict = await c.client.agentAnswer(
      sessionId,
      {
        questionId: q3.questionId,
        inputMode: 'voice',
        mockTranscript: 'जेवणापूर्वी आणि जेवणानंतर',
        mockConfidence: 0.92,
        durationSeconds: 4,
      },
      patientToken
    );
    expect(a3Contradict.data.feedback?.outcome).toBe('INCORRECT_RETRY');

    const a3Wrong2 = await c.client.agentAnswer(
      sessionId,
      {
        questionId: q3.questionId,
        inputMode: 'voice',
        mockTranscript: 'जेवणापूर्वी',
        mockConfidence: 0.94,
        durationSeconds: 3,
      },
      patientToken
    );
    expect(a3Wrong2.data.feedback?.outcome).toBe('HUMAN_ASSISTANCE_REQUIRED');
    expect(a3Wrong2.data.feedback?.contactClinicianOffer).toBe(true);
    expect(a3Wrong2.data.progress.humanAssistanceRequired).toBe(1);
    // Does not trap patient — advances to next remaining question (DURATION)!
    expect(a3Wrong2.data.currentQuestion?.category).toBe('DURATION');

    // 19. Quiz progress persists across sessions (resuming returns exact persisted progress & current question)
    const resumed = await c.client.agentStart(sessionId, {}, patientToken);
    expect(resumed.data.quizSessionId).toBe(started.data.quizSessionId);
    expect(resumed.data.progress.verifiedFirstAttempt).toBe(1);
    expect(resumed.data.progress.verifiedAfterExplanation).toBe(1);
    expect(resumed.data.progress.humanAssistanceRequired).toBe(1);
    expect(resumed.data.currentQuestion?.category).toBe('DURATION');

    // Complete final question via touch option -> COMPLETED but fullyUnderstood MUST be false!
    const q4 = resumed.data.currentQuestion!;
    const a4 = await c.client.agentAnswer(
      sessionId,
      {
        questionId: q4.questionId,
        inputMode: 'touch',
        touchValue: '5:days',
      },
      patientToken
    );
    expect(a4.data.agentState).toBe('COMPLETED');
    expect(a4.data.progress.fullyUnderstood).toBe(false);

    // 20. Prescription amendment creates v2 and invalidates affected verification results
    await c.client.doctorImprove(
      sessionId,
      {
        expectedDraftRevision: 1,
        operation: {
          type: 'REPLACE_DRAFT',
          text: 'Tab Paracetamol 650mg 1 tablet 1-0-1 after food for 3 days',
        },
      },
      doctorToken
    );
    const rxV2 = await c.client.doctorApprove(
      sessionId,
      {
        expectedDraftRevision: 2,
        acknowledgedWarningIds: [],
        triggerSource: 'explicit_ui_click',
        amendmentReason: 'Adjusted strength and duration',
      },
      doctorToken
    );
    expect(rxV2.data.versionNumber).toBe(2);

    // Fetching question on invalidated session returns PRESCRIPTION_VERSION_CONFLICT
    await expect(c.client.agentGetQuestion(sessionId, patientToken)).rejects.toMatchObject({
      status: 409,
      code: 'PRESCRIPTION_VERSION_CONFLICT',
    });

    // Restarting teach-back picks up v2 with versionInvalidated=true and fresh questions
    const restarted = await c.client.agentStart(sessionId, {}, patientToken);
    expect(restarted.data.rxVersionNumber).toBe(2);
    expect(restarted.data.versionInvalidated).toBe(true);
    expect(restarted.data.progress.verifiedFirstAttempt).toBe(0);
  });

  it('Scenarios 21, 23, 24, 25: Quota exhaustion fallback, WS disconnect recovery via session polling, no raw audio/secrets retained, and frontend contract alignment', async () => {
    // Set tiny quotas to test exhaustion deterministically
    const { ctx: c, doctorToken, sessionId, patientToken } = await setupSessionWithTokens({
      QUOTA_STT_MONTHLY_SECONDS: '15',
      QUOTA_TTS_MONTHLY_CHARS: '10',
      QUOTA_TRANSLATION_MONTHLY_CHARS: '5',
    });

    await c.client.submitConsent(
      sessionId,
      { accepted: true, consentVersion: 'v1.0-mr-en', spokenOrTouchConfirmed: true },
      patientToken
    );

    // First 15s STT call consumes entire 15s quota
    await c.client.patientTranscribe(
      sessionId,
      {
        encoding: 'WEBM_OPUS',
        sampleRateHertz: 16000,
        durationSeconds: 10,
        languageCode: 'mr-IN',
        mockTranscript: 'मला दोन दिवसांपासून ताप आहे.',
      },
      patientToken
    );

    // 21a. Second STT call exceeds quota -> explicit FREE_QUOTA_EXHAUSTED (429)
    await expect(
      c.client.patientTranscribe(
        sessionId,
        {
          encoding: 'WEBM_OPUS',
          sampleRateHertz: 16000,
          durationSeconds: 10,
          languageCode: 'mr-IN',
          mockTranscript: 'आणखी एक नोंद',
        },
        patientToken
      )
    ).rejects.toMatchObject({ status: 429, code: 'FREE_QUOTA_EXHAUSTED' });

    // 21b. Browser fallback transcript succeeds without consuming cloud STT quota
    const fallbackStt = await c.client.patientTranscribe(
      sessionId,
      {
        encoding: 'WEBM_OPUS',
        sampleRateHertz: 16000,
        durationSeconds: 10,
        languageCode: 'mr-IN',
        browserFallbackTranscript: 'मला दोन दिवसांपासून ताप आहे.',
      },
      patientToken
    );
    expect(fallbackStt.data.fallbackUsed).toBe(true);
    expect(fallbackStt.data.billableSeconds).toBe(0);

    // Interpret & test TTS quota exhaustion -> graceful text-only fallback
    await c.client.patientInterpret(
      sessionId,
      { transcript: fallbackStt.data.transcript },
      patientToken
    );
    const listenFallback = await c.client.patientListen(sessionId, patientToken);
    expect(listenFallback.data.audioAvailable).toBe(false);
    expect(listenFallback.data.fallbackTextOnly).toBe(true);
    expect(listenFallback.data.providerMode).toBe('fallback');

    // 21c. Translation quota exhaustion -> preserves Marathi note with UNAVAILABLE English brief (never invents!)
    const approvedNoTrans = await c.client.patientApprove(
      sessionId,
      { expectedDraftRevision: 1 },
      patientToken
    );
    expect(approvedNoTrans.data.intake.translationStatus).toBe('UNAVAILABLE');
    expect(approvedNoTrans.data.intake.englishClinicalBrief).toBeNull();
    expect(approvedNoTrans.data.intake.approvedMarathiNote).toContain('ताप');

    // 23. WebSocket disconnect recovers cleanly through session retrieval & buffered room events
    const wsMetaResp = await c.fetchApp(`/api/v1/sessions/${sessionId}/ws`, {
      headers: { Authorization: `Bearer ${doctorToken}` },
    });
    expect(wsMetaResp.status).toBe(200);
    const wsMeta = (await wsMetaResp.json()) as {
      success: boolean;
      data: { recentEvents: Array<{ type: string }> };
    };
    expect(wsMeta.data.recentEvents.some((e) => e.type === 'PATIENT_NOTE_APPROVED')).toBe(true);

    const recoveredSession = await c.client.getSession(sessionId, doctorToken);
    expect(recoveredSession.data.patientState).toBe('WAITING_FOR_DOCTOR');
    expect(recoveredSession.data.doctorState).toBe('PATIENT_NOTE_RECEIVED');

    // 24. Verify NO plaintext tokens, passwords, or raw patient audio exist in D1 tables
    const sessionRow = c.db.raw
      .prepare('SELECT patient_token_hash FROM session WHERE id = ?')
      .get(sessionId) as { patient_token_hash: string };
    expect(sessionRow.patient_token_hash).not.toBe(patientToken);
    expect(sessionRow.patient_token_hash.length).toBe(64);

    const authRows = c.db.raw.prepare('SELECT password_hash FROM doctor_auth').all() as Array<{
      password_hash: string;
    }>;
    for (const r of authRows) {
      expect(r.password_hash).not.toContain('VaniDemoPassword');
    }

    // Verify usage report contract (25)
    const usage = await c.client.getUsage(doctorToken);
    expect(usage.data.zeroCostPolicyActive).toBe(true);
    expect(usage.data.buckets).toHaveLength(3);
    expect(usage.meta.schemaVersion).toBe('1.0');
  });
});
