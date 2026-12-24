import { chromium } from 'playwright';
const BASE = process.argv[2] || 'https://netfly-pwa-temp-production.up.railway.app';
const OUT = '/tmp/p34-ui-prod';
const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addInitScript(() => { try { localStorage.setItem('nf_app_promo_off', '1'); } catch {} });
await ctx.route(/fonts\.(gstatic|googleapis)\.com/, (r) => r.abort());
const page = await ctx.newPage();
await page.goto(`${BASE}/live`, { waitUntil: 'domcontentloaded', timeout: 60000 });
const tos = page.locator('[data-testid="tos-accept"]');
if (await tos.count()) { const cb = page.locator('[data-testid="tos-checkbox"]'); if (await cb.count() && !(await cb.isChecked())) await cb.click({ force: true }); await tos.click({ force: true }); await page.waitForTimeout(600); }
const apClose = page.locator('.ap-backdrop [aria-label="Fermer"]');
if (await apClose.count()) { await apClose.click({ force: true }).catch(() => undefined); await page.waitForTimeout(400); }
// En ce moment : flip + preview
const nowCard = page.locator('[data-testid="live-row-now"] [data-testid="live-card"]').first();
if (await nowCard.count()) {
  await nowCard.scrollIntoViewIfNeeded();
  await nowCard.hover();
  await page.waitForTimeout(1300);
  await page.screenshot({ path: `${OUT}/02-flip-row-now.png`, timeout: 15000 });
  console.log('02 captured');
} else console.log('row now absente (EPG en cours d\'arrivée)');
// Pagination : contrôle visible en bas de grille
const tabBtns = page.locator('[data-testid="live-tab-grid"]');
await tabBtns.click({ force: true }).catch(() => undefined);
await page.waitForSelector('.grid-channels [data-testid="live-card"]', { timeout: 20000 });
const pag = page.locator('[data-testid="live-pagination"]');
if (await pag.count()) {
  await pag.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/08-pagination-controle.png`, timeout: 15000 });
  console.log('08 captured');
} else console.log('pagination absente');
await browser.close();
