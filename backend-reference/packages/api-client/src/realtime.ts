import { API_ENDPOINTS, WsEventSchema, type SessionSummary, type WsEvent } from '@vani/schema';
import type { VaniApiClient } from './client.js';

export interface RealtimeClientOptions {
  baseUrl: string;
  sessionId: string;
  token: string;
  apiClient: VaniApiClient;
  onEvent: (event: WsEvent) => void;
  onSessionRecovered?: (session: SessionSummary) => void;
  pollIntervalMs?: number;
}

/**
 * Browser-safe SessionRoom realtime client with reconnect + authoritative D1 polling fallback.
 */
export class VaniSessionRealtimeClient {
  private ws: WebSocket | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private closedManually = false;

  constructor(private readonly options: RealtimeClientOptions) {}

  connect(): void {
    this.closedManually = false;
    const WsCtor = globalThis.WebSocket;
    if (!WsCtor) {
      this.startPolling();
      return;
    }

    const wsBase = this.options.baseUrl
      .replace(/^http:\/\//i, 'ws://')
      .replace(/^https:\/\//i, 'wss://')
      .replace(/\/+$/, '');
    const url = `${wsBase}${API_ENDPOINTS.sessions.ws(this.options.sessionId)}?token=${encodeURIComponent(this.options.token)}`;

    try {
      this.ws = new WsCtor(url);
      this.ws.addEventListener('open', () => {
        this.stopPolling();
        // Recover authoritative session state on every (re)connect
        void this.recoverState();
      });
      this.ws.addEventListener('message', (msg) => {
        try {
          const parsed = JSON.parse(String(msg.data)) as { type?: string; events?: unknown[] };
          if (parsed.type === 'RECENT_EVENTS' && Array.isArray(parsed.events)) {
            for (const ev of parsed.events) {
              const valid = WsEventSchema.safeParse(ev);
              if (valid.success) this.options.onEvent(valid.data);
            }
            return;
          }
          const valid = WsEventSchema.safeParse(parsed);
          if (valid.success) {
            this.options.onEvent(valid.data);
          }
        } catch {
          // Ignore non-JSON frames
        }
      });
      this.ws.addEventListener('close', () => {
        if (!this.closedManually) {
          this.startPolling();
        }
      });
      this.ws.addEventListener('error', () => {
        this.startPolling();
      });
    } catch {
      this.startPolling();
    }
  }

  async recoverState(): Promise<SessionSummary | null> {
    try {
      const res = await this.options.apiClient.getSession(this.options.sessionId, this.options.token);
      this.options.onSessionRecovered?.(res.data);
      return res.data;
    } catch {
      return null;
    }
  }

  private startPolling(): void {
    if (this.pollTimer) return;
    const interval = this.options.pollIntervalMs ?? 5000;
    this.pollTimer = setInterval(() => {
      void this.recoverState();
    }, interval);
  }

  private stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  disconnect(): void {
    this.closedManually = true;
    this.stopPolling();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
  }
}
