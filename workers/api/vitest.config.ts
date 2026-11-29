// purpose: Vitest configuration for @vani/api unit and integration tests with workspace alias fallback.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const currentDir = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@vani/funnel': resolve(currentDir, '../../packages/funnel/src/index.ts'),
      '@vani/parser': resolve(currentDir, '../../packages/parser/src/index.ts'),
      '@vani/refine': resolve(currentDir, '../../packages/refine/src/index.ts'),
      '@vani/schema': resolve(currentDir, '../../packages/schema/src/index.ts'),
      '@vani/session-room': resolve(currentDir, '../session-room/src/index.ts'),
      '@vani/templates': resolve(currentDir, '../../packages/templates/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
  },
});
