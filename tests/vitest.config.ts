// purpose: Vitest configuration for root contract and negative tests resolving all workspace packages.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const currentDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(currentDir, '..');

export default defineConfig({
  root: repoRoot,
  resolve: {
    alias: {
      '@vani/api': resolve(repoRoot, 'backend/workers/api/src/index.ts'),
      '@vani/api-client': resolve(repoRoot, 'backend/packages/api-client/src/index.ts'),
      '@vani/funnel': resolve(repoRoot, 'backend/packages/funnel/src/index.ts'),
      '@vani/parser': resolve(repoRoot, 'backend/packages/parser/src/index.ts'),
      '@vani/refine': resolve(repoRoot, 'backend/packages/refine/src/index.ts'),
      '@vani/schema': resolve(repoRoot, 'backend/packages/schema/src/index.ts'),
      '@vani/session-room': resolve(repoRoot, 'backend/workers/session-room/src/index.ts'),
      '@vani/templates': resolve(repoRoot, 'backend/packages/templates/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 15000,
  },
});
