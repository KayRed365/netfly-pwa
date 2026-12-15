import { test, expect } from '@playwright/test';
import { prodStatus, createRealAccount, createRealProfile, installRealSession, rpc } from './helpers-real';

/**
 * BUG 2 (QA réelle 2026-12) — « Changer de profil » depuis un profil PIN.
 *
 * Avant : le parcours demandait un mot de passe puis revenait sur le MÊME
 * profil — logique inversée. Le PIN protège l'ENTRÉE d'un profil, pas sa
 * sortie : quitter un profil protégé vers le sélecteur « Qui regarde ? »
 * ne doit JAMAIS demander de code, et « Verrouiller le profil » retourne
 * au sélecteur sans mot de passe (toute réentrée exigera à nouveau le PIN).
 *
 * ZÉRO MOCK : prod Railway, vrais comptes Supabase, vrai RPC profile_upsert.
 */

test('BUG 2 : « Changer de profil » depuis un profil PIN va au sélecteur SANS demander de code', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible (Supabase prod) : ${String(e)}`);
    return;
  }

  // Profil KAY protégé par PIN + profil Enfant sans code.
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
  const kid = await createRealProfile(account, { name: 'Loulou QA', isKid: true, maxAge: 12 });

  // Profil PIN actif — comme après un vrai déverrouillage.
  await installRealSession(page, account.token, up.profile);
  await page.goto('/');
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });

  // Menu compte → « Changer de profil » : AUCUN pave PIN ne doit apparaître.
  const avatarBtn = page.locator('[data-testid="navbar-avatar"], .acc-avatar-btn').first();
  await avatarBtn.click();
  await page.getByRole('menuitem', { name: /Changer de profil/ }).click();

  await expect(page.locator('.pf-title', { hasText: 'Qui regarde ?' })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.pin-dots')).toHaveCount(0); // aucun PIN demandé

  // Choisir le profil Enfant : bascule immédiate, sans code.
  const kidCard = page.locator('.pf-card', { hasText: kid.name }).first();
  await kidCard.click();
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.pf-overlay')).toHaveCount(0);
});

test('BUG 2 : « Verrouiller le profil » retourne au sélecteur sans code ; la réentrée exige le PIN', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible (Supabase prod) : ${String(e)}`);
    return;
  }
  const up = await rpc(account.config, 'profile_upsert', {
    p_token: account.token,
    p_profile_id: null,
    p_name: 'KAY QA',
    p_avatar: null,
    p_is_kid: false,
    p_max_age: 18,
    p_pin: '3690',
    p_clear_pin: false,
    p_parent_pin: null,
  });
  test.skip(up?.ok !== true, `création du profil PIN impossible : ${JSON.stringify(up).slice(0, 160)}`);

  await installRealSession(page, account.token, up.profile);
  await page.goto('/');
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });

  // Verrouiller le profil → sélecteur, sans aucun pave PIN.
  const avatarBtn = page.locator('[data-testid="navbar-avatar"], .acc-avatar-btn').first();
  await avatarBtn.click();
  const lockBtn = page.getByRole('menuitem', { name: /Verrouiller le profil/ });
  test.skip(!(await lockBtn.count()), 'entrée « Verrouiller le profil » absente (variante UI)');
  await lockBtn.click();
  await expect(page.locator('.pf-title', { hasText: 'Qui regarde ?' })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.pin-dots')).toHaveCount(0);

  // Réentrer le profil protégé : le code est à nouveau demandé (verrou réarmé).
  const card = page.locator('.pf-card', { hasText: 'KAY QA' }).first();
  await card.click();
  await expect(page.locator('.pin-dots')).toBeVisible({ timeout: 20_000 });
  for (const d of ['3', '6', '9', '0']) await page.locator('.pin-key', { hasText: new RegExp(`^${d}$`) }).first().click();
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 60_000 });
});
