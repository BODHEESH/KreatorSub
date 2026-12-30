import { defineConfig, devices } from '@playwright/test';

// Expects the platform to be running (pnpm app). Uses the installed Chrome, which can play H.264.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  workers: 2,
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  outputDir: '.data/e2e',
  use: {
    baseURL: process.env.E2E_URL ?? 'http://localhost:3000',
    channel: 'chrome',
    actionTimeout: 15_000,
    navigationTimeout: 20_000,
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1366, height: 768 } } },
    { name: 'phone', use: { ...devices['Pixel 7'], channel: 'chrome' }, testIgnore: /journey/ },
  ],
});
