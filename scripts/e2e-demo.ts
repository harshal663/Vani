// purpose: Automated Granny-to-Granny end-to-end demo script against an in-process HTTP+WS Worker server.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  encodeWav16k,
  VaniApiClient,
  VaniApiError,
  VaniSessionSocket,
  type WebSocketLike,
} from '../backend/packages/api-client/src/index.js';
import { applySpokenEdit, parsePrescription } from '../backend/packages/parser/src/index.js';
import type { WsEvent } from '../backend/packages/schema/src/index.js';
import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
  D1ResultLike,
} from '../backend/workers/api/src/db/types.js';
import { app } from '../backend/workers/api/src/index.js';
import type { Env } from '../backend/workers/api/src/middleware/context.js';
import { clearCatalogCache } from '../backend/workers/api/src/routes/catalog.js';
import { InMemorySessionRoomNamespace, type InMemoryWebSocket } from '../backend/workers/session-room/src/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
const SQL_INIT = readFileSync(resolve(REPO_ROOT, 'backend/migrations/0001_init.sql'), 'utf8');
const SQL_SEED = readFileSync(resolve(REPO_ROOT, 'backend/migrations/0002_seed.sql'), 'utf8');

class NodeSqliteD1Shim implements D1DatabaseLike {
  readonly sqlite: DatabaseSync;

  constructor() {
    this.sqlite = new DatabaseSync(':memory:');
    this.sqlite.exec('PRAGMA foreign_keys = ON;');
  }

  prepare(query: string): D1PreparedStatementLike {
    const sqlite = this.sqlite;
    const boundArgs: unknown[] = [];
    const stmtObj: D1PreparedStatementLike = {
      bind(...values: unknown[]) {
        boundArgs.length = 0;
        boundArgs.push(...values);
        return stmtObj;
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const row = sqlite.prepare(query).get(...(boundArgs as never[])) as Record<string, unknown> | undefined;
        if (!row) return null;
        return colName !== undefined ? ((row[colName] as T) ?? null) : ({ ...row } as T);
      },
      async all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
        const rows = sqlite.prepare(query).all(...(boundArgs as never[])) as Record<string, unknown>[];
        return { results: rows.map((r) => ({ ...r }) as T), success: true, meta: { changes: 0, duration: 0 } };
      },
      async run<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
        const info = sqlite.prepare(query).run(...(boundArgs as never[]));
        return {
          results: [],
          success: true,
          meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid), duration: 0 },
        };
      },
    };
    return stmtObj;
  }

  async batch<T = unknown>(statements: D1PreparedStatementLike[]): Promise<D1ResultLike<T>[]> {
    this.sqlite.exec('BEGIN IMMEDIATE;');
    try {
      const results: D1ResultLike<T>[] = [];
      for (const s of statements) results.push(await s.run<T>());
      this.sqlite.exec('COMMIT;');
      return results;
    } catch (err) {
      this.sqlite.exec('ROLLBACK;');
      throw err;
    }
  }

  async exec(query: string): Promise<{ count: number; duration: number }> {
    this.sqlite.exec(query);
    return { count: 1, duration: 0 };
  }
}

class InMemoryKvMock {
  private readonly store = new Map<string, string>();
  async get(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }
  async put(key: string, value: string): Promise<void> {
    this.store.set(key, value);
  }
}

function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  if (len < 126) {
    return Buffer.concat([Buffer.from([0x80 | opcode, len]), payload]);
  }
  if (len < 65536) {
    const hdr = Buffer.alloc(4);
    hdr[0] = 0x80 | opcode;
    hdr[1] = 126;
    hdr.writeUInt16BE(len, 2);
    return Buffer.concat([hdr, payload]);
  }
  const hdr = Buffer.alloc(10);
  hdr[0] = 0x80 | opcode;
  hdr[1] = 127;
  hdr.writeBigUInt64BE(BigInt(len), 2);
  return Buffer.concat([hdr, payload]);
}

