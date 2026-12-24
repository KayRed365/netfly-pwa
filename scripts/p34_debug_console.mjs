import { chromium } from 'playwright';
const BASE = 'http://127.0.0.1:8321';
const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 } });
await ctx.addInitScript(() => { try { localStorage.setItem('nf_app_promo_off', '1'); } catch {} });
const page = await ctx.newPage();
page.on('console', (m) => { const t = m.text(); if (/netfly|dbg|HLS|Error|error|warn|Live|lecture/i.test(t)) console.log('[console]', m.location().url?.slice(0,60), '::', t.slice(0, 220)); });
page.on('requestfailed', (r) => console.log('[reqfail]', r.url().slice(0, 140), '::', r.failure()?.errorText));
page.on('request', (r) => { const u=r.url(); if (/vstream/.test(u) && r.resourceType()!=='document') console.log('[REQ]', u.slice(0,120)); });
page.on('response', (r) => { if (r.status() >= 400) console.log('[http'+r.status()+']', r.url().slice(0, 140)); });
await ctx.route(/player\/stream\?url=/, async (route) => {
  const target = new URL(route.request().url()).searchParams.get('url') || '';
  console.log('[shim] player/stream ->', target.slice(0, 110));
  try {
    const r = await fetch(target, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0.0.0 Safari/537.36' } });
    const ct = r.headers.get('content-type') || 'application/vnd.apple.mpegurl';
    const body = r.ok ? Buffer.from(await r.arrayBuffer()) : Buffer.alloc(0);
    if (!r.ok) console.log('[shim] upstream', r.status);
    await route.fulfill({ status: r.status, contentType: ct, body });
  } catch (e) { console.log('[shim] ERR', String(e).slice(0,100)); await route.fulfill({ status: 502, contentType: 'text/plain', body: String(e) }); }
});
await page.goto(`${BASE}/live/nl-boomerang-fhd-s`, { waitUntil: 'domcontentloaded', timeout: 45000 });
const tos = page.locator('[data-testid="tos-accept"]');
if (await tos.count()) { const cb = page.locator('[data-testid="tos-checkbox"]'); if (await cb.count() && !(await cb.isChecked())) await cb.click({ force: true }); await tos.click({ force: true }); await page.waitForTimeout(600); }
await page.waitForSelector('[data-testid="live-detail-watch"], [data-testid="live-detail-404"]', { timeout: 30000 });
await page.locator('[data-testid="live-detail-watch"]').click();
console.log('[dbg] clicked — 50s window');
for (let i = 0; i < 25; i++) {
  await page.waitForTimeout(2000);
  for (const fr of page.frames()) {
    if (fr === page.mainFrame()) continue;
    const st = await fr.evaluate(() => { const v = document.querySelector('video'); return v ? { rs: v.readyState, t: v.currentTime, w: v.videoWidth, err: v.error?.code || null } : null; }).catch(() => null);
    if (st && (i % 3 === 0)) console.log(`[t=${(i+1)*2}s]`, JSON.stringify(st));
  }
}
await page.screenshot({ path: '/tmp/p34-e2e/debug.png', timeout: 10000 }).catch(()=>{});
await browser.close();
