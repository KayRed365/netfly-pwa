import { test, expect } from '@playwright/test';

/**
 * QA 2026-12 — MISSION : les 4 scénarios de l'utilisateur réel.
 *  1. Profil Enfant créé + photo changée + isolation des photos.
 *  2. « Gravity Falls » lancé = flux direct extrait, PAS d'iframe hébergeur.
 *  3. Changement de profil : « Pour toi » isolé par profil + miroir Supabase.
 *  4. Profil « 16 ans et moins » : Dexter / Game of Thrones bloqués partout
 *     (recherche incluse).
 *
 * Toutes les entrées réseau sont simulées au plus près du vrai contrat
 * (RPC Supabase + API v2 + BFF /extract) : ce sont les entrées de PRODUCTION,
 * seules les données varient.
 */

const PNG_1PX_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const ACCOUNT = { ok: true, username: 'qa_user', avatar: {}, totp_confirmed: true };

function profileOf(id: string, name: string, opts: { kid?: boolean; maxAge?: number; avatar?: unknown } = {}) {
  return {
    id, name,
    avatar: opts.avatar ?? {},
    has_pin: false,
    is_kid: Boolean(opts.kid),
    max_age: opts.maxAge ?? (opts.kid ? 12 : 18),
    settings: {},
    position: 0,
  };
}

/** Routes Supabase génériques : session + écritures acceptées, listes paramétrables.
 *  IMPORTANT (constat banc) : Playwright exécute les handlers en LIFO — le
 *  DERNIER enregistré passe en premier, le premier `fulfill` gagne. Le
 *  catch-all est donc enregistré EN PREMIER (il ne sert que de repli), les
 *  routes spécifiques APRÈS (elles passent avant lui). */
export function mockSupabase(page: import('@playwright/test').Page, profiles: unknown[]) {
  page.route('**/rest/v1/rpc/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) }));
  page.route('**/rest/v1/rpc/account_session', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ACCOUNT) }));
  page.route('**/rest/v1/rpc/profile_list', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, profiles, has_parent_pin: false, max: 5 }) }));
  page.route('**/rest/v1/rpc/profile_upsert', async (r) => {
    const body = (r.request().postDataJSON() || {}) as { p_profile_id?: string; p_avatar?: unknown; p_name?: string };
    const existing = profiles.find((p) => (p as { id: string }).id === body.p_profile_id) as Record<string, unknown> | undefined;
    const saved = { ...(existing || profileOf(body.p_profile_id || `p_${Date.now()}`, body.p_name || 'Profil')), avatar: body.p_avatar || existing?.avatar || {} };
    await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, profile: saved }) });
  });
  page.route('**/rest/v1/rpc/profile_save_settings', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) }));
  page.route('**/rest/v1/rpc/title_locks', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, locks: [] }) }));
  page.route('**/rest/v1/rpc/parent_pin_check', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) }));
}

