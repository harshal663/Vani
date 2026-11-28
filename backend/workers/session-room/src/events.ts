import { generateId, nowIso } from '@vani/shared';
import { WsEventSchema, type ActorRole, type WsEvent, type WsEventType } from '@vani/schema';

export function createSessionEvent(params: {
  type: WsEventType;
  sessionId: string;
  actorRole: ActorRole;
  payload?: Record<string, unknown>;
}): WsEvent {
  return WsEventSchema.parse({
    eventId: generateId('evt'),
    type: params.type,
    sessionId: params.sessionId,
    occurredAt: nowIso(),
    actorRole: params.actorRole,
    payload: params.payload ?? {},
  });
}
