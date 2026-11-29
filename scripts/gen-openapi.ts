// purpose: Generate or verify docs/CONTRACTS/openapi.yaml from @vani/schema.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { stringify } from 'yaml';
import { buildOpenApiDocument } from '../backend/packages/schema/src/openapi.js';

const outPath = resolve(process.cwd(), 'docs/CONTRACTS/openapi.yaml');
const doc = buildOpenApiDocument();

// Verify every operation has at least one response with an example
for (const [path, methods] of Object.entries(doc.paths)) {
  for (const [method, op] of Object.entries(methods as Record<string, { responses?: Record<string, { content?: Record<string, { example?: unknown }> }> }>)) {
    const resps = Object.values(op.responses ?? {});
    const hasExample = resps.some((r) =>
      Object.values(r.content ?? {}).some((c) => c.example !== undefined)
    );
    if (!hasExample) {
      console.error(`Missing response example for ${method.toUpperCase()} ${path}`);
      process.exit(1);
    }
  }
}

const yamlText = `# Generated from packages/schema/src/openapi.ts — DO NOT EDIT MANUALLY\n${stringify(doc)}`;

if (process.argv.includes('--check')) {
  const current = readFileSync(outPath, 'utf8');
  if (current !== yamlText) {
    console.error('OpenAPI drift detected! Run: pnpm tsx scripts/gen-openapi.ts');
    process.exit(1);
  }
  console.log('OpenAPI contract verified: zero drift, all endpoints have examples.');
} else {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, yamlText, 'utf8');
  console.log('Generated docs/CONTRACTS/openapi.yaml');
}
