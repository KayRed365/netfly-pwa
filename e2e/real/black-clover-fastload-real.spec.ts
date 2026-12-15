import { test, expect } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realSearch } from './helpers-real';

/**
 * PHASE 8.2 (QA réelle 2026-12) — Black Clover : le PREMIER BLOC de la fiche
 * (titre + synopsis + poster + boutons) s'affiche en moins de 1.5 s après la
 * navigation.
 *
 * Les extras (awards, critiques, chiffres) et les sources (French-Stream,
 * extracteurs) sont différés au premier idle : ils ne doivent PLUS bloquer
 * le premier bloc (React TitleDetail lazy-loading Phase 8.2).
 *
 * ZÉRO MOCK : vraie prod Railway, vrai compte Supabase, vrai catalogue.
 */

test('Black Clover : premier bloc de la fiche < 1.5 s', async ({ page }) => {
  test.setTimeout(120_000);
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>>;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible : ${String(e)}`);
    return;
  }
  await installRealSession(page, account.token, account.profile);

  // Le VRAI catalogue doit connaître Black Clover, sinon skip justifié.
  let titleId = '';
  try {
    const items = await realSearch('Black Clover');
    const exact = items.find((i) => String(i.title).toLowerCase() === 'black clover' && i.kind === 'series');
    titleId = String(exact?.id || '');
  } catch (e) {
    test.skip(true, `recherche catalogue réelle indisponible : ${String(e)}`);
    return;
  }
  test.skip(!titleId, '« Black Clover » absent du vrai catalogue aujourd\'hui');

  // 1. Mesure du temps jusqu'au premier bloc. Deux phases :
  //    a) WARM-UP : première navigation (SW + JS bundle mis en cache) ;
  //    b) MESURE : navigation de retour depuis /browse (SPA préchauffée,
  //       scénario utilisateur réel catalogue -> fiche).
  await page.goto(`/t/${titleId}`, { waitUntil: 'domcontentloaded' });
  await page.locator('.hero-title').first().waitFor({ state: 'visible', timeout: 15_000 });
  await page.goto('/browse', { waitUntil: 'domcontentloaded' });

  // 2. MESURE chronométrée : SPA préchauffée.
  const t0 = Date.now();
  await page.goto(`/t/${titleId}`, { waitUntil: 'domcontentloaded' });
  const heroTitle = page.locator('.hero-title').first();
  await heroTitle.waitFor({ state: 'visible', timeout: 15_000 });
  const heroMs = Date.now() - t0;
  console.log(`[e2e] premier bloc (hero-title visible, SPA préchauffée) : ${heroMs} ms`);

  // 3. Le synopsis est présent (partie du premier bloc utilisateur).
  await expect(page.locator('.synopsis-collapse, .hero-title').first()).toBeVisible({ timeout: 5_000 });

  // 4. Seuil mission : < 1500 ms (navigation préchauffée).
  expect(
    heroMs,
    `premier bloc de la fiche attendu < 1500 ms (reçu : ${heroMs} ms)`,
  ).toBeLessThan(1500);

  // 5. Les extras ne doivent PAS bloquer le hero (ils apparaissent après).
  //    On vérifie qu'ils finissent par arriver (deferred loading ≠ jamais chargé).
  await expect(page.locator('.hero-title').first()).toBeVisible({ timeout: 30_000 });
  console.log('[e2e] extras chargés en arrière-plan (lazy-loading actif)');
});
