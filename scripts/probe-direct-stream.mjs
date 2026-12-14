#!/usr/bin/env node
/* Sonde de diagnostic : reproduit le flow du test direct-stream sur le build
 * local et journalise les navigations du frame principal + les erreurs console.
 * Aucun mock : vraies APIs locales (parité prod). */
import { chromium } from '@playwright/test';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';

const PWA_URL = 'http://127.0.0.1:8090';
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Decode(secret) {
  let bits = 0, value = 0; const out = [];
  for (const c of secret.toUpperCase().replace(/=+$/, '').replace(/\s+/g, '')) {
    const idx = B32.indexOf(c); if (idx < 0) continue;
    value = ((value << 5) | idx) >>> 0; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
    value &= (1 << bits) - 1;
  }
  return Buffer.from(out);
}
function totpCode(secret, at = Date.now()) {
  const counter = Math.floor(at / 30000);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0); buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const o = hmac[hmac.length - 1] & 0xf;
  const code = ((hmac[o] & 0x7f) << 24) | (hmac[o + 1] << 16) | (hmac[o + 2] << 8) | hmac[o + 3];
  return String(code % 1_000_000).padStart(6, '0');
}
const rnd = (n) => Array.from(crypto.randomBytes(n)).map((b) => (b % 36).toString(36)).join('').slice(0, n);

const SUPA = JSON.parse(readFileSync('/tmp/supabase-env.json', 'utf8'));
async function rpc(fn, args) {
  const r = await fetch(`${SUPA.url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: SUPA.key, Authorization: `Bearer ${SUPA.key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  return r.json();
}

(async () => {
  const username = `ci_probe_${rnd(8)}`;
  const password = `CiProbe-${rnd(12)}!`;
  const signup = await rpc('account_signup', { p_username: username, p_password: password, p_device_id: `probe-${rnd(6)}` });
  if (signup?.ok !== true) throw new Error('signup: ' + JSON.stringify(signup).slice(0, 200));
  const confirm = await rpc('account_confirm_totp', { p_token: signup.token, p_code: totpCode(signup.totp_secret) });
  if (confirm?.ok !== true) throw new Error('totp: ' + JSON.stringify(confirm).slice(0, 200));
  const up = await rpc('profile_upsert', { p_token: signup.token, p_profile_id: null, p_name: 'Probe', p_avatar: null, p_is_kid: false, p_max_age: 18, p_pin: null, p_clear_pin: false, p_parent_pin: null });
  if (up?.ok !== true) throw new Error('upsert: ' + JSON.stringify(up).slice(0, 200));
  console.log('compte réel créé:', username, 'profil:', up.profile.id);

  const search = await (await fetch(`${PWA_URL}/api/v2/search?q=Gravity%20Falls`)).json();
  const gf = (search.items || []).find((i) => /^gravity falls/i.test(String(i.title)));
  if (!gf) throw new Error('Gravity Falls introuvable dans le vrai catalogue');
  console.log('titre réel:', gf.id, gf.title);

  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.addInitScript(([t, p]) => {
    localStorage.setItem('netfly.terms.accepted', '2026-12-09');
    localStorage.setItem('netfly.account.token', t);
    localStorage.setItem('nf_app_promo_off', '1');
    localStorage.setItem('netfly.profile.active', JSON.stringify(p));
  }, [signup.token, up.profile]);

  page.on('framenavigated', (f) => { if (f === page.mainFrame()) console.log('NAV ->', f.url().slice(0, 120)); });
  page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE ERR:', m.text().slice(0, 160)); });
  page.on('crash', () => console.log('PAGE CRASH'));

  await page.goto(`${PWA_URL}/t/${gf.id}`);
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(1000);
    let n = null;
    try { n = await page.evaluate(() => document.querySelectorAll('iframe').length); } catch (e) { n = 'CTX-KILLED'; }
    console.log(`t+${i}s iframes=${n} url=${page.url().slice(0, 80)}`);
    if (n === 'CTX-KILLED') continue;
  }
  const watch = page.getByRole('button', { name: /Regarder S1\s*É1\b/ }).first();
  console.log('watch visible:', await watch.isVisible().catch(() => false));
  if (await watch.isVisible().catch(() => false)) {
    await watch.click();
    for (let i = 0; i < 45; i++) {
      await page.waitForTimeout(2000);
      let frames = [];
      try { frames = page.frames().map((f) => f.url().slice(0, 90)); } catch { frames = ['?']; }
      const backdrop = await page.locator('.pb-backdrop').isVisible().catch(() => 'CTX');
      console.log(`t+${i * 2}s backdrop=${backdrop} frames=${frames.length}`);
      if (backdrop === true) {
        for (const f of frames) console.log('   frame:', f);
        if (i > 8) break;
      }
    }
  }
  await browser.close();
})().catch((e) => { console.error('ERREUR:', String(e).slice(0, 300)); process.exit(1); });
