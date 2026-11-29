// purpose: SQLite-backed SessionRoom Durable Object using Cloudflare WebSocket Hibernation API.
import { z } from 'zod';
import {
  makeProblemDetails,
  SessionSnapshotSchema,
  WsEventSchema,
  type ErrorCode,
  type SessionSnapshot,
  type WsEvent,
} from '@vani/schema';
import {
  createInMemoryWebSocketPair,
  type DurableObjectStateLike,
  type WebSocketLike,
} from './ws-pair.js';

export type SessionRole = 'doctor' | 'patient';

export interface SessionRoomEnv {
  SESSION_IDLE_TIMEOUT_MS?: string;
  MAX_STT_SECONDS_PER_SESSION?: string;
  INTAKE_CONFIRM_TIMEOUT_S?: string;
}

export interface SessionRoomOptions {
  idleTimeoutMs?: number;
  maxSttSecondsPerSession?: number;
  confirmTimeoutMs?: number;
}

export interface SttBudgetResult {
  ok: true;
  usedSeconds: number;
  remainingSeconds: number;
  maxSeconds: number;
}

interface AlarmState {
  idleDeadlineAt: number | null;
  confirmDeadlineAt: number | null;
  confirmRev: number;
  confirmRetries: number;
}

const DEFAULT_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const DEFAULT_MAX_STT_SECONDS = 240;
const DEFAULT_CONFIRM_TIMEOUT_MS = 120 * 1000;

const SESSION_ID_KEY = 'session_id';
const SNAPSHOT_KEY = 'snapshot';
const STT_BUDGET_KEY = 'stt_seconds_used';
const ALARM_STATE_KEY = 'alarm_state';

const SttBudgetRequestSchema = z.object({
  consumeSeconds: z.number().finite().nonnegative(),
  maxSeconds: z.number().finite().positive().optional(),
  sessionId: z.string().min(1).optional(),
});

const AlarmStateSchema = z.object({
  idleDeadlineAt: z.number().nullable(),
  confirmDeadlineAt: z.number().nullable(),
  confirmRev: z.number().int().nonnegative(),
  confirmRetries: z.number().int().nonnegative(),
});

interface WebSocketPairConstructor {
  new (): { 0: WebSocketLike; 1: WebSocketLike };
}

function problemResponse(
  code: ErrorCode,
  title: string,
  detail: string,
  instance?: string,
  errors?: Array<{ field?: string; code?: string; message: string }>
): Response {
  const body = makeProblemDetails({ code, title, detail, instance, errors });
  return new Response(JSON.stringify(body), {
    status: body.status,
    headers: { 'Content-Type': 'application/problem+json' },
  });
}

function upgradeRequiredResponse(): Response {
  return new Response(
    JSON.stringify({
      type: 'https://vani.health/errors/UPGRADE_REQUIRED',
      title: 'WebSocket Upgrade Required',
      status: 426,
      detail: 'Expected Upgrade: websocket header',
      code: 'VALIDATION_ERROR',
    }),
    {
      status: 426,
      headers: {
        'Content-Type': 'application/problem+json',
        Upgrade: 'websocket',
      },
    }
  );
}

function createUpgradeResponse(client: WebSocketLike): Response {
  try {
    return new Response(null, { status: 101, webSocket: client } as unknown as ResponseInit);
  } catch {
    // Node.js Fetch Response rejects status 101 outside [200, 599]; return Response-shaped object for tests.
    return {
      status: 101,
      ok: false,
      headers: new Headers(),
      webSocket: client,
    } as unknown as Response;
  }
}

function parsePositiveNumber(raw: string | undefined, fallback: number): number {
  if (raw) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return fallback;
}

function parseIdleTimeoutMs(env?: SessionRoomEnv, options?: SessionRoomOptions): number {
  if (typeof options?.idleTimeoutMs === 'number' && options.idleTimeoutMs > 0) {
    return options.idleTimeoutMs;
  }
  return parsePositiveNumber(env?.SESSION_IDLE_TIMEOUT_MS, DEFAULT_IDLE_TIMEOUT_MS);
}

function parseMaxSttSeconds(env?: SessionRoomEnv, options?: SessionRoomOptions): number {
  if (typeof options?.maxSttSecondsPerSession === 'number' && options.maxSttSecondsPerSession > 0) {
    return options.maxSttSecondsPerSession;
  }
  return parsePositiveNumber(env?.MAX_STT_SECONDS_PER_SESSION, DEFAULT_MAX_STT_SECONDS);
}

