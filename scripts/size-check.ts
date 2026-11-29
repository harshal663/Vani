// purpose: Measure gzipped bundle sizes for @vani/api, @vani/parser, @vani/patient, and @vani/doctor against Cloudflare Worker thresholds.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

interface EsbuildModule {
  build: (options: Record<string, unknown>) => Promise<unknown>;
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
const API_LIMIT_KIB = 1024; // 1 MiB
const HARD_LIMIT_KIB = 2867.2; // 2.8 MiB
const PARSER_LIMIT_KB = 150; // 150 KB gzipped

function loadEsbuild(): EsbuildModule {
  const req = createRequire(import.meta.url);
  try {
    return req('esbuild') as EsbuildModule;
  } catch {
    const pnpmStore = resolve(REPO_ROOT, 'node_modules/.pnpm');
    if (existsSync(pnpmStore)) {
      const candidates = readdirSync(pnpmStore)
        .filter((name) => name.startsWith('esbuild@'))
        .sort()
        .reverse();
      for (const dir of candidates) {
        const entry = join(pnpmStore, dir, 'node_modules/esbuild/lib/main.js');
        if (existsSync(entry)) {
          return req(entry) as EsbuildModule;
        }
      }
    }
    throw new Error('Could not resolve esbuild from workspace node_modules.');
  }
}

function walkBundleFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkBundleFiles(full));
    } else if (
      entry.isFile() &&
      /\.(js|mjs|cjs|wasm)$/i.test(entry.name) &&
      !entry.name.endsWith('.map') &&
      !entry.name.endsWith('.nft.json')
    ) {
      results.push(full);
    }
  }
  return results;
}

function measureFiles(files: string[]): { rawBytes: number; gzipBytes: number } {
  let rawBytes = 0;
  let gzipBytes = 0;
  for (const file of files) {
    const buf = readFileSync(file);
    rawBytes += buf.byteLength;
    gzipBytes += gzipSync(buf, { level: 9 }).byteLength;
  }
  return { rawBytes, gzipBytes };
}

function measureNextApp(appName: 'patient' | 'doctor'): {
  app: string;
  basis: string;
  fileCount: number;
  rawKiB: number;
  gzipKiB: number;
} {
  const appDir = resolve(REPO_ROOT, 'frontend', appName);
  const openNextDir = join(appDir, '.open-next');
  const nextServerDir = join(appDir, '.next/server');

  let targetDir: string;
  let basis: string;
  if (existsSync(openNextDir)) {
    targetDir = openNextDir;
    basis = `frontend/${appName}/.open-next (server/worker artifacts)`;
  } else if (existsSync(nextServerDir)) {
    targetDir = nextServerDir;
    basis = `frontend/${appName}/.next/server (compiled Next.js server artifacts)`;
  } else {
    throw new Error(
      `No built artifacts found for @vani/${appName}. Expected .open-next or .next/server. Run pnpm build first.`
    );
  }

  const files = walkBundleFiles(targetDir);
  if (files.length === 0) {
    throw new Error(`No JS/WASM bundle files found in ${targetDir}.`);
  }

  const { rawBytes, gzipBytes } = measureFiles(files);
  return {
    app: appName,
    basis,
    fileCount: files.length,
    rawKiB: Number((rawBytes / 1024).toFixed(2)),
    gzipKiB: Number((gzipBytes / 1024).toFixed(2)),
  };
}

