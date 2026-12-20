import { defineConfig, devices } from '@playwright/test';

/**
 * Tests E2E RÉELS contre la production Railway — AUCUN MOCK.
 *
 * Règle absolue (mission QA 2026-12) : les tests tapent la VRAIE prod avec le
 * VRAI catalogue Netfly et de VRAIS comptes (Supabase réel). Interdiction
 * totale des mocks, vidéos de preuve et labels « Preuve QA ». Un test qui ne
 * peut pas s'exécuter contre la prod (prod injoignable, amont indisponible,
 * titre absent du catalogue du jour) se marque `test.skip()` avec une
 * justification explicite — jamais remplacé par un mock.
 *
 * Ces tests exécutent le build DÉPLOYÉ : il n'y a ni build ni webServer ici.
 */
const BASE_URL = process.env.PWA_BASE_URL || 'https://netfly-pwa-temp-production.up.railway.app';

export default defineConfig({
  testDir: './e2e/real',
  timeout: 150_000,
  expect: { timeout: 15_000 },
  // Comptes et prod réels : exécution séquentielle polie, un retry en cas de
  // hoquet réseau légitime.
  fullyParallel: false,
  workers: 1,
  retries: 1,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-real' }], ['json', { outputFile: 'report-real.json' }]],
  use: {
    // 2.1 (debug 20/12) : le SW precache sert un bundle périmé entre deux
    // rebuilds du rig — bloqué dans les tests pour toujours lire dist/ à jour.
    serviceWorkers: 'block',
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
  },
  projects: [{ name: 'chromium-real-prod', use: { ...devices['Desktop Chrome'] } }],
});
