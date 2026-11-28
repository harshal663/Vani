import { generateId, nowIso, TEMPLATE_VERSION, VaniError } from '@vani/shared';
import {
  computeTeachbackProgress,
  evaluateTeachbackAnswer,
  generateTeachbackQuestions,
  type ExpectedTeachbackAnswer,
} from '@vani/teachback';
import { FIXED_MARATHI_PROMPTS } from '@vani/templates';
import type {
  AgentState,
  TeachbackAgentResponse,
  TeachbackAnswerRequest,
  TeachbackFeedback,
  TeachbackQuestionCategory,
  TeachbackQuestionPublic,
  TeachbackQuestionStatus,
  TeachbackReplayRequest,
  TeachbackStartRequest,
  TeachbackTouchOption,
} from '@vani/schema';
import type { RuntimeConfig, VaniEnv } from '../config/env.js';
import { computeSttBillableSeconds, createSttProvider } from '../providers/stt.js';
import type {
  SessionRow,
  TeachbackQuestionRow,
  TeachbackSessionRow,
  VaniRepository,
} from '../repositories/db.js';
import { AudioService } from './audio-service.js';
import { DoctorService } from './doctor-service.js';
import { emitSessionEvent } from './event-emitter.js';
import { QuotaService } from './quota-service.js';

export class TeachbackService {
  constructor(
    private readonly repo: VaniRepository,
    private readonly env: VaniEnv,
    private readonly config: RuntimeConfig,
    private readonly quota: QuotaService,
    private readonly audio: AudioService,
    private readonly doctorService: DoctorService
  ) {}

  private async toPublicQuestion(
    sessionId: string,
    row: TeachbackQuestionRow
  ): Promise<TeachbackQuestionPublic> {
    const audioRes = await this.audio.getOrSynthesize({
      sessionId,
      scope: 'teachback',
      referenceId: row.id,
      referenceVersion: 1,
      text: row.question_text_marathi,
      templateVersion: row.template_version,
    });

    // CRITICAL: NEVER expose expected_answer_json in the public question payload!
    return {
      questionId: row.id,
      itemId: row.rx_item_id,
      medicineDisplayName: row.medicine_display_name,
      category: row.category as TeachbackQuestionCategory,
      questionTextMarathi: row.question_text_marathi,
      authorizedAudioUrl: audioRes.authorizedAudioUrl,
      audioDataUrl: audioRes.audioDataUrl,
      audioProviderMode: audioRes.providerMode,
      attemptCount: row.attempt_count,
      status: row.status as TeachbackQuestionStatus,
      touchOptions: JSON.parse(row.touch_options_json) as TeachbackTouchOption[],
      templateId: row.template_id,
      templateVersion: row.template_version,
    };
  }

  private findNextOpenQuestion(questions: TeachbackQuestionRow[]): TeachbackQuestionRow | null {
    return (
      questions.find(
        (q) =>
          q.status === 'PENDING' ||
          q.status === 'ASKED' ||
          q.status === 'UNVERIFIED'
      ) ?? null
    );
  }

  private computeNextActions(
    agentState: AgentState,
    hasHumanAssistance: boolean
  ): TeachbackAgentResponse['nextAvailableActions'] {
    if (agentState === 'COMPLETED') {
      return hasHumanAssistance
        ? ['VIEW_SUMMARY', 'VOLUNTARY_RETRY', 'CONTACT_DOCTOR_OR_PHARMACIST']
        : ['VIEW_SUMMARY'];
    }
    if (agentState === 'HUMAN_ASSISTANCE_REQUIRED') {
      return ['CONTACT_DOCTOR_OR_PHARMACIST', 'REPLAY_INSTRUCTION', 'VOLUNTARY_RETRY', 'ANSWER_TOUCH'];
    }
    return ['ANSWER_VOICE', 'ANSWER_TOUCH', 'REPLAY_INSTRUCTION'];
  }

