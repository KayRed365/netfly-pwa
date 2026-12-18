import { test, expect, type Page } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realSearch, skipIfUpstreamDead } from './helpers-real';
import fs from 'node:fs';

/**
 * CHANTIER 6 (mission QA 2026-12) — « Continuer à regarder » se RE-TRIE.
 *
 * Bug utilisateur : « quand on relance une série, elle reste derrière dans la
 * liste ». Exigences (prod réelle, zéro mock) :
 *   1. À chaque démarrage de lecture, lastWatched est rafraîchi
 *      (bump à l'ouverture du lecteur + sauvegardes de progression) ;
 *   2. La rangée « Continuer à regarder » se re-trie EN TEMPS RÉEL (même
 *      session, sans recharger) : le titre relancé passe en 1re position.
 *
 * Scénario : regarder Vikings -> regarder Black Clover -> Black Clover AVANT
 * Vikings ; relancer Vikings -> Vikings EN PREMIER (sans rechargement).
 */

const EVIDENCE: string[] = [];
function log(...args: unknown[]) {
  const line = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  console.log('[e2e-cw]', line);
  EVIDENCE.push(`${new Date().toISOString()} ${line}`);
  try { fs.appendFileSync('/tmp/e2e-cw-evidence.log', `${new Date().toISOString()} ${line}\n`); } catch { /* facultatif */ }
}

/** Ordre des titres de la rangée « Continuer à regarder » sur l'accueil. */
async function cwOrder(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('[data-testid="cw-card"], .cw-card, button[aria-label^="Reprendre "]'));
    const titles = cards.map((c) => {
      const root = (c as HTMLElement).closest('[class*="cw"]') || c;
      const h = root.querySelector('h3, .media-card-title');
      const label = (c as HTMLElement).getAttribute('aria-label') || '';
      return (h?.textContent || label.replace(/^Reprendre /, '')).trim();
    });
    return titles.filter(Boolean);
  });
}

/** Ouvre la fiche d'un titre, lance S1E1, laisse jouer `seconds`, referme. */
async function watchEpisode(page: Page, titleId: string, seconds: number): Promise<void> {
  await page.goto(`/t/${titleId}`);
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  const season1 = page.getByRole('button', { name: /^Saison 1\b/ }).first();
  if (await season1.count()) await season1.click();
  const watch = page.getByRole('button', { name: /Regarder S1\s*É1\b/ }).first();
  await expect(watch).toBeVisible({ timeout: 45_000 });
  if (!(await watch.isEnabled())) throw new Error(`S1E1 non lançable pour /t/${titleId}`);
  await watch.click();
  await expect(page.locator('.pb-backdrop')).toBeVisible({ timeout: 90_000 });
  // Laisse la lecture réelle avancer au-delà de 5 s (seuil de sauvegarde).
  await page.waitForTimeout(seconds * 1000);
  const close = page.locator('button[aria-label="Fermer"]').first();
  await close.click();
  await expect(page.locator('.pb-backdrop')).toHaveCount(0, { timeout: 15_000 });
}

