// purpose: Route tests for kind-based /v1/tts abuse guard, session isolation, R2 cache HIT/MISS, rate limits, and /v1/tts/audio/:key.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXAMPLE_RESPONSES } from '@vani/schema';
import { composePrescriptionSentence, composeTeachbackQuestion } from '@vani/templates';
import type { D1DatabaseLike, D1PreparedStatementLike, D1ResultLike } from '../../db/types.js';
import { signDoctorToken } from '../../middleware/auth.js';
import type { Env } from '../../middleware/context.js';
import type { R2BucketLike, R2ObjectBodyLike, R2PutOptionsLike } from '../../providers/tts/index.js';
import { createApp } from '../index.js';
import { resetTtsRateLimitsForTest } from '../tts.js';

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

function createMemoryR2(): R2BucketLike {
  const map = new Map<string, { bytes: Uint8Array; contentType?: string }>();
  return {
    async head(key: string) {
      const item = map.get(key);
      if (!item) return null;
      return { httpMetadata: item.contentType ? { contentType: item.contentType } : undefined };
    },
    async get(key: string): Promise<R2ObjectBodyLike | null> {
      const item = map.get(key);
      if (!item) return null;
      return {
        body: item.bytes,
        httpMetadata: item.contentType ? { contentType: item.contentType } : undefined,
      };
    },
    async put(key: string, value: Uint8Array | ArrayBuffer | ReadableStream<Uint8Array> | string, options?: R2PutOptionsLike) {
      const bytes =
        value instanceof Uint8Array
          ? new Uint8Array(value)
          : value instanceof ArrayBuffer
            ? new Uint8Array(value)
            : new TextEncoder().encode(String(value));
      map.set(key, { bytes, contentType: options?.httpMetadata?.contentType });
    },
  };
}

type TestEnv = Env & {
  GOOGLE_TTS_API_KEY?: string;
  TTS_CACHE?: R2BucketLike;
  TTS_RATE_LIMIT_MAX?: string;
};

function makeEnv(overrides: Partial<TestEnv> = {}): TestEnv {
  return {
    ENVIRONMENT: 'test',
    ALLOWED_ORIGINS: 'http://localhost:5173',
    STT_PROVIDER: 'mock',
    REFINE_PROVIDER: 'rules',
    TTS_ENABLED: 'true',
    GOOGLE_TTS_API_KEY: 'test-tts-key',
    TTS_CACHE: createMemoryR2(),
    SESSION_SECRET: 'test-session-secret-for-tts',
    DB: createSqliteDb() as unknown as D1Database,
    CONFIG_KV: { get: async () => null, put: async () => undefined } as unknown as KVNamespace,
    SESSION_ROOM: {} as DurableObjectNamespace,
    ...overrides,
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin);
}

