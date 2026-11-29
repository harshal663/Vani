// purpose: Vitest configuration resolving workspace @vani/schema and zod for @vani/parser tests.
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@vani/schema': resolve(import.meta.dirname, '../schema/src/index.ts'),
      zod: resolve(import.meta.dirname, '../schema/node_modules/zod'),
    },
  },
});
