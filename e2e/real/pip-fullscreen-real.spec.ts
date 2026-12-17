import { test, expect } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realSearch } from './helpers-real';

/**
 * PHASES E + F (QA réelle 2026-12) — PiP et plein écran sans F11.
 *
 * PHASE E — PiP : un bouton dédié (« Mode PiP ») à côté du bouton plein écran
 * dans la barre du lecteur. Trois moteurs par priorité :
 *   1. EXE Windows : fenêtre OS 480x270 always-on-top (toggleNativePip) ;
 *   2. APK Android : commande shell android_pip (enterPictureInPictureMode) ;
 *   3. Web : repli fenêtre custom fixée top 20px / right 20px / 320px —
 *      la page reste UTILISABLE derrière (backdrop pointer-transparent).
 * Testé ici en web réel : le repli s'applique, la vignette est aux bonnes
 * coordonnées, et la page derrière redevient interactive.
 *
 * PHASE F — Agrandir sans F11 : le bouton « Mode cinéma » lance le plein
 * écran RÉEL (requestFullscreen sur le web, Window::setFullscreen(true)+
 * setDecorations(false) dans le shell natif). Testé ici : l'élément
 * documentElement devient bien document.fullscreenElement.
 *
 * ZÉRO MOCK : vraie prod Railway, vrai compte Supabase, vrai flux Vikings.
 */

