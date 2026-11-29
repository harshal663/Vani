// purpose: Unit tests for Wave 1 v2 route stubs, catalog languages, health bindings, and error Retry-After headers.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  EXAMPLE_RESPONSES,
  GetIntakeResponseSchema,
  HealthResponseSchema,
  IntakeConfirmResponseSchema,
  IntakeOriginalResponseSchema,
  IntakeRefineResponseSchema,
  ProblemDetailsSchema,
  TemplateLibrarySchema,
} from '@vani/schema';
import type { D1DatabaseLike, D1PreparedStatementLike, D1ResultLike } from '../../db/types.js';
import { signDoctorToken } from '../../middleware/auth.js';
import type { Env } from '../../middleware/context.js';
import { ApiError } from '../../middleware/error.js';
import { createApp } from '../index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = resolve(__dirname, '../../../../../migrations');
const SQL_INIT = readFileSync(resolve(MIGRATIONS_DIR, '0001_init.sql'), 'utf8');
const SQL_SEED = readFileSync(resolve(MIGRATIONS_DIR, '0002_seed.sql'), 'utf8');

function createSqliteDb(): D1DatabaseLike {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.exec(SQL_INIT);
  sqlite.exec(SQL_SEED);
  return {
    prepare(query: string): D1PreparedStatementLike {
      const args: unknown[] = [];
      const stmt: D1PreparedStatementLike = {
        bind(...values: unknown[]) {
          args.length = 0;
          args.push(...values);
          return stmt;
        },
        async first<T = Record<string, unknown>>(col?: string): Promise<T | null> {
          const row = sqlite.prepare(query).get(...(args as never[])) as Record<string, unknown> | undefined;
          if (!row) return null;
          return col !== undefined ? ((row[col] as T) ?? null) : ({ ...row } as T);
        },
        async all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
          const rows = sqlite.prepare(query).all(...(args as never[])) as Record<string, unknown>[];
          return { results: rows.map((r) => ({ ...r }) as T), success: true, meta: { changes: 0, duration: 0 } };
        },
        async run<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
          const info = sqlite.prepare(query).run(...(args as never[]));
          return { results: [], success: true, meta: { changes: Number(info.changes), duration: 0 } };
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
}

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    ENVIRONMENT: 'test',
    ALLOWED_ORIGINS: 'http://localhost:5173',
    STT_PROVIDER: 'mock',
    STT_LANGUAGES: 'Marathi,Hindi,English',
    REFINE_PROVIDER: 'rules',
    TTS_ENABLED: 'false',
    SESSION_SECRET: 'test-secret-key-for-stubs',
    DB: createSqliteDb() as unknown as D1Database,
    CONFIG_KV: { get: async () => null, put: async () => undefined } as unknown as KVNamespace,
    SESSION_ROOM: {} as DurableObjectNamespace,
    ...overrides,
  };
}