function bridgeWebSocket(req: IncomingMessage, socket: Duplex, inMemWs: InMemoryWebSocket): void {
  const key = req.headers['sec-websocket-key'];
  if (typeof key !== 'string') {
    socket.destroy();
    return;
  }
  const accept = createHash('sha1')
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest('base64');

  socket.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '',
      '',
    ].join('\r\n')
  );

  inMemWs.addEventListener('message', (evt) => {
    const data = (evt as { data?: unknown }).data;
    if (typeof data === 'string' && !socket.destroyed) {
      socket.write(encodeWsFrame(0x1, Buffer.from(data, 'utf8')));
    }
  });
  inMemWs.addEventListener('close', () => {
    if (!socket.destroyed) {
      socket.write(encodeWsFrame(0x8, Buffer.alloc(0)));
      socket.end();
    }
  });

  let buf = Buffer.alloc(0);
  socket.on('data', (chunk: Buffer) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const opcode = buf[0]! & 0x0f;
      const masked = (buf[1]! & 0x80) !== 0;
      let len = buf[1]! & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        offset = 10;
      }
      const maskOffset = masked ? 4 : 0;
      if (buf.length < offset + maskOffset + len) return;
      const payload = Buffer.from(buf.subarray(offset + maskOffset, offset + maskOffset + len));
      if (masked) {
        const mask = buf.subarray(offset, offset + 4);
        for (let i = 0; i < payload.length; i += 1) {
          payload[i] = payload[i]! ^ mask[i % 4]!;
        }
      }
      buf = buf.subarray(offset + maskOffset + len);
      if (opcode === 0x8) {
        inMemWs.close(1000, 'client_closed');
        socket.end();
        return;
      }
      if (opcode === 0x9) {
        socket.write(encodeWsFrame(0xa, payload));
      } else if (opcode === 0x1) {
        inMemWs.send(payload.toString('utf8'));
      }
    }
  });
  socket.on('close', () => {
    if (inMemWs.readyState === 1) inMemWs.close(1000, 'socket_closed');
  });

  inMemWs.accept();
}

function toWebHeaders(req: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (typeof v === 'string') headers.set(k, v);
    else if (Array.isArray(v)) headers.set(k, v.join(', '));
  }
  return headers;
}

