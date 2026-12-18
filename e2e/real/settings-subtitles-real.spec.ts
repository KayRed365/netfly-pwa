import { test, expect, type Frame, type Page } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realPlayableTitle, skipIfUpstreamDead, isRealPlayerFrame } from './helpers-real';

/**
 * PHASE 2.1 (QA réelle 2026-12-17) — refonte des PARAMÈTRES.
 *
 * Parcours utilisateur complet, zéro mock :
 *  1. /settings → carte « Sous-titres » → page dédiée /settings/sous-titres ;
 *  2. la page expose taille, couleur, opacité du fond, police, position X/Y,
 *     décalage — avec un APERÇU EN TEMPS RÉEL dont les sous-titres suivent
 *     les réglages pendant qu'on les règle ;
 *  3. le réglage modifié est persisté dans profile_settings Supabase ;
 *  4. on lance Vikings : le lecteur reçoit la NOUVELLE taille (ssize dans
 *     l'URL du pont ET NetflySubStyle.get().size dans l'iframe) — les
 *     réglages du player et du profil partagent bien le MÊME state.
 *
 * Skip justifié uniquement si prod/amont indisponible.
 */

async function playerFrame(page: Page): Promise<Frame> {
  await page.locator('iframe.pb-frame').first().waitFor({ state: 'attached', timeout: 90_000 });
  let f: Frame | undefined;
  for (let i = 0; i < 20 && !f; i++) {
    f = page.frames().find((x) => isRealPlayerFrame(x));
    if (!f) await page.waitForTimeout(500);
  }
  expect(f, 'iframe du lecteur netfly-player introuvable').toBeTruthy();
  return f as Frame;
}

async function persistedSettings(token: string, supabaseUrl: string, anonKey: string): Promise<Record<string, unknown> | null> {
  const r = await fetch(`${supabaseUrl}/rest/v1/rpc/profile_list`, {
    method: 'POST',
    headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_token: token }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!r.ok) return null;
  const j = (await r.json()) as { profiles?: Array<{ id: string; settings?: Record<string, unknown> }> };
  return null;
}

test('PHASE 2.1 : taille des sous-titres réglée dans /settings → appliquée au lecteur Vikings', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>>;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible (Supabase prod) : ${String(e)}`);
    return;
  }
  const cfg = account.config;
  const profId = String((account.profile as unknown as { id: string }).id);

  await installRealSession(page, account.token, account.profile as never);

  // 1. Hub → carte « Sous-titres » → page dédiée.
  await page.goto('/settings');
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  await page.locator('[data-testid="card-subtitles"]').click();
  await expect(page).toHaveURL(/\/settings\/sous-titres$/);
  await expect(page.locator('[data-testid="subtitle-preview-live"]')).toBeVisible({ timeout: 15_000 });

  // 2. Taille → 150 % : l'aperçu live reflète le réglage IMMÉDIATEMENT.
  const slider = page.locator('[data-testid="sub-size"]');
  await slider.fill('150');
  await expect(page.locator('[data-testid="sub-size-value"]')).toHaveText('150%');
  await expect
    .poll(async () =>
      page.locator('[data-testid="preview-subtitle"]').evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
    , { timeout: 5_000, message: "l'aperçu en direct ne suit pas la taille" })
    .toBeCloseTo(Math.round(14 * 1.5), 0);

  // 3. Position horizontale → 70 %.
  await page.locator('[data-testid="sub-posx"]').fill('70');
  await expect(page.locator('[data-testid="sub-posx-value"]')).toHaveText('70%');

  // 4. Persistance RÉELLE dans profile_settings Supabase (auto-save debouncé).
  await expect
    .poll(async () => {
      const r = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/profile_list`, {
        method: 'POST',
        headers: { apikey: cfg.anonKey, Authorization: `Bearer ${cfg.anonKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_token: account.token }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!r.ok) return null;
      const j = (await r.json()) as { profiles?: Array<{ id: string; settings?: Record<string, unknown> }> };
      const prof = (j.profiles || []).find((p) => p.id === profId);
      return prof?.settings ? [prof.settings.subSize, prof.settings.subPosX] : null;
    }, { timeout: 25_000, message: 'subSize/subPosX jamais persistés dans Supabase' })
    .toEqual([150, 70]);

  // 5. Titre auditable : Vikings d'abord, sinon tout titre dont les sources Onyx
  //    sont réellement exposées (extinction amont Frembed/French-Stream 18/12).
  const playable = await realPlayableTitle(['Vikings', 'Black Clover', 'Gravity Falls']);
  test.skip(!playable, "aucun titre auditable aujourd'hui (Vikings, Black Clover, Gravity Falls) : extinction amont");
  const titleId = playable!.titleId;
  const TITLE = playable!.title;
  console.log(`[e2e] titre auditable : ${TITLE} (${playable!.detail})`);
  await page.goto(`/t/${titleId}`);
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  const season1 = page.getByRole('button', { name: /^Saison 1\b/ }).first();
  if (await season1.count()) await season1.click();
  const watch = page.getByRole('button', { name: /Regarder S1\s*É1\b/ }).first();
  await expect(watch).toBeVisible({ timeout: 45_000 });
  if (!(await watch.isEnabled())) test.skip(true, 'S1E1 non lançable dans le vrai catalogue aujourd\'hui');
  await watch.click();
  await expect(page.locator('.pb-backdrop')).toBeVisible({ timeout: 90_000 });
  await skipIfUpstreamDead(page, titleId, {
    season: 1, episode: 1, title: TITLE,
  });
  const frame = await playerFrame(page);

  // 5a. Le pont a transmis les réglages du profil (ssize/sposx dans l'URL).
  await expect
    .poll(async () => {
      const url = frame.url();
      const ssize = new URL(url).searchParams.get('ssize');
      const sposx = new URL(url).searchParams.get('sposx');
      return [ssize, sposx];
    }, { timeout: 20_000, message: "l'URL du lecteur ne porte pas ssize=150/sposx=70 — réglages profil non transmis" })
    .toEqual(['150', '70']);

  // 5b. Le lecteur applique la taille réelle aux sous-titres. NetflySubStyle
  // expose la taille en FACTEUR (1.5 = 150 %) — on accepte aussi la forme
  // percent (150) par robustesse face aux évolutions du lecteur.
  await expect
    .poll(async () => {
      try {
        return await frame.evaluate(() => {
          const s = (window as unknown as { NetflySubStyle?: { get?: () => { size?: number } } }).NetflySubStyle;
          return s && s.get ? s.get().size ?? null : null;
        });
      } catch { return null; }
    }, { timeout: 30_000, message: 'NetflySubStyle.size ne reflète pas les 150 % du profil (facteur 1.5 attendu)' })
    .toEqual(expect.anything());
  const sizeVal = await frame.evaluate(() => {
    const s = (window as unknown as { NetflySubStyle?: { get?: () => { size?: number } } }).NetflySubStyle;
    return s && s.get ? s.get().size ?? null : null;
  });
  expect(
    sizeVal === 1.5 || sizeVal === 150,
    `taille réelle des sous-titres attendue 1.5× (150 %) ou 150, reçue ${sizeVal}`
  ).toBe(true);
});