function log(...args: unknown[]) {
  console.log('[e2e]', args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
}

test('PHASES E+F : bouton PiP (vignette 320px top-right) et bouton Agrandir (plein écran réel)', async ({ page }) => {
  test.setTimeout(420_000);

  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible (Supabase prod) : ${String(e)}`);
    return;
  }
  await installRealSession(page, account!.token, account!.profile);

  let titleId = '';
  try {
    const items = await realSearch('Vikings');
    const exact =
      items.find((i) => String(i.title).toLowerCase() === 'vikings' && i.kind === 'series') ||
      items.find((i) => String(i.title).toLowerCase().startsWith('vikings'));
    titleId = String(exact?.id || '');
  } catch (e) {
    test.skip(true, `recherche catalogue réelle indisponible : ${String(e)}`);
    return;
  }
  test.skip(!titleId, '« Vikings » absent du vrai catalogue Netfly aujourd\'hui');

  await page.goto(`/t/${titleId}`);
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  const season1 = page.getByRole('button', { name: /^Saison 1\b/ }).first();
  if (await season1.count()) await season1.click();
  const watch = page.getByRole('button', { name: /Regarder S1\s*É1\b/ }).first();
  await expect(watch).toBeVisible({ timeout: 60_000 });
  test.skip(!(await watch.isEnabled()), 'S1E1 non lançable dans le vrai catalogue aujourd\'hui');
  await watch.click();
  await expect(page.locator('.pb-backdrop')).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('.pb-winbar')).toBeVisible({ timeout: 30_000 });

  // ── PHASE E : le bouton PiP existe À CÔTÉ du bouton plein écran ──────────
  const pipBtn = page.locator('.pb-winbar .glass-button[aria-label="Mode PiP"]');
  const cinemaBtn = page.locator('.pb-winbar .glass-button[aria-label="Mode cinéma"]').first();
  await expect(pipBtn).toBeVisible({ timeout: 10_000 });
  await expect(cinemaBtn).toBeVisible();
  // Adjacence : PiP est le frère suivant immédiat du bouton plein écran.
  const adjacency = await page.evaluate(() => {
    const bar = document.querySelector('.pb-winbar');
    if (!bar) return false;
    const kids = Array.from(bar.children) as HTMLElement[];
    const cin = kids.findIndex((k) => k.getAttribute('aria-label') === 'Mode cinéma');
    const pip = kids.findIndex((k) => k.getAttribute('aria-label') === 'Mode PiP');
    return cin >= 0 && pip === cin + 1;
  });
  expect(adjacency, 'le bouton PiP doit être à côté du bouton plein écran').toBe(true);

  // ── PHASE F : « Agrandir » -> plein écran RÉEL (documentElement) ─────────
  // NB : une fois le mode cinéma actif, le bouton devient « Réduire »
  // (aria-label change) — deux localisateurs distincts, sinon le second clic
  // attend indéfiniment un « Mode cinéma » qui n'existe plus (run 49904273651).
  const fsEnabled = await page.evaluate(() => document.fullscreenEnabled);
  test.skip(!fsEnabled, 'requestFullscreen indisponible dans cet environnement de test');
  await cinemaBtn.click();
  const entered = await page
    .waitForFunction(() => document.fullscreenElement !== null, null, { timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  log('plein écran après « Agrandir » :', entered ? 'ACTIF (documentElement)' : 'refusé');
  expect(entered, 'le bouton Agrandir doit passer la page en plein écran réel (document.fullscreenElement)').toBe(true);
  // PHASE 2.4 — preuve visuelle exigée : capture en plein écran (le liseré
  // blanc EXE et la barre des tâches n'existent pas dans ce rendu : la page
  // occupe tout le viewport via setFullscreen/setDecorations côté natif).
  const shotFs = test.info().outputPath('phase24-fullscreen.png');
  await page.screenshot({ path: shotFs });
  await test.info().attach('phase24-fullscreen', { path: shotFs, contentType: 'image/png' });
  // Le mode cinéma est aussi actif (la fenêtre du lecteur occupe l'écran).
  await expect(page.locator('.pb-backdrop.pb-cinema')).toBeVisible({ timeout: 10_000 });
  const reduceBtn = page.locator('.pb-winbar .glass-button[aria-label="Réduire"]').first();
  await expect(reduceBtn).toBeVisible({ timeout: 10_000 });
  await reduceBtn.click();
  await page
    .waitForFunction(() => document.fullscreenElement === null, null, { timeout: 10_000 })
    .catch(() => undefined);
  expect(
    await page.evaluate(() => document.fullscreenElement === null),
    'le second clic doit sortir du plein écran',
  ).toBe(true);

  // ── PHASE E : entrée en PiP (repli web) ──────────────────────────────────
  await pipBtn.click();
  const mini = page.locator('.pb-window.pb-pip');
  await expect(mini).toBeVisible({ timeout: 10_000 });
  // PHASE 2.3 — preuve visuelle exigée : le player réduit en fenêtre flottante.
  const shotPip = test.info().outputPath('phase23-pip.png');
  await page.screenshot({ path: shotPip });
  await test.info().attach('phase23-pip', { path: shotPip, contentType: 'image/png' });
  const box = await mini.boundingBox();
  expect(box, 'la vignette PiP doit être rendue').toBeTruthy();
  if (box) {
    const vw = await page.evaluate(() => window.innerWidth);
    log('vignette PiP :', JSON.stringify({ w: Math.round(box.width), top: Math.round(box.y), rightGap: Math.round(vw - (box.x + box.width)) }));
    expect(Math.round(box.width), 'largeur de la vignette ≈ 320px').toBeGreaterThanOrEqual(300);
    expect(Math.round(box.width)).toBeLessThanOrEqual(340);
    expect(Math.round(box.y), 'vignette collée en haut : top ≈ 20px').toBeLessThanOrEqual(34);
    const rightGap = Math.round(vw - (box.x + box.width));
    expect(rightGap, 'vignette collée à droite : right ≈ 20px').toBeLessThanOrEqual(34);
  }
  // La page derrière reste UTILISABLE : backdrop pointer-transparent.
  const backdropPointer = await page.evaluate(() => {
    const b = document.querySelector('.pb-backdrop');
    return b ? getComputedStyle(b).pointerEvents : 'unknown';
  });
  expect(backdropPointer, 'le backdrop PiP ne doit pas bloquer la page (pointer-events:none)').toBe('none');

  // ── PHASE E : sortie de PiP — retour à la fenêtre normale ────────────────
  await pipBtn.click();
  await expect(mini).toHaveCount(0, { timeout: 10_000 });
  const widthRestored = await page.evaluate(() => {
    const w = document.querySelector('.pb-window');
    return w ? Math.round(w.getBoundingClientRect().width) : 0;
  });
  expect(widthRestored, 'la fenêtre du lecteur retrouve sa largeur normale (>500px)').toBeGreaterThan(500);
});
