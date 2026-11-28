import { z } from 'zod';

export const PatientStateEnum = z.enum([
  'SESSION_CREATED',
  'CONSENT_PENDING',
  'READY_TO_RECORD',
  'TRANSCRIBING',
  'INTERPRETING',
  'AWAITING_PATIENT_APPROVAL',
  'PATIENT_NOTE_APPROVED',
  'WAITING_FOR_DOCTOR',
]);
export type PatientState = z.infer<typeof PatientStateEnum>;

export const DoctorStateEnum = z.enum([
  'PATIENT_NOTE_RECEIVED',
  'PRESCRIPTION_DRAFT',
  'PRESCRIPTION_PARSED',
  'AWAITING_DOCTOR_APPROVAL',
  'PRESCRIPTION_APPROVED',
  'PRESCRIPTION_DELIVERED',
]);
export type DoctorState = z.infer<typeof DoctorStateEnum>;

export const AgentStateEnum = z.enum([
  'NOT_STARTED',
  'LOADING_APPROVED_PRESCRIPTION',
  'EXPLAINING',
  'ASKING_QUESTION',
  'AWAITING_ANSWER',
  'EVALUATING_ANSWER',
  'ANSWER_CORRECT',
  'ANSWER_UNVERIFIED',
  'REEXPLAINING',
  'REASKING',
  'QUESTION_VERIFIED',
  'HUMAN_ASSISTANCE_REQUIRED',
  'COMPLETED',
]);
export type AgentState = z.infer<typeof AgentStateEnum>;

export const DraftStatusEnum = z.enum([
  'DRAFT',
  'NEEDS_CLARIFICATION',
  'READY_FOR_APPROVAL',
  'APPROVED',
  'SUPERSEDED',
]);
export type DraftStatus = z.infer<typeof DraftStatusEnum>;

export const ValidationLevelEnum = z.enum([
  'BLOCKING',
  'REVIEW_REQUIRED',
  'STRUCTURALLY_VALID',
]);
export type ValidationLevel = z.infer<typeof ValidationLevelEnum>;

export const ValidationIssueSeverityEnum = z.enum(['BLOCKING', 'REVIEW_REQUIRED']);
export type ValidationIssueSeverity = z.infer<typeof ValidationIssueSeverityEnum>;

export const ProviderModeEnum = z.enum(['mock', 'static', 'live', 'fallback', 'unavailable']);
export type ProviderMode = z.infer<typeof ProviderModeEnum>;

export const ActorRoleEnum = z.enum(['doctor', 'patient', 'caregiver', 'system']);
export type ActorRole = z.infer<typeof ActorRoleEnum>;

export const WsEventTypeEnum = z.enum([
  'SESSION_CREATED',
  'CONSENT_COMPLETED',
  'PATIENT_NOTE_APPROVED',
  'PRESCRIPTION_APPROVED',
  'PRESCRIPTION_AMENDED',
  'TEACHBACK_STARTED',
  'TEACHBACK_PROGRESS_UPDATED',
  'HUMAN_ASSISTANCE_REQUIRED',
  'TEACHBACK_COMPLETED',
  'SESSION_EXPIRED',
]);
export type WsEventType = z.infer<typeof WsEventTypeEnum>;

export const ErrorCodeEnum = z.enum([
  'UNAUTHORIZED',
  'FORBIDDEN',
  'INVALID_SESSION',
  'EXPIRED_SESSION',
  'CONSENT_REQUIRED',
  'INVALID_INPUT',
  'INVALID_STATE_TRANSITION',
  'DRAFT_REVISION_CONFLICT',
  'BLOCKING_VALIDATION_ISSUES',
  'SPEECH_SERVICE_UNAVAILABLE',
  'FREE_QUOTA_EXHAUSTED',
  'PRESCRIPTION_VERSION_CONFLICT',
  'HUMAN_ASSISTANCE_REQUIRED',
  'RATE_LIMIT_EXCEEDED',
  'PAYLOAD_TOO_LARGE',
  'NOT_FOUND',
  'INTERNAL_ERROR',
  'IDEMPOTENCY_CONFLICT',
  'VOICE_APPROVAL_PROHIBITED',
  'TRANSLATION_UNAVAILABLE',
  'STT_PROVIDER_DISABLED',
  'TTS_PROVIDER_DISABLED',
  'MISSING_PROVIDER_CREDENTIALS',
  'UNSUPPORTED_AUDIO_FORMAT',
  'INVALID_AUDIO_PAYLOAD',
  'AUDIO_TOO_LONG',
  'EMPTY_TRANSCRIPTION',
  'STT_PROVIDER_UNAVAILABLE',
  'TTS_PROVIDER_UNAVAILABLE',
  'PROVIDER_AUTHENTICATION_FAILED',
  'SPEECH_QUOTA_EXHAUSTED',
  'PROVIDER_RATE_LIMITED',
  'PROVIDER_TIMEOUT',
  'INVALID_PROVIDER_RESPONSE',
  'AUDIO_PLAYBACK_UNAVAILABLE',
]);
export type ErrorCode = z.infer<typeof ErrorCodeEnum>;

export const VoiceTurnStateEnum = z.enum([
  'IDLE',
  'RECORDING',
  'TRANSCRIBING',
  'PROCESSING',
  'READY_FOR_REVIEW',
  'SYNTHESIZING',
  'PLAYING_AUDIO',
  'AWAITING_RESPONSE',
  'EVALUATING',
  'COMPLETED',
  'ERROR',
]);
export type VoiceTurnState = z.infer<typeof VoiceTurnStateEnum>;

export const TeachbackQuestionCategoryEnum = z.enum([
  'MEDICINE_IDENTIFICATION',
  'PRESCRIBED_QUANTITY',
  'TIMING',
  'FREQUENCY',
  'FOOD_RELATION',
  'DURATION',
]);
export type TeachbackQuestionCategory = z.infer<typeof TeachbackQuestionCategoryEnum>;

export const TeachbackQuestionStatusEnum = z.enum([
  'PENDING',
  'ASKED',
  'VERIFIED_FIRST_ATTEMPT',
  'VERIFIED_AFTER_EXPLANATION',
  'UNVERIFIED',
  'HUMAN_ASSISTANCE_REQUIRED',
]);
export type TeachbackQuestionStatus = z.infer<typeof TeachbackQuestionStatusEnum>;
