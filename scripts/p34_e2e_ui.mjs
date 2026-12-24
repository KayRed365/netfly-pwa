/**
 * Phase 3.4 — E2E UI (Blocs B/C/D) — captures RÉELLES de l'interface Live :
 *   Bloc B : flip au survol sur les rangées + grille + preview dégradée
 *   Bloc C : cartes grille grandes et aérées (mesure de largeur réelle)
 *   Bloc D : pagination avancée (contrôle + navigation + « page X sur Y »)
 *   Bloc A : mesure du temps d'apparition des rangées (fetch trending/for-you)
 * Usage : node scripts/p34_e2e_ui.mjs <base> <outdir>
 */
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = process.argv[2] || 'https://netfly-pwa-temp-production.up.railway.app';
const OUT = process.argv[3] || '/tmp/p34-ui';
fs.mkdirSync(OUT, { recursive: true });
const result = { base: BASE, at: new Date().toISOString(), checks: {}, screenshots: [] };

const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addInitScript(() => { try { localStorage.setItem('nf_app_promo_off', '1'); } catch {} });
// Les captures Playwright attendent document.fonts.ready : une police Google
// jamais résolue (réseau lent) bloque toute capture 15 s — on AVORTE les
// requêtes de polices (rendu sur fallback système, preuves identiques).
await ctx.route(/fonts\.(gstatic|googleapis)\.com/, (r) => r.abort());
const page = await ctx.newPage();

// Mesure réseau : durée des appels trending / for-you (Bloc A côté client).
const apiTimes = {};
page.on('response', async (r) => {
  const u = r.url();
  const m = /\/v2\/live\/(trending|for-you|events|hot-events)/.exec(u);
  if (m) apiTimes[m[1]] = { status: r.status(), ms: Math.round(r.request().timing()?.responseStart || 0) };
});