  async start(session: SessionRow, req: TeachbackStartRequest): Promise<TeachbackAgentResponse> {
    const latestRxRow = await this.repo.getLatestRxVersion(session.id);
    if (!latestRxRow) {
      throw new VaniError({
        code: 'INVALID_STATE_TRANSITION',
        status: 409,
        message: 'Teach-back agent cannot start until a doctor-approved prescription exists.',
      });
    }

    const existingActive = await this.repo.getActiveTeachbackSession(session.id);
    if (existingActive && existingActive.rx_version_id === latestRxRow.id && !req.forceRestart) {
      // Resume persisted session across reconnects/restarts
      return this.buildResponse(session.id, existingActive, latestRxRow.marathi_full_summary, null, false);
    }

    const previousAny = await this.repo.getLatestTeachbackSession(session.id);
    const versionInvalidated = Boolean(
      previousAny && previousAny.rx_version_id !== latestRxRow.id
    );

    const hydratedRx = await this.doctorService.hydrateRxVersion(latestRxRow);
    const generated = generateTeachbackQuestions(hydratedRx.items);
    const now = nowIso();
    const tbSessionId = generateId('tbs');
    const firstQuestion = generated[0] ?? null;

    const initialState: AgentState = firstQuestion ? 'AWAITING_ANSWER' : 'COMPLETED';

    const tbSessionRow: TeachbackSessionRow = {
      id: tbSessionId,
      session_id: session.id,
      rx_version_id: latestRxRow.id,
      rx_version_number: latestRxRow.version_number,
      agent_state: initialState,
      current_question_id: firstQuestion?.questionId ?? null,
      is_active: 1,
      invalidated_by_rx_version_id: null,
      created_at: now,
      updated_at: now,
    };

    const questionRows: TeachbackQuestionRow[] = generated.map((q, idx) => ({
      id: q.questionId,
      teachback_session_id: tbSessionId,
      rx_item_id: q.rxItemId,
      question_order: q.questionOrder,
      category: q.category,
      medicine_display_name: q.medicineDisplayName,
      question_text_marathi: q.questionTextMarathi,
      approved_instruction_marathi: q.approvedInstructionMarathi,
      expected_answer_json: JSON.stringify(q.expectedAnswer),
      touch_options_json: JSON.stringify(q.touchOptions),
      template_id: q.templateId,
      template_version: q.templateVersion,
      status: idx === 0 ? 'ASKED' : 'PENDING',
      attempt_count: 0,
      updated_at: now,
    }));

    await this.repo.createTeachbackSessionWithQuestions(tbSessionRow, questionRows);

    await this.repo.writeAudit({
      clinicId: session.clinic_id,
      sessionId: session.id,
      actorRole: 'patient',
      actorId: `patient:${session.id}`,
      action: 'TEACHBACK_STARTED',
      resourceType: 'teachback_session',
      resourceId: tbSessionId,
      metadata: {
        rxVersionNumber: latestRxRow.version_number,
        questionCount: questionRows.length,
        versionInvalidated,
      },
    });

    await emitSessionEvent(this.env, {
      type: 'TEACHBACK_STARTED',
      sessionId: session.id,
      actorRole: 'patient',
      payload: {
        quizSessionId: tbSessionId,
        rxVersionNumber: latestRxRow.version_number,
        totalQuestions: questionRows.length,
      },
    });

    return this.buildResponse(
      session.id,
      tbSessionRow,
      latestRxRow.marathi_full_summary,
      null,
      versionInvalidated
    );
  }

