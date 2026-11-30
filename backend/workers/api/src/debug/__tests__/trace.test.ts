// purpose: Unit and integration tests for DEBUG_TRACE pipeline trace recording, /dev/trace/:sessionId auth/404 gating, WAV stats tap, and zero-secret guarantees.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXAMPLE_RESPONSES, HealthResponseSchema, ProblemDetailsSchema } from '@vani/schema';
import type { D1DatabaseLike, D1PreparedStatementLike, D1ResultLike } from '../../db/types.js';
import { app } from '../../index.js';
import { signDoctorToken } from '../../middleware/auth.js';
import type { Env } from '../../middleware/context.js';
import type { R2BucketLike, R2ObjectBodyLike, R2PutOptionsLike } from '../../providers/tts/index.js';
import { resetTtsRateLimitsForTest } from '../../routes/tts.js';
import {
  clearSessionTraces,
  createWavTraceStream,
  getSessionTrace,
  type SessionTraceSnapshot,
} from '../index.js';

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
      return {
        size: item.bytes.byteLength,
        httpMetadata: item.contentType ? { contentType: item.contentType } : undefined,
      } as unknown as { httpMetadata?: { contentType?: string } };
    },
    async get(key: string): Promise<R2ObjectBodyLike | null> {
      const item = map.get(key);
      if (!item) return null;
      return {
        body: item.bytes,
        httpMetadata: item.contentType ? { contentType: item.contentType } : undefined,
      };
    },
    async put(
      key: string,
      value: Uint8Array | ArrayBuffer | ReadableStream<Uint8Array> | string,
      options?: R2PutOptionsLike
    ) {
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

function makeWavBytes(samples: number[]): Uint8Array {
  const dataSize = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);
  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, 16000, true); // 16kHz
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);
  for (let i = 0; i < samples.length; i += 1) {
    view.setInt16(44 + i * 2, samples[i]!, true);
  }
  return new Uint8Array(buf);
}

const TEST_SECRET = 'super-secret-session-signing-key-value';
const FAKE_TTS_API_KEY = 'AIzaSyFakeTtsKeyDoNotExpose123456';
const FAKE_META_API_KEY = 'meta-muse-secret-token-value-12345';
const FAKE_GEMINI_API_KEY = 'AIzaSyFakeGeminiKeyDoNotExpose7890';

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    ENVIRONMENT: 'test',
    ALLOWED_ORIGINS: 'http://localhost:5173',
    STT_PROVIDER: 'mock',
    STT_LANGUAGES: 'Marathi,Hindi,English',
    REFINE_PROVIDER: 'mock',
    TRANSLATE_PROVIDER: 'fixture',
    TTS_ENABLED: 'true',
    GOOGLE_TTS_API_KEY: FAKE_TTS_API_KEY,
    META_API_KEY: FAKE_META_API_KEY,
    GEMINI_API_KEY: FAKE_GEMINI_API_KEY,
    SESSION_SECRET: TEST_SECRET,
    CLINIC_DEMO_PASSCODE: 'vani-demo-2026',
    DB: createSqliteDb() as unknown as D1Database,
    CONFIG_KV: { get: async () => null, put: async () => undefined } as unknown as KVNamespace,
    SESSION_ROOM: {} as DurableObjectNamespace,
    TTS_CACHE: createMemoryR2(),
    ...overrides,
  };
}

afterEach(() => {
  clearSessionTraces();
  resetTtsRateLimitsForTest();
  vi.unstubAllGlobals();
});

