import { test, expect, type Page, type Locator } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realSearch } from './helpers-real';
import fs from 'node:fs';

/**
 * BUG 4 (QA réelle 2026-12) — SOURCES « FLUX DIRECT » QUI ÉCHOUENT.
 *
 * Symptôme : sur Black Clover S1E1, certaines sources marquées « Flux direct »
 * échouaient au clic (bascule silencieuse ou erreur) — jeton t=… expiré,
 * géoblocage, mauvais Referer.
 *
 * Correctif testé ici : au clic, chaque flux direct est testé FRAÎCHEMENT
 * (sonde serveur 206/200 vs 403/404/410) ; une source muette déclenche la
 * re-résolution de l'embed d'origine puis la bascule SILENCIEUSE vers la
 * source directe suivante — JAMAIS de carte d'erreur tant qu'une source vit,
 * et chaque échec est loggué `[play-fail]` pour diagnostic.
 *
 * Acceptance : cliquer CHAQUE source directe du menu -> aucune carte
 * « Aucune source ne répond » ne doit apparaître ; la lecture démarre ou la
 * bascule est silencieuse. Hébergeur HS = skip justifié par source.
 *
 * ZÉRO MOCK : prod Railway, vrai compte, vrai catalogue anime.
 */

function log(...args: unknown[]) {
  console.log('[e2e]', args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
}

async function waitForStableCounter(page: Page, counter: Locator): Promise<string> {
  let prev = '';
  let stable = 0;
  for (let i = 0; i < 95; i++) {
    const cur = ((await counter.textContent().catch(() => '')) || '').trim();
    if (cur && cur === prev) stable++;
    else stable = 0;
    prev = cur;
    if (stable >= 4) return cur;
    await page.waitForTimeout(1000);
  }
  return prev;
}

interface SourceResult { label: string; outcome: string; detail: string }

test('BUG 4 : chaque source directe de Black Clover S1E1 lance la lecture ou bascule sans erreur', async ({ page }) => {
  test.setTimeout(600_000);
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible (Supabase prod) : ${String(e)}`);
    return;
  }
  await installRealSession(page, account.token, account.profile);

  let titleId = '';
  try {
    const items = await realSearch('Black Clover');
    const exact =
      items.find((i) => String(i.title).toLowerCase() === 'black clover' && i.kind === 'series') ||
      items.find((i) => String(i.title).toLowerCase().startsWith('black clover'));
    titleId = String(exact?.id || '');
  } catch (e) {
    test.skip(true, `recherche catalogue réelle indisponible : ${String(e)}`);
    return;
  }
  test.skip(!titleId, '« Black Clover » absent du vrai catalogue Netfly aujourd\'hui');

  await page.goto(`/t/${titleId}`);
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  const season1 = page.getByRole('button', { name: /^Saison 1\b/ }).first();
  if (await season1.count()) await season1.click();
  const watch = page.getByRole('button', { name: /Regarder S1\s*É1\b/ }).first();
  await expect(watch).toBeVisible({ timeout: 60_000 });
  test.skip(!(await watch.isEnabled()), 'S1E1 non lançable dans le vrai catalogue aujourd\'hui');
  await watch.click();
  await expect(page.locator('.pb-backdrop')).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('.pb-srcbtn')).toBeVisible({ timeout: 60_000 });

  // Compteur stabilisé (les extractions basculent les badges en live).
  await page.locator('.pb-srcbtn').click();
  const counter = page.locator('[data-testid="sources-counter"]');
  await expect(counter).toBeVisible({ timeout: 15_000 });
  const text = await waitForStableCounter(page, counter);
  const m = text.match(/(\d+)\s+sources?\s*\((\d+)\s+directes?,\s*(\d+)\s+externes?\)/i);
  test.skip(!m, `compteur de sources illisible : « ${text} »`);
  const directCount = Number(m![2]);
  log('compteur réel :', text);
  test.skip(directCount === 0, 'aucune source directe aujourd\'hui (amont extracteurs indisponible)');

  // Le menu est encore OUVERT après la mesure : le refermer avant la boucle
  // (chaque itération ouvre le menu par un clic sur .pb-srcbtn).
  if (await page.locator('[data-testid="source-item"]').first().isVisible().catch(() => false)) {
    await page.locator('.pb-srcbtn').click();
    await page.waitForTimeout(400);
  }

  // Clic sur CHAQUE source marquée « Flux direct ».
  const results: SourceResult[] = [];
  const maxClicks = Math.min(directCount, 11);
  for (let n = 0; n < maxClicks; n++) {
    await page.locator('.pb-srcbtn').click();
    const items = page.locator('[data-testid="source-item"]');
    await items.first().waitFor({ state: 'visible', timeout: 15_000 });
    const directItems = page.locator('[data-testid="source-item"][data-source-kind="direct"]');
    const count = await directItems.count();
    if (n >= count) break;
    const item = directItems.nth(n);
    const label = ((await item.textContent().catch(() => '')) || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    await item.click();

    // Fenêtre d'observation : la lecture démarre (iframe player) OU la bascule
    // silencieuse se fait — la carte d'échec est INTERDITE (BUG 4).
    let outcome = 'play-started';
    let detail = '';
    try {
      await page.locator('.pb-fail').waitFor({ state: 'visible', timeout: 12_000 });
      outcome = 'FAIL-CARD';
      detail = await page.locator('.pb-fail h3').textContent().catch(() => '') || '';
    } catch {
      // pas de carte d'échec : bon comportement
      const playing = await page.locator('iframe.pb-frame').count();
      const probing = await page.locator('.pb-extract').count();
      outcome = playing > 0 ? 'play-started' : probing > 0 ? 'switching-silently' : 'no-frame-yet';
    }
    results.push({ label, outcome, detail });
    log(`source ${n + 1}/${maxClicks} [${label}] -> ${outcome} ${detail}`);
    if (outcome === 'FAIL-CARD') break; // le reste de la boucle n'a plus de sens
  }

  const reportDir = process.env.PW_REPORT_DIR || 'e2e/real/artifacts';
  try {
    fs.mkdirSync(reportDir, { recursive: true });
    fs.writeFileSync(`${reportDir}/source-clicks-black-clover.json`, JSON.stringify({
      date: new Date().toISOString(),
      counter: text,
      direct_sources: directCount,
      clicked: results,
    }, null, 2));
  } catch { /* artifacts best-effort */ }

  const failed = results.filter((r) => r.outcome === 'FAIL-CARD');
  if (failed.length) {
    log('SOURCES ÉCHOUÉES AVEC ERREUR VISIBLE :', failed.map((f) => `${f.label} (${f.detail})`).join(' ; '));
  }
  // ACCEPTANCE BUG 4 : aucune carte d'échec ne doit apparaître au clic d'une
  // source directe tant qu'une autre source vit — le basculement est silencieux.
  expect(failed, `des sources directes affichent une erreur au lieu de basculer : ${failed.map((f) => f.label).join(', ')}`).toHaveLength(0);
  expect(results.length, 'au moins une source directe cliquée').toBeGreaterThanOrEqual(1);
});
