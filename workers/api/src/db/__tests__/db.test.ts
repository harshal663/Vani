// purpose: Integration tests for D1 migrations, seed data, VaniDbRepo CRUD, Rx idempotency/immutability, and retention purge using node:sqlite.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { VaniDbRepo } from '../repo.js';
import type { D1DatabaseLike, D1PreparedStatementLike, D1ResultLike } from '../types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = resolve(__dirname, '../../../../../migrations');

class NodeSqliteD1Shim implements D1DatabaseLike {
  readonly sqlite: DatabaseSync;

  constructor() {
    this.sqlite = new DatabaseSync(':memory:');
    this.sqlite.exec('PRAGMA foreign_keys = ON;');
  }

  prepare(query: string): D1PreparedStatementLike {
    const sqlite = this.sqlite;
    const boundArgs: unknown[] = [];

    const stmtObj: D1PreparedStatementLike & { __query: string; __args: unknown[] } = {
      __query: query,
      __args: boundArgs,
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

function setupTestDb(): { d1: NodeSqliteD1Shim; repo: VaniDbRepo; sqlInit: string; sqlSeed: string } {
  const d1 = new NodeSqliteD1Shim();
  const sqlInit = readFileSync(resolve(MIGRATIONS_DIR, '0001_init.sql'), 'utf8');
  const sqlSeed = readFileSync(resolve(MIGRATIONS_DIR, '0002_seed.sql'), 'utf8');
  d1.sqlite.exec(sqlInit);
  d1.sqlite.exec(sqlSeed);
  return { d1, repo: new VaniDbRepo(d1), sqlInit, sqlSeed };
}

describe('Vani D1 migrations and VaniDbRepo', () => {
  it('applies 0001_init.sql and 0002_seed.sql twice idempotently', async () => {
    const { d1, repo, sqlInit, sqlSeed } = setupTestDb();

    // Second application must succeed cleanly without duplicating rows.
    d1.sqlite.exec(sqlInit);
    d1.sqlite.exec(sqlSeed);

    const pune = await repo.getClinicById('clinic_demo_pune');
    const nagpur = await repo.getClinicById('clinic_demo_nagpur');
    expect(pune?.name).toBe('Vani Demo Clinic - Pune');
    expect(nagpur?.name).toBe('Vani Demo Clinic - Nagpur');

    const doc1 = await repo.resolveDoctorForClinic('clinic_demo_pune');
    const doc2 = await repo.resolveDoctorForClinic('clinic_demo_nagpur', 'doc_demo_2');
    expect(doc1?.id).toBe('doc_demo_1');
    expect(doc1?.displayName).toBe('Dr. Sneha Kulkarni');
    expect(doc2?.id).toBe('doc_demo_2');

    const versions = await d1
      .prepare('SELECT version, name FROM schema_version ORDER BY version ASC')
      .all<{ version: number; name: string }>();
    expect(versions.results).toEqual([
      { version: 1, name: '0001_init' },
      { version: 2, name: '0002_seed' },
    ]);

    // Ensure zero audio or PII columns exist in schema.
    const tables = d1.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as Array<{ name: string }>;
    for (const { name } of tables) {
      const cols = d1.sqlite.prepare(`PRAGMA table_info(${name})`).all() as Array<{ name: string }>;
      for (const col of cols) {
        expect(col.name).not.toMatch(/audio|wav|pcm|phone|mobile|patient_name/i);
      }
    }
  });

  it('supports hi-IN/en-IN sessions, intake funnel optimistic rev checks, raw-transcript audit, and rx summary_400', async () => {
    const { d1, repo } = setupTestDb();
    const now = 1796000000;

    const hiSession = await repo.createSession({
      sessionId: 'sess_hi_001',
      clinicId: 'clinic_demo_pune',
      doctorId: 'doc_demo_1',
      patientLabel: 'Asha',
      tokenHash: 'hash_hi_001',
      lang: 'hi-IN',
      dictionaryVersion: '1.0.0-synthetic',
      templateVersion: '1.0.0-mr',
      createdAt: now,
      expiresAt: now + 3600,
    });
    expect(hiSession.lang).toBe('hi-IN');
    expect((await repo.getSessionById('sess_hi_001'))?.lang).toBe('hi-IN');

    const refined = await repo.saveRefinedIntake({
      sessionId: 'sess_hi_001',
      transcriptRaw: 'मुझे तीन दिन से बुखार है।',
      transcriptNorm: 'मुझे 3 दिन से बुखार है।',
      langDetected: 'Hindi',
      fields: {
        complaint: 'बुखार',
        duration_text: '3 दिन',
        duration_days: 3,
        severity: null,
        associated: [],
        negatives: [],
        allergies: [],
        current_meds: [],
        other: null,
      },
      chips: [
        {
          id: 'c_1',
          kind: 'complaint',
          label_mr: 'तक्रार: ताप',
          label_hi: 'शिकायत: बुखार',
          icon: 'thermometer',
          value: 'बुखार',
          editable: true,
        },
      ],
      cleanMr: '३ दिवसांपासून ताप आहे.',
      cleanSource: 'rules',
      checks: { pass: true, failures: [] },
      refineModel: null,
      refinePromptV: 'v2',
      tokensIn: 0,
      tokensOut: 0,
      state: 'awaiting_confirm',
      urgentFlags: [],
      at: now + 10,
    });
    expect(refined.rev).toBe(1);
    expect(refined.state).toBe('awaiting_confirm');

    // Unconfirmed brief must not be exposed on snapshot before delivery.
    const preConfirmSnap = await repo.getSessionSnapshot('sess_hi_001');
    expect(preConfirmSnap?.intakeState).toBe('awaiting_confirm');
    expect(preConfirmSnap?.intakeRev).toBe(1);
    expect(preConfirmSnap?.brief).toBeNull();

    // Stale rev update is rejected cleanly with INTAKE_STALE.
    const staleAttempt = await repo.updateIntakeWithRevCheck({
      sessionId: 'sess_hi_001',
      expectedRev: 0,
      state: 'delivered',
      badge: 'confirmed',
      confirmDecision: 'approve',
      confirmedAt: now + 20,
      at: now + 20,
    });
    expect(staleAttempt.outcome).toBe('stale');
    if (staleAttempt.outcome === 'stale') {
      expect(staleAttempt.code).toBe('INTAKE_STALE');
      expect(staleAttempt.currentRev).toBe(1);
    }

    // Matching rev succeeds and increments rev to 2.
    const confirmed = await repo.updateIntakeWithRevCheck({
      sessionId: 'sess_hi_001',
      expectedRev: 1,
      state: 'delivered',
      badge: 'confirmed',
      confirmDecision: 'approve',
      confirmedAt: now + 25,
      at: now + 25,
    });
    expect(confirmed.outcome).toBe('updated');
    if (confirmed.outcome === 'updated') {
      expect(confirmed.intake.rev).toBe(2);
      expect(confirmed.intake.state).toBe('delivered');
    }

    // Replaying same (rev: 1, decision: 'approve') is idempotent.
    const replay = await repo.updateIntakeWithRevCheck({
      sessionId: 'sess_hi_001',
      expectedRev: 1,
      state: 'delivered',
      badge: 'confirmed',
      confirmDecision: 'approve',
      confirmedAt: now + 26,
      at: now + 26,
    });
    expect(replay.outcome).toBe('replayed');

    // Reusing rev=1 with a different decision fails with INTAKE_STALE.
    const staleMismatch = await repo.updateIntakeWithRevCheck({
      sessionId: 'sess_hi_001',
      expectedRev: 1,
      state: 'rejected',
      confirmDecision: 'reject',
      at: now + 27,
    });
    expect(staleMismatch.outcome).toBe('stale');
    if (staleMismatch.outcome === 'stale') {
      expect(staleMismatch.code).toBe('INTAKE_STALE');
    }

    // Translation update updates brief_en and status.
    const translated = await repo.updateIntakeTranslation({
      sessionId: 'sess_hi_001',
      briefEn: 'Fever for 3 days',
      translateStatus: 'ready',
      translateProvider: 'mock-translate',
      at: now + 30,
    });
    expect(translated?.translateStatus).toBe('ready');
    expect(translated?.briefEn).toBe('Fever for 3 days');

    // Doctor audited raw-transcript access writes intake.original_access audit row.
    const raw = await repo.getRawIntakeTranscript('sess_hi_001', 'doc_demo_1', 'doctor', now + 35);
    expect(raw?.transcriptRaw).toBe('मुझे तीन दिन से बुखार है।');
    expect(raw?.transcriptNorm).toBe('मुझे 3 दिन से बुखार है।');
    expect(raw?.auditedAt).toBe(now + 35);

    const accessAudit = await d1
      .prepare("SELECT event, actor_id FROM audit WHERE session_id = ? AND event = 'intake.original_access'")
      .bind('sess_hi_001')
      .first<{ event: string; actor_id: string }>();
    expect(accessAudit).toEqual({ event: 'intake.original_access', actor_id: 'doc_demo_1' });

    // Audit rows with reason_code (fallback / rejection / timeout / refine) persist cleanly.
    await repo.writeAudit({
      clinicId: 'clinic_demo_pune',
      sessionId: 'sess_hi_001',
      actorRole: 'system',
      event: 'intake.fallback',
      reasonCode: 'NUM_LOST',
      at: now + 11,
      meta: { source: 'rules' },
    });
    const fallbackAudit = await d1
      .prepare("SELECT reason_code FROM audit WHERE session_id = ? AND event = 'intake.fallback'")
      .bind('sess_hi_001')
      .first<{ reason_code: string }>();
    expect(fallbackAudit?.reason_code).toBe('NUM_LOST');

    // Rx lock stores dictation_raw, summary_400, summary_source atomically.
    const rxLock = await repo.lockPrescriptionVersion({
      sessionId: 'sess_hi_001',
      idempotencyKey: 'hi-rx-1',
      lockedAt: now + 50,
      lockedBy: 'doc_demo_1',
      dictionaryVersion: '1.0.0-synthetic',
      templateVersion: '1.0.0-mr',
      acknowledgedWarnings: [],
      amendmentReason: null,
      triggerSource: 'tap',
      dictationRaw: 'Tab Paracetamol 500mg 1-0-1 after food 3 days',
      summary400: 'Paracetamol 500mg tablet: M-N, after food, 3d',
      summarySource: 'deterministic',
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
          days: 3,
          prn: false,
          note: null,
        },
      ],
      marathiLines: [{ idx: 0, drugName: 'Paracetamol', marathiText: 'सकाळी आणि रात्री जेवणानंतर घ्या.' }],
    });
    expect(rxLock.outcome).toBe('locked');
    const latestRx = await repo.getLatestRx('sess_hi_001');
    expect(latestRx?.summary400).toBe('Paracetamol 500mg tablet: M-N, after food, 3d');
    expect(latestRx?.summarySource).toBe('deterministic');
    expect(latestRx?.dictationRaw).toBe('Tab Paracetamol 500mg 1-0-1 after food 3 days');
  });

  it('supports full session -> consent -> intake -> rx lock -> amend -> teachback -> dashboard CRUD', async () => {
    const { d1, repo } = setupTestDb();
    const now = 1796000000;

    const created = await repo.createSession({
      sessionId: 'sess_001',
      clinicId: 'clinic_demo_pune',
      doctorId: 'doc_demo_1',
      patientLabel: 'Sunanda',
      tokenHash: 'hash_tok_001',
      dictionaryVersion: '1.0.0-synthetic',
      templateVersion: '1.0.0-mr',
      createdAt: now,
      expiresAt: now + 72 * 3600,
    });
    expect(created.status).toBe('open');

    const byToken = await repo.getSessionByTokenHash('hash_tok_001');
    expect(byToken?.sessionId).toBe('sess_001');

    const consent = await repo.recordConsent({
      sessionId: 'sess_001',
      consentVersion: 'v1.0-mr',
      consentAt: now + 10,
    });
    expect(consent?.consentVersion).toBe('v1.0-mr');

    const brief = await repo.upsertIntake({
      sessionId: 'sess_001',
      transcriptMr: 'मला दोन दिवसांपासून ताप आहे.',
      chiefComplaint: 'ताप',
      answers: { duration: '2 days', fever: 'yes', allergy: null, currentMeds: null },
      briefText: 'Marathi (untranslated): मला दोन दिवसांपासून ताप आहे.',
      translated: false,
      translationLabel: 'Marathi (untranslated)',
      patientReportedDisclaimer: 'Patient-reported, unverified.',
      at: now + 20,
    });
    expect(brief.fever).toBe('yes');

    const lockV1 = await repo.lockPrescriptionVersion({
      sessionId: 'sess_001',
      idempotencyKey: 'idem-v1',
      lockedAt: now + 100,
      lockedBy: 'doc_demo_1',
      dictionaryVersion: '1.0.0-synthetic',
      templateVersion: '1.0.0-mr',
      acknowledgedWarnings: [],
      amendmentReason: null,
      triggerSource: 'tap',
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
          note: null,
        },
      ],
      marathiLines: [
        { idx: 0, drugName: 'Paracetamol', marathiText: 'Paracetamol ही गोळी सकाळी आणि रात्री जेवणानंतर घ्या.' },
      ],
    });
    expect(lockV1.outcome).toBe('locked');
    if (lockV1.outcome === 'locked') {
      expect(lockV1.rx.version).toBe(1);
      expect(lockV1.rx.items[0]?.dosePerIntake).toBe(1);
    }

    // Immutability trigger blocks direct updates on locked rx_version / rx_item.
    expect(() => {
      d1.sqlite.prepare("UPDATE rx_version SET amendment_reason = 'tamper' WHERE session_id = 'sess_001'").run();
    }).toThrow(/immutable/);
    expect(() => {
      d1.sqlite.prepare("UPDATE rx_item SET strength = '650mg' WHERE session_id = 'sess_001'").run();
    }).toThrow(/immutable/);

    // Amendment creates immutable version 2.
    const lockV2 = await repo.lockPrescriptionVersion({
      sessionId: 'sess_001',
      idempotencyKey: 'idem-v2',
      lockedAt: now + 150,
      lockedBy: 'doc_demo_1',
      dictionaryVersion: '1.0.0-synthetic',
      templateVersion: '1.0.0-mr',
      acknowledgedWarnings: ['ALLERGY_ACK'],
      amendmentReason: 'Adjusted dose frequency',
      triggerSource: 'ctrl_enter',
      items: [
        {
          idx: 0,
          drugId: 'SYN_MED_001',
          drugName: 'Paracetamol',
          strength: '650mg',
          form: 'tablet',
          dosePerIntake: 1,
          slots: ['M', 'A', 'N'],
          food: 'after',
          days: 3,
          prn: false,
          note: null,
        },
      ],
      marathiLines: [
        { idx: 0, drugName: 'Paracetamol', marathiText: 'Paracetamol ही गोळी सकाळी, दुपारी आणि रात्री जेवणानंतर घ्या.' },
      ],
    });
    expect(lockV2.outcome).toBe('locked');
    const latest = await repo.getLatestRx('sess_001');
    expect(latest?.version).toBe(2);
    expect(latest?.amendmentReason).toBe('Adjusted dose frequency');
    expect(latest?.acknowledgedWarnings).toEqual(['ALLERGY_ACK']);

    // Teach-back attempt 1 -> retry_once, attempt 2 -> pass_after_replay.
    await repo.recordTeachbackAttempt({
      sessionId: 'sess_001',
      version: 2,
      itemIdx: 0,
      drugName: 'Paracetamol',
      answerSlots: ['M'],
      answerFood: 'after',
      pass: false,
      wrongFields: ['slots'],
      confidence: 1,
      outcome: 'retry_once',
      feedbackMr: 'काही हरकत नाही, आपण पुन्हा एकदा ऐकूया.',
      needsHuman: false,
      at: now + 200,
    });
    const tb2 = await repo.recordTeachbackAttempt({
      sessionId: 'sess_001',
      version: 2,
      itemIdx: 0,
      drugName: 'Paracetamol',
      answerSlots: ['M', 'A', 'N'],
      answerFood: 'after',
      pass: true,
      wrongFields: [],
      confidence: 1,
      outcome: 'pass_after_replay',
      feedbackMr: 'शाब्बास! अगदी बरोबर सांगितले.',
      needsHuman: false,
      at: now + 210,
    });
    expect(tb2.attempt).toBe(2);

    await repo.writeAudit({
      clinicId: 'clinic_demo_pune',
      sessionId: 'sess_001',
      actorRole: 'doctor',
      actorId: 'doc_demo_1',
      event: 'rx.locked',
      at: now + 150,
      meta: { version: 2 },
    });

    const snapshot = await repo.getSessionSnapshot('sess_001');
    expect(snapshot?.status).toBe('locked');
    expect(snapshot?.latestRx?.version).toBe(2);
    expect(snapshot?.teachbackResults).toHaveLength(2);

    const stats = await repo.getDashboardStats('clinic_demo_pune');
    expect(stats.visits).toBe(1);
    expect(stats.lockedPrescriptions).toBe(1);
    expect(stats.teachback.totalItems).toBe(1);
    expect(stats.teachback.passAfterReplay).toBe(1);
    expect(stats.teachback.passRate).toBe(1);
    expect(stats.sessions[0]?.rxVersion).toBe(2);
  });

