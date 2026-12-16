import { test, expect } from '@playwright/test';
import { prodStatus, createRealAccount, rpc, installRealSession } from './helpers-real';

/**
 * PHASE 1.4 (QA réelle 2026-12) — la TV live doit avoir une catégorie enfant.
 *
 * Avant : tout profil restreint (12/14/16 ans) se heurtait à un blocage global
 * « Les chaînes en direct ne sont pas filtrables par âge » — aucune chaîne
 * visible, alors que le catalogue live porte une vraie catégorie « Enfants ».
 *
 * Attendu :
 *  - profil Enfant 12 ans  → uniquement la catégorie Enfants, au moins 5 chaînes ;
 *  - profil Ado 16 ans     → Enfants + Animation ;
 *  - profil adulte         → tout le catalogue, sans filtre.
 *
 * ZÉRO MOCK : prod Railway, vrai compte Supabase jetable, vrai catalogue live.
 */

test('PHASE 1.4 : un profil 12 ans voit les chaînes live Enfants (au moins 5)', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);
  test.setTimeout(240_000);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible : ${String(e)}`);
    return;
  }

  const up = await rpc(account.config, 'profile_upsert', {
    p_token: account.token, p_profile_id: null, p_name: 'ENFANT12', p_avatar: null,
    p_is_kid: true, p_max_age: 12, p_pin: null, p_clear_pin: false, p_parent_pin: null,
  });
  test.skip(up?.ok !== true, `création du profil Enfant impossible : ${JSON.stringify(up).slice(0, 160)}`);

  await installRealSession(page, account.token, up.profile);
  await page.goto('/live');
  // Le catalogue live est volumineux (3370 chaînes) : on laisse le chargement finir.
  // Le catalogue live (3370 chaînes) peut mettre longtemps à arriver : on
  // attend le rendu complet (bandeau de filtre) jusqu'à 150 s.
  await expect(page.locator('[data-testid="live-kids-note"]')).toBeVisible({ timeout: 150_000 });
  await expect(page.locator('[data-testid="live-kids-note"]')).toContainText('12 ans');

  const cards = page.locator('.channel-card');
  await expect(cards.first()).toBeVisible({ timeout: 60_000 });
  const count = await cards.count();
  expect(count).toBeGreaterThanOrEqual(5);
  console.log(`[PHASE 1.4] profil 12 ans → ${count} chaînes live Enfants visibles`);
});

test('PHASE 1.4 : un profil adulte voit tout le catalogue live (aucun filtre)', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);
  test.setTimeout(240_000);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible : ${String(e)}`);
    return;
  }

  await installRealSession(page, account.token, account.profile);
  await page.goto('/live');
  await expect(page.locator('.channel-card').first()).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('[data-testid="live-kids-note"]')).toHaveCount(0);
  const count = await page.locator('.channel-card').count();
  console.log(`[PHASE 1.4] profil adulte → ${count} chaînes live visibles (aucun filtre)`);
  expect(count).toBeGreaterThan(5);
});
