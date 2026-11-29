// purpose: Structural WebSocket/DO types and in-memory WebSocketPair fallback for Node unit tests.

export interface WebSocketLike {
  readyState: number;
  send(data: string | ArrayBuffer | ArrayBufferView): void;
  close(code?: number, reason?: string): void;
  accept?(): void;
  addEventListener?(type: 'message' | 'close' | 'error', listener: (event: unknown) => void): void;
  removeEventListener?(type: 'message' | 'close' | 'error', listener: (event: unknown) => void): void;
}

export interface SqlStorageCursorLike {
  toArray(): Array<Record<string, unknown>>;
}

export interface SqlStorageLike {
  exec(query: string, ...bindings: unknown[]): SqlStorageCursorLike;
}

export interface DurableObjectStorageLike {
  sql?: SqlStorageLike;
  get?<T = unknown>(key: string): Promise<T | undefined>;
  put?<T = unknown>(key: string, value: T): Promise<void>;
  delete?(key: string): Promise<boolean>;
  deleteAll?(): Promise<void>;
  setAlarm?(scheduledTime: number | Date): Promise<void>;
  getAlarm?(): Promise<number | null>;
  deleteAlarm?(): Promise<void>;
}

export interface DurableObjectStateLike {
  storage?: DurableObjectStorageLike;
  acceptWebSocket?(ws: WebSocketLike, tags?: string[]): void;
  getWebSockets?(tag?: string): WebSocketLike[];
  blockConcurrencyWhile?<T>(callback: () => Promise<T>): Promise<T>;
}

type WsListener = (event: unknown) => void;

export class InMemoryWebSocket implements WebSocketLike {
  public static readonly CONNECTING = 0;
  public static readonly OPEN = 1;
  public static readonly CLOSING = 2;
  public static readonly CLOSED = 3;

  public readyState: number = InMemoryWebSocket.OPEN;
  public peer: InMemoryWebSocket | null = null;
  public accepted = false;
  public onServerMessage?: (data: string | ArrayBuffer) => void;
  public onServerClose?: (code: number, reason: string, wasClean: boolean) => void;
  public onServerError?: (error: unknown) => void;

  private readonly listeners: Record<'message' | 'close' | 'error', Set<WsListener>> = {
    message: new Set(),
    close: new Set(),
    error: new Set(),
  };
  private readonly bufferedMessages: Array<string | ArrayBuffer> = [];
  private bufferedClose: { code: number; reason: string; wasClean: boolean } | null = null;
  private flushScheduled = false;

  public accept(): void {
    if (this.accepted) return;
    this.accepted = true;
    this.flushBuffered();
  }

  public addEventListener(type: 'message' | 'close' | 'error', listener: WsListener): void {
    this.listeners[type].add(listener);
    if (!this.accepted && (this.bufferedMessages.length > 0 || this.bufferedClose !== null) && !this.flushScheduled) {
      this.flushScheduled = true;
      queueMicrotask(() => {
        this.flushScheduled = false;
        if (!this.accepted) {
          this.accept();
        }
      });
    }
  }

  public removeEventListener(type: 'message' | 'close' | 'error', listener: WsListener): void {
    this.listeners[type].delete(listener);
  }

  public send(data: string | ArrayBuffer | ArrayBufferView): void {
    if (this.readyState !== InMemoryWebSocket.OPEN) {
      throw new Error('Cannot send on closed WebSocket');
    }
    if (!this.peer || this.peer.readyState !== InMemoryWebSocket.OPEN) {
      return;
    }
    const payload: string | ArrayBuffer =
      typeof data === 'string'
        ? data
        : data instanceof ArrayBuffer
          ? data
          : (data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);

    if (this.peer.onServerMessage) {
      this.peer.onServerMessage(payload);
    } else {
      this.peer.receiveMessage(payload);
    }
  }

  public close(code = 1000, reason = ''): void {
    if (this.readyState === InMemoryWebSocket.CLOSED) return;
    this.readyState = InMemoryWebSocket.CLOSED;

    if (this.peer && this.peer.readyState !== InMemoryWebSocket.CLOSED) {
      this.peer.readyState = InMemoryWebSocket.CLOSED;
      if (this.peer.onServerClose) {
        this.peer.onServerClose(code, reason, true);
      } else {
        this.peer.receiveClose(code, reason, true);
      }
    }

    this.dispatchOrBufferClose(code, reason, true);
  }

  public triggerError(error: unknown): void {
    if (this.onServerError) {
      this.onServerError(error);
      return;
    }
    for (const fn of this.listeners.error) {
      fn({ type: 'error', error });
    }
  }

  private receiveMessage(data: string | ArrayBuffer): void {
    if (this.readyState !== InMemoryWebSocket.OPEN) return;
    if (!this.accepted) {
      this.bufferedMessages.push(data);
      return;
    }
    for (const fn of this.listeners.message) {
      fn({ type: 'message', data });
    }
  }

  private receiveClose(code: number, reason: string, wasClean: boolean): void {
    this.readyState = InMemoryWebSocket.CLOSED;
    this.dispatchOrBufferClose(code, reason, wasClean);
  }

  private dispatchOrBufferClose(code: number, reason: string, wasClean: boolean): void {
    if (!this.accepted) {
      this.bufferedClose = { code, reason, wasClean };
      return;
    }
    for (const fn of this.listeners.close) {
      fn({ type: 'close', code, reason, wasClean });
    }
  }

  private flushBuffered(): void {
    while (this.bufferedMessages.length > 0) {
      const msg = this.bufferedMessages.shift()!;
      for (const fn of this.listeners.message) {
        fn({ type: 'message', data: msg });
      }
    }
    if (this.bufferedClose) {
      const closeInfo = this.bufferedClose;
      this.bufferedClose = null;
      for (const fn of this.listeners.close) {
        fn({ type: 'close', ...closeInfo });
      }
    }
  }
}

export function createInMemoryWebSocketPair(): { client: InMemoryWebSocket; server: InMemoryWebSocket } {
  const client = new InMemoryWebSocket();
  const server = new InMemoryWebSocket();
  client.peer = server;
  server.peer = client;
  return { client, server };
}