  async getCurrentQuestion(session: SessionRow): Promise<TeachbackAgentResponse> {
    const latestRx = await this.repo.getLatestRxVersion(session.id);
    if (!latestRx) {
      throw new VaniError({ code: 'NOT_FOUND', status: 404, message: 'No approved prescription found.' });
    }

    const active = await this.repo.getActiveTeachbackSession(session.id);
    if (!active) {
      const prev = await this.repo.getLatestTeachbackSession(session.id);
      if (prev && prev.invalidated_by_rx_version_id) {
        throw new VaniError({
          code: 'PRESCRIPTION_VERSION_CONFLICT',
          status: 409,
          message: 'Prescription was amended. Call POST /agent/start to verify understanding of the updated prescription version.',
        });
      }
      throw new VaniError({
        code: 'INVALID_STATE_TRANSITION',
        status: 409,
        message: 'Teach-back quiz has not been started yet. Call POST /agent/start first.',
      });
    }

    if (active.rx_version_id !== latestRx.id) {
      throw new VaniError({
        code: 'PRESCRIPTION_VERSION_CONFLICT',
        status: 409,
        message: 'Active teach-back session belongs to a superseded prescription version. Start a new session for the latest version.',
      });
    }

    return this.buildResponse(session.id, active, latestRx.marathi_full_summary, null, false);
  }

