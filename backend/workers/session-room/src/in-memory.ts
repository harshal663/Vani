// purpose: In-memory SessionRoom Durable Object namespace and state helpers for unit and integration tests.
import type { WsEvent } from '@vani/schema';
import { SessionRoom, type SessionRole, type SessionRoomEnv, type SessionRoomOptions } from './durable-object.js';
import {
  InMemoryWebSocket,
  type DurableObjectStateLike,
  type DurableObjectStorageLike,
  type WebSocketLike,
} from './ws-pair.js';

export interface InMemoryDurableObjectId {
  toString(): string;
  equals(other: InMemoryDurableObjectId): boolean;
  readonly name?: string;
}

export class InMemoryDurableObjectStorage implements DurableObjectStorageLike {
  private readonly store = new Map<string, unknown>();
  public alarmAt: number | null = null;

  public async get<T = unknown>(key: string): Promise<T | undefined> {
    return this.store.get(key) as T | undefined;
  }

  public async put<T = unknown>(key: string, value: T): Promise<void> {
    this.store.set(key, value);
  }

  public async delete(key: string): Promise<boolean> {
    return this.store.delete(key);
  }

  public async deleteAll(): Promise<void> {
    this.store.clear();
    this.alarmAt = null;
  }

  public async setAlarm(scheduledTime: number | Date): Promise<void> {
    this.alarmAt = scheduledTime instanceof Date ? scheduledTime.getTime() : scheduledTime;
  }

  public async getAlarm(): Promise<number | null> {
    return this.alarmAt;
  }

  public async deleteAlarm(): Promise<void> {
    this.alarmAt = null;
  }
}

export class InMemoryDurableObjectState implements DurableObjectStateLike {
  public readonly storage = new InMemoryDurableObjectStorage();
  private readonly sockets = new Map<WebSocketLike, string[]>();
  private room: SessionRoom | null = null;

  public bindRoom(room: SessionRoom): void {
    this.room = room;
  }

  public acceptWebSocket(ws: WebSocketLike, tags: string[] = []): void {
    this.sockets.set(ws, tags);
    if (ws instanceof InMemoryWebSocket) {
      ws.accept();
      ws.onServerMessage = (data) => {
        void this.room?.webSocketMessage(ws, data);
      };
      ws.onServerClose = (code, reason, wasClean) => {
        this.sockets.delete(ws);
        void this.room?.webSocketClose(ws, code, reason, wasClean);
      };
      ws.onServerError = (err) => {
        this.sockets.delete(ws);
        void this.room?.webSocketError(ws, err);
      };
    }
  }

  public getWebSockets(tag?: string): WebSocketLike[] {
    const active: WebSocketLike[] = [];
    for (const [ws, tags] of this.sockets.entries()) {
      if (ws.readyState !== 1) {
        this.sockets.delete(ws);
        continue;
      }
      if (!tag || tags.includes(tag)) {
        active.push(ws);
      }
    }
    return active;
  }

  public async blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T> {
    return callback();
  }
}

export class InMemorySessionRoomStub {
  public readonly id: InMemoryDurableObjectId;
  public readonly state: InMemoryDurableObjectState;
  public readonly room: SessionRoom;

  constructor(id: InMemoryDurableObjectId, env: SessionRoomEnv = {}, options?: SessionRoomOptions) {
    this.id = id;
    this.state = new InMemoryDurableObjectState();
    this.room = new SessionRoom(this.state, env, options);
    this.state.bindRoom(this.room);
  }

  public async fetch(input: Request | URL | string, init?: RequestInit): Promise<Response> {
    const request = input instanceof Request ? input : new Request(input, init);
    return this.room.fetch(request);
  }

  public async connect(
    sessionId: string,
    role: SessionRole | string
  ): Promise<{ response: Response; socket: InMemoryWebSocket | null; messages: WsEvent[] }> {
    const response = await this.fetch('https://session-room/ws', {
      method: 'GET',
      headers: {
        Upgrade: 'websocket',
        'X-Vani-Session-Id': sessionId,
        'X-Vani-Role': role,
      },
    });
    const socket = ((response as unknown as { webSocket?: InMemoryWebSocket }).webSocket ?? null);
    const messages: WsEvent[] = [];
    if (socket) {
      socket.addEventListener('message', (evt) => {
        const raw = (evt as { data?: unknown }).data;
        if (typeof raw === 'string') {
          messages.push(JSON.parse(raw) as WsEvent);
        }
      });
      socket.accept();
    }
    return { response, socket, messages };
  }

  public async emit(event: WsEvent): Promise<Response> {
    return this.fetch('https://session-room/emit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Vani-Session-Id': event.sessionId,
      },
      body: JSON.stringify(event),
    });
  }

  public async consumeSttBudget(
    consumeSeconds: number,
    maxSeconds?: number,
    sessionId?: string
  ): Promise<Response> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (sessionId) {
      headers['X-Vani-Session-Id'] = sessionId;
    }
    return this.fetch('https://session-room/stt-budget', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        consumeSeconds,
        ...(maxSeconds !== undefined ? { maxSeconds } : {}),
        ...(sessionId ? { sessionId } : {}),
      }),
    });
  }

  public async getSttBudget(maxSeconds?: number, sessionId?: string): Promise<Response> {
    const url = new URL('https://session-room/stt-budget');
    if (maxSeconds !== undefined) {
      url.searchParams.set('maxSeconds', String(maxSeconds));
    }
    const headers: Record<string, string> = {};
    if (sessionId) {
      headers['X-Vani-Session-Id'] = sessionId;
    }
    return this.fetch(url.toString(), { method: 'GET', headers });
  }

  public async triggerAlarm(): Promise<void> {
    this.state.storage.alarmAt = null;
    await this.room.alarm();
  }
}

export class InMemorySessionRoomNamespace {
  private readonly rooms = new Map<string, InMemorySessionRoomStub>();
  private readonly env: SessionRoomEnv;
  private readonly options?: SessionRoomOptions;
  private uniqueCounter = 0;

  constructor(env: SessionRoomEnv = {}, options?: SessionRoomOptions) {
    this.env = env;
    this.options = options;
  }

  public idFromName(name: string): InMemoryDurableObjectId {
    const idStr = `name:${name}`;
    return {
      name,
      toString: () => idStr,
      equals: (other) => other.toString() === idStr,
    };
  }

  public idFromString(id: string): InMemoryDurableObjectId {
    return {
      toString: () => id,
      equals: (other) => other.toString() === id,
    };
  }

  public newUniqueId(): InMemoryDurableObjectId {
    this.uniqueCounter += 1;
    const idStr = `unique:${this.uniqueCounter}`;
    return {
      toString: () => idStr,
      equals: (other) => other.toString() === idStr,
    };
  }

  public get(id: InMemoryDurableObjectId): InMemorySessionRoomStub {
    const key = id.toString();
    let stub = this.rooms.get(key);
    if (!stub) {
      stub = new InMemorySessionRoomStub(id, this.env, this.options);
      this.rooms.set(key, stub);
    }
    return stub;
  }

  public getBySessionId(sessionId: string): InMemorySessionRoomStub {
    return this.get(this.idFromName(sessionId));
  }
}
