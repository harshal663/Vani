// purpose: Comprehensive Phase B integration, safety validation, WebSocket DO, KV cache, security, and cron purge tests for @vani/api.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ClinicLoginResponseSchema,
  ConsentResponseSchema,
  CreateSessionResponseSchema,
  DashboardResponseSchema,
  DeleteSessionResponseSchema,
  DictionaryResponseSchema,
  EXAMPLE_RESPONSES,
  GetIntakeResponseSchema,
  HealthResponseSchema,
  IntakeConfirmResponseSchema,
  IntakeOriginalResponseSchema,
  IntakeRefineResponseSchema,
  IntakeResponseSchema,
  PrescriptionVersionSchema,
  ProblemDetailsSchema,
  SessionSnapshotSchema,
  SttResponseSchema,
  TeachbackResultSchema,
  TemplateLibrarySchema,
  type WsEvent,
} from '@vani/schema';
import { InMemorySessionRoomNamespace, type InMemoryWebSocket } from '@vani/session-room';
import type { D1DatabaseLike, D1PreparedStatementLike, D1ResultLike } from '../db/types.js';
import workerDefault, { app } from '../index.js';
import { sha256Hex, signDoctorToken } from '../middleware/auth.js';
import type { Env } from '../middleware/context.js';
import { clearCatalogCache } from '../routes/catalog.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = resolve(__dirname, '../../../../migrations');
const SQL_INIT = readFileSync(resolve(MIGRATIONS_DIR, '0001_init.sql'), 'utf8');
const SQL_SEED = readFileSync(resolve(MIGRATIONS_DIR, '0002_seed.sql'), 'utf8');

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

class InMemoryKvMock {
  readonly store = new Map<string, string>();
  getCalls = 0;
  putCalls = 0;

  async get(key: string): Promise<string | null> {
    this.getCalls += 1;
    return this.store.get(key) ?? null;
  }

  async put(key: string, value: string): Promise<void> {
    this.putCalls += 1;
    this.store.set(key, value);
  }
}

interface TestHarness {
  d1: NodeSqliteD1Shim;
  kv: InMemoryKvMock;
  doNs: InMemorySessionRoomNamespace;
  env: Env;
  req: (path: string, init?: RequestInit, overrideEnv?: Partial<Env>) => Promise<Response>;
}

function createHarness(envOverrides: Partial<Env> = {}): TestHarness {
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
    TTS_ENABLED: 'false',
    TRANSLATE_PROVIDER: 'passthrough',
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

async function loginDoctor(
  h: TestHarness,
  clinicId = 'clinic_demo_pune',
  passcode = 'vani-demo-2026'
): Promise<{ token: string; doctorId: string; clinicId: string }> {
  const res = await h.req('/v1/clinics/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clinicId, passcode }),
  });
  expect(res.status).toBe(200);
  const parsed = ClinicLoginResponseSchema.parse(await res.json());
  return { token: parsed.token, doctorId: parsed.doctorId, clinicId: parsed.clinicId };
}

async function createSessionForDoctor(
  h: TestHarness,
  doctorToken: string,
  patientLabel = 'Sunanda'
) {
  const res = await h.req('/v1/sessions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${doctorToken}`,
    },
    body: JSON.stringify({ patientLabel, lang: 'mr-IN' }),
  });
  expect(res.status).toBe(201);
  return CreateSessionResponseSchema.parse(await res.json());
}

function attachWsCollector(wsRes: Response): { socket: InMemoryWebSocket; events: WsEvent[] } {
  const socket = (wsRes as unknown as { webSocket?: InMemoryWebSocket }).webSocket;
  expect(socket).toBeTruthy();
  const events: WsEvent[] = [];
  socket!.addEventListener('message', (evt) => {
    const raw = (evt as { data?: unknown }).data;
    if (typeof raw === 'string') {
      events.push(JSON.parse(raw) as WsEvent);
    }
  });
  socket!.accept();
  return { socket: socket!, events };
}

function makeAudioStream(bytes: number[] = [82, 73, 70, 70, 36, 0, 0, 0]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(bytes));
      controller.close();
    },
  });
}

function makeWavBody(
  durationSec = 0.25,
  sampleRate = 16000
): { stream: ReadableStream<Uint8Array>; contentLength: number } {
  const sampleCount = Math.max(160, Math.round(sampleRate * durationSec));
  const dataSize = sampleCount * 2;
  const totalBytes = 44 + dataSize;
  const buf = new ArrayBuffer(totalBytes);
  const view = new DataView(buf);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);
  const bytes = new Uint8Array(buf);
  return {
    stream: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    }),
    contentLength: totalBytes,
  };
}

