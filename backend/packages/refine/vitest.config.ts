// purpose: Vitest configuration resolving workspace sibling @vani/schema and zod for @vani/refine tests.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const currentDir = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@vani/schema': resolve(currentDir, '../schema/src/index.ts'),
      zod: resolve(currentDir, '../schema/node_modules/zod'),
    },
  },
  test: {
    environment: 'node',
  },
});
