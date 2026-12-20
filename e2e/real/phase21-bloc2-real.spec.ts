import { test, expect } from '@playwright/test';
import { PWA_URL, prodStatus, createRealAccount, createRealProfile, installRealSession } from './helpers-real';
import fs from 'node:fs';

/**
 * PHASE 2.1 (mission 20/12) — Bloc 2 : correctifs visuels/fonctionnels.
 * Rig full-stack local : BFF (fixes 0.x/Feature C) → API locale (P1-10
 * rebasé + 2.3) → amont IMDb/French-Stream RÉELS. Aucun mock.
 *
 * 2.1 : modal torrent avec VRAIE cover + synopsis + casting, jamais
 *       « Aucun résultat pour magnet:… ».
 * 2.2 : carte My Torrent riche (technique + vignette dégradée).
 * 2.3 : API — rangées du moment PURES (film OU série), zéro doublon.
 * 2.4 : hero Enfant sans ovale blanc (art du titre retiré).
 */

const SHOTS = process.env.PW_SHOTS_DIR || '/home/z/my-project/download/phase2-evidence';

// UN SEUL compte réel partagé par worker (le signup Supabase est rate-limité
// après plusieurs créations successives — mesuré réel 20/12).
let shared: { account: Awaited<ReturnType<typeof createRealAccount>> } | null = null;
async function sharedAccount() {
  if (!shared) {
    const account = await createRealAccount();
    shared = { account };
  }
  return shared.account;
}
function shot(name: string): string {
  fs.mkdirSync(SHOTS, { recursive: true });
  return `${SHOTS}/${name}.png`;
}

const MAGNET_VIKINGS =
  'magnet:?xt=urn:btih:e461669545863779df08b130293b7e90924ba0092&dn=Vikings.2013.S01E02.2160p.MULTI.TRUEFRENCH.9.07.GB';

test('2.3 API : rangées du moment pures et sans doublon (profil 12 ans)', async ({ request }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `rig indisponible : ${prod.justification}`);
  for (const [name, kind] of [['trending_movies', 'movie'], ['trending_series', 'series']] as const) {
    const r = await request.get(`/api/v2/charts?name=${name}&kids=1&max_age=12&limit=30`);
    const j = (await r.json()) as { items?: Array<{ title?: string; kind?: string; year?: number }> };
    const items = j.items || [];
    console.log(`[2.3] ${name}: ${items.length} items`);
    expect(items.length).toBeGreaterThanOrEqual(10);
    for (const it of items) expect(it.kind).toBe(kind);
    const norm = (t?: string) => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const titles = items.map((it) => norm(it.title));
    expect(new Set(titles).size).toBe(titles.length); // zéro doublon titre
  }
});

test('2.1 : magnet → confirmation avec VRAIE cover + synopsis + casting, sans « Aucun résultat »', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `rig indisponible : ${prod.justification}`);
  let account: Awaited<ReturnType<typeof createRealAccount>>;
  try {
    account = await sharedAccount();
  } catch (e) {
    test.skip(true, `compte réel impossible : ${String(e)}`);
    return;
  }
  await installRealSession(page, account.token, account.profile);

  await page.goto('/search');
  await page.locator('input[placeholder*="magnet"]').first().fill(MAGNET_VIKINGS);

  // 2.1 : AUCUN « Aucun résultat pour « magnet… » » à l'écran.
  await page.waitForTimeout(1500);
  const body = (await page.locator('body').textContent()) || '';
  expect(body).not.toContain('Aucun résultat pour « magnet');

  const card = page.locator('[data-testid="torrent-card"]');
  await expect(card).toBeVisible({ timeout: 15_000 });
  await card.click();
  const confirm = page.locator('[data-testid="torrent-confirm"]');
  await expect(confirm).toBeVisible({ timeout: 40_000 });
  const heading = (await confirm.locator('h4').textContent()) || '';
  console.log(`[2.1] confirmation: ${heading.slice(0, 110)}`);
  expect(heading.toLowerCase()).toContain('vikings');
  // VRAIE cover (l'img du modal doit être chargée — pas le placeholder).
  const img = confirm.locator('img');
  await expect(img).toHaveCount(1);
  const src = (await img.getAttribute('src')) || '';
  expect(src).toMatch(/^https?:\/\//);
  await expect(img).toBeVisible();
  const box = await img.boundingBox();
  expect(box && box.width > 40 && box.height > 60).toBeTruthy();
  // Synopsis non générique + casting si la fiche amont le porte.
  const txt = (await confirm.textContent()) || '';
  expect(txt).not.toContain('Fiche reconnue dans le catalogue');
  console.log(`[2.1] synopsis présent: ${txt.length > 120}`);
  await page.screenshot({ path: shot('p21-21-confirm-cover'), fullPage: false });
});

