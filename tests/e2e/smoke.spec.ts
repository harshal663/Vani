// purpose: Playwright UI smoke tests covering patient intake/plan/teachback and doctor login/queue/dictation/lock flows.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type BrowserContext, type Route, type WebSocketRoute } from '@playwright/test';
import { InMemorySessionRoomNamespace, type InMemoryWebSocket } from '../../workers/session-room/src/in-memory.js';
import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
  D1ResultLike,
} from '../../workers/api/src/db/types.js';
import { app } from '../../workers/api/src/index.js';
import type { Env } from '../../workers/api/src/middleware/context.js';
import { clearCatalogCache } from '../../workers/api/src/routes/catalog.js';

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
        const row = sqlite.prepare(query).get(...(boundArgs as never[])) as Record<string, unknown> | undefined;
        if (!row) return null;
        return colName !== undefined ? ((row[colName] as T) ?? null) : ({ ...row } as T);
      },
      async all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
        const rows = sqlite.prepare(query).all(...(boundArgs as never[])) as Record<string, unknown>[];
        return { results: rows.map((r) => ({ ...r }) as T), success: true, meta: { changes: 0, duration: 0 } };
      },
      async run<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
        const info = sqlite.prepare(query).run(...(boundArgs as never[]));
        return {
          results: [],
          success: true,
          meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid), duration: 0 },
        };
      },
    };
    return stmtObj;
  }

  async batch<T = unknown>(statements: D1PreparedStatementLike[]): Promise<D1ResultLike<T>[]> {
    this.sqlite.exec('BEGIN IMMEDIATE;');
    try {
      const results: D1ResultLike<T>[] = [];
      for (const s of statements) results.push(await s.run<T>());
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
  async get(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }
  async put(key: string, value: string): Promise<void> {
    this.store.set(key, value);
  }
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../..');
const SQL_INIT = readFileSync(resolve(REPO_ROOT, 'migrations/0001_init.sql'), 'utf8');
const SQL_SEED = readFileSync(resolve(REPO_ROOT, 'migrations/0002_seed.sql'), 'utf8');

function getFreePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', rejectPort);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => rejectPort(new Error('Failed to acquire free TCP port')));
        return;
      }
      const port = addr.port;
      srv.close((err) => (err ? rejectPort(err) : resolvePort(port)));
    });
  });
}

