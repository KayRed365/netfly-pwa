import { test, expect } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realSearch } from './helpers-real';

/**
 * PHASES E + F (QA réelle 2026-12) + CHANTIER 1 (QA réelle 2026-12-17) —
 * PiP FONCTIONNEL et plein écran sans F11.
 *
 * CHANTIER 1 — PiP custom PWA (fenêtre flottante globale) :
 *   - la vignette (320px) est rendue par le PipHost monté à la RACINE de l'App
 *     (hors routeur) : la navigation SPA (fiche → Explorer → fiche) ne la
 *     détruit plus ;
 *   - draggable au pointeur (poignée = panneau méta, l'iframe vidéo conserve
 *     ses propres contrôles), contrainte aux bords, position persistée en
 *     localStorage (netfly_pip_pos_v1) — conservée après F5 ;
 *   - ne bloque PAS le scroll de la page derrière (hôte pointer-transparent,
 *     aucun verrou body) ;
 *   - se ferme UNIQUEMENT via le bouton « Fermer » (ou fin de vidéo) ;
 *   - description rétractable ▼/▲ persistée (netfly_pip_desc_v1), dépliée
 *     par défaut.
 *   Limites navigateur documentées : changer d'onglet ou minimiser le
 *   navigateur ne détruit PAS la session (l'audio continue) mais la vignette
 *   n'est plus visible au-dessus des autres applications.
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

test('PHASE F + CHANTIER 1 : plein écran sans F11 + PiP flottant global (persiste à la navigation, draggable, scroll OK, description rétractable)', async ({ page }) => {
  test.setTimeout(540_000);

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

  // ── PHASE F : « Agrandir » -> plein écran RÉEL (documentElement) ─────────
  const cinemaBtn = page.locator('.pb-winbar .glass-button[aria-label="Mode cinéma"]').first();
  await expect(cinemaBtn).toBeVisible({ timeout: 10_000 });
  const fsEnabled = await page.evaluate(() => document.fullscreenEnabled);
  test.skip(!fsEnabled, 'requestFullscreen indisponible dans cet environnement de test');
  await cinemaBtn.click();
  const entered = await page
    .waitForFunction(() => document.fullscreenElement !== null, null, { timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  log('plein écran après « Agrandir » :', entered ? 'ACTIF (documentElement)' : 'refusé');
  expect(entered, 'le bouton Agrandir doit passer la page en plein écran réel (document.fullscreenElement)').toBe(true);
  const shotFs = test.info().outputPath('phase24-fullscreen.png');
  await page.screenshot({ path: shotFs });
  await test.info().attach('phase24-fullscreen', { path: shotFs, contentType: 'image/png' });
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

  // ── CHANTIER 1 : entrée en PiP — la session passe au PipHost GLOBAL ──────
  // Le lecteur de page se ferme ; la vignette (data-testid=pip-float) est
  // montée à la racine de l'App, HORS routeur.
  const pipBtn = page.locator('.pb-winbar .glass-button[aria-label="Mode PiP"]');
  await expect(pipBtn).toBeVisible({ timeout: 10_000 });
  await pipBtn.click();
  const float = page.locator('[data-testid="pip-float"]');
  await expect(float).toBeVisible({ timeout: 10_000 });
  const shotPip = test.info().outputPath('chantier1-pip-float.png');
  await page.screenshot({ path: shotPip });
  await test.info().attach('chantier1-pip-float', { path: shotPip, contentType: 'image/png' });
  const box0 = await float.boundingBox();
  expect(box0, 'la vignette PiP est rendue').toBeTruthy();
  if (box0) {
    log('vignette PiP :', JSON.stringify({ w: Math.round(box0.width), top: Math.round(box0.y), left: Math.round(box0.x) }));
    expect(Math.round(box0.width), 'largeur de la vignette ≈ 320px').toBeGreaterThanOrEqual(300);
    expect(Math.round(box0.width)).toBeLessThanOrEqual(340);
  }
  // Le lecteur de page s'est fermé (une seule lecture à la fois).
  await expect(page.locator('.pb-backdrop.pb-windowed')).toHaveCount(0, { timeout: 10_000 });
  // La page derrière NE BLOQUE PAS le scroll : ni verrou body, ni hôte cliquable.
  // NB : html{scroll-behavior:smooth} anime les scrollTo — on force 'instant'
  // pour que la lecture de scrollY soit immédiate (le comportement réel de
  // l'utilisateur est bien un scroll fluide de la page, pas un blocage).
  const scrollOk = await page.evaluate(() => {
    const b = document.querySelector('.pb-backdrop');
    const hostPointer = b ? getComputedStyle(b).pointerEvents : 'unknown';
    const bodyOverflow = getComputedStyle(document.body).overflowY;
    window.scrollTo({ top: 400, behavior: 'instant' });
    const scrolled = window.scrollY;
    window.scrollTo({ top: 0, behavior: 'instant' });
    return { hostPointer, bodyOverflow, scrolled };
  });
  log('scroll derrière la vignette :', JSON.stringify(scrollOk));
  expect(scrollOk.hostPointer, 'l\'hôte PiP est pointer-transparent').toBe('none');
  expect(scrollOk.bodyOverflow, 'pas de verrou de scroll body en mode PiP').not.toBe('hidden');
  expect(scrollOk.scrolled, 'la page derrière est réellement scrollable').toBeGreaterThan(0);

  // ── CHANTIER 1 : navigation SPA — la vignette SURVIT ─────────────────────
  await page.locator('nav a[href="/browse"]').first().click();
  await expect(page).toHaveURL(/\/browse/, { timeout: 20_000 });
  await expect(float, 'la vignette survit à la navigation vers Explorer').toBeVisible({ timeout: 10_000 });
  const shotNav = test.info().outputPath('chantier1-pip-navigation.png');
  await page.screenshot({ path: shotNav });
  await test.info().attach('chantier1-pip-navigation', { path: shotNav, contentType: 'image/png' });
  // Retour sur la fiche Vikings par l'UI, en navigation SPA (la recherche est
  // un lien SPA de la navbar) — plus fiable que la carte Accueil (les rangées
  // dépendent du catalogue du jour).
  await page.locator('nav a[aria-label="Rechercher"]').first().click();
  await expect(page).toHaveURL(/\/search/, { timeout: 20_000 });
  await expect(float, 'la vignette survit à la navigation vers la recherche').toBeVisible({ timeout: 10_000 });
  const input = page.locator('input[type="search"]').first();
  await expect(input).toBeVisible({ timeout: 20_000 });
  // Carte ciblée par HREF (/t/<token>) : le titre des cartes est dans la face
  // flip cachée (innerText ne l'expose pas) — le href est fiable et exact.
  const card = page.locator(`a.media-card[href="/t/${titleId}"]`).first();
  let cardFound = false;
  for (let attempt = 0; attempt < 3 && !cardFound; attempt++) {
    await input.click().catch(() => undefined);
    await input.fill('Vikings');
    try {
      await expect(card, 'la recherche réelle retourne « Vikings »').toBeVisible({ timeout: 20_000 });
      cardFound = true;
    } catch {
      const dump = await page.evaluate(() => ({
        cards: document.querySelectorAll('a.media-card').length,
        inputValue: (document.querySelector('input[type="search"]') as HTMLInputElement | null)?.value ?? '(pas d\'input)',
      }));
      log(`recherche Vikings : tentative ${attempt + 1} sans résultat`, JSON.stringify(dump));
    }
  }
  test.skip(!cardFound, 'la recherche réelle n\'a pas retourné « Vikings » aujourd\'hui');
  await card.click();
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  await expect(float, 'la vignette survit au retour sur la fiche Vikings').toBeVisible({ timeout: 10_000 });

  // ── CHANTIER 1 : drag — la vignette change de place et PERSISTE ──────────
  // Poignée = panneau méta (l'iframe vidéo garde ses contrôles). Drag vers la
  // gauche+bas : le clamp garde la vignette ENTIÈREMENT visible (8px de marge).
  const boxBefore = (await float.boundingBox())!;
  const meta = float.locator('.pb-meta');
  await expect(meta).toBeVisible();
  const metaBox = (await meta.boundingBox())!;
  const grabX = metaBox.x + Math.min(metaBox.width * 0.35, metaBox.width - 30);
  const grabY = metaBox.y + metaBox.height / 2;
  await page.mouse.move(grabX, grabY);
  await page.mouse.down();
  await page.mouse.move(grabX - 160, grabY + 150, { steps: 12 });
  await page.mouse.up();
  const boxAfter = (await float.boundingBox())!;
  log('drag :', JSON.stringify({ before: boxBefore, after: boxAfter }));
  expect(Math.abs(boxAfter.x - boxBefore.x) + Math.abs(boxAfter.y - boxBefore.y), 'la vignette a bougé au drag')
    .toBeGreaterThan(150);
  // Position persistée en localStorage (conservée après F5).
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('netfly_pip_pos_v1') || 'null') as { left: number; top: number } | null);
  expect(saved, 'la position est persistée en localStorage après le drag').toBeTruthy();
  if (saved) {
    log('localStorage position :', JSON.stringify(saved));
    expect(Math.abs(saved.left - boxAfter.x), 'left persisté = position rendue').toBeLessThanOrEqual(8);
    expect(Math.abs(saved.top - boxAfter.y), 'top persisté = position rendue').toBeLessThanOrEqual(8);
  }

  // ── CHANTIER 1.2 : description rétractable ▼/▲ ───────────────────────────
  const toggle = float.locator('[data-testid="pip-desc-toggle"]');
  await expect(toggle).toBeVisible({ timeout: 10_000 });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(float.locator('.pb-meta-desc'), 'description repliée = cachée').toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('netfly_pip_desc_v1')), 'choix replié persisté').toBe('0');
  const shotCollapsed = test.info().outputPath('chantier1-pip-collapsed.png');
  await page.screenshot({ path: shotCollapsed });
  await test.info().attach('chantier1-pip-collapsed', { path: shotCollapsed, contentType: 'image/png' });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(await page.evaluate(() => localStorage.getItem('netfly_pip_desc_v1')), 'choix déplié persisté').toBe('1');

  // ── CHANTIER 1 : F5 — la POSITION est conservée (session vidéo : limite SPA) ─
  // La lecture elle-même ne peut pas survivre à un rechargement de page (aucun
  // service de session vidéo) — documenté dans le rapport. La POSITION, elle,
  // est restaurée à la prochaine ouverture de PiP.
  await page.reload();
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  const watch2 = page.getByRole('button', { name: /Regarder S1\s*É1\b/ }).first();
  await expect(watch2).toBeVisible({ timeout: 60_000 });
  test.skip(!(await watch2.isEnabled()), 'S1E1 non relançable après F5 dans le vrai catalogue aujourd\'hui');
  await watch2.click();
  await expect(page.locator('.pb-winbar')).toBeVisible({ timeout: 60_000 });
  const pipBtn2 = page.locator('.pb-winbar .glass-button[aria-label="Mode PiP"]');
  await expect(pipBtn2).toBeVisible({ timeout: 10_000 });
  await pipBtn2.click();
  const float2 = page.locator('[data-testid="pip-float"]');
  await expect(float2).toBeVisible({ timeout: 10_000 });
  const boxRestored = (await float2.boundingBox())!;
  log('position après F5 + réouverture :', JSON.stringify({ saved, restored: boxRestored }));
  if (saved) {
    expect(Math.abs(boxRestored.x - saved.left), 'la position draggée est restaurée après F5 (left)').toBeLessThanOrEqual(10);
    expect(Math.abs(boxRestored.y - saved.top), 'la position draggée est restaurée après F5 (top)').toBeLessThanOrEqual(10);
  }

  // ── CHANTIER 1 : fermeture EXPLICITE uniquement ──────────────────────────
  // Le bouton PiP de la vignette AGRANDIT (retour lecteur complet), il ne
  // ferme pas. Seul « Fermer » (ou la fin de la vidéo) ferme.
  await float2.locator('.pb-winbar .glass-button[aria-label="Agrandir le lecteur"]').click();
  await expect(page.locator('.pb-backdrop.pb-windowed'), 'le bouton PiP de la vignette agrandit le lecteur complet').toBeVisible({ timeout: 10_000 });
  await expect(float2).toHaveCount(0, { timeout: 10_000 });
  // Retour en vignette puis fermeture explicite.
  const pipBtn3 = page.locator('.pb-winbar .glass-button[aria-label="Mode PiP"]');
  await expect(pipBtn3).toBeVisible({ timeout: 10_000 });
  await pipBtn3.click();
  await expect(float2).toBeVisible({ timeout: 10_000 });
  await float2.locator('.pb-winbar .glass-button[aria-label="Fermer"]').last().click();
  await expect(float2, 'le bouton Fermer ferme la vignette').toHaveCount(0, { timeout: 10_000 });
});
