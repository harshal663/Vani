// purpose: Generate deterministic sorted REPO_MAP.md from source file headers and exports.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOTS = ['backend/packages', 'backend/workers', 'backend/migrations', 'scripts', 'tests', 'frontend/doctor', 'frontend/patient'];
const IGNORE_DIRS = new Set(['node_modules', '.next', '.open-next', 'dist', '.wrangler', '.git', '.venv']);

function collectFiles(dir: string, acc: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir).sort();
  } catch {
    return acc;
  }
  for (const entry of entries) {
    if (IGNORE_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      collectFiles(full, acc);
    } else if (/\.(ts|tsx|sql|mjs)$/.test(entry)) {
      acc.push(full);
    }
  }
  return acc;
}

function extractPurpose(content: string): string {
  const firstLine = content.split(/\r?\n/, 1)[0]?.trim() ?? '';
  const match = firstLine.match(/^(?:\/\/|--)\s*purpose:\s*(.+)$/i);
  return match?.[1]?.trim() ?? 'source module';
}

function extractExports(content: string): string {
  const exports = new Set<string>();
  for (const m of content.matchAll(/export\s+(?:async\s+)?(?:function|const|class|type|interface|enum)\s+([A-Za-z0-9_]+)/g)) {
    if (m[1]) exports.add(m[1]);
  }
  if (/export\s+default\b/.test(content)) exports.add('default');
  return exports.size > 0 ? [...exports].sort().join(', ') : '-';
}

const cwd = process.cwd();
const files = ROOTS.flatMap((r) => collectFiles(resolve(cwd, r)))
  .map((f) => relative(cwd, f).replace(/\\/g, '/'))
  .sort((a, b) => a.localeCompare(b));

const lines = [
  '# Repository File Map',
  '',
  '| Path | Purpose | Exported Symbols |',
  '| --- | --- | --- |',
  ...files.map((rel) => {
    const text = readFileSync(resolve(cwd, rel), 'utf8');
    return `| \`${rel}\` | ${extractPurpose(text).replace(/\|/g, '/')} | ${extractExports(text)} |`;
  }),
  '',
];

writeFileSync(resolve(cwd, 'docs/REPO_MAP.md'), lines.join('\n'), 'utf8');
console.log(`Generated docs/REPO_MAP.md (${files.length} files).`);