async function waitForNextReady(
  proc: ChildProcess,
  url: string,
  timeoutMs = 30_000
): Promise<void> {
  let stdoutBuf = '';
  let stderrBuf = '';
  let readyFromLog = false;

  proc.stdout?.on('data', (chunk: Buffer | string) => {
    stdoutBuf += String(chunk);
    if (/Ready in\b/i.test(stdoutBuf)) {
      readyFromLog = true;
    }
  });
  proc.stderr?.on('data', (chunk: Buffer | string) => {
    stderrBuf += String(chunk);
  });

  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (proc.exitCode !== null) {
      throw new Error(`Next.js server exited (${proc.exitCode}): ${stderrBuf || stdoutBuf}`);
    }
    if (readyFromLog) {
      return;
    }
    try {
      const res = await fetch(url);
      if (res.ok || res.status < 500) return;
    } catch {
      // Retry until Next.js server prints Ready or responds over HTTP
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for server at ${url}. stderr=${stderrBuf}`);
}

function startNextAppServer(appDirName: 'patient' | 'doctor', port: number): ChildProcess {
  const appDir = resolve(REPO_ROOT, 'apps', appDirName);
  const req = createRequire(resolve(appDir, 'package.json'));
  const nextBin = req.resolve('next/dist/bin/next');
  const buildIdPath = resolve(appDir, '.next/BUILD_ID');
  const mode = existsSync(buildIdPath) ? 'start' : 'dev';

  return spawn(process.execPath, [nextBin, mode, '-H', '127.0.0.1', '-p', String(port)], {
    cwd: appDir,
    env: {
      ...process.env,
      NEXT_PUBLIC_API_BASE: 'http://127.0.0.1:8787',
      PORT: String(port),
    },
    stdio: 'pipe',
  });
}

function createInProcessWorkerEnv(extraOrigins: string[] = []): Env {
  clearCatalogCache();
  const d1 = new NodeSqliteD1Shim();
  d1.sqlite.exec(SQL_INIT);
  d1.sqlite.exec(SQL_SEED);
  const kv = new InMemoryKvMock();
  const doNs = new InMemorySessionRoomNamespace();
  const allowedOrigins = Array.from(
    new Set([
      'http://127.0.0.1',
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      ...extraOrigins,
    ])
  ).join(',');

  return {
    ENVIRONMENT: 'test',
    ALLOWED_ORIGINS: allowedOrigins,
    STT_PROVIDER: 'mock',
    STT_LANGUAGES: 'Marathi,Hindi,English',
    REFINE_PROVIDER: 'rules',
    TTS_ENABLED: 'false',
    TRANSLATE_PROVIDER: 'fixture',
    DICTIONARY_VERSION: '1.0.0-synthetic',
    TEMPLATE_VERSION: '1.0.0-mr',
    SESSION_TTL_HOURS: '72',
    SESSION_SECRET: 'playwright-smoke-session-secret',
    CLINIC_PASSCODE_SALT: 'smoke-salt',
    CLINIC_DEMO_PASSCODE: 'vani-demo-2026',
    DB: d1 as unknown as D1Database,
    CONFIG_KV: kv as unknown as KVNamespace,
    SESSION_ROOM: doNs as unknown as DurableObjectNamespace,
  };
}

async function attachInProcessWorkerRoutes(context: BrowserContext, env: Env): Promise<void> {
  await context.route('**/v1/**', async (route: Route) => {
    const req = route.request();
    const url = req.url();
    if (!url.includes('127.0.0.1:8787') && !url.includes('localhost:8787')) {
      await route.continue();
      return;
    }

    const headers = new Headers(req.headers());
    const method = req.method();
    const hasBody = method !== 'GET' && method !== 'HEAD';
    const bodyBuf = hasBody ? req.postDataBuffer() : null;
    if (bodyBuf && !headers.has('content-length')) {
      headers.set('content-length', String(bodyBuf.byteLength));
    }

    const webReq = new Request(url, {
      method,
      headers,
      ...(hasBody && bodyBuf ? { body: new Uint8Array(bodyBuf) } : {}),
    });
    const webRes = await app.fetch(webReq, env);
    const resHeaders: Record<string, string> = {};
    webRes.headers.forEach((value, key) => {
      resHeaders[key] = value;
    });
    if (!resHeaders['access-control-allow-origin']) {
      resHeaders['access-control-allow-origin'] = headers.get('origin') || '*';
    }
    const buf = Buffer.from(await webRes.arrayBuffer());
    await route.fulfill({
      status: webRes.status,
      headers: resHeaders,
      body: buf,
    });
  });

  await context.routeWebSocket('**/v1/sessions/*/ws**', async (wsRoute: WebSocketRoute) => {
    const httpUrl = wsRoute.url().replace(/^ws:\/\//i, 'http://').replace(/^wss:\/\//i, 'https://');
    const res = await app.fetch(
      new Request(httpUrl, {
        method: 'GET',
        headers: { Upgrade: 'websocket' },
      }),
      env
    );
    const inMemWs = (res as unknown as { webSocket?: InMemoryWebSocket }).webSocket;
    if (res.status !== 101 || !inMemWs) {
      wsRoute.close({ code: 1008, reason: `Upgrade failed (${res.status})` });
      return;
    }

    inMemWs.addEventListener('message', (evt) => {
      const data = (evt as { data?: unknown }).data;
      if (typeof data === 'string') {
        wsRoute.send(data);
      }
    });
    inMemWs.addEventListener('close', () => {
      wsRoute.close();
    });
    wsRoute.onMessage((msg) => {
      if (typeof msg === 'string') {
        inMemWs.send(msg);
      }
    });
    wsRoute.onClose(() => {
      if (inMemWs.readyState === 1) {
        inMemWs.close(1000, 'browser_closed');
      }
    });
    inMemWs.accept();
  });
}

let patientBaseUrl = process.env.PATIENT_URL ?? '';
let doctorBaseUrl = process.env.DOCTOR_URL ?? '';
const spawnedProcesses: ChildProcess[] = [];
let workerEnv: Env;

test.beforeAll(async () => {
  if (!patientBaseUrl) {
    const pPort = await getFreePort();
    patientBaseUrl = `http://127.0.0.1:${pPort}`;
    const pProc = startNextAppServer('patient', pPort);
    spawnedProcesses.push(pProc);
    await waitForNextReady(pProc, patientBaseUrl);
  }

  if (!doctorBaseUrl) {
    const dPort = await getFreePort();
    doctorBaseUrl = `http://127.0.0.1:${dPort}`;
    const dProc = startNextAppServer('doctor', dPort);
    spawnedProcesses.push(dProc);
    await waitForNextReady(dProc, doctorBaseUrl);
  }

  workerEnv = createInProcessWorkerEnv([
    new URL(patientBaseUrl).origin,
    new URL(doctorBaseUrl).origin,
  ]);
});

