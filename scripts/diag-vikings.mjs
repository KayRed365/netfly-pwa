// Diagnostic : chronologie des messages du Player + requêtes réseau sur Vikings S1E1.
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';

const PWA = 'https://netfly-pwa-temp-production.up.railway.app';
const env = readFileSync('/home/z/my-project/repos/netfly-pwa/.env.local', 'utf8');
const sbUrl = env.match(/SUPABASE_URL=(.+)/)?.[1]?.trim();
const anon = env.match(/SUPABASE_ANON_KEY=(.+)/)?.[1]?.trim() || env.match(/SUPABASE_PUBLISHABLE_KEY=(.+)/)?.[1]?.trim();

async function rpc(fn, args) {
  const r = await fetch(`${sbUrl}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: anon, Authorization: `Bearer ${anon}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(20000),
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${fn} HTTP ${r.status}: ${t.slice(0, 300)}`);
  return JSON.parse(t);
}

const u = await rpc('account_signup', { p_username: `diag_${Date.now().toString(36)}`, p_password: 'Diag!Pass12345' });
const token = u?.token || u?.access_token || u?.session?.access_token;
console.log('signup:', token ? 'ok' : JSON.stringify(u).slice(0, 200));
await rpc('account_confirm_totp', { p_token: token, p_code: u?.totp_secret ? undefined : undefined }).catch(() => {});
const prof = await rpc('profile_upsert', { p_token: token, p_name: 'Diag', p_is_kid: false, p_max_age: 18 }).catch((e) => ({ err: String(e).slice(0, 120) }));
console.log('profile:', JSON.stringify(prof).slice(0, 200));

const browser = await chromium.launch();
const page = await browser.newPage();
await page.addInitScript(([t]) => {
  localStorage.setItem('netfly.terms.accepted', '2026-12-09');
  localStorage.setItem('netfly.account.token', t);
  localStorage.setItem('nf_app_promo_off', '1');
  localStorage.setItem('netfly.profile.active', JSON.stringify({ id: 'p1', name: 'Diag', is_kid: false, max_age: 18, has_pin: false, settings: {}, position: 0, avatar: {} }));
  const w = window;
  w.__nf = [];
  w.__t0 = performance.now();
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (d && typeof d === 'object' && typeof d.netfly === 'string') {
      w.__nf.push({ n: d.netfly, h: d.height, at: Math.round(performance.now() - w.__t0), src: (d.src || '').slice(0, 60) });
    }
  });
}, [token]);
page.on('console', (m) => { const s = m.text(); if (/play-fail|quality-|extract|sonde|probe/i.test(s)) console.log('  CONSOLE', s.slice(0, 180)); });
page.on('request', (r) => { const u = r.url(); if (/\/extract\?|\/probe\?/.test(u)) console.log('  REQ', u.slice(0, 110), '@', Math.round(Date.now() % 100000)); });
page.on('response', async (r) => { const u = r.url(); if (/\/extract\?/.test(u)) console.log('  RESP', r.status(), u.slice(0, 90)); });

await page.goto(`${PWA}/t/nf_uImlvsPiepjSzWZ6epB4XgbckrgzkvVX_80`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="app-root"]', { timeout: 60000 });
const s1 = page.getByRole('button', { name: /^Saison 1\b/ }).first();
if (await s1.count()) await s1.click();
const watch = page.getByRole('button', { name: /Regarder S1\s*É1\b/ }).first();
await watch.waitFor({ state: 'visible', timeout: 60000 });
console.log('clic Regarder @', Math.round(performance.now()));
const t0 = Date.now();
await watch.click();
await page.waitForSelector('.pb-backdrop', { timeout: 30000 });
console.log('pb-backdrop visible @', Date.now() - t0, 'ms');
for (let i = 0; i < 12; i++) {
  await page.waitForTimeout(2500);
  const msgs = await page.evaluate(() => window.__nf);
  const last = msgs.slice(-4).map((m) => `${m.n}${m.h ? ':' + m.h : ''}@${m.at}`).join(' | ');
  console.log(`t+${Date.now() - t0}ms`, 'msgs=' + msgs.length, last);
  if (msgs.some((m) => m.n === 'playing' || m.n === 'ready')) break;
}
const all = await page.evaluate(() => window.__nf);
console.log('\n=== TOUS LES MESSAGES ===');
for (const m of all) console.log(`  ${m.n} h=${m.h ?? '-'} at=${m.at}ms`);
const srcReq = all.filter((m) => m.n === 'sources');
console.log('sources list msgs:', srcReq.length);
await browser.close();
