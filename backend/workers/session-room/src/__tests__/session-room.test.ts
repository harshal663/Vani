// purpose: Unit tests for SessionRoom Durable Object hibernation, snapshot sync, auth, and idle alarm.
import { describe, expect, it } from 'vitest';
import {
  ClinicalBriefSchema,
  EXAMPLE_RESPONSES,
  PrescriptionVersionSchema,
  ProblemDetailsSchema,
  SessionSnapshotSchema,
  TeachbackResultSchema,
  WsEventSchema,
  type WsEvent,
} from '@vani/schema';
import {
  InMemorySessionRoomNamespace,
  SessionRoom,
  type DurableObjectStateLike,
  type SqlStorageLike,
  type WebSocketLike,
} from '../index.js';

function createMockSqlState(): {
  state: DurableObjectStateLike;
  sockets: Set<WebSocketLike>;
  table: Map<string, string>;
  getAlarm: () => number | null;
} {
  const table = new Map<string, string>();
  const sockets = new Set<WebSocketLike>();
  let alarmAt: number | null = null;

  const sql: SqlStorageLike = {
    exec(query: string, ...bindings: unknown[]) {
      const normalized = query.trim().toUpperCase();
      if (normalized.startsWith('CREATE TABLE')) {
        return { toArray: () => [] };
      }
      if (normalized.startsWith('SELECT VALUE FROM SESSION_ROOM_KV')) {
        const key = String(bindings[0]);
        const value = table.get(key);
        return { toArray: () => (value !== undefined ? [{ value }] : []) };
      }
      if (normalized.startsWith('INSERT INTO SESSION_ROOM_KV')) {
        const key = String(bindings[0]);
        const value = String(bindings[1]);
        table.set(key, value);
        return { toArray: () => [] };
      }
      if (normalized.startsWith('DELETE FROM SESSION_ROOM_KV WHERE KEY = ?')) {
        table.delete(String(bindings[0]));
        return { toArray: () => [] };
      }
      if (normalized.startsWith('DELETE FROM SESSION_ROOM_KV')) {
        table.clear();
        return { toArray: () => [] };
      }
      throw new Error(`Unexpected SQL query in test mock: ${query}`);
    },
  };

  const state: DurableObjectStateLike = {
    storage: {
      sql,
      async deleteAll() {
        table.clear();
        alarmAt = null;
      },
      async setAlarm(time: number | Date) {
        alarmAt = time instanceof Date ? time.getTime() : time;
      },
      async getAlarm() {
        return alarmAt;
      },
      async deleteAlarm() {
        alarmAt = null;
      },
    },
    acceptWebSocket(ws: WebSocketLike) {
      sockets.add(ws);
      ws.accept?.();
    },
    getWebSockets() {
      return Array.from(sockets).filter((ws) => ws.readyState === 1);
    },
    async blockConcurrencyWhile(fn) {
      return fn();
    },
  };

  return { state, sockets, table, getAlarm: () => alarmAt };
}

