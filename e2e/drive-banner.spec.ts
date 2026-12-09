import { test, expect } from '@playwright/test';

/**
 * Bannière Drive : un visiteur sans compte ne doit jamais la voir. (Le cas
 * « compte connecté » est couvert unitairement par shouldShowDriveBanner.)
 */
test('pas de bannière Drive pour un visiteur', async ({ page }) => {
  await page.addInitScript(() => {
    try { localStorage.clear(); localStorage.setItem('nf_app_promo_off', '1'); } catch { /* noop */ }
  });
  await page.goto('/');
  await expect(page.getByTestId('app-root')).toBeVisible();
  await expect(page.getByTestId('drive-banner')).toHaveCount(0);
});
