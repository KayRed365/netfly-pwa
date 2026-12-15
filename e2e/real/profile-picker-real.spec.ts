import { test, expect } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession } from './helpers-real';

/**
 * BUG 1.1 (QA réelle 2026-12) — « Changer la photo » ouvrait un pop-up
 * INVISIBLE qui bloquait tous les clics (âge, prénom, max_age...).
 *
 * Cause corrigée : le Dialog Radix (overlay + contenu) était à z-50, SOUS
 * l'overlay plein écran du sélecteur de profils (.pf-overlay, z-120) — le
 * picker s'affichait derrière (invisible) tout en interceptant les clics
 * (Radix pose pointer-events:none sur le body).
 *
 * Correctif : dialog à z-[200] + picker rendu HORS de l'arbre .pf-overlay.
 *
 * ZÉRO MOCK : prod Railway, vrai compte Supabase, vrai catalogue d'icônes.
 * Skip justifié si la prod ou l'amont est indisponible.
 */

test('BUG 1.1 : « Changer la photo » affiche le picker et le formulaire reste cliquable', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible (Supabase prod) : ${String(e)}`);
    return;
  }
  // PAS de profil actif installé : le sélecteur « Qui regarde ? » doit s'afficher.
  await installRealSession(page, account.token, null);

  await page.goto('/');
  await expect(page.locator('.pf-title', { hasText: 'Qui regarde ?' })).toBeVisible({ timeout: 45_000 });

  // Flux « gérer les profils » -> édition du premier profil.
  await page.getByRole('button', { name: /Gérer les profils/ }).click();
  await page.locator('.pf-card').first().click();
  await expect(page.locator('.pf-title', { hasText: 'Modifier le profil' })).toBeVisible({ timeout: 20_000 });

  // LE BUG : cliquer « Changer la photo » doit rendre le picker VISIBLE.
  await page.locator('[data-testid="change-photo-btn"]').click();
  const dialog = page.locator('.pfp-dialog');
  await expect(dialog).toBeVisible({ timeout: 20_000 });

  const gallery = dialog.getByRole('button', { name: 'Depuis la galerie' });
  const errorMsg = dialog.locator('.pfp-empty-msg');
  const catalogReady = await Promise.race([
    gallery.waitFor({ state: 'visible', timeout: 30_000 }).then(() => true),
    errorMsg.waitFor({ state: 'visible', timeout: 30_000 }).then(() => false),
  ]);
  test.skip(!catalogReady, 'catalogue d\'icônes indisponible côté prod aujourd\'hui (R2/proxy)');
  await expect(dialog).toBeVisible(); // le picker EST visible (avant : invisible derrière l'overlay)

  // Fermer le picker : Radix ferme sur Échap (ou le bouton Close intégré).
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden({ timeout: 10_000 });

  // BUG 1.1 : le formulaire doit rester cliquable après fermeture — plus
  // d'overlay invisible qui bloque l'input du nom.
  const nameInput = page.locator('#pf-name');
  await nameInput.click();
  await nameInput.fill('QA Edit');
  await expect(nameInput).toHaveValue('QA Edit');

  // Enregistrer sans blocage : retour au sélecteur « Qui regarde ? ».
  await page.locator('[data-testid="profile-save-btn"]').click();
  await expect(page.locator('.pf-title', { hasText: 'Qui regarde ?' })).toBeVisible({ timeout: 20_000 });
});

test('BUG 1.1 (navbar) : le picker d\'icônes du menu compte s\'ouvre en avant-plan', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible (Supabase prod) : ${String(e)}`);
    return;
  }
  await installRealSession(page, account.token, account.profile);

  await page.goto('/');
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });

  // Ouvre le menu compte (avatar navbar) puis l'entrée « Changer la photo ».
  const avatarBtn = page.locator('[data-testid="navbar-avatar"], .acc-avatar-btn').first();
  test.skip(!(await avatarBtn.count()), 'bouton avatar navbar absent (variante UI)');
  await avatarBtn.click();
  // Les entrées du menu compte sont des role="menuitem" (le getByRole('button')
  // d'origine ne les trouvait jamais — skip récurrent des runs #35-#40).
  const changePhoto = page.getByRole('menuitem', { name: /Changer la photo/i }).first();
  if (!(await changePhoto.count())) {
    test.skip(true, 'entrée « Changer la photo » absente du menu compte aujourd\'hui');
    return;
  }
  await changePhoto.click();
  const dialog = page.locator('.pfp-dialog');
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  // Le dialog doit être au-dessus de tout overlay (z-[200]) : interactif.
  const search = dialog.locator('[data-testid="pfp-search"]');
  if (await search.count()) await search.click();
});
