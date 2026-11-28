import { z } from 'zod';
import {
  ActorRoleEnum,
  AgentStateEnum,
  DoctorStateEnum,
  PatientStateEnum,
  ProviderModeEnum,
  WsEventTypeEnum,
} from './enums.js';

export const LoginRequestSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6).max(128),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const LoginResponseSchema = z.object({
  accessToken: z.string(),
  expiresAt: z.string(),
  doctor: z.object({
    doctorId: z.string(),
    clinicId: z.string(),
    displayName: z.string(),
    email: z.string().email(),
  }),
});
export type LoginResponse = z.infer<typeof LoginResponseSchema>;

export const CreateSessionRequestSchema = z.object({
  patientLabel: z.string().min(1).max(100).default('Synthetic Patient'),
  preferredLanguage: z.literal('mr-IN').default('mr-IN'),
});
export type CreateSessionRequest = z.infer<typeof CreateSessionRequestSchema>;

export const CreateSessionResponseSchema = z.object({
  sessionId: z.string(),
  clinicId: z.string(),
  doctorId: z.string(),
  patientAccessToken: z.string(),
  patientState: PatientStateEnum,
  doctorState: DoctorStateEnum.nullable(),
  agentState: AgentStateEnum,
  expiresAt: z.string(),
  createdAt: z.string(),
});
export type CreateSessionResponse = z.infer<typeof CreateSessionResponseSchema>;

export const ConsentRequestSchema = z.object({
  accepted: z.boolean(),
  consentVersion: z.string().default('v1.0-mr-en'),
  spokenOrTouchConfirmed: z.boolean().default(true),
});
export type ConsentRequest = z.infer<typeof ConsentRequestSchema>;

export const SessionSummarySchema = z.object({
  sessionId: z.string(),
  clinicId: z.string(),
  doctorId: z.string(),
  patientLabel: z.string(),
  patientState: PatientStateEnum,
  doctorState: DoctorStateEnum.nullable(),
  agentState: AgentStateEnum,
  consentGranted: z.boolean(),
  consentVersion: z.string().nullable(),
  consentGrantedAt: z.string().nullable(),
  patientDraftRevision: z.number().int().nonnegative(),
  prescriptionDraftRevision: z.number().int().nonnegative(),
  latestRxVersionNumber: z.number().int().nonnegative(),
  humanAssistanceRequired: z.boolean(),
  expiresAt: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  pollingFallbackRecommended: z.boolean().default(false),
});
export type SessionSummary = z.infer<typeof SessionSummarySchema>;

export const CreateShareTokenRequestSchema = z.object({
  scope: z.literal('caregiver_readonly').default('caregiver_readonly'),
  expiresInHours: z.number().int().min(1).max(168).default(24),
  recipientLabel: z.string().max(100).optional(),
});
export type CreateShareTokenRequest = z.infer<typeof CreateShareTokenRequestSchema>;

export const CreateShareTokenResponseSchema = z.object({
  shareId: z.string(),
  sessionId: z.string(),
  shareToken: z.string(),
  scope: z.literal('caregiver_readonly'),
  expiresAt: z.string(),
});
export type CreateShareTokenResponse = z.infer<typeof CreateShareTokenResponseSchema>;

export const QuotaBucketStatusSchema = z.object({
  service: z.enum(['stt', 'tts', 'translation']),
  monthKey: z.string(),
  usedUnits: z.number().int().nonnegative(),
  limitUnits: z.number().int().nonnegative(),
  remainingUnits: z.number().int().nonnegative(),
  unitLabel: z.enum(['billable_seconds', 'characters']),
  liveEnabled: z.boolean(),
  exhausted: z.boolean(),
});
export type QuotaBucketStatus = z.infer<typeof QuotaBucketStatusSchema>;

export const UsageReportSchema = z.object({
  monthKey: z.string(),
  zeroCostPolicyActive: z.boolean(),
  billingProtectionNote: z.string(),
  buckets: z.array(QuotaBucketStatusSchema),
});
export type UsageReport = z.infer<typeof UsageReportSchema>;

export const PrescriptionAudioResponseSchema = z.object({
  sessionId: z.string(),
  rxVersionId: z.string(),
  rxVersionNumber: z.number().int().positive(),
  templateVersion: z.string(),
  voiceName: z.string(),
  mimeType: z.literal('audio/mpeg'),
  audioAvailable: z.boolean(),
  providerMode: ProviderModeEnum,
  cacheHit: z.boolean(),
  contentHash: z.string(),
  marathiText: z.string(),
  authorizedAudioUrl: z.string().nullable(),
  audioDataUrl: z.string().nullable(),
});
export type PrescriptionAudioResponse = z.infer<typeof PrescriptionAudioResponseSchema>;

export const WsEventSchema = z.object({
  eventId: z.string(),
  type: WsEventTypeEnum,
  sessionId: z.string(),
  occurredAt: z.string(),
  actorRole: ActorRoleEnum,
  payload: z.record(z.unknown()),
});
export type WsEvent = z.infer<typeof WsEventSchema>;
