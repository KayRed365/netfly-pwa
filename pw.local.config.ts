import { defineConfig, devices } from '@playwright/test';

/** Tests E2E RÉELS contre le dev server local (4178) — même code que la prod,
 * mêmes vrais comptes Supabase, même vrai catalogue. Zéro mock. */
const BASE_URL = process.env.PWA_BASE_URL || 'http://127.0.0.1:4178';

export default defineConfig({
  testDir: './e2e/real',
  testMatch: /_tmp-.*\.spec\.ts/,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: BASE_URL, trace: 'off', ...devices['Desktop Chrome'] },
  projects: [{ name: 'chromium-local-real', use: { ...devices['Desktop Chrome'] } }],
});