describe('SessionRoom Durable Object', () => {
  const baseSnapshot = SessionSnapshotSchema.parse(EXAMPLE_RESPONSES.sessionSnapshot);
  const sampleBrief = ClinicalBriefSchema.parse(EXAMPLE_RESPONSES.intake.brief);
  const sampleRx = PrescriptionVersionSchema.parse(EXAMPLE_RESPONSES.rxLatest);
  const sampleTeachback = TeachbackResultSchema.parse(EXAMPLE_RESPONSES.teachback);
  const sessionId = baseSnapshot.sessionId;

  it('broadcasts events to both patient and doctor sockets under 200ms', async () => {
    const ns = new InMemorySessionRoomNamespace();
    const room = ns.getBySessionId(sessionId);

    const stateEvent: WsEvent = {
      event: 'session.state',
      sessionId,
      ts: 1796000010,
      payload: baseSnapshot,
    };
    const emitInit = await room.emit(stateEvent);
    expect(emitInit.status).toBe(200);

    const doctor = await ns.getBySessionId(sessionId).connect(sessionId, 'doctor');
    const patient = await ns.getBySessionId(sessionId).connect(sessionId, 'patient');

    expect(doctor.response.status).toBe(101);
    expect(patient.response.status).toBe(101);
    expect(doctor.messages).toHaveLength(1);
    expect(patient.messages).toHaveLength(1);
    expect(doctor.messages[0]?.event).toBe('session.state');
    expect(patient.messages[0]?.event).toBe('session.state');

    const lockEvent: WsEvent = {
      event: 'rx.locked',
      sessionId,
      ts: 1796000100,
      payload: sampleRx,
    };

    const startMs = performance.now();
    const emitRes = await room.emit(lockEvent);
    const elapsedMs = performance.now() - startMs;

    expect(emitRes.status).toBe(200);
    const emitJson = (await emitRes.json()) as { ok: boolean; delivered: number };
    expect(emitJson).toEqual({ ok: true, delivered: 2 });
    expect(elapsedMs).toBeLessThan(200);

    expect(doctor.messages).toHaveLength(2);
    expect(patient.messages).toHaveLength(2);
    expect(WsEventSchema.parse(doctor.messages[1])).toEqual(lockEvent);
    expect(WsEventSchema.parse(patient.messages[1])).toEqual(lockEvent);
  });

  it('sends latest SessionSnapshot on reconnect and persists across SQLite DO hibernation', async () => {
    const { state } = createMockSqlState();
    const room1 = new SessionRoom(state);

    const initialSnapshot: WsEvent = {
      event: 'session.state',
      sessionId,
      ts: 1796000010,
      payload: baseSnapshot,
    };
    await room1.fetch(
      new Request('https://session-room/emit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(initialSnapshot),
      })
    );

    await room1.fetch(
      new Request('https://session-room/emit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'intake.brief',
          sessionId,
          ts: 1796000020,
          payload: sampleBrief,
        } satisfies WsEvent),
      })
    );

    await room1.fetch(
      new Request('https://session-room/emit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'rx.locked',
          sessionId,
          ts: 1796000100,
          payload: sampleRx,
        } satisfies WsEvent),
      })
    );

    await room1.fetch(
      new Request('https://session-room/emit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'teachback.result',
          sessionId,
          ts: 1796000200,
          payload: sampleTeachback,
        } satisfies WsEvent),
      })
    );

    // Simulate Durable Object hibernation wakeup with a new SessionRoom instance sharing SQLite state.
    const wokenRoom = new SessionRoom(state);
    const reconnectRes = await wokenRoom.fetch(
      new Request('https://session-room/ws', {
        method: 'GET',
        headers: {
          Upgrade: 'websocket',
          'X-Vani-Session-Id': sessionId,
          'X-Vani-Role': 'patient',
        },
      })
    );

    expect(reconnectRes.status).toBe(101);
    const clientWs = (reconnectRes as unknown as { webSocket: WebSocketLike }).webSocket;
    const received: WsEvent[] = [];
    clientWs.addEventListener?.('message', (evt) => {
      const data = (evt as { data?: unknown }).data;
      if (typeof data === 'string') {
        received.push(JSON.parse(data) as WsEvent);
      }
    });
    clientWs.accept?.();

    expect(received).toHaveLength(1);
    const parsed = WsEventSchema.parse(received[0]);
    expect(parsed.event).toBe('session.state');
    if (parsed.event === 'session.state') {
      expect(parsed.payload.status).toBe('locked');
      expect(parsed.payload.brief?.chiefComplaint).toBe(EXAMPLE_RESPONSES.intake.brief.chiefComplaint);
      expect(parsed.payload.latestRx?.version).toBe(1);
      expect(parsed.payload.teachbackResults).toHaveLength(1);
      expect(parsed.payload.teachbackResults[0]?.pass).toBe(true);
    }
  });

  it('rejects missing headers, unauthorized roles, and session mismatches with problem+json', async () => {
    const ns = new InMemorySessionRoomNamespace();
    const room = ns.getBySessionId(sessionId);

    // Missing X-Vani-Session-Id -> 401
    const missingSession = await room.fetch('https://session-room/ws', {
      headers: { Upgrade: 'websocket', 'X-Vani-Role': 'doctor' },
    });
    expect(missingSession.status).toBe(401);
    expect(missingSession.headers.get('Content-Type')).toBe('application/problem+json');
    expect(ProblemDetailsSchema.parse(await missingSession.json()).code).toBe('UNAUTHORIZED');

    // Missing X-Vani-Role -> 401
    const missingRole = await room.fetch('https://session-room/ws', {
      headers: { Upgrade: 'websocket', 'X-Vani-Session-Id': sessionId },
    });
    expect(missingRole.status).toBe(401);
    expect(ProblemDetailsSchema.parse(await missingRole.json()).code).toBe('UNAUTHORIZED');

    // Invalid X-Vani-Role -> 403
    const invalidRole = await room.fetch('https://session-room/ws', {
      headers: {
        Upgrade: 'websocket',
        'X-Vani-Session-Id': sessionId,
        'X-Vani-Role': 'admin',
      },
    });
    expect(invalidRole.status).toBe(403);
    expect(ProblemDetailsSchema.parse(await invalidRole.json()).code).toBe('FORBIDDEN');

    // Establish room sessionId with doctor connect
    const okConnect = await room.connect(sessionId, 'doctor');
    expect(okConnect.response.status).toBe(101);

    // Mismatched X-Vani-Session-Id -> 403
    const mismatchConnect = await room.fetch('https://session-room/ws', {
      headers: {
        Upgrade: 'websocket',
        'X-Vani-Session-Id': 'sess_other_999',
        'X-Vani-Role': 'patient',
      },
    });
    expect(mismatchConnect.status).toBe(403);
    expect(ProblemDetailsSchema.parse(await mismatchConnect.json()).code).toBe('FORBIDDEN');
  });

  it('schedules idle alarm and emits session.closed with idle_timeout without mutating snapshot status', async () => {
    const ns = new InMemorySessionRoomNamespace({}, { idleTimeoutMs: 60_000 });
    const room = ns.getBySessionId(sessionId);

    await room.emit({
      event: 'session.state',
      sessionId,
      ts: 1796000010,
      payload: baseSnapshot,
    });
    await room.emit({
      event: 'rx.locked',
      sessionId,
      ts: 1796000100,
      payload: sampleRx,
    });

    const doctor = await room.connect(sessionId, 'doctor');
    const patient = await room.connect(sessionId, 'patient');

    expect(room.state.storage.alarmAt).not.toBeNull();

    let doctorClosed = false;
    let patientClosed = false;
    doctor.socket?.addEventListener('close', () => {
      doctorClosed = true;
    });
    patient.socket?.addEventListener('close', () => {
      patientClosed = true;
    });

    await room.triggerAlarm();

    expect(doctor.messages.at(-1)?.event).toBe('session.closed');
    expect(patient.messages.at(-1)?.event).toBe('session.closed');
    expect(doctor.messages.at(-1)?.payload).toEqual({ reason: 'idle_timeout' });
    expect(patient.messages.at(-1)?.payload).toEqual({ reason: 'idle_timeout' });
    expect(doctorClosed).toBe(true);
    expect(patientClosed).toBe(true);
    expect(doctor.socket?.readyState).toBe(3);
    expect(patient.socket?.readyState).toBe(3);

    // N-3: Session TTL outlives 30-min idle alarm; snapshot status remains 'locked' on wake/reconnect.
    const snapshot = await room.room.getSnapshot();
    expect(snapshot?.status).toBe('locked');

    const reconnected = await room.connect(sessionId, 'patient');
    expect(reconnected.messages).toHaveLength(1);
    expect(reconnected.messages[0]?.event).toBe('session.state');
    if (reconnected.messages[0]?.event === 'session.state') {
      expect(reconnected.messages[0].payload.status).toBe('locked');
      expect(reconnected.messages[0].payload.latestRx?.version).toBe(1);
    }
  });

  it('purges DO SQLite and in-memory storage on session.closed with deleted or expired reason', async () => {
    // SQLite-backed DO purge on reason: 'deleted'
    const { state, table, getAlarm } = createMockSqlState();
    const sqlRoom = new SessionRoom(state);

    await sqlRoom.fetch(
      new Request('https://session-room/emit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'session.state',
          sessionId,
          ts: 1796000010,
          payload: baseSnapshot,
        } satisfies WsEvent),
      })
    );
    await sqlRoom.fetch(
      new Request('https://session-room/emit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'intake.brief',
          sessionId,
          ts: 1796000020,
          payload: sampleBrief,
        } satisfies WsEvent),
      })
    );
    expect(table.size).toBe(2);
    expect(getAlarm()).not.toBeNull();

    const wsRes = await sqlRoom.fetch(
      new Request('https://session-room/ws', {
        method: 'GET',
        headers: {
          Upgrade: 'websocket',
          'X-Vani-Session-Id': sessionId,
          'X-Vani-Role': 'patient',
        },
      })
    );
    const clientWs = (wsRes as unknown as { webSocket: WebSocketLike }).webSocket;
    const received: WsEvent[] = [];
    clientWs.addEventListener?.('message', (evt) => {
      const raw = (evt as { data?: unknown }).data;
      if (typeof raw === 'string') received.push(JSON.parse(raw) as WsEvent);
    });
    clientWs.accept?.();

    const deleteEmit = await sqlRoom.fetch(
      new Request('https://session-room/emit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'session.closed',
          sessionId,
          ts: 1796000300,
          payload: { reason: 'deleted' },
        } satisfies WsEvent),
      })
    );
    expect(deleteEmit.status).toBe(200);
    expect(received.at(-1)?.event).toBe('session.closed');
    expect(received.at(-1)?.payload).toEqual({ reason: 'deleted' });
    expect(table.size).toBe(0);
    expect(getAlarm()).toBeNull();
    expect(await sqlRoom.getSnapshot()).toBeNull();

    // Verify zero residual clinical data on fresh DO wakeup
    const wokenRoom = new SessionRoom(state);
    expect(await wokenRoom.getSnapshot()).toBeNull();

    // InMemorySessionRoomNamespace purge on reason: 'expired'
    const ns = new InMemorySessionRoomNamespace();
    const room = ns.getBySessionId(sessionId);
    await room.emit({
      event: 'session.state',
      sessionId,
      ts: 1796000010,
      payload: baseSnapshot,
    });
    const doctor = await room.connect(sessionId, 'doctor');

    await room.emit({
      event: 'session.closed',
      sessionId,
      ts: 1796000400,
      payload: { reason: 'expired' },
    });

    expect(doctor.messages.at(-1)?.payload).toEqual({ reason: 'expired' });
    expect(doctor.socket?.readyState).toBe(3);
    expect(await room.state.storage.get('snapshot')).toBeUndefined();
    expect(await room.state.storage.get('session_id')).toBeUndefined();
    expect(await room.room.getSnapshot()).toBeNull();
  });

  it('applies intake.state and intake.translation_ready events to SessionSnapshot', async () => {
    const ns = new InMemorySessionRoomNamespace();
    const room = ns.getBySessionId(sessionId);

    await room.emit({
      event: 'session.state',
      sessionId,
      ts: 1796000010,
      payload: baseSnapshot,
    });

    await room.emit({
      event: 'intake.state',
      sessionId,
      ts: 1796000015,
      payload: {
        state: 'awaiting_confirm',
        rev: 1,
        retries: 0,
        message: 'patient is confirming',
      },
    });

    let snapshot = await room.room.getSnapshot();
    expect(snapshot?.intakeState).toBe('awaiting_confirm');
    expect(snapshot?.intakeRev).toBe(1);

    await room.emit({
      event: 'intake.brief',
      sessionId,
      ts: 1796000020,
      payload: {
        ...sampleBrief,
        state: 'delivered',
        rev: 2,
        translated: false,
        briefEn: null,
        translateStatus: 'pending',
        translateProvider: 'pending',
      },
    });

    await room.emit({
      event: 'intake.translation_ready',
      sessionId,
      ts: 1796000025,
      payload: {
        briefEn: 'Fever and headache for 2 days.',
        translateStatus: 'ready',
        translateProvider: 'mock-translate',
      },
    });

    snapshot = await room.room.getSnapshot();
    expect(snapshot?.intakeState).toBe('delivered');
    expect(snapshot?.intakeRev).toBe(2);
    expect(snapshot?.brief?.briefEn).toBe('Fever and headache for 2 days.');
    expect(snapshot?.brief?.translateStatus).toBe('ready');
    expect(snapshot?.brief?.translateProvider).toBe('mock-translate');
    expect(snapshot?.brief?.translated).toBe(true);

    // Reconnecting socket receives updated snapshot with translation fields.
    const doctor = await room.connect(sessionId, 'doctor');
    expect(doctor.messages).toHaveLength(1);
    const reconnected = WsEventSchema.parse(doctor.messages[0]);
    expect(reconnected.event).toBe('session.state');
    if (reconnected.event === 'session.state') {
      expect(reconnected.payload.brief?.translated).toBe(true);
      expect(reconnected.payload.brief?.briefEn).toBe('Fever and headache for 2 days.');
    }

    // Unavailable translation resets translated back to false.
    await room.emit({
      event: 'intake.translation_ready',
      sessionId,
      ts: 1796000030,
      payload: {
        briefEn: null,
        translateStatus: 'unavailable',
        translateProvider: null,
      },
    });
    snapshot = await room.room.getSnapshot();
    expect(snapshot?.brief?.translated).toBe(false);
    expect(snapshot?.brief?.translateStatus).toBe('unavailable');
    expect(snapshot?.brief?.briefEn).toBeNull();
  });

  it('enforces race-safe STT audio budget under concurrent /stt-budget calls and persists across hibernation', async () => {
    const ns = new InMemorySessionRoomNamespace({ MAX_STT_SECONDS_PER_SESSION: '240' });
    const room = ns.getBySessionId(sessionId);

    await room.emit({
      event: 'session.state',
      sessionId,
      ts: 1796000010,
      payload: baseSnapshot,
    });

    // Fire 5 concurrent 60s reservations against 240s limit -> 4 succeed, 1 gets 429 STT_BUDGET_EXCEEDED.
    const responses = await Promise.all([
      room.consumeSttBudget(60, undefined, sessionId),
      room.consumeSttBudget(60, undefined, sessionId),
      room.consumeSttBudget(60, undefined, sessionId),
      room.consumeSttBudget(60, undefined, sessionId),
      room.consumeSttBudget(60, undefined, sessionId),
    ]);

    const okResponses = responses.filter((r) => r.status === 200);
    const rejectedResponses = responses.filter((r) => r.status === 429);

    expect(okResponses).toHaveLength(4);
    expect(rejectedResponses).toHaveLength(1);

    const rejectedJson = ProblemDetailsSchema.parse(await rejectedResponses[0]!.json());
    expect(rejectedJson.code).toBe('STT_BUDGET_EXCEEDED');
    expect(rejectedResponses[0]!.headers.get('Content-Type')).toBe('application/problem+json');

    const getRes = await room.getSttBudget(undefined, sessionId);
    expect(getRes.status).toBe(200);
    expect(await getRes.json()).toEqual({
      ok: true,
      usedSeconds: 240,
      remainingSeconds: 0,
      maxSeconds: 240,
    });

    expect((await room.room.getSnapshot())?.sttSecondsUsed).toBe(240);

    // SQLite DO persistence across hibernation wakeup
    const { state } = createMockSqlState();
    const sqlRoom = new SessionRoom(state, { MAX_STT_SECONDS_PER_SESSION: '100' });
    const r1 = await sqlRoom.fetch(
      new Request('https://session-room/stt-budget', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Vani-Session-Id': sessionId },
        body: JSON.stringify({ consumeSeconds: 75 }),
      })
    );
    expect(r1.status).toBe(200);

    const wokenSqlRoom = new SessionRoom(state, { MAX_STT_SECONDS_PER_SESSION: '100' });
    const r2 = await wokenSqlRoom.fetch(
      new Request('https://session-room/stt-budget', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Vani-Session-Id': sessionId },
        body: JSON.stringify({ consumeSeconds: 30 }),
      })
    );
    expect(r2.status).toBe(429);
    expect(ProblemDetailsSchema.parse(await r2.json()).code).toBe('STT_BUDGET_EXCEEDED');
  });

  it('schedules confirm-timeout alarm for awaiting_confirm without corrupting locked sessions', async () => {
    const ns = new InMemorySessionRoomNamespace({
      INTAKE_CONFIRM_TIMEOUT_S: '120',
      SESSION_IDLE_TIMEOUT_MS: String(30 * 60 * 1000),
    });
    const room = ns.getBySessionId(sessionId);

    await room.emit({
      event: 'session.state',
      sessionId,
      ts: 1796000010,
      payload: baseSnapshot,
    });

    const doctor = await room.connect(sessionId, 'doctor');
    const patient = await room.connect(sessionId, 'patient');

    const beforeConfirmMs = Date.now();
    await room.emit({
      event: 'intake.state',
      sessionId,
      ts: 1796000020,
      payload: {
        state: 'awaiting_confirm',
        rev: 1,
        retries: 0,
        message: 'patient is confirming',
      },
    });

    const scheduledAlarm = room.state.storage.alarmAt;
    expect(scheduledAlarm).not.toBeNull();
    expect(scheduledAlarm!).toBeGreaterThanOrEqual(beforeConfirmMs + 119_000);
    expect(scheduledAlarm!).toBeLessThanOrEqual(Date.now() + 125_000);

    // First alarm fires confirm timeout, emits intake.state(timed_out), keeps sockets open & reschedules idle alarm.
    await room.triggerAlarm();

    expect(doctor.socket?.readyState).toBe(1);
    expect(patient.socket?.readyState).toBe(1);
    const timeoutEvt = doctor.messages.at(-1);
    expect(timeoutEvt?.event).toBe('intake.state');
    if (timeoutEvt?.event === 'intake.state') {
      expect(timeoutEvt.payload).toEqual({
        state: 'timed_out',
        rev: 2,
        retries: 0,
        message: 'confirm_timeout',
      });
    }
    expect(patient.messages.at(-1)).toEqual(timeoutEvt);

    const afterConfirmSnapshot = await room.room.getSnapshot();
    expect(afterConfirmSnapshot?.intakeState).toBe('timed_out');
    expect(afterConfirmSnapshot?.intakeRev).toBe(2);
    expect(afterConfirmSnapshot?.status).toBe('open');
    expect(room.state.storage.alarmAt).not.toBeNull();

    // Second alarm fires 30-min idle timeout cleanly.
    await room.triggerAlarm();
    expect(doctor.messages.at(-1)?.event).toBe('session.closed');
    expect(doctor.messages.at(-1)?.payload).toEqual({ reason: 'idle_timeout' });
    expect(doctor.socket?.readyState).toBe(3);

    // Locked session must never be corrupted by confirm-timeout alarm.
    const lockedRoom = ns.getBySessionId('sess_locked_guard');
    await lockedRoom.emit({
      event: 'session.state',
      sessionId: 'sess_locked_guard',
      ts: 1796000010,
      payload: { ...baseSnapshot, sessionId: 'sess_locked_guard' },
    });
    const docLocked = await lockedRoom.connect('sess_locked_guard', 'doctor');
    await lockedRoom.emit({
      event: 'intake.state',
      sessionId: 'sess_locked_guard',
      ts: 1796000015,
      payload: { state: 'awaiting_confirm', rev: 1, retries: 0 },
    });
    await lockedRoom.emit({
      event: 'rx.locked',
      sessionId: 'sess_locked_guard',
      ts: 1796000020,
      payload: { ...sampleRx, sessionId: 'sess_locked_guard' },
    });

    await lockedRoom.triggerAlarm();
    const lockedSnapshot = await lockedRoom.room.getSnapshot();
    expect(lockedSnapshot?.status).toBe('locked');
    expect(lockedSnapshot?.intakeState).toBe('awaiting_confirm');
    expect(docLocked.messages.some((m) => m.event === 'intake.state' && m.payload.state === 'timed_out')).toBe(false);
  });
});