  async submitAnswer(
    session: SessionRow,
    req: TeachbackAnswerRequest
  ): Promise<TeachbackAgentResponse> {
    const latestRx = await this.repo.getLatestRxVersion(session.id);
    if (!latestRx) {
      throw new VaniError({ code: 'NOT_FOUND', status: 404, message: 'No approved prescription found.' });
    }

    const active = await this.repo.getActiveTeachbackSession(session.id);
    if (!active) {
      const prev = await this.repo.getLatestTeachbackSession(session.id);
      if (prev && prev.invalidated_by_rx_version_id) {
        throw new VaniError({
          code: 'PRESCRIPTION_VERSION_CONFLICT',
          status: 409,
          message: 'Prescription was amended; previous quiz results were invalidated. Restart teach-back for the latest prescription.',
        });
      }
      throw new VaniError({
        code: 'INVALID_STATE_TRANSITION',
        status: 409,
        message: 'No active teach-back session. Call POST /agent/start first.',
      });
    }

    if (active.rx_version_id !== latestRx.id) {
      throw new VaniError({
        code: 'PRESCRIPTION_VERSION_CONFLICT',
        status: 409,
        message: 'Prescription version changed; restart teach-back for the latest approved version.',
      });
    }

    const questions = await this.repo.listTeachbackQuestions(active.id);
    const targetQuestion = questions.find((q) => q.id === req.questionId);
    if (!targetQuestion) {
      throw new VaniError({
        code: 'NOT_FOUND',
        status: 404,
        message: 'Teach-back question not found in the active quiz session.',
      });
    }

    // Duplicate request protection via idempotency key
    if (req.idempotencyKey) {
      const existingAttempt = await this.repo.findTeachbackAttemptByIdempotency(
        targetQuestion.id,
        req.idempotencyKey
      );
      if (existingAttempt) {
        return this.buildResponse(session.id, active, latestRx.marathi_full_summary, null, false);
      }
    }

    if (
      targetQuestion.status === 'VERIFIED_FIRST_ATTEMPT' ||
      targetQuestion.status === 'VERIFIED_AFTER_EXPLANATION'
    ) {
      throw new VaniError({
        code: 'INVALID_STATE_TRANSITION',
        status: 409,
        message: 'This question has already been verified.',
      });
    }

    if (targetQuestion.status === 'HUMAN_ASSISTANCE_REQUIRED' && !req.voluntaryRetry) {
      throw new VaniError({
        code: 'HUMAN_ASSISTANCE_REQUIRED',
        status: 409,
        message: 'This question requires human explanation. Pass voluntaryRetry: true to retry voluntarily, or proceed to remaining questions.',
      });
    }

    let rawAnswerText = req.textAnswer ?? '';
    let recognitionConfidence: number | undefined = req.mockConfidence;
    let confidenceAvailable = typeof req.mockConfidence === 'number';

    if (req.inputMode === 'voice') {
      const dur = req.durationSeconds ?? 5;
      const billable = computeSttBillableSeconds(dur, this.config.enableLiveStt ? 'muse' : 'mock');
      await this.quota.reserveOrThrow('stt', billable);
      const stt = createSttProvider(this.config);
      const sttRes = await stt.transcribe({
        audioBase64: req.audioBase64,
        encoding: req.encoding ?? 'WAV',
        sampleRateHertz: req.sampleRateHertz ?? this.config.museSttSampleRate,
        durationSeconds: dur,
        languageCode: 'mr-IN',
        model: this.config.museSttModel as 'muse-voice-transcribe-1.0',
        purpose: 'teachback_answer',
        mockTranscript: req.mockTranscript,
        mockConfidence: req.mockConfidence,
      });
      rawAnswerText = sttRes.transcript;
      recognitionConfidence = sttRes.confidence ?? undefined;
      confidenceAvailable = sttRes.confidenceAvailable;
    }

    const expectedAnswer = JSON.parse(targetQuestion.expected_answer_json) as ExpectedTeachbackAnswer;
    const evaluation = evaluateTeachbackAnswer({
      expectedAnswer,
      approvedInstructionMarathi: targetQuestion.approved_instruction_marathi,
      currentAttemptCount: targetQuestion.attempt_count,
      inputMode: req.inputMode,
      rawAnswerText,
      touchValue: req.touchValue,
      recognitionConfidence,
      confidenceAvailable,
    });

    // Compute updated question states to determine next question and agent state
    const updatedQuestions = questions.map((q) =>
      q.id === targetQuestion.id
        ? { ...q, status: evaluation.newQuestionStatus, attempt_count: evaluation.newAttemptCount }
        : q
    );

    let nextQuestion: TeachbackQuestionRow | null = null;
    let newAgentState: AgentState;

    if (
      evaluation.outcome === 'CORRECT_FIRST_ATTEMPT' ||
      evaluation.outcome === 'CORRECT_AFTER_EXPLANATION'
    ) {
      nextQuestion = this.findNextOpenQuestion(updatedQuestions);
      newAgentState = nextQuestion ? 'AWAITING_ANSWER' : 'COMPLETED';
    } else if (evaluation.outcome === 'UNCERTAIN_RECOGNITION' || evaluation.outcome === 'INCORRECT_RETRY') {
      nextQuestion = updatedQuestions.find((q) => q.id === targetQuestion.id) ?? null;
      newAgentState = 'AWAITING_ANSWER';
    } else {
      // HUMAN_ASSISTANCE_REQUIRED — do not trap patient; advance to other open questions or complete with human-assistance status
      nextQuestion = this.findNextOpenQuestion(updatedQuestions);
      newAgentState = nextQuestion ? 'AWAITING_ANSWER' : 'COMPLETED';
    }

    const attemptId = generateId('tba');
    await this.repo.recordTeachbackAttemptAtomic({
      attempt: {
        id: attemptId,
        teachback_session_id: active.id,
        question_id: targetQuestion.id,
        attempt_number: evaluation.newAttemptCount,
        input_mode: req.inputMode,
        normalized_answer_summary: evaluation.normalizedSummary,
        outcome: evaluation.outcome,
        recognition_confidence: recognitionConfidence ?? null,
        idempotency_key: req.idempotencyKey ?? null,
        created_at: nowIso(),
      },
      questionId: targetQuestion.id,
      newQuestionStatus: evaluation.newQuestionStatus,
      newAttemptCount: evaluation.newAttemptCount,
      teachbackSessionId: active.id,
      sessionId: session.id,
      newAgentState,
      nextQuestionId: nextQuestion?.id ?? null,
      humanAssistanceRequired: evaluation.outcome === 'HUMAN_ASSISTANCE_REQUIRED',
    });

    const progress = computeTeachbackProgress(
      updatedQuestions.map((q) => q.status as TeachbackQuestionStatus)
    );

    await this.repo.writeAudit({
      clinicId: session.clinic_id,
      sessionId: session.id,
      actorRole: 'patient',
      actorId: `patient:${session.id}`,
      action: 'TEACHBACK_ANSWER_EVALUATED',
      resourceType: 'teachback_question',
      resourceId: targetQuestion.id,
      metadata: {
        category: targetQuestion.category,
        inputMode: req.inputMode,
        outcome: evaluation.outcome,
        attemptCount: evaluation.newAttemptCount,
      },
    });

    await emitSessionEvent(this.env, {
      type: 'TEACHBACK_PROGRESS_UPDATED',
      sessionId: session.id,
      actorRole: 'patient',
      payload: {
        quizSessionId: active.id,
        questionId: targetQuestion.id,
        outcome: evaluation.outcome,
        progress,
      },
    });

    if (evaluation.outcome === 'HUMAN_ASSISTANCE_REQUIRED') {
      await emitSessionEvent(this.env, {
        type: 'HUMAN_ASSISTANCE_REQUIRED',
        sessionId: session.id,
        actorRole: 'system',
        payload: {
          quizSessionId: active.id,
          questionId: targetQuestion.id,
          medicineDisplayName: targetQuestion.medicine_display_name,
          category: targetQuestion.category,
        },
      });
    }

    if (newAgentState === 'COMPLETED') {
      await emitSessionEvent(this.env, {
        type: 'TEACHBACK_COMPLETED',
        sessionId: session.id,
        actorRole: 'patient',
        payload: {
          quizSessionId: active.id,
          rxVersionNumber: active.rx_version_number,
          progress,
        },
      });
    }

    const feedbackAudio = await this.audio.getOrSynthesize({
      sessionId: session.id,
      scope: 'teachback',
      referenceId: attemptId,
      referenceVersion: evaluation.newAttemptCount || 1,
      text: evaluation.feedbackTextMarathi,
      templateVersion: TEMPLATE_VERSION,
      fixedPromptId:
        evaluation.outcome === 'CORRECT_FIRST_ATTEMPT'
          ? 'UI_TEACHBACK_AFFIRM_FIRST'
          : evaluation.outcome === 'CORRECT_AFTER_EXPLANATION'
            ? 'UI_TEACHBACK_AFFIRM_RETRY'
            : evaluation.outcome === 'UNCERTAIN_RECOGNITION'
              ? 'UI_TEACHBACK_UNCERTAIN_RECOGNITION'
              : undefined,
    });

    const feedback: TeachbackFeedback = {
      outcome: evaluation.outcome,
      feedbackTextMarathi: evaluation.feedbackTextMarathi,
      approvedInstructionReplayMarathi: evaluation.approvedInstructionReplayMarathi,
      authorizedAudioUrl: feedbackAudio.authorizedAudioUrl,
      audioDataUrl: feedbackAudio.audioDataUrl,
      audioProviderMode: feedbackAudio.providerMode,
      contactClinicianOffer: evaluation.contactClinicianOffer,
    };

    const refreshedActive = (await this.repo.getActiveTeachbackSession(session.id))!;
    return this.buildResponse(session.id, refreshedActive, latestRx.marathi_full_summary, feedback, false);
  }