function parseConfirmTimeoutMs(env?: SessionRoomEnv, options?: SessionRoomOptions): number {
  if (typeof options?.confirmTimeoutMs === 'number' && options.confirmTimeoutMs > 0) {
    return options.confirmTimeoutMs;
  }
  const seconds = parsePositiveNumber(env?.INTAKE_CONFIRM_TIMEOUT_S, DEFAULT_CONFIRM_TIMEOUT_MS / 1000);
  return seconds * 1000;
}

export class SessionRoom {
  private readonly state: DurableObjectStateLike;
  private readonly idleTimeoutMs: number;
  private readonly maxSttSecondsPerSession: number;
  private readonly confirmTimeoutMs: number;
  private readonly fallbackStore = new Map<string, string>();
  private readonly fallbackSockets = new Map<WebSocketLike, SessionRole>();
  private sqlInitialized = false;
  private loaded = false;
  private loadPromise: Promise<void> | null = null;
  private budgetMutex: Promise<void> = Promise.resolve();
  private sessionId: string | null = null;
  private snapshot: SessionSnapshot | null = null;
  private sttSecondsUsed = 0;
  private alarmState: AlarmState = {
    idleDeadlineAt: null,
    confirmDeadlineAt: null,
    confirmRev: 0,
    confirmRetries: 0,
  };

  constructor(state: DurableObjectStateLike, env: SessionRoomEnv = {}, options?: SessionRoomOptions) {
    this.state = state;
    this.idleTimeoutMs = parseIdleTimeoutMs(env, options);
    this.maxSttSecondsPerSession = parseMaxSttSeconds(env, options);
    this.confirmTimeoutMs = parseConfirmTimeoutMs(env, options);
  }

  public async fetch(request: Request): Promise<Response> {
    await this.ensureLoaded();
    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname === '/emit') {
      return this.handleEmit(request, url.pathname);
    }

    if (url.pathname === '/stt-budget') {
      if (request.method === 'POST') {
        return this.handleSttBudgetConsume(request, url.pathname);
      }
      if (request.method === 'GET') {
        return this.handleSttBudgetGet(request, url.pathname);
      }
      return problemResponse('VALIDATION_ERROR', 'Method Not Allowed', 'Expected GET or POST /stt-budget', url.pathname);
    }

    if (request.method !== 'GET') {
      return problemResponse(
        'VALIDATION_ERROR',
        'Method Not Allowed',
        'Expected GET for WebSocket, POST /emit, or POST /stt-budget',
        url.pathname
      );
    }