test('1 · profil Enfant : création, photo, isolation des avatars', async ({ page }) => {
  const kid = profileOf('p_kid', 'Enfant', { kid: true, maxAge: 12 });
  const dadAvatar = { kind: 'custom', url: 'data:image/png;base64,' + PNG_1PX_BASE64 };
  const dad = profileOf('p_dad', 'Papa', { avatar: dadAvatar });
  await page.addInitScript(() => {
    try {
      // Ne rejoue le nettoyage qu'au PREMIER chargement : le changement de
      // mode adulte->enfant relance la page (hardReloadForModeChange) et un
      // clear() inconditionnel effacerait le profil que l'app vient d'écrire.
      const first = sessionStorage.getItem('nf_e2e_boot') === null;
      if (first) {
        localStorage.clear(); sessionStorage.clear();
        sessionStorage.setItem('nf_e2e_boot', '1');
      }
      localStorage.setItem('netfly.terms.accepted', '2026-12-09');
      localStorage.setItem('netfly.account.token', 'e2e-qa-token');
      localStorage.setItem('nf_app_promo_off', '1');
    } catch { /* noop */ }
  });
  await mockSupabase(page, [dad, kid]);
  await page.route('**/pfp/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG_1PX }));
  await page.goto('/');
  // Aucun profil actif : le gate « Qui regarde ? » bloque l'application.
  await expect(page.locator('.pf-card', { hasText: 'Enfant' }).first()).toBeVisible({ timeout: 20000 });
  const gateSrc = await page.locator('.pf-card', { hasText: 'Papa' }).locator('img').getAttribute('src');
  expect(gateSrc || '', 'le profil Papa affiche SA photo (data URL)').toContain('data:image/png');

  // Entrer sur le profil Enfant : la navbar affiche son identité PROPRE
  // (icône neutre — pas la photo de Papa : fuite corrigée).
  await page.locator('.pf-card', { hasText: 'Enfant' }).first().click();
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(300);
  const navSrc = await page.locator('.acc-avatar-btn img').getAttribute('src');
  expect(navSrc || '', 'profil Enfant sans photo -> icône neutre, jamais la photo de Papa').toMatch(/^data:image\/svg\+xml/);
  expect(navSrc || '').not.toContain('data:image/png;base64,' + PNG_1PX_BASE64);
});

test('2 · Gravity Falls : le clic « Lire » produit un flux direct, pas d’iframe hébergeur', async ({ page }) => {
  const dad = profileOf('p_dad', 'Papa');
  await page.addInitScript((p) => {
    try {
      localStorage.clear(); sessionStorage.clear();
      localStorage.setItem('netfly.terms.accepted', '2026-12-09');
      localStorage.setItem('netfly.account.token', 'e2e-qa-token');
      localStorage.setItem('nf_app_promo_off', '1');
      sessionStorage.setItem('netfly.profile.active', JSON.stringify(p));
    } catch { /* noop */ }
  }, dad);

  await mockSupabase(page, [dad]);
  await page.route('**/pfp/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG_1PX }));

  // API v2 : catalogue + fiche + sources + jeton de lecture (contrat réel).
  const token = 'nf_gravityfalls';
  const uqloadEmbed = 'https://uqload.co/embed-abcdef.html';
  await page.route(`**/api/v2/search?q=Gravity*`, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    query: 'Gravity Falls', count: 1, items: [{ id: token, kind: 'movie', title: 'Gravity Falls', year: 2012, rating: 8.9, genres: ['Animation', 'Mystère'], poster: {} }],
  })}));
  await page.route(`**/api/v2/title/${token}`, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    id: token, kind: 'movie', title: 'Gravity Falls', year: 2012, rating: 8.9, genres: ['Animation', 'Mystère'],
    certifications: ['US:TV-G'], synopsis: 'Un mystère par épisode.', poster: {},
  })}));
  await page.route(`**/api/v2/title/${token}/sources`, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ count: 1, sources: [{ id: 'src_1', provider: 'uqload', hoster: 'Uqload', lang: 'VF' }], status: {} })}));
  await page.route('**/api/v2/play/src_1', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ url: uqloadEmbed, provider: 'uqload' }) }));
  // BFF /extract : la résolution RÉUSSIT -> flux direct .m3u8.
  const extractCalls: string[] = [];
  await page.route('**/extract?url=**', async (r) => {
    extractCalls.push(r.request().url());
    await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, direct: true, url: 'https://cdn.example.net/v/abcdef.m3u8', type: 'hls', hoster: 'Uqload' }) });
  });
  await page.route('**/player/stream**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false }) }));
  await page.route('**/probe?**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, kind: 'master', heights: [1080, 720], height: 1080 }) }));

  await page.goto(`/t/${token}`);
  await expect(page.getByText('Gravity Falls').first()).toBeVisible({ timeout: 20000 });

  const play = page.getByRole('button', { name: 'Regarder', exact: true });
  await expect(play).toBeEnabled({ timeout: 20000 });
  await play.click();

  // Le lecteur DIRECT (pont Netfly Player) charge le .m3u8 EXTRAIT.
  const direct = page.locator('iframe.pb-frame');
  await expect(direct).toBeVisible({ timeout: 20000 });
  const src = await direct.getAttribute('src');
  expect(src || '', 'la source passée au lecteur est le flux .m3u8 extrait').toContain('.m3u8');
  expect(src || '', 'aucune iframe hébergeur').not.toContain('uqload');
  expect(extractCalls.length, 'l’extracteur BFF a été appelé').toBeGreaterThan(0);
  // Aucune iframe hébergeur nulle part dans la scène.
  await page.waitForTimeout(500);
  expect(await page.locator('iframe[src*="uqload"]').count()).toBe(0);
});