function createInProcessTransport(env: Env): {
  mode: string;
  baseUrl: string;
  fetchImpl: typeof globalThis.fetch;
  webSocketFactory: (wsUrl: string) => WebSocketLike;
  close: () => Promise<void>;
} {
  const baseUrl = 'http://127.0.0.1:8787';

  const fetchImpl: typeof globalThis.fetch = async (input, init) => {
    const req = input instanceof Request ? input : new Request(input, init);
    if (init?.body instanceof Blob && !req.headers.has('content-length')) {
      const headers = new Headers(req.headers);
      headers.set('content-length', String(init.body.size));
      return app.fetch(new Request(req, { headers }), env);
    }
    return app.fetch(req, env);
  };

  const webSocketFactory = (wsUrl: string): WebSocketLike => {
    let inner: InMemoryWebSocket | null = null;
    const adapter: WebSocketLike = {
      readyState: 0,
      onopen: null,
      onmessage: null,
      onerror: null,
      onclose: null,
      close(code?: number, reason?: string) {
        adapter.readyState = 3;
        inner?.close(code, reason);
      },
    };

    const httpUrl = wsUrl.replace(/^ws:\/\//i, 'http://').replace(/^wss:\/\//i, 'https://');
    void (async () => {
      try {
        const res = await app.fetch(
          new Request(httpUrl, {
            method: 'GET',
            headers: { Upgrade: 'websocket' },
          }),
          env
        );
        const ws = (res as unknown as { webSocket?: InMemoryWebSocket }).webSocket;
        if (res.status !== 101 || !ws) {
          adapter.readyState = 3;
          adapter.onerror?.(new Error(`WebSocket upgrade failed with ${res.status}`));
          adapter.onclose?.({});
          return;
        }
        inner = ws;
        ws.addEventListener('message', (evt) => {
          adapter.onmessage?.({ data: (evt as { data?: unknown }).data });
        });
        ws.addEventListener('close', () => {
          adapter.readyState = 3;
          adapter.onclose?.({});
        });
        adapter.readyState = 1;
        adapter.onopen?.({});
        ws.accept();
      } catch (err) {
        adapter.readyState = 3;
        adapter.onerror?.(err);
        adapter.onclose?.({});
      }
    })();

    return adapter;
  };

  return {
    mode: 'in-process-fetch-ws',
    baseUrl,
    fetchImpl,
    webSocketFactory,
    close: async () => {},
  };
}

async function startTransport(env: Env): Promise<{
  mode: string;
  baseUrl: string;
  fetchImpl?: typeof globalThis.fetch;
  webSocketFactory?: (wsUrl: string) => WebSocketLike;
  close: () => Promise<void>;
}> {
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}${req.url ?? '/'}`;
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    const webReq = new Request(url, {
      method: req.method,
      headers: toWebHeaders(req),
      ...(hasBody ? { body: Readable.toWeb(req) as ReadableStream<Uint8Array>, duplex: 'half' } : {}),
    } as RequestInit);

    const webRes = await app.fetch(webReq, env);
    res.statusCode = webRes.status;
    webRes.headers.forEach((val, key) => res.setHeader(key, val));
    const buf = Buffer.from(await webRes.arrayBuffer());
    res.end(buf);
  });

  server.on('upgrade', async (req: IncomingMessage, socket: Duplex) => {
    const port = (server.address() as { port: number }).port;
    const url = `http://127.0.0.1:${port}${req.url ?? '/'}`;
    const webReq = new Request(url, { method: 'GET', headers: toWebHeaders(req) });
    const webRes = await app.fetch(webReq, env);
    const inMemWs = (webRes as unknown as { webSocket?: InMemoryWebSocket }).webSocket;
    if (webRes.status !== 101 || !inMemWs) {
      socket.write(`HTTP/1.1 ${webRes.status} Upgrade Rejected\r\n\r\n`);
      socket.destroy();
      return;
    }
    bridgeWebSocket(req, socket, inMemWs);
  });

  try {
    await new Promise<void>((resolveListen, rejectListen) => {
      server.once('error', rejectListen);
      server.listen(0, '127.0.0.1', resolveListen);
    });
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const probe = await fetch(`${baseUrl}/v1/health`);
    if (probe.ok) {
      return {
        mode: 'local-http-ws',
        baseUrl,
        close: () => new Promise<void>((resolveClose) => server.close(() => resolveClose())),
      };
    }
  } catch (err) {
    const causeCode = (err as { cause?: { code?: string }; code?: string })?.cause?.code ??
      (err as { code?: string })?.code;
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    if (causeCode !== 'EACCES' && causeCode !== 'EPERM') {
      throw err;
    }
    return createInProcessTransport(env);
  }

  await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  return createInProcessTransport(env);
}

function installDeterministicNodeAudioContext(durationSec = 1): void {
  const sampleRate = 16000;
  const sampleCount = Math.round(sampleRate * durationSec);
  const channel = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    channel[i] = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.25;
  }

  class MockAudioContext {
    async decodeAudioData(_buf: ArrayBuffer) {
      return {
        numberOfChannels: 1,
        sampleRate,
        getChannelData: () => channel,
      };
    }
    async close(): Promise<void> {}
  }

  (globalThis as unknown as { AudioContext: unknown }).AudioContext = MockAudioContext;
}

function createHarnessEnv(overrides: Partial<Env>): { env: Env; d1: NodeSqliteD1Shim } {
  clearCatalogCache();
  const d1 = new NodeSqliteD1Shim();
  d1.sqlite.exec(SQL_INIT);
  d1.sqlite.exec(SQL_SEED);
  const kv = new InMemoryKvMock();
  const doNs = new InMemorySessionRoomNamespace();

  const env: Env = {
    ENVIRONMENT: 'demo',
    ALLOWED_ORIGINS: 'http://localhost:5173,http://127.0.0.1:5173',
    STT_PROVIDER: 'mock',
    STT_LANGUAGES: 'Marathi,Hindi,English',
    REFINE_PROVIDER: 'rules',
    TTS_ENABLED: 'false',
    TRANSLATE_PROVIDER: 'pending',
    DICTIONARY_VERSION: '1.0.0-synthetic',
    TEMPLATE_VERSION: '1.0.0-mr',
    SESSION_TTL_HOURS: '72',
    SESSION_SECRET: 'e2e-demo-session-secret',
    CLINIC_PASSCODE_SALT: 'demo-salt',
    CLINIC_DEMO_PASSCODE: 'vani-demo-2026',
    DB: d1 as unknown as D1Database,
    CONFIG_KV: kv as unknown as KVNamespace,
    SESSION_ROOM: doNs as unknown as DurableObjectNamespace,
    ...overrides,
  };
  return { env, d1 };
}

