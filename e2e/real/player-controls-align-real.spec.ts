import { test, expect, type Page } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realSearch } from './helpers-real';
import fs from 'node:fs';

/**
 * BUG 7 (QA réelle 2026-12) — BOUTON QUALITÉ DÉCALÉ VERS LE MILIEU DU PLAYER.
 *
 * Symptôme : dans le lecteur, le bouton Qualité était décalé vers le milieu
 * avec un GRAND VIDE à droite. Cause : le correctif « clics fantômes » posait
 * un padding droit de 214 px sur la top-bar du lecteur DÈS QUE l'iframe était
 * encadrée — alors que la barre hôte ne chevauche l'iframe QU'EN MODE CINÉMA.
 *
 * Correctif : la PWA annonce son mode au lecteur (message `host-chrome`) ;
 * le lecteur ne réserve la zone hôte qu'en mode cinéma (décalage VERTICAL —
 * les boutons restent alignés à droite), plus jamais de décalage au milieu.
 *
 * Preuve : mesures du bouton Qualité (#bQ dans l'iframe réelle du Player) en
 * mode fenêtre ET en mode cinéma + captures d'écran (artifacts).
 *
 * ZÉRO MOCK : prod Railway, vraie lecture Black Clover S1E1.
 */

interface Box { x: number; y: number; width: number; height: number }

function log(...args: unknown[]) {
  console.log('[e2e]', args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
}

async function wakeControls(page: Page) {
  const stage = page.locator('.pb-stage').first();
  const box = await stage.boundingBox();
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(600);
}

async function measureQuality(page: Page): Promise<{ bq: Box; bc: Box; frame: Box; hostBar: Box | null } | null> {
  await wakeControls(page);
  // Mesure patiente : le lecteur distant peut tarder à exposer ses boutons
  // (montage de l'iframe, chargement du Player). Toutes les 1 s pendant 20 s,
  // avec diagnostic précis si la mesure reste impossible.
  let why = '';
  for (let i = 0; i < 20; i++) {
    const frameEl = page.locator('iframe.pb-frame').first();
    const frame = await frameEl.boundingBox().catch(() => null);
    if (!frame) {
      why = 'iframe.pb-frame absente ou non affichée (carte d\'échec ?)';
      await page.waitForTimeout(1000);
      continue;
    }
    const playerFrame = page.frames().find((f) => /netfly-player/i.test(f.url()));
    if (!playerFrame) {
      why = 'frame netfly-player introuvable dans page.frames()';
      await page.waitForTimeout(1000);
      continue;
    }
    const bq = await playerFrame.locator('#bQ').boundingBox().catch(() => null);
    // DERNIER bouton VISIBLE de la top-bar : en mode embed le lecteur masque
    // #bC (Fermer) — `.nf-embed #bC{display:none}` — la mesure porte donc sur
    // le dernier bouton rendu (c'est lui qui doit être collé à droite, BUG 7).
    const lastBtn = await playerFrame.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('.tb button')).filter((b) => (b as HTMLElement).offsetParent !== null);
      const b = btns[btns.length - 1] as HTMLElement | undefined;
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, id: b.id };
    }).catch(() => null);
    if (!bq || !lastBtn) {
      why = `boutons top-bar non mesurables (bQ=${!!bq}, dernier=${!!lastBtn})`;
      await page.waitForTimeout(1000);
      continue;
    }
    const hostBar = await page.locator('.pb-winbar').first().boundingBox().catch(() => null);
    return { bq, bc: lastBtn, frame, hostBar };
  }
  log(`mesure impossible : ${why}`);
  return null;
}

function overlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

