import { test, expect, type Frame } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realPlayableTitle, skipIfUpstreamDead, isRealPlayerFrame } from './helpers-real';

/**
 * PHASE 2 (QA réelle 2026-12) — sous-titres :
 *  2.1  décalage par défaut +1.5 s (compense la latence constatée) ;
 *  2.2  boutons −0,5 s / +0,5 s avec compteur central ;
 *  2.3  position réglable + « Centrer » ;
 *  2.4  taille/couleur/fond/opacité toujours appliqués (netfly-subs-style).
 * PERSISTANCE PAR PROFIL : chaque changement dans le lecteur est renvoyé à la
 * PWA ({netfly:'sub-prefs'}) et écrit dans Supabase (profile_save_settings).
 *
 * ZÉRO MOCK : prod Railway, vrai compte Supabase, vraies pistes OpenSubtitles.
 * Skip justifié si la prod ou l'amont est indisponible.
 */

async function playerFrame(page: import('@playwright/test').Page): Promise<Frame> {
  await page.locator('iframe.pb-frame').first().waitFor({ state: 'attached', timeout: 90_000 });
  let f: Frame | undefined;
  for (let i = 0; i < 20 && !f; i++) {
    // isRealPlayerFrame ÉCARTE l'iframe de préchauffage (?embed=warm, PlayerWarmup)
    // qui matche /netfly-player/ comme la vraie frame — géométrie/vidéo fantôme.
    f = page.frames().find((x) => isRealPlayerFrame(x));
    if (!f) await page.waitForTimeout(500);
  }
  expect(f, 'iframe du lecteur netfly-player introuvable').toBeTruthy();
  return f as Frame;
}

async function openVikingsPlayer(
  page: import('@playwright/test').Page,
  token: string,
  profile: Record<string, unknown>,
): Promise<{ frame: Frame; titleId: string }> {
  await installRealSession(page, token, profile as never);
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
  await page.goto(`/t/${titleId}`);
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  const season1 = page.getByRole('button', { name: /^Saison 1\b/ }).first();
  if (await season1.count()) await season1.click();
  const watch = page.getByRole('button', { name: /Regarder S1\s*É1\b/ }).first();
  await expect(watch).toBeVisible({ timeout: 45_000 });
  if (!(await watch.isEnabled())) test.skip(true, 'S1E1 non lançable dans le vrai catalogue aujourd\'hui');
  await watch.click();
  await expect(page.locator('.pb-backdrop')).toBeVisible({ timeout: 90_000 });
  // Run 49895150857 (16/12 20:34) : sans source résolue, aucun iframe player
  // n'existe et le réglage d'offset n'a pas de cadre — preuve HTTP puis SKIP
  // MOTIVÉ quand l'amont est HS (échec amont, pas un bug PWA).
  await skipIfUpstreamDead(page, titleId, {
    season: 1, episode: 1, title: TITLE,
  });
  const frame = await playerFrame(page);
  await expect
    .poll(async () => frame.locator('#v').evaluate((v) => (v as HTMLVideoElement).readyState).catch(() => 0), {
      timeout: 90_000,
      message: 'la vidéo du lecteur ne démarre pas (readyState < 2)',
    })
    .toBeGreaterThan(1);
  // Le frame ET le jeton : l'ancien retour ne renvoyait que titleId (string),
  // et le test appelait « pf.evaluate » sur une string → TypeError systématique.
  return { frame, titleId };
}

test('PHASE 2 : offset par défaut +1.5 s, réglage ±0.5 s, persistance profil Supabase', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible (Supabase prod) : ${String(e)}`);
    return;
  }
  const { frame: pf } = await openVikingsPlayer(page, account.token, account.profile as unknown as Record<string, unknown>);

  // 2.1 : le décalage PAR DÉFAUT du lecteur est +1.5 s.
  const defaultOffset = await pf.evaluate(() => {
    const s = (window as unknown as { NetflySubStyle?: { get?: () => { offset: number } } }).NetflySubStyle;
    return s && s.get ? s.get().offset : null;
  });
  expect(defaultOffset, 'NetflySubStyle indisponible dans le lecteur').not.toBeNull();
  expect(defaultOffset, `décalage par défaut attendu +1.5 s, reçu ${defaultOffset}`).toBeCloseTo(1.5, 5);

  // Enregistre les messages sub-prefs reçus par la PWA (parent).
  await page.evaluate(() => {
    const w = window as unknown as { __subPrefs: Array<Record<string, unknown>> };
    w.__subPrefs = [];
    window.addEventListener('message', (e) => {
      const d = e.data as { netfly?: string; offset?: number } | null;
      if (d && d.netfly === 'sub-prefs') w.__subPrefs.push(d as Record<string, unknown>);
    });
  });

  // 2.2 : panneau -> bouton « +0,5 s » -> offset passe à 2.0.
  await pf.evaluate(() => (window as unknown as { NetflySubStyle?: { open?: () => void } }).NetflySubStyle?.open?.());
  const controls = pf.locator('[data-testid="subs-offset-controls"]');
  await expect(controls).toBeVisible({ timeout: 10_000 });
  await controls.getByRole('button', { name: '+0,5 s' }).click();
  const newOffset = await pf.evaluate(() => {
    const s = (window as unknown as { NetflySubStyle?: { get?: () => { offset: number } } }).NetflySubStyle;
    return s && s.get ? s.get().offset : null;
  });
  expect(newOffset, `offset attendu 2.0 après « +0,5 s », reçu ${newOffset}`).toBeCloseTo(2, 5);

  // Le lecteur a bien renvoyé le réglage au parent. Poll : la livraison du
  // postMessage est asynchrone, une lecture unique peut précéder l'arrivée.
  await expect
    .poll(async () => {
      const prefs = await page.evaluate(
        () => (window as unknown as { __subPrefs: Array<{ offset?: number }> }).__subPrefs,
      );
      return prefs.some((p) => Number(p.offset) === 2);
    }, { timeout: 15_000, message: 'sub-prefs jamais reçus par la PWA (parent)' })
    .toBe(true);

  // PERSISTANCE : le réglage est écrit dans Supabase pour CE profil.
  const cfg = account!.config;
  await expect
    .poll(async () => {
      const r = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/profile_list`, {
        method: 'POST',
        headers: { apikey: cfg.anonKey, Authorization: `Bearer ${cfg.anonKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_token: account!.token }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!r.ok) return null;
      const j = (await r.json()) as { profiles?: Array<{ id: string; settings?: Record<string, unknown> }> };
      const prof = (j.profiles || []).find((p) => p.id === account!.profile.id);
      return prof?.settings?.subOffset ?? null;
    }, { timeout: 20_000, message: 'subOffset jamais persisté dans Supabase' })
    .toBe(2);
});
