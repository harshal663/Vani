// purpose: Vitest configuration for @vani/session-room unit tests.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const currentDir = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    environment: 'node',
  },
  resolve: {
    alias: {
      '@vani/schema': resolve(currentDir, '../../packages/schema/src/index.ts'),
      zod: resolve(currentDir, '../../packages/schema/node_modules/zod'),
    },
  },
});