describe('dev pipeline trace (/dev/trace/:sessionId)', () => {
  it('returns 404 NOT_FOUND when DEBUG_TRACE is unset or false', async () => {
    const doctor = await signDoctorToken(
      { clinicId: 'clinic_demo_pune', doctorId: 'doc_demo_1', displayName: 'Dr. Sneha Kulkarni' },
      TEST_SECRET
    );

    const unsetEnv = makeEnv();
    const resUnset = await app.request(
      'http://localhost/dev/trace/sess_any',
      { headers: { Authorization: `Bearer ${doctor.token}` } },
      unsetEnv
    );
    expect(resUnset.status).toBe(404);
    expect(resUnset.headers.get('content-type')).toContain('application/problem+json');
    expect(ProblemDetailsSchema.parse(await resUnset.json()).code).toBe('NOT_FOUND');

    const falseEnv = makeEnv({ DEBUG_TRACE: 'false' });
    const resFalse = await app.request('http://localhost/dev/trace/sess_any', {}, falseEnv);
    expect(resFalse.status).toBe(404);
    expect(ProblemDetailsSchema.parse(await resFalse.json()).code).toBe('NOT_FOUND');
  });

  it('requires doctor auth (401 missing/invalid, 403 patient or cross-clinic doctor)', async () => {
    const env = makeEnv({ DEBUG_TRACE: 'true' });

    const puneDoctor = await signDoctorToken(
      { clinicId: 'clinic_demo_pune', doctorId: 'doc_demo_1', displayName: 'Dr. Sneha Kulkarni' },
      TEST_SECRET
    );
    const nagpurDoctor = await signDoctorToken(
      { clinicId: 'clinic_demo_nagpur', doctorId: 'doc_demo_2', displayName: 'Dr. Rajesh Deshmukh' },
      TEST_SECRET
    );

    const createRes = await app.request(
      'http://localhost/v1/sessions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${puneDoctor.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ patientLabel: 'Patient A', lang: 'mr-IN' }),
      },
      env
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { sessionId: string; patientToken: string };

    // 401 when unauthenticated
    const unauthRes = await app.request(`http://localhost/dev/trace/${created.sessionId}`, {}, env);
    expect(unauthRes.status).toBe(401);
    expect(ProblemDetailsSchema.parse(await unauthRes.json()).code).toBe('UNAUTHORIZED');

    // 403 when using patient session token
    const patientRes = await app.request(
      `http://localhost/dev/trace/${created.sessionId}`,
      { headers: { 'X-Session-Token': created.patientToken } },
      env
    );
    expect(patientRes.status).toBe(403);
    expect(ProblemDetailsSchema.parse(await patientRes.json()).code).toBe('FORBIDDEN');

    // 403 when using doctor token from another clinic
    const crossClinicRes = await app.request(
      `http://localhost/dev/trace/${created.sessionId}`,
      { headers: { Authorization: `Bearer ${nagpurDoctor.token}` } },
      env
    );
    expect(crossClinicRes.status).toBe(403);
    expect(ProblemDetailsSchema.parse(await crossClinicRes.json()).code).toBe('FORBIDDEN');

    // 404 when session does not exist for authorized doctor
    const missingRes = await app.request(
      'http://localhost/dev/trace/sess_does_not_exist',
      { headers: { Authorization: `Bearer ${puneDoctor.token}` } },
      env
    );
    expect(missingRes.status).toBe(404);
    expect(ProblemDetailsSchema.parse(await missingRes.json()).code).toBe('NOT_FOUND');
  });

  it('keeps /v1/health schema-compliant with X-Vani-Providers header and captures all pipeline stages with zero secrets', async () => {
    const fakeAudioB64 = btoa('ID3-mock-mp3-audio-payload-bytes');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        return new Response(JSON.stringify({ audioContent: fakeAudioB64 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      })
    );

    const env = makeEnv({ DEBUG_TRACE: 'true' });

    // 1. Health remains HealthResponseSchema-compliant and emits X-Vani-Providers
    const healthRes = await app.request('http://localhost/v1/health', {}, env);
    expect(healthRes.status).toBe(200);
    const health = HealthResponseSchema.parse(await healthRes.json());
    expect(health.sttProvider).toBe('mock');
    expect(health.refineProvider).toBe('mock');
    expect(health.translateProvider).toBe('fixture');
    const providersHeader = healthRes.headers.get('X-Vani-Providers');
    expect(providersHeader).toContain('stt=mock');
    expect(providersHeader).toContain('refine=mock');
    expect(providersHeader).toContain('translate=fixture');
    expect(providersHeader).toContain('tts=on');

    // 2. Doctor login + session + consent
    const loginRes = await app.request(
      'http://localhost/v1/clinics/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clinicId: 'clinic_demo_pune', passcode: 'vani-demo-2026' }),
      },
      env
    );
    expect(loginRes.status).toBe(200);
    const { token: doctorToken } = (await loginRes.json()) as { token: string };

    const createRes = await app.request(
      'http://localhost/v1/sessions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${doctorToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ patientLabel: 'Patient Trace', lang: 'mr-IN' }),
      },
      env
    );
    expect(createRes.status).toBe(201);
    const { sessionId, patientToken } = (await createRes.json()) as {
      sessionId: string;
      patientToken: string;
    };

    const consentRes = await app.request(
      `http://localhost/v1/sessions/${sessionId}/consent`,
      {
        method: 'POST',
        headers: {
          'X-Session-Token': patientToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          accepted: true,
          consentVersion: '2026-04-01',
          disclosedProviders: ['mock-stt', 'mock-refine'],
        }),
      },
      env
    );
    expect(consentRes.status).toBe(200);

    // 3. STT stage
    const wavBytes = makeWavBytes(new Array(1600).fill(1000));
    const sttRes = await app.request(
      `http://localhost/v1/sessions/${sessionId}/stt?purpose=intake`,
      {
        method: 'POST',
        headers: {
          'X-Session-Token': patientToken,
          'Content-Type': 'audio/wav',
          'Content-Length': String(wavBytes.byteLength),
          'X-Mock-Utterance': 'intake_fever',
        },
        body: wavBytes as unknown as BodyInit,
      },
      env
    );
    expect(sttRes.status).toBe(200);

    // 4. Refine stage (short transcript triggers rules-short, plus fallback trap triggers rules)
    const refineRes = await app.request(
      `http://localhost/v1/sessions/${sessionId}/intake/refine`,
      {
        method: 'POST',
        headers: {
          'X-Session-Token': patientToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          transcript: 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.',
          languageHint: 'mr',
          fixtureId: 'num_lost',
        }),
      },
      env
    );
    expect(refineRes.status).toBe(200);
    const refined = (await refineRes.json()) as { rev: number };

    // 5. Confirm + Translate stage
    const confirmRes = await app.request(
      `http://localhost/v1/sessions/${sessionId}/intake/confirm`,
      {
        method: 'POST',
        headers: {
          'X-Session-Token': patientToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          rev: refined.rev,
          decision: 'approve',
          edits: [],
        }),
      },
      env
    );
    expect(confirmRes.status).toBe(200);

    // 6. Lock Rx + TTS MISS + TTS HIT
    const lockItem = EXAMPLE_RESPONSES.rxLatest.items[0]!;
    const lockRes = await app.request(
      `http://localhost/v1/sessions/${sessionId}/rx/lock`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${doctorToken}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'idem-trace-rx-1',
        },
        body: JSON.stringify({
          items: [lockItem],
          acknowledgedWarnings: [],
          triggerSource: 'tap',
        }),
      },
      env
    );
    expect(lockRes.status).toBe(201);

    const ttsMissRes = await app.request(
      'http://localhost/v1/tts',
      {
        method: 'POST',
        headers: {
          'X-Session-Token': patientToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          kind: 'rx_item',
          sessionId,
          itemIndex: 0,
          lang: 'mr-IN',
          purpose: 'instruction',
        }),
      },
      env
    );
    expect(ttsMissRes.status).toBe(200);
    expect(ttsMissRes.headers.get('X-Cache')).toBe('MISS');

    const ttsHitRes = await app.request(
      'http://localhost/v1/tts',
      {
        method: 'POST',
        headers: {
          'X-Session-Token': patientToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          kind: 'rx_item',
          sessionId,
          itemIndex: 0,
          lang: 'mr-IN',
          purpose: 'instruction',
        }),
      },
      env
    );
    expect(ttsHitRes.status).toBe(200);
    expect(ttsHitRes.headers.get('X-Cache')).toBe('HIT');

    // 7. Fetch /dev/trace/:sessionId and verify all stages + zero secrets
    const traceRes = await app.request(
      `http://localhost/dev/trace/${sessionId}`,
      {
        headers: { Authorization: `Bearer ${doctorToken}` },
      },
      env
    );
    expect(traceRes.status).toBe(200);
    expect(traceRes.headers.get('Cache-Control')).toBe('no-store');
    const trace = (await traceRes.json()) as SessionTraceSnapshot;

    expect(trace.sessionId).toBe(sessionId);
    expect(trace.clinicId).toBe('clinic_demo_pune');
    expect(trace.debugTrace).toBe(true);
    expect(trace.providers.bannerSummary).toContain('stt=mock');

    expect(trace.stages.stt).toHaveLength(1);
    expect(trace.stages.stt[0]).toMatchObject({
      stage: 'stt',
      status: 'ok',
      provider: 'mock',
      bytes: wavBytes.byteLength,
      sampleRate: 16000,
      channels: 1,
      bitsPerSample: 16,
      sttLanguages: ['Marathi', 'Hindi', 'English'],
      detectedLanguage: 'Marathi',
    });
    expect(trace.stages.stt[0]!.keywordsCount).toBeGreaterThan(0);
    expect(trace.stages.stt[0]!.text).toContain('ताप');

    expect(trace.stages.refine).toHaveLength(1);
    expect(trace.stages.refine[0]).toMatchObject({
      stage: 'refine',
      provider: 'mock',
      source: 'rules',
      skipReason: 'fidelity_check_failed',
      fidelityPass: false,
      fallbackCode: 'REFINE_FALLBACK',
      state: 'awaiting_confirm',
    });
    expect(trace.stages.refine[0]!.graphemeLength).toBeGreaterThan(0);

    expect(trace.stages.translate).toHaveLength(1);
    expect(trace.stages.translate[0]).toMatchObject({
      stage: 'translate',
      provider: 'fixture',
      translateStatus: 'ready',
      hasBriefEn: true,
    });
    expect(trace.stages.translate[0]!.briefEnLength).toBeGreaterThan(0);
    expect(trace.stages.translate[0]!.entityCheck?.ok).toBe(true);

    expect(trace.stages.tts).toHaveLength(2);
    expect(trace.stages.tts[0]).toMatchObject({
      stage: 'tts',
      status: 'ok',
      kind: 'rx_item',
      itemIndex: 0,
      cacheStatus: 'MISS',
      voice: 'mr-IN-Chirp3-HD-Kore',
    });
    expect(trace.stages.tts[0]!.textSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(trace.stages.tts[0]!.audioBytes).toBeGreaterThan(0);
    expect(trace.stages.tts[1]).toMatchObject({
      stage: 'tts',
      status: 'ok',
      kind: 'rx_item',
      itemIndex: 0,
      cacheStatus: 'HIT',
    });

    const serialized = JSON.stringify(trace);
    expect(serialized).not.toContain(FAKE_TTS_API_KEY);
    expect(serialized).not.toContain(FAKE_META_API_KEY);
    expect(serialized).not.toContain(FAKE_GEMINI_API_KEY);
    expect(serialized).not.toContain(TEST_SECRET);
    expect(serialized).not.toContain(doctorToken);
    expect(serialized).not.toContain(patientToken);
  });

  it('does not record traces when DEBUG_TRACE is not true and computes streaming WAV peak/RMS/clipping without buffering', async () => {
    const envOff = makeEnv({ DEBUG_TRACE: 'false' });
    const doctor = await signDoctorToken(
      { clinicId: 'clinic_demo_pune', doctorId: 'doc_demo_1', displayName: 'Dr. Sneha Kulkarni' },
      TEST_SECRET
    );
    const createRes = await app.request(
      'http://localhost/v1/sessions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${doctor.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ patientLabel: 'Off Mode', lang: 'mr-IN' }),
      },
      envOff
    );
    const { sessionId, patientToken } = (await createRes.json()) as {
      sessionId: string;
      patientToken: string;
    };
    await app.request(
      `http://localhost/v1/sessions/${sessionId}/consent`,
      {
        method: 'POST',
        headers: { 'X-Session-Token': patientToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ accepted: true, consentVersion: '2026-04-01', disclosedProviders: [] }),
      },
      envOff
    );
    const wavBytes = makeWavBytes([0, 16384, -16384, 32767]);
    await app.request(
      `http://localhost/v1/sessions/${sessionId}/stt?purpose=intake`,
      {
        method: 'POST',
        headers: { 'X-Session-Token': patientToken, 'Content-Type': 'audio/wav' },
        body: wavBytes as unknown as BodyInit,
      },
      envOff
    );
    expect(getSessionTrace({ DEBUG_TRACE: 'true' }, sessionId)).toBeNull();

    // Streaming WAV stats tap with odd-sized chunks
    const rawWav = makeWavBytes([16384, -16384, 32767, -32768]);
    const oddStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(rawWav.subarray(0, 15));
        controller.enqueue(rawWav.subarray(15, 45)); // splits first sample across chunk boundary
        controller.enqueue(rawWav.subarray(45));
        controller.close();
      },
    });
    const tap = createWavTraceStream(oddStream);
    const reader = tap.stream.getReader();
    while (true) {
      const { done } = await reader.read();
      if (done) break;
    }
    const stats = tap.getStats();
    expect(stats.completed).toBe(true);
    expect(stats.observedBytes).toBe(rawWav.byteLength);
    expect(stats.peak).toBe(1);
    expect(stats.clippingCount).toBe(2);
    expect(stats.rms).toBeGreaterThan(0.7);
  });
});
