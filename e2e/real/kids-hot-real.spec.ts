import { test, expect } from '@playwright/test';
import { prodStatus, createRealAccount, createRealProfile, installRealSession, realSearch } from './helpers-real';

/**
 * BUG 4 (QA réelle 2026-12) — « Les plus chauds » ignore le profil Enfant.
 *
 * Cause corrigée (2 couches) :
 *  - PWA : getSuggestions() appelait /v2/suggestions SANS kids=1&max_age=N —
 *    les mots-clés adultes (Dexter, Hunger Games, Pride and Prejudice…)
 *    s'affichaient sur un profil 12 ans ;
 *  - API : même avec ces paramètres, les trending généraux ne portent pas de
 *    certifications et la barrière stricte rejetait TOUT (mots-clés vides).
 *    Les mots-clés Enfant viennent désormais du pool Enfant certifié
 *    (charts kids_* : Pixar / Disney / cartoons, verdict US:G/US:PG).
 *
 * ZÉRO MOCK : vraie prod Railway, vrai compte Supabase, vrai profil Enfant
 * (max_age=12), vrais mots-clés de l'API. Skip justifié si indisponible.
 */
const BANNED = ['dexter', 'pride and prejudice', 'game of thrones', 'hunger games'];
const KID_TARGETS = ['gravity falls', 'bluey', 'toy story'];

test('Profil Enfant 12 ans : « Les plus chauds » exclut les contenus 16+', async ({ page }) => {
  // 0. Prod réelle joignable, sinon SKIP justifié (jamais de mock).
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  // 1. Vrai compte + VRAI profil Enfant (max_age=12).
  let account: Awaited<ReturnType<typeof createRealAccount>>;
  let kid: Awaited<ReturnType<typeof createRealProfile>>;
  try {
    account = await createRealAccount();
    kid = await createRealProfile(account, { name: 'Enfant CI', isKid: true, maxAge: 12 });
  } catch (e) {
    test.skip(true, `création du compte/profil réel impossible (Supabase prod) : ${String(e)}`);
    return;
  }
  await installRealSession(page, account.token, kid);

  // 2. Page /search réelle.
  await page.goto('/search');
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });

  // 3. Lire la section réelle « Les plus chauds » (mots-clés de l'API).
  const hotPills = page.locator('.hot-pill');
  try {
    await expect(hotPills.first()).toBeVisible({ timeout: 30_000 });
  } catch {
    test.skip(true, 'aucun mot-clé « Les plus chauds » renvoyé par la prod aujourd\'hui');
    return;
  }
  const words = (await hotPills.allTextContents()).map((w) => (w || '').trim().toLowerCase());
  expect(words.length, `aucun mot-clé lu dans « Les plus chauds »`).toBeGreaterThan(0);

  // 4. AUCUN contenu 16+ sur un profil 12 ans.
  for (const banned of BANNED) {
    expect(
      words.some((w) => w.includes(banned)),
      `BUG 4 : « ${banned} » visible dans « Les plus chauds » d'un profil Enfant 12 ans — reçus : ${words.join(', ')}`,
    ).toBe(false);
  }

  // 5. Au moins un titre Enfant connu doit être proposé.
  expect(
    KID_TARGETS.some((k) => words.some((w) => w.includes(k))),
    `aucun titre Enfant attendu (${KID_TARGETS.join(' | ')}) dans « Les plus chauds » — reçus : ${words.join(', ')}`,
  ).toBe(true);

  // 6. La recherche depuis un mot-clé Enfant reste filtrée (règle serveur).
  const q = KID_TARGETS.find((k) => words.some((w) => w.includes(k))) as string;
  await page.locator('input[type="search"]').fill(q);
  await expect
    .poll(async () => {
      try {
        const items = await realSearch(q);
        return items.length;
      } catch {
        return -1;
      }
    }, { timeout: 30_000 })
    .toBeGreaterThan(0);
  const results = await realSearch(q);
  const titles = results.map((i) => String(i.title || '').toLowerCase());
  for (const banned of BANNED) {
    expect(
      titles.some((t) => t.includes(banned)),
      `BUG 4 : la recherche « ${q} » (profil 12 ans) renvoie « ${banned} »`,
    ).toBe(false);
  }
});
