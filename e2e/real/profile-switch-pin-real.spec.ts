import { test, expect } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, rpc } from './helpers-real';

/**
 * PHASE 1.1 (QA réelle 2026-12) — « Changer de profil » depuis un profil
 * protégé par PIN ne doit JAMAIS demander le code.
 *
 * Le PIN protège l'ENTRÉE du profil, pas sa sortie. Avant la correction,
 * « Changer de profil » réaffichait le clavier PIN : l'utilisateur avait
 * l'impression de devoir déverrouiller pour pouvoir quitter.
 *
 * ZÉRO MOCK : prod Railway, vrai compte Supabase jetable, vrai RPC.
 */

test('PHASE 1.1 : Changer de profil depuis un profil PIN ouvre le sélecteur SANS demander le code', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible (Supabase prod) : ${String(e)}`);
    return;
  }

  // Profil protégé par PIN, créé via le VRAI RPC profile_upsert.
  const up = await rpc(account.config, 'profile_upsert', {
    p_token: account.token,
    p_profile_id: null,
    p_name: 'KAY PIN',
    p_avatar: null,
    p_is_kid: false,
    p_max_age: 18,
    p_pin: '2468',
    p_clear_pin: false,
    p_parent_pin: null,
  });
  test.skip(up?.ok !== true, `création du profil PIN impossible : ${JSON.stringify(up).slice(0, 160)}`);
  const pinProfile = up.profile as { id: string; name: string; has_pin: boolean };

  // On entre dans le profil protégé (le PIN est demandé À L'ENTRÉE).
  await installRealSession(page, account.token, null);
  await page.goto('/');
  await expect(page.locator('.pf-title', { hasText: 'Qui regarde ?' })).toBeVisible({ timeout: 45_000 });
  const card = page.locator('.pf-card', { hasText: pinProfile.name }).first();
  await expect(card).toBeVisible({ timeout: 20_000 });
  await card.click();
  await expect(page.locator('.pin-pad')).toBeVisible({ timeout: 20_000 });
  await page.locator('.pin-key', { hasText: '2' }).click();
  await page.locator('.pin-key', { hasText: '4' }).click();
  await page.locator('.pin-key', { hasText: '6' }).click();
  await page.locator('.pin-key', { hasText: '8' }).click();
  // Le profil actif est posé : la navbar est rendue.
  await expect(page.locator('.acc-avatar-btn')).toBeVisible({ timeout: 30_000 });

  // ── Sortie du profil : « Changer de profil » ne doit PAS demander le code ──
  await page.locator('.acc-avatar-btn').click();
  await page.getByRole('menuitem', { name: /Changer de profil/ }).click();

  // Le sélecteur « Qui regarde ? » apparaît directement…
  await expect(page.locator('.pf-title', { hasText: 'Qui regarde ?' })).toBeVisible({ timeout: 30_000 });
  // …et AUCUN clavier PIN n'est affiché.
  await expect(page.locator('.pin-pad')).toHaveCount(0);
  await expect(page.locator('.pf-sub', { hasText: 'Entre le code' })).toHaveCount(0);

  // La RÉ-ENTRÉE dans ce même profil exige de nouveau le code (entrée, pas sortie).
  await page.locator('.pf-card', { hasText: pinProfile.name }).first().click();
  await expect(page.locator('.pin-pad')).toBeVisible({ timeout: 20_000 });
});