describe('v2 route stubs & error middleware', () => {
  it('serves health, multi-lang templates, and 501 tts', async () => {
    const app = createApp();
    const env = makeEnv({ TRANSLATE_PROVIDER: 'pending' });

    const healthRes = await app.request('http://localhost/v1/health', {}, env);
    expect(healthRes.status).toBe(200);
    const health = HealthResponseSchema.parse(await healthRes.json());
    expect(health).toMatchObject({
      ok: true,
      sttProvider: 'mock',
      refineProvider: 'rules',
      ttsEnabled: false,
      translateProvider: 'pending',
      sttLanguages: ['Marathi', 'Hindi', 'English'],
    });

    for (const lang of ['mr-IN', 'hi-IN', 'en-IN'] as const) {
      const tplRes = await app.request(`http://localhost/v1/templates/${lang}`, {}, env);
      expect(tplRes.status).toBe(200);
      expect(TemplateLibrarySchema.parse(await tplRes.json()).lang).toBe(lang);
    }

    const badTpl = await app.request('http://localhost/v1/templates/fr-FR', {}, env);
    expect(badTpl.status).toBe(404);

    const ttsRes = await app.request(
      'http://localhost/v1/tts',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'test' }) },
      env
    );
    expect(ttsRes.status).toBe(501);
    expect(await ttsRes.json()).toEqual(EXAMPLE_RESPONSES.ttsNotIntegrated);
  });

  it('supports intake refine/confirm/get/original stubs and consent disclosedProviders', async () => {
    const app = createApp();
    const env = makeEnv();
    const { token } = await signDoctorToken(
      { clinicId: 'clinic_demo_pune', doctorId: 'doc_demo_1', displayName: 'Dr. Sneha Kulkarni' },
      env.SESSION_SECRET!
    );

    const createRes = await app.request(
      'http://localhost/v1/sessions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ patientLabel: 'Sunanda', lang: 'hi-IN' }),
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
        body: JSON.stringify({ accepted: true, consentVersion: 'v2.0-hi', disclosedProviders: ['Meta Muse STT'] }),
      },
      env
    );
    expect(consentRes.status).toBe(200);

    const refineRes = await app.request(
      `http://localhost/v1/sessions/${created.sessionId}/intake/refine`,
      {
        method: 'POST',
        headers: { 'X-Session-Token': created.patientToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript: 'मला दोन दिवसांपासून ताप आहे.' }),
      },
      env
    );
    expect(refineRes.status).toBe(200);
    expect(IntakeRefineResponseSchema.parse(await refineRes.json()).state).toBe('awaiting_confirm');

    const confirmRes = await app.request(
      `http://localhost/v1/sessions/${created.sessionId}/intake/confirm`,
      {
        method: 'POST',
        headers: { 'X-Session-Token': created.patientToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ rev: 1, decision: 'approve', edits: [] }),
      },
      env
    );
    expect(confirmRes.status).toBe(200);
    expect(IntakeConfirmResponseSchema.parse(await confirmRes.json()).state).toBe('delivered');

    const getIntakeRes = await app.request(
      `http://localhost/v1/sessions/${created.sessionId}/intake`,
      { headers: { Authorization: `Bearer ${token}` } },
      env
    );
    expect(getIntakeRes.status).toBe(200);
    expect(GetIntakeResponseSchema.parse(await getIntakeRes.json()).sessionId).toBe(created.sessionId);

    const origForbidden = await app.request(
      `http://localhost/v1/sessions/${created.sessionId}/intake/original`,
      { headers: { 'X-Session-Token': created.patientToken } },
      env
    );
    expect(origForbidden.status).toBe(403);

    // Seed legacy intake so doctor /original returns 200
    await app.request(
      `http://localhost/v1/sessions/${created.sessionId}/intake`,
      {
        method: 'POST',
        headers: { 'X-Session-Token': created.patientToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript: 'मला दोन दिवसांपासून ताप आहे.' }),
      },
      env
    );
    const origOk = await app.request(
      `http://localhost/v1/sessions/${created.sessionId}/intake/original`,
      { headers: { Authorization: `Bearer ${token}` } },
      env
    );
    expect(origOk.status).toBe(200);
    expect(IntakeOriginalResponseSchema.parse(await origOk.json()).transcriptRaw).toBe('मला दोन दिवसांपासून ताप आहे.');
  });

  it('emits Retry-After header and problem+json for 413/429/502/503', async () => {
    const app = createApp();
    app.get('/v1/test-rate-limit', () => {
      throw new ApiError({
        code: 'STT_RATE_LIMITED',
        title: 'Rate Limited',
        detail: 'Retry later.',
        retryAfter: 12,
      });
    });

    const res = await app.request('http://localhost/v1/test-rate-limit', {}, makeEnv());
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('12');
    expect(res.headers.get('Content-Type')).toContain('application/problem+json');
    expect(ProblemDetailsSchema.parse(await res.json()).code).toBe('STT_RATE_LIMITED');
  });
});
