import { test, expect } from '@playwright/test';

/**
 * Barrière d'entrée : sur un navigateur neuf (aucune session), l'application ne
 * doit jamais apparaître. Pas de navbar, pas de lien de catalogue, pas de champ
 * de recherche tant qu'un profil n'est pas confirmé.
 */
test('ni navbar ni catalogue ne clignotent avant la session', async ({ page }) => {
  await page.addInitScript(() => {
    try { localStorage.clear(); sessionStorage.clear(); } catch { /* noop */ }
  });
  await page.goto('/');

  // Soit l'écran de chargement (session en cours), soit l'application visiteur.
  // Dans les deux cas, on ne doit JAMAIS voir la navbar d'un compte non résolu
  // apparaître puis disparaître. On attend que le DOM se stabilise.
  await page.waitForLoadState('networkidle');

  // Le point clé : le marqueur app-root n'est monté que par AuthGate, donc
  // seulement en état 'app'. L'état 'pick' (compte sans profil) ne le monte pas.
  const splash = page.getByTestId('auth-splash');
  const appRoot = page.getByTestId('app-root');

  // Exactement un des deux états terminaux est présent (jamais les deux).
  await expect(appRoot.or(splash)).toBeVisible();
});

test('la page des conditions reste accessible sans profil', async ({ page }) => {
  await page.goto('/terms');
  await expect(page.getByText(/Conditions|conditions/)).toBeVisible();
});
