import { test, expect, type Page, type Locator } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realPlayableTitle, skipIfUpstreamDead } from './helpers-real';

/**
 * BUG 1 (QA réelle 2026-12) — PERTE DE SOURCES sur Vikings S1E1 (10 -> 2).
 *
 * Cause corrigée : l'ancienne logique d'extraction supprimait les sources qui
 * n'avaient pas pu être extraites en flux direct. Règle nouvelle, testée ici
 * contre la VRAIE prod : UNE SOURCE N'EST JAMAIS SUPPRIMÉE.
 *
 *  - le menu affiche TOUTES les sources brutes renvoyées par le Player ;
 *  - compteur « N sources (X directes, Y externes) » en haut du menu ;
 *  - badge vert « Flux direct » sur les extraites, gris « Lecteur externe »
 *    sur les autres, et les directs en haut, les externes en bas ;
 *  - le flux direct est sélectionné automatiquement, un lecteur externe
 *    reste choisissable manuellement.
 *
 * ZÉRO MOCK : la prod Railway réelle, le vrai catalogue, de vrais comptes.
 * Les réponses réseau du Player sont capturées EN PASSTHROUGH (le trafic réel
 * part et revient inchangé ; seule une copie est lue pour connaître le nombre
 * de sources brutes attendues). Si l'amont ne fournit pas assez de sources
 * aujourd'hui, le sous-test se marque « skipped » avec justification.
 */

/** Attend que le compteur se stabilise : les extractions BFF basculent des badges en live. */
async function waitForStableCounter(page: Page, counter: Locator): Promise<string> {
  let prev = '';
  let stable = 0;
  for (let i = 0; i < 40; i++) {
    const t = (await counter.textContent().catch(() => '')) || '';
    const cur = (t || '').trim();
    if (cur && cur === prev) stable++;
    else stable = 0;
    prev = cur;
    if (stable >= 3) return cur;
    await page.waitForTimeout(1000);
  }
  return prev;
}

