/** Debug 2 : état INTERNE du frame player (DOM, erreurs JS, formulaire). */
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:8321';
const SLUG = process.argv[3] || 'nl-disney-xd-b';

const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 } });
await ctx.addInitScript(() => { try { localStorage.setItem('nf_app_promo_off', '1'); } catch {} });
const page = await ctx.newPage();
page.on('console', (m) => console.log(`[console:${m.type()}] ${m.text().slice(0, 200)}`));
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 250)));

await page.goto(`${BASE}/live/${encodeURIComponent(SLUG)}`, { waitUntil: 'domcontentloaded', timeout: 45_000 });
const tos = page.locator('[data-testid="tos-accept"]');
if (await tos.count()) {
  const cb = page.locator('[data-testid="tos-checkbox"]');
  if (await cb.count() && !(await cb.isChecked())) await cb.click({ force: true });
  await tos.click({ force: true });
  await page.waitForTimeout(500);
}
await page.waitForSelector('[data-testid="live-detail-watch"]', { timeout: 30_000 });
await page.locator('[data-testid="live-detail-watch"]').click();

for (let i = 0; i < 12; i++) {
  await page.waitForTimeout(2000);
  const frames = page.frames();
  const player = frames.find((f) => f !== page.mainFrame());
  if (!player) { console.log(`[t=${i}] pas de frame player`); continue; }
  const st = await player.evaluate(() => {
    const v = document.querySelector('video');
    const inp = document.getElementById('url');
    const err = document.querySelector('#err');
    const ld = document.querySelector('#ld');
    const title = document.getElementById('title');
    return {
      url: location.href.slice(0, 80),
      video: v ? { src: (v.src || v.querySelector('source')?.src || '').slice(0, 90), readyState: v.readyState, t: v.currentTime, err: v.error?.code || null } : null,
      inpValue: inp?.value?.slice(0, 90) || null,
      errShown: err?.classList?.contains('on') || false,
      errText: err?.textContent?.slice(0, 160) || null,
      ldShown: ld?.classList?.contains('on') || false,
      title: title?.textContent?.slice(0, 80) || null,
      jsErr: (window.__lastError || null),
    };
  }).catch((e) => ({ frameErr: String(e).slice(0, 120) }));
  console.log(`[t=${i}]`, JSON.stringify(st));
  if (st?.video && st.video.readyState >= 3) break;
}
await browser.close();
