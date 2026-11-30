// purpose: Playwright configuration for live E2E verification specs (@live) under tests/live.
import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

const chromeExe = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const edgeExe = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const macChromeExe = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export const resolvedLiveBrowserChannel =
  existsSync(chromeExe) || existsSync(macChromeExe)
    ? 'chrome'
    : existsSync(edgeExe)
      ? 'msedge'
      : undefined;

export default defineConfig({
  testDir: './tests/live',
  workers: 1,
  timeout: 120_000,
  retries: 0,
  projects: [
    {
      name: 'live',
      grep: /@live/,
    },
  ],
  use: {
    headless: process.env.PLAYWRIGHT_HEADLESS !== 'false',
    viewport: { width: 1280, height: 800 },
    trace: 'retain-on-failure',
    permissions: ['microphone'],
    ...(resolvedLiveBrowserChannel ? { channel: resolvedLiveBrowserChannel } : {}),
  },
});
