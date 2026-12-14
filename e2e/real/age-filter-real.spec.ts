import { test, expect } from '@playwright/test';
import { prodStatus, createRealAccount, createRealProfile, installRealSession, realSearch } from './helpers-real';

/**
 * Scénario utilisateur réel n°4 — profil « 16 ans et moins » : Dexter
 * (TV-MA / -18) est invisible partout, recherche incluse, et sa fiche directe
 * est bloquée par la garde parentale. Contrôle positif : Gravity Falls reste
 * visible.
 *
 * ZÉRO MOCK : profil réel créé via les RPC Supabase de prod, recherche réelle.
 */

test('Profil 16 ans et moins : Dexter bloqué en recherche réelle et fiche protégée', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible (Supabase prod) : ${String(e)}`);
    return;
  }

  // Profil ado réel (max_age 16, pas mode enfant) via les RPC de prod.
  let teen: Awaited<ReturnType<typeof createRealProfile>>;
  try {
    teen = await createRealProfile(account, { name: 'Ado CI', isKid: false, maxAge: 16 });
  } catch (e) {
    test.skip(true, `création du profil ado impossible : ${String(e)}`);
    return;
  }
  await installRealSession(page, account.token, teen);

  // Le vrai catalogue doit connaître Dexter ET Gravity Falls, sinon skip justifié.
  let dexterId = '';
  let fallsId = '';
  try {
    const items = await realSearch('dexter');
    const dexter = items.find((i) => /^dexter$/i.test(String(i.title)));
    dexterId = String(dexter?.id || '');
    const falls = await realSearch('gravity falls');
    const gf = falls.find((i) => /^gravity falls/i.test(String(i.title)));
    fallsId = String(gf?.id || '');
  } catch (e) {
    test.skip(true, `recherche catalogue réelle indisponible : ${String(e)}`);
    return;
  }
  test.skip(!dexterId, '« Dexter » absent du vrai catalogue aujourd\'hui');
  test.skip(!fallsId, '« Gravity Falls » absent du vrai catalogue aujourd\'hui (contrôle positif impossible)');

  // 1. Recherche réelle : le 16+ est retiré des résultats par le filtre client.
  await page.goto('/search');
  const input = page.locator('input[type="search"], input[placeholder*="ercher" i]').first();
  await input.fill('dexter');
  await page.waitForTimeout(2500);
  await expect(page.getByText('Dexter', { exact: true })).toHaveCount(0, 'Dexter (TV-MA) invisible pour un profil 16 ans');

  // Contrôle positif : la recherche réelle fonctionne sur ce profil.
  await input.fill('gravity falls');
  await page.waitForTimeout(2500);
  await expect(page.getByText(/Gravity Falls/i).first()).toBeVisible({ timeout: 15_000 }, 'la recherche reste fonctionnelle');

  // 2. Fiche directe : la garde parentale masque le contenu 16+.
  await page.goto(`/t/${dexterId}`);
  await expect(page.getByText(/Contenu masqué/i)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/16 ans/i)).toBeVisible();
});
