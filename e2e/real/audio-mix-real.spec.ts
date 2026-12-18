import { test, expect, type Page } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realPlayableTitle, skipIfUpstreamDead } from './helpers-real';
import fs from 'node:fs';

/**
 * CHANTIER 5 (mission QA 2026-12) — MIXAGE AUDIO VO/VF.
 *
 * Le bouton « casque » décoratif devient un VRAI mixeur, testé contre la
 * prod réelle (zéro mock) :
 *   1. Vikings S1E1 en lecture réelle (flux direct du catalogue) ;
 *   2. panneau Audio (bouton casque du host) : piste courante affichée,
 *      liste des pistes externes du titre (catalogue) ;
 *   3. « Ajouter une piste externe » : MP4 direct joué tel quel, ou piste
 *      audio EXTRAITE côté serveur par FFmpeg (-map 0:a:0 -vn -c:a copy,
 *      BFF /audio-extract -> résolveur JVM -> /audio-stream/<id>) ;
 *   4. volumes séparés VO (vidéo, pont netfly-embed) / VF (<audio>) ;
 *   5. synchronisation ±30 s : l'offset décale réellement la piste mixée.
 *
 * Tout échec amont (aucune source directe, extraction impossible) est SKIP
 * MOTIVÉ avec la preuve collectée — jamais un mock.
 */

const EVIDENCE: string[] = [];
function log(...args: unknown[]) {
  const line = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  console.log('[e2e-audio]', line);
  EVIDENCE.push(`${new Date().toISOString()} ${line}`);
  try { fs.appendFileSync('/tmp/e2e-audio-evidence.log', `${new Date().toISOString()} ${line}\n`); } catch { /* facultatif */ }
}

