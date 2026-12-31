import { defineConfig, devices } from '@playwright/test';

/**
 * Tests E2E RÉELS contre la production Cloudflare + Render — AUCUN MOCK.
 *
 * Règle absolue (mission QA 2026-12) : les tests tapent la VRAIE prod avec le
 * VRAI catalogue Netfly et de VRAIS comptes (Supabase réel). Interdiction
 * totale des mocks, vidéos de preuve et labels « Preuve QA ». Un test qui ne
 * peut pas s'exécuter contre la prod (prod injoignable, amont indisponible,
 * titre absent du catalogue du jour) se marque `test.skip()` avec une
 * justification explicite — jamais remplacé par un mock.
 *
 * P5.9 (27/12) — SIMULATION D'APPAREIL OBLIGATOIRE : chaque bloqueur est testé
 * sur les profils device Playwright (Pixel 7 = Android de l'utilisateur,
 * Desktop Chrome = moteur identique à la WebView2 Windows, Galaxy Tab, iPhone).
 * Le projet `android` est le profil de référence : tap, viewport 412×915,
 * UA Android — le plus proche du comportement réel de l'utilisateur.
 *
 * Ces tests exécutent le build DÉPLOYÉ : il n'y a ni build ni webServer ici.
 */
const BASE_URL = process.env.PWA_BASE_URL || 'https://netfly.call0ff0007.workers.dev';

export default defineConfig({
  testDir: './e2e/real',
  // P5.9 : 90 s par test (les sources réelles de prod démarrent en 3-40 s
  // après le cache 24 h ; 60 s coupe trop tôt sur un dépôt lent).
  timeout: 90_000,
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
    video: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'android', use: { ...devices['Pixel 7'] } },
    { name: 'tablet', use: { ...devices['Galaxy Tab S4'] } },
    { name: 'iphone', use: { ...devices['iPhone 14'] } },
  ],
});
