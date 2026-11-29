// purpose: SessionRoom WebSocket client with exponential backoff, 5s polling fallback, and React hook.
import { useCallback, useEffect, useRef, useState } from 'react';
import { WsEventSchema, type SessionSnapshot, type WsEvent } from '@vani/schema';
import { VaniApiClient } from './client.js';

export type SessionRole = 'doctor' | 'patient';
export type SessionSocketStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'polling'
  | 'closed'
  | 'error';

export interface WebSocketLike {
  readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  close(code?: number, reason?: string): void;
}

export interface SessionSocketOptions {
  client?: VaniApiClient;
  baseUrl?: string;
  token?: string;
  pollIntervalMs?: number;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  webSocketFactory?: (url: string) => WebSocketLike;
  onEvent?: (event: WsEvent) => void;
  onSnapshot?: (snapshot: SessionSnapshot) => void;
  onStatusChange?: (status: SessionSocketStatus) => void;
  onError?: (error: unknown) => void;
}

export interface UseSessionSocketOptions extends SessionSocketOptions {
  enabled?: boolean;
}

export interface UseSessionSocketResult {
  status: SessionSocketStatus;
  snapshot: SessionSnapshot | null;
  lastEvent: WsEvent | null;
  error: unknown;
  disconnect: () => void;
  reconnect: () => void;
}

const DEFAULT_POLL_INTERVAL_MS = 5000;
const DEFAULT_RECONNECT_BASE_MS = 500;
const DEFAULT_RECONNECT_MAX_MS = 10000;

export class VaniSessionSocket {
  readonly sessionId: string;
  readonly role: SessionRole;
  private readonly client: VaniApiClient;
  private readonly token?: string;
  private readonly pollIntervalMs: number;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;
  private readonly webSocketFactory?: (url: string) => WebSocketLike;
  private readonly onEventCb?: (event: WsEvent) => void;
  private readonly onSnapshotCb?: (snapshot: SessionSnapshot) => void;
  private readonly onStatusChangeCb?: (status: SessionSocketStatus) => void;
  private readonly onErrorCb?: (error: unknown) => void;

  private ws: WebSocketLike | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pollAbort: AbortController | null = null;
  private reconnectAttempt = 0;
  private disposed = false;
  private closedByServer = false;
  private status: SessionSocketStatus = 'idle';

  constructor(sessionId: string, role: SessionRole, options: SessionSocketOptions = {}) {
    this.sessionId = sessionId;
    this.role = role;
    this.token = options.token;
    this.client =
      options.client ??
      new VaniApiClient({
        baseUrl: options.baseUrl,
        ...(role === 'doctor' && options.token ? { doctorToken: options.token } : {}),
        ...(role === 'patient' && options.token ? { patientToken: options.token } : {}),
      });
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.reconnectBaseMs = options.reconnectBaseMs ?? DEFAULT_RECONNECT_BASE_MS;
    this.reconnectMaxMs = options.reconnectMaxMs ?? DEFAULT_RECONNECT_MAX_MS;
    this.webSocketFactory = options.webSocketFactory;
    this.onEventCb = options.onEvent;
    this.onSnapshotCb = options.onSnapshot;
    this.onStatusChangeCb = options.onStatusChange;
    this.onErrorCb = options.onError;
  }

  getStatus(): SessionSocketStatus {
    return this.status;
  }

  connect(): void {
    this.disposed = false;
    this.closedByServer = false;
    this.openWebSocket();
  }