test.afterAll(async () => {
  for (const proc of spawnedProcesses) {
    proc.kill();
  }
});

test('Patient & Doctor coordinated smoke flow: consent -> intake chip confirm/edit/retry -> live confirming -> 3 meds dictate & Vani edit -> lock -> teach-back', async ({
  browser,
}) => {
  const doctorContext = await browser.newContext();
  const patientContext = await browser.newContext();
  await attachInProcessWorkerRoutes(doctorContext, workerEnv);
  await attachInProcessWorkerRoutes(patientContext, workerEnv);

  const doctorPage = await doctorContext.newPage();
  const patientPage = await patientContext.newPage();

  try {
    // 1. Doctor login -> Queue
    await doctorPage.goto(`${doctorBaseUrl}/login`);
    await doctorPage.getByTestId('login-clinic-id').fill('clinic_demo_pune');
    await doctorPage.getByTestId('login-passcode').fill('vani-demo-2026');
    await doctorPage.getByTestId('login-submit').click();
    await expect(doctorPage.getByTestId('patient-queue')).toBeVisible();

    // Create a session via Worker API using the doctor token from localStorage and map it to pt-meera
    const createdSession = await doctorPage.evaluate(async () => {
      const authRaw = window.localStorage.getItem('vani.doctor.auth.v1');
      const auth = authRaw ? (JSON.parse(authRaw) as { token: string }) : null;
      if (!auth?.token) throw new Error('Missing doctor auth token in localStorage');
      const res = await fetch('http://127.0.0.1:8787/v1/sessions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({ patientLabel: 'Meera Deshmukh', lang: 'mr-IN' }),
      });
      if (!res.ok) throw new Error(`Create session failed: ${res.status}`);
      const session = (await res.json()) as {
        sessionId: string;
        patientToken: string;
        patientUrl: string;
        qrPayload: string;
        expiresAt: number;
      };
      const existingMapRaw = window.localStorage.getItem('vani.doctor.sessionMap.v1');
      const existingMap = existingMapRaw ? (JSON.parse(existingMapRaw) as Record<string, unknown>) : {};
      existingMap['pt-meera'] = {
        sessionId: session.sessionId,
        patientToken: session.patientToken,
        patientUrl: session.patientUrl,
        qrPayload: session.qrPayload,
        expiresAt: session.expiresAt,
      };
      window.localStorage.setItem('vani.doctor.sessionMap.v1', JSON.stringify(existingMap));
      return session;
    });

    // Doctor opens patient consultation page
    await doctorPage.goto(`${doctorBaseUrl}/patient/pt-meera`);

    // 2. Patient opens session -> Consent -> Tap intake -> Chip confirm/retry/edit
    await patientPage.goto(
      `${patientBaseUrl}/s/${encodeURIComponent(createdSession.patientToken)}?s=${encodeURIComponent(createdSession.sessionId)}`
    );
    await expect(patientPage.getByTestId('consent-screen')).toBeVisible();
    await patientPage.getByTestId('consent-accept-btn').click();

    await expect(patientPage.getByTestId('intake-screen')).toBeVisible();
    const tapCard = patientPage.getByTestId('tap-fallback-card');
    if (!(await tapCard.isVisible())) {
      await patientPage.getByTestId('tap-fallback-toggle').click();
    }
    await patientPage.getByTestId('symptom-opt-fever').click();
    await patientPage.getByTestId('duration-chip-1').click();
    await patientPage.getByTestId('tap-fallback-submit').click();

    // First refine -> chip confirm screen; doctor sees "patient is confirming"
    await expect(patientPage.getByTestId('intake-confirm-screen')).toBeVisible();
    await expect(patientPage.getByTestId('chip-confirm-card')).toBeVisible();
    await expect(doctorPage.getByTestId('patient-confirming-indicator')).toBeVisible();

    // Patient rejects once (retry flow) then adds cough (fever remains selected) and edits chip
    await patientPage.getByTestId('retry-record-btn').click();
    await expect(patientPage.getByTestId('intake-screen')).toBeVisible();
    if (!(await tapCard.isVisible())) {
      await patientPage.getByTestId('tap-fallback-toggle').click();
    }
    const coughOpt = patientPage.getByTestId('symptom-opt-cough');
    if ((await coughOpt.getAttribute('aria-pressed')) !== 'true') {
      await coughOpt.click();
    }
    await expect(patientPage.getByTestId('tap-fallback-submit')).toBeEnabled();
    await patientPage.getByTestId('tap-fallback-submit').click();

    await expect(patientPage.getByTestId('chip-confirm-card')).toBeVisible();
    await patientPage.getByTestId('duration-preset-2').click();
    await patientPage.locator('[data-testid^="symptom-preset-"]:not([disabled])').first().click();
    await patientPage.getByTestId('confirm-approve-btn').click();

    // Patient enters waiting screen; doctor receives delivered brief with edited badge
    await expect(patientPage.getByTestId('waiting-screen')).toBeVisible();
    await expect(doctorPage.getByTestId('brief-delivery-badge')).toBeVisible();

    // 3. Doctor dictates 3 medicines (1 incomplete -> red flag), then applies "Vani" spoken edit, then manually locks
    const textarea = doctorPage.getByTestId('dictation-textarea');
    await textarea.fill(
      'Paracetamol 500mg BD after food 5 days, Cetirizine 10mg HS after food 5 days, Azithromycin 500mg'
    );
    await expect(doctorPage.getByText('Validation Red Flag')).toBeVisible({ timeout: 5000 });

    await textarea.fill(
      'Paracetamol 500mg BD after food 5 days, Cetirizine 10mg HS after food 5 days, Azithromycin 500mg OD after food 3 days'
    );
    await expect(doctorPage.getByText('Cross-Check Passed')).toBeVisible({ timeout: 5000 });

    await textarea.fill('Vani, change paracetamol to 3 days');
    await expect(doctorPage.getByTestId('manual-lock-button')).toBeEnabled({ timeout: 5000 });
    await doctorPage.getByTestId('manual-lock-button').click();
    await expect(doctorPage.getByTestId('locked-summary-400')).toBeVisible({ timeout: 5000 });

    // 4. Patient receives locked care plan -> starts teach-back -> passes
    await expect(patientPage.getByTestId('care-plan-screen')).toBeVisible({ timeout: 10_000 });
    await expect(patientPage.getByTestId('medicine-plan-card').first()).toBeVisible();
    await patientPage.getByTestId('start-teachback-btn').click();

    await expect(patientPage.getByTestId('teachback-screen')).toBeVisible();
    for (let itemIdx = 0; itemIdx < 3; itemIdx += 1) {
      const tbTapCard = patientPage.getByTestId('teachback-tap-card');
      if (!(await tbTapCard.isVisible())) {
        await patientPage.getByTestId('teachback-tap-toggle').click();
      }
      if (itemIdx === 0) {
        await patientPage.getByTestId('teachback-slot-M').click();
        await patientPage.getByTestId('teachback-slot-N').click();
      } else if (itemIdx === 1) {
        await patientPage.getByTestId('teachback-slot-N').click();
      } else {
        await patientPage.getByTestId('teachback-slot-M').click();
      }
      await patientPage.getByTestId('teachback-food-after').click();
      await patientPage.getByTestId('teachback-submit-btn').click();
      await expect(patientPage.getByTestId('teachback-pass-banner')).toBeVisible();
      await patientPage.getByTestId('teachback-next-btn').click();
    }

    await expect(patientPage.getByTestId('teachback-summary-screen')).toBeVisible();
  } finally {
    await patientContext.close();
    await doctorContext.close();
  }
});