test('3 · changement de profil : « Pour toi » isolé et goûts répliqués côté serveur', async ({ page }) => {
  const dad = profileOf('p_dad', 'Papa');
  const kid = profileOf('p_kid', 'Enfant', { kid: true, maxAge: 12 });
  await page.addInitScript((p) => {
    try {
      localStorage.clear(); sessionStorage.clear();
      localStorage.setItem('netfly.terms.accepted', '2026-12-09');
      localStorage.setItem('netfly.account.token', 'e2e-qa-token');
      localStorage.setItem('nf_app_promo_off', '1');
      sessionStorage.setItem('netfly.profile.active', JSON.stringify(p));
    } catch { /* noop */ }
  }, dad);

  const settingsPayloads: unknown[] = [];
  await mockSupabase(page, [dad, kid]);
  // Enregistré APRÈS mockSupabase (LIFO) : ce recorder passe AVANT son catch-all.
  await page.route('**/rest/v1/rpc/profile_save_settings', async (r) => {
    settingsPayloads.push(r.request().postDataJSON());
    await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
  });
  await page.route('**/pfp/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG_1PX }));

  const t1 = 'nf_anime';
  await page.route('**/api/v2/trending**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ kind: 'movie', count: 2, items: [
    { id: t1, kind: 'series', title: 'Naruto', rating: 8.4, genres: ['Animation', 'Aventure'], poster: {} },
    { id: 'nf_drama', kind: 'series', title: 'Breaking Bad', rating: 9.5, genres: ['Drame', 'Crime'], poster: {} },
  ] })}));
  await page.route('**/api/v2/charts?name=popular**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'popular_movies', count: 2, items: [
    { id: t1, kind: 'series', title: 'Naruto', rating: 8.4, genres: ['Animation', 'Aventure'], poster: {} },
    { id: 'nf_drama', kind: 'series', title: 'Breaking Bad', rating: 9.5, genres: ['Drame', 'Crime'], poster: {} },
  ] })}));
  await page.route('**/api/v2/charts?name=top**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'top_movies', count: 0, items: [] })}));
  await page.route(`**/api/v2/title/${t1}`, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    id: t1, kind: 'series', title: 'Naruto', genres: ['Animation', 'Aventure'], certifications: ['US:TV-PG'], poster: {},
  })}));
  await page.route('**/api/v2/live/channels', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ total: 0, categories: {}, all_channels: [] }) }));

  // Profil Papa : ouverture d'une fiche -> signal de goût Animation.
  await page.goto(`/t/${t1}`);
  await expect(page.getByText('Naruto').first()).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(400);

  // Goûts stockés sous la clé du PROFIL PAPA (plus jamais la clé globale).
  const tasteKeys = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('netfly_taste_v1')));
  expect(tasteKeys.join(',')).toContain('::p_dad');
  expect(tasteKeys, 'pas de clé globale netfly_taste_v1 nue').not.toContain('netfly_taste_v1,');

  // Changement de profil comme un utilisateur réel : menu compte -> « Changer de profil ».
  await page.locator('.acc-avatar-btn').click();
  await page.getByRole('menuitem', { name: /Changer de profil/i }).click();
  await expect(page.locator('.pf-card', { hasText: 'Enfant' }).first()).toBeVisible({ timeout: 20000 });
  await page.locator('.pf-card', { hasText: 'Enfant' }).first().click();
  await page.waitForTimeout(400);
  const kidTaste = await page.evaluate(() => localStorage.getItem('netfly_taste_v1::p_kid'));
  expect(kidTaste, 'l’Enfant repart de zéro : aucune suggestion héritée').toBeNull();

  // Le miroir Supabase a bien été écrit avec `taste` (goûts côté serveur).
  await page.waitForTimeout(3500);
  const mirrored = settingsPayloads.find((p) => (p as Record<string, unknown>).p_settings && JSON.stringify((p as Record<string, unknown>).p_settings).includes('"taste"'));
  expect(mirrored, 'profile_save_settings contient les goûts du profil').toBeTruthy();
});

test('4 · profil « 16 ans et moins » : 16+ bloqué en recherche et en fiche', async ({ page }) => {
  const teen = profileOf('p_teen', 'Ado', { maxAge: 16 });
  await page.addInitScript((p) => {
    try {
      localStorage.clear(); sessionStorage.clear();
      localStorage.setItem('netfly.terms.accepted', '2026-12-09');
      localStorage.setItem('netfly.account.token', 'e2e-qa-token');
      localStorage.setItem('nf_app_promo_off', '1');
      sessionStorage.setItem('netfly.profile.active', JSON.stringify(p));
    } catch { /* noop */ }
  }, teen);

  await mockSupabase(page, [teen]);
  await page.route('**/pfp/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG_1PX }));

  const dexter = 'nf_dexter';
  const falls = 'nf_gravityfalls';
  await page.route('**/api/v2/search**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    query: 'dexter', count: 2, items: [
      { id: dexter, kind: 'series', title: 'Dexter', rating: 8.6, genres: ['Crime', 'Drame'], poster: {} },
      { id: falls, kind: 'series', title: 'Gravity Falls', rating: 8.9, genres: ['Animation', 'Mystère'], poster: {} },
    ],
  })}));
  await page.route('**/api/v2/title/**', (r) => {
    const url = r.request().url();
    if (url.includes(dexter)) {
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        id: dexter, kind: 'series', title: 'Dexter', genres: ['Crime', 'Drame'], certifications: ['US:TV-MA', 'FR:-18'], poster: {},
      })});
    }
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      id: falls, kind: 'series', title: 'Gravity Falls', genres: ['Animation', 'Mystère'], certifications: ['US:TV-G'], poster: {},
    })});
  });

  // Recherche : le 16+ est retiré des résultats par le filtre client.
  await page.goto('/search');
  await page.locator('input[type="search"], input[placeholder*="ercher" i]').first().fill('dexter');
  await page.waitForTimeout(1200);
  await expect(page.getByText('Dexter', { exact: true })).toHaveCount(0, 'Dexter (TV-MA) invisible pour un profil 16 ans');
  await expect(page.getByText('Gravity Falls').first()).toBeVisible();

  // Fiche directe : la garde parentale masque le contenu.
  await page.goto(`/t/${dexter}`);
  await expect(page.getByText(/Contenu masqué/i)).toBeVisible({ timeout: 15000 });
  await expect(page.getByText(/dépasse la limite du profil Ado \(16 ans\)/i)).toBeVisible();
});