async function waitForEvent<T extends WsEvent['event']>(
  events: WsEvent[],
  eventName: T,
  predicate: (evt: Extract<WsEvent, { event: T }>) => boolean = () => true,
  timeoutMs = 3000
): Promise<Extract<WsEvent, { event: T }>> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const match = events.find(
      (e): e is Extract<WsEvent, { event: T }> =>
        e.event === eventName && predicate(e as Extract<WsEvent, { event: T }>)
    );
    if (match) return match;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`Timed out waiting for WS event "${eventName}"`);
}

async function expectPurged(client: VaniApiClient, sessionId: string): Promise<number> {
  let status = 0;
  try {
    await client.getSession(sessionId);
  } catch (err) {
    assert.ok(err instanceof VaniApiError);
    status = err.status;
  }
  assert.ok(status === 404 || status === 410, `Expected 404/410 after purge, got ${status}`);
  return status;
}

async function runScenarioA(wavBlob: Blob, wavBytes: Uint8Array): Promise<{
  mode: string;
  lockToPushMs: number;
  fallbackRateMock: number;
}> {
  const { env, d1 } = createHarnessEnv({
    STT_PROVIDER: 'mock',
    REFINE_PROVIDER: 'mock',
    TRANSLATE_PROVIDER: 'fixture',
  });

  const transport = await startTransport(env);
  const doctorEvents: WsEvent[] = [];
  const patientEvents: WsEvent[] = [];
  let docSocket: VaniSessionSocket | null = null;
  let patSocket: VaniSessionSocket | null = null;
  let mockRefineCalls = 0;
  let mockRefineFallbacks = 0;

  try {
    const docClient = new VaniApiClient({ baseUrl: transport.baseUrl, fetch: transport.fetchImpl });
    const patClient = new VaniApiClient({ baseUrl: transport.baseUrl, fetch: transport.fetchImpl });

    const login = await docClient.clinicLogin({
      clinicId: 'clinic_demo_pune',
      passcode: 'vani-demo-2026',
    });
    const session = await docClient.createSession({ patientLabel: 'Granny', lang: 'mr-IN' });
    patClient.setPatientToken(session.patientToken);

    docSocket = new VaniSessionSocket(session.sessionId, 'doctor', {
      client: docClient,
      token: login.token,
      webSocketFactory: transport.webSocketFactory,
      onEvent: (evt) => doctorEvents.push(evt),
    });
    patSocket = new VaniSessionSocket(session.sessionId, 'patient', {
      client: patClient,
      token: session.patientToken,
      webSocketFactory: transport.webSocketFactory,
      onEvent: (evt) => patientEvents.push(evt),
    });
    docSocket.connect();
    patSocket.connect();
    await Promise.all([
      waitForEvent(doctorEvents, 'session.state'),
      waitForEvent(patientEvents, 'session.state'),
    ]);
    console.log(`[Run A] Clinic login & WS connected (${transport.mode}): ${session.sessionId}`);

    // Consent
    const consent = await patClient.submitConsent(session.sessionId, {
      accepted: true,
      consentVersion: 'v2.0-mr',
      disclosedProviders: ['Meta Muse STT'],
    });
    assert.equal(consent.consentVersion, 'v2.0-mr');

    // WAV stream STT
    const sttHeaders = {
      'Content-Length': String(wavBytes.byteLength),
      'X-Mock-Utterance': 'intake_fever',
    };
    const sttIntake = await patClient.streamStt(session.sessionId, wavBlob, {
      purpose: 'intake',
      headers: sttHeaders,
    });
    assert.equal(sttIntake.provider, 'mock');
    assert.ok(!JSON.stringify(d1.sqlite.prepare('SELECT * FROM audit').all()).includes('RIFF'));
    console.log(`[Run A] WAV STT OK: "${sttIntake.text}"`);

    // Deliberate broken MockRefine candidate (num_lost) forcing RulesRefine fallback + audit row
    mockRefineCalls += 1;
    const refinedA = await patClient.intakeRefine(session.sessionId, {
      transcript: sttIntake.text,
      languageHint: 'mr',
      fixtureId: 'num_lost',
    });
    assert.equal(refinedA.source, 'rules');
    assert.equal(refinedA.checks.pass, true);
    if (refinedA.source === 'rules') mockRefineFallbacks += 1;

    const fallbackAudit = d1.sqlite
      .prepare("SELECT reason_code FROM audit WHERE session_id = ? AND event = 'intake.fallback'")
      .get(session.sessionId) as { reason_code: string | null } | undefined;
    assert.equal(fallbackAudit?.reason_code, 'fidelity_check_failed');
    await waitForEvent(
      doctorEvents,
      'intake.state',
      (e) => e.payload.state === 'awaiting_confirm' && e.payload.message === 'patient is confirming'
    );
    console.log('[Run A] MockRefine num_lost -> RulesRefine fallback + audit row OK');

    // Patient chip confirm + edit (template regen, no LLM)
    const confirmedEdit = await patClient.intakeConfirm(session.sessionId, {
      rev: refinedA.rev,
      decision: 'edit',
      edits: [
        { op: 'set_duration', durationText: '३ दिवस', durationDays: 3 },
        { op: 'add_symptom', value: 'खोकला', kind: 'associated' },
      ],
    });
    assert.equal(confirmedEdit.state, 'delivered');
    assert.equal(confirmedEdit.brief?.badge, 'edited');
    assert.ok(confirmedEdit.brief?.cleanMr.includes('खोकला'));
    await waitForEvent(doctorEvents, 'intake.brief');
    console.log('[Run A] Patient chip edit confirm (template regen) -> delivered badge=edited OK');

    // FixtureTranslate ready path (second session with valid_mr + known fixture)
    const sessReady = await docClient.createSession({ patientLabel: 'FixtureReady', lang: 'mr-IN' });
    const readyEvents: WsEvent[] = [];
    const readyDocSock = new VaniSessionSocket(sessReady.sessionId, 'doctor', {
      client: docClient,
      token: login.token,
      webSocketFactory: transport.webSocketFactory,
      onEvent: (evt) => readyEvents.push(evt),
    });
    readyDocSock.connect();
    await waitForEvent(readyEvents, 'session.state');
    await patClient.submitConsent(
      sessReady.sessionId,
      { accepted: true, consentVersion: 'v2.0-mr' },
      { patientToken: sessReady.patientToken }
    );
    mockRefineCalls += 1;
    const refReady = await patClient.intakeRefine(
      sessReady.sessionId,
      { transcript: 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.', fixtureId: 'valid_mr' },
      { patientToken: sessReady.patientToken }
    );
    assert.equal(refReady.source, 'llm');
    const confReady = await patClient.intakeConfirm(
      sessReady.sessionId,
      { rev: refReady.rev, decision: 'approve', edits: [] },
      { patientToken: sessReady.patientToken }
    );
    assert.equal(confReady.translateStatus, 'ready');
    assert.equal(confReady.brief?.briefEn, 'Fever and headache for 2 days.');
    await waitForEvent(readyEvents, 'intake.translation_ready', (e) => e.payload.translateStatus === 'ready');
    readyDocSock.disconnect();
    await docClient.deleteSession(sessReady.sessionId);

    // FixtureTranslate mismatch path (entity mismatch -> unavailable_mismatch)
    const sessMismatch = await docClient.createSession({ patientLabel: 'MismatchCheck', lang: 'mr-IN' });
    await patClient.submitConsent(
      sessMismatch.sessionId,
      { accepted: true, consentVersion: 'v2.0-mr' },
      { patientToken: sessMismatch.patientToken }
    );
    mockRefineCalls += 1;
    const refMismatch = await patClient.intakeRefine(
      sessMismatch.sessionId,
      { transcript: 'Paracetamol 500mg तीन दिवस घेतले, पण ताप उतरला नाही.', fixtureId: 'valid_mr' },
      { patientToken: sessMismatch.patientToken }
    );
    assert.equal(refMismatch.source, 'llm');
    const confMismatch = await patClient.intakeConfirm(
      sessMismatch.sessionId,
      { rev: refMismatch.rev, decision: 'approve', edits: [] },
      { patientToken: sessMismatch.patientToken }
    );
    assert.equal(confMismatch.translateStatus, 'unavailable_mismatch');
    assert.equal(confMismatch.brief?.briefEn, null);
    await docClient.deleteSession(sessMismatch.sessionId);
    console.log('[Run A] FixtureTranslate ready + unavailable_mismatch paths OK');

    // Doctor audited /intake/original
    const orig = await docClient.getIntakeOriginal(session.sessionId);
    assert.equal(orig.transcriptRaw, sttIntake.text);
    const origAudit = d1.sqlite
      .prepare("SELECT actor_id FROM audit WHERE session_id = ? AND event = 'intake.original_access'")
      .get(session.sessionId) as { actor_id: string | null } | undefined;
    assert.equal(origAudit?.actor_id, login.doctorId);
    console.log('[Run A] Audited /intake/original OK');

    // Parser + "Vani" spoken edit + manual lock -> summary400 <= 400 + dictationRaw + WS rx.locked
    const dictationRaw = 'Paracetamol 500mg BD after food 3 days';
    const parsed = parsePrescription(dictationRaw);
    const edited = applySpokenEdit(parsed.cards, 'Vani, change paracetamol to 5 days');
    assert.equal(edited.applied, true);
    const rxItem = edited.cards[0]?.rxItem;
    assert.ok(rxItem && rxItem.days === 5);

    const lockStartedMs = performance.now();
    const lockedRx = await docClient.lockPrescription(
      session.sessionId,
      {
        items: [rxItem],
        acknowledgedWarnings: [],
        triggerSource: 'tap',
        dictationRaw,
      },
      { idempotencyKey: 'e2e-run-a-lock-1' }
    );
    await waitForEvent(patientEvents, 'rx.locked', (e) => e.payload.version === lockedRx.version);
    const lockToPushMs = Number((performance.now() - lockStartedMs).toFixed(2));
    assert.ok(lockedRx.summary400 && lockedRx.summary400.length <= 400);
    assert.equal(lockedRx.dictationRaw, dictationRaw);

    const latestRx = await patClient.getLatestRx(session.sessionId);
    assert.equal(latestRx.version, 1);

    // 501 POST /v1/tts
    let ttsStatus = 0;
    try {
      await patClient.requestTts({
        kind: 'rx_item',
        sessionId: session.sessionId,
        itemIndex: 0,
        lang: 'mr-IN',
      });
    } catch (err) {
      assert.ok(err instanceof VaniApiError);
      ttsStatus = err.status;
    }
    assert.equal(ttsStatus, 501);

    // Teach-back wrong -> retry_once -> wrong -> needs_human
    const wrongStt = await patClient.streamStt(session.sessionId, wavBlob, {
      purpose: 'teachback',
      headers: {
        'Content-Length': String(wavBytes.byteLength),
        'X-Mock-Utterance': 'teachback_wrong',
      },
    });
    const tb1 = await patClient.submitTeachback(session.sessionId, {
      version: latestRx.version,
      itemIdx: 0,
      transcript: wrongStt.text,
    });
    assert.equal(tb1.outcome, 'retry_once');
    const tb2 = await patClient.submitTeachback(session.sessionId, {
      version: latestRx.version,
      itemIdx: 0,
      transcript: wrongStt.text,
    });
    assert.equal(tb2.outcome, 'needs_human');
    assert.equal(tb2.needsHuman, true);
    await waitForEvent(
      doctorEvents,
      'teachback.result',
      (e) => e.payload.attempt === 2 && e.payload.needsHuman === true
    );

    // Dashboard & purge
    const dashboard = await docClient.getDashboard();
    assert.ok(dashboard.lockedPrescriptions >= 1 && dashboard.teachback.flagged >= 1);
    const csv = await docClient.exportDashboardCsv();
    assert.ok(csv.includes(session.sessionId));

    const deleted = await docClient.deleteSession(session.sessionId);
    assert.equal(deleted.deleted, true);
    await waitForEvent(doctorEvents, 'session.closed');
    await expectPurged(docClient, session.sessionId);

    const fallbackRateMock = Number((mockRefineFallbacks / mockRefineCalls).toFixed(4));
    console.log(
      `[Run A] Complete (lock_to_push_ms=${lockToPushMs}, refine_fallback_rate_mock=${fallbackRateMock})`
    );
    return { mode: transport.mode, lockToPushMs, fallbackRateMock };
  } finally {
    docSocket?.disconnect();
    patSocket?.disconnect();
    await transport.close();
  }
}

async function runScenarioB(wavBlob: Blob, wavBytes: Uint8Array): Promise<void> {
  const { env, d1 } = createHarnessEnv({
    STT_PROVIDER: 'mock',
    REFINE_PROVIDER: 'rules',
    TRANSLATE_PROVIDER: 'pending',
  });

  const transport = await startTransport(env);
  const doctorEvents: WsEvent[] = [];
  const patientEvents: WsEvent[] = [];
  let docSocket: VaniSessionSocket | null = null;
  let patSocket: VaniSessionSocket | null = null;

  try {
    const docClient = new VaniApiClient({ baseUrl: transport.baseUrl, fetch: transport.fetchImpl });
    const patClient = new VaniApiClient({ baseUrl: transport.baseUrl, fetch: transport.fetchImpl });

    const login = await docClient.clinicLogin({
      clinicId: 'clinic_demo_pune',
      passcode: 'vani-demo-2026',
    });
    const session = await docClient.createSession({ patientLabel: 'RunBGranny', lang: 'mr-IN' });
    patClient.setPatientToken(session.patientToken);

    docSocket = new VaniSessionSocket(session.sessionId, 'doctor', {
      client: docClient,
      token: login.token,
      webSocketFactory: transport.webSocketFactory,
      onEvent: (evt) => doctorEvents.push(evt),
    });
    patSocket = new VaniSessionSocket(session.sessionId, 'patient', {
      client: patClient,
      token: session.patientToken,
      webSocketFactory: transport.webSocketFactory,
      onEvent: (evt) => patientEvents.push(evt),
    });
    docSocket.connect();
    patSocket.connect();
    await Promise.all([
      waitForEvent(doctorEvents, 'session.state'),
      waitForEvent(patientEvents, 'session.state'),
    ]);

    await patClient.submitConsent(session.sessionId, {
      accepted: true,
      consentVersion: 'v2.0-mr',
    });
    const stt = await patClient.streamStt(session.sessionId, wavBlob, {
      purpose: 'intake',
      headers: {
        'Content-Length': String(wavBytes.byteLength),
        'X-Mock-Utterance': 'mr_plain',
      },
    });

    // 2 rejects hitting RETRY_LIMIT on 3rd reject -> delivered unconfirmed + translateStatus='pending'
    for (let retry = 1; retry <= 2; retry += 1) {
      const ref = await patClient.intakeRefine(session.sessionId, {
        transcript: stt.text,
        languageHint: 'mr',
      });
      assert.equal(ref.source, 'rules-short');
      const rej = await patClient.intakeConfirm(session.sessionId, {
        rev: ref.rev,
        decision: 'reject',
        edits: [],
      });
      assert.equal(rej.state, 'rejected');
      assert.equal(rej.retries, retry);
      assert.equal(rej.brief, null);
    }

    const ref3 = await patClient.intakeRefine(session.sessionId, {
      transcript: stt.text,
      languageHint: 'mr',
    });
    const rej3 = await patClient.intakeConfirm(session.sessionId, {
      rev: ref3.rev,
      decision: 'reject',
      edits: [],
    });
    assert.equal(rej3.state, 'delivered');
    assert.equal(rej3.brief?.badge, 'unconfirmed');
    assert.equal(rej3.translateStatus, 'pending');

    const retryAudit = d1.sqlite
      .prepare("SELECT reason_code FROM audit WHERE session_id = ? AND event = 'intake.timeout'")
      .get(session.sessionId) as { reason_code: string | null } | undefined;
    assert.equal(retryAudit?.reason_code, 'RETRY_LIMIT');
    await waitForEvent(doctorEvents, 'intake.brief', (e) => e.payload.badge === 'unconfirmed');
    console.log('[Run B] 2 rejects + RETRY_LIMIT -> delivered unconfirmed + pending translation OK');

    // Lock Rx + summary_400 + teachback + purge
    const parsed = parsePrescription('Paracetamol 500mg BD after food 5 days');
    const rxItem = parsed.cards[0]?.rxItem;
    assert.ok(rxItem);
    const locked = await docClient.lockPrescription(
      session.sessionId,
      { items: [rxItem], acknowledgedWarnings: [], triggerSource: 'tap' },
      { idempotencyKey: 'e2e-run-b-lock-1' }
    );
    assert.ok(locked.summary400 && locked.summary400.length <= 400);
    await waitForEvent(patientEvents, 'rx.locked', (e) => e.payload.version === locked.version);

    const tb = await patClient.submitTeachback(session.sessionId, {
      version: locked.version,
      itemIdx: 0,
      transcript: 'सकाळी आणि रात्री जेवणानंतर.',
    });
    assert.equal(tb.outcome, 'pass');

    const deleted = await docClient.deleteSession(session.sessionId);
    assert.equal(deleted.deleted, true);
    await waitForEvent(doctorEvents, 'session.closed');
    await expectPurged(docClient, session.sessionId);
    console.log('[Run B] Lock summary400 + teach-back pass + purge OK');

    // Also verify wall-clock confirm timeout delivers unconfirmed brief cleanly
    const timeoutSess = await docClient.createSession({ patientLabel: 'RunBTimeout', lang: 'mr-IN' });
    await patClient.submitConsent(
      timeoutSess.sessionId,
      { accepted: true, consentVersion: 'v2.0-mr' },
      { patientToken: timeoutSess.patientToken }
    );
    await patClient.intakeRefine(
      timeoutSess.sessionId,
      { transcript: stt.text, languageHint: 'mr' },
      { patientToken: timeoutSess.patientToken }
    );
    // Simulate INTAKE_CONFIRM_TIMEOUT_S elapsed without any sleep
    d1.sqlite
      .prepare('UPDATE intake SET updated_at = updated_at - 300 WHERE session_id = ?')
      .run(timeoutSess.sessionId);
    const timedOutIntake = await docClient.getIntake(timeoutSess.sessionId);
    assert.equal(timedOutIntake.state, 'delivered');
    assert.equal(timedOutIntake.brief?.badge, 'unconfirmed');
    assert.equal(timedOutIntake.brief?.translateStatus, 'pending');
    const timeoutAudit = d1.sqlite
      .prepare("SELECT actor_id FROM audit WHERE session_id = ? AND event = 'intake.timeout'")
      .get(timeoutSess.sessionId) as { actor_id: string | null } | undefined;
    assert.equal(timeoutAudit?.actor_id, 'confirm-timeout');
    await docClient.deleteSession(timeoutSess.sessionId);
    console.log('[Run B] Confirm timeout -> delivered unconfirmed + audit row OK');
  } finally {
    docSocket?.disconnect();
    patSocket?.disconnect();
    await transport.close();
  }
}

async function main(): Promise<void> {
  installDeterministicNodeAudioContext(1.0);
  const wavBlob = await encodeWav16k(new Blob([new Uint8Array(64)]));
  const wavBytes = new Uint8Array(await wavBlob.arrayBuffer());

  const runA = await runScenarioA(wavBlob, wavBytes);
  await runScenarioB(wavBlob, wavBytes);

  console.log(
    `E2E_DEMO_SUMMARY status=PASS transport=${runA.mode} runs=2 lock_to_push_ms=${runA.lockToPushMs} refine_fallback_rate_mock=${runA.fallbackRateMock}`
  );
}

main().catch((err) => {
  console.error('E2E demo FAILED:', err);
  process.exit(1);
});
