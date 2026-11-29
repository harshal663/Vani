// purpose: Playwright configuration for Vani frontend UI smoke tests under tests/e2e.
import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

const chromeExe = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const edgeExe = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const resolvedChannel = existsSync(chromeExe)
  ? 'chrome'
  : existsSync(edgeExe)
    ? 'msedge'
    : undefined;

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 90_000,
  retries: 0,
  use: {
    headless: true,
    viewport: { width: 1280, height: 800 },
    ...(resolvedChannel ? { channel: resolvedChannel } : {}),
  },
});
