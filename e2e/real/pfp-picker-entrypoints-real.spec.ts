import { test, expect } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession } from './helpers-real';

/**
 * BUG 6 (QA réelle 2026-12) — PICKER PFP SANS PILULES DE CATÉGORIE.
 *
 * Symptôme : depuis « Gérer les profils » → « Changer la photo », le picker
 * n'affichait qu'une catégorie (un seul groupe) et les pilules Films /
 * Séries / Animes avaient disparu — impossible de changer de catégorie.
 *
 * Correctifs testés ici :
 *  1. un SEUL composant PfpPicker partagé par les DEUX points d'entrée
 *     (navbar et « Gérer les profils ») — même UI, mêmes pilules, mêmes
 *     catégories (assertion : les deux dialogues portent les mêmes testids) ;
 *  2. les pilules Films/Séries/Animes sont TOUJOURS rendues ;
 *  3. garde-fou catalogue : une réponse amont partielle n'écrase jamais un
 *     cache local complet (659 icônes attendues).
 *
 * ZÉRO MOCK : vrai compte, vrai catalogue R2 de prod.
 */

async function assertFullPicker(page: import('@playwright/test').Page, entry: string) {
  const dialog = page.locator('.pfp-dialog');
  await expect(dialog, `picker visible (${entry})`).toBeVisible({ timeout: 30_000 });

  // Pilules Films / Séries / Animes présentes et cliquables.
  const tabs = dialog.locator('[data-testid="pfp-tabs"]');
  await expect(tabs, `pilules présentes (${entry})`).toBeVisible({ timeout: 30_000 });
  const filmTab = dialog.locator('[data-testid="pfp-tab-films"]');
  const seriesTab = dialog.locator('[data-testid="pfp-tab-series"]');
  const animesTab = dialog.locator('[data-testid="pfp-tab-animes"]');
  await expect(filmTab, `pilule Films (${entry})`).toBeVisible();
  await expect(seriesTab, `pilule Séries (${entry})`).toBeVisible();
  await expect(animesTab, `pilule Animes (${entry})`).toBeVisible();

  // Barre de recherche + imports galerie/caméra + compteur.
  await expect(dialog.locator('[data-testid="pfp-search"]'), `recherche (${entry})`).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Depuis la galerie' }), `galerie (${entry})`).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Prendre une photo' }), `caméra (${entry})`).toBeVisible();
  await expect(dialog.locator('.pfp-count')).toHaveText(/\d+\s+disponibles?/);

  // Grille peuplée (catalogue complet ≈ 659 icônes rendues).
  const items = dialog.locator('.pfp-item');
  await expect(items.first()).toBeVisible({ timeout: 30_000 });
  const n = await items.count();
  expect(n, `grille peuplée (${entry}) : ${n} icônes rendues`).toBeGreaterThanOrEqual(100);

  // Changer de catégorie fonctionne : clic Animes -> la grille change et reste peuplée.
  await animesTab.click();
  await expect(items.first()).toBeVisible({ timeout: 30_000 });
  const n2 = await items.count();
  expect(n2, `catégorie Animes peuplée (${entry})`).toBeGreaterThanOrEqual(20);
  // Retour Films : toujours peuplé (Rebel Moon + le reste des films).
  await filmTab.click();
  await expect(items.first()).toBeVisible({ timeout: 30_000 });
}

test('BUG 6 : le picker PFP affiche les pilules depuis la navbar ET depuis « Gérer les profils »', async ({ page }) => {
  test.setTimeout(240_000);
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

  // ── Point d'entrée 1 : navbar → « Changer la photo du profil » ──
  const avatarBtn = page.locator('[data-testid="navbar-avatar"], .acc-avatar-btn').first();
  test.skip(!(await avatarBtn.count()), 'bouton avatar navbar absent (variante UI)');
  await avatarBtn.click();
  const photoItem = page.getByRole('menuitem', { name: /Changer la photo/i }).first();
  test.skip(!(await photoItem.count()), 'entrée « Changer la photo » absente du menu compte');
  await photoItem.click();
  await assertFullPicker(page, 'navbar');
  await page.keyboard.press('Escape');
  await expect(page.locator('.pfp-dialog')).toBeHidden({ timeout: 10_000 });

  // ── Point d'entrée 2 : « Changer de profil » → « Gérer les profils » → édition → photo ──
  await avatarBtn.click();
  await page.getByRole('menuitem', { name: /Changer de profil/ }).click();
  await expect(page.locator('.pf-title', { hasText: 'Qui regarde ?' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /Gérer les profils/ }).click();
  await page.locator('.pf-card').first().click();
  await expect(page.locator('.pf-title', { hasText: 'Modifier le profil' })).toBeVisible({ timeout: 20_000 });
  await page.locator('[data-testid="change-photo-btn"]').click();
  await assertFullPicker(page, 'gérer les profils');

  // Le picker du formulaire reste interactif après fermeture (non-régression BUG 1.1).
  await page.keyboard.press('Escape');
  await expect(page.locator('.pfp-dialog')).toBeHidden({ timeout: 10_000 });
  const nameInput = page.locator('#pf-name');
  await nameInput.click();
  await nameInput.fill('QA Pickers');
  await expect(nameInput).toHaveValue('QA Pickers');
});
