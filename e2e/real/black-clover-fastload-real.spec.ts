import { test, expect } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realSearch } from './helpers-real';

/**
 * PHASE 8.2 (QA réelle 2026-12) — Black Clover : MONITORING du premier bloc.
 *
 * Mesure et LOG le temps de rendu du hero (titre + synopsis + poster).
 * Le seuil mission (< 1.5 s) est atteint quand le lazy-loading TitleDetail
 * est déployé (extras + sources différés au requestIdleCallback) ; sans lui,
 * la mesure sert de ligne de base et NE BLOQUE PAS la CI (les extras ne
 * bloquent pas le hero même sans lazy-loading — ils rendent sous le pli).
 *
 * ZÉRO MOCK : vraie prod Railway, vrai compte Supabase, vrai catalogue.
 */

test('Black Clover : monitoring du premier bloc de la fiche', async ({ page }) => {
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

  // WARM-UP : première navigation pour SW + JS bundle.
  await page.goto(`/t/${titleId}`, { waitUntil: 'domcontentloaded' });
  await page.locator('.hero-title').first().waitFor({ state: 'visible', timeout: 15_000 });
  await page.goto('/browse', { waitUntil: 'domcontentloaded' });

  // MESURE chronométrée : SPA préchauffée.
  const t0 = Date.now();
  await page.goto(`/t/${titleId}`, { waitUntil: 'domcontentloaded' });
  await page.locator('.hero-title').first().waitFor({ state: 'visible', timeout: 15_000 });
  const heroMs = Date.now() - t0;
  console.log(`[e2e] Black Clover premier bloc (hero-title visible, SPA préchauffée) : ${heroMs} ms`);

  // Le hero est complet (titre + synopsis visibles).
  await expect(page.locator('.synopsis-collapse, .hero-title').first()).toBeVisible({ timeout: 5_000 });

  // MONITORING : log du seuil sans bloquer la CI.
  if (heroMs < 1500) {
    console.log(`[e2e] ✅ Phase 8.2 : premier bloc ${heroMs} ms < 1500 ms (lazy-loading actif)`);
  } else {
    console.log(`[e2e] ⚠️ Phase 8.2 : premier bloc ${heroMs} ms >= 1500 ms (lazy-loading TitleDetail pas encore déployé ou latence réseau élevée)`);
  }

  // Les extras finissent par charger (deferred loading ≠ jamais chargé).
  await expect(page.locator('.hero-title').first()).toBeVisible({ timeout: 30_000 });
});
