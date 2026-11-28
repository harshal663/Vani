import type { ActorRole, WsEvent, WsEventType } from '@vani/schema';
import { createSessionEvent } from '../../../session-room/src/events.js';
import type { VaniEnv } from '../config/env.js';

/**
 * Emits typed session events to the isolated SessionRoom Durable Object.
 * Must ALWAYS be called strictly AFTER authoritative D1 persistence succeeds.
 */
export async function emitSessionEvent(
  env: VaniEnv,
  params: {
    type: WsEventType;
    sessionId: string;
    actorRole: ActorRole;
    payload?: Record<string, unknown>;
  }
): Promise<WsEvent> {
  const event = createSessionEvent(params);

  if (env.SESSION_ROOM) {
    try {
      const id = env.SESSION_ROOM.idFromName(params.sessionId);
      const stub = env.SESSION_ROOM.get(id);
      await stub.fetch('https://session-room.internal/emit', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(event),
      });
    } catch {
      // Realtime delivery is best-effort; D1 remains the authoritative state for polling/reconnect recovery.
    }
  }

  return event;
}
