import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@vani/shared': resolve(__dirname, 'packages/shared/src/index.ts'),
      '@vani/schema': resolve(__dirname, 'packages/schema/src/index.ts'),
      '@vani/dictionary': resolve(__dirname, 'packages/dictionary/src/index.ts'),
      '@vani/safety': resolve(__dirname, 'packages/safety/src/index.ts'),
      '@vani/dictation': resolve(__dirname, 'packages/dictation/src/index.ts'),
      '@vani/parser': resolve(__dirname, 'packages/parser/src/index.ts'),
      '@vani/patient-intelligence': resolve(__dirname, 'packages/patient-intelligence/src/index.ts'),
      '@vani/templates': resolve(__dirname, 'packages/templates/src/index.ts'),
      '@vani/teachback': resolve(__dirname, 'packages/teachback/src/index.ts'),
      '@vani/api-client': resolve(__dirname, 'packages/api-client/src/index.ts'),
    },
  },
  test: {
    globals: false,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 15000,
  },
});
