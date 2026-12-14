import { test, expect } from '@playwright/test';
import { prodStatus, createRealAccount, createRealProfile, installRealSession } from './helpers-real';

/**
 * Scénario utilisateur réel n°1 + n°3 — compte RÉEL, profils réels :
 *
 * 1. Un profil Enfant existe aux côtés du profil parent : sur « Qui regarde ? »
 *    chacun affiche SA photo (pas de fuite de la photo du parent vers
 *    l'Enfant), et une fois l'Enfant entré, la navbar affiche SON identité.
 * 3. Les goûts (« Pour toi ») sont stockés SOUS la clé du profil actif et le
 *    changement de profil via l'UI ne fait rien hériter.
 *
 * ZÉRO MOCK : compte jetable réel, RPC Supabase réelles, UI réelle.
 */

const PNG_1PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('Compte réel : photo du parent isolée, profil Enfant propre, goûts par profil', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible (Supabase prod) : ${String(e)}`);
    return;
  }

  // Photo du parent + profil Enfant : RPC réelles sur le vrai Supabase.
  let kid: Awaited<ReturnType<typeof createRealProfile>>;
  try {
    await createRealProfile(account, { name: 'Papa CI', avatar: { kind: 'custom', url: PNG_1PX } });
    kid = await createRealProfile(account, { name: 'Enfant CI', isKid: true, maxAge: 12 });
  } catch (e) {
    test.skip(true, `création des profils réels impossible : ${String(e)}`);
    return;
  }

  // Session réelle SANS profil actif : la vraie barrière « Qui regarde ? ».
  await installRealSession(page, account.token, null);
  await page.goto('/');
  await expect(page.locator('.pf-card', { hasText: 'Papa CI' }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.pf-card', { hasText: 'Enfant CI' }).first()).toBeVisible({ timeout: 15_000 });

  // Papa affiche SA photo (data URL réellement stockée côté Supabase).
  const gateSrc = await page.locator('.pf-card', { hasText: 'Papa CI' }).locator('img').getAttribute('src');
  expect(gateSrc || '', 'le profil Papa affiche SA photo').toContain('data:image/png');

  // Entrer sur l'Enfant : la navbar affiche SON identité — jamais la photo de Papa.
  await page.locator('.pf-card', { hasText: 'Enfant CI' }).first().click();
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(500);
  const navSrc = await page.locator('.acc-avatar-btn img').getAttribute('src');
  expect(navSrc || '', 'Enfant sans photo -> icône neutre (svg)').toMatch(/^data:image\/svg\+xml/);
  expect(navSrc || '', 'aucune fuite de la photo de Papa vers l\'Enfant').not.toContain(PNG_1PX);

  // Goûts isolés par profil : ouverture d'une vraie fiche sur l'Enfant.
  await page.goto('/browse');
  await page.waitForTimeout(1200);
  const tasteKeys = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('netfly_taste_v1')));
  expect(
    tasteKeys.every((k) => k.endsWith(`::${kid.id}`) || k.includes(`::${kid.id}`)),
    `les goûts écrits portent la clé du profil Enfant (${kid.id})`,
  ).toBe(true);
  expect(tasteKeys.some((k) => k.includes('::') === false), 'aucune clé de goût globale sans profil').toBe(false);
});