  it('handles rx/lock idempotency replay and payload conflict', async () => {
    const { repo } = setupTestDb();
    const now = 1796000000;

    await repo.createSession({
      sessionId: 'sess_idem',
      clinicId: 'clinic_demo_pune',
      doctorId: 'doc_demo_1',
      patientLabel: 'Rohan',
      tokenHash: 'hash_idem',
      dictionaryVersion: '1.0.0-synthetic',
      templateVersion: '1.0.0-mr',
      createdAt: now,
      expiresAt: now + 3600,
    });

    const basePayload = {
      sessionId: 'sess_idem',
      idempotencyKey: 'same-key-123',
      lockedAt: now + 10,
      lockedBy: 'doc_demo_1',
      dictionaryVersion: '1.0.0-synthetic',
      templateVersion: '1.0.0-mr',
      acknowledgedWarnings: [],
      amendmentReason: null,
      triggerSource: 'tap' as const,
      items: [
        {
          idx: 0,
          drugId: 'SYN_MED_001',
          drugName: 'Paracetamol',
          strength: '500mg',
          form: 'tablet' as const,
          dosePerIntake: 1,
          slots: ['M' as const],
          food: 'after' as const,
          days: 3,
          prn: false,
          note: null,
        },
      ],
      marathiLines: [{ idx: 0, drugName: 'Paracetamol', marathiText: 'सकाळी जेवणानंतर घ्या.' }],
    };

    const first = await repo.lockPrescriptionVersion(basePayload);
    expect(first.outcome).toBe('locked');

    // Replay with identical payload returns replayed v1 without creating v2.
    const replay = await repo.lockPrescriptionVersion({ ...basePayload, lockedAt: now + 99 });
    expect(replay.outcome).toBe('replayed');
    if (replay.outcome === 'replayed') {
      expect(replay.rx.version).toBe(1);
    }

    // Reusing the same idempotencyKey with different items triggers conflict.
    const conflict = await repo.lockPrescriptionVersion({
      ...basePayload,
      items: [{ ...basePayload.items[0]!, strength: '650mg' }],
    });
    expect(conflict.outcome).toBe('idempotency_conflict');
  });

