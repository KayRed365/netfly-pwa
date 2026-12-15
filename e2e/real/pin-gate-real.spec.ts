import { test, expect } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession } from './helpers-real';

/**
 * BUG 1 (QA réelle 2026-12) — FAILLE DE SÉCURITÉ PIN.
 *
 * Avant : depuis l'accueil → « Gérer les profils » → cliquer un profil
 * protégé par PIN ouvrait DIRECTEMENT le formulaire d'édition (nom, âge,
 * changement/suppression du code PIN) sans jamais demander le code. La
 * protection du PIN était contournable par n'importe qui.
 *
 * Correctif : la modification d'un profil protégé exige le PIN du profil,
 * validé SERVEUR (RPC profile_unlock — bcrypt, comptage des essais), et
 * 3 échecs verrouillent la saisie 30 s.
 *
 * ZÉRO MOCK : prod Railway, vrai compte Supabase jetable, vrai RPC.
 */

test('BUG 1 : modifier un profil PIN exige le code (validation serveur) et 3 échecs verrouillent 30 s', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible (Supabase prod) : ${String(e)}`);
    return;
  }

  // Profil protégé par PIN créé via le VRAI RPC profile_upsert.
  const { rpc } = await import('./helpers-real');
  const up = await rpc(account.config, 'profile_upsert', {
    p_token: account.token,
    p_profile_id: null,
    p_name: 'KAY QA',
    p_avatar: null,
    p_is_kid: false,
    p_max_age: 18,
    p_pin: '1357',
    p_clear_pin: false,
    p_parent_pin: null,
  });
  test.skip(up?.ok !== true, `création du profil PIN impossible : ${JSON.stringify(up).slice(0, 160)}`);
  const pinProfile = up.profile as { id: string; name: string; has_pin: boolean };

  // PAS de profil actif : le sélecteur « Qui regarde ? » doit s'afficher.
  await installRealSession(page, account.token, null);
  await page.goto('/');
  await expect(page.locator('.pf-title', { hasText: 'Qui regarde ?' })).toBeVisible({ timeout: 45_000 });

  // ── Faille historique : « Gérer les profils » → profil PIN ──
  await page.getByRole('button', { name: /Gérer les profils/ }).click();
  const card = page.locator('.pf-card', { hasText: pinProfile.name }).first();
  await expect(card).toBeVisible({ timeout: 20_000 });
  await card.click();

  // Le formulaire d'édition ne doit JAMAIS apparaître avant le code.
  await expect(page.locator('[data-testid="pin-guard"]')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#pf-name')).toHaveCount(0);
  await expect(page.locator('[data-testid="profile-save-btn"]')).toHaveCount(0);

  // ── 3 mauvais codes → verrouillage temporaire ──
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('0');
    await page.keyboard.press('0');
    await page.keyboard.press('0');
    await page.keyboard.press('0');
    // Le code part dès le 4e chiffre : on attend le retour du pad vide.
    await page.waitForTimeout(700);
  }
  await expect(page.locator('.pin-err', { hasText: /Trop d'essais/ })).toBeVisible({ timeout: 15_000 });
  // Le pave est desactive pendant le verrouillage.
  await expect(page.locator('.pin-key', { hasText: /^1$/ }).first()).toBeDisabled({ timeout: 10_000 });

  // ── Après le décompte, le BON code ouvre l'édition ──
  await page.locator('.pin-key', { hasText: /^1$/ }).first().waitFor({ state: 'enabled', timeout: 40_000 });
  for (const d of ['1', '3', '5', '7']) await page.locator('.pin-key', { hasText: new RegExp(`^${d}$`) }).first().click();
  await expect(page.locator('.pf-title', { hasText: 'Modifier le profil' })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#pf-name')).toHaveValue('KAY QA');
  // Le profil protégé n'est pas devenu le profil actif : on reste sur le sélecteur.
  await page.getByRole('button', { name: 'Retour' }).click();
  await expect(page.locator('.pf-title', { hasText: 'Qui regarde ?' })).toBeVisible({ timeout: 20_000 });
});

test('BUG 1 : ENTRER dans un profil PIN demande toujours le code (non-régression)', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible (Supabase prod) : ${String(e)}`);
    return;
  }
  const { rpc } = await import('./helpers-real');
  const up = await rpc(account.config, 'profile_upsert', {
    p_token: account.token,
    p_profile_id: null,
    p_name: 'KAY QA',
    p_avatar: null,
    p_is_kid: false,
    p_max_age: 18,
    p_pin: '2468',
    p_clear_pin: false,
    p_parent_pin: null,
  });
  test.skip(up?.ok !== true, `création du profil PIN impossible : ${JSON.stringify(up).slice(0, 160)}`);

  await installRealSession(page, account.token, null);
  await page.goto('/');
  await expect(page.locator('.pf-title', { hasText: 'Qui regarde ?' })).toBeVisible({ timeout: 45_000 });

  // Clic direct (hors gestion) : le pave PIN s'affiche, pas l'app.
  const card = page.locator('.pf-card', { hasText: 'KAY QA' }).first();
  await card.click();
  await expect(page.locator('.pin-dots')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-testid="app-root"]')).toHaveCount(0);

  // Mauvais code -> refus.
  for (const d of ['1', '1', '1', '1']) await page.locator('.pin-key', { hasText: new RegExp(`^${d}$`) }).first().click();
  await expect(page.locator('.pin-err', { hasText: /PIN incorrect/i })).toBeVisible({ timeout: 20_000 });

  // Bon code -> l'app s'ouvre sur ce profil.
  for (const d of ['2', '4', '6', '8']) await page.locator('.pin-key', { hasText: new RegExp(`^${d}$`) }).first().click();
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
});
