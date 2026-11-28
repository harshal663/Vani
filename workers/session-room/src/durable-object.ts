import { WsEventSchema, type WsEvent } from '@vani/schema';

export { createSessionEvent } from './events.js';

interface RoomSocketMeta {
  socket: WebSocket;
  sessionId: string;
  actorRole: string;
  actorId: string;
}

/**
 * Isolated Cloudflare Durable Object representing one consultation session room.
 * - Authorizes every WebSocket upgrade via verified internal Worker headers.
 * - Prevents cross-session access by binding each room instance strictly to one sessionId.
 * - Buffers recent events for reconnect replay; D1 remains the authoritative persistent state.
 */
export class SessionRoom {
  private readonly connections = new Set<RoomSocketMeta>();
  private readonly recentEvents: WsEvent[] = [];
  private boundSessionId: string | null = null;
  private static readonly MAX_RECENT_EVENTS = 50;

  // DurableObjectState is accepted for Cloudflare runtime compatibility without requiring Node imports
  constructor(private readonly _state?: unknown, private readonly _env?: unknown) {}

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // Internal event emission endpoint (invoked by Worker API strictly AFTER D1 persistence)
    if (request.method === 'POST' && url.pathname === '/emit') {
      const raw = await request.json();
      const parsed = WsEventSchema.safeParse(raw);
      if (!parsed.success) {
        return new Response(JSON.stringify({ ok: false, error: 'Invalid event payload' }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        });
      }

      const event = parsed.data;
      if (this.boundSessionId && this.boundSessionId !== event.sessionId) {
        return new Response(JSON.stringify({ ok: false, error: 'Cross-session event rejected' }), {
          status: 403,
          headers: { 'content-type': 'application/json' },
        });
      }
      this.boundSessionId = event.sessionId;
      this.pushAndBroadcast(event);

      return new Response(
        JSON.stringify({ ok: true, deliveredTo: this.connections.size, eventId: event.eventId }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    // Reconnect/polling helper to fetch recent room events
    if (request.method === 'GET' && url.pathname === '/events') {
      const authorizedSessionId = request.headers.get('X-Vani-Authorized-Session-Id');
      if (!authorizedSessionId || (this.boundSessionId && authorizedSessionId !== this.boundSessionId)) {
        return new Response(JSON.stringify({ ok: false, error: 'Unauthorized room access' }), {
          status: 403,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true, events: this.recentEvents }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    // Authorized WebSocket upgrade
    if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const authorizedSessionId = request.headers.get('X-Vani-Authorized-Session-Id');
      const actorRole = request.headers.get('X-Vani-Actor-Role');
      const actorId = request.headers.get('X-Vani-Actor-Id') ?? 'anonymous';

      if (!authorizedSessionId || !actorRole) {
        return new Response('Unauthorized WebSocket connection', { status: 401 });
      }
      if (this.boundSessionId && this.boundSessionId !== authorizedSessionId) {
        return new Response('Cross-session WebSocket access forbidden', { status: 403 });
      }
      this.boundSessionId = authorizedSessionId;

      // Cloudflare Workers WebSocketPair global
      const PairCtor = (globalThis as unknown as { WebSocketPair?: new () => { 0: WebSocket; 1: WebSocket } }).WebSocketPair;
      if (!PairCtor) {
        return new Response(
          JSON.stringify({
            ok: false,
            error: 'WebSocketPair unavailable in this runtime; use polling fallback via GET /api/v1/sessions/:sessionId',
          }),
          { status: 501, headers: { 'content-type': 'application/json' } }
        );
      }

      const pair = new PairCtor();
      const client = pair[0];
      const server = pair[1] as WebSocket & { accept?: () => void };
      server.accept?.();

      const meta: RoomSocketMeta = {
        socket: server,
        sessionId: authorizedSessionId,
        actorRole,
        actorId,
      };
      this.connections.add(meta);

      server.addEventListener('close', () => {
        this.connections.delete(meta);
      });
      server.addEventListener('error', () => {
        this.connections.delete(meta);
      });
      server.addEventListener('message', (msgEvent) => {
        // Handle client ping / resync requests
        try {
          const parsed = JSON.parse(String(msgEvent.data)) as { type?: string };
          if (parsed.type === 'PING') {
            server.send(JSON.stringify({ type: 'PONG', timestamp: new Date().toISOString() }));
          } else if (parsed.type === 'RESYNC') {
            server.send(JSON.stringify({ type: 'RECENT_EVENTS', events: this.recentEvents }));
          }
        } catch {
          // Ignore malformed client frames
        }
      });

      // Send recent buffered events on connect to assist reconnect recovery
      if (this.recentEvents.length > 0) {
        try {
          server.send(JSON.stringify({ type: 'RECENT_EVENTS', events: this.recentEvents }));
        } catch {
          this.connections.delete(meta);
        }
      }

      return new Response(null, {
        status: 101,
        webSocket: client,
      } as ResponseInit);
    }

    return new Response('Not found', { status: 404 });
  }

  private pushAndBroadcast(event: WsEvent): void {
    this.recentEvents.push(event);
    if (this.recentEvents.length > SessionRoom.MAX_RECENT_EVENTS) {
      this.recentEvents.shift();
    }

    const serialized = JSON.stringify(event);
    for (const conn of this.connections) {
      try {
        conn.socket.send(serialized);
      } catch {
        this.connections.delete(conn);
      }
    }
  }
}

export interface SessionRoomNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(input: Request | string | URL, init?: RequestInit): Promise<Response> };
}

/**
 * Deterministic in-memory Durable Object namespace for local integration & acceptance testing.
 */
export class InMemorySessionRoomNamespace implements SessionRoomNamespaceLike {
  private readonly rooms = new Map<string, SessionRoom>();

  idFromName(name: string): string {
    return name;
  }

  get(id: unknown): { fetch(input: Request | string | URL, init?: RequestInit): Promise<Response> } {
    const key = String(id);
    let room = this.rooms.get(key);
    if (!room) {
      room = new SessionRoom();
      this.rooms.set(key, room);
    }
    return {
      fetch: (input: Request | string | URL, init?: RequestInit) => {
        const req = input instanceof Request ? input : new Request(input, init);
        return room!.fetch(req);
      },
    };
  }
}
