import { defineConfig, devices } from '@playwright/test';

/**
 * Les tests tapent sur le build de production servi localement (`vite preview`).
 * La fenêtre native charge la même URL : tester la PWA couvre les deux, en plus
 * rapide et plus fiable que tauri-driver.
 */
export default defineConfig({
  testDir: './e2e',
  // Les tests RÉELS (e2e/real) tapent la prod déployée : ils sont exclus de ce
  // banc local et exécutés par playwright.prod.config.ts (CI e2e-real).
  testIgnore: ['**/real/**'],
  timeout: 30_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'on-first-retry',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4173',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
