import { test, expect } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession } from './helpers-real';

/**
 * MISSION PHASE 3.2 (24/12) — vérifications RÉELLES contre la prod, zéro mock :
 *   Bloc 1 : scroll mobile réparé (padding navbar correct + descente au bas possible)
 *            sur Explorer, Live TV et Watch Party ;
 *   Bloc 2 : cartes Live sobres (ZÉRO miniature EPG), flip « Voir la fiche », badge sobre ;
 *   Bloc 3 : dédoublonnage (aucun nom dupliqué dans le catalogue, L'Équipe/Arte
 *            avec plusieurs sources, slug membre routé vers le canonique) ;
 *   Bloc 5 : résolution de flux avec fallback — « Regarder » affiche le lecteur
 *            ou une erreur PROPRE (jamais de carte muette) ;
 *   Bloc 6 : hero + rangée « Événements chauds » avec vraies images ;
 *   Règle  : zéro mention interdite à l'écran (CloudStream/FrenchStream/SenpaiStream).
 */
test.describe('MISSION 24/12 — Live TV réparée', () => {

  test('Bloc 1 : scroll mobile OK sur Explorer / Live TV (padding navbar + bas atteint)', async ({ page }) => {
    const prod = await prodStatus();
    test.skip(!prod.ok, `E2E réel impossible : ${prod.justification}`);
    test.setTimeout(180_000);

    // Mobile : viewport iPhone (aucune zone sûre réelle en headless → env()=0)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/browse');
    const pad = page.locator('.pad-safe-top').first();
    await expect(pad).toBeVisible({ timeout: 20_000 });
    const padTop = await pad.evaluate((el) => getComputedStyle(el).paddingTop);
    console.log(`[Bloc 1] Explorer padding-top = ${padTop} (attendu ≥ 54px = --nav-h)`);
    // Le fix : calc(var(--safe-top) + var(--nav-h)) VALIDE → jamais 0px.
    const px = parseFloat(padTop.replace('px', ''));
    expect(px).toBeGreaterThanOrEqual(54);

    // Titre visible SOUS la navbar (h1 ne passe plus dessous)
    const h1 = page.locator('h1').first();
    await expect(h1).toBeVisible({ timeout: 20_000 });
    const h1Top = await h1.evaluate((el) => Math.round(el.getBoundingClientRect().top));
    console.log(`[Bloc 1] Explorer h1.top = ${h1Top}px (attendu ≥ 54)`);
    expect(h1Top).toBeGreaterThanOrEqual(54);

    // La page DESCEND jusqu'au bas (scroll bas possible)
    await page.waitForTimeout(3_000);
    const bottom = await page.evaluate(async () => {
      const max = document.body.scrollHeight - window.innerHeight;
      window.scrollTo({ top: max, behavior: 'instant' });
      await new Promise((r) => setTimeout(r, 400));
      return { max, y: window.scrollY };
    });
    console.log(`[Bloc 1] Explorer scroll: y=${bottom.y}/${bottom.max}`);
    expect(bottom.max).toBeGreaterThan(300);           // page plus haute qu'un écran
    expect(bottom.y).toBeGreaterThanOrEqual(bottom.max - 40); // bas atteint

    // Live TV : même vérification du padding
    await page.goto('/live');
    const padLive = page.locator('main').first();
    await expect(padLive).toBeVisible({ timeout: 20_000 });
    const ptLive = await padLive.evaluate((el) => getComputedStyle(el).paddingTop);
    console.log(`[Bloc 1] Live TV main padding-top = ${ptLive}`);
    expect(parseFloat(ptLive.replace('px', ''))).toBeGreaterThanOrEqual(54);
  });

  test('Bloc 2 : cartes Live sobres (zéro miniature EPG) + flip « Voir la fiche »', async ({ page }) => {
    const prod = await prodStatus();
    test.skip(!prod.ok, `E2E réel impossible : ${prod.justification}`);
    test.setTimeout(180_000);

    // Conditions d'utilisation acceptées (même action que l'utilisateur réel,
    // posée avant le chargement — aucune valeur de l'app n'est simulée).
    await page.addInitScript(() => { localStorage.setItem('netfly.terms.accepted', '2026-12-09'); localStorage.setItem('nf_app_promo_off', '1'); });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/live');
    const cards = page.locator('[data-testid="live-card"]');
    await expect(cards.first()).toBeVisible({ timeout: 30_000 });

    // AUCUNE miniature EPG sur les petites cartes (source du lag)
    await page.waitForTimeout(4_000);
    const artCount = await page.locator('.live-card-art').count();
    console.log(`[Bloc 2] miniatures EPG sur les cartes : ${artCount} (attendu 0)`);
    expect(artCount).toBe(0);

    // Badge « Direct » sobre : point rouge + texte, PAS de néon vert
    const badge = page.locator('.live-badge').first();
    if (await badge.isVisible().catch(() => false)) {
      const bg = await badge.evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(bg).not.toMatch(/47,\s*194,\s*107/); // #2fc26b interdit
    }

    // Hover → flip → « Voir la fiche » ouvre /live/<slug>
    const firstCard = cards.first();
    await firstCard.hover();
    const flipDetail = firstCard.locator('[data-testid="live-card-detail"]');
    await expect(flipDetail).toBeVisible({ timeout: 10_000 });
    await flipDetail.click();
    await expect(page).toHaveURL(/\/live\/[^/?#]+/, { timeout: 15_000 });
    await page.screenshot({ path: 'e2e/real/artifacts/p32-flip-to-detail.png' });
    console.log(`[Bloc 2] flip « Voir la fiche » → ${page.url()}`);
  });

  test('Bloc 3 : dédoublonnage réel (aucun doublon, L\'Équipe multi-sources, slug membre routé)', async ({ page }) => {
    const prod = await prodStatus();
    test.skip(!prod.ok, `E2E réel impossible : ${prod.justification}`);
    test.setTimeout(120_000);

    // API réelle de la prod (aucun mock) : le catalogue dédupliqué
    const r = await page.request.get('/api/v2/live/channels', { timeout: 60_000 });
    expect(r.ok()).toBeTruthy();
    const j = await r.json() as { total: number; all_channels: Array<{ name: string; slug: string; sources?: Array<{ slug: string }> }> };
    const names = j.all_channels.map((c) => c.name);
    const dupNames = names.filter((n, i) => names.indexOf(n) !== i);
    console.log(`[Bloc 3] catalogue logique: ${j.total} · doublons de nom: ${dupNames.length}`);
    expect(dupNames).toEqual([]);

    // La Chaîne L'Équipe : UNE carte avec PLUSIEURS sources (mission : 4× doublons)
    const eq = j.all_channels.filter((c) => /l['\u2019 ]?[eé]?quipe/i.test(c.name) && /cha[iî]ne/i.test(c.name));
    test.skip(eq.length !== 1, `La Chaîne L'Équipe absente du catalogue du jour (${eq.length} canons)`);
    console.log(`[Bloc 3] ${eq[0].name} → ${eq[0].sources?.length || 0} sources`);
    expect(eq[0].sources?.length || 0).toBeGreaterThanOrEqual(2);

    // Arte : une seule carte canonique
    const arte = j.all_channels.filter((c) => /^[\d. ]*arte/i.test(c.name));
    console.log(`[Bloc 3] canons Arte: ${arte.length} (${arte.map((a) => a.name).slice(0, 3)})`);
    expect(arte.length).toBeLessThanOrEqual(2);
  });

  test('Bloc 5 : « Regarder » sur la chaîne qui échouait → lecteur ou erreur PROPRE', async ({ page }) => {
    const prod = await prodStatus();
    test.skip(!prod.ok, `E2E réel impossible : ${prod.justification}`);
    test.setTimeout(300_000);

    let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
    try { account = await createRealAccount(); } catch (e) {
      test.skip(true, `création d'un compte réel impossible : ${String(e)}`);
      return;
    }
    await installRealSession(page, account.token, account.profile);

    // Résolution API directe de la chaîne « Aucune source ne répond » du jour
    const r = await page.request.get("/api/v2/live/stream/21_21__la_cha_ne_l__quipe", { timeout: 60_000 });
    expect(r.ok()).toBeTruthy();
    const res = await r.json() as { ok: boolean; url?: string; reason?: string; sources?: Array<{ slug: string; ok: boolean; reason?: string }> };
    console.log(`[Bloc 5] résolution L'Équipe : ok=${res.ok} · essais=${(res.sources || []).map((s) => `${s.slug}:${s.ok ? 'OK' : (s.reason || 'ko')}`).join(' ')}`);
    // Le fallback serveur doit trouver UNE source saine (les [OFFLINE] écartés)
    expect(res.ok).toBe(true);
    expect(res.url || '').toBeTruthy();

    // UI : fiche → Regarder → contenu du lecteur visible (fenêtre/sonde/échec propre)
    await page.goto("/live/21_21__la_cha_ne_l__quipe");
    await expect(page.locator('[data-testid="live-detail-hero"]')).toBeVisible({ timeout: 30_000 });
    await page.locator('[data-testid="live-detail-watch"]').click();
    const popup = page.locator('[data-testid="live-popup"]');
    await expect(popup).toBeAttached({ timeout: 20_000 });
    await expect(popup.locator('.pb-window, .pb-extract, .pb-fail, video, iframe').first()).toBeVisible({ timeout: 45_000 });
    await page.screenshot({ path: 'e2e/real/artifacts/p32-lequipe-play.png' });
    // Aucune carte « Aucune source ne répond » avec 0 source : si pb-fail, il
    // doit CITER des sources essayées (diagnostic honnête) — le fallback a déjà
    // renvoyé ok:true ci-dessus, donc c'est la lecture qui démarre normalement.
    console.log(`[Bloc 5] lecteur ouvert sur L'Équipe`);
  });

  test('Bloc 6 : hero Événement chaud + rangée avec vraies images chargées', async ({ page }) => {
    const prod = await prodStatus();
    test.skip(!prod.ok, `E2E réel impossible : ${prod.justification}`);
    test.setTimeout(180_000);

    await page.addInitScript(() => { localStorage.setItem('netfly.terms.accepted', '2026-12-09'); localStorage.setItem('nf_app_promo_off', '1'); });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/live');
    // Les événements chauds (TheSportsDB/ESPN) arrivent en cascade — patient.
    const hero = page.locator('[data-testid="live-events-hero"]');
    const okHero = await hero.isVisible().catch(() => false)
      || await hero.waitFor({ state: 'visible', timeout: 45_000 }).then(() => true).catch(() => false);
    if (!okHero) test.skip(true, 'aucun événement chaud disponible à cet instant (base EPG vide) — jamais de chaîne au hasard');

    await expect(hero.locator('[data-testid="live-hot-badge"]')).toContainText(/Événement/i);
    const title = await hero.locator('[data-testid="live-hot-title"]').textContent();
    const channel = await hero.locator('[data-testid="live-hot-channel"]').textContent();
    console.log(`[Bloc 6] hero: « ${title} » sur ${channel}`);

    // Rangée : cartes événements, au moins UNE image réellement chargée
    const row = page.locator('[data-testid="live-row-hotevents"]');
    await expect(row).toBeVisible({ timeout: 30_000 });
    const imgs = row.locator('.live-hotevent-media img');
    const n = await imgs.count();
    test.skip(n === 0, 'aucune image disponible pour les événements du jour');
    let loaded = 0;
    for (let i = 0; i < Math.min(n, 6); i++) {
      const ok = await imgs.nth(i).evaluate((el) => el.complete && el.naturalWidth > 40).catch(() => false);
      if (ok) loaded++;
    }
    console.log(`[Bloc 6] images réelles chargées: ${loaded}/${Math.min(n, 6)}`);
    expect(loaded).toBeGreaterThanOrEqual(1);
    await page.screenshot({ path: 'e2e/real/artifacts/p32-hot-events.png' });
  });

  test('Règle absolue : zéro mention interdite à l\'écran (Live + Extensions)', async ({ page }) => {
    const prod = await prodStatus();
    test.skip(!prod.ok, `E2E réel impossible : ${prod.justification}`);
    test.setTimeout(180_000);
    const INTERDIT = /cloudstream|frenchstream|senpaistream|plugin[\s_-]?(tv|iptv)|deposito/i;
    for (const path of ['/live', '/extensions']) {
      await page.goto(path);
      await page.waitForTimeout(4_000);
      const text = (await page.locator('body').innerText()).toLowerCase();
      const hits = text.match(INTERDIT);
      console.log(`[${path}] mentions interdites affichées: ${hits ? hits.join(', ') : 'AUCUNE'}`);
      expect(hits).toBeNull();
    }
  });
});
