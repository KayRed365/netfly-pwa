import { test, expect } from '@playwright/test';
import { PWA_URL, prodStatus, createRealAccount, createRealProfile, installRealSession } from './helpers-real';
import fs from 'node:fs';

/**
 * Phase 2 (mission 19/12) — E2E RÉELS sur le rig full-stack local :
 * server.mjs (BFF local) → API locale (P1-10) → amont IMDb/French-Stream
 * RÉELS. Aucun mock. Les tests tapent PWA_URL (PWA_BASE_URL), qui vaut le
 * rig local : le BFF y tourne avec les correctifs 0.1/0.2/Feature C.
 *
 * Couvert ici : P2-13 (placeholder magnet), Feature A (My Torrent : magnet
 * → fiche réelle → confirmation avec cover), P1-10 (rangées Enfant
 * « Films du moment » / « Séries du moment » ≥ 10 titres).
 */

const SHOTS = process.env.PW_SHOTS_DIR || '/home/z/my-project/download/phase2-evidence';
function shot(name: string): string {
  fs.mkdirSync(SHOTS, { recursive: true });
  return `${SHOTS}/${name}.png`;
}

test('P2-13 : la barre de recherche annonce le magnet', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `rig indisponible : ${prod.justification}`);
  await page.goto('/search');
  const input = page.locator('input[placeholder*="magnet"]').first();
  await expect(input).toHaveCount(1);
  const ph = (await input.getAttribute('placeholder')) || '';
  expect(ph).toContain('ou coller un lien magnet');
  console.log(`[P2-13] placeholder="${ph}"`);
});

test('Feature A : coller un magnet → fiche réelle (cover + titre) → confirmation', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `rig indisponible : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `compte réel impossible : ${String(e)}`);
    return;
  }
  await installRealSession(page, account!.token, account!.profile);

  await page.goto('/torrent');
  await expect(page.locator('[data-testid="torrent-page"]')).toBeVisible();

  // Magnet RÉEL de la preuve Feature C (Torrentio, Vikings S1E2 2160p) avec
  // dn= « Spider-Man.Brand.New.Day.2026… » pour tester le parse P2-11.
  const magnet =
    'magnet:?xt=urn:btih:346c7fe9f7c36072980260289d4350b8e7c80932&dn=Spider-Man.Brand.New.Day.2026.1080p.MULTI.TRUEFRENCH';
  await page.locator('[data-testid="torrent-input"]').fill(magnet);
  await page.locator('[data-testid="torrent-add"]').click();

  // La fiche reconnue vient du VRAI catalogue (local API → amont réel) :
  // la carte de « Ma liste » porte le titre reconnu (pas le dn brut).
  const card = page.locator('[data-testid="torrent-card"]').first();
  await expect(card).toBeVisible({ timeout: 40_000 });
  const title = (await page.locator('[data-testid="torrent-title"]').first().textContent()) || '';
  console.log(`[Feature A] fiche reconnue: ${title.slice(0, 90)}`);
  expect(title.toLowerCase()).toContain('spider');
  await page.screenshot({ path: shot('featureA-torrent-list'), fullPage: false });

  // Persistance localStorage.
  const stored = await page.evaluate(() => localStorage.getItem('netfly_my_torrents_v1') || '[]');
  const parsed = JSON.parse(stored) as Array<Record<string, unknown>>;
  expect(parsed.length).toBeGreaterThan(0);
  expect(String(parsed[0].magnet)).toContain('btih:');

  // En PWA navigateur : pas de moteur torrent → bouton app-native désactivé.
  await expect(page.locator('[data-testid="torrent-watch"]').first()).toBeDisabled();

  // Feature B (PWA navigateur) : bandeau app-native requis, zéro mock.
  await page.locator('[data-testid="tab-downloads"]').click();
  await expect(page.locator('[data-testid="downloads-native-required"]')).toBeVisible();
  await page.screenshot({ path: shot('featureB-downloads-pwa'), fullPage: false });
});

test('P2-11 : coller un magnet dans la recherche → confirmation AVEC cover', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `rig indisponible : ${prod.justification}`);
  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `compte réel impossible : ${String(e)}`);
    return;
  }
  await installRealSession(page, account!.token, account!.profile);

  await page.goto('/search');
  const magnet =
    'magnet:?xt=urn:btih:346c7fe9f7c36072980260289d4350b8e7c80932&dn=Spider-Man.Brand.New.Day.2026.1080p.MULTI.TRUEFRENCH';
  await page.locator('input[placeholder*="magnet"]').first().fill(magnet);
  const card = page.locator('[data-testid="torrent-card"]');
  await expect(card).toBeVisible({ timeout: 15_000 });
  await card.click();
  const confirm = page.locator('[data-testid="torrent-confirm"]');
  await expect(confirm).toBeVisible({ timeout: 40_000 });
  const heading = (await confirm.locator('h4').textContent()) || '';
  console.log(`[P2-11] confirmation: ${heading.slice(0, 110)}`);
  expect(heading.toLowerCase()).toContain('spider');
  await page.screenshot({ path: shot('p2-11-search-torrent-confirm'), fullPage: false });
  // Annulation honnête.
  await page.locator('[data-testid="torrent-confirm-cancel"]').click();
  await expect(confirm).toHaveCount(0);
});

test('P1-10 : profil 12 ans — Films du moment ≥ 10 et Séries du moment ≥ 10', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `rig indisponible : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  let kid;
  try {
    account = await createRealAccount();
    kid = await createRealProfile(account, { name: 'Enfant QA', isKid: true, maxAge: 12 });
  } catch (e) {
    test.skip(true, `création du compte/profil Enfant réel impossible : ${String(e)}`);
    return;
  }
  await installRealSession(page, account!.token, kid);

  // Mesure DIRECTE des deux endpoints exigés par la mission (le BFF local
  // porte le fix P1-10 ; l'API locale interroge l'amont IMDb réel).
  const rows: Record<string, number> = {};
  for (const name of ['trending_movies', 'trending_series']) {
    const r = await page.request.get(`/api/v2/charts?name=${name}&kids=1&max_age=12&limit=30`);
    const j = (await r.json().catch(() => ({}))) as { items?: Array<unknown>; error?: string };
    rows[name] = Array.isArray(j.items) ? j.items.length : 0;
    if (!rows[name]) console.warn(`[P1-10] ${name}: ${j.error || '0 item'}`);
  }
  console.log(`[P1-10] trending_movies=${rows.trending_movies} trending_series=${rows.trending_series}`);
  expect(rows.trending_movies).toBeGreaterThanOrEqual(10);
  expect(rows.trending_series).toBeGreaterThanOrEqual(10);

  // Preuve UI : l'accueil Enfant rend bien les rangées du moment.
  await page.goto('/');
  let cardCount = 0;
  for (let i = 0; i < 45 && !(cardCount = await page.locator('a[href^="/t/"]').count()); i++) {
    await page.waitForTimeout(1000);
  }
  test.skip(!cardCount, "accueil Enfant sans aucune carte (amont indisponible aujourd'hui)");
  await page.waitForTimeout(3000);
  await page.screenshot({ path: shot('p1-10-kids-home'), fullPage: false });
  const body = (await page.locator('.row-head').allTextContents()).join(' | ');
  console.log(`[P1-10] rangées rendues: ${body.slice(0, 200)}`);
});