  async replayInstruction(
    session: SessionRow,
    req: TeachbackReplayRequest
  ): Promise<{
    sessionId: string;
    rxVersionNumber: number;
    replayedTextMarathi: string;
    audioAvailable: boolean;
    authorizedAudioUrl: string | null;
    audioDataUrl: string | null;
    providerMode: string;
  }> {
    const latestRx = await this.repo.getLatestRxVersion(session.id);
    if (!latestRx) {
      throw new VaniError({ code: 'NOT_FOUND', status: 404, message: 'No approved prescription found.' });
    }

    let textToReplay = latestRx.marathi_full_summary;
    let refId = latestRx.id;

    const active = await this.repo.getActiveTeachbackSession(session.id);
    if (active) {
      const questions = await this.repo.listTeachbackQuestions(active.id);
      const q =
        (req.questionId ? questions.find((x) => x.id === req.questionId) : null) ??
        (active.current_question_id ? questions.find((x) => x.id === active.current_question_id) : null);
      if (q) {
        textToReplay = q.approved_instruction_marathi;
        refId = q.id;
      }
    }

    const audioRes = await this.audio.getOrSynthesize({
      sessionId: session.id,
      scope: 'prescription',
      referenceId: refId,
      referenceVersion: latestRx.version_number,
      text: textToReplay,
      templateVersion: latestRx.template_version,
    });

    return {
      sessionId: session.id,
      rxVersionNumber: latestRx.version_number,
      replayedTextMarathi: textToReplay,
      audioAvailable: audioRes.audioAvailable,
      authorizedAudioUrl: audioRes.authorizedAudioUrl,
      audioDataUrl: audioRes.audioDataUrl,
      providerMode: audioRes.providerMode,
    };
  }