describe('/v1/tts route & abuse guard', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetTtsRateLimitsForTest();
  });

  it('returns 501 NOT_INTEGRATED when TTS_ENABLED !== true', async () => {
    const app = createApp();
    const env = makeEnv({ TTS_ENABLED: 'false' });

    const postRes = await app.request(
      'http://localhost/v1/tts',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'hello' }) },
      env
    );
    expect(postRes.status).toBe(501);
    expect(await postRes.json()).toEqual(EXAMPLE_RESPONSES.ttsNotIntegrated);

    const getRes = await app.request(`http://localhost/v1/tts/audio/${'a'.repeat(64)}.mp3`, {}, env);
    expect(getRes.status).toBe(501);
  });

  it('rejects arbitrary free text with 422 TTS_TEXT_NOT_ALLOWED and zero upstream calls', async () => {
    const app = createApp();
    const env = makeEnv();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const res1 = await app.request(
      'http://localhost/v1/tts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'arbitrary prompt injection' }),
      },
      env
    );
    expect(res1.status).toBe(422);
    expect((await res1.json() as { code: string }).code).toBe('TTS_TEXT_NOT_ALLOWED');

    const res2 = await app.request(
      'http://localhost/v1/tts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'prompt', promptId: 'consent', text: 'smuggled' }),
      },
      env
    );
    expect(res2.status).toBe(422);
    expect((await res2.json() as { code: string }).code).toBe('TTS_TEXT_NOT_ALLOWED');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('synthesizes locked rx_item sentences, enforces session ownership, and serves cached R2 audio', async () => {
    const app = createApp();
    const env = makeEnv();
    const doc = await signDoctorToken(
      { clinicId: 'clinic_demo_pune', doctorId: 'doc_demo_1', displayName: 'Dr. Sneha' },
      env.SESSION_SECRET!
    );

    const sess1Res = await app.request(
      'http://localhost/v1/sessions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${doc.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ patientLabel: 'Pat1', lang: 'mr-IN' }),
      },
      env
    );
    const sess1 = (await sess1Res.json()) as { sessionId: string; patientToken: string };

    const sess2Res = await app.request(
      'http://localhost/v1/sessions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${doc.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ patientLabel: 'Pat2', lang: 'mr-IN' }),
      },
      env
    );
    const sess2 = (await sess2Res.json()) as { sessionId: string; patientToken: string };

    // Before rx/lock -> 404 NOT_FOUND
    const unlockedRes = await app.request(
      'http://localhost/v1/tts',
      {
        method: 'POST',
        headers: { 'X-Session-Token': sess1.patientToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'rx_item', sessionId: sess1.sessionId, itemIndex: 0 }),
      },
      env
    );
    expect(unlockedRes.status).toBe(404);

    // Lock Rx in sess1
    const lockItem = EXAMPLE_RESPONSES.rxLatest.items[0]!;
    const lockRes = await app.request(
      `http://localhost/v1/sessions/${sess1.sessionId}/rx/lock`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${doc.token}`,
          'Idempotency-Key': 'tts-lock-1',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ items: [lockItem], acknowledgedWarnings: [], triggerSource: 'tap' }),
      },
      env
    );
    expect(lockRes.status).toBe(201);

    // Cross-session patient token -> 403 FORBIDDEN
    const crossRes = await app.request(
      'http://localhost/v1/tts',
      {
        method: 'POST',
        headers: { 'X-Session-Token': sess2.patientToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'rx_item', sessionId: sess1.sessionId, itemIndex: 0 }),
      },
      env
    );
    expect(crossRes.status).toBe(403);

    // Missing itemIndex -> 404 NOT_FOUND
    const missingItemRes = await app.request(
      'http://localhost/v1/tts',
      {
        method: 'POST',
        headers: { 'X-Session-Token': sess1.patientToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'rx_item', sessionId: sess1.sessionId, itemIndex: 99 }),
      },
      env
    );
    expect(missingItemRes.status).toBe(404);

    // Mock upstream Google TTS fetch
    const mp3Bytes = new Uint8Array([0x49, 0x44, 0x33, 0x11, 0x22, 0x33]);
    const sentTexts: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const payload = JSON.parse(String(init?.body)) as { input: { text: string } };
      sentTexts.push(payload.input.text);
      return new Response(JSON.stringify({ audioContent: bytesToBase64(mp3Bytes) }), { status: 200 });
    });

    // 1. Instruction MISS -> X-Cache: MISS
    const missRes = await app.request(
      'http://localhost/v1/tts',
      {
        method: 'POST',
        headers: { 'X-Session-Token': sess1.patientToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'rx_item',
          sessionId: sess1.sessionId,
          itemIndex: 0,
          purpose: 'instruction',
        }),
      },
      env
    );
    expect(missRes.status).toBe(200);
    expect(missRes.headers.get('X-Cache')).toBe('MISS');
    const missBody = (await missRes.json()) as { audioUrl: string; cached: boolean; voice: string };
    expect(missBody.cached).toBe(false);
    expect(missBody.audioUrl).toMatch(/^\/v1\/tts\/audio\/[a-f0-9]{64}\.mp3$/);
    expect(sentTexts[0]).toBe(
      composePrescriptionSentence({ ...lockItem, slots: [...lockItem.slots] }, 'mr-IN')
    );

    // 2. Instruction HIT -> X-Cache: HIT, 0 extra upstream fetch calls
    const hitRes = await app.request(
      'http://localhost/v1/tts',
      {
        method: 'POST',
        headers: { 'X-Session-Token': sess1.patientToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'rx_item',
          sessionId: sess1.sessionId,
          itemIndex: 0,
          purpose: 'instruction',
        }),
      },
      env
    );
    expect(hitRes.status).toBe(200);
    expect(hitRes.headers.get('X-Cache')).toBe('HIT');
    expect(((await hitRes.json()) as { cached: boolean }).cached).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // 3. Teachback question in Hindi
    const tbRes = await app.request(
      'http://localhost/v1/tts',
      {
        method: 'POST',
        headers: { 'X-Session-Token': sess1.patientToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'rx_item',
          sessionId: sess1.sessionId,
          itemIndex: 0,
          lang: 'hi',
          purpose: 'teachback',
        }),
      },
      env
    );
    expect(tbRes.status).toBe(200);
    expect(sentTexts[1]).toBe(composeTeachbackQuestion(lockItem, 'hi-IN'));

    // 4. GET /v1/tts/audio/:key serves R2 bytes with immutable cache header
    const audioRes = await app.request(`http://localhost${missBody.audioUrl}`, {}, env);
    expect(audioRes.status).toBe(200);
    expect(audioRes.headers.get('Content-Type')).toBe('audio/mpeg');
    expect(audioRes.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    expect(audioRes.headers.get('X-Cache')).toBe('HIT');
    expect(Array.from(new Uint8Array(await audioRes.arrayBuffer()))).toEqual(Array.from(mp3Bytes));

    // Invalid audio key -> 400
    const badAudioKey = await app.request('http://localhost/v1/tts/audio/not-a-sha.mp3', {}, env);
    expect(badAudioKey.status).toBe(400);
  });

  it('serves whitelisted prompts, enforces rate limit, and redacts upstream 429/500 errors', async () => {
    const app = createApp();
    const env = makeEnv({ TTS_RATE_LIMIT_MAX: '2' });

    const badPrompt = await app.request(
      'http://localhost/v1/tts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'prompt', promptId: 'arbitrary_prompt', lang: 'en' }),
      },
      env
    );
    expect(badPrompt.status).toBe(400);

    // 429 upstream -> 429 TTS_QUOTA with redacted body
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('SECRET_QUOTA_DETAIL', { status: 429, headers: { 'Retry-After': '9' } })
    );
    const quotaRes = await app.request(
      'http://localhost/v1/tts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'prompt', promptId: 'consent', lang: 'en' }),
      },
      env
    );
    expect(quotaRes.status).toBe(429);
    expect(quotaRes.headers.get('Retry-After')).toBe('9');
    const quotaJson = (await quotaRes.json()) as { code: string; detail: string };
    expect(quotaJson.code).toBe('TTS_QUOTA');
    expect(quotaJson.detail).not.toContain('SECRET_QUOTA_DETAIL');

    // 500 upstream -> 502 TTS_UPSTREAM_ERROR with redacted body
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('SECRET_INTERNAL_STACK', { status: 500 })
    );
    const errRes = await app.request(
      'http://localhost/v1/tts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'prompt', promptId: 'q_duration', lang: 'mr' }),
      },
      env
    );
    expect(errRes.status).toBe(502);
    const errJson = (await errRes.json()) as { code: string; detail: string };
    expect(errJson.code).toBe('TTS_UPSTREAM_ERROR');
    expect(errJson.detail).not.toContain('SECRET_INTERNAL_STACK');

    // 3rd request hits local rate-limit -> 429 TTS_QUOTA
    const rlRes = await app.request(
      'http://localhost/v1/tts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'prompt', promptId: 'affirmation_pass', lang: 'hi' }),
      },
      env
    );
    expect(rlRes.status).toBe(429);
    expect(rlRes.headers.get('Retry-After')).toBeTruthy();

    // Missing GOOGLE_TTS_API_KEY -> 503 TTS_NOT_CONFIGURED
    resetTtsRateLimitsForTest();
    const unconfRes = await app.request(
      'http://localhost/v1/tts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'prompt', promptId: 'consent', lang: 'mr' }),
      },
      makeEnv({ GOOGLE_TTS_API_KEY: '' })
    );
    expect(unconfRes.status).toBe(503);
    expect(((await unconfRes.json()) as { code: string }).code).toBe('TTS_NOT_CONFIGURED');
  });
});