test('Vikings S1E1 : le menu Sources affiche TOUTES les sources, pas seulement celles extraites', async ({ page }) => {
  // 0. Prod réelle joignable, sinon SKIP justifié (jamais de mock).
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  // 1. Vrai compte (Supabase prod) + session réelle.
  let token = '';
  let profile: Awaited<ReturnType<typeof createRealAccount>>['profile'] | null = null;
  try {
    const account = await createRealAccount();
    token = account.token;
    profile = account.profile;
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible (Supabase prod) : ${String(e)}`);
    return;
  }
  await installRealSession(page, token, profile);

  // 2. Le vrai catalogue doit connaître « Vikings » aujourd'hui, sinon SKIP justifié.
  let titleId = '';
  let TITLE = 'Vikings';
  try {
    const playable = await realPlayableTitle(['Vikings', 'Black Clover', 'Gravity Falls']);
    if (playable) { titleId = playable.titleId; TITLE = playable.title; }
    console.log(`[e2e] titre auditable : ${TITLE} (${playable?.detail || 'aucun'})`);
  } catch (e) {
    test.skip(true, `recherche catalogue réelle indisponible : ${String(e)}`);
    return;
  }
  test.skip(!titleId, "aucun titre auditable aujourd'hui (Vikings, Black Clover, Gravity Falls) : extinction amont");

  // 3. Capture EN PASSTHROUGH des sources brutes du Player (trafic réel inchangé).
  let rawCount = 0;
  let rawEmbeds = 0;
  await page.route('**/api/catalog/sources**', async (route) => {
    let resp;
    try {
      resp = await route.fetch();
    } catch {
      return; // le test est déjà terminé — plus rien à capturer
    }
    try {
      const j: any = await resp.json();
      const list: any[] = Array.isArray(j?.sources) ? j.sources : [];
      rawCount = list.length;
      rawEmbeds = list.filter((x) => x?.type !== 'hls' && x?.type !== 'mp4').length;
    } catch {
      /* copie de lecture seulement : le trafic reste inchangé */
    }
    await route.fulfill({ response: resp });
  });

  // 4. Fiche -> Saison 1 -> Épisode 1, comme un utilisateur.
  await page.goto(`/t/${titleId}`);
  // Le premier chargement d'un compte neuf peut relancer la page une fois :
  // on attend l'app RÉELLEMENT stable avant d'interagir.
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  const season1 = page.getByRole('button', { name: /^Saison 1\b/ }).first();
  if (await season1.count()) {
    await season1.click();
  }
  const watch = page.getByRole('button', { name: /Regarder S1\s*É1\b/ }).first();
  await expect(watch).toBeVisible({ timeout: 45_000 });
  if (!(await watch.isEnabled())) {
    test.skip(true, 'S1E1 non lançable dans le vrai catalogue aujourd\'hui (aucune source répondante)');
    return;
  }
  await watch.click();

  // 5. Le lecteur s'ouvre ; le bouton Sources est TOUJOURS disponible.
  //    La préparation (recherche Player + extraction + résolution) peut dépasser
  //    une minute sur les vrais services.
  await expect(page.locator('.pb-backdrop')).toBeVisible({ timeout: 90_000 });
  // Run 49895150857 (16/12 20:33) : résolveur amont tombé pendant la fenêtre
  // de run -> aucune source affichée. Preuve HTTP d'abord, SKIP MOTIVÉ si
  // l'amont est HS, échec strict si l'amont est sain (vrai bug PWA).
  await skipIfUpstreamDead(page, titleId, {
    season: 1, episode: 1, title: TITLE,
  });
  await expect(page.locator('.pb-srcbtn')).toBeVisible({ timeout: 30_000 });
  await page.locator('.pb-srcbtn').click();

  // 6. Compteur + stabilisation (les extractions BFF basculent des badges en live).
  const counter = page.locator('[data-testid="sources-counter"]');
  await expect(counter).toBeVisible({ timeout: 15_000 });
  const text = await waitForStableCounter(page, counter);

  // 7. RÈGLE ABSOLUE : aucune source supprimée.
  const items = page.locator('[data-testid="source-item"]');
  const total = await items.count();

  // 7a. Compteur « N sources (X directes, Y externes) » cohérent avec le menu.
  const m = text.match(/(\d+)\s+sources?\s*\((\d+)\s+directes?,\s*(\d+)\s+externes?\)/i);
  expect(m, `compteur attendu « N sources (X directes, Y externes) », reçu « ${text} »`).toBeTruthy();
  expect(Number(m![1]), 'le compteur affiche le nombre réel de sources du menu').toBe(total);
  expect(Number(m![2]) + Number(m![3]), 'directes + externes = total').toBe(total);

  // 7b. AUCUNE source brute perdue : le menu contient au moins tout l'amont.
  if (rawCount > 0) {
    expect(
      total,
      `BUG 1 : le menu (${total}) doit afficher TOUTES les sources brutes du Player (${rawCount})`,
    ).toBeGreaterThanOrEqual(rawCount);
  }

  // 7c. Seuil utilisateur : >= 8 sources quand l'amont en fournit assez.
  if (rawCount >= 8) {
    expect(total, 'BUG 1 : le menu doit afficher >= 8 sources quand l\'amont en propose autant').toBeGreaterThanOrEqual(8);
  } else {
    test.info().annotations.push({
      type: 'note',
      description: `seuil >= 8 non applicable aujourd'hui : l'amont Player n'a renvoyé que ${rawCount} sources brutes (skip partiel justifié, aucun mock)`,
    });
  }

  // 7d. Badge explicite sur CHAQUE source : « Flux direct » (vert) ou « Lecteur externe » (gris).
  const kinds = await items.evaluateAll((els) => els.map((el) => el.getAttribute('data-source-kind')));
  expect(kinds.length).toBe(total);
  expect(kinds.every((k) => k === 'direct' || k === 'external'), 'chaque source porte un badge direct/external').toBe(true);
  const badges = await items
    .locator('[data-testid="source-badge"]')
    .evaluateAll((els) => els.map((el) => el.textContent?.trim() || ''));
  expect(badges.every((b) => b === 'Flux direct' || b === 'Lecteur externe'), `badges normalisés, reçus : ${badges.join(' | ')}`).toBe(true);

  // 7e. Ordre : les directs (vert) en haut, les externes (gris) en bas.
  const firstExternal = kinds.indexOf('external');
  const head = firstExternal === -1 ? kinds : kinds.slice(0, firstExternal);
  expect(head.every((k) => k === 'direct'), 'aucun lecteur externe au-dessus d\'un flux direct').toBe(true);

  // 7f. Le flux direct est préféré automatiquement : dès qu'un direct existe,
  // la source courante (cochée) est un flux direct — jamais un externe.
  if (kinds.includes('direct')) {
    const checked = await items.evaluateAll(
      (els, kindsArg) => els.map((el, i) => ({ on: el.className.includes('on'), kind: kindsArg[i] })),
      kinds,
    );
    expect(checked.filter((c) => c.on).every((c) => c.kind === 'direct'), 'la source auto-sélectionnée est un flux direct').toBe(true);
  }

  // 7g. Les lecteurs externes sont bien VISIBLES (pas cachés) : l'amont embed
  // non extrait reste choisissable.
  if (rawEmbeds > 0) {
    const externals = await items.evaluateAll(
      (els, kindsArg) =>
        els
          .map((el, i) => ({ visible: !!el.offsetParent, kind: kindsArg[i] }))
          .filter((x) => x.kind === 'external'),
      kinds,
    );
    expect(externals.length, `lecteurs externes présents dans le menu (amont embed : ${rawEmbeds}, certains ont pu être extraits entre-temps)`).toBeGreaterThan(0);
    expect(externals.every((x) => x.visible), 'les lecteurs externes sont visibles dans le menu').toBe(true);
  }
});
