// purpose: Shared Next.js + In-Process Worker + WebSocket route harness and C4 loop-bound guard for Playwright E2E smoke specs.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserContext, Route, WebSocketRoute } from '@playwright/test';
import { InMemorySessionRoomNamespace, type InMemoryWebSocket } from '../../backend/workers/session-room/src/index.js';
import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
  D1ResultLike,
} from '../../backend/workers/api/src/db/types.js';
import { app } from '../../backend/workers/api/src/index.js';
import type { Env } from '../../backend/workers/api/src/middleware/context.js';
import { clearCatalogCache } from '../../backend/workers/api/src/routes/catalog.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(__dirname, '../..');

const SQL_INIT = readFileSync(resolve(REPO_ROOT, 'backend/migrations/0001_init.sql'), 'utf8');
const SQL_SEED = readFileSync(resolve(REPO_ROOT, 'backend/migrations/0002_seed.sql'), 'utf8');

/**
 * C4 loop-bound assertion guard: prevents infinite retries or teach-back loops in automated smoke specs.
 */
export function assertLoopBound(iteration: number, maxIterations: number, label: string): void {
  if (!Number.isInteger(iteration) || iteration < 0 || iteration >= maxIterations) {
    throw new Error(
      `Loop bound exceeded in ${label}: iteration ${iteration} >= max ${maxIterations}`
    );
  }
}

export class NodeSqliteD1Shim implements D1DatabaseLike {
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

export class InMemoryKvMock {
  readonly store = new Map<string, string>();
  async get(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }
  async put(key: string, value: string): Promise<void> {
    this.store.set(key, value);
  }
}

export function getFreePort(): Promise<number> {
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

/**
 * Waits for Next.js stdout `Ready in` event without any polling loop or arbitrary sleep.
 */
export function waitForNextReady(
  proc: ChildProcess,
  url: string,
  timeoutMs = 30_000
): Promise<void> {
  if (proc.exitCode !== null) {
    return Promise.reject(new Error(`Next.js server at ${url} exited early (${proc.exitCode})`));
  }

  return new Promise<void>((resolveReady, rejectReady) => {
    let stdoutBuf = '';
    let stderrBuf = '';
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      proc.stdout?.off('data', onStdout);
      proc.stderr?.off('data', onStderr);
      proc.off('exit', onExit);
      proc.off('error', onError);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      rejectReady(err);
    };

    const succeed = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolveReady();
    };

    const onStdout = (chunk: Buffer | string) => {
      stdoutBuf += String(chunk);
      if (/Ready in\b/i.test(stdoutBuf)) {
        succeed();
      }
    };

    const onStderr = (chunk: Buffer | string) => {
      stderrBuf += String(chunk);
    };

    const onExit = (code: number | null) => {
      fail(new Error(`Next.js server at ${url} exited (${code}): ${stderrBuf || stdoutBuf}`));
    };

    const onError = (err: Error) => {
      fail(new Error(`Next.js server at ${url} failed to spawn: ${err.message}`));
    };

    const timer = setTimeout(() => {
      fail(new Error(`Timed out after ${timeoutMs}ms waiting for Next.js server Ready in at ${url}. stderr=${stderrBuf}`));
    }, timeoutMs);

    proc.stdout?.on('data', onStdout);
    proc.stderr?.on('data', onStderr);
    proc.once('exit', onExit);
    proc.once('error', onError);
  });
}