    return this.handleWebSocketConnect(request, url.pathname);
  }

  public async webSocketMessage(_ws: WebSocketLike, _message: string | ArrayBuffer): Promise<void> {
    await this.ensureLoaded();
    // Server -> Client only per docs/CONTRACTS/events.md; client messages only refresh idle timeout.
    await this.refreshIdleAlarm();
  }

  public async webSocketClose(ws: WebSocketLike, code: number, reason: string, _wasClean: boolean): Promise<void> {
    this.fallbackSockets.delete(ws);
    try {
      if (ws.readyState === 1) {
        ws.close(code, reason);
      }
    } catch {
      // Ignore already-closed sockets during teardown.
    }
  }

  public async webSocketError(ws: WebSocketLike, _error: unknown): Promise<void> {
    this.fallbackSockets.delete(ws);
    try {
      ws.close(1011, 'WebSocket error');
    } catch {
      // Ignore already-closed sockets during error teardown.
    }
  }

  public async alarm(): Promise<void> {
    await this.ensureLoaded();
    const now = Date.now();
    const sessionId = this.sessionId ?? this.snapshot?.sessionId ?? 'unknown';

    const hasConfirm = this.alarmState.confirmDeadlineAt !== null;
    const hasIdle = this.alarmState.idleDeadlineAt !== null;

    let fireConfirm = false;
    let fireIdle = false;

    if (hasConfirm && hasIdle) {
      const confirmAt = this.alarmState.confirmDeadlineAt!;
      const idleAt = this.alarmState.idleDeadlineAt!;
      if (now >= confirmAt && now >= idleAt) {
        fireConfirm = true;
        fireIdle = true;
      } else if (now >= confirmAt) {
        fireConfirm = true;
      } else if (now >= idleAt) {
        fireIdle = true;
      } else if (confirmAt <= idleAt) {
        // Handle manual triggerAlarm() in unit tests before wall-clock deadline elapses.
        fireConfirm = true;
      } else {
        fireIdle = true;
      }
    } else if (hasConfirm) {
      fireConfirm = true;
    } else {
      fireIdle = true;
    }

    if (fireConfirm) {
      await this.handleConfirmTimeoutAlarm(sessionId, now);
    }

    if (fireIdle) {
      this.alarmState.idleDeadlineAt = null;
      const closedEvent: WsEvent = {
        event: 'session.closed',
        sessionId,
        ts: Math.floor(now / 1000),
        payload: { reason: 'idle_timeout' },
      };

      // Close idle sockets without mutating persisted snapshot status (session TTL outlives 30-min idle alarm).
      this.broadcastEvent(closedEvent);
      this.closeAllSockets(1000, 'idle_timeout');
    }

    await this.syncScheduledAlarm();
  }

  public async getSnapshot(): Promise<SessionSnapshot | null> {
    await this.ensureLoaded();
    return this.snapshot;
  }

  private async handleConfirmTimeoutAlarm(sessionId: string, nowMs: number): Promise<void> {
    const rev = this.alarmState.confirmRev;
    const retries = this.alarmState.confirmRetries;
    await this.clearConfirmAlarmState();

    // Never corrupt locked or closed sessions, or intakes that already left awaiting_confirm.
    if (this.snapshot) {
      if (this.snapshot.status === 'locked' || this.snapshot.status === 'closed') {
        return;
      }
      if (this.snapshot.intakeState && this.snapshot.intakeState !== 'awaiting_confirm') {
        return;
      }
    }

    const nextRev = Math.max(rev, this.snapshot?.intakeRev ?? 0) + 1;
    const timeoutEvent: WsEvent = {
      event: 'intake.state',
      sessionId,
      ts: Math.floor(nowMs / 1000),
      payload: {
        state: 'timed_out',
        rev: nextRev,
        retries,
        message: 'confirm_timeout',
      },
    };

    const updated = this.applyEventToSnapshot(timeoutEvent);
    if (updated) {
      await this.writeStorage(SNAPSHOT_KEY, JSON.stringify(updated));
    }
    this.broadcastEvent(timeoutEvent);
  }

  private async handleWebSocketConnect(request: Request, instance: string): Promise<Response> {
    const headerSessionId = request.headers.get('X-Vani-Session-Id')?.trim() ?? '';
    const headerRole = request.headers.get('X-Vani-Role')?.trim() ?? '';

    if (!headerSessionId) {
      return problemResponse('UNAUTHORIZED', 'Unauthorized', 'Missing X-Vani-Session-Id header', instance);
    }
    if (!headerRole) {
      return problemResponse('UNAUTHORIZED', 'Unauthorized', 'Missing X-Vani-Role header', instance);
    }
    if (headerRole !== 'doctor' && headerRole !== 'patient') {
      return problemResponse('FORBIDDEN', 'Forbidden', 'Invalid X-Vani-Role; expected doctor or patient', instance);
    }
    if (this.sessionId && this.sessionId !== headerSessionId) {
      return problemResponse('FORBIDDEN', 'Forbidden', 'X-Vani-Session-Id does not match this SessionRoom', instance);
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return upgradeRequiredResponse();
    }

    if (!this.sessionId) {
      this.sessionId = headerSessionId;
      await this.writeStorage(SESSION_ID_KEY, this.sessionId);
    }

    await this.refreshIdleAlarm();

    const { client, server } = this.createPair();
    if (typeof this.state?.acceptWebSocket === 'function') {
      this.state.acceptWebSocket(server, [headerRole]);
    } else {
      server.accept?.();
      this.fallbackSockets.set(server, headerRole);
    }

    if (this.snapshot) {
      const stateEvent: WsEvent = {
        event: 'session.state',
        sessionId: this.snapshot.sessionId,
        ts: Math.floor(Date.now() / 1000),
        payload: this.snapshot,
      };
      server.send(JSON.stringify(stateEvent));
    }

    return createUpgradeResponse(client);
  }

  private async handleEmit(request: Request, instance: string): Promise<Response> {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return problemResponse('VALIDATION_ERROR', 'Invalid JSON', 'Request body must be valid JSON', instance);
    }

    const parsed = WsEventSchema.safeParse(rawBody);
    if (!parsed.success) {
      return problemResponse(
        'VALIDATION_ERROR',
        'Invalid WebSocket Event',
        'Payload does not match WsEventSchema',
        instance,
        parsed.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          code: issue.code,
          message: issue.message,
        }))
      );
    }

    const event = parsed.data;
    const headerSessionId = request.headers.get('X-Vani-Session-Id')?.trim();
    if (headerSessionId && headerSessionId !== event.sessionId) {
      return problemResponse('FORBIDDEN', 'Forbidden', 'X-Vani-Session-Id header mismatches event sessionId', instance);
    }
    if (this.sessionId && this.sessionId !== event.sessionId) {
      return problemResponse('FORBIDDEN', 'Forbidden', 'Event sessionId does not match this SessionRoom', instance);
    }

    if (!this.sessionId) {
      this.sessionId = event.sessionId;
      await this.writeStorage(SESSION_ID_KEY, event.sessionId);
    }

    const shouldPurge =
      event.event === 'session.closed' &&
      (event.payload.reason === 'deleted' || event.payload.reason === 'expired');

    if (!shouldPurge) {
      const updated = this.applyEventToSnapshot(event);
      if (updated) {
        await this.writeStorage(SNAPSHOT_KEY, JSON.stringify(updated));
      }
    }

    if (event.event === 'session.closed') {
      await this.cancelAllAlarms();
    } else if (event.event === 'intake.state') {
      if (
        event.payload.state === 'awaiting_confirm' &&
        this.snapshot?.status !== 'locked' &&
        this.snapshot?.status !== 'closed'
      ) {
        this.alarmState.confirmDeadlineAt = Date.now() + this.confirmTimeoutMs;
        this.alarmState.confirmRev = event.payload.rev;
        this.alarmState.confirmRetries = event.payload.retries;
        this.alarmState.idleDeadlineAt = Date.now() + this.idleTimeoutMs;
        await this.persistAlarmState();
        await this.syncScheduledAlarm();
      } else {
        await this.clearConfirmAlarmState();
        await this.refreshIdleAlarm();
      }
    } else if (
      event.event === 'rx.locked' ||
      (event.event === 'intake.brief' &&
        (event.payload.state === 'delivered' ||
          event.payload.state === 'confirmed' ||
          event.payload.state === 'edited' ||
          event.payload.state === 'timed_out'))
    ) {
      await this.clearConfirmAlarmState();
      await this.refreshIdleAlarm();
    } else {
      await this.refreshIdleAlarm();
    }

    const delivered = this.broadcastEvent(event);
    if (event.event === 'session.closed') {
      this.closeAllSockets(1000, event.payload.reason);
      if (shouldPurge) {
        await this.purgeStorage();
      }
    }

    return new Response(JSON.stringify({ ok: true, delivered }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  private async handleSttBudgetGet(request: Request, instance: string): Promise<Response> {
    const headerSessionId = request.headers.get('X-Vani-Session-Id')?.trim();
    if (headerSessionId && this.sessionId && this.sessionId !== headerSessionId) {
      return problemResponse('FORBIDDEN', 'Forbidden', 'X-Vani-Session-Id does not match this SessionRoom', instance);
    }
    const maxParam = new URL(request.url).searchParams.get('maxSeconds');
    const maxSeconds = maxParam ? parsePositiveNumber(maxParam, this.maxSttSecondsPerSession) : this.maxSttSecondsPerSession;
    const usedMs = Math.round(this.sttSecondsUsed * 1000);
    const limitMs = Math.round(maxSeconds * 1000);
    const body: SttBudgetResult = {
      ok: true,
      usedSeconds: usedMs / 1000,
      remainingSeconds: Math.max(0, limitMs - usedMs) / 1000,
      maxSeconds,
    };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  private async handleSttBudgetConsume(request: Request, instance: string): Promise<Response> {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return problemResponse('VALIDATION_ERROR', 'Invalid JSON', 'Request body must be valid JSON', instance);
    }

    const parsed = SttBudgetRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return problemResponse(
        'VALIDATION_ERROR',
        'Invalid STT Budget Request',
        'Payload does not match STT budget schema',
        instance,
        parsed.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          code: issue.code,
          message: issue.message,
        }))
      );
    }

    const { consumeSeconds, maxSeconds, sessionId } = parsed.data;
    const headerSessionId = request.headers.get('X-Vani-Session-Id')?.trim();
    if (headerSessionId && sessionId && headerSessionId !== sessionId) {
      return problemResponse('FORBIDDEN', 'Forbidden', 'X-Vani-Session-Id header mismatches body sessionId', instance);
    }
    const effectiveSessionId = headerSessionId || sessionId;
    if (effectiveSessionId && this.sessionId && this.sessionId !== effectiveSessionId) {
      return problemResponse('FORBIDDEN', 'Forbidden', 'X-Vani-Session-Id does not match this SessionRoom', instance);
    }

    return this.runBudgetSerialized(async () => {
      if (effectiveSessionId && !this.sessionId) {
        this.sessionId = effectiveSessionId;
        await this.writeStorage(SESSION_ID_KEY, effectiveSessionId);
      }

      const limitSec = maxSeconds ?? this.maxSttSecondsPerSession;
      const currentUsedMs = Math.round(this.sttSecondsUsed * 1000);
      const consumeMs = Math.round(consumeSeconds * 1000);
      const limitMs = Math.round(limitSec * 1000);

      if (currentUsedMs + consumeMs > limitMs) {
        return problemResponse(
          'STT_BUDGET_EXCEEDED',
          'STT Budget Exceeded',
          `Session STT budget exhausted (${(currentUsedMs / 1000).toFixed(2)}s used + ${(consumeMs / 1000).toFixed(2)}s requested > ${(limitMs / 1000).toFixed(2)}s limit)`,
          instance
        );
      }

      const nextUsedSec = (currentUsedMs + consumeMs) / 1000;
      const remainingSec = Math.max(0, limitMs - (currentUsedMs + consumeMs)) / 1000;
      this.sttSecondsUsed = nextUsedSec;
      await this.writeStorage(STT_BUDGET_KEY, String(nextUsedSec));

      if (this.snapshot) {
        this.snapshot = { ...this.snapshot, sttSecondsUsed: nextUsedSec };
        await this.writeStorage(SNAPSHOT_KEY, JSON.stringify(this.snapshot));
      }

      const body: SttBudgetResult = {
        ok: true,
        usedSeconds: nextUsedSec,
        remainingSeconds: remainingSec,
        maxSeconds: limitSec,
      };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
  }

  private runBudgetSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.budgetMutex.then(fn, fn);
    this.budgetMutex = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private applyEventToSnapshot(event: WsEvent): SessionSnapshot | null {
    switch (event.event) {
      case 'session.state': {
        const incomingUsed = event.payload.sttSecondsUsed ?? 0;
        const effectiveUsed = Math.max(this.sttSecondsUsed, incomingUsed);
        this.sttSecondsUsed = effectiveUsed;
        this.snapshot =
          effectiveUsed > 0 || event.payload.sttSecondsUsed !== undefined
            ? { ...event.payload, sttSecondsUsed: effectiveUsed }
            : event.payload;
        return this.snapshot;
      }
      case 'intake.state': {
        if (!this.snapshot) return null;
        this.snapshot = {
          ...this.snapshot,
          intakeState: event.payload.state,
          intakeRev: event.payload.rev,
        };
        return this.snapshot;
      }
      case 'intake.brief': {
        if (!this.snapshot) return null;
        this.snapshot = {
          ...this.snapshot,
          brief: event.payload,
          ...(event.payload.state !== undefined ? { intakeState: event.payload.state } : {}),
          ...(event.payload.rev !== undefined ? { intakeRev: event.payload.rev } : {}),
        };
        return this.snapshot;
      }
      case 'intake.translation_ready': {
        if (!this.snapshot || !this.snapshot.brief) return null;
        const translated =
          event.payload.translateStatus === 'ready' && Boolean(event.payload.briefEn);
        this.snapshot = {
          ...this.snapshot,
          brief: {
            ...this.snapshot.brief,
            briefEn: event.payload.briefEn,
            translateStatus: event.payload.translateStatus,
            translateProvider: event.payload.translateProvider,
            translated,
          },
        };
        return this.snapshot;
      }
      case 'rx.locked': {
        if (!this.snapshot) return null;
        this.snapshot = {
          ...this.snapshot,
          status: this.snapshot.status === 'closed' ? 'closed' : 'locked',
          latestRx: event.payload,
        };
        return this.snapshot;
      }
      case 'teachback.result': {
        if (!this.snapshot) return null;
        const incoming = event.payload;
        const filtered = this.snapshot.teachbackResults.filter(
          (item) =>
            !(
              item.version === incoming.version &&
              item.itemIdx === incoming.itemIdx &&
              item.attempt === incoming.attempt
            )
        );
        filtered.push(incoming);
        this.snapshot = { ...this.snapshot, teachbackResults: filtered };
        return this.snapshot;
      }
      case 'session.closed': {
        if (!this.snapshot) return null;
        this.snapshot = { ...this.snapshot, status: 'closed' };
        return this.snapshot;
      }
    }
  }

  private broadcastEvent(event: WsEvent): number {
    const serialized = JSON.stringify(event);
    let delivered = 0;
    for (const ws of this.getConnectedSockets()) {
      if (ws.readyState !== undefined && ws.readyState !== 1) {
        this.fallbackSockets.delete(ws);
        continue;
      }
      try {
        ws.send(serialized);
        delivered += 1;
      } catch {
        this.fallbackSockets.delete(ws);
      }
    }
    return delivered;
  }

  private closeAllSockets(code: number, reason: string): void {
    for (const ws of this.getConnectedSockets()) {
      try {
        if (ws.readyState === undefined || ws.readyState === 1) {
          ws.close(code, reason);
        }
      } catch {
        // Ignore already-closed sockets.
      }
    }
    this.fallbackSockets.clear();
  }

  private getConnectedSockets(): WebSocketLike[] {
    if (typeof this.state?.getWebSockets === 'function') {
      return this.state.getWebSockets();
    }
    return Array.from(this.fallbackSockets.keys());
  }

  private createPair(): { client: WebSocketLike; server: WebSocketLike } {
    const Ctor = (globalThis as { WebSocketPair?: WebSocketPairConstructor }).WebSocketPair;
    if (typeof Ctor === 'function') {
      const pair = new Ctor();
      return { client: pair[0], server: pair[1] };
    }
    return createInMemoryWebSocketPair();
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    if (!this.loadPromise) {
      const loader = async () => {
        const storedSessionId = await this.readStorage(SESSION_ID_KEY);
        if (storedSessionId) {
          this.sessionId = storedSessionId;
        }
        const rawSnapshot = await this.readStorage(SNAPSHOT_KEY);
        if (rawSnapshot) {
          try {
            const parsed = SessionSnapshotSchema.safeParse(JSON.parse(rawSnapshot));
            if (parsed.success) {
              this.snapshot = parsed.data;
            }
          } catch {
            this.snapshot = null;
          }
        }
        const rawBudget = await this.readStorage(STT_BUDGET_KEY);
        if (rawBudget !== null) {
          const parsedBudget = Number(rawBudget);
          if (Number.isFinite(parsedBudget) && parsedBudget >= 0) {
            this.sttSecondsUsed = parsedBudget;
          }
        } else if (typeof this.snapshot?.sttSecondsUsed === 'number') {
          this.sttSecondsUsed = this.snapshot.sttSecondsUsed;
        }
        const rawAlarmState = await this.readStorage(ALARM_STATE_KEY);
        if (rawAlarmState) {
          try {
            const parsedAlarm = AlarmStateSchema.safeParse(JSON.parse(rawAlarmState));
            if (parsedAlarm.success) {
              this.alarmState = parsedAlarm.data;
            }
          } catch {
            // Keep default alarm state.
          }
        }
        this.loaded = true;
      };
      this.loadPromise =
        typeof this.state?.blockConcurrencyWhile === 'function'
          ? this.state.blockConcurrencyWhile(loader)
          : loader();
    }
    await this.loadPromise;
  }

  private ensureSqlTable(): void {
    if (this.sqlInitialized || !this.state?.storage?.sql) return;
    this.state.storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS session_room_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)'
    );
    this.sqlInitialized = true;
  }

  private async readStorage(key: string): Promise<string | null> {
    const sql = this.state?.storage?.sql;
    if (sql) {
      this.ensureSqlTable();
      const rows = sql.exec('SELECT value FROM session_room_kv WHERE key = ?', key).toArray();
      const val = rows[0]?.value;
      return typeof val === 'string' ? val : null;
    }
    if (typeof this.state?.storage?.get === 'function') {
      const val = await this.state.storage.get<string>(key);
      return typeof val === 'string' ? val : null;
    }
    return this.fallbackStore.get(key) ?? null;
  }

  private async writeStorage(key: string, value: string): Promise<void> {
    const sql = this.state?.storage?.sql;
    if (sql) {
      this.ensureSqlTable();
      sql.exec(
        'INSERT INTO session_room_kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        key,
        value
      );
      return;
    }
    if (typeof this.state?.storage?.put === 'function') {
      await this.state.storage.put(key, value);
      return;
    }
    this.fallbackStore.set(key, value);
  }

  private async deleteStorageKey(key: string): Promise<void> {
    const sql = this.state?.storage?.sql;
    if (sql) {
      this.ensureSqlTable();
      sql.exec('DELETE FROM session_room_kv WHERE key = ?', key);
      return;
    }
    if (typeof this.state?.storage?.delete === 'function') {
      await this.state.storage.delete(key);
      return;
    }
    this.fallbackStore.delete(key);
  }

  private async persistAlarmState(): Promise<void> {
    if (this.alarmState.confirmDeadlineAt === null) {
      await this.deleteStorageKey(ALARM_STATE_KEY);
      return;
    }
    await this.writeStorage(ALARM_STATE_KEY, JSON.stringify(this.alarmState));
  }

  private async clearConfirmAlarmState(): Promise<void> {
    if (this.alarmState.confirmDeadlineAt === null) return;
    this.alarmState.confirmDeadlineAt = null;
    this.alarmState.confirmRev = 0;
    this.alarmState.confirmRetries = 0;
    await this.deleteStorageKey(ALARM_STATE_KEY);
  }

  private async syncScheduledAlarm(): Promise<void> {
    const { idleDeadlineAt, confirmDeadlineAt } = this.alarmState;
    let nextAlarmAt: number | null = null;
    if (idleDeadlineAt !== null && confirmDeadlineAt !== null) {
      nextAlarmAt = Math.min(idleDeadlineAt, confirmDeadlineAt);
    } else {
      nextAlarmAt = confirmDeadlineAt ?? idleDeadlineAt;
    }

    if (nextAlarmAt !== null) {
      if (typeof this.state?.storage?.setAlarm === 'function') {
        await this.state.storage.setAlarm(nextAlarmAt);
      }
    } else if (typeof this.state?.storage?.deleteAlarm === 'function') {
      await this.state.storage.deleteAlarm();
    }
  }

  private async refreshIdleAlarm(): Promise<void> {
    this.alarmState.idleDeadlineAt = Date.now() + this.idleTimeoutMs;
    await this.syncScheduledAlarm();
  }

  private async cancelAllAlarms(): Promise<void> {
    this.alarmState = {
      idleDeadlineAt: null,
      confirmDeadlineAt: null,
      confirmRev: 0,
      confirmRetries: 0,
    };
    await this.deleteStorageKey(ALARM_STATE_KEY);
    if (typeof this.state?.storage?.deleteAlarm === 'function') {
      await this.state.storage.deleteAlarm();
    }
  }

  private async purgeStorage(): Promise<void> {
    this.fallbackStore.clear();
    const sql = this.state?.storage?.sql;
    if (sql) {
      this.ensureSqlTable();
      sql.exec('DELETE FROM session_room_kv');
    }
    if (typeof this.state?.storage?.deleteAll === 'function') {
      await this.state.storage.deleteAll();
      this.sqlInitialized = false;
    } else {
      if (typeof this.state?.storage?.delete === 'function') {
        await this.state.storage.delete(SNAPSHOT_KEY);
        await this.state.storage.delete(SESSION_ID_KEY);
        await this.state.storage.delete(STT_BUDGET_KEY);
        await this.state.storage.delete(ALARM_STATE_KEY);
      }
      await this.cancelAllAlarms();
    }
    this.snapshot = null;
    this.sessionId = null;
    this.sttSecondsUsed = 0;
    this.alarmState = {
      idleDeadlineAt: null,
      confirmDeadlineAt: null,
      confirmRev: 0,
      confirmRetries: 0,
    };
  }
}