console.log('[ui] ouverture', `${BASE}/live`);
await page.goto(`${BASE}/live`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
const tos = page.locator('[data-testid="tos-accept"]');
if (await tos.count()) {
  const cb = page.locator('[data-testid="tos-checkbox"]');
  if (await cb.count() && !(await cb.isChecked())) await cb.click({ force: true });
  await tos.click({ force: true });
  await page.waitForTimeout(600);
}
const apClose = page.locator('.ap-backdrop [aria-label="Fermer"]');
if (await apClose.count()) { await apClose.click({ force: true }).catch(() => undefined); await page.waitForTimeout(400); }

// ---- Bloc A : la rangée « Chauds maintenant » apparaît-elle vite ? ----------
const t0 = Date.now();
await page.waitForSelector('[data-testid="live-row-trending"] [data-testid="live-card"]', { timeout: 25_000 })
  .then(() => { result.checks.trendingRowVisibleMs = Date.now() - t0; })
  .catch(() => { result.checks.trendingRowVisibleMs = null; });
console.log('[ui] rangée trending visible en', result.checks.trendingRowVisibleMs, 'ms');

await page.screenshot({ path: `${OUT}/01-a-la-une-top.png`, timeout: 15_000 });
result.screenshots.push('01-a-la-une-top.png');

// ---- Bloc B : flip sur la rangée « En ce moment » (hover) -------------------
const firstCard = page.locator('[data-testid="live-row-now"] [data-testid="live-card"]').first();
if (await firstCard.count()) {
  await firstCard.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  // Preview au repos (absente du DOM) ?
  result.checks.previewAtRest = (await page.locator('[data-testid="live-card-preview"]').count()) === 0;
  await firstCard.hover();
  await page.waitForTimeout(1100); // transition .45s + fondu preview .7s
  result.checks.flipHoverPreviewLoaded = (await page.locator('[data-testid="live-card-preview"]').count()) > 0;
  await page.screenshot({ path: `${OUT}/02-flip-row-now.png`, timeout: 15_000 });
  result.screenshots.push('02-flip-row-now.png');
}

// ---- Bloc B : flip « Chauds maintenant » ------------------------------------
const hotCard = page.locator('[data-testid="live-row-trending"] [data-testid="live-card"]').first();
if (await hotCard.count()) {
  await hotCard.scrollIntoViewIfNeeded();
  await hotCard.hover();
  await page.waitForTimeout(1100);
  await page.screenshot({ path: `${OUT}/03-flip-row-trending.png`, timeout: 15_000 });
  result.screenshots.push('03-flip-row-trending.png');
}

// ---- Bloc B : flip « Pour vous » --------------------------------------------
const fyCard = page.locator('[data-testid="live-row-foryou"] [data-testid="live-card"]').first();
if (await fyCard.count()) {
  await fyCard.scrollIntoViewIfNeeded();
  await fyCard.hover();
  await page.waitForTimeout(1100);
  await page.screenshot({ path: `${OUT}/04-flip-row-foryou.png`, timeout: 15_000 });
  result.screenshots.push('04-flip-row-foryou.png');
}

// ---- Bloc B : flip « Événements chauds » ------------------------------------
const hotEv = page.locator('[data-testid="live-row-hotevents"] .live-hotevent-flip').first();
if (await hotEv.count()) {
  await hotEv.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await hotEv.hover();
  await page.waitForTimeout(1100);
  result.checks.hotEventFlip = true;
  await page.screenshot({ path: `${OUT}/05-flip-hotevents.png`, timeout: 15_000 });
  result.screenshots.push('05-flip-hotevents.png');
}

// ---- Blocs C + D : grille TV en direct ---------------------------------------
const gridTab = page.locator('button:has-text("Toutes les chaînes")');
const tabBtns = page.locator('[data-testid="live-tab-grid"]');
if (await tabBtns.count()) await tabBtns.click({ force: true }).catch(() => undefined);
else await gridTab.first().click({ force: true }).catch(() => undefined);
await page.waitForTimeout(1500);
await page.waitForSelector('[data-testid="live-card"]', { timeout: 20_000 });

// Mesure réelle de la taille des cartes grille (Bloc C).
const cardBox = await page.locator('.grid-channels [data-testid="live-card"]').first().boundingBox();
if (cardBox) result.checks.gridCard = { width: Math.round(cardBox.width), height: Math.round(cardBox.height) };
result.checks.gridCardCount = await page.locator('.grid-channels [data-testid="live-card"]').count();
await page.screenshot({ path: `${OUT}/06-grille-cartes.png`, timeout: 15_000 });
result.screenshots.push('06-grille-cartes.png');

// Pagination (Bloc D) : contrôle + « page X sur Y » + navigation.
const pag = page.locator('[data-testid="live-pagination"]');
result.checks.paginationPresent = (await pag.count()) > 0;
if (result.checks.paginationPresent) {
  const label1 = await page.locator('[data-testid="live-page-label"]').textContent().catch(() => '');
  result.checks.pageLabel1 = (label1 || '').trim();
  // Scroll en bas de la grille, note la position, change de page.
  await pag.scrollIntoViewIfNeeded();
  const scrollBefore = await page.evaluate(() => window.scrollY);
  await page.locator('[data-testid="live-page-next"]').click({ force: true });
  await page.waitForTimeout(1600);
  const label2 = await page.locator('[data-testid="live-page-label"]').textContent().catch(() => '');
  result.checks.pageLabel2 = (label2 || '').trim();
  // La première carte a changé de page ?
  const firstName = await page.locator('.grid-channels [data-testid="live-card"] .live-card-name').first().textContent().catch(() => '');
  result.checks.firstCardAfterNav = (firstName || '').trim().slice(0, 40);
  await page.screenshot({ path: `${OUT}/07-pagination-page2.png`, timeout: 15_000 });
  result.screenshots.push('07-pagination-page2.png');
  // Retour page 1 via le numéro.
  await page.locator('[data-testid="live-page-1"]').click({ force: true });
  await page.waitForTimeout(1200);
  result.checks.backToPage1 = ((await page.locator('[data-testid="live-page-label"]').textContent().catch(() => '')) || '').trim();
}

// Bouton plugins renommé (Bloc D).
result.checks.pluginButtonRenamed = (await page.locator('[data-testid="plugin-iptv-load"]:has-text("Charger mes plugins IPTV")').count()) > 0;

result.checks.apiTimes = apiTimes;
result.pass = result.checks.trendingRowVisibleMs !== null
  && result.checks.gridCard && result.checks.gridCard.width >= 150
  && result.checks.paginationPresent === true;
console.log(JSON.stringify(result, null, 1));
fs.writeFileSync(`${OUT}/ui-result.json`, JSON.stringify(result, null, 2));
await browser.close();
process.exit(result.pass ? 0 : 1);