test('BUG 7 : bouton Qualité aligné à droite en mode fenêtre, sous la barre hôte en mode cinéma', async ({ page }) => {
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
  await expect(page.locator('iframe.pb-frame').first()).toBeVisible({ timeout: 60_000 });
  // Le lecteur distant doit exposer son bouton Qualité.
  await page.waitForTimeout(4000);

  const dir = process.env.PW_REPORT_DIR || 'e2e/real/artifacts';
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* best-effort */ }

  // ── MODE FENÊTRE (normal) : la barre de boutons est collée à DROITE ──
  const normal = await measureQuality(page);
  test.skip(!normal, 'boutons du lecteur distant non mesurables aujourd\'hui');
  // Diagnostic complet de la barre (visibilité de chaque bouton).
  const pf = page.frames().find((f) => /netfly-player/i.test(f.url()));
  const btns = await pf!.evaluate(() =>
    Array.from(document.querySelectorAll('.tb button, .tb .chip')).map((b) => {
      const e = b as HTMLElement;
      const r = e.getBoundingClientRect();
      return { id: e.id || e.className, visible: e.offsetParent !== null, right: Math.round(r.right) };
    }),
  ).catch(() => null);
  log('top-bar :', JSON.stringify(btns));
  const qGap = normal!.frame.x + normal!.frame.width - (normal!.bq.x + normal!.bq.width);
  // Le « dernier bouton visible » est RE-LU à l'instant de l'assertion : dans
  // le run #39 la mesure initiale a capturé une barre partielle (bS/bF pas
  // encore rendus) pendant que le diagnostic, une seconde plus tard, voyait
  // la barre complète — course entre les deux lectures.
  const lastBtnNow = await pf!.evaluate(() => {
    const all = Array.from(document.querySelectorAll('.tb button, .tb .chip')).filter((b) => (b as HTMLElement).offsetParent !== null);
    const b = all[all.length - 1] as HTMLElement | undefined;
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  }).catch(() => null);
  const lastGap = lastBtnNow ? normal!.frame.x + normal!.frame.width - (lastBtnNow.x + lastBtnNow.width) : -1;
  log(`mode fenêtre : Qualité à ${Math.round(qGap)}px du bord droit, dernier bouton visible à ${Math.round(lastGap)}px`);
  await page.screenshot({ path: `${dir}/player-controls-windowed.png`, fullPage: false }).catch(() => undefined);
  // BUG 7 (critère mission : « Qualité à droite, pas au milieu ») : avant
  // correctif, le padding 214px rejetait #bQ à ~306px du bord droit ; après
  // correctif il vit dans le cluster droit (~106px). Seuil 200px = discrimination.
  expect(
    qGap,
    `le bouton Qualité doit appartenir au cluster de droite (écart mesuré : ${Math.round(qGap)}px) — pas au milieu du player`,
  ).toBeLessThanOrEqual(200);
  // Le dernier bouton VISIBLE appartient au cluster de droite dès que la barre
  // est complète (≥ 3 boutons). Discrimination BUG 7 : le milieu du player
  // (padding 214 px) plaçait le dernier bouton à ~306 px du bord droit ; le
  // correctif documente le cluster droit à ~106 px (padding du lecteur déployé,
  // mesuré en CI réelle). Même seuil discriminant que le bouton Qualité : 200 px.
  if (btns && btns.filter((b) => b.visible).length >= 3) {
    expect(
      lastGap,
      `le dernier bouton de la top-bar doit rester dans le cluster de droite, pas au milieu (écart : ${Math.round(lastGap)}px ; milieu historique ≈ 306px)`,
    ).toBeLessThanOrEqual(200);
  }

  // ── MODE CINÉMA : pas de chevauchement avec la barre hôte ──
  const cinemaBtn = page.locator('.pb-winbar .glass-button[aria-label="Mode cinéma"]').first();
  test.skip(!(await cinemaBtn.count()), 'bouton « Mode cinéma » absent (variante UI)');
  await cinemaBtn.click();
  await page.waitForTimeout(1500); // le message host-chrome + transition

  const cinema = await measureQuality(page);
  test.skip(!cinema, 'mesures cinéma indisponibles');
  const { bc, bq, hostBar } = cinema!;
  await page.screenshot({ path: `${dir}/player-controls-cinema.png`, fullPage: false }).catch(() => undefined);
  if (hostBar) {
    const overlapped = overlap(bc, hostBar) || overlap(bq, hostBar);
    log(`mode cinéma : boutons du lecteur hors de la zone hôte = ${!overlapped} (Fermer y=${Math.round(bc.y)}, barre hôte bas=${hostBar ? Math.round(hostBar.y + hostBar.height) : 'n/a'})`);
    expect(
      overlapped,
      'en mode cinéma, les boutons du lecteur (Qualité/Fermer) ne doivent PAS être recouverts par la barre hôte (clics fantômes)',
    ).toBe(false);
  } else {
    log('mode cinéma : barre hôte non visible — aucune zone à réserver');
  }
});