  async getProgress(session: SessionRow) {
    const active = await this.repo.getActiveTeachbackSession(session.id);
    const latestAny = active ?? (await this.repo.getLatestTeachbackSession(session.id));
    if (!latestAny) {
      return {
        quizSessionId: null,
        sessionId: session.id,
        rxVersionNumber: 0,
        agentState: 'NOT_STARTED' as AgentState,
        versionInvalidated: false,
        progress: computeTeachbackProgress([]),
        questions: [],
      };
    }

    const questions = await this.repo.listTeachbackQuestions(latestAny.id);
    const progress = computeTeachbackProgress(
      questions.map((q) => q.status as TeachbackQuestionStatus)
    );

    return {
      quizSessionId: latestAny.id,
      sessionId: session.id,
      rxVersionNumber: latestAny.rx_version_number,
      agentState: latestAny.agent_state as AgentState,
      versionInvalidated: latestAny.invalidated_by_rx_version_id !== null,
      progress,
      // Never expose expected_answer_json!
      questions: questions.map((q) => ({
        questionId: q.id,
        itemId: q.rx_item_id,
        category: q.category as TeachbackQuestionCategory,
        medicineDisplayName: q.medicine_display_name,
        status: q.status as TeachbackQuestionStatus,
        attemptCount: q.attempt_count,
      })),
    };
  }

  private async buildResponse(
    sessionId: string,
    tbSession: TeachbackSessionRow,
    explanationTextMarathi: string,
    feedback: TeachbackFeedback | null,
    versionInvalidated: boolean
  ): Promise<TeachbackAgentResponse> {
    const questions = await this.repo.listTeachbackQuestions(tbSession.id);
    const progress = computeTeachbackProgress(
      questions.map((q) => q.status as TeachbackQuestionStatus)
    );

    const currentRow =
      (tbSession.current_question_id
        ? questions.find((q) => q.id === tbSession.current_question_id)
        : null) ?? this.findNextOpenQuestion(questions);

    const currentQuestion = currentRow ? await this.toPublicQuestion(sessionId, currentRow) : null;

    const explAudio = await this.audio.getOrSynthesize({
      sessionId,
      scope: 'prescription',
      referenceId: tbSession.rx_version_id,
      referenceVersion: tbSession.rx_version_number,
      text: explanationTextMarathi,
      templateVersion: TEMPLATE_VERSION,
    });

    const agentState = tbSession.agent_state as AgentState;
    const completionNote =
      agentState === 'COMPLETED'
        ? progress.fullyUnderstood
          ? FIXED_MARATHI_PROMPTS.UI_TEACHBACK_COMPLETED_FULL.text
          : FIXED_MARATHI_PROMPTS.UI_TEACHBACK_COMPLETED_NEEDS_HELP.text
        : null;

    return {
      quizSessionId: tbSession.id,
      sessionId,
      rxVersionId: tbSession.rx_version_id,
      rxVersionNumber: tbSession.rx_version_number,
      agentState,
      explanationTextMarathi: completionNote ?? explanationTextMarathi,
      explanationAudioUrl: explAudio.authorizedAudioUrl,
      currentQuestion,
      progress,
      nextAvailableActions: this.computeNextActions(agentState, progress.humanAssistanceRequired > 0),
      feedback,
      versionInvalidated,
    };
  }
}
