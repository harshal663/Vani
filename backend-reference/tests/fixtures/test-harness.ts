import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
  D1ResultLike,
} from '../../workers/api/src/repositories/d1-types.js';
import { createVaniApp, type CreateAppOptions } from '../../workers/api/src/index.js';
import type { VaniEnv } from '../../workers/api/src/config/env.js';
import { hashPassword } from '../../workers/api/src/utils/crypto.js';
import { InMemorySessionRoomNamespace } from '../../workers/session-room/src/durable-object.js';
import { VaniApiClient } from '@vani/api-client';

type SqlParam = string | number | null | bigint | Uint8Array;

class SqlitePreparedStatement implements D1PreparedStatementLike {
  private bound: SqlParam[] = [];

  constructor(
    private readonly db: DatabaseSync,
    private readonly sql: string
  ) {}

  bind(...values: unknown[]): D1PreparedStatementLike {
    this.bound = values.map((v) => {
      if (v === undefined) return null;
      return v as SqlParam;
    });
    return this;
  }

  async first<T = Record<string, unknown>>(): Promise<T | null> {
    const stmt = this.db.prepare(this.sql);
    const row = stmt.get(...this.bound) as T | undefined;
    return row ?? null;
  }

  async all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
    const stmt = this.db.prepare(this.sql);
    const rows = stmt.all(...this.bound) as T[];
    return { results: rows, success: true, meta: { changes: 0 } };
  }

  async run(): Promise<D1ResultLike> {
    const stmt = this.db.prepare(this.sql);
    const info = stmt.run(...this.bound);
    return {
      results: [],
      success: true,
      meta: {
        changes: Number(info.changes ?? 0),
        last_row_id: Number(info.lastInsertRowid ?? 0),
      },
    };
  }

  executeSync(): D1ResultLike {
    const stmt = this.db.prepare(this.sql);
    const info = stmt.run(...this.bound);
    return {
      results: [],
      success: true,
      meta: {
        changes: Number(info.changes ?? 0),
        last_row_id: Number(info.lastInsertRowid ?? 0),
      },
    };
  }
}

export class SqliteD1Database implements D1DatabaseLike {
  public readonly raw: DatabaseSync;

  constructor() {
    this.raw = new DatabaseSync(':memory:');
    this.raw.exec('PRAGMA foreign_keys = ON;');
  }

  prepare(query: string): D1PreparedStatementLike {
    return new SqlitePreparedStatement(this.raw, query);
  }

  async batch<T = unknown>(statements: D1PreparedStatementLike[]): Promise<D1ResultLike<T>[]> {
    this.raw.exec('BEGIN TRANSACTION;');
    try {
      const results: D1ResultLike<T>[] = [];
      for (const s of statements) {
        results.push((s as SqlitePreparedStatement).executeSync() as D1ResultLike<T>);
      }
      this.raw.exec('COMMIT;');
      return results;
    } catch (err) {
      this.raw.exec('ROLLBACK;');
      throw err;
    }
  }

  async exec(query: string): Promise<void> {
    this.raw.exec(query);
  }

  close(): void {
    this.raw.close();
  }
}

export interface TestContext {
  db: SqliteD1Database;
  sessionRoom: InMemorySessionRoomNamespace;
  env: VaniEnv;
  app: ReturnType<typeof createVaniApp>;
  client: VaniApiClient;
  fetchApp: (path: string, init?: RequestInit) => Promise<Response>;
}

export async function createTestContext(
  envOverrides: Partial<VaniEnv> = {},
  appOptions: CreateAppOptions = { disableRateLimit: true }
): Promise<TestContext> {
  const db = new SqliteD1Database();
  const root = resolve(process.cwd());

  const migrations = [
    'migrations/0001_initial_schema.sql',
    'migrations/0002_indexes_and_retention.sql',
    'migrations/0003_seed_synthetic_data.sql',
  ];

  for (const mig of migrations) {
    const sql = readFileSync(resolve(root, mig), 'utf8');
    db.raw.exec(sql);
  }

  // Provision salted PBKDF2 demo doctor credentials (fast 10k iterations in test harness for speed)
  const doc1Pass = await hashPassword('VaniDemoPassword!2026', undefined, 10000);
  const doc2Pass = await hashPassword('VaniDemoPassword!2026', undefined, 10000);
  const now = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO doctor_auth (doctor_id, password_hash, password_salt, password_iterations, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .bind('doc_demo_1', doc1Pass.hashHex, doc1Pass.saltHex, doc1Pass.iterations, now)
    .run();

  await db
    .prepare(
      `INSERT INTO doctor_auth (doctor_id, password_hash, password_salt, password_iterations, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .bind('doc_demo_2', doc2Pass.hashHex, doc2Pass.saltHex, doc2Pass.iterations, now)
    .run();

  const sessionRoom = new InMemorySessionRoomNamespace();

  const env: VaniEnv = {
    DB: db,
    SESSION_ROOM: sessionRoom,
    ENVIRONMENT: 'test',
    ALLOWED_ORIGINS: 'http://localhost:5173,https://app.vani.example',
    ENABLE_LIVE_STT: 'false',
    ENABLE_LIVE_TTS: 'false',
    ENABLE_LIVE_TRANSLATION: 'false',
    ENABLE_R2_CACHE: 'false',
    QUOTA_STT_MONTHLY_SECONDS: '2400',
    QUOTA_TTS_MONTHLY_CHARS: '500000',
    QUOTA_TRANSLATION_MONTHLY_CHARS: '200000',
    SESSION_TTL_HOURS: '72',
    DATA_RETENTION_DAYS: '30',
    RATE_LIMIT_MAX_REQUESTS: '120',
    RATE_LIMIT_WINDOW_SECONDS: '60',
    TTS_PRIMARY_VOICE: 'mr-IN-Chirp3-HD-Kore',
    TTS_FALLBACK_VOICE: 'mr-IN-Wavenet-A',
    STT_MAX_DURATION_SECONDS: '55',
    TOKEN_PEPPER: 'test-pepper-secret-do-not-leak',
    ...envOverrides,
  };

  const app = createVaniApp(appOptions);

  const fetchApp = (path: string, init?: RequestInit): Promise<Response> => {
    const url = path.startsWith('http') ? path : `http://vani.test${path}`;
    return Promise.resolve(app.fetch(new Request(url, init), env));
  };

  const client = new VaniApiClient({
    baseUrl: 'http://vani.test',
    fetchImpl: (input, init) => {
      const req = input instanceof Request ? input : new Request(input, init);
      return Promise.resolve(app.fetch(req, env));
    },
  });

  return { db, sessionRoom, env, app, client, fetchApp };
}