  it('purges expired sessions and all child rows while keeping active sessions and system audits', async () => {
    const { d1, repo } = setupTestDb();
    const now = 1796000000;

    // Expired session
    await repo.createSession({
      sessionId: 'sess_expired',
      clinicId: 'clinic_demo_pune',
      doctorId: 'doc_demo_1',
      patientLabel: 'Expired',
      tokenHash: 'hash_exp',
      dictionaryVersion: '1.0.0-synthetic',
      templateVersion: '1.0.0-mr',
      createdAt: now - 5000,
      expiresAt: now - 10,
    });
    await repo.saveRefinedIntake({
      sessionId: 'sess_expired',
      transcriptRaw: 'EXP_RAW_TRANSCRIPT_SECRET',
      transcriptNorm: 'EXP_NORM_TRANSCRIPT_SECRET',
      langDetected: 'Marathi',
      fields: {
        complaint: 'ताप',
        duration_text: null,
        duration_days: null,
        severity: null,
        associated: [],
        negatives: [],
        allergies: [],
        current_meds: [],
        other: null,
      },
      chips: [],
      cleanMr: 'ताप आहे.',
      cleanSource: 'rules',
      checks: { pass: true, failures: [] },
      state: 'delivered',
      at: now - 4000,
    });
    await repo.lockPrescriptionVersion({
      sessionId: 'sess_expired',
      idempotencyKey: 'exp-key',
      lockedAt: now - 3000,
      lockedBy: 'doc_demo_1',
      dictionaryVersion: '1.0.0-synthetic',
      templateVersion: '1.0.0-mr',
      acknowledgedWarnings: [],
      amendmentReason: null,
      triggerSource: 'tap',
      dictationRaw: 'EXP_DICTATION_RAW_SECRET',
      summary400: 'EXP_SUMMARY_400_SECRET',
      summarySource: 'deterministic',
      items: [
        {
          idx: 0,
          drugId: 'SYN_MED_001',
          drugName: 'Paracetamol',
          strength: '500mg',
          form: 'tablet',
          dosePerIntake: 1,
          slots: ['N'],
          food: 'after',
          days: 2,
          prn: false,
          note: null,
        },
      ],
      marathiLines: [{ idx: 0, drugName: 'Paracetamol', marathiText: 'रात्री घ्या.' }],
    });
    await repo.recordTeachbackAttempt({
      sessionId: 'sess_expired',
      version: 1,
      itemIdx: 0,
      drugName: 'Paracetamol',
      answerSlots: ['N'],
      answerFood: 'after',
      pass: true,
      wrongFields: [],
      confidence: 1,
      outcome: 'pass',
      feedbackMr: 'शाब्बास!',
      needsHuman: false,
      at: now - 2000,
    });
    await repo.writeAudit({
      clinicId: 'clinic_demo_pune',
      sessionId: 'sess_expired',
      actorRole: 'patient',
      event: 'session.consent',
      at: now - 4500,
    });

    // Active session + system audit
    await repo.createSession({
      sessionId: 'sess_active',
      clinicId: 'clinic_demo_pune',
      doctorId: 'doc_demo_1',
      patientLabel: 'Active',
      tokenHash: 'hash_act',
      dictionaryVersion: '1.0.0-synthetic',
      templateVersion: '1.0.0-mr',
      createdAt: now,
      expiresAt: now + 3600,
    });
    await repo.writeAudit({
      clinicId: null,
      sessionId: null,
      actorRole: 'system',
      event: 'cron.heartbeat',
      at: now,
    });

    const purge = await repo.purgeExpiredSessions(now);
    expect(purge.purgedSessions).toBe(1);
    expect(purge.deletedSessionIds).toEqual(['sess_expired']);

    expect(await repo.getSessionById('sess_expired')).toBeNull();
    expect(await repo.getIntake('sess_expired')).toBeNull();
    expect(await repo.getLatestRx('sess_expired')).toBeNull();
    expect(await repo.getSessionById('sess_active')).not.toBeNull();

    const childTables = ['intake', 'rx_version', 'rx_item', 'teachback', 'audit'] as const;
    for (const table of childTables) {
      const cnt = await d1
        .prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE session_id = ?`)
        .bind('sess_expired')
        .first<{ c: number }>();
      expect(cnt?.c).toBe(0);
    }

    const sysAudit = await d1
      .prepare("SELECT COUNT(*) AS c FROM audit WHERE event = 'cron.heartbeat'")
      .first<{ c: number }>();
    expect(sysAudit?.c).toBe(1);

    const purgeAudit = await d1
      .prepare("SELECT event, session_id, meta_json FROM audit WHERE event = 'session.purged'")
      .first<{ event: string; session_id: string | null; meta_json: string }>();
    expect(purgeAudit?.event).toBe('session.purged');
    expect(purgeAudit?.session_id).toBeNull();
    expect(purgeAudit?.meta_json).toContain('"purgedSessions":1');

    for (const table of ['session', 'intake', 'rx_version', 'rx_item', 'teachback', 'audit'] as const) {
      const rows = d1.sqlite.prepare(`SELECT * FROM ${table}`).all();
      const serialized = JSON.stringify(rows);
      expect(serialized).not.toContain('EXP_RAW_TRANSCRIPT_SECRET');
      expect(serialized).not.toContain('EXP_NORM_TRANSCRIPT_SECRET');
      expect(serialized).not.toContain('EXP_DICTATION_RAW_SECRET');
      expect(serialized).not.toContain('EXP_SUMMARY_400_SECRET');
    }
  });
});
