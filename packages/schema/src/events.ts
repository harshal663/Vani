// purpose: Server-to-client WebSocket event schemas for SessionRoom Durable Object.
import { z } from 'zod';
import { ClinicalBriefSchema, PrescriptionVersionSchema, SessionSnapshotSchema, TeachbackResultSchema } from './entities.js';
import { IntakeStateSchema, TranslateStatusSchema } from './funnel.js';

export const WsEventNameSchema = z.enum([
  'session.state',
  'intake.state',
  'intake.brief',
  'intake.translation_ready',
  'rx.locked',
  'teachback.result',
  'session.closed',
]);
export type WsEventName = z.infer<typeof WsEventNameSchema>;

export const WsEventSchema = z.discriminatedUnion('event', [
  z.object({
    event: z.literal('session.state'),
    sessionId: z.string(),
    ts: z.number().int(),
    payload: SessionSnapshotSchema,
  }),
  z.object({
    event: z.literal('intake.state'),
    sessionId: z.string(),
    ts: z.number().int(),
    payload: z.object({
      state: IntakeStateSchema,
      rev: z.number().int().nonnegative(),
      retries: z.number().int().nonnegative(),
      message: z.string().optional(),
    }),
  }),
  z.object({
    event: z.literal('intake.brief'),
    sessionId: z.string(),
    ts: z.number().int(),
    payload: ClinicalBriefSchema,
  }),
  z.object({
    event: z.literal('intake.translation_ready'),
    sessionId: z.string(),
    ts: z.number().int(),
    payload: z.object({
      briefEn: z.string().nullable(),
      translateStatus: TranslateStatusSchema,
      translateProvider: z.string().nullable(),
    }),
  }),
  z.object({
    event: z.literal('rx.locked'),
    sessionId: z.string(),
    ts: z.number().int(),
    payload: PrescriptionVersionSchema,
  }),
  z.object({
    event: z.literal('teachback.result'),
    sessionId: z.string(),
    ts: z.number().int(),
    payload: TeachbackResultSchema,
  }),
  z.object({
    event: z.literal('session.closed'),
    sessionId: z.string(),
    ts: z.number().int(),
    payload: z.object({ reason: z.string() }),
  }),
]);
export type WsEvent = z.infer<typeof WsEventSchema>;
