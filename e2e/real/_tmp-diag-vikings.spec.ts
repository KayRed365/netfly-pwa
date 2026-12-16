import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { prodStatus, createRealAccount, installRealSession, realSearch, rpc } from './helpers-real';

/** Compte réel via la config locale (.env.local) quand on tape le dev server. */
async function localAccount() {
  const env = readFileSync('.env.local', 'utf8');
  const supabaseUrl = env.match(/VITE_SUPABASE_URL=(.+)/)?.[1]?.trim() || '';
  const anonKey = env.match(/VITE_SUPABASE_PUBLISHABLE_KEY=(.+)/)?.[1]?.trim() || '';
  const config = { supabaseUrl, anonKey };
  const username = `diag_${Date.now().toString(36)}`;
  const deviceId = `diag-device-${Date.now().toString(36)}`;
  const signup = await rpc(config, 'account_signup', { p_username: username, p_password: `Diag-${Date.now()}!`, p_device_id: deviceId });
  const token = signup?.token;
  await rpc(config, 'account_confirm_totp', { p_token: token, p_code: String(Math.floor(100000 + Math.random() * 900000)) }).catch(() => {});
  const prof = await rpc(config, 'profile_upsert', { p_token: token, p_profile_id: null, p_name: 'Diag', p_avatar: null, p_is_kid: false, p_max_age: 18, p_pin: null, p_clear_pin: false, p_parent_pin: null });
  return { config, token, profile: prof?.profile };
}

/** DIAGNOSTIC (temporaire) — chronologie réelle Vikings S1E1, zéro mock. */
test('DIAG Vikings S1E1 — chronologie des messages Player', async ({ page }) => {
  const local = (process.env.PWA_BASE_URL || '').includes('127.0.0.1');
  if (!local) {
    const prod = await prodStatus();
    test.skip(!prod.ok, prod.justification);
  }
  const account = local ? await localAccount() : await createRealAccount();
  await installRealSession(page, account.token, account.profile);

  await page.addInitScript(() => {
    const w = window as unknown as { __nf: unknown[]; __t0: number };
    w.__t0 = performance.now();
    w.__nf = [];
    window.addEventListener('message', (e: MessageEvent) => {
      const d = e.data as { netfly?: string; height?: number; src?: string } | null;
      if (d && typeof d === 'object' && typeof d.netfly === 'string') {
        w.__nf.push({
          n: d.netfly,
          h: typeof d.height === 'number' ? d.height : undefined,
          at: Math.round(performance.now() - w.__t0),
          src: typeof d.src === 'string' ? d.src.slice(0, 50) : undefined,
        });
      }
    });
  });
  page.on('console', (m) => {
    const s = m.text();
    if (/play-fail|quality-|extract|probe|sonde/i.test(s)) console.log('  [console]', s.slice(0, 200));
  });
  page.on('request', (r) => {
    const u = r.url();
    if (/\/extract\?|\/probe\?/.test(u)) console.log('  [req]', u.slice(0, 120));
  });
  page.on('response', (r) => {
    const u = r.url();
    if (/\/extract\?|\/probe\?/.test(u)) console.log('  [resp]', r.status(), u.slice(0, 100));
  });

  const items = await realSearch('Vikings');
  const exact = items.find((i) => String(i.title).toLowerCase() === 'vikings' && i.kind === 'series');
  test.skip(!exact, 'Vikings absent');
  await page.goto(`/t/${exact!.id}`);
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  const s1 = page.getByRole('button', { name: /^Saison 1\b/ }).first();
  if (await s1.count()) await s1.click();
  const watch = page.getByRole('button', { name: /Regarder S1\s*É1\b/ }).first();
  await expect(watch).toBeVisible({ timeout: 45_000 });

  const t0 = Date.now();
  await watch.click();
  await expect(page.locator('.pb-backdrop')).toBeVisible({ timeout: 30_000 });
  console.log('  [t] pb-backdrop', Date.now() - t0, 'ms');

  for (let i = 0; i < 14; i++) {
    await page.waitForTimeout(2500);
    const msgs = await page.evaluate(() => (window as unknown as { __nf: Array<{ n: string; h?: number; at: number }> }).__nf);
    console.log(`  [t+${Date.now() - t0}ms] n=${msgs.length}`, msgs.slice(-5).map((m) => `${m.n}${m.h ? ':' + m.h : ''}@${m.at}`).join(' | '));
    if (msgs.some((m) => m.n === 'playing' || m.n === 'ready')) break;
  }
  const all = await page.evaluate(() => (window as unknown as { __nf: Array<{ n: string; h?: number; at: number; src?: string }> }).__nf);
  console.log('=== MESSAGES ===');
  for (const m of all) console.log(`   ${m.n} h=${m.h ?? '-'} at=${m.at}ms ${m.src ?? ''}`);
  expect(all.length).toBeGreaterThan(0);
});
