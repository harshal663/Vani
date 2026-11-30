// purpose: Shared in-process Worker test harness using node:sqlite D1, KV mock, and InMemorySessionRoomNamespace.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import {
  ClinicLoginResponseSchema,
  CreateSessionResponseSchema,
  type WsEvent,
} from '@vani/schema';
import { InMemorySessionRoomNamespace, type InMemoryWebSocket } from '@vani/session-room';
import { encodePcm16WavBuffer } from '@vani/api-client';
import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
  D1ResultLike,
} from '../../backend/workers/api/src/db/types.js';
import { app } from '../../backend/workers/api/src/index.js';
import type { Env } from '../../backend/workers/api/src/middleware/context.js';
import { clearCatalogCache } from '../../backend/workers/api/src/routes/catalog.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(__dirname, '../..');
const MIGRATIONS_DIR = resolve(REPO_ROOT, 'backend/migrations');
const SQL_INIT = readFileSync(resolve(MIGRATIONS_DIR, '0001_init.sql'), 'utf8');
const SQL_SEED = readFileSync(resolve(MIGRATIONS_DIR, '0002_seed.sql'), 'utf8');

export class NodeSqliteD1Shim implements D1DatabaseLike {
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
        const stmt = sqlite.prepare(query);
        const row = stmt.get(...(boundArgs as never[])) as Record<string, unknown> | undefined;
        if (!row) return null;
        if (colName !== undefined) {
          return (row[colName] as T) ?? null;
        }
        return { ...row } as T;
      },
      async all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
        const stmt = sqlite.prepare(query);
        const rows = stmt.all(...(boundArgs as never[])) as Record<string, unknown>[];
        return {
          results: rows.map((r) => ({ ...r }) as T),
          success: true,
          meta: { changes: 0, duration: 0 },
        };
      },
      async run<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
        const stmt = sqlite.prepare(query);
        const info = stmt.run(...(boundArgs as never[]));
        return {
          results: [],
          success: true,
          meta: {
            changes: Number(info.changes),
            last_row_id: Number(info.lastInsertRowid),
            duration: 0,
          },
        };
      },
    };

    return stmtObj;
  }

  async batch<T = unknown>(statements: D1PreparedStatementLike[]): Promise<D1ResultLike<T>[]> {
    this.sqlite.exec('BEGIN IMMEDIATE;');
    try {
      const results: D1ResultLike<T>[] = [];
      for (const s of statements) {
        results.push(await s.run<T>());
      }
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

export class InMemoryKvMock {
  readonly store = new Map<string, string>();

  async get(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }

  async put(key: string, value: string): Promise<void> {
    this.store.set(key, value);
  }
}

export interface WorkerHarness {
  d1: NodeSqliteD1Shim;
  kv: InMemoryKvMock;
  doNs: InMemorySessionRoomNamespace;
  env: Env;
  req: (path: string, init?: RequestInit, overrideEnv?: Partial<Env>) => Promise<Response>;
}

export function createWorkerHarness(envOverrides: Partial<Env> = {}): WorkerHarness {
  clearCatalogCache();
  const d1 = new NodeSqliteD1Shim();
  d1.sqlite.exec(SQL_INIT);
  d1.sqlite.exec(SQL_SEED);

  const kv = new InMemoryKvMock();
  const doNs = new InMemorySessionRoomNamespace();

  const env: Env = {
    ENVIRONMENT: 'test',
    ALLOWED_ORIGINS: 'http://localhost:5173,http://127.0.0.1:5173',
    STT_PROVIDER: 'mock',
    STT_LANGUAGES: 'Marathi,Hindi,English',
    REFINE_PROVIDER: 'rules',
    TTS_ENABLED: 'false',
    TRANSLATE_PROVIDER: 'pending',
    DICTIONARY_VERSION: '1.0.0-synthetic',
    TEMPLATE_VERSION: '1.0.0-mr',
    SESSION_TTL_HOURS: '72',
    SESSION_SECRET: 'test-session-secret-hmac-256',
    CLINIC_PASSCODE_SALT: 'test-salt',
    CLINIC_DEMO_PASSCODE: 'vani-demo-2026',
    DB: d1 as unknown as D1Database,
    CONFIG_KV: kv as unknown as KVNamespace,
    SESSION_ROOM: doNs as unknown as DurableObjectNamespace,
    ...envOverrides,
  };

  return {
    d1,
    kv,
    doNs,
    env,
    req: async (path: string, init?: RequestInit, overrideEnv?: Partial<Env>) =>
      app.request(path, init, overrideEnv ? { ...env, ...overrideEnv } : env),
  };
}

export async function loginDoctor(
  h: WorkerHarness,
  clinicId = 'clinic_demo_pune',
  passcode = 'vani-demo-2026'
): Promise<{ token: string; doctorId: string; clinicId: string }> {
  const res = await h.req('/v1/clinics/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clinicId, passcode }),
  });
  if (res.status !== 200) {
    throw new Error(`loginDoctor failed with ${res.status}`);
  }
  const parsed = ClinicLoginResponseSchema.parse(await res.json());
  return { token: parsed.token, doctorId: parsed.doctorId, clinicId: parsed.clinicId };
}

export async function createSession(
  h: WorkerHarness,
  doctorToken: string,
  patientLabel = 'Sunanda',
  lang: 'mr-IN' | 'hi-IN' | 'en-IN' = 'mr-IN'
) {
  const res = await h.req('/v1/sessions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${doctorToken}`,
    },
    body: JSON.stringify({ patientLabel, lang }),
  });
  if (res.status !== 201) {
    throw new Error(`createSession failed with ${res.status}`);
  }
  return CreateSessionResponseSchema.parse(await res.json());
}

export function attachWsCollector(wsRes: Response): { socket: InMemoryWebSocket; events: WsEvent[] } {
  const socket = (wsRes as unknown as { webSocket?: InMemoryWebSocket }).webSocket;
  if (!socket) {
    throw new Error('Expected Upgrade 101 response with webSocket');
  }
  const events: WsEvent[] = [];
  socket.addEventListener('message', (evt) => {
    const raw = (evt as { data?: unknown }).data;
    if (typeof raw === 'string') {
      events.push(JSON.parse(raw) as WsEvent);
    }
  });
  socket.accept();
  return { socket, events };
}

export function makeWavBytes(durationSec = 0.25, sampleRate = 16000): Uint8Array {
  const sampleCount = Math.max(160, Math.round(sampleRate * durationSec));
  const samples = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    samples[i] = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.2;
  }
  return new Uint8Array(encodePcm16WavBuffer(samples, sampleRate));
}

export function makeWavStream(durationSec = 0.25, sampleRate = 16000): ReadableStream<Uint8Array> {
  const wavBytes = makeWavBytes(durationSec, sampleRate);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(wavBytes);
      controller.close();
    },
  });
}

export function makeWavPayload(
  durationSec = 0.25,
  sampleRate = 16000
): { stream: ReadableStream<Uint8Array>; contentLength: number; bytes: Uint8Array } {
  const bytes = makeWavBytes(durationSec, sampleRate);
  return {
    bytes,
    contentLength: bytes.byteLength,
    stream: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    }),
  };
}

export function wavContentLengthHeader(
  durationSec = 0.25,
  extra: Record<string, string> = {},
  sampleRate = 16000
): Record<string, string> {
  const sampleCount = Math.max(160, Math.round(sampleRate * durationSec));
  return {
    'Content-Type': 'audio/wav',
    'Content-Length': String(44 + sampleCount * 2),
    ...extra,
  };
}