async function measureApiWorker(): Promise<{
  basis: string;
  rawKiB: number;
  gzipKiB: number;
}> {
  const esbuild = loadEsbuild();
  const tempDir = mkdtempSync(join(tmpdir(), 'vani-size-check-'));
  const outfile = join(tempDir, 'api-worker.mjs');

  try {
    await esbuild.build({
      entryPoints: [resolve(REPO_ROOT, 'backend/workers/api/src/index.ts')],
      bundle: true,
      minify: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      conditions: ['workerd', 'worker', 'browser', 'module'],
      external: ['cloudflare:*', 'node:*'],
      alias: {
        '@vani/funnel': resolve(REPO_ROOT, 'backend/packages/funnel/src/index.ts'),
        '@vani/parser': resolve(REPO_ROOT, 'backend/packages/parser/src/index.ts'),
        '@vani/refine': resolve(REPO_ROOT, 'backend/packages/refine/src/index.ts'),
        '@vani/schema': resolve(REPO_ROOT, 'backend/packages/schema/src/index.ts'),
        '@vani/session-room': resolve(REPO_ROOT, 'backend/workers/session-room/src/index.ts'),
        '@vani/templates': resolve(REPO_ROOT, 'backend/packages/templates/src/index.ts'),
      },
      outfile,
      logLevel: 'silent',
    });

    const buf = readFileSync(outfile);
    const gz = gzipSync(buf, { level: 9 });
    return {
      basis: 'esbuild minified ESM bundle of backend/workers/api/src/index.ts (gzip level 9)',
      rawKiB: Number((buf.byteLength / 1024).toFixed(2)),
      gzipKiB: Number((gz.byteLength / 1024).toFixed(2)),
    };
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

async function measureParserBundle(): Promise<{
  basis: string;
  rawKB: number;
  gzipKB: number;
  gzipKiB: number;
}> {
  const esbuild = loadEsbuild();
  const tempDir = mkdtempSync(join(tmpdir(), 'vani-parser-size-'));
  const outfile = join(tempDir, 'parser.mjs');

  try {
    await esbuild.build({
      entryPoints: [resolve(REPO_ROOT, 'backend/packages/parser/src/index.ts')],
      bundle: true,
      minify: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      conditions: ['browser', 'module'],
      alias: {
        '@vani/schema': resolve(REPO_ROOT, 'backend/packages/schema/src/index.ts'),
      },
      outfile,
      logLevel: 'silent',
    });

    const buf = readFileSync(outfile);
    const gz = gzipSync(buf, { level: 9 });
    return {
      basis: 'esbuild minified ESM bundle of backend/packages/parser/src/index.ts (gzip level 9)',
      rawKB: Number((buf.byteLength / 1000).toFixed(2)),
      gzipKB: Number((gz.byteLength / 1000).toFixed(2)),
      gzipKiB: Number((gz.byteLength / 1024).toFixed(2)),
    };
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const api = await measureApiWorker();
  const parser = await measureParserBundle();
  const patient = measureNextApp('patient');
  const doctor = measureNextApp('doctor');

  console.log(`api_gzip_kib=${api.gzipKiB} (raw_kib=${api.rawKiB}; basis: ${api.basis})`);
  console.log(
    `parser_gzip_kb=${parser.gzipKB} (gzip_kib=${parser.gzipKiB}; raw_kb=${parser.rawKB}; basis: ${parser.basis})`
  );
  console.log(
    `patient_gzip_kib=${patient.gzipKiB} (raw_kib=${patient.rawKiB}; files=${patient.fileCount}; basis: ${patient.basis})`
  );
  console.log(
    `doctor_gzip_kib=${doctor.gzipKiB} (raw_kib=${doctor.rawKiB}; files=${doctor.fileCount}; basis: ${doctor.basis})`
  );

  const failures: string[] = [];
  if (api.gzipKiB > API_LIMIT_KIB) {
    failures.push(`api_gzip_kib (${api.gzipKiB} KiB) exceeds ${API_LIMIT_KIB} KiB (1 MiB)`);
  }
  if (parser.gzipKB > PARSER_LIMIT_KB) {
    failures.push(`parser_gzip_kb (${parser.gzipKB} KB) exceeds ${PARSER_LIMIT_KB} KB`);
  }
  for (const [name, kib] of [
    ['api_gzip_kib', api.gzipKiB],
    ['patient_gzip_kib', patient.gzipKiB],
    ['doctor_gzip_kib', doctor.gzipKiB],
  ] as const) {
    if (kib > HARD_LIMIT_KIB) {
      failures.push(`${name} (${kib} KiB) exceeds ${HARD_LIMIT_KIB} KiB (2.8 MiB)`);
    }
  }

  if (failures.length > 0) {
    console.error(`Size check FAILED:\n- ${failures.join('\n- ')}`);
    process.exit(1);
  }

  console.log('Size check PASSED: all bundles within Cloudflare Worker limits.');
}

main().catch((err) => {
  console.error('Size check error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
