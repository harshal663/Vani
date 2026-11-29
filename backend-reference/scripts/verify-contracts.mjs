import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const FORBIDDEN_PATTERNS = [
  /from\s+['"]node:/,
  /require\(['"]node:/,
  /cloudflare:workers/,
  /D1Database/,
  /DurableObject/,
  /GOOGLE_STT_API_KEY/,
  /GOOGLE_TTS_API_KEY/,
  /GOOGLE_TRANSLATION_API_KEY/,
  /TOKEN_PEPPER/,
  /process\.env/,
];

const BROWSER_SAFE_PACKAGES = [
  'packages/shared',
  'packages/schema',
  'packages/dictionary',
  'packages/safety',
  'packages/dictation',
  'packages/parser',
  'packages/patient-intelligence',
  'packages/templates',
  'packages/teachback',
  'packages/api-client',
];

function collectTsFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (full.endsWith('.ts')) {
      results.push(full);
    }
  }
  return results;
}

let violations = 0;
for (const pkg of BROWSER_SAFE_PACKAGES) {
  const srcDir = resolve(process.cwd(), pkg, 'src');
  for (const file of collectTsFiles(srcDir)) {
    const content = readFileSync(file, 'utf8');
    for (const pat of FORBIDDEN_PATTERNS) {
      if (pat.test(content)) {
        console.error(`[CONTRACT VIOLATION] Forbidden server/Node/secret reference ${pat} in ${file}`);
        violations += 1;
      }
    }
  }
}

if (violations > 0) {
  console.error(`Failed with ${violations} browser-purity contract violation(s).`);
  process.exit(1);
}

console.log(`Verified ${BROWSER_SAFE_PACKAGES.length} browser-compatible packages: 0 Worker/Node/secret imports.`);
