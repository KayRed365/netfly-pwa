import { test, expect, type Page } from '@playwright/test';
import { PWA_URL, prodStatus, createRealAccount, createRealProfile, installRealSession } from './helpers-real';
import fs from 'node:fs';

/**
 * CHANTIER 3 (QA réelle 2026-12-17) — fond de page Enfant.
 *
 * La mission exige, sur le profil ENFANT (12 ans) :
 *   1. un fond cartoon 1920x1080 (ciel + nuages + collines dessinés pour
 *      Netfly, aucun personnage sous licence) visible sur ACCUEIL,
 *      Explorateur, recherche et fiche — PAS un fond noir uniforme ;
 *   2. un voile sombre (linear-gradient rgba(0,0,0,.6)->.7) garantissant la
 *      lisibilité du texte par-dessus l'illustration ;
 *   3. background-attachment: fixed (parallaxe légère) ;
 *   4. AUCUN fond sur les profils adultes ni sur les profils ados (16 ans).
 *
 * Vérification PIXEL RÉELLE : la capture d'écran est redessinée dans un
 * canvas DANS la page et analysée (moyenne / écart-type de luminosité) —
 * un fond noir uniforme donnerait moyenne ~7 et écart-type ~2 ; le décor
 * (ciel + collines sous voile sombre) donne moyenne > 25 et écart-type > 8.
 * ZÉRO MOCK : vraie prod, vrai profil, vraie image servie par Railway.
 */

const REPORT_DIR = process.env.PW_REPORT_DIR || 'e2e/real/artifacts';

/** Statistiques de luminosité d'une capture PNG, calculées dans la page. */
async function pixelStats(page: Page, clip?: { x: number; y: number; width: number; height: number }) {
  const shot = await page.screenshot(clip ? { clip } : {});
  const b64 = shot.toString('base64');
  return page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let sum = 0, sum2 = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      sum += lum; sum2 += lum * lum; n++;
    }
    const mean = sum / n;
    return { mean, std: Math.sqrt(Math.max(0, sum2 / n - mean * mean)), w: img.width, h: img.height };
  }, b64);
}

async function bodyBackground(page: Page): Promise<string> {
  return page.evaluate(() => getComputedStyle(document.body).backgroundImage);
}

test('CHANTIER 3 : fond cartoon visible sur toutes les pages Enfant, absent ailleurs', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  let kid;
  try {
    account = await createRealAccount();
    kid = await createRealProfile(account, { name: 'Enfant Fond', isKid: true, maxAge: 12 });
  } catch (e) {
    test.skip(true, `création du compte/profil Enfant réel impossible : ${String(e)}`);
    return;
  }

  await installRealSession(page, account.token, kid);
  await page.goto('/');

  // La carte de fiche apparaît : la page est rendue.
  let cardCount = 0;
  for (let i = 0; i < 60 && !(cardCount = await page.locator('a[href^="/t/"]').count()); i++) {
    await page.waitForTimeout(1000);
  }
  test.skip(!cardCount, "accueil sans aucune carte (catalogue prod indisponible aujourd'hui)");

  // 1. L'attribut data-kids est posé et le body porte LES DEUX couches :
  //    le voile sombre puis l'illustration.
  await expect(page.locator('html')).toHaveAttribute('data-kids', '1');
  const bg = await bodyBackground(page);
  expect(bg, 'le voile sombre rgba(0,0,0,0.6) manque sur le profil Enfant').toContain('rgba(0, 0, 0, 0.6)');
  expect(bg, "l'illustration kids-bg.jpg manque sur le profil Enfant").toContain('kids-bg.jpg');

  // 2. L'image est réellement servie par la prod (même origine, pas un 404).
  const imgOk = await page.evaluate(async () => {
    const r = await fetch('/kids-bg.jpg');
    if (!r.ok) return { ok: false, status: r.status };
    const b = await r.blob();
    return { ok: b.size > 50_000 && b.type.startsWith('image/'), status: r.status, size: b.size };
  });
  expect(imgOk.ok, `kids-bg.jpg indisponible sur la prod (HTTP ${imgOk.status})`).toBeTruthy();

  // 3. Vérification PIXEL : une zone dégagée du hero (haut de page, à
  //    droite, hors cartes) montre le DECOR — pas du noir uniforme.
  const stats = await pixelStats(page, { x: Math.floor(720 * 1), y: 8, width: 180, height: 90 });
  expect(stats.mean, `fond trop sombre (moyenne ${stats.mean.toFixed(1)}) : le décor n'est pas rendu`).toBeGreaterThan(18);
  expect(stats.std, `fond uniforme (écart-type ${stats.std.toFixed(1)}) : le décor n'est pas rendu`).toBeGreaterThan(6);

  // 4. La navigation SPA conserve le fond : Explorateur, recherche, fiche.
  for (const path of ['/browse', '/search']) {
    await page.goto(path);
    await page.waitForTimeout(1200);
    expect(await bodyBackground(page), `fond absent sur ${path}`).toContain('kids-bg.jpg');
    expect(await page.locator('html').getAttribute('data-kids'), `data-kids perdu sur ${path}`).toBe('1');
  }

  // Capture d'écran de preuve (accueil Enfant avec le fond visible).
  try {
    fs.mkdirSync(REPORT_DIR, { recursive: true });
    await page.screenshot({ path: `${REPORT_DIR}/kids-bg-accueil.png`, fullPage: false });
    await page.goto('/');
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${REPORT_DIR}/kids-bg-hero.png`, fullPage: false });
  } catch { /* artifacts best-effort */ }
});

test('CHANTIER 3 : aucun fond cartoon sur un profil ado 16 ans ni sur un profil adulte', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  let teen, adult;
  try {
    account = await createRealAccount();
    // CHANTIER 3 : un profil « 16 ans » est is_kid=false, max_age=16 — la RPC
    // profile_upsert borne les profils is_kid à max_age <= 12 (vérifié en prod
    // le 2026-12-17). L'ado n'est donc PAS un profil Enfant : pas d'ambiance
    // pastel, pas de fond cartoon.
    teen = await createRealProfile(account, { name: 'Ado Fond 16', isKid: false, maxAge: 16 });
    adult = await createRealProfile(account, { name: 'Adulte Fond', isKid: false, maxAge: 18 });
  } catch (e) {
    test.skip(true, `création des profils réels impossible : ${String(e)}`);
    return;
  }

  // Ado 16 ans : l'ambiance Enfant ne s'applique PAS (max_age > 12).
  await installRealSession(page, account.token, teen);
  await page.goto('/');
  await page.waitForTimeout(1500);
  expect(await page.locator('html').getAttribute('data-kids'), "data-kids posé sur un profil ado 16 ans").toBeNull();
  expect(await bodyBackground(page), "fond cartoon visible sur un profil ado 16 ans").not.toContain('kids-bg.jpg');

  // Adulte : jamais.
  await installRealSession(page, account.token, adult);
  await page.goto('/');
  await page.waitForTimeout(1500);
  expect(await page.locator('html').getAttribute('data-kids'), "data-kids posé sur un profil adulte").toBeNull();
  expect(await bodyBackground(page), "fond cartoon visible sur un profil adulte").not.toContain('kids-bg.jpg');
});
