// purpose: Negative and non-negotiable invariant tests for privacy, Google-free deps, Rx safety/immutability, and provider decoupling.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  EXAMPLE_RESPONSES,
  IntakeConfirmResponseSchema,
  IntakeOriginalResponseSchema,
  IntakeRefineResponseSchema,
  PrescriptionVersionSchema,
  ProblemDetailsSchema,
} from '@vani/schema';
import { createProviders } from '../../backend/workers/api/src/providers/factory.js';
import workerEntry from '../../backend/workers/api/src/index.js';
import { sha256Hex } from '../../backend/workers/api/src/middleware/auth.js';
import {
  attachWsCollector,
  createSession,
  createWorkerHarness,
  loginDoctor,
  makeWavPayload,
  REPO_ROOT,
} from '../helpers/worker-harness.js';

function collectWorkspacePackageJsonPaths(): string[] {
  const paths: string[] = [resolve(REPO_ROOT, 'package.json')];
  for (const group of ['frontend', 'backend/packages', 'backend/workers']) {
    const groupDir = resolve(REPO_ROOT, group);
    if (!existsSync(groupDir)) continue;
    for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const pkgPath = join(groupDir, entry.name, 'package.json');
      if (existsSync(pkgPath)) paths.push(pkgPath);
    }
  }
  return paths;
}

function collectSourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === '.next' ||
      entry.name === 'dist' ||
      entry.name === '__tests__'
    ) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectSourceFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx|mts|js|mjs)$/i.test(entry.name) && !entry.name.endsWith('.test.ts')) {
      files.push(full);
    }
  }
  return files;
}

