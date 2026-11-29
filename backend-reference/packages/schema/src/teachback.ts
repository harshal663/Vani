import { z } from 'zod';
import {
  AgentStateEnum,
  ProviderModeEnum,
  TeachbackQuestionCategoryEnum,
  TeachbackQuestionStatusEnum,
} from './enums.js';
import { AudioEncodingEnum } from './patient.js';

export const TeachbackTouchOptionSchema = z.object({
  optionId: z.string(),
  labelMarathi: z.string(),
  labelEnglish: z.string(),
  value: z.string(),
});
export type TeachbackTouchOption = z.infer<typeof TeachbackTouchOptionSchema>;

/**
 * Public question payload — MUST NEVER expose expectedAnswer or answer keys.
 */
export const TeachbackQuestionPublicSchema = z.object({
  questionId: z.string(),
  itemId: z.string(),
  medicineDisplayName: z.string(),
  category: TeachbackQuestionCategoryEnum,
  questionTextMarathi: z.string(),
  authorizedAudioUrl: z.string().nullable(),
  audioDataUrl: z.string().nullable(),
  audioProviderMode: ProviderModeEnum,
  attemptCount: z.number().int().nonnegative(),
  status: TeachbackQuestionStatusEnum,
  touchOptions: z.array(TeachbackTouchOptionSchema),
  templateId: z.string(),
  templateVersion: z.string(),
});
export type TeachbackQuestionPublic = z.infer<typeof TeachbackQuestionPublicSchema>;

export const TeachbackProgressSummarySchema = z.object({
  totalQuestions: z.number().int().nonnegative(),
  verifiedFirstAttempt: z.number().int().nonnegative(),
  verifiedAfterExplanation: z.number().int().nonnegative(),
  unverified: z.number().int().nonnegative(),
  humanAssistanceRequired: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
  fullyUnderstood: z.boolean(),
  percentVerified: z.number().min(0).max(100),
});
export type TeachbackProgressSummary = z.infer<typeof TeachbackProgressSummarySchema>;

export const TeachbackFeedbackSchema = z.object({
  outcome: z.enum([
    'CORRECT_FIRST_ATTEMPT',
    'CORRECT_AFTER_EXPLANATION',
    'INCORRECT_RETRY',
    'UNCERTAIN_RECOGNITION',
    'HUMAN_ASSISTANCE_REQUIRED',
  ]),
  feedbackTextMarathi: z.string(),
  approvedInstructionReplayMarathi: z.string().nullable(),
  authorizedAudioUrl: z.string().nullable(),
  audioDataUrl: z.string().nullable(),
  audioProviderMode: ProviderModeEnum,
  contactClinicianOffer: z.boolean(),
});
export type TeachbackFeedback = z.infer<typeof TeachbackFeedbackSchema>;

export const TeachbackAgentResponseSchema = z.object({
  quizSessionId: z.string(),
  sessionId: z.string(),
  rxVersionId: z.string(),
  rxVersionNumber: z.number().int().positive(),
  agentState: AgentStateEnum,
  explanationTextMarathi: z.string().nullable(),
  explanationAudioUrl: z.string().nullable(),
  currentQuestion: TeachbackQuestionPublicSchema.nullable(),
  progress: TeachbackProgressSummarySchema,
  nextAvailableActions: z.array(
    z.enum([
      'ANSWER_VOICE',
      'ANSWER_TOUCH',
      'REPLAY_INSTRUCTION',
      'VOLUNTARY_RETRY',
      'CONTACT_DOCTOR_OR_PHARMACIST',
      'VIEW_SUMMARY',
    ])
  ),
  feedback: TeachbackFeedbackSchema.nullable(),
  versionInvalidated: z.boolean().default(false),
});
export type TeachbackAgentResponse = z.infer<typeof TeachbackAgentResponseSchema>;

export const TeachbackStartRequestSchema = z.object({
  forceRestart: z.boolean().optional(),
});
export type TeachbackStartRequest = z.infer<typeof TeachbackStartRequestSchema>;

export const TeachbackAnswerRequestSchema = z.object({
  questionId: z.string(),
  inputMode: z.enum(['voice', 'touch', 'text']),
  touchValue: z.string().max(200).optional(),
  textAnswer: z.string().max(500).optional(),
  audioBase64: z.string().min(1).max(6_000_000).optional(),
  encoding: AudioEncodingEnum.optional(),
  sampleRateHertz: z.number().int().min(8000).max(48000).optional(),
  durationSeconds: z.number().positive().max(30).optional(),
  mockTranscript: z.string().max(500).optional(),
  mockConfidence: z.number().min(0).max(1).optional(),
  idempotencyKey: z.string().min(4).max(128).optional(),
  voluntaryRetry: z.boolean().optional(),
});
export type TeachbackAnswerRequest = z.infer<typeof TeachbackAnswerRequestSchema>;

export const TeachbackReplayRequestSchema = z.object({
  questionId: z.string().optional(),
});
export type TeachbackReplayRequest = z.infer<typeof TeachbackReplayRequestSchema>;