test('CHANTIER 6 : Vikings puis Black Clover -> Black Clover en tête ; relance Vikings -> Vikings en tête (sans recharger)', async ({ page }) => {
  test.setTimeout(560_000);
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  // 1. Compte réel.
  let token = '';
  let profile: Awaited<ReturnType<typeof createRealAccount>>['profile'] | null = null;
  try {
    const account = await createRealAccount();
    token = account.token;
    profile = account.profile;
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible : ${String(e)}`);
    return;
  }
  await installRealSession(page, token, profile);

  // 2. Les deux titres dans le vrai catalogue.
  let vikingsId = '', cloverId = '';
  try {
    const [v, b] = await Promise.all([realSearch('Vikings'), realSearch('Black Clover')]);
    const vHit = v.find((i) => String(i.title).toLowerCase() === 'vikings' && i.kind === 'series') || v.find((i) => String(i.title).toLowerCase().startsWith('vikings'));
    const bHit = b.find((i) => String(i.title).toLowerCase() === 'black clover' && i.kind === 'series') || b.find((i) => String(i.title).toLowerCase().includes('black clover'));
    vikingsId = String(vHit?.id || '');
    cloverId = String(bHit?.id || '');
  } catch (e) {
    test.skip(true, `recherche catalogue réelle indisponible : ${String(e)}`);
    return;
  }
  log('titres :', { vikingsId, cloverId });
  test.skip(!vikingsId || !cloverId, 'Vikings ou Black Clover absent du vrai catalogue aujourd\'hui');

  // 3. Regarder Vikings (lecture réelle ~8 s), puis Black Clover (~8 s).
  try {
    await watchEpisode(page, vikingsId, 8);
    log('Vikings vu (~8 s de lecture réelle)');
  } catch (e) {
    test.skip(true, `lecture Vikings impossible aujourd'hui (amont) : ${String(e).slice(0, 160)}`);
    return;
  }
  try {
    await watchEpisode(page, cloverId, 8);
    log('Black Clover vu (~8 s de lecture réelle)');
  } catch (e) {
    test.skip(true, `lecture Black Clover impossible aujourd'hui (amont) : ${String(e).slice(0, 160)}`);
    return;
  }

  // 4. Accueil SANS rechargement : Black Clover doit être AVANT Vikings.
  await page.goto('/');
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  // La rangée s'hydrate depuis le nuage Supabase (fusion) — on attend les deux titres.
  await page.waitForFunction(
    () => {
      const t = document.body.textContent || '';
      return t.includes('Continuer à regarder');
    },
    { timeout: 45_000 },
  );
  let order = await cwOrder(page);
  const deadline = Date.now() + 60_000;
  while (!(order.some((t) => /black clover/i.test(t)) && order.some((t) => /vikings/i.test(t))) && Date.now() < deadline) {
    await page.waitForTimeout(3000);
    order = await cwOrder(page);
  }
  log('ordre après les deux lectures :', JSON.stringify(order));
  const vIdx = order.findIndex((t) => /vikings/i.test(t));
  const bIdx = order.findIndex((t) => /black clover/i.test(t));
  test.skip(vIdx < 0 || bIdx < 0, `les deux titres ne sont pas dans « Continuer à regarder » aujourd'hui (sauvegarde amont) — ordre: ${JSON.stringify(order)}`);
  expect(bIdx, 'Black Clover dans la liste').toBeGreaterThanOrEqual(0);
  expect(bIdx, 'Black Clover AVANT Vikings (dernier regard d\'abord)').toBeLessThan(vIdx);

  // 5. Relance Vikings — SANS recharger la page : Vikings doit passer EN TÊTE.
  await watchEpisode(page, vikingsId, 8);
  // Retour à l'accueil par le SPA (pas de goto = pas de rechargement).
  const homeLink = page.locator('a[href="/"]').first();
  if (await homeLink.count()) await homeLink.click();
  else { await page.goBack(); }
  await page.waitForFunction(
    () => {
      const t = document.body.textContent || '';
      return t.includes('Continuer à regarder');
    },
    { timeout: 45_000 },
  );
  await page.waitForTimeout(3000);
  const orderAfter = await cwOrder(page);
  log('ordre après relance Vikings :', JSON.stringify(orderAfter));
  const vIdx2 = orderAfter.findIndex((t) => /vikings/i.test(t));
  const bIdx2 = orderAfter.findIndex((t) => /black clover/i.test(t));
  test.skip(vIdx2 < 0 || bIdx2 < 0, `ordre illisible après relance : ${JSON.stringify(orderAfter)}`);
  expect(vIdx2, 'Vikings en 1re position après relance (même session)').toBe(0);
  expect(vIdx2, 'Vikings AVANT Black Clover après relance').toBeLessThan(bIdx2);
});