export function startNextAppServer(appDirName: 'patient' | 'doctor', port: number): ChildProcess {
  const appDir = resolve(REPO_ROOT, 'frontend', appDirName);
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

export interface SmokeWorkerEnvOptions {
  translateProvider?: 'fixture' | 'pending';
}

export function createInProcessWorkerEnv(
  extraOrigins: string[] = [],
  options: SmokeWorkerEnvOptions = {}
): Env {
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
    TRANSLATE_PROVIDER: options.translateProvider ?? 'fixture',
    DICTIONARY_VERSION: '1.0.0-synthetic',
    TEMPLATE_VERSION: '1.0.0-mr',
    SESSION_TTL_HOURS: '72',
    SESSION_SECRET: 'playwright-smoke-session-secret',
    CLINIC_PASSCODE_SALT: 'smoke-salt',
    CLINIC_DEMO_PASSCODE: 'vani-demo-2026',
    DB: d1 as unknown as Env['DB'],
    CONFIG_KV: kv as unknown as Env['CONFIG_KV'],
    SESSION_ROOM: doNs as unknown as Env['SESSION_ROOM'],
  };
}

export async function attachInProcessWorkerRoutes(context: BrowserContext, env: Env): Promise<void> {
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

    inMemWs.addEventListener('message', (evt: unknown) => {
      const data = (evt as { data?: unknown })?.data;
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

export interface SmokeAppServers {
  patientBaseUrl: string;
  doctorBaseUrl: string;
  stop: () => void;
}

export async function startSmokeServers(opts: { needDoctor?: boolean; needPatient?: boolean } = {}): Promise<SmokeAppServers> {
  const needPatient = opts.needPatient ?? true;
  const needDoctor = opts.needDoctor ?? true;
  const spawned: ChildProcess[] = [];

  let patientBaseUrl = process.env.PATIENT_URL ?? '';
  let doctorBaseUrl = process.env.DOCTOR_URL ?? '';

  try {
    if (needPatient && !patientBaseUrl) {
      const pPort = await getFreePort();
      patientBaseUrl = `http://127.0.0.1:${pPort}`;
      const pProc = startNextAppServer('patient', pPort);
      spawned.push(pProc);
      await waitForNextReady(pProc, patientBaseUrl);
    }

    if (needDoctor && !doctorBaseUrl) {
      const dPort = await getFreePort();
      doctorBaseUrl = `http://127.0.0.1:${dPort}`;
      const dProc = startNextAppServer('doctor', dPort);
      spawned.push(dProc);
      await waitForNextReady(dProc, doctorBaseUrl);
    }
  } catch (err) {
    for (const proc of spawned) {
      proc.kill();
    }
    throw err;
  }

  return {
    patientBaseUrl,
    doctorBaseUrl,
    stop: () => {
      for (const proc of spawned) {
        proc.kill();
      }
    },
  };
}

export function readWavFixture(filename: string): Uint8Array {
  return new Uint8Array(readFileSync(resolve(REPO_ROOT, 'tests/fixtures/wav', filename)));
}

export async function loginDemoDoctor(env: Env): Promise<{ token: string; clinicId: string; doctorId: string }> {
  const res = await app.fetch(
    new Request('http://127.0.0.1:8787/v1/clinics/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clinicId: 'clinic_demo_pune', passcode: 'vani-demo-2026' }),
    }),
    env
  );
  if (!res.ok) {
    throw new Error(`Demo clinic login failed (${res.status}): ${await res.text()}`);
  }
  return (await res.json()) as { token: string; clinicId: string; doctorId: string };
}

export async function createWorkerSession(
  env: Env,
  doctorToken: string,
  patientLabel = 'Meera Deshmukh',
  lang: 'mr-IN' | 'hi-IN' | 'en-IN' = 'mr-IN'
): Promise<{ sessionId: string; patientToken: string; patientUrl: string; qrPayload: string; expiresAt: number }> {
  const res = await app.fetch(
    new Request('http://127.0.0.1:8787/v1/sessions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${doctorToken}`,
      },
      body: JSON.stringify({ patientLabel, lang }),
    }),
    env
  );
  if (!res.ok) {
    throw new Error(`Create session failed (${res.status}): ${await res.text()}`);
  }
  return (await res.json()) as {
    sessionId: string;
    patientToken: string;
    patientUrl: string;
    qrPayload: string;
    expiresAt: number;
  };
}
