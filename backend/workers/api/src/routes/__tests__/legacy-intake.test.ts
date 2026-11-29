// purpose: Regression tests for B-2 verifying legacy POST /v1/sessions/:id/intake goes through rules refine, urgent flag detection, and rev-checked delivery.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { IntakeResponseSchema, ProblemDetailsSchema } from '@vani/schema';
import type { D1DatabaseLike, D1PreparedStatementLike, D1ResultLike } from '../../db/types.js';
import { signDoctorToken } from '../../middleware/auth.js';
import type { Env } from '../../middleware/context.js';
import { createApp } from '../index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = resolve(__dirname, '../../../../../migrations');
const SQL_INIT = readFileSync(resolve(MIGRATIONS_DIR, '0001_init.sql'), 'utf8');
const SQL_SEED = readFileSync(resolve(MIGRATIONS_DIR, '0002_seed.sql'), 'utf8');

function createSqliteHarness(onBeforeUpdateIntake?: () => void): {
  db: D1DatabaseLike;
  raw: DatabaseSync;
} {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.exec(SQL_INIT);
  sqlite.exec(SQL_SEED);

  const db: D1DatabaseLike = {
    prepare(query: string): D1PreparedStatementLike {
      const args: unknown[] = [];
      const stmt: D1PreparedStatementLike = {
        bind(...values: unknown[]) {
          args.length = 0;
          args.push(...values);
          return stmt;
        },
        async first<T = Record<string, unknown>>(col?: string): Promise<T | null> {
          const row = sqlite.prepare(query).get(...(args as never[])) as
            | Record<string, unknown>
            | undefined;
          if (!row) return null;
          return col !== undefined ? ((row[col] as T) ?? null) : ({ ...row } as T);
        },
        async all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
          const rows = sqlite.prepare(query).all(...(args as never[])) as Record<string, unknown>[];
          return {
            results: rows.map((r) => ({ ...r }) as T),
            success: true,
            meta: { changes: 0, duration: 0 },
          };
        },
        async run<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
          if (onBeforeUpdateIntake && query.includes('UPDATE intake SET')) {
            onBeforeUpdateIntake();
          }
          const info = sqlite.prepare(query).run(...(args as never[]));
          return {
            results: [],
            success: true,
            meta: { changes: Number(info.changes), duration: 0 },
          };
        },
      };
      return stmt;
    },
    async batch<T = unknown>(stmts: D1PreparedStatementLike[]): Promise<D1ResultLike<T>[]> {
      const out: D1ResultLike<T>[] = [];
      for (const s of stmts) out.push(await s.run<T>());
      return out;
    },
    async exec(query: string) {
      sqlite.exec(query);
      return { count: 0, duration: 0 };
    },
  };

  return { db, raw: sqlite };
}

function makeEnv(db: D1DatabaseLike, events: unknown[], overrides: Partial<Env> = {}): Env {
  const roomNamespace = {
    idFromName: (name: string) => ({ toString: () => name }),
    get: () => ({
      fetch: async (_req: Request, init?: RequestInit) => {
        if (init?.body && typeof init.body === 'string') {
          events.push(JSON.parse(init.body));
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    }),
  } as unknown as DurableObjectNamespace;

  return {
    ENVIRONMENT: 'test',
    ALLOWED_ORIGINS: 'http://localhost:5173',
    STT_PROVIDER: 'mock',
    REFINE_PROVIDER: 'gemini',
    TRANSLATE_PROVIDER: 'pending',
    TTS_ENABLED: 'false',
    SESSION_SECRET: 'test-secret-key-for-legacy-intake',
    DB: db as unknown as D1Database,
    CONFIG_KV: { get: async () => null, put: async () => undefined } as unknown as KVNamespace,
    SESSION_ROOM: roomNamespace,
    ...overrides,
  };
}

async function setupConsentedSession(app: ReturnType<typeof createApp>, env: Env) {
  const { token } = await signDoctorToken(
    { clinicId: 'clinic_demo_pune', doctorId: 'doc_demo_1', displayName: 'Dr. Sneha Kulkarni' },
    env.SESSION_SECRET!
  );
  const createRes = await app.request(
    'http://localhost/v1/sessions',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ patientLabel: 'Ramesh', lang: 'mr-IN' }),
    },
    env
  );
  expect(createRes.status).toBe(201);
  const created = (await createRes.json()) as { sessionId: string; patientToken: string };

  const consentRes = await app.request(
    `http://localhost/v1/sessions/${created.sessionId}/consent`,
    {
      method: 'POST',
      headers: { 'X-Session-Token': created.patientToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ accepted: true, consentVersion: 'v2.0-mr' }),
    },
    env
  );
  expect(consentRes.status).toBe(200);
  return { ...created, doctorToken: token };
}

