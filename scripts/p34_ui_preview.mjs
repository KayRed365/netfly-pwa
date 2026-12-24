/** Phase 3.4 Bloc B — preuve PREVIEW dégradée : au repos absente du DOM, au
 * survol montée via le proxy (fondu 0,7 s + dégradé). Capture en 2 temps. */
import { chromium } from 'playwright';
const BASE = process.argv[2] || 'https://netfly-pwa-temp-production.up.railway.app';
const OUT = '/tmp/p34-ui-prod';
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addInitScript(() => { try { localStorage.setItem('nf_app_promo_off', '1'); } catch {} });
await ctx.route(/fonts\.(gstatic|googleapis)\.com/, (r) => r.abort());
const page = await ctx.newPage();
await page.goto(`${BASE}/live`, { waitUntil: 'domcontentloaded', timeout: 60000 });
const tos = page.locator('[data-testid="tos-accept"]');
if (await tos.count()) { const cb = page.locator('[data-testid="tos-checkbox"]'); if (await cb.count() && !(await cb.isChecked())) await cb.click({ force: true }); await tos.click({ force: true }); await page.waitForTimeout(600); }
await page.waitForSelector('[data-testid="live-row-trending"] [data-testid="live-card"]', { timeout: 25000 });
const card = page.locator('[data-testid="live-row-trending"] [data-testid="live-card"]').first();
const check = { atRest: null, onHover: null, imgSrc: '' };
check.atRest = (await page.locator('[data-testid="live-card-preview"]').count()) === 0;
await card.scrollIntoViewIfNeeded();
await card.hover();
await page.waitForTimeout(1500);
const prev = page.locator('[data-testid="live-card-preview"]').first();
check.onHover = (await prev.count()) > 0;
if (check.onHover) check.imgSrc = (await prev.getAttribute('src')).slice(0, 90);
console.log(JSON.stringify(check));
await page.screenshot({ path: `${OUT}/09-preview-degradee.png`, timeout: 15000 });
await browser.close();