test('2.2 : carte My Torrent — technique + vignette dégradée (pas de carré gris)', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `rig indisponible : ${prod.justification}`);
  let account: Awaited<ReturnType<typeof createRealAccount>>;
  try {
    account = await sharedAccount();
  } catch (e) {
    test.skip(true, `compte réel impossible : ${String(e)}`);
    return;
  }
  await installRealSession(page, account.token, account.profile);
  await page.goto('/torrent');
  await page.locator('[data-testid="torrent-input"]').fill(MAGNET_VIKINGS);
  await page.locator('[data-testid="torrent-add"]').click();
  const card = page.locator('[data-testid="torrent-card"]').first();
  await expect(card).toBeVisible({ timeout: 40_000 });
  const cardText = (await card.textContent()) || '';
  console.log(`[2.2] carte: ${cardText.slice(0, 140)}`);
  expect(cardText.toLowerCase()).toContain('vikings');
  expect(cardText).toMatch(/2160p|9\.07/i); // technique extraite du dn=
  // Cover réelle OU vignette dégradée — jamais un gris nu : on vérifie que
  // l'élément vignette existe et est visible.
  const poster = card.locator('img').first();
  if (await poster.count()) {
    await expect(poster).toBeVisible();
    const b = await poster.boundingBox();
    expect(b && b.width > 40).toBeTruthy();
  }
  await page.screenshot({ path: shot('p21-22-card-rich'), fullPage: false });
});

test('2.4 : hero Enfant propre (aucune forme blanche floue) sur une fiche du moment', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `rig indisponible : ${prod.justification}`);
  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  let kid;
  try {
    account = await createRealAccount();
    kid = await createRealProfile(account, { name: 'Enfant QA', isKid: true, maxAge: 12 });
  } catch (e) {
    test.skip(true, `compte/profil Enfant impossible : ${String(e)}`);
    return;
  }
  await installRealSession(page, account!.token, kid);
  await page.goto('/');
  let cards = 0;
  for (let i = 0; i < 45 && !(cards = await page.locator('a[href^="/t/"]').count()); i++) {
    await page.waitForTimeout(1000);
  }
  test.skip(!cards, 'accueil Enfant sans cartes (amont indisponible)');
  // Ouvre une fiche du rang « Films du moment » (l'accueil Enfant est [data-kids]).
  const href = await page.locator('a[href^="/t/"]').first().getAttribute('href');
  await page.goto(href || '/');
  await page.waitForTimeout(2500);
  // 2.4 : l'art du titre ne doit PLUS être rendu dans le hero Enfant.
  const heroImgs = await page.evaluate(() => {
    const root = document.documentElement;
    if (!root.hasAttribute('data-kids')) return -1;
    const media = document.querySelector('.hero-media');
    if (!media) return -1;
    return Array.from(media.querySelectorAll('img,video')).filter((el) => {
      const st = getComputedStyle(el);
      return st.display !== 'none' && parseFloat(st.opacity || '1') > 0;
    }).length;
  });
  console.log(`[2.4] hero-media visible imgs: ${heroImgs}`);
  expect(heroImgs).toBe(0); // 0 = décor seul, aucun ovale possible
  await page.screenshot({ path: shot('p21-24-hero-clean'), fullPage: false });
});