describe('B-2 regression: POST /v1/sessions/:id/intake', () => {
  it('runs deterministic rules refine, detects urgent flags, checks rev, emits intake.brief, and blocks duplicate delivery', async () => {
    const app = createApp();
    const { db, raw } = createSqliteHarness();
    const wsEvents: Array<{ event: string }> = [];
    const env = makeEnv(db, wsEvents);
    const sess = await setupConsentedSession(app, env);

    const transcript = 'मला दोन दिवसांपासून खूप ताप आहे आणि छातीत दुखतंय, श्वास घ्यायला त्रास होतोय.';
    const res = await app.request(
      `http://localhost/v1/sessions/${sess.sessionId}/intake`,
      {
        method: 'POST',
        headers: { 'X-Session-Token': sess.patientToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript,
          answers: { duration: null, fever: 'yes', allergy: null, currentMeds: null },
          usedTapFallback: false,
        }),
      },
      env
    );

    expect(res.status).toBe(200);
    const parsed = IntakeResponseSchema.parse(await res.json());
    expect(parsed.brief.state).toBe('delivered');
    expect(parsed.brief.rev).toBe(2);
    expect(parsed.brief.badge).toBe('confirmed');
    expect(parsed.brief.confirmDecision).toBe('approve');
    expect(['rules', 'rules-short']).toContain(parsed.brief.cleanSource);
    expect(parsed.brief.duration).toBe('2 days');
    expect(parsed.brief.fever).toBe('yes');
    expect(parsed.brief.chips?.length).toBeGreaterThan(0);
    expect(parsed.brief.urgentFlags?.some((f) => f.category === 'chest_pain')).toBe(true);
    expect(parsed.brief.urgentFlags?.some((f) => f.category === 'breathlessness')).toBe(true);
    expect(wsEvents.some((e) => e.event === 'intake.brief')).toBe(true);

    const audits = raw
      .prepare('SELECT event FROM audit WHERE session_id = ? ORDER BY id ASC')
      .all(sess.sessionId) as Array<{ event: string }>;
    expect(audits.map((a) => a.event)).toEqual(
      expect.arrayContaining(['intake.refine', 'intake.submitted'])
    );

    // Second call after delivery must be rejected with 409 INVALID_STATE.
    const dupRes = await app.request(
      `http://localhost/v1/sessions/${sess.sessionId}/intake`,
      {
        method: 'POST',
        headers: { 'X-Session-Token': sess.patientToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript: 'नवीन तक्रार' }),
      },
      env
    );
    expect(dupRes.status).toBe(409);
    expect(ProblemDetailsSchema.parse(await dupRes.json()).code).toBe('INVALID_STATE');
  });

  it('throws 409 INTAKE_STALE if rev changes concurrently between refine and confirm', async () => {
    const app = createApp();
    let bumped = false;
    const { db, raw } = createSqliteHarness(() => {
      if (!bumped) {
        bumped = true;
        raw.prepare('UPDATE intake SET rev = rev + 5').run();
      }
    });
    const env = makeEnv(db, []);
    const sess = await setupConsentedSession(app, env);

    const res = await app.request(
      `http://localhost/v1/sessions/${sess.sessionId}/intake`,
      {
        method: 'POST',
        headers: { 'X-Session-Token': sess.patientToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript: 'मला दोन दिवसांपासून ताप आहे.' }),
      },
      env
    );

    expect(res.status).toBe(409);
    expect(ProblemDetailsSchema.parse(await res.json()).code).toBe('INTAKE_STALE');
  });
});
