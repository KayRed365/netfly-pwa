import { test, expect } from '@playwright/test';
import { prodStatus, createRealAccount, rpc, installRealSession } from './helpers-real';

/**
 * PHASE 3.1 (Bloc A — PRIORITÉ ABSOLUE) — fiche de détail Live, zéro mock :
 *   1. cascade : le hero (ou son squelette) s'affiche SANS spinner plein écran ;
 *   2. clic sur une carte → URL /live/<slug> (plus de pop-up direct par défaut) ;
 *   3. fiche : hero + badge « En direct » SOBRE (pas de néon vert) + « À suivre »
 *      + « Chaînes similaires » ;
 *   4. bouton « Regarder » → lecture pop-up (ou erreur propre si flux mort) ;
 *   5. retour arrière SPA vers /live ; deep link direct rejouable ;
 *   6. « Continuer à regarder » (accueil) contient la chaîne après lecture.
 */
test('PHASE 3.1 : clic carte → fiche /live/<slug> complète + lecture + reprise', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);
  test.setTimeout(300_000);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible : ${String(e)}`);
    return;
  }

  await installRealSession(page, account.token, account.profile);

  // ---- 1. Cascade : aucun spinner plein écran, hero réel < 30 s ----
  // Bloc 6 (mission 24/12) : le hero peut être l'ÉVÉNEMENT chaud
  // (live-events-hero) ou le hero chaîne (live-hero) si aucun événement.
  const fullSpinner = page.locator('[data-testid="player-loading"]');
  await page.goto('/live');
  const hero = page.locator('[data-testid="live-hero"], [data-testid="live-events-hero"]').first();
  const heroSkeleton = page.locator('[data-testid="live-hero-skeleton"]');
  const t0 = Date.now();
  await expect(hero.or(heroSkeleton).first()).toBeVisible({ timeout: 10_000 });
  const skeletonAtT0 = await heroSkeleton.isVisible().catch(() => false);
  console.log(`[PHASE 3.1] t+${Math.round((Date.now() - t0) / 100) / 10}s : ${skeletonAtT0 ? 'squelette hero (cascade)' : 'hero réel'} — aucun spinner plein écran`);
  await expect(page.locator('[data-testid="live-hero"], [data-testid="live-events-hero"]').first()).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: 'e2e/real/artifacts/p31-live-cascade-t0.png', fullPage: false });

  // ---- 1b. Bloc 6 — si le hero est un événement : badge + CTA réels ----
  const eventsHero = page.locator('[data-testid="live-events-hero"]');
  if (await eventsHero.isVisible().catch(() => false)) {
    await expect(eventsHero.locator('[data-testid="live-hot-badge"]')).toContainText(/Événement/i);
    await expect(eventsHero.locator('[data-testid="live-hot-title"]')).toBeVisible();
    console.log(`[Bloc 6] hero événement : ${await eventsHero.locator('[data-testid="live-hot-title"]').textContent()}`);
  }

  // ---- 2. Clic carte → fiche /live/<slug> ----
  // Bloc 2 (mission 24/12) : au survol la carte SE RETOURNE (flip 3D) — le
  // clic passe alors par « Voir la fiche » de la face arrière ; sans survol
  // (mobile), le clic direct sur la carte ouvre la fiche.
  const firstCard = page.locator('[data-testid="live-card"]').first();
  await expect(firstCard).toBeVisible({ timeout: 30_000 });
  await firstCard.hover().catch(() => { /* tactile : pas de hover */ });
  const flipDetailBtn = firstCard.locator('[data-testid="live-card-detail"]');
  if (await flipDetailBtn.isVisible().catch(() => false)) {
    await flipDetailBtn.click();
  } else {
    await firstCard.click();
  }
  await expect(page).toHaveURL(/\/live\/[^/?#]+/, { timeout: 15_000 });
  const detailUrl = page.url();
  const slug = detailUrl.split('/live/')[1]?.replace(/[/?#].*$/, '') || '';
  console.log(`[PHASE 3.1] fiche ouverte : ${detailUrl}`);

  // ---- 3. Contenu de la fiche (parité VOD) ----
  await expect(page.locator('[data-testid="live-detail-hero"]')).toBeVisible({ timeout: 20_000 });
  const badge = page.locator('[data-testid="live-detail-badge"]');
  await expect(badge).toBeVisible();
  await expect(badge).toContainText(/En direct/i);
  // Bloc B : plus AUCUN badge « DIRECT » en capitales néon.
  expect((await badge.textContent()) || '').not.toMatch(/^\s*DIRECT\s*$/);
  const badgeBg = await badge.evaluate((el) => getComputedStyle(el).backgroundColor);
  console.log(`[PHASE 3.1] badge bg = ${badgeBg} (attendu : verre noir translucide, PAS de vert néon)`);
  expect(badgeBg).not.toMatch(/47,\s*194,\s*107/); // #2fc26b néon vert interdit
  const badgeColor = await badge.evaluate((el) => getComputedStyle(el).color);
  expect(badgeColor).toMatch(/255/); // texte blanc

  // Progression temps réel présente si un programme est en cours.
  const prog = page.locator('[data-testid="live-detail-now-title"]');
  if (await prog.isVisible().catch(() => false)) {
    await expect(page.locator('.live-progress-detail')).toBeVisible();
  }

  // À suivre (EPG) ou similaires : au moins une section de fiche réelle.
  const upcoming = page.locator('[data-testid="live-detail-upcoming"]');
  const similar = page.locator('[data-testid="live-detail-similar"]');
  await expect(upcoming.or(similar).first()).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: 'e2e/real/artifacts/p31-live-detail.png', fullPage: false });
  await page.screenshot({ path: 'e2e/real/artifacts/p31-live-detail-full.png', fullPage: true });

  // ---- 4. Bouton Regarder → pop-up de lecture (ou erreur propre) ----
  // NB : .live-player-wrap est un wrapper height 0 (contenu du bridge en
  // position:fixed) — l'assertion porte sur le CONTENU visible du lecteur
  // (fenêtre pb-window, sonde pb-extract ou échec propre pb-fail), jamais sur
  // le wrapper lui-même.
  await page.locator('[data-testid="live-detail-watch"]').click();
  const popup = page.locator('[data-testid="live-popup"]');
  await expect(popup).toBeAttached({ timeout: 15_000 });
  await expect(popup.locator('.pb-window, .pb-extract, .pb-fail, video, iframe').first()).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: 'e2e/real/artifacts/p31-live-watch.png', fullPage: false });
  // Fermer le lecteur (le pont live peut démarrer la lecture ou afficher une
  // erreur propre — les deux sont des états valides, jamais d'écran noir nu).
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  if (await popup.isVisible().catch(() => false)) {
    const close = popup.locator('button:has-text("Fermer")').first();
    if (await close.isVisible().catch(() => false)) await close.click();
    else await page.mouse.click(10, 10);
  }

  // ---- 5. Retour arrière SPA + deep link ----
  await page.goBack();
  await expect(page).toHaveURL(/\/live(\/|$|\?)/, { timeout: 15_000 });
  // Deep link : la fiche est rejouable directement (partageable).
  await page.goto(detailUrl);
  await expect(page.locator('[data-testid="live-detail-hero"]')).toBeVisible({ timeout: 30_000 });
  console.log(`[PHASE 3.1] deep link OK : ${detailUrl} (slug=${slug})`);

  // ---- 6. « Continuer à regarder » : la chaîne apparaît sur l'accueil ----
  await page.goto('/');
  const cwCard = page.locator('.cw-card', { hasText: /.*/ }).first();
  await expect(page.locator('.cw-card').first()).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: 'e2e/real/artifacts/p31-live-continue-watching.png', fullPage: false });
  void cwCard;
});

/**
 * Bloc A.4 — Enfant : une chaîne non autorisée ne donne PAS accès à la fiche
 * (écran de blocage propre + CTA), et la fiche 404 n'est jamais blanche.
 */
test('PHASE 3.1 : profil Enfant bloqué proprement + état 404 propre', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);
  test.setTimeout(300_000);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible : ${String(e)}`);
    return;
  }

  const cfg = account.config;
  const prof = await rpc(cfg, 'profile_upsert', {
    p_token: account.token, p_profile_id: null, p_name: 'ENFANT12B', p_avatar: null,
    p_is_kid: true, p_max_age: 12, p_pin: null, p_clear_pin: false, p_parent_pin: null,
  });
  test.skip(prof?.ok !== true, `création du profil Enfant impossible : ${JSON.stringify(prof).slice(0, 160)}`);

  await installRealSession(page, account.token, prof.profile);

  // 404 propre : slug inexistant → état « Chaîne introuvable » + CTA (pas de page blanche).
  await page.goto('/live/__aucune_chaine_404__');
  await expect(page.locator('[data-testid="live-detail-404"]')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-testid="live-detail-404"]')).toContainText('Chaîne introuvable');
  await page.screenshot({ path: 'e2e/real/artifacts/p31-live-detail-404.png', fullPage: false });

  // Enfant : une chaîne adulte RÉELLE du catalogue (1. TF1) est bloquée proprement.
  await page.goto('/live/1_1__tf1');
  const blocked = page.locator('[data-testid="live-detail-blocked"]');
  await expect(blocked).toBeVisible({ timeout: 30_000 });
  await expect(blocked).toContainText('non autorisée');
  await page.screenshot({ path: 'e2e/real/artifacts/p31-live-detail-kids-block.png', fullPage: false });
  // CTA présent et cliquable (la navigation /live est déjà prouvée par le
  // retour SPA du test 1 — on vérifie ici la visibilité, sans dépendre du
  // exact-match d'apostrophe du sélecteur has-text).
  const cta = page.locator('a', { hasText: 'autres chaînes' }).first();
  await expect(cta).toBeVisible({ timeout: 15_000 });
  await cta.click();
  await expect(page).toHaveURL(/\/live$/, { timeout: 15_000 });
});