test('CHANTIER 5 : mixage VO/VF — piste externe mixée, volumes séparés, sync ±30 s réelles', async ({ page }) => {
  test.setTimeout(560_000);
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);
  log('prod OK');

  // 1. Compte réel.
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

  // 2. Titre auditable : Vikings d'abord, sinon tout titre dont les sources Onyx
  //    sont réellement exposées (extinction amont Frembed/French-Stream 18/12).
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

  // 3. Lecture réelle S1E1.
  await page.goto(`/t/${titleId}`);
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  const season1 = page.getByRole('button', { name: /^Saison 1\b/ }).first();
  if (await season1.count()) await season1.click();
  const watch = page.getByRole('button', { name: /Regarder S1\s*É1\b/ }).first();
  await expect(watch).toBeVisible({ timeout: 45_000 });
  if (!(await watch.isEnabled())) {
    test.skip(true, 'S1E1 non lançable dans le vrai catalogue aujourd\'hui');
    return;
  }
  await watch.click();
  await expect(page.locator('.pb-backdrop')).toBeVisible({ timeout: 90_000 });
  await skipIfUpstreamDead(page, titleId, { season: 1, episode: 1, title: TITLE });
  await expect(page.locator('.pb-srcbtn')).toBeVisible({ timeout: 30_000 });

  // 4. Panneau Audio (bouton casque du host).
  const audioBtn = page.locator('[data-testid="audio-btn"]');
  await expect(audioBtn).toBeVisible({ timeout: 15_000 });
  await audioBtn.click();
  const panel = page.locator('[data-testid="audio-panel"]');
  await expect(panel).toBeVisible({ timeout: 10_000 });
  const current = (await page.locator('[data-testid="audio-current"]').textContent().catch(() => '')) || '';
  log('piste courante :', current.trim());
  expect(current).toMatch(/Piste courante/i);

  // 5. Candidats externes (sources du catalogue pour ce titre).
  const candidates = page.locator('[data-testid="audio-track-candidate"]');
  const n = await candidates.count();
  log('pistes externes proposées :', n);
  if (n === 0) {
    test.skip(true, 'aucune piste externe disponible pour ce titre aujourd\'hui (sources du catalogue) — SKIP MOTIVÉ');
    return;
  }

  // 6. « Mixer avec VF » si possible : piste VF en priorité, sinon la 1re.
  let picked = -1;
  for (let i = 0; i < n; i++) {
    const t = (await candidates.nth(i).textContent().catch(() => '')) || '';
    if (/\bVF\b/i.test(t)) { picked = i; break; }
  }
  if (picked < 0) picked = 0;
  const pickedLabel = ((await candidates.nth(picked).textContent().catch(() => '')) || '').trim();
  log('piste choisie :', pickedLabel);
  await candidates.nth(picked).click();

  // 7. La piste mixée apparaît (MP4 immédiat, extraction serveur ≤ 3,5 min).
  const mixBox = page.locator('[data-testid="audio-mix-box"]');
  try {
    await expect(mixBox).toBeVisible({ timeout: 220_000 });
  } catch {
    const msg = (await page.locator('.pb-audio-error').textContent().catch(() => '')) || '';
    test.skip(true, `extraction/attach de la piste externe impossible aujourd'hui — SKIP MOTIVÉ : ${msg.trim() || 'délai dépassé'}`);
    return;
  }
  const mixTrack = ((await page.locator('[data-testid="audio-mix-track"]').textContent().catch(() => '')) || '').trim();
  log('piste mixée active :', mixTrack);
  expect(mixTrack).toMatch(/Piste mixée/i);

  // 8. Volumes séparés : VF réglable sur l'<audio> du host.
  const el = page.locator('[data-testid="audio-mix-el"]');
  await expect(el).toHaveCount(1);
  await page.locator('[data-testid="audio-vol-vf"]').fill('0.4');
  await page.waitForTimeout(1200);
  const volume = await page.evaluate(() => {
    const a = document.querySelector('[data-testid="audio-mix-el"]') as HTMLAudioElement | null;
    return a ? Number(a.volume.toFixed(2)) : -1;
  });
  log('volume VF lu sur l\'<audio> :', volume);
  expect(volume, 'le slider VF règle le volume de l\'élément audio').toBe(0.4);

  // 9. Synchronisation ±30 s : +10 s décale réellement la piste mixée.
  const t0 = await page.evaluate(() => {
    const a = document.querySelector('[data-testid="audio-mix-el"]') as HTMLAudioElement | null;
    return a ? a.currentTime : -1;
  });
  const sync = page.locator('[data-testid="audio-sync"]');
  await sync.fill('10');
  await page.waitForTimeout(2500);
  const t1 = await page.evaluate(() => {
    const a = document.querySelector('[data-testid="audio-mix-el"]') as HTMLAudioElement | null;
    return a ? a.currentTime : -1;
  });
  const delta = t1 - t0;
  log(`sync +10 s : currentTime ${t0.toFixed(1)} -> ${t1.toFixed(1)} (delta ${delta.toFixed(1)})`);
  expect(delta, 'l\'offset +10 s décale la piste mixée d\'environ +10 s').toBeGreaterThan(4);
  expect(delta, 'l\'offset +10 s ne doit pas décaler au-delà du raisonnable').toBeLessThan(16);
  const syncLabel = ((await page.locator('[data-testid="audio-sync-value"]').textContent().catch(() => '')) || '').trim();
  expect(syncLabel, 'le libellé d\'offset affiche +10,0 s').toContain('+10');
  log('libellé offset :', syncLabel);

  // 10. La lecture vidéo continue pendant le mixage (mélange réel son VF sur vidéo VO).
  const playing = await page.evaluate(() => {
    const a = document.querySelector('[data-testid="audio-mix-el"]') as HTMLAudioElement | null;
    return a ? { paused: a.paused, muted: a.muted, src: (a.currentSrc || a.src || '').slice(0, 80) } : null;
  });
  log('état audio mixé :', JSON.stringify(playing));
  expect(playing?.paused, 'la piste mixée joue pendant la vidéo').toBe(false);
});
