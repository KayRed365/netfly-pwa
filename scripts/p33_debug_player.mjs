/** Debug : ouvrir la fiche, cliquer Regarder, dumper l'état du pop-up player. */
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:8321';
const SLUG = process.argv[3] || 'nl-disney-xd-b';

const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 760 } })).newPage();
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('[console]', m.type(), m.text().slice(0, 220)); });
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)));

await page.goto(`${BASE}/live/${encodeURIComponent(SLUG)}`, { waitUntil: 'domcontentloaded', timeout: 45_000 });
const tos = page.locator('[data-testid="tos-accept"]');
if (await tos.count()) {
  const cb = page.locator('[data-testid="tos-checkbox"]');
  if (await cb.count() && !(await cb.isChecked())) await cb.click({ force: true });
  await tos.click({ force: true });
  await page.waitForTimeout(600);
}
await page.waitForSelector('[data-testid="live-detail-watch"]', { timeout: 30_000 });
await page.locator('[data-testid="live-detail-watch"]').click();
await page.waitForTimeout(8000);
const state = await page.evaluate(() => {
  const wrap = document.querySelector('[data-testid="live-popup"]');
  const pb = document.querySelector('.pb-wrap');
  return {
    popupPresent: Boolean(wrap),
    popupHTML: wrap ? wrap.innerHTML.slice(0, 1200) : null,
    pbPresent: Boolean(pb),
    iframes: Array.from(document.querySelectorAll('iframe')).map((f) => f.src.slice(0, 140)),
  };
});
console.log(JSON.stringify(state, null, 1));
await page.screenshot({ path: '/tmp/p33-debug.png' });
await browser.close();