describe('Non-negotiables & negative tests', () => {
  it('contains zero Google dependencies across all workspace package.json files', () => {
    const pkgPaths = collectWorkspacePackageJsonPaths();
    expect(pkgPaths.length).toBeGreaterThanOrEqual(8);

    for (const pkgPath of pkgPaths) {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        optionalDependencies?: Record<string, string>;
        peerDependencies?: Record<string, string>;
      };
      const allDeps = [
        ...Object.keys(pkg.dependencies ?? {}),
        ...Object.keys(pkg.devDependencies ?? {}),
        ...Object.keys(pkg.optionalDependencies ?? {}),
        ...Object.keys(pkg.peerDependencies ?? {}),
      ];
      const googleDeps = allDeps.filter((name) => /google/i.test(name));
      expect(googleDeps, `Found disallowed Google dependency in ${pkgPath}`).toEqual([]);
    }
  });

  it('forbids @vani/refine and providers/refine imports in parser, templates, funnel, rx routes, teach-back, urgent-flag, summary, and safety validator', () => {
    const protectedFiles = [
      ...collectSourceFiles(resolve(REPO_ROOT, 'backend/packages/parser/src')),
      ...collectSourceFiles(resolve(REPO_ROOT, 'backend/packages/templates/src')),
      ...collectSourceFiles(resolve(REPO_ROOT, 'backend/packages/funnel/src')),
      ...collectSourceFiles(resolve(REPO_ROOT, 'backend/workers/api/src/safety')),
      resolve(REPO_ROOT, 'backend/workers/api/src/routes/rx.ts'),
    ];
    expect(protectedFiles.length).toBeGreaterThan(10);

    for (const filePath of protectedFiles) {
      const src = readFileSync(filePath, 'utf8');
      expect(src, `${filePath} must not import @vani/refine`).not.toMatch(/@vani\/refine/);
      expect(src, `${filePath} must not import providers/refine`).not.toMatch(/providers\/refine/);
      expect(src, `${filePath} must not reference RefinePort`).not.toMatch(/\bRefinePort\b/);
      expect(src, `${filePath} must not reference createRefineProvider`).not.toMatch(/createRefineProvider/);
      expect(src, `${filePath} must not reference GeminiRefine`).not.toMatch(/GeminiRefine/);
      expect(src, `${filePath} must not call generativelanguage API`).not.toMatch(
        /generativelanguage\.googleapis\.com/
      );
    }

    // Verify /teachback handler in sessions.ts never invokes providers.refine
    const sessionsSrc = readFileSync(resolve(REPO_ROOT, 'backend/workers/api/src/routes/sessions.ts'), 'utf8');
    const teachbackSectionStart = sessionsSrc.indexOf("'/sessions/:id/teachback'");
    expect(teachbackSectionStart).toBeGreaterThan(0);
    const teachbackSection = sessionsSrc.slice(teachbackSectionStart);
    expect(teachbackSection).not.toMatch(/\.refine\b/);
    expect(teachbackSection).not.toMatch(/@vani\/refine/);
    expect(teachbackSection).not.toMatch(/providers\/refine/);
  });

  it('enforces TTS_ENABLED=false -> POST /v1/tts returns 501 NOT_INTEGRATED', async () => {
    const h = createWorkerHarness({ TTS_ENABLED: 'false' });
    const res = await h.req('/v1/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'सकाळी आणि रात्री जेवणानंतर घ्या.' }),
    });
    expect(res.status).toBe(501);
    expect(res.headers.get('content-type')).toContain('application/problem+json');
    const problem = ProblemDetailsSchema.parse(await res.json());
    expect(problem.code).toBe('NOT_INTEGRATED');

    expect(() => createProviders({ TTS_ENABLED: 'true' })).toThrow(/TTS_ENABLED=true/);
  });

  it('persists zero raw audio/name/phone in D1, hashes tokens with SHA-256, and audits GET /intake/original', async () => {
    const h = createWorkerHarness({ REFINE_PROVIDER: 'mock', TRANSLATE_PROVIDER: 'fixture' });
    const doc = await loginDoctor(h);
    const sess = await createSession(h, doc.token, 'Granny');
    const patHeaders = { 'Content-Type': 'application/json', 'X-Session-Token': sess.patientToken };
    const docHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${doc.token}` };

    await h.req(`/v1/sessions/${sess.sessionId}/consent`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({ accepted: true, consentVersion: 'v2.0-mr' }),
    });

    const wav = makeWavPayload(0.5);
    const sttRes = await h.req(`/v1/sessions/${sess.sessionId}/stt?purpose=intake`, {
      method: 'POST',
      headers: {
        'Content-Type': 'audio/wav',
        'Content-Length': String(wav.contentLength),
        'X-Session-Token': sess.patientToken,
        'X-Mock-Utterance': 'intake_fever',
      },
      body: wav.stream,
      duplex: 'half',
    } as RequestInit);
    expect(sttRes.status).toBe(200);

    const refineRes = await h.req(`/v1/sessions/${sess.sessionId}/intake/refine`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({
        transcript: 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.',
        languageHint: 'mr',
        fixtureId: 'num_lost',
      }),
    });
    expect(refineRes.status).toBe(200);
    const refined = IntakeRefineResponseSchema.parse(await refineRes.json());
    expect(refined.source).toBe('rules');

    const confirmRes = await h.req(`/v1/sessions/${sess.sessionId}/intake/confirm`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({ rev: refined.rev, decision: 'approve', edits: [] }),
    });
    expect(confirmRes.status).toBe(200);
    IntakeConfirmResponseSchema.parse(await confirmRes.json());

    // Patient forbidden from /intake/original
    const patOrigRes = await h.req(`/v1/sessions/${sess.sessionId}/intake/original`, {
      headers: patHeaders,
    });
    expect(patOrigRes.status).toBe(403);
    expect(ProblemDetailsSchema.parse(await patOrigRes.json()).code).toBe('FORBIDDEN');

    // Doctor GET /intake/original succeeds and creates audit row
    const docOrigRes = await h.req(`/v1/sessions/${sess.sessionId}/intake/original`, {
      headers: docHeaders,
    });
    expect(docOrigRes.status).toBe(200);
    const orig = IntakeOriginalResponseSchema.parse(await docOrigRes.json());
    expect(orig.transcriptRaw).toBe('मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.');

    const origAuditRow = await h.d1
      .prepare("SELECT actor_role, actor_id, event FROM audit WHERE session_id = ? AND event = 'intake.original_access'")
      .bind(sess.sessionId)
      .first<{ actor_role: string; actor_id: string | null; event: string }>();
    expect(origAuditRow?.actor_role).toBe('doctor');
    expect(origAuditRow?.actor_id).toBe(doc.doctorId);

    await h.req(`/v1/sessions/${sess.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'privacy-lock-1' },
      body: JSON.stringify({
        items: [EXAMPLE_RESPONSES.rxLatest.items[0]!],
        acknowledgedWarnings: [],
        triggerSource: 'tap',
      }),
    });

    await h.req(`/v1/sessions/${sess.sessionId}/teachback`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({ version: 1, itemIdx: 0, transcript: 'सकाळी आणि रात्री जेवणानंतर.' }),
    });

    // 1. token_hash must be 64-char lowercase SHA-256 hex matching sha256Hex(patientToken)
    const sessionRow = await h.d1
      .prepare('SELECT token_hash FROM session WHERE id = ?')
      .bind(sess.sessionId)
      .first<{ token_hash: string }>();
    expect(sessionRow?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(sessionRow?.token_hash).toBe(await sha256Hex(sess.patientToken));
    expect(sessionRow?.token_hash).not.toBe(sess.patientToken);

    // 2. Schema columns must not store audio/wav/pcm/phone/patient_name
    const tables = h.d1.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as Array<{ name: string }>;
    for (const { name } of tables) {
      const cols = h.d1.sqlite.prepare(`PRAGMA table_info(${name})`).all() as Array<{ name: string }>;
      for (const col of cols) {
        expect(col.name).not.toMatch(/audio|wav|pcm|phone|mobile|patient_name/i);
      }
    }

    // 3. No table row contains raw WAV header bytes ("RIFF"/"WAVE") or plaintext patientToken
    for (const { name } of tables) {
      const rows = h.d1.sqlite.prepare(`SELECT * FROM ${name}`).all() as Array<Record<string, unknown>>;
      const serialized = JSON.stringify(rows);
      expect(serialized).not.toContain('RIFF');
      expect(serialized).not.toContain('WAVEfmt');
      expect(serialized).not.toContain(sess.patientToken);
    }
  });

  it('rejects tampered rx/lock payloads with zero partial writes + audit rows, and enforces consent & idempotency', async () => {
    const h = createWorkerHarness();
    const doc = await loginDoctor(h);
    const sess = await createSession(h, doc.token);
    const docHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${doc.token}` };
    const patHeaders = { 'Content-Type': 'application/json', 'X-Session-Token': sess.patientToken };
    const validItem = EXAMPLE_RESPONSES.rxLatest.items[0]!;

    // 403 CONSENT_REQUIRED before consent
    const wavNoConsent = makeWavPayload();
    const sttNoConsent = await h.req(`/v1/sessions/${sess.sessionId}/stt?purpose=intake`, {
      method: 'POST',
      headers: {
        'Content-Type': 'audio/wav',
        'Content-Length': String(wavNoConsent.contentLength),
        'X-Session-Token': sess.patientToken,
      },
      body: wavNoConsent.stream,
      duplex: 'half',
    } as RequestInit);
    expect(sttNoConsent.status).toBe(403);
    expect(ProblemDetailsSchema.parse(await sttNoConsent.json()).code).toBe('CONSENT_REQUIRED');

    const intakeNoConsent = await h.req(`/v1/sessions/${sess.sessionId}/intake`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({ transcript: 'मला ताप आहे.' }),
    });
    expect(intakeNoConsent.status).toBe(403);
    expect(ProblemDetailsSchema.parse(await intakeNoConsent.json()).code).toBe('CONSENT_REQUIRED');

    await h.req(`/v1/sessions/${sess.sessionId}/consent`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({ accepted: true }),
    });
    await h.req(`/v1/sessions/${sess.sessionId}/intake`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({
        transcript: 'मला Amoxicillin ची ॲलर्जी आहे.',
        answers: { duration: null, fever: 'no', allergy: 'Amoxicillin', currentMeds: null },
      }),
    });

    // Missing Idempotency-Key -> 409 IDEMPOTENCY_CONFLICT
    const noIdemRes = await h.req(`/v1/sessions/${sess.sessionId}/rx/lock`, {
      method: 'POST',
      headers: docHeaders,
      body: JSON.stringify({ items: [validItem], acknowledgedWarnings: [], triggerSource: 'tap' }),
    });
    expect(noIdemRes.status).toBe(409);
    expect(ProblemDetailsSchema.parse(await noIdemRes.json()).code).toBe('IDEMPOTENCY_CONFLICT');

    const cases: Array<{ key: string; body: Record<string, unknown>; status: number; code: string }> = [
      {
        key: 'voice',
        body: { items: [validItem], acknowledgedWarnings: [], triggerSource: 'voice' },
        status: 403,
        code: 'VOICE_LOCK_PROHIBITED',
      },
      {
        key: 'missing-field',
        body: { items: [{ ...validItem, slots: [], prn: false }], acknowledgedWarnings: [], triggerSource: 'tap' },
        status: 422,
        code: 'RX_MISSING_FIELD',
      },
      {
        key: 'unknown-drug',
        body: { items: [{ ...validItem, drugId: 'SYN_FAKE_DRUG' }], acknowledgedWarnings: [], triggerSource: 'tap' },
        status: 422,
        code: 'RX_UNKNOWN_DRUG',
      },
      {
        key: 'invalid-strength',
        body: { items: [{ ...validItem, strength: '1234mg' }], acknowledgedWarnings: [], triggerSource: 'tap' },
        status: 422,
        code: 'RX_INVALID_STRENGTH',
      },
      {
        key: 'dose-exceeds',
        body: {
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
        },
        status: 422,
        code: 'RX_DOSE_EXCEEDS_LIMIT',
      },
      {
        key: 'warning-dup',
        body: { items: [validItem, { ...validItem, idx: 1 }], acknowledgedWarnings: [], triggerSource: 'tap' },
        status: 422,
        code: 'RX_WARNING_UNACKNOWLEDGED',
      },
      {
        key: 'warning-allergy',
        body: {
          items: [
            {
              idx: 0,
              drugId: 'SYN_MED_002',
              drugName: 'Amoxicillin',
              strength: '500mg',
              form: 'capsule',
              dosePerIntake: 1,
              slots: ['M', 'N'],
              food: 'after',
              days: 5,
              prn: false,
              note: null,
            },
          ],
          acknowledgedWarnings: [],
          triggerSource: 'tap',
        },
        status: 422,
        code: 'RX_WARNING_UNACKNOWLEDGED',
      },
    ];

    for (const tc of cases) {
      const res = await h.req(`/v1/sessions/${sess.sessionId}/rx/lock`, {
        method: 'POST',
        headers: { ...docHeaders, 'Idempotency-Key': `neg-${tc.key}` },
        body: JSON.stringify(tc.body),
      });
      expect(res.status, `case ${tc.key}`).toBe(tc.status);
      const err = ProblemDetailsSchema.parse(await res.json());
      expect(err.code, `case ${tc.key}`).toBe(tc.code);
    }

    const countRow = await h.d1
      .prepare('SELECT COUNT(*) AS cnt FROM rx_version WHERE session_id = ?')
      .bind(sess.sessionId)
      .first<{ cnt: number }>();
    expect(countRow?.cnt).toBe(0);

    const itemCountRow = await h.d1
      .prepare('SELECT COUNT(*) AS cnt FROM rx_item WHERE session_id = ?')
      .bind(sess.sessionId)
      .first<{ cnt: number }>();
    expect(itemCountRow?.cnt).toBe(0);

    const rejectAuditRow = await h.d1
      .prepare("SELECT COUNT(*) AS cnt FROM audit WHERE session_id = ? AND event = 'rx.lock_rejected'")
      .bind(sess.sessionId)
      .first<{ cnt: number }>();
    expect(rejectAuditRow?.cnt).toBe(cases.length);

    // Lock v1 and verify reusing same Idempotency-Key with different payload -> 409 IDEMPOTENCY_CONFLICT
    const lockOk = await h.req(`/v1/sessions/${sess.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'neg-idem-reuse' },
      body: JSON.stringify({ items: [validItem], acknowledgedWarnings: [], triggerSource: 'tap' }),
    });
    expect(lockOk.status).toBe(201);

    const conflictRes = await h.req(`/v1/sessions/${sess.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'neg-idem-reuse' },
      body: JSON.stringify({ items: [{ ...validItem, days: 7 }], acknowledgedWarnings: [], triggerSource: 'tap' }),
    });
    expect(conflictRes.status).toBe(409);
    expect(ProblemDetailsSchema.parse(await conflictRes.json()).code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('B-4 regression: rejects prn=true Paracetamol 650mg with slots [M, A, N] and dosePerIntake=3 as 422 RX_DOSE_EXCEEDS_LIMIT', async () => {
    const h = createWorkerHarness();
    const doc = await loginDoctor(h);
    const sess = await createSession(h, doc.token);
    const docHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${doc.token}` };

    const res = await h.req(`/v1/sessions/${sess.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'b4-prn-dose-exceeds' },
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
            days: null,
            prn: true,
            note: 'SOS fever',
          },
        ],
        acknowledgedWarnings: [],
        triggerSource: 'tap',
      }),
    });

    expect(res.status).toBe(422);
    const problem = ProblemDetailsSchema.parse(await res.json());
    expect(problem.code).toBe('RX_DOSE_EXCEEDS_LIMIT');
  });

  it('enforces locked Rx immutability across amendments and SQLite update triggers', async () => {
    const h = createWorkerHarness();
    const doc = await loginDoctor(h);
    const sess = await createSession(h, doc.token);
    const docHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${doc.token}` };
    const baseItem = EXAMPLE_RESPONSES.rxLatest.items[0]!;

    const v1Res = await h.req(`/v1/sessions/${sess.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'imm-v1' },
      body: JSON.stringify({ items: [baseItem], acknowledgedWarnings: [], triggerSource: 'tap' }),
    });
    expect(v1Res.status).toBe(201);
    const v1 = PrescriptionVersionSchema.parse(await v1Res.json());

    const v1RowBefore = await h.d1
      .prepare('SELECT * FROM rx_version WHERE session_id = ? AND version = 1')
      .bind(sess.sessionId)
      .first<Record<string, unknown>>();
    const v1ItemBefore = await h.d1
      .prepare('SELECT * FROM rx_item WHERE session_id = ? AND version = 1 AND idx = 0')
      .bind(sess.sessionId)
      .first<Record<string, unknown>>();

    // Amend to v2
    const v2Res = await h.req(`/v1/sessions/${sess.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'imm-v2' },
      body: JSON.stringify({
        items: [{ ...baseItem, strength: '650mg', days: 3 }],
        acknowledgedWarnings: [],
        triggerSource: 'ctrl_enter',
        amendmentReason: 'Changed strength to 650mg',
      }),
    });
    expect(v2Res.status).toBe(201);
    const v2 = PrescriptionVersionSchema.parse(await v2Res.json());
    expect(v2.version).toBe(v1.version + 1);

    const v1RowAfter = await h.d1
      .prepare('SELECT * FROM rx_version WHERE session_id = ? AND version = 1')
      .bind(sess.sessionId)
      .first<Record<string, unknown>>();
    const v1ItemAfter = await h.d1
      .prepare('SELECT * FROM rx_item WHERE session_id = ? AND version = 1 AND idx = 0')
      .bind(sess.sessionId)
      .first<Record<string, unknown>>();

    expect(v1RowAfter).toEqual(v1RowBefore);
    expect(v1ItemAfter).toEqual(v1ItemBefore);
    expect(v1ItemAfter?.strength).toBe('500mg');
    expect(v1ItemAfter?.days).toBe(5);

    // SQLite triggers block direct UPDATE on locked rx_version / rx_item
    expect(() =>
      h.d1.sqlite
        .prepare('UPDATE rx_version SET amendment_reason = ? WHERE session_id = ? AND version = 1')
        .run('tampered', sess.sessionId)
    ).toThrow(/immutable/i);
    expect(() =>
      h.d1.sqlite
        .prepare('UPDATE rx_item SET strength = ? WHERE session_id = ? AND version = 1 AND idx = 0')
        .run('650mg', sess.sessionId)
    ).toThrow(/immutable/i);
  });

  it('keeps route files decoupled from concrete STT/Refine/Translate/TTS providers across env switches', async () => {
    const routesDir = resolve(REPO_ROOT, 'backend/workers/api/src/routes');
    const routeFiles = readdirSync(routesDir).filter((f) => f.endsWith('.ts'));
    expect(routeFiles.length).toBeGreaterThan(0);

    const forbiddenIdentifiers = [
      /MetaMuseStt/,
      /MockStt/,
      /NullTts/,
      /ChirpHdTts/,
      /PassthroughTranslate/,
      /PendingTranslate/,
      /FixtureTranslate/,
      /GoogleTranslate/,
      /GeminiRefine/,
      /RulesRefineAdapter/,
      /MockRefineAdapter/,
      /@vani\/refine/,
      /providers\/(?:stt|refine|translate|tts)\//,
      /(?:switch\s*\([^)]*(?:STT|REFINE|TRANSLATE)_PROVIDER|(?:STT|REFINE|TRANSLATE)_PROVIDER\s*===|['"]meta-muse['"]|['"]gemini['"])/,
    ];

    for (const file of routeFiles) {
      const src = readFileSync(join(routesDir, file), 'utf8');
      for (const pattern of forbiddenIdentifiers) {
        expect(src, `${file} matched forbidden provider coupling ${pattern}`).not.toMatch(pattern);
      }
    }

    // Verify switching STT_PROVIDER, REFINE_PROVIDER, and TRANSLATE_PROVIDER via env works with zero route edits
    const h = createWorkerHarness();
    const doc = await loginDoctor(h);
    const sess = await createSession(h, doc.token);
    const patHeaders = { 'Content-Type': 'application/json', 'X-Session-Token': sess.patientToken };
    await h.req(`/v1/sessions/${sess.sessionId}/consent`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({ accepted: true }),
    });

    const w1 = makeWavPayload();
    const mockRes = await h.req(
      `/v1/sessions/${sess.sessionId}/stt?purpose=intake`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'audio/wav',
          'Content-Length': String(w1.contentLength),
          'X-Session-Token': sess.patientToken,
        },
        body: w1.stream,
        duplex: 'half',
      } as RequestInit,
      { STT_PROVIDER: 'mock' }
    );
    expect(mockRes.status).toBe(200);
    expect(((await mockRes.json()) as { provider: string }).provider).toBe('mock');

    const w2 = makeWavPayload();
    const metaFailRes = await h.req(
      `/v1/sessions/${sess.sessionId}/stt?purpose=intake`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'audio/wav',
          'Content-Length': String(w2.contentLength),
          'X-Session-Token': sess.patientToken,
        },
        body: w2.stream,
        duplex: 'half',
      } as RequestInit,
      { STT_PROVIDER: 'meta-muse', META_API_KEY: '' }
    );
    expect(metaFailRes.status).toBe(503);
    expect(ProblemDetailsSchema.parse(await metaFailRes.json()).code).toBe('STT_NOT_CONFIGURED');

    // Switch REFINE_PROVIDER=mock -> rules fallback, and REFINE_PROVIDER=rules
    const refMock = await h.req(
      `/v1/sessions/${sess.sessionId}/intake/refine`,
      {
        method: 'POST',
        headers: patHeaders,
        body: JSON.stringify({
          transcript: 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.',
          fixtureId: 'num_lost',
        }),
      },
      { REFINE_PROVIDER: 'mock' }
    );
    expect(refMock.status).toBe(200);
    const refBody = IntakeRefineResponseSchema.parse(await refMock.json());
    expect(refBody.source).toBe('rules');

    // Switch TRANSLATE_PROVIDER=pending vs fixture without changing route code
    const confFixture = await h.req(
      `/v1/sessions/${sess.sessionId}/intake/confirm`,
      {
        method: 'POST',
        headers: patHeaders,
        body: JSON.stringify({ rev: refBody.rev, decision: 'approve', edits: [] }),
      },
      { TRANSLATE_PROVIDER: 'fixture' }
    );
    expect(confFixture.status).toBe(200);
    expect(IntakeConfirmResponseSchema.parse(await confFixture.json()).translateStatus).toBe('ready');

    const sessPending = await createSession(h, doc.token, 'Pending Pat');
    const patPendingHeaders = {
      'Content-Type': 'application/json',
      'X-Session-Token': sessPending.patientToken,
    };
    await h.req(`/v1/sessions/${sessPending.sessionId}/consent`, {
      method: 'POST',
      headers: patPendingHeaders,
      body: JSON.stringify({ accepted: true }),
    });
    const refRules = IntakeRefineResponseSchema.parse(
      await (
        await h.req(
          `/v1/sessions/${sessPending.sessionId}/intake/refine`,
          {
            method: 'POST',
            headers: patPendingHeaders,
            body: JSON.stringify({ transcript: 'मला दोन दिवसांपासून ताप आहे.' }),
          },
          { REFINE_PROVIDER: 'rules' }
        )
      ).json()
    );
    const confPending = await h.req(
      `/v1/sessions/${sessPending.sessionId}/intake/confirm`,
      {
        method: 'POST',
        headers: patPendingHeaders,
        body: JSON.stringify({ rev: refRules.rev, decision: 'approve', edits: [] }),
      },
      { TRANSLATE_PROVIDER: 'pending' }
    );
    expect(confPending.status).toBe(200);
    expect(IntakeConfirmResponseSchema.parse(await confPending.json()).translateStatus).toBe('pending');
  });

  it('ensures every command cited in docs/POST_BUILD_RUNBOOK.md exists in root package.json', () => {
    const runbook = readFileSync(resolve(REPO_ROOT, 'docs/POST_BUILD_RUNBOOK.md'), 'utf8');
    const rootPkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const scripts = rootPkg.scripts ?? {};
    const devDeps = rootPkg.devDependencies ?? {};

    // Check every `pnpm <script>` and `pnpm exec <bin>` referenced in runbook
    const scriptMatches = Array.from(runbook.matchAll(/\bpnpm\s+([a-zA-Z0-9:_-]+)\b/g)).map(
      (m) => m[1]!
    );
    for (const cmd of scriptMatches) {
      if (cmd === 'exec') continue;
      expect(scripts[cmd], `Missing root script "${cmd}" cited in POST_BUILD_RUNBOOK.md`).toBeTruthy();
    }

    const execMatches = Array.from(runbook.matchAll(/\bpnpm\s+exec\s+([a-zA-Z0-9_.-]+)\b/g)).map(
      (m) => m[1]!
    );
    for (const bin of execMatches) {
      expect(devDeps[bin], `Missing root devDependency "${bin}" cited in POST_BUILD_RUNBOOK.md`).toBeTruthy();
    }

    // Explicitly verify core verification & post-build scripts exist and resolve to real files
    for (const requiredScript of [
      'live:muse',
      'live:gemini',
      'fixtures:wav',
      'eval:refine',
      'e2e:demo',
      'size:check',
      'contract:check',
      'test:e2e:ui',
    ]) {
      expect(scripts[requiredScript], `Missing required script ${requiredScript}`).toBeTruthy();
    }
    expect(devDeps.wrangler).toBeTruthy();
    expect(existsSync(resolve(REPO_ROOT, 'scripts/live-muse.ts'))).toBe(true);
    expect(existsSync(resolve(REPO_ROOT, 'scripts/live-gemini.ts'))).toBe(true);
    expect(existsSync(resolve(REPO_ROOT, 'scripts/gen-wav-fixtures.ts'))).toBe(true);
    expect(existsSync(resolve(REPO_ROOT, 'scripts/eval-refine.ts'))).toBe(true);
  });

  it('enforces zero partial writes on missing duration, wrong tokens, stale intake rev, unconsented STT, bad WAV fixtures, and idempotency mismatch', async () => {
    const h = createWorkerHarness({ REFINE_PROVIDER: 'rules', TRANSLATE_PROVIDER: 'pending' });
    const doc = await loginDoctor(h);
    const sess1 = await createSession(h, doc.token, 'SeededErrorPat1');
    const sess2 = await createSession(h, doc.token, 'SeededErrorPat2');
    const docHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${doc.token}` };
    const pat1Headers = { 'Content-Type': 'application/json', 'X-Session-Token': sess1.patientToken };
    const validItem = EXAMPLE_RESPONSES.rxLatest.items[0]!;

    // 1. Unconsented STT -> 403 CONSENT_REQUIRED & stt_seconds_used stays 0
    const wUnconsented = makeWavPayload(0.25);
    const unconsentedRes = await h.req(`/v1/sessions/${sess1.sessionId}/stt?purpose=intake`, {
      method: 'POST',
      headers: {
        'Content-Type': 'audio/wav',
        'Content-Length': String(wUnconsented.contentLength),
        'X-Session-Token': sess1.patientToken,
      },
      body: wUnconsented.stream,
      duplex: 'half',
    } as RequestInit);
    expect(unconsentedRes.status).toBe(403);
    expect(ProblemDetailsSchema.parse(await unconsentedRes.json()).code).toBe('CONSENT_REQUIRED');
    const sttUsedBefore = await h.d1
      .prepare('SELECT stt_seconds_used FROM session WHERE id = ?')
      .bind(sess1.sessionId)
      .first<{ stt_seconds_used: number }>();
    expect(sttUsedBefore?.stt_seconds_used).toBe(0);

    // 2. Wrong tokens -> 401 UNAUTHORIZED & cross-session patient token -> 403 FORBIDDEN (no partial writes)
    const wrongDocRes = await h.req(`/v1/sessions/${sess1.sessionId}/rx/lock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer invalid.doctor.token',
        'Idempotency-Key': 'wrong-doc-tok',
      },
      body: JSON.stringify({ items: [validItem], acknowledgedWarnings: [], triggerSource: 'tap' }),
    });
    expect(wrongDocRes.status).toBe(401);
    expect(ProblemDetailsSchema.parse(await wrongDocRes.json()).code).toBe('UNAUTHORIZED');

    const missingPatRes = await h.req(`/v1/sessions/${sess1.sessionId}/intake/refine`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript: 'मला ताप आहे.' }),
    });
    expect(missingPatRes.status).toBe(401);
    expect(ProblemDetailsSchema.parse(await missingPatRes.json()).code).toBe('UNAUTHORIZED');

    const wrongPatRes = await h.req(`/v1/sessions/${sess1.sessionId}/intake/refine`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Session-Token': 'pat_totally_wrong_token' },
      body: JSON.stringify({ transcript: 'मला ताप आहे.' }),
    });
    expect(wrongPatRes.status).toBe(403);
    expect(ProblemDetailsSchema.parse(await wrongPatRes.json()).code).toBe('FORBIDDEN');

    const crossPatRes = await h.req(`/v1/sessions/${sess1.sessionId}/intake/refine`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Session-Token': sess2.patientToken },
      body: JSON.stringify({ transcript: 'मला ताप आहे.' }),
    });
    expect(crossPatRes.status).toBe(403);
    expect(ProblemDetailsSchema.parse(await crossPatRes.json()).code).toBe('FORBIDDEN');

    const intakeCountAfterBadAuth = await h.d1
      .prepare('SELECT COUNT(*) AS cnt FROM intake WHERE session_id = ?')
      .bind(sess1.sessionId)
      .first<{ cnt: number }>();
    expect(intakeCountAfterBadAuth?.cnt).toBe(0);

    // Consent for sess1
    await h.req(`/v1/sessions/${sess1.sessionId}/consent`, {
      method: 'POST',
      headers: pat1Headers,
      body: JSON.stringify({ accepted: true, consentVersion: 'v2.0-mr' }),
    });

    // 3. Bad WAV fixtures (lying-header.wav, truncated-header.wav) -> 400 STT_BAD_AUDIO & zero stt_seconds_used change
    for (const wavName of ['lying-header.wav', 'truncated-header.wav'] as const) {
      const badWav = readFileSync(resolve(REPO_ROOT, 'tests/fixtures/wav', wavName));
      const badWavRes = await h.req(`/v1/sessions/${sess1.sessionId}/stt?purpose=intake`, {
        method: 'POST',
        headers: {
          'Content-Type': 'audio/wav',
          'Content-Length': String(badWav.byteLength),
          'X-Session-Token': sess1.patientToken,
        },
        body: new Uint8Array(badWav),
      });
      expect(badWavRes.status, wavName).toBe(400);
      expect(ProblemDetailsSchema.parse(await badWavRes.json()).code).toBe('STT_BAD_AUDIO');
    }
    const sttUsedAfterBadWav = await h.d1
      .prepare('SELECT stt_seconds_used FROM session WHERE id = ?')
      .bind(sess1.sessionId)
      .first<{ stt_seconds_used: number }>();
    expect(sttUsedAfterBadWav?.stt_seconds_used).toBe(0);

    // 4. Stale intake rev -> 409 INTAKE_STALE & intake rev/state unchanged
    const ref1 = IntakeRefineResponseSchema.parse(
      await (
        await h.req(`/v1/sessions/${sess1.sessionId}/intake/refine`, {
          method: 'POST',
          headers: pat1Headers,
          body: JSON.stringify({ transcript: 'मला दोन दिवसांपासून ताप आहे.' }),
        })
      ).json()
    );
    const ref2 = IntakeRefineResponseSchema.parse(
      await (
        await h.req(`/v1/sessions/${sess1.sessionId}/intake/refine`, {
          method: 'POST',
          headers: pat1Headers,
          body: JSON.stringify({ transcript: 'मला दोन दिवसांपासून ताप आणि खोकला आहे.' }),
        })
      ).json()
    );
    const staleRes = await h.req(`/v1/sessions/${sess1.sessionId}/intake/confirm`, {
      method: 'POST',
      headers: pat1Headers,
      body: JSON.stringify({ rev: ref1.rev, decision: 'approve', edits: [] }),
    });
    expect(staleRes.status).toBe(409);
    expect(ProblemDetailsSchema.parse(await staleRes.json()).code).toBe('INTAKE_STALE');
    const intakeRowAfterStale = await h.d1
      .prepare('SELECT rev, state FROM intake WHERE session_id = ?')
      .bind(sess1.sessionId)
      .first<{ rev: number; state: string }>();
    expect(intakeRowAfterStale?.rev).toBe(ref2.rev);
    expect(intakeRowAfterStale?.state).toBe('awaiting_confirm');

    // 5. Missing duration (days: null, prn: false) -> 422 RX_MISSING_FIELD + audit row + 0 partial rx writes
    const missingDurRes = await h.req(`/v1/sessions/${sess1.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'missing-duration-key' },
      body: JSON.stringify({
        items: [{ ...validItem, days: null, prn: false }],
        acknowledgedWarnings: [],
        triggerSource: 'tap',
      }),
    });
    expect(missingDurRes.status).toBe(422);
    expect(ProblemDetailsSchema.parse(await missingDurRes.json()).code).toBe('RX_MISSING_FIELD');
    const rxBeforeLock = await h.d1
      .prepare('SELECT COUNT(*) AS cnt FROM rx_version WHERE session_id = ?')
      .bind(sess1.sessionId)
      .first<{ cnt: number }>();
    expect(rxBeforeLock?.cnt).toBe(0);
    const missingDurAudit = await h.d1
      .prepare("SELECT reason_code FROM audit WHERE session_id = ? AND event = 'rx.lock_rejected'")
      .bind(sess1.sessionId)
      .first<{ reason_code: string | null }>();
    expect(missingDurAudit?.reason_code).toBe('RX_MISSING_FIELD');

    // 6. Valid lock + replayed Idempotency-Key with mismatching payload -> 409 IDEMPOTENCY_CONFLICT & count stays 1
    const lockOk = await h.req(`/v1/sessions/${sess1.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'idem-strict-1' },
      body: JSON.stringify({ items: [validItem], acknowledgedWarnings: [], triggerSource: 'tap' }),
    });
    expect(lockOk.status).toBe(201);

    const idemMismatch = await h.req(`/v1/sessions/${sess1.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'idem-strict-1' },
      body: JSON.stringify({ items: [{ ...validItem, days: 7 }], acknowledgedWarnings: [], triggerSource: 'tap' }),
    });
    expect(idemMismatch.status).toBe(409);
    expect(ProblemDetailsSchema.parse(await idemMismatch.json()).code).toBe('IDEMPOTENCY_CONFLICT');
    const rxCountAfterConflict = await h.d1
      .prepare('SELECT COUNT(*) AS cnt FROM rx_version WHERE session_id = ?')
      .bind(sess1.sessionId)
      .first<{ cnt: number }>();
    const rxItemCountAfterConflict = await h.d1
      .prepare('SELECT COUNT(*) AS cnt FROM rx_item WHERE session_id = ?')
      .bind(sess1.sessionId)
      .first<{ cnt: number }>();
    expect(rxCountAfterConflict?.cnt).toBe(1);
    expect(rxItemCountAfterConflict?.cnt).toBe(1);
  });

  it('enforces privacy across migration DDL, runtime console logs, and cron retention purge of child tables', async () => {
    // 1. Scan migrations/*.sql for disallowed audio/name/phone columns
    const migrationsDir = resolve(REPO_ROOT, 'backend/migrations');
    for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql'))) {
      const sql = readFileSync(join(migrationsDir, file), 'utf8');
      expect(sql, `${file} must not declare audio/wav/pcm/phone/patient_name columns`).not.toMatch(
        /\b(?:audio|wav|pcm|phone|mobile|patient_name)\b/i
      );
    }

    // 2. Spy on console logs across full session lifecycle + error paths -> zero transcript/audio/secret leaks
    const loggedLines: string[] = [];
    const spies = [
      vi.spyOn(console, 'log').mockImplementation((...args) => loggedLines.push(args.map(String).join(' '))),
      vi.spyOn(console, 'info').mockImplementation((...args) => loggedLines.push(args.map(String).join(' '))),
      vi.spyOn(console, 'warn').mockImplementation((...args) => loggedLines.push(args.map(String).join(' '))),
      vi.spyOn(console, 'error').mockImplementation((...args) => loggedLines.push(args.map(String).join(' '))),
    ];

    try {
      const h = createWorkerHarness({ REFINE_PROVIDER: 'rules', TRANSLATE_PROVIDER: 'pending' });
      const doc = await loginDoctor(h);
      const sess = await createSession(h, doc.token, 'PrivacyPurgeTest');
      const docHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${doc.token}` };
      const patHeaders = { 'Content-Type': 'application/json', 'X-Session-Token': sess.patientToken };
      const sentinelTranscript = 'SECRET_TRANSCRIPT_SENTINEL_दोन_दिवसांपासून_ताप';

      // Connect WS to verify session.closed on cron purge
      const wsRes = await h.req(`/v1/sessions/${sess.sessionId}/ws`, {
        headers: { Upgrade: 'websocket', Authorization: `Bearer ${doc.token}` },
      });
      const wsCollector = attachWsCollector(wsRes);

      await h.req(`/v1/sessions/${sess.sessionId}/consent`, {
        method: 'POST',
        headers: patHeaders,
        body: JSON.stringify({ accepted: true, consentVersion: 'v2.0-mr' }),
      });

      const wav = makeWavPayload(0.25);
      await h.req(`/v1/sessions/${sess.sessionId}/stt?purpose=intake`, {
        method: 'POST',
        headers: {
          'Content-Type': 'audio/wav',
          'Content-Length': String(wav.contentLength),
          'X-Session-Token': sess.patientToken,
        },
        body: wav.stream,
        duplex: 'half',
      } as RequestInit);

      const ref = IntakeRefineResponseSchema.parse(
        await (
          await h.req(`/v1/sessions/${sess.sessionId}/intake/refine`, {
            method: 'POST',
            headers: patHeaders,
            body: JSON.stringify({ transcript: sentinelTranscript }),
          })
        ).json()
      );
      await h.req(`/v1/sessions/${sess.sessionId}/intake/confirm`, {
        method: 'POST',
        headers: patHeaders,
        body: JSON.stringify({ rev: ref.rev, decision: 'approve', edits: [] }),
      });
      await h.req(`/v1/sessions/${sess.sessionId}/intake/original`, { headers: docHeaders });

      await h.req(`/v1/sessions/${sess.sessionId}/rx/lock`, {
        method: 'POST',
        headers: { ...docHeaders, 'Idempotency-Key': 'purge-lock-1' },
        body: JSON.stringify({
          items: [EXAMPLE_RESPONSES.rxLatest.items[0]!],
          acknowledgedWarnings: [],
          triggerSource: 'tap',
        }),
      });

      await h.req(`/v1/sessions/${sess.sessionId}/teachback`, {
        method: 'POST',
        headers: patHeaders,
        body: JSON.stringify({ version: 1, itemIdx: 0, transcript: 'सकाळी आणि रात्री जेवणानंतर.' }),
      });

      // Trigger error path too
      await h.req(`/v1/sessions/${sess.sessionId}/rx/lock`, {
        method: 'POST',
        headers: { ...docHeaders, 'Idempotency-Key': 'purge-err-1' },
        body: JSON.stringify({
          items: [{ ...EXAMPLE_RESPONSES.rxLatest.items[0]!, drugId: 'SYN_UNKNOWN_999' }],
          acknowledgedWarnings: [],
          triggerSource: 'tap',
        }),
      });

      const allLogs = loggedLines.join('\n');
      expect(allLogs).not.toContain('SECRET_TRANSCRIPT_SENTINEL');
      expect(allLogs).not.toContain('दोन_दिवसांपासून_ताप');
      expect(allLogs).not.toContain(sess.patientToken);
      expect(allLogs).not.toContain('RIFF');

      // 3. Expire session and run scheduled() cron retention purge -> removes all children + emits session.closed
      await h.d1
        .prepare('UPDATE session SET expires_at = ? WHERE id = ?')
        .bind(Math.floor(Date.now() / 1000) - 60, sess.sessionId)
        .run();

      await workerEntry.scheduled(
        {} as unknown as Parameters<typeof workerEntry.scheduled>[0],
        h.env,
        {} as unknown as Parameters<typeof workerEntry.scheduled>[2]
      );

      for (const table of ['session', 'intake', 'rx_version', 'rx_item', 'teachback', 'audit'] as const) {
        const col = table === 'session' ? 'id' : 'session_id';
        const row = await h.d1
          .prepare(`SELECT COUNT(*) AS cnt FROM ${table} WHERE ${col} = ?`)
          .bind(sess.sessionId)
          .first<{ cnt: number }>();
        expect(row?.cnt, `Table ${table} still has child rows for purged session`).toBe(0);
      }

      const purgedAudit = await h.d1
        .prepare("SELECT meta_json FROM audit WHERE event = 'session.purged'")
        .first<{ meta_json: string }>();
      expect(purgedAudit).toBeTruthy();
      expect(JSON.parse(purgedAudit!.meta_json).purgedSessions).toBe(1);

      expect(
        wsCollector.events.some(
          (evt) => evt.event === 'session.closed' && evt.payload.reason === 'expired'
        )
      ).toBe(true);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});