  disconnect(): void {
    this.disposed = true;
    this.clearReconnectTimer();
    this.stopPolling();
    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try {
        socket.close(1000, 'client_disconnect');
      } catch {
        // Ignore close errors during teardown.
      }
    }
    this.setStatus('closed');
  }

  async pollOnce(): Promise<void> {
    if (this.disposed || this.closedByServer) {
      return;
    }
    this.pollAbort?.abort();
    const controller = new AbortController();
    this.pollAbort = controller;

    try {
      const snapshot = await this.client.getSession(this.sessionId, {
        signal: controller.signal,
        ...(this.role === 'doctor' && this.token ? { doctorToken: this.token } : {}),
        ...(this.role === 'patient' && this.token ? { patientToken: this.token } : {}),
      });
      if (!this.disposed && !this.closedByServer) {
        this.onSnapshotCb?.(snapshot);
      }
    } catch (error) {
      if (!controller.signal.aborted && !this.disposed) {
        this.onErrorCb?.(error);
      }
    }
  }

  private setStatus(next: SessionSocketStatus): void {
    if (this.status === next) {
      return;
    }
    this.status = next;
    this.onStatusChangeCb?.(next);
  }

  private createWebSocket(url: string): WebSocketLike | null {
    if (this.webSocketFactory) {
      return this.webSocketFactory(url);
    }
    if (typeof globalThis.WebSocket === 'function') {
      return new globalThis.WebSocket(url) as unknown as WebSocketLike;
    }
    return null;
  }

  private openWebSocket(): void {
    if (this.disposed || this.closedByServer) {
      return;
    }
    this.clearReconnectTimer();

    const wsUrl = this.client.getWsUrl(this.sessionId, this.role, this.token);
    let socket: WebSocketLike | null = null;
    try {
      socket = this.createWebSocket(wsUrl);
    } catch (error) {
      this.onErrorCb?.(error);
      socket = null;
    }

    if (!socket) {
      this.startPolling();
      return;
    }

    this.ws = socket;
    this.setStatus('connecting');

    socket.onopen = () => {
      if (this.disposed || this.ws !== socket) {
        return;
      }
      this.reconnectAttempt = 0;
      this.stopPolling();
      this.setStatus('connected');
    };

    socket.onmessage = (event) => {
      if (this.disposed || this.ws !== socket) {
        return;
      }
      this.handleRawMessage(event.data);
    };

    socket.onerror = (event) => {
      if (this.disposed || this.ws !== socket) {
        return;
      }
      this.onErrorCb?.(event);
    };

    socket.onclose = () => {
      if (this.ws !== socket) {
        return;
      }
      this.ws = null;
      if (this.disposed || this.closedByServer) {
        return;
      }
      this.startPolling();
      this.scheduleReconnect();
    };
  }

  private handleRawMessage(rawData: unknown): void {
    if (typeof rawData !== 'string') {
      return;
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawData);
    } catch (error) {
      this.onErrorCb?.(error);
      return;
    }

    const result = WsEventSchema.safeParse(parsedJson);
    if (!result.success) {
      this.onErrorCb?.(result.error);
      return;
    }

    const evt = result.data;
    this.onEventCb?.(evt);

    if (evt.event === 'session.state') {
      this.onSnapshotCb?.(evt.payload);
    } else if (evt.event === 'session.closed') {
      this.closedByServer = true;
      this.clearReconnectTimer();
      this.stopPolling();
      this.setStatus('closed');
      try {
        this.ws?.close(1000, 'session_closed');
      } catch {
        // Ignore close errors.
      }
    }
  }

  private startPolling(): void {
    if (this.disposed || this.closedByServer) {
      return;
    }
    this.setStatus('polling');
    if (this.pollTimer !== null) {
      return;
    }
    void this.pollOnce();
    this.pollTimer = setInterval(() => {
      void this.pollOnce();
    }, this.pollIntervalMs);
  }

  private stopPolling(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.pollAbort?.abort();
    this.pollAbort = null;
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.closedByServer || this.reconnectTimer !== null) {
      return;
    }
    const delay = Math.min(
      this.reconnectMaxMs,
      this.reconnectBaseMs * 2 ** this.reconnectAttempt
    );
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openWebSocket();
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}

export function useSessionSocket(
  sessionId: string | null | undefined,
  role: SessionRole,
  options: UseSessionSocketOptions = {}
): UseSessionSocketResult {
  const {
    client,
    baseUrl,
    token,
    enabled = true,
    pollIntervalMs,
    reconnectBaseMs,
    reconnectMaxMs,
    webSocketFactory,
  } = options;

  const [status, setStatus] = useState<SessionSocketStatus>('idle');
  const [snapshot, setSnapshot] = useState<SessionSnapshot | null>(null);
  const [lastEvent, setLastEvent] = useState<WsEvent | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [connectSeq, setConnectSeq] = useState(0);

  const socketRef = useRef<VaniSessionSocket | null>(null);
  const onEventRef = useRef(options.onEvent);
  const onSnapshotRef = useRef(options.onSnapshot);
  const onStatusChangeRef = useRef(options.onStatusChange);
  const onErrorRef = useRef(options.onError);

  onEventRef.current = options.onEvent;
  onSnapshotRef.current = options.onSnapshot;
  onStatusChangeRef.current = options.onStatusChange;
  onErrorRef.current = options.onError;

  useEffect(() => {
    if (!enabled || !sessionId) {
      setStatus('idle');
      return;
    }

    const socket = new VaniSessionSocket(sessionId, role, {
      client,
      baseUrl,
      token,
      pollIntervalMs,
      reconnectBaseMs,
      reconnectMaxMs,
      webSocketFactory,
      onEvent: (evt) => {
        setLastEvent(evt);
        onEventRef.current?.(evt);
      },
      onSnapshot: (snap) => {
        setSnapshot(snap);
        onSnapshotRef.current?.(snap);
      },
      onStatusChange: (nextStatus) => {
        setStatus(nextStatus);
        onStatusChangeRef.current?.(nextStatus);
      },
      onError: (err) => {
        setError(err);
        onErrorRef.current?.(err);
      },
    });

    socketRef.current = socket;
    socket.connect();

    return () => {
      socket.disconnect();
      if (socketRef.current === socket) {
        socketRef.current = null;
      }
    };
  }, [
    sessionId,
    role,
    client,
    baseUrl,
    token,
    enabled,
    pollIntervalMs,
    reconnectBaseMs,
    reconnectMaxMs,
    webSocketFactory,
    connectSeq,
  ]);

  const disconnect = useCallback(() => {
    socketRef.current?.disconnect();
  }, []);

  const reconnect = useCallback(() => {
    setConnectSeq((prev: number) => prev + 1);
  }, []);

  return {
    status,
    snapshot,
    lastEvent,
    error,
    disconnect,
    reconnect,
  };
}
