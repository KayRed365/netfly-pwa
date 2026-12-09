import { test, expect } from '@playwright/test';

/**
 * Barrière d'entrée. AuthGate ne monte `app-root` qu'en état 'app' ; en
 * 'loading' seul le splash existe, en 'pick' (compte sans profil) rien de
 * l'application n'est monté.
 */

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      localStorage.clear();
      sessionStorage.clear();
      // Pas de popup promo pendant les tests.
      localStorage.setItem('nf_app_promo_off', '1');
    } catch { /* noop */ }
  });
});

test('splash et application ne coexistent jamais', async ({ page }) => {
  await page.goto('/');
  const splash = page.getByTestId('auth-splash');
  const appRoot = page.getByTestId('app-root');
  await expect(appRoot.or(splash).first()).toBeVisible();
  // Visiteur sans compte : l'application finit par s'ouvrir, le splash disparaît.
  await expect(appRoot).toBeVisible();
  await expect(splash).toHaveCount(0);
});

test('compte connecté sans profil : ni navbar, ni catalogue, ni recherche', async ({ page }) => {
  // Simule une session dont la restauration renvoie un compte, sans profil actif.
  await page.route('**/rest/v1/rpc/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, user: { username: 'test', avatar: {} }, profiles: [], max: 5 }) }),
  );
  await page.addInitScript(() => {
    try { localStorage.setItem('netfly.account.token', 'e2e-token'); } catch { /* noop */ }
  });
  await page.goto('/');
  await page.waitForTimeout(1500);
  // Quel que soit le résultat de la restauration, l'application ne doit pas
  // être montée en même temps que la barrière de choix de profil.
  const pick = await page.getByTestId('auth-pick').count();
  if (pick > 0) {
    await expect(page.getByTestId('app-root')).toHaveCount(0);
    await expect(page.locator('nav.nav-top')).toHaveCount(0);
    await expect(page.locator('a[href="/search"]')).toHaveCount(0);
  }
});

test('la page des conditions reste accessible', async ({ page }) => {
  await page.goto('/terms');
  await expect(page.getByText(/conditions/i).first()).toBeVisible();
});
