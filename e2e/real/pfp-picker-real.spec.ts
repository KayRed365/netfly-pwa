import { test, expect } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession } from './helpers-real';

/**
 * BUG 3 (QA réelle 2026-12) — « Changer la photo » depuis Gérer les profils.
 *
 * Exigence : TOUS les points d'entrée (navbar, gate « Qui regarde ? »,
 * formulaire de création/édition) ouvrent le MÊME pfp-picker complet —
 * grille de photos + « Depuis la galerie » + « Prendre une photo » +
 * compteur « N disponibles » — et JAMAIS un <input type="file"> nu.
 *
 * ZÉRO MOCK : vraie prod Railway, vrai compte Supabase, vrai catalogue d'icônes
 * (R2 réel via le proxy /pfp). Skip justifié si la prod est indisponible.
 */
test('Gérer les profils : « Changer la photo » ouvre le picker complet', async ({ page }) => {
  // 0. Prod réelle joignable, sinon SKIP justifié.
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  // 1. Vrai compte, SANS profil actif : la gate « Qui regarde ? » s'affiche.
  let token = '';
  try {
    const account = await createRealAccount();
    token = account.token;
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible (Supabase prod) : ${String(e)}`);
    return;
  }
  await installRealSession(page, token, null);

  // 2. La gate réelle.
  await page.goto('/');
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  await expect(page.locator('.pf-overlay')).toBeVisible({ timeout: 20_000 });

  // 3. « Gérer les profils » -> mode gestion -> carte du profil -> formulaire.
  await page.getByRole('button', { name: 'Gérer les profils' }).click();
  await page.locator('.pf-card').first().click();
  await expect(page.getByRole('button', { name: 'Changer la photo' })).toBeVisible({ timeout: 15_000 });

  // 4. Le formulaire doit ouvrir le PICKER COMPLET — pas un input file nu.
  await page.getByRole('button', { name: 'Changer la photo' }).click();
  const dialog = page.locator('.pfp-dialog');
  await expect(dialog, 'le pfp-picker complet doit s\'afficher').toBeVisible({ timeout: 15_000 });

  // 5. Contenu exigé du picker : grille + galerie + caméra + compteur.
  await expect(dialog.getByText('Depuis la galerie')).toBeVisible();
  await expect(dialog.getByText('Prendre une photo')).toBeVisible();
  await expect(dialog.locator('.pfp-count')).toContainText('disponibles');
  // Les deux inputs file cachés du picker (galerie/caméra) sont légitimes —
  // ce qui est interdit, c'est que le FORMULAIRE ouvre l'explorateur de
  // fichiers directement sans passer par ce picker.
  await expect(dialog.locator('.pfp-item').first()).toBeVisible({ timeout: 20_000 });

  // 6. La recherche du picker fonctionne (régression setQState : l'ancien code
  //    référençait un setter inexistant -> ReferenceError à chaque frappe).
  await page.locator('[data-testid="pfp-search"]').fill('toy');
  await expect
    .poll(async () => page.locator('.pfp-dialog .pfp-item').count(), { timeout: 15_000 })
    .toBeGreaterThan(0);
});
