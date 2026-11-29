import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  computeCurrentMonthKey,
  reserveLocalD1Quota,
  runSmokeTest,
  TEST_SENTENCE_MR,
} from '../../scripts/smoke-test-voice.mjs';

const VALID_MP3_BASE64 =
  '//uQxAAAAAAAAAAAAAAAAAAAAAAAWGluZwAAAA8AAAACAAACcQCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

describe('Smoke-Test Mandatory Atomic D1 Quota Enforcement', () => {
  const tempDirs: string[] = [];

  function createTempD1Database(): string {
    const dir = mkdtempSync(join(tmpdir(), 'vani-smoke-d1-'));
    tempDirs.push(dir);
    const dbPath = join(dir, 'local-d1.sqlite');
    const db = new DatabaseSync(dbPath);
    const migSql = readFileSync(resolve(process.cwd(), 'migrations/0001_initial_schema.sql'), 'utf8');
    db.exec(migSql);
    db.close();
    return dbPath;
  }

  function readUsedUnits(dbPath: string, service: string, monthKey: string): number {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const row = db
        .prepare('SELECT used_units FROM api_usage WHERE month_key = ? AND service = ?')
        .get(monthKey, service) as { used_units: number } | undefined;
      return row?.used_units ?? 0;
    } finally {
      db.close();
    }
  }

  function baseLiveTtsEnv(overrides: Record<string, string> = {}): Record<string, string> {
    return {
      ENVIRONMENT: 'development',
      ENABLE_LIVE_TTS: 'true',
      ENABLE_LIVE_STT: 'false',
      GOOGLE_AUTH_MODE: 'local_access_token',
      GOOGLE_ACCESS_TOKEN: 'ya29.mock-local-token-never-logged',
      GOOGLE_ACCESS_TOKEN_EXPIRES_AT: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      GOOGLE_CLOUD_PROJECT_ID: 'vani-516121',
      TTS_PRIMARY_VOICE: 'mr-IN-Chirp3-HD-Kore',
      QUOTA_TTS_MONTHLY_CHARS: '500000',
      QUOTA_MUSE_MONTHLY_SECONDS: '0',
      ...overrides,
    };
  }

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('1. Dry-run mode makes zero external synthesis requests and zero D1 mutations', async () => {
    const dbPath = createTempD1Database();
    let fetchCalls = 0;
    const out = (await runSmokeTest({
      authorized: false,
      wantTts: true,
      env: baseLiveTtsEnv(),
      sqlitePath: dbPath,
      fetchImpl: async () => {
        fetchCalls += 1;
        return new Response('should not be called', { status: 500 });
      },
    })) as Record<string, unknown>;

    expect(out.mode).toBe('DRY_RUN_PREFLIGHT');
    expect(fetchCalls).toBe(0);
    expect(readUsedUnits(dbPath, 'tts', computeCurrentMonthKey())).toBe(0);
  });

  it('2. Zero or invalid quota blocks external TTS request before fetch', async () => {
    const dbPath = createTempD1Database();
    let fetchCalls = 0;
    await expect(
      runSmokeTest({
        authorized: true,
        wantTts: true,
        env: baseLiveTtsEnv({ QUOTA_TTS_MONTHLY_CHARS: '0' }),
        sqlitePath: dbPath,
        outputMp3Path: '',
        fetchImpl: async () => {
          fetchCalls += 1;
          return new Response(JSON.stringify({ audioContent: VALID_MP3_BASE64 }), { status: 200 });
        },
      })
    ).rejects.toMatchObject({ code: 'SPEECH_QUOTA_EXHAUSTED' });
    expect(fetchCalls).toBe(0);
  });

  it('3. Live TTS disabled flag blocks request before D1 reservation or fetch', async () => {
    const dbPath = createTempD1Database();
    let fetchCalls = 0;
    await expect(
      runSmokeTest({
        authorized: true,
        wantTts: true,
        env: baseLiveTtsEnv({ ENABLE_LIVE_TTS: 'false' }),
        sqlitePath: dbPath,
        outputMp3Path: '',
        fetchImpl: async () => {
          fetchCalls += 1;
          return new Response(JSON.stringify({ audioContent: VALID_MP3_BASE64 }), { status: 200 });
        },
      })
    ).rejects.toMatchObject({ code: 'TTS_PROVIDER_DISABLED' });
    expect(fetchCalls).toBe(0);
    expect(readUsedUnits(dbPath, 'tts', computeCurrentMonthKey())).toBe(0);
  });

  it('4 & 5. Reserves exact character count BEFORE provider invocation, accumulates repeated calls, and blocks when remaining monthly quota is insufficient', async () => {
    const dbPath = createTempD1Database();
    const monthKey = computeCurrentMonthKey();
    const charLen = TEST_SENTENCE_MR.length; // 47 chars
    const capForTwoCalls = charLen * 2; // Allows exactly 2 calls, blocks the 3rd

    let observedUsedInsideFetch: number[] = [];
    let capturedProjectHeader = '';
    let capturedVoice = '';
    let fetchCalls = 0;

    const mockFetch: typeof fetch = async (_url, init) => {
      fetchCalls += 1;
      // Verify D1 reservation ALREADY committed BEFORE provider fetch runs
      observedUsedInsideFetch.push(readUsedUnits(dbPath, 'tts', monthKey));
      const headers = new Headers(init?.headers);
      capturedProjectHeader = headers.get('x-goog-user-project') ?? '';
      const body = JSON.parse(String(init?.body)) as { voice: { name: string } };
      capturedVoice = body.voice.name;
      return new Response(JSON.stringify({ audioContent: VALID_MP3_BASE64 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const env = baseLiveTtsEnv({ QUOTA_TTS_MONTHLY_CHARS: String(capForTwoCalls) });

    // Call 1 succeeds
    const r1 = (await runSmokeTest({
      authorized: true,
      wantTts: true,
      env,
      sqlitePath: dbPath,
      outputMp3Path: '',
      monthKey,
      fetchImpl: mockFetch,
    })) as { tts: { charactersReserved: number; monthlyUsedChars: number } };
    expect(r1.tts.charactersReserved).toBe(charLen);
    expect(r1.tts.monthlyUsedChars).toBe(charLen);
    expect(capturedProjectHeader).toBe('vani-516121');
    expect(capturedVoice).toBe('mr-IN-Chirp3-HD-Kore');

    // Call 2 succeeds and accumulates usage
    const r2 = (await runSmokeTest({
      authorized: true,
      wantTts: true,
      env,
      sqlitePath: dbPath,
      outputMp3Path: '',
      monthKey,
      fetchImpl: mockFetch,
    })) as { tts: { monthlyUsedChars: number } };
    expect(r2.tts.monthlyUsedChars).toBe(charLen * 2);
    expect(observedUsedInsideFetch).toEqual([charLen, charLen * 2]);

    // Call 3 blocked due to insufficient remaining quota — fetch NOT invoked
    await expect(
      runSmokeTest({
        authorized: true,
        wantTts: true,
        env,
        sqlitePath: dbPath,
        outputMp3Path: '',
        monthKey,
        fetchImpl: mockFetch,
      })
    ).rejects.toMatchObject({ code: 'SPEECH_QUOTA_EXHAUSTED' });
    expect(fetchCalls).toBe(2);
  });

  it('6. Concurrent requests cannot exceed the configured monthly quota cap', async () => {
    const dbPath = createTempD1Database();
    const monthKey = computeCurrentMonthKey();
    const charLen = TEST_SENTENCE_MR.length;
    const cap = charLen * 3; // Exactly 3 out of 8 concurrent requests may succeed
    const env = baseLiveTtsEnv({ QUOTA_TTS_MONTHLY_CHARS: String(cap) });

    let fetchCalls = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCalls += 1;
      await new Promise((r) => setTimeout(r, 5));
      return new Response(JSON.stringify({ audioContent: VALID_MP3_BASE64 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const settled = await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        runSmokeTest({
          authorized: true,
          wantTts: true,
          env,
          sqlitePath: dbPath,
          outputMp3Path: '',
          monthKey,
          fetchImpl: mockFetch,
        })
      )
    );

    const succeeded = settled.filter((s) => s.status === 'fulfilled').length;
    const rejected = settled.filter((s) => s.status === 'rejected').length;

    expect(succeeded).toBe(3);
    expect(rejected).toBe(5);
    expect(fetchCalls).toBe(3);
    expect(readUsedUnits(dbPath, 'tts', monthKey)).toBe(cap);
  });

  it('7. Missing or unavailable local D1 database blocks provider invocation', async () => {
    let fetchCalls = 0;
    await expect(
      runSmokeTest({
        authorized: true,
        wantTts: true,
        env: baseLiveTtsEnv(),
        sqlitePath: '/tmp/definitely-nonexistent-vani-d1-file.sqlite',
        outputMp3Path: '',
        fetchImpl: async () => {
          fetchCalls += 1;
          return new Response(JSON.stringify({ audioContent: VALID_MP3_BASE64 }), { status: 200 });
        },
      })
    ).rejects.toMatchObject({ code: 'D1_UNAVAILABLE' });
    expect(fetchCalls).toBe(0);

    // Also test direct reserveLocalD1Quota on corrupted/empty SQLite missing api_usage table
    const dir = mkdtempSync(join(tmpdir(), 'vani-bad-d1-'));
    tempDirs.push(dir);
    const badPath = join(dir, 'empty.sqlite');
    const badDb = new DatabaseSync(badPath);
    badDb.exec('CREATE TABLE other (id TEXT);');
    badDb.close();

    expect(() =>
      reserveLocalD1Quota({
        sqlitePath: badPath,
        service: 'tts',
        units: 10,
        limitUnits: 100,
        unitLabel: 'characters',
      })
    ).toThrowError(/missing the 'api_usage' table/i);
  });

  it('8. Expired credentials are rejected before reserving quota or calling provider', async () => {
    const dbPath = createTempD1Database();
    const monthKey = computeCurrentMonthKey();
    let fetchCalls = 0;
    await expect(
      runSmokeTest({
        authorized: true,
        wantTts: true,
        env: baseLiveTtsEnv({
          GOOGLE_ACCESS_TOKEN_EXPIRES_AT: new Date(Date.now() - 60_000).toISOString(),
        }),
        sqlitePath: dbPath,
        outputMp3Path: '',
        monthKey,
        fetchImpl: async () => {
          fetchCalls += 1;
          return new Response(JSON.stringify({ audioContent: VALID_MP3_BASE64 }), { status: 200 });
        },
      })
    ).rejects.toMatchObject({ code: 'PROVIDER_AUTHENTICATION_FAILED' });

    expect(fetchCalls).toBe(0);
    expect(readUsedUnits(dbPath, 'tts', monthKey)).toBe(0);
  });

  it('9. Timeout aborts cleanly without retry and preserves conservative usage accounting', async () => {
    const dbPath = createTempD1Database();
    const monthKey = computeCurrentMonthKey();
    let fetchCalls = 0;

    await expect(
      runSmokeTest({
        authorized: true,
        wantTts: true,
        env: baseLiveTtsEnv(),
        sqlitePath: dbPath,
        outputMp3Path: '',
        monthKey,
        ttsTimeoutMs: 15,
        fetchImpl: async (_url, init) => {
          fetchCalls += 1;
          return new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('Aborted');
              err.name = 'AbortError';
              reject(err);
            });
          });
        },
      })
    ).rejects.toMatchObject({ code: 'PROVIDER_TIMEOUT' });

    // No automatic retry (called once) AND conservative accounting retains reserved units
    expect(fetchCalls).toBe(1);
    expect(readUsedUnits(dbPath, 'tts', monthKey)).toBe(TEST_SENTENCE_MR.length);
  });

  it('10. Disabled Muse STT or zero Muse quota cannot be bypassed via standalone script', async () => {
    const dbPath = createTempD1Database();
    let fetchCalls = 0;
    const failFetch: typeof fetch = async () => {
      fetchCalls += 1;
      return new Response('{}', { status: 200 });
    };

    // Disabled flag blocks
    await expect(
      runSmokeTest({
        authorized: true,
        wantStt: true,
        env: baseLiveTtsEnv({ ENABLE_LIVE_STT: 'false', QUOTA_MUSE_MONTHLY_SECONDS: '0' }),
        sqlitePath: dbPath,
        fetchImpl: failFetch,
      })
    ).rejects.toMatchObject({ code: 'STT_PROVIDER_DISABLED' });

    // Even if ENABLE_LIVE_STT=true, zero quota still blocks
    await expect(
      runSmokeTest({
        authorized: true,
        wantStt: true,
        env: baseLiveTtsEnv({ ENABLE_LIVE_STT: 'true', QUOTA_MUSE_MONTHLY_SECONDS: '0', MUSE_API_KEY: 'key' }),
        sqlitePath: dbPath,
        fetchImpl: failFetch,
      })
    ).rejects.toMatchObject({ code: 'SPEECH_QUOTA_EXHAUSTED' });

    expect(fetchCalls).toBe(0);
  });
});