describe('Phase B /v1 API integration', () => {
  it('completes full OPD consultation happy path with D1, DO WebSocket events, Rx amendment, teach-back, dashboard, and delete', async () => {
    const h = createHarness();

    const healthRes = await h.req('/v1/health');
    expect(healthRes.status).toBe(200);
    const health = HealthResponseSchema.parse(await healthRes.json());
    expect(health.ok).toBe(true);
    expect(health.ttsEnabled).toBe(false);

    const doc = await loginDoctor(h, 'clinic_demo_pune', 'vani-demo-2026');
    const created = await createSessionForDoctor(h, doc.token, 'Sunanda');
    expect(created.clinicId).toBe('clinic_demo_pune');
    expect(created.doctorId).toBe('doc_demo_1');
    expect(created.patientToken).toBeTruthy();

    // Verify patientToken is stored SHA-256 hashed, never in plaintext.
    const storedSession = await h.d1
      .prepare('SELECT token_hash FROM session WHERE id = ?')
      .bind(created.sessionId)
      .first<{ token_hash: string }>();
    expect(storedSession?.token_hash).toBe(await sha256Hex(created.patientToken));
    expect(storedSession?.token_hash).not.toBe(created.patientToken);

    // Connect doctor + patient WebSockets (testing query-param patient token too).
    const docWsRes = await h.req(`/v1/sessions/${created.sessionId}/ws`, {
      headers: {
        Upgrade: 'websocket',
        Authorization: `Bearer ${doc.token}`,
      },
    });
    expect(docWsRes.status).toBe(101);
    const docWs = attachWsCollector(docWsRes);

    const patWsRes = await h.req(
      `/v1/sessions/${created.sessionId}/ws?role=patient&token=${encodeURIComponent(created.patientToken)}`,
      {
        headers: { Upgrade: 'websocket' },
      }
    );
    expect(patWsRes.status).toBe(101);
    const patWs = attachWsCollector(patWsRes);

    // Initial snapshot delivered on WS connect.
    expect(docWs.events.some((e) => e.event === 'session.state')).toBe(true);
    expect(patWs.events.some((e) => e.event === 'session.state')).toBe(true);

    const docHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${doc.token}`,
    };
    const patHeaders = {
      'Content-Type': 'application/json',
      'X-Session-Token': created.patientToken,
    };

    // Consent declined -> 403 CONSENT_REQUIRED
    const declineRes = await h.req(`/v1/sessions/${created.sessionId}/consent`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({ accepted: false }),
    });
    expect(declineRes.status).toBe(403);
    expect(ProblemDetailsSchema.parse(await declineRes.json()).code).toBe('CONSENT_REQUIRED');

    // Consent accepted -> 200 + session.state broadcast
    const consentRes = await h.req(`/v1/sessions/${created.sessionId}/consent`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({ accepted: true, consentVersion: 'v1.0-mr' }),
    });
    expect(consentRes.status).toBe(200);
    ConsentResponseSchema.parse(await consentRes.json());
    expect(docWs.events.filter((e) => e.event === 'session.state').length).toBeGreaterThanOrEqual(2);

    // Streaming STT with X-Mock-Utterance
    const wav1 = makeWavBody();
    const sttRes = await h.req(`/v1/sessions/${created.sessionId}/stt?purpose=followup&qid=q_duration`, {
      method: 'POST',
      headers: {
        'Content-Type': 'audio/wav',
        'Content-Length': String(wav1.contentLength),
        'X-Session-Token': created.patientToken,
        'X-Mock-Utterance': 'followup_duration',
      },
      body: wav1.stream,
      duplex: 'half',
    } as RequestInit);
    expect(sttRes.status).toBe(200);
    const sttBody = SttResponseSchema.parse(await sttRes.json());
    expect(sttBody.purpose).toBe('followup');
    expect(sttBody.qid).toBe('q_duration');
    expect(sttBody.text).toBe('दोन दिवसांपासून त्रास आहे.');
    expect(sttBody.normalizedText).toBe('दोन दिवसांपासून त्रास आहे.');
    expect(sttBody.detectedLanguage).toBe('Marathi');
    expect(sttBody.durationSec).toBeCloseTo(0.25, 2);
    expect(sttBody.budgetRemainingSec).toBeLessThan(240);

    // Intake submission -> D1 + intake.brief WS event
    const intakeRes = await h.req(`/v1/sessions/${created.sessionId}/intake`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({
        transcript: 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.',
        answers: { fever: 'yes', duration: null, allergy: null, currentMeds: null },
        usedTapFallback: false,
      }),
    });
    expect(intakeRes.status).toBe(200);
    const intakeBody = IntakeResponseSchema.parse(await intakeRes.json());
    expect(intakeBody.brief.duration).toBe('2 days');
    expect(intakeBody.brief.fever).toBe('yes');
    expect(docWs.events.some((e) => e.event === 'intake.brief')).toBe(true);

    // Lock prescription v1 -> 201 + Marathi sentence + rx.locked WS event
    const lockV1Res = await h.req(`/v1/sessions/${created.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'idem-v1' },
      body: JSON.stringify({
        items: [
          {
            idx: 0,
            drugId: 'SYN_MED_001',
            drugName: 'Paracetamol',
            strength: '500mg',
            form: 'tablet',
            dosePerIntake: 1,
            slots: ['N', 'M'], // Intentionally out-of-order to verify M,N normalization
            food: 'after',
            days: 5,
            prn: false,
            note: null,
          },
        ],
        acknowledgedWarnings: [],
        triggerSource: 'tap',
      }),
    });
    expect(lockV1Res.status).toBe(201);
    const rxV1 = PrescriptionVersionSchema.parse(await lockV1Res.json());
    expect(rxV1.version).toBe(1);
    expect(rxV1.items[0]?.slots).toEqual(['M', 'N']);
    expect(rxV1.marathiLines[0]?.marathiText).toContain('Paracetamol');
    expect(rxV1.marathiLines[0]?.marathiText).toContain('सकाळी आणि रात्री');
    expect(patWs.events.some((e) => e.event === 'rx.locked')).toBe(true);

    // Amend prescription -> v2, leaving v1 immutable
    const lockV2Res = await h.req(`/v1/sessions/${created.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'idem-v2' },
      body: JSON.stringify({
        items: [
          {
            idx: 0,
            drugId: 'SYN_MED_001',
            drugName: 'Paracetamol',
            strength: '650mg',
            form: 'tablet',
            dosePerIntake: 1,
            slots: ['M', 'N'],
            food: 'after',
            days: 3,
            prn: false,
            note: null,
          },
        ],
        acknowledgedWarnings: [],
        triggerSource: 'ctrl_enter',
        amendmentReason: 'Adjusted strength to 650mg',
      }),
    });
    expect(lockV2Res.status).toBe(201);
    const rxV2 = PrescriptionVersionSchema.parse(await lockV2Res.json());
    expect(rxV2.version).toBe(2);
    expect(rxV2.amendmentReason).toBe('Adjusted strength to 650mg');

    // GET /rx/latest returns v2
    const latestRes = await h.req(`/v1/sessions/${created.sessionId}/rx/latest`, {
      headers: patHeaders,
    });
    expect(latestRes.status).toBe(200);
    expect(PrescriptionVersionSchema.parse(await latestRes.json()).version).toBe(2);

    // Teach-back attempt 1 (wrong food) -> retry_once
    const tb1Res = await h.req(`/v1/sessions/${created.sessionId}/teachback`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({
        version: 2,
        itemIdx: 0,
        answerSlots: ['M', 'N'],
        answerFood: 'before',
      }),
    });
    expect(tb1Res.status).toBe(200);
    const tb1 = TeachbackResultSchema.parse(await tb1Res.json());
    expect(tb1.attempt).toBe(1);
    expect(tb1.pass).toBe(false);
    expect(tb1.outcome).toBe('retry_once');
    expect(tb1.wrongFields).toEqual(['food']);

    // Teach-back attempt 2 (Marathi transcript correct) -> pass_after_replay
    const tb2Res = await h.req(`/v1/sessions/${created.sessionId}/teachback`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({
        version: 2,
        itemIdx: 0,
        transcript: 'सकाळी आणि रात्री जेवणानंतर.',
      }),
    });
    expect(tb2Res.status).toBe(200);
    const tb2 = TeachbackResultSchema.parse(await tb2Res.json());
    expect(tb2.attempt).toBe(2);
    expect(tb2.pass).toBe(true);
    expect(tb2.outcome).toBe('pass_after_replay');
    expect(docWs.events.filter((e) => e.event === 'teachback.result')).toHaveLength(2);

    // Snapshot reflects brief, latestRx, and teachbackResults
    const snapRes = await h.req(`/v1/sessions/${created.sessionId}`, { headers: docHeaders });
    expect(snapRes.status).toBe(200);
    const snap = SessionSnapshotSchema.parse(await snapRes.json());
    expect(snap.status).toBe('locked');
    expect(snap.latestRx?.version).toBe(2);
    expect(snap.teachbackResults).toHaveLength(2);

    // Dashboard JSON & CSV reflect real D1 data
    const dashRes = await h.req('/v1/dashboard', { headers: docHeaders });
    expect(dashRes.status).toBe(200);
    const dash = DashboardResponseSchema.parse(await dashRes.json());
    expect(dash.visits).toBe(1);
    expect(dash.lockedPrescriptions).toBe(1);
    expect(dash.teachback.passAfterReplay).toBe(1);
    expect(dash.teachback.passRate).toBe(1);

    const csvRes = await h.req('/v1/dashboard?format=csv', { headers: docHeaders });
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get('content-type')).toContain('text/csv');
    const csvText = await csvRes.text();
    expect(csvText).toContain(created.sessionId);
    expect(csvText).toContain('Sunanda');

    // Delete session -> deletes D1 data + broadcasts session.closed
    const delRes = await h.req(`/v1/sessions/${created.sessionId}`, {
      method: 'DELETE',
      headers: patHeaders,
    });
    expect(delRes.status).toBe(200);
    DeleteSessionResponseSchema.parse(await delRes.json());
    expect(docWs.events.some((e) => e.event === 'session.closed')).toBe(true);

    const afterDelRes = await h.req(`/v1/sessions/${created.sessionId}`, { headers: docHeaders });
    expect(afterDelRes.status).toBe(404);
    expect(ProblemDetailsSchema.parse(await afterDelRes.json()).code).toBe('NOT_FOUND');
  });

  it('rejects prescription safety violations without partial DB writes and records audit entries', async () => {
    const h = createHarness();
    const doc = await loginDoctor(h);
    const created = await createSessionForDoctor(h, doc.token);
    const docHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${doc.token}`,
    };
    const patHeaders = {
      'Content-Type': 'application/json',
      'X-Session-Token': created.patientToken,
    };

    // Consent + intake reporting Amoxicillin allergy
    await h.req(`/v1/sessions/${created.sessionId}/consent`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({ accepted: true }),
    });
    await h.req(`/v1/sessions/${created.sessionId}/intake`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({
        transcript: 'मला Amoxicillin ची ॲलर्जी आहे.',
        answers: { duration: null, fever: 'no', allergy: 'Amoxicillin', currentMeds: null },
      }),
    });

    const validItem = EXAMPLE_RESPONSES.rxLatest.items[0]!;

    // 1. Missing Idempotency-Key -> 409 IDEMPOTENCY_CONFLICT
    const noIdem = await h.req(`/v1/sessions/${created.sessionId}/rx/lock`, {
      method: 'POST',
      headers: docHeaders,
      body: JSON.stringify({ items: [validItem], acknowledgedWarnings: [], triggerSource: 'tap' }),
    });
    expect(noIdem.status).toBe(409);
    expect(ProblemDetailsSchema.parse(await noIdem.json()).code).toBe('IDEMPOTENCY_CONFLICT');

    // 2. Voice lock -> 403 VOICE_LOCK_PROHIBITED
    const voiceRes = await h.req(`/v1/sessions/${created.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'idem-voice' },
      body: JSON.stringify({ items: [validItem], acknowledgedWarnings: [], triggerSource: 'voice' }),
    });
    expect(voiceRes.status).toBe(403);
    expect(ProblemDetailsSchema.parse(await voiceRes.json()).code).toBe('VOICE_LOCK_PROHIBITED');

    // 3. Unknown drug -> 422 RX_UNKNOWN_DRUG
    const unknownDrug = await h.req(`/v1/sessions/${created.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'idem-unknown' },
      body: JSON.stringify({
        items: [{ ...validItem, drugId: 'SYN_DOES_NOT_EXIST' }],
        acknowledgedWarnings: [],
        triggerSource: 'tap',
      }),
    });
    expect(unknownDrug.status).toBe(422);
    expect(ProblemDetailsSchema.parse(await unknownDrug.json()).code).toBe('RX_UNKNOWN_DRUG');

    // 3b. Arbitrary unrecognized drugName paired with valid drugId -> 422 RX_UNKNOWN_DRUG (N-1)
    const customDrugName = await h.req(`/v1/sessions/${created.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'idem-custom-drug-name' },
      body: JSON.stringify({
        items: [{ ...validItem, drugId: 'SYN_MED_001', drugName: 'ArbitraryUnrecognizedDrug' }],
        acknowledgedWarnings: [],
        triggerSource: 'tap',
      }),
    });
    expect(customDrugName.status).toBe(422);
    expect(ProblemDetailsSchema.parse(await customDrugName.json()).code).toBe('RX_UNKNOWN_DRUG');

    // 4. Invalid strength -> 422 RX_INVALID_STRENGTH
    const badStrength = await h.req(`/v1/sessions/${created.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'idem-strength' },
      body: JSON.stringify({
        items: [{ ...validItem, strength: '999mg' }],
        acknowledgedWarnings: [],
        triggerSource: 'tap',
      }),
    });
    expect(badStrength.status).toBe(422);
    expect(ProblemDetailsSchema.parse(await badStrength.json()).code).toBe('RX_INVALID_STRENGTH');

    // 5. Missing schedule/duration when prn=false -> 422 RX_MISSING_FIELD
    const missingSchedule = await h.req(`/v1/sessions/${created.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'idem-missing' },
      body: JSON.stringify({
        items: [{ ...validItem, slots: [], prn: false }],
        acknowledgedWarnings: [],
        triggerSource: 'tap',
      }),
    });
    expect(missingSchedule.status).toBe(422);
    expect(ProblemDetailsSchema.parse(await missingSchedule.json()).code).toBe('RX_MISSING_FIELD');

    // 6. Dose exceeds maxDailyMg (Azithromycin 500mg * 2/day = 1000mg > 500mg) -> 422 RX_DOSE_EXCEEDS_LIMIT
    const highDose = await h.req(`/v1/sessions/${created.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'idem-dose' },
      body: JSON.stringify({
        items: [
          {
            idx: 0,
            drugId: 'SYN_MED_003',
            drugName: 'Azithromycin',
            strength: '500mg',
            form: 'tablet',
            dosePerIntake: 1,
            slots: ['M', 'N'],
            food: 'after',
            days: 3,
            prn: false,
            note: null,
          },
        ],
        acknowledgedWarnings: [],
        triggerSource: 'tap',
      }),
    });
    expect(highDose.status).toBe(422);
    expect(ProblemDetailsSchema.parse(await highDose.json()).code).toBe('RX_DOSE_EXCEEDS_LIMIT');

    // 7. Duplicate drug requires acknowledgement
    const dupUnack = await h.req(`/v1/sessions/${created.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'idem-dup-unack' },
      body: JSON.stringify({
        items: [validItem, { ...validItem, idx: 1 }],
        acknowledgedWarnings: [],
        triggerSource: 'tap',
      }),
    });
    expect(dupUnack.status).toBe(422);
    expect(ProblemDetailsSchema.parse(await dupUnack.json()).code).toBe('RX_WARNING_UNACKNOWLEDGED');

    // 8. Allergy conflict (Amoxicillin brand Novamox) requires acknowledgement
    const allergyItem = {
      idx: 0,
      drugId: 'SYN_MED_002',
      drugName: 'Novamox',
      strength: '500mg',
      form: 'capsule' as const,
      dosePerIntake: 1,
      slots: ['M' as const, 'N' as const],
      food: 'after' as const,
      days: 5,
      prn: false,
      note: null,
    };
    const allergyUnack = await h.req(`/v1/sessions/${created.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'idem-allergy-unack' },
      body: JSON.stringify({
        items: [allergyItem],
        acknowledgedWarnings: [],
        triggerSource: 'tap',
      }),
    });
    expect(allergyUnack.status).toBe(422);
    expect(ProblemDetailsSchema.parse(await allergyUnack.json()).code).toBe('RX_WARNING_UNACKNOWLEDGED');

    // Verify ZERO rx_version rows persisted after all rejections, and rejection audit rows exist.
    const rxCount = await h.d1
      .prepare('SELECT COUNT(*) AS cnt FROM rx_version WHERE session_id = ?')
      .bind(created.sessionId)
      .first<{ cnt: number }>();
    expect(rxCount?.cnt).toBe(0);

    const rejectedAudits = await h.d1
      .prepare("SELECT COUNT(*) AS cnt FROM audit WHERE session_id = ? AND event = 'rx.lock_rejected'")
      .bind(created.sessionId)
      .first<{ cnt: number }>();
    expect(rejectedAudits?.cnt).toBe(8);

    // 9. Succeeds when warnings are acknowledged
    const ackedRes = await h.req(`/v1/sessions/${created.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'idem-acked' },
      body: JSON.stringify({
        items: [allergyItem, { ...allergyItem, idx: 1 }],
        acknowledgedWarnings: ['ALLERGY_CONFLICT:SYN_MED_002', 'DUPLICATE_DRUG:SYN_MED_002'],
        triggerSource: 'tap',
      }),
    });
    expect(ackedRes.status).toBe(201);

    // 10. Idempotency replay returns 200 with exact same version, no v2 created
    const replayRes = await h.req(`/v1/sessions/${created.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'idem-acked' },
      body: JSON.stringify({
        items: [allergyItem, { ...allergyItem, idx: 1 }],
        acknowledgedWarnings: ['ALLERGY_CONFLICT:SYN_MED_002', 'DUPLICATE_DRUG:SYN_MED_002'],
        triggerSource: 'tap',
      }),
    });
    expect(replayRes.status).toBe(200);
    expect(PrescriptionVersionSchema.parse(await replayRes.json()).version).toBe(1);

    // 11. Idempotency conflict when reusing key with modified payload -> 409 IDEMPOTENCY_CONFLICT
    const conflictRes = await h.req(`/v1/sessions/${created.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'idem-acked' },
      body: JSON.stringify({
        items: [validItem],
        acknowledgedWarnings: [],
        triggerSource: 'tap',
      }),
    });
    expect(conflictRes.status).toBe(409);
    expect(ProblemDetailsSchema.parse(await conflictRes.json()).code).toBe('IDEMPOTENCY_CONFLICT');

    // 12. 1g strength conversion: Sucralfate 1g * 2/day = 2000mg <= 4000mg succeeds; 1g * 2/intake * 3/day = 6000mg > 4000mg fails
    const sucralfateExceeds = await h.req(`/v1/sessions/${created.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'idem-gram-exceeds' },
      body: JSON.stringify({
        items: [
          {
            idx: 0,
            drugId: 'SYN_MED_032',
            drugName: 'Sucralfate',
            strength: '1g',
            form: 'tablet',
            dosePerIntake: 2,
            slots: ['M', 'A', 'N'],
            food: 'before',
            days: 5,
            prn: false,
            note: null,
          },
        ],
        acknowledgedWarnings: [],
        triggerSource: 'tap',
      }),
    });
    expect(sucralfateExceeds.status).toBe(422);
    expect(ProblemDetailsSchema.parse(await sucralfateExceeds.json()).code).toBe('RX_DOSE_EXCEEDS_LIMIT');

    // 12b. B-4: prn=true with non-empty slots=['M','A','N'] and dosePerIntake=3 on Paracetamol 650mg -> 5850mg > 4000mg
    const prnExceeds = await h.req(`/v1/sessions/${created.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'idem-prn-exceeds' },
      body: JSON.stringify({
        items: [
          {
            idx: 0,
            drugId: 'SYN_MED_001',
            drugName: 'Paracetamol',
            strength: '650mg',
            form: 'tablet',
            dosePerIntake: 3,
            slots: ['M', 'A', 'N'],
            food: 'after',
            days: 3,
            prn: true,
            note: null,
          },
        ],
        acknowledgedWarnings: [],
        triggerSource: 'tap',
      }),
    });
    expect(prnExceeds.status).toBe(422);
    expect(ProblemDetailsSchema.parse(await prnExceeds.json()).code).toBe('RX_DOSE_EXCEEDS_LIMIT');

    // 13. PRN item allowed without slots/days, and 2 wrong teach-back attempts -> needs_human
    const prnRes = await h.req(`/v1/sessions/${created.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'idem-prn-ok' },
      body: JSON.stringify({
        items: [
          {
            idx: 0,
            drugId: 'SYN_MED_001',
            drugName: 'Paracetamol',
            strength: '500mg',
            form: 'tablet',
            dosePerIntake: 1,
            slots: ['M'],
            food: 'after',
            days: null,
            prn: true,
            note: 'SOS for fever',
          },
        ],
        acknowledgedWarnings: [],
        triggerSource: 'tap',
      }),
    });
    expect(prnRes.status).toBe(201);

    const wrong1 = await h.req(`/v1/sessions/${created.sessionId}/teachback`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({ version: 2, itemIdx: 0, answerSlots: ['N'], answerFood: 'before' }),
    });
    expect(wrong1.status).toBe(200);
    expect(TeachbackResultSchema.parse(await wrong1.json()).outcome).toBe('retry_once');

    const wrong2 = await h.req(`/v1/sessions/${created.sessionId}/teachback`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({ version: 2, itemIdx: 0, answerSlots: ['N'], answerFood: 'before' }),
    });
    expect(wrong2.status).toBe(200);
    const tbNeedsHuman = TeachbackResultSchema.parse(await wrong2.json());
    expect(tbNeedsHuman.outcome).toBe('needs_human');
    expect(tbNeedsHuman.needsHuman).toBe(true);

    // 14. N-6: Concurrent teach-back attempt PK collision returns 409 INVALID_STATE instead of 500
    const origPrepare = h.d1.prepare.bind(h.d1);
    let injectedRace = false;
    h.d1.prepare = ((query: string) => {
      const stmt = origPrepare(query);
      if (!injectedRace && query.includes('INSERT INTO teachback')) {
        injectedRace = true;
        const origRun = stmt.run.bind(stmt);
        stmt.run = async <T = Record<string, unknown>>() => {
          // Simulate a concurrent request committing attempt=3 right before our INSERT.
          h.d1.sqlite
            .prepare(
              `INSERT INTO teachback (
                session_id, version, item_idx, drug_name, attempt, answer_slots_json, answer_food,
                pass, wrong_fields_json, confidence, outcome, feedback_mr, needs_human, at
              ) VALUES (?, ?, ?, ?, ?, '["M"]', 'after', 1, '[]', 1, 'pass', 'ok', 0, ?)`
            )
            .run(created.sessionId, 2, 0, 'Paracetamol', 3, Math.floor(Date.now() / 1000));
          return origRun<T>();
        };
      }
      return stmt;
    }) as typeof h.d1.prepare;

    const raceRes = await h.req(`/v1/sessions/${created.sessionId}/teachback`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({ version: 2, itemIdx: 0, answerSlots: ['M'], answerFood: 'after' }),
    });
    h.d1.prepare = origPrepare;
    expect(raceRes.status).toBe(409);
    expect(ProblemDetailsSchema.parse(await raceRes.json()).code).toBe('INVALID_STATE');
  });

  it('enforces consent before STT/intake, cross-clinic/cross-session isolation, auth, expiry, and upstream STT 502 handling', async () => {
    const h = createHarness();
    const puneDoc = await loginDoctor(h, 'clinic_demo_pune');
    const nagpurDoc = await loginDoctor(h, 'clinic_demo_nagpur');

    const sessA = await createSessionForDoctor(h, puneDoc.token, 'Patient A');
    const sessB = await createSessionForDoctor(h, puneDoc.token, 'Patient B');

    // Unconsented STT -> 403 CONSENT_REQUIRED
    const wavUnconsented = makeWavBody();
    const unconsentedStt = await h.req(`/v1/sessions/${sessA.sessionId}/stt?purpose=intake`, {
      method: 'POST',
      headers: {
        'Content-Type': 'audio/wav',
        'Content-Length': String(wavUnconsented.contentLength),
        'X-Session-Token': sessA.patientToken,
      },
      body: wavUnconsented.stream,
      duplex: 'half',
    } as RequestInit);
    expect(unconsentedStt.status).toBe(403);
    expect(ProblemDetailsSchema.parse(await unconsentedStt.json()).code).toBe('CONSENT_REQUIRED');

    // Unconsented intake -> 403 CONSENT_REQUIRED
    const unconsentedIntake = await h.req(`/v1/sessions/${sessA.sessionId}/intake`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Session-Token': sessA.patientToken },
      body: JSON.stringify({ transcript: 'मला ताप आहे.' }),
    });
    expect(unconsentedIntake.status).toBe(403);
    expect(ProblemDetailsSchema.parse(await unconsentedIntake.json()).code).toBe('CONSENT_REQUIRED');

    // Cross-clinic doctor access -> 403 FORBIDDEN
    const crossClinic = await h.req(`/v1/sessions/${sessA.sessionId}`, {
      headers: { Authorization: `Bearer ${nagpurDoc.token}` },
    });
    expect(crossClinic.status).toBe(403);
    expect(ProblemDetailsSchema.parse(await crossClinic.json()).code).toBe('FORBIDDEN');

    // Cross-session patient token -> 403 FORBIDDEN
    const crossSession = await h.req(`/v1/sessions/${sessA.sessionId}`, {
      headers: { 'X-Session-Token': sessB.patientToken },
    });
    expect(crossSession.status).toBe(403);
    expect(ProblemDetailsSchema.parse(await crossSession.json()).code).toBe('FORBIDDEN');

    // Wrong passcode -> 401 UNAUTHORIZED
    const badLogin = await h.req('/v1/clinics/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clinicId: 'clinic_demo_pune', passcode: 'wrong-pass' }),
    });
    expect(badLogin.status).toBe(401);
    expect(ProblemDetailsSchema.parse(await badLogin.json()).code).toBe('UNAUTHORIZED');

    // Expired doctor token -> 401 UNAUTHORIZED
    const expired = await signDoctorToken(
      { clinicId: 'clinic_demo_pune', doctorId: 'doc_demo_1', displayName: 'Dr', ttlSeconds: -5 },
      h.env.SESSION_SECRET!
    );
    const expiredDocRes = await h.req('/v1/dashboard', {
      headers: { Authorization: `Bearer ${expired.token}` },
    });
    expect(expiredDocRes.status).toBe(401);

    // Record consent on sessA, then test STT_NOT_CONFIGURED (503) when meta-muse key is missing,
    // and STT_UPSTREAM_ERROR (502) when upstream Meta Muse returns 502.
    await h.req(`/v1/sessions/${sessA.sessionId}/consent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Session-Token': sessA.patientToken },
      body: JSON.stringify({ accepted: true }),
    });
    const wavNotConf = makeWavBody();
    const sttNotConfigured = await h.req(
      `/v1/sessions/${sessA.sessionId}/stt?purpose=intake`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'audio/wav',
          'Content-Length': String(wavNotConf.contentLength),
          'X-Session-Token': sessA.patientToken,
        },
        body: wavNotConf.stream,
        duplex: 'half',
      } as RequestInit,
      { STT_PROVIDER: 'meta-muse', META_API_KEY: '' }
    );
    expect(sttNotConfigured.status).toBe(503);
    expect(ProblemDetailsSchema.parse(await sttNotConfigured.json()).code).toBe('STT_NOT_CONFIGURED');

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'upstream bad gateway' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;
    try {
      const wavUpstreamErr = makeWavBody();
      const sttFail = await h.req(
        `/v1/sessions/${sessA.sessionId}/stt?purpose=intake`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'audio/wav',
            'Content-Length': String(wavUpstreamErr.contentLength),
            'X-Session-Token': sessA.patientToken,
          },
          body: wavUpstreamErr.stream,
          duplex: 'half',
        } as RequestInit,
        { STT_PROVIDER: 'meta-muse', META_API_KEY: 'test-muse-key' }
      );
      expect(sttFail.status).toBe(502);
      expect(ProblemDetailsSchema.parse(await sttFail.json()).code).toBe('STT_UPSTREAM_ERROR');
    } finally {
      globalThis.fetch = origFetch;
    }

    // Expired session -> 410 SESSION_EXPIRED
    await h.d1
      .prepare('UPDATE session SET expires_at = ? WHERE id = ?')
      .bind(Math.floor(Date.now() / 1000) - 60, sessA.sessionId)
      .run();
    const expiredSessRes = await h.req(`/v1/sessions/${sessA.sessionId}`, {
      headers: { Authorization: `Bearer ${puneDoc.token}` },
    });
    expect(expiredSessRes.status).toBe(410);
    expect(ProblemDetailsSchema.parse(await expiredSessRes.json()).code).toBe('SESSION_EXPIRED');
  });

  it('serves dictionary and templates via KV read-through cache with ETag 304, handles 501 TTS, strict CORS, and cron purge', async () => {
    const h = createHarness();

    // Dictionary read-through populates KV + isolate cache, supports 304 Not Modified
    const dictRes = await h.req('/v1/dictionary');
    expect(dictRes.status).toBe(200);
    expect(dictRes.headers.get('cache-control')).toContain('max-age=300');
    const dictEtag = dictRes.headers.get('etag');
    expect(dictEtag).toBe('"1.0.0-synthetic"');
    const dictBody = DictionaryResponseSchema.parse(await dictRes.json());
    expect(dictBody.drugs.length).toBeGreaterThan(10);
    expect(h.kv.store.has('dict:1.0.0-synthetic')).toBe(true);

    const dict304 = await h.req('/v1/dictionary', {
      headers: { 'If-None-Match': dictEtag! },
    });
    expect(dict304.status).toBe(304);

    // Templates read-through + 304 + 404 on unsupported lang
    const tplRes = await h.req('/v1/templates/mr-IN');
    expect(tplRes.status).toBe(200);
    const tplEtag = tplRes.headers.get('etag');
    expect(tplEtag).toBe('"1.0.0-mr"');
    TemplateLibrarySchema.parse(await tplRes.json());

    const tpl304 = await h.req('/v1/templates/mr-IN', {
      headers: { 'If-None-Match': tplEtag! },
    });
    expect(tpl304.status).toBe(304);

    const tplHi = await h.req('/v1/templates/hi-IN');
    expect(tplHi.status).toBe(200);
    expect(TemplateLibrarySchema.parse(await tplHi.json()).lang).toBe('hi-IN');

    const tplEn = await h.req('/v1/templates/en-IN');
    expect(tplEn.status).toBe(200);
    expect(TemplateLibrarySchema.parse(await tplEn.json()).lang).toBe('en-IN');

    const tpl404 = await h.req('/v1/templates/fr-FR');
    expect(tpl404.status).toBe(404);
    expect(ProblemDetailsSchema.parse(await tpl404.json()).code).toBe('NOT_FOUND');

    // TTS always returns 501 NOT_INTEGRATED
    const ttsRes = await h.req('/v1/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'सकाळी आणि रात्री जेवणानंतर घ्या.' }),
    });
    expect(ttsRes.status).toBe(501);
    expect(ttsRes.headers.get('content-type')).toContain('application/problem+json');
    expect(await ttsRes.json()).toEqual(EXAMPLE_RESPONSES.ttsNotIntegrated);

    // Strict CORS allowlist + N-1 X-Mock-Utterance preflight header
    const okPreflight = await h.req('/v1/sessions/sess_x/stt', {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5173',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type, X-Session-Token, X-Mock-Utterance',
      },
    });
    expect(okPreflight.status).toBe(204);
    expect(okPreflight.headers.get('access-control-allow-headers')).toContain('X-Mock-Utterance');

    const evilCors = await h.req('/v1/health', {
      headers: { Origin: 'https://evil.example.com' },
    });
    expect(evilCors.status).toBe(403);
    expect(ProblemDetailsSchema.parse(await evilCors.json()).code).toBe('FORBIDDEN');

    // Unknown route -> 404
    const notFound = await h.req('/v1/nonexistent');
    expect(notFound.status).toBe(404);
    expect(ProblemDetailsSchema.parse(await notFound.json()).code).toBe('NOT_FOUND');

    // CSV formula injection escaping
    const doc = await loginDoctor(h);
    const formulaSess = await createSessionForDoctor(h, doc.token, '=CMD()');
    const activeSess = await createSessionForDoctor(h, doc.token, 'Active Patient');
    const csvRes = await h.req('/v1/dashboard?format=csv', {
      headers: { Authorization: `Bearer ${doc.token}` },
    });
    expect(csvRes.status).toBe(200);
    expect(await csvRes.text()).toContain("'=CMD()");

    // Cron scheduled handler purges expired sessions and emits session.closed
    const wsRes = await h.req(`/v1/sessions/${formulaSess.sessionId}/ws`, {
      headers: { Upgrade: 'websocket', Authorization: `Bearer ${doc.token}` },
    });
    const ws = attachWsCollector(wsRes);

    await h.d1
      .prepare('UPDATE session SET expires_at = ? WHERE id = ?')
      .bind(Math.floor(Date.now() / 1000) - 10, formulaSess.sessionId)
      .run();

    await workerDefault.scheduled({} as ScheduledController, h.env, {} as ExecutionContext);

    expect(await h.d1.prepare('SELECT id FROM session WHERE id = ?').bind(formulaSess.sessionId).first()).toBeNull();
    expect(await h.d1.prepare('SELECT id FROM session WHERE id = ?').bind(activeSess.sessionId).first()).not.toBeNull();
    expect(ws.events.some((e) => e.event === 'session.closed' && e.payload.reason === 'expired')).toBe(true);
  });
});

describe('v2 intake funnel, DO STT budgets, WAV validation, summary_400, and tamper guards', () => {
  it('supports refine short-skip, fidelity fallback audit, pre-delivery privacy, chip edit + translation, idempotency, 409 INTAKE_STALE, and audited /intake/original', async () => {
    const h = createHarness({
      REFINE_PROVIDER: 'mock',
      TRANSLATE_PROVIDER: 'fixture',
    });
    const doc = await loginDoctor(h);
    const sess = await createSessionForDoctor(h, doc.token, 'Granny');
    const docHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${doc.token}` };
    const patHeaders = { 'Content-Type': 'application/json', 'X-Session-Token': sess.patientToken };

    const docWsRes = await h.req(`/v1/sessions/${sess.sessionId}/ws`, {
      headers: { Upgrade: 'websocket', Authorization: `Bearer ${doc.token}` },
    });
    const docWs = attachWsCollector(docWsRes);

    await h.req(`/v1/sessions/${sess.sessionId}/consent`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({ accepted: true, consentVersion: 'v2.0-mr' }),
    });

    // 1. Short transcript (<=250 graphemes, no fixtureId) runs rules-short and hides urgent flag details
    const shortRefineRes = await h.req(`/v1/sessions/${sess.sessionId}/intake/refine`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({
        transcript: 'मला छातीत दुखतंय आणि दोन दिवसांपासून ताप आहे.',
        languageHint: 'mr',
      }),
    });
    expect(shortRefineRes.status).toBe(200);
    const shortRefineRaw = (await shortRefineRes.json()) as Record<string, unknown>;
    const shortRefine = IntakeRefineResponseSchema.parse(shortRefineRaw);
    expect(shortRefine.source).toBe('rules-short');
    expect(shortRefine.state).toBe('awaiting_confirm');
    expect(shortRefine.rev).toBe(1);
    expect(shortRefine.urgentFlagCount).toBeGreaterThanOrEqual(1);
    expect(shortRefineRaw.urgentFlags).toBeUndefined();
    expect(
      docWs.events.some(
        (e) =>
          e.event === 'intake.state' &&
          e.payload.state === 'awaiting_confirm' &&
          e.payload.message === 'patient is confirming'
      )
    ).toBe(true);

    // Pre-delivery privacy: doctor GET /intake sees brief=null while patient sees chips/cleanMr
    const docPreGet = GetIntakeResponseSchema.parse(
      await (await h.req(`/v1/sessions/${sess.sessionId}/intake`, { headers: docHeaders })).json()
    );
    expect(docPreGet.state).toBe('awaiting_confirm');
    expect(docPreGet.brief).toBeNull();
    expect(docPreGet.chips).toBeUndefined();

    const patPreGet = GetIntakeResponseSchema.parse(
      await (await h.req(`/v1/sessions/${sess.sessionId}/intake`, { headers: patHeaders })).json()
    );
    expect(patPreGet.state).toBe('awaiting_confirm');
    expect(patPreGet.brief).toBeNull();
    expect(patPreGet.chips?.length).toBeGreaterThan(0);
    expect(patPreGet.cleanMr).toBeTruthy();

    // 2. Fidelity trap fixtureId='num_lost' falls back to rules and records intake.fallback audit without raw text
    const fallbackRefineRes = await h.req(`/v1/sessions/${sess.sessionId}/intake/refine`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({
        transcript: 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.',
        languageHint: 'mr',
        fixtureId: 'num_lost',
      }),
    });
    expect(fallbackRefineRes.status).toBe(200);
    const fallbackRefine = IntakeRefineResponseSchema.parse(await fallbackRefineRes.json());
    expect(fallbackRefine.source).toBe('rules');
    expect(fallbackRefine.rev).toBe(2);

    const fallbackAudit = await h.d1
      .prepare("SELECT reason_code, meta_json FROM audit WHERE session_id = ? AND event = 'intake.fallback'")
      .bind(sess.sessionId)
      .first<{ reason_code: string | null; meta_json: string | null }>();
    expect(fallbackAudit?.reason_code).toBe('fidelity_check_failed');
    expect(fallbackAudit?.meta_json).not.toContain('डोकेदुखी');

    // 3. Stale rev on confirm -> 409 INTAKE_STALE
    const staleConfirm = await h.req(`/v1/sessions/${sess.sessionId}/intake/confirm`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({ rev: 1, decision: 'approve', edits: [] }),
    });
    expect(staleConfirm.status).toBe(409);
    expect(ProblemDetailsSchema.parse(await staleConfirm.json()).code).toBe('INTAKE_STALE');

    // 4. Confirm with edit (zero LLM call) -> delivered, badge='edited', plus translation check
    const editActions = [
      { op: 'set_duration' as const, durationText: '3 दिवस', durationDays: 3 },
      { op: 'add_symptom' as const, value: 'खोकला', kind: 'associated' as const },
    ];
    const editConfirmRes = await h.req(`/v1/sessions/${sess.sessionId}/intake/confirm`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({ rev: 2, decision: 'edit', edits: editActions }),
    });
    expect(editConfirmRes.status).toBe(200);
    const edited = IntakeConfirmResponseSchema.parse(await editConfirmRes.json());
    expect(edited.state).toBe('delivered');
    expect(edited.rev).toBe(3);
    expect(edited.brief?.badge).toBe('edited');
    expect(edited.brief?.cleanMr).toContain('खोकला');
    expect(docWs.events.some((e) => e.event === 'intake.brief')).toBe(true);
    expect(docWs.events.some((e) => e.event === 'intake.translation_ready')).toBe(true);

    // 5. Idempotent replay of exact (rev=2, decision='edit', edits) returns 200 without incrementing rev
    const replayConfirmRes = await h.req(`/v1/sessions/${sess.sessionId}/intake/confirm`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({ rev: 2, decision: 'edit', edits: editActions }),
    });
    expect(replayConfirmRes.status).toBe(200);
    expect(IntakeConfirmResponseSchema.parse(await replayConfirmRes.json()).rev).toBe(3);

    // 6. Calling /intake/refine once delivered -> 409 INVALID_STATE
    const postDeliverRefine = await h.req(`/v1/sessions/${sess.sessionId}/intake/refine`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({ transcript: 'नवीन तक्रार आहे.' }),
    });
    expect(postDeliverRefine.status).toBe(409);
    expect(ProblemDetailsSchema.parse(await postDeliverRefine.json()).code).toBe('INVALID_STATE');

    // 7. /intake/original: forbidden for patient, audited 200 for doctor
    const patOriginal = await h.req(`/v1/sessions/${sess.sessionId}/intake/original`, {
      headers: patHeaders,
    });
    expect(patOriginal.status).toBe(403);
    expect(ProblemDetailsSchema.parse(await patOriginal.json()).code).toBe('FORBIDDEN');

    const docOriginal = await h.req(`/v1/sessions/${sess.sessionId}/intake/original`, {
      headers: docHeaders,
    });
    expect(docOriginal.status).toBe(200);
    const originalBody = IntakeOriginalResponseSchema.parse(await docOriginal.json());
    expect(originalBody.transcriptRaw).toBe('मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.');
    const origAudit = await h.d1
      .prepare("SELECT actor_id FROM audit WHERE session_id = ? AND event = 'intake.original_access'")
      .bind(sess.sessionId)
      .first<{ actor_id: string | null }>();
    expect(origAudit?.actor_id).toBe(doc.doctorId);

    // 8. Rx lock produces summary400 <= 400 and persists dictationRaw
    const lockRes = await h.req(`/v1/sessions/${sess.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'v2-summary-1' },
      body: JSON.stringify({
        items: [
          {
            idx: 0,
            drugId: 'SYN_MED_001',
            drugName: 'Paracetamol',
            strength: '500mg',
            form: 'tablet',
            dosePerIntake: 1,
            slots: ['M', 'N'],
            food: 'after',
            days: 5,
            prn: false,
            note: 'For fever',
          },
          {
            idx: 1,
            drugId: 'SYN_MED_003',
            drugName: 'Azithromycin',
            strength: '500mg',
            form: 'tablet',
            dosePerIntake: 1,
            slots: ['M'],
            food: 'after',
            days: 3,
            prn: false,
            note: null,
          },
        ],
        acknowledgedWarnings: [],
        triggerSource: 'tap',
        dictationRaw: 'Tab Paracetamol 500mg 1-0-1 after food x 5d, Tab Azithromycin 500mg OD x 3d',
      }),
    });
    expect(lockRes.status).toBe(201);
    const lockedRx = PrescriptionVersionSchema.parse(await lockRes.json());
    expect(lockedRx.summary400).toBeTruthy();
    expect(lockedRx.summary400!.length).toBeLessThanOrEqual(400);
    expect(lockedRx.summarySource).toBe('deterministic');
    expect(lockedRx.dictationRaw).toContain('Paracetamol 500mg');
  });

  it('auto-delivers unconfirmed brief on reject limit (2 retries) and on confirm timeout', async () => {
    const h = createHarness({ INTAKE_CONFIRM_TIMEOUT_S: '60' });
    const doc = await loginDoctor(h);
    const docHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${doc.token}` };

    // Case A: 2 retries then 3rd reject -> RETRY_LIMIT -> delivered (badge='unconfirmed')
    const sessReject = await createSessionForDoctor(h, doc.token, 'Retry Patient');
    const patRejectHeaders = {
      'Content-Type': 'application/json',
      'X-Session-Token': sessReject.patientToken,
    };
    await h.req(`/v1/sessions/${sessReject.sessionId}/consent`, {
      method: 'POST',
      headers: patRejectHeaders,
      body: JSON.stringify({ accepted: true }),
    });

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const ref = IntakeRefineResponseSchema.parse(
        await (
          await h.req(`/v1/sessions/${sessReject.sessionId}/intake/refine`, {
            method: 'POST',
            headers: patRejectHeaders,
            body: JSON.stringify({ transcript: 'मला खोकला आहे.' }),
          })
        ).json()
      );
      const rej = IntakeConfirmResponseSchema.parse(
        await (
          await h.req(`/v1/sessions/${sessReject.sessionId}/intake/confirm`, {
            method: 'POST',
            headers: patRejectHeaders,
            body: JSON.stringify({ rev: ref.rev, decision: 'reject', edits: [] }),
          })
        ).json()
      );
      expect(rej.state).toBe('rejected');
      expect(rej.retries).toBe(attempt + 1);
      expect(rej.brief).toBeNull();
    }

    const thirdRefine = IntakeRefineResponseSchema.parse(
      await (
        await h.req(`/v1/sessions/${sessReject.sessionId}/intake/refine`, {
          method: 'POST',
          headers: patRejectHeaders,
          body: JSON.stringify({ transcript: 'मला खोकला आणि सर्दी आहे.' }),
        })
      ).json()
    );
    const thirdReject = IntakeConfirmResponseSchema.parse(
      await (
        await h.req(`/v1/sessions/${sessReject.sessionId}/intake/confirm`, {
          method: 'POST',
          headers: patRejectHeaders,
          body: JSON.stringify({ rev: thirdRefine.rev, decision: 'reject', edits: [] }),
        })
      ).json()
    );
    expect(thirdReject.state).toBe('delivered');
    expect(thirdReject.brief?.badge).toBe('unconfirmed');

    const retryAudit = await h.d1
      .prepare("SELECT reason_code FROM audit WHERE session_id = ? AND event = 'intake.timeout'")
      .bind(sessReject.sessionId)
      .first<{ reason_code: string | null }>();
    expect(retryAudit?.reason_code).toBe('RETRY_LIMIT');

    // Case B: Confirm timeout elapsed -> GET /intake auto-delivers unconfirmed + stale confirm returns 409 INTAKE_STALE
    const sessTimeout = await createSessionForDoctor(h, doc.token, 'Timeout Patient');
    const patTimeoutHeaders = {
      'Content-Type': 'application/json',
      'X-Session-Token': sessTimeout.patientToken,
    };
    const docWsRes = await h.req(`/v1/sessions/${sessTimeout.sessionId}/ws`, {
      headers: { Upgrade: 'websocket', Authorization: `Bearer ${doc.token}` },
    });
    const docWs = attachWsCollector(docWsRes);

    await h.req(`/v1/sessions/${sessTimeout.sessionId}/consent`, {
      method: 'POST',
      headers: patTimeoutHeaders,
      body: JSON.stringify({ accepted: true }),
    });
    const refTimed = IntakeRefineResponseSchema.parse(
      await (
        await h.req(`/v1/sessions/${sessTimeout.sessionId}/intake/refine`, {
          method: 'POST',
          headers: patTimeoutHeaders,
          body: JSON.stringify({ transcript: 'मला ताप आहे.' }),
        })
      ).json()
    );

    // Simulate elapsed confirm timeout in D1
    await h.d1
      .prepare('UPDATE intake SET updated_at = ? WHERE session_id = ?')
      .bind(Math.floor(Date.now() / 1000) - 120, sessTimeout.sessionId)
      .run();

    const getAfterTimeout = GetIntakeResponseSchema.parse(
      await (
        await h.req(`/v1/sessions/${sessTimeout.sessionId}/intake`, { headers: docHeaders })
      ).json()
    );
    expect(getAfterTimeout.state).toBe('delivered');
    expect(getAfterTimeout.brief?.badge).toBe('unconfirmed');
    expect(docWs.events.some((e) => e.event === 'intake.brief')).toBe(true);

    const lateConfirm = await h.req(`/v1/sessions/${sessTimeout.sessionId}/intake/confirm`, {
      method: 'POST',
      headers: patTimeoutHeaders,
      body: JSON.stringify({ rev: refTimed.rev, decision: 'approve', edits: [] }),
    });
    expect(lateConfirm.status).toBe(409);
    expect(ProblemDetailsSchema.parse(await lateConfirm.json()).code).toBe('INTAKE_STALE');
  });

  it('enforces DO STT_BUDGET_EXCEEDED, bad WAV STT_BAD_AUDIO, overlong STT_TOO_LONG, Content-Type check, and tamper guards', async () => {
    const h = createHarness({ MAX_STT_SECONDS_PER_SESSION: '1' });
    const puneDoc = await loginDoctor(h, 'clinic_demo_pune');
    const nagpurDoc = await loginDoctor(h, 'clinic_demo_nagpur');
    const sess = await createSessionForDoctor(h, puneDoc.token, 'Budget Patient');
    const otherSess = await createSessionForDoctor(h, puneDoc.token, 'Other Patient');

    await h.req(`/v1/sessions/${sess.sessionId}/consent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Session-Token': sess.patientToken },
      body: JSON.stringify({ accepted: true }),
    });

    // 1. Invalid Content-Type -> 400 VALIDATION_ERROR
    const wavBadCt = makeWavBody(0.25);
    const badCt = await h.req(`/v1/sessions/${sess.sessionId}/stt?purpose=intake`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain',
        'Content-Length': String(wavBadCt.contentLength),
        'X-Session-Token': sess.patientToken,
      },
      body: wavBadCt.stream,
      duplex: 'half',
    } as RequestInit);
    expect(badCt.status).toBe(400);
    expect(ProblemDetailsSchema.parse(await badCt.json()).code).toBe('VALIDATION_ERROR');

    // 2. Bad WAV bytes -> 400 STT_BAD_AUDIO
    const badWav = await h.req(`/v1/sessions/${sess.sessionId}/stt?purpose=intake`, {
      method: 'POST',
      headers: {
        'Content-Type': 'audio/wav',
        'Content-Length': '12',
        'X-Session-Token': sess.patientToken,
      },
      body: makeAudioStream([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]),
      duplex: 'half',
    } as RequestInit);
    expect(badWav.status).toBe(400);
    expect(ProblemDetailsSchema.parse(await badWav.json()).code).toBe('STT_BAD_AUDIO');

    // 3. Teach-back > 20s cap -> 413 STT_TOO_LONG
    const wavLongTb = makeWavBody(25);
    const tooLongTb = await h.req(`/v1/sessions/${sess.sessionId}/stt?purpose=teachback`, {
      method: 'POST',
      headers: {
        'Content-Type': 'audio/wav',
        'Content-Length': String(wavLongTb.contentLength),
        'X-Session-Token': sess.patientToken,
      },
      body: wavLongTb.stream,
      duplex: 'half',
    } as RequestInit);
    expect(tooLongTb.status).toBe(413);
    expect(ProblemDetailsSchema.parse(await tooLongTb.json()).code).toBe('STT_TOO_LONG');

    // 4. DO STT budget: 0.6s succeeds, second 0.6s exceeds 1s -> 429 STT_BUDGET_EXCEEDED
    const wavBudget1 = makeWavBody(0.6);
    const sttOk = await h.req(`/v1/sessions/${sess.sessionId}/stt?purpose=intake`, {
      method: 'POST',
      headers: {
        'Content-Type': 'audio/wav',
        'Content-Length': String(wavBudget1.contentLength),
        'X-Session-Token': sess.patientToken,
      },
      body: wavBudget1.stream,
      duplex: 'half',
    } as RequestInit);
    expect(sttOk.status).toBe(200);
    expect(SttResponseSchema.parse(await sttOk.json()).budgetRemainingSec).toBeCloseTo(0.4, 2);

    const wavBudget2 = makeWavBody(0.6);
    const sttExceeded = await h.req(`/v1/sessions/${sess.sessionId}/stt?purpose=intake`, {
      method: 'POST',
      headers: {
        'Content-Type': 'audio/wav',
        'Content-Length': String(wavBudget2.contentLength),
        'X-Session-Token': sess.patientToken,
      },
      body: wavBudget2.stream,
      duplex: 'half',
    } as RequestInit);
    expect(sttExceeded.status).toBe(429);
    expect(ProblemDetailsSchema.parse(await sttExceeded.json()).code).toBe('STT_BUDGET_EXCEEDED');

    // 5. Tamper guards: role mismatches, cross-clinic, cross-session, forged tokens
    const docTriesRefine = await h.req(`/v1/sessions/${sess.sessionId}/intake/refine`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${puneDoc.token}` },
      body: JSON.stringify({ transcript: 'मला ताप आहे.' }),
    });
    expect(docTriesRefine.status).toBe(403);
    expect(ProblemDetailsSchema.parse(await docTriesRefine.json()).code).toBe('FORBIDDEN');

    const crossClinicOriginal = await h.req(`/v1/sessions/${sess.sessionId}/intake/original`, {
      headers: { Authorization: `Bearer ${nagpurDoc.token}` },
    });
    expect(crossClinicOriginal.status).toBe(403);
    expect(ProblemDetailsSchema.parse(await crossClinicOriginal.json()).code).toBe('FORBIDDEN');

    const crossPatientRefine = await h.req(`/v1/sessions/${sess.sessionId}/intake/refine`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Session-Token': otherSess.patientToken },
      body: JSON.stringify({ transcript: 'मला ताप आहे.' }),
    });
    expect(crossPatientRefine.status).toBe(403);
    expect(ProblemDetailsSchema.parse(await crossPatientRefine.json()).code).toBe('FORBIDDEN');

    const tamperedJwt = `${puneDoc.token.slice(0, -4)}zzzz`;
    const badAuthRes = await h.req(`/v1/sessions/${sess.sessionId}`, {
      headers: { Authorization: `Bearer ${tamperedJwt}` },
    });
    expect(badAuthRes.status).toBe(401);
    expect(ProblemDetailsSchema.parse(await badAuthRes.json()).code).toBe('UNAUTHORIZED');
  });
});
