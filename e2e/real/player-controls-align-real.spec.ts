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

async function measureQuality(page: Page): Promise<{ bq: Box; frame: Box; hostBar: Box | null } | null> {
  await wakeControls(page);
  const frameEl = page.locator('iframe.pb-frame').first();
  const frame = await frameEl.boundingBox();
  if (!frame) return null;
  const playerFrame = page.frames().find((f) => /netfly-player/i.test(f.url()));
  if (!playerFrame) return null;
  const bq = await playerFrame.locator('#bQ').boundingBox().catch(() => null);
  if (!bq) return null;
  const hostBar = await page.locator('.pb-winbar').first().boundingBox().catch(() => null);
  return { bq, frame, hostBar };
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

  // ── MODE FENÊTRE (normal) : Qualité à DROITE, pas au milieu ──
  const normal = await measureQuality(page);
  test.skip(!normal, 'bouton Qualité du lecteur distant non mesurable aujourd\'hui');
  const rightGapNormal = normal!.frame.x + normal!.frame.width - (normal!.bq.x + normal!.bq.width);
  log(`mode fenêtre : bord droit Qualité à ${Math.round(rightGapNormal)}px du bord droit de l'iframe`);
  await page.screenshot({ path: `${dir}/player-controls-windowed.png`, fullPage: false }).catch(() => undefined);
  // BUG 7 : avant correctif, le padding de 214 px mettait Qualité à ≥ 214 px du bord.
  expect(
    rightGapNormal,
    `le bouton Qualité doit être à droite (écart mesuré : ${Math.round(rightGapNormal)}px) — pas au milieu du player`,
  ).toBeLessThanOrEqual(80);

  // ── MODE CINÉMA : pas de chevauchement avec la barre hôte ──
  const cinemaBtn = page.locator('.pb-winbar .glass-button[aria-label="Mode cinéma"]').first();
  test.skip(!(await cinemaBtn.count()), 'bouton « Mode cinéma » absent (variante UI)');
  await cinemaBtn.click();
  await page.waitForTimeout(1500); // le message host-chrome + transition

  const cinema = await measureQuality(page);
  test.skip(!cinema, 'mesures cinéma indisponibles');
  const { bq, hostBar } = cinema!;
  await page.screenshot({ path: `${dir}/player-controls-cinema.png`, fullPage: false }).catch(() => undefined);
  if (hostBar) {
    const overlapped = overlap(bq, hostBar);
    log(`mode cinéma : Qualité sous la barre hôte = ${!overlapped}`);
    expect(
      overlapped,
      'en mode cinéma, le bouton Qualité ne doit PAS être recouvert par la barre hôte (clics fantômes)',
    ).toBe(false);
  } else {
    log('mode cinéma : barre hôte non visible — aucune zone à réserver');
  }
});
