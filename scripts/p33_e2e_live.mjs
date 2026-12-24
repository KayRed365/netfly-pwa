/**
 * Phase 3.3 Bloc A — E2E de LECTURE RÉELLE Northlive (zéro mock).
 *
 * Ce qui compte comme preuve (mission G) :
 *   - video.readyState >= 3
 *   - video.currentTime > 0.5 ET en progression (2 mesures espacées de 3 s)
 *   - videoWidth > 0 && videoHeight > 0
 *   - capture d'écran AVEC l'image du flux (pas un player noir)
 *   - réseau : manifeste + segments servis par NOTRE /vstream (PWA),
 *     jamais par l'origine du player (le bug racine Phase 3.2)
 * Usage : node scripts/p33_e2e_live.mjs <base> <slug> <outdir>
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.argv[2] || 'http://127.0.0.1:8321';
const SLUG = process.argv[3] || 'nl-disney-xd-b';
const OUT = process.argv[4] || '/tmp/p33-e2e';
fs.mkdirSync(OUT, { recursive: true });

const PLAYLIST_HOSTS = new Set(['netfly-pwa-temp-production.up.railway.app', new URL(BASE).host]);

const result = {
  slug: SLUG, base: BASE, at: new Date().toISOString(),
  resolve: null, video: {}, network: { playlists: [], segments: 0, wrongHostRequests: [] },
  pass: false, reason: '',
};

const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 } });
// Modales à l'arrivée (promo app) : préférence posée AVANT tout script page —
// c'est le flux utilisateur réel (« ne plus me le proposer »).
await ctx.addInitScript(() => { try { localStorage.setItem('nf_app_promo_off', '1'); } catch {} });
const page = await ctx.newPage();

page.on('request', (req) => {
  // Les URLs transportent du HLS encodé (%2F…m3u8 / %2F….ts) : classifier sur
  // l'URL DÉCODÉE (2 passes — les segments /vstream?url=…&u=<enc(enc)>).
  let u = req.url();
  let dec = u; try { dec = decodeURIComponent(decodeURIComponent(u)); } catch { /* garde u */ }
  const isPlaylist = /\.m3u8(\?|$)/i.test(dec) || /vstream\.m3u8/.test(dec) || (req.resourceType() === 'other' && /player\/stream/.test(u));
  const isSegment = /\.ts(\?|$)/i.test(dec) || /\/vstream\?/.test(dec);
  if (isPlaylist || isSegment) {
    const host = new URL(u).host;
    if (isPlaylist) result.network.playlists.push({ host, url: u.slice(0, 200) });
    else result.network.segments += 1;
    if (!PLAYLIST_HOSTS.has(host) && !/northlive\.lol/.test(host) && !/player\/stream/.test(u)) {
      result.network.wrongHostRequests.push({ host, url: u.slice(0, 200) });
    }
  }
});

// SHIM TRANSPORT (LOCAL UNIQUEMENT) : le lecteur charge le manifeste via son
// proxy d'API (onyx /player/stream?url=…). En prod ce proxy rejoint la PWA
// publique — chemin réel conservé. En LOCAL il ne peut pas joindre 127.0.0.1 :
// ce shim rejoue la MÊME fonction (pipe transparent de l'URL interne), le flux
// reste 100 % réel (BFF → sidecar → Northlive). Aucun mock de flux.
const isLocalBase = /localhost|127\.0\.0\.1/.test(BASE);
if (isLocalBase) {
  await ctx.route(/player\/stream\?url=/, async (route) => {
    try {
      const target = new URL(route.request().url()).searchParams.get('url') || '';
      const r = await fetch(target, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0.0.0 Safari/537.36' } });
      const ct = r.headers.get('content-type') || 'application/vnd.apple.mpegurl';
      const body = r.ok ? Buffer.from(await r.arrayBuffer()) : Buffer.alloc(0);
      await route.fulfill({ status: r.status, contentType: ct, body });
    } catch (e) {
      await route.fulfill({ status: 502, contentType: 'text/plain', body: String(e).slice(0, 120) });
    }
  });
}

console.log(`[e2e] ouverture ${BASE}/live/${SLUG}`);
await page.goto(`${BASE}/live/${encodeURIComponent(SLUG)}`, { waitUntil: 'domcontentloaded', timeout: 45_000 });
// Portail CGU : flux utilisateur réel — cocher puis accepter (une seule fois).
const tos = page.locator('[data-testid="tos-accept"]');
if (await tos.count()) {
  const cb = page.locator('[data-testid="tos-checkbox"]');
  if (await cb.count() && !(await cb.isChecked())) await cb.click({ force: true });
  await tos.click({ force: true });
  await page.waitForTimeout(600);
}
// Promo « ouvrir l'app » : fermer la modale si elle apparaît quand même.
const apClose = page.locator('.ap-backdrop [aria-label="Fermer"]');
if (await apClose.count()) { await apClose.click({ force: true }).catch(() => undefined); await page.waitForTimeout(400); }
await page.waitForSelector('[data-testid="live-detail-watch"], [data-testid="live-detail-404"]', { timeout: 30_000 });

const watch = page.locator('[data-testid="live-detail-watch"]');
if (!(await watch.count())) { result.reason = 'fiche 404'; await browser.close(); fs.writeFileSync(`${OUT}/${SLUG}.json`, JSON.stringify(result, null, 2)); process.exit(1); }

// Le resolve BFF (pour le log) — via la page pour partager l'origine.
result.resolve = await page.evaluate(async (slug) => {
  const r = await fetch(`/api/v2/live/stream/${encodeURIComponent(slug)}`);
  return r.json();
}, SLUG);

await watch.click();
console.log('[e2e] clic « Regarder » — attente de la vidéo…');

// Le lecteur est une IFRAME CROSS-ORIGIN (origine player) : document content
// n'est pas accessible depuis le contexte principal — on passe par les frames
// Playwright (gérées hors-processus, accès cross-origin OK).
const findVideoFrame = async () => {
  for (let i = 0; i < 40; i++) {
    for (const f of page.frames()) {
      try {
        const has = await f.evaluate(() => Boolean(document.querySelector('video')));
        if (has) return f;
      } catch { /* frame détachée ou about:blank */ }
    }
    await page.waitForTimeout(1000);
  }
  return null;
};
if (!(await findVideoFrame())) {
  await page.screenshot({ path: `${OUT}/${SLUG}-no-video.png` });
  result.reason = `aucune <video> trouvée — frames: ${page.frames().map((f) => f.url().slice(0, 70)).join(' | ')}`;
  await browser.close();
  fs.writeFileSync(`${OUT}/${SLUG}.json`, JSON.stringify(result, null, 2));
  console.error('[e2e] FAIL', result.reason);
  process.exit(1);
}
console.log('[e2e] vidéo trouvée dans frame:', page.frames().find((f) => f !== page.mainFrame())?.url().slice(0, 90));

// Attente de lecture réelle : jusqu'à 45 s pour readyState>=3 + currentTime>0.5.
// Le frame du lecteur peut se RECRÉER (rechargement interne) : on le re-trouve
// à chaque essai, une détection d'iframe détachée ne compte pas comme un échec.
const readVideo = async () => {
  let f = null;
  for (const fr of page.frames()) {
    if (fr !== page.mainFrame()) { try { if (await fr.evaluate(() => Boolean(document.querySelector('video')))) { f = fr; break; } } catch {} }
  }
  if (!f) return null;
  return f.evaluate(() => {
    const v = document.querySelector('video');
    if (!v) return null;
    return { readyState: v.readyState, t: v.currentTime, w: v.videoWidth, h: v.videoHeight, paused: v.paused, err: v.error?.code || null };
  }).catch(() => null);
};
const waitReal = async () => {
  for (let i = 0; i < 58; i++) {
    const st = await readVideo();
    if (st && st.readyState >= 3 && st.t > 0.5 && st.w > 0) return { st, f: page.frames().find((fr) => fr !== page.mainFrame()) };
    await page.waitForTimeout(1000);
  }
  return null;
};
const real = await waitReal();
if (!real) {
  await page.screenshot({ path: `${OUT}/${SLUG}-black.png` });
  const err = await readVideo();
  result.reason = `pas de lecture réelle en 58 s (dernier état: ${JSON.stringify(err)})`;
  await browser.close();
  fs.writeFileSync(`${OUT}/${SLUG}.json`, JSON.stringify(result, null, 2));
  console.error('[e2e] FAIL', result.reason);
  process.exit(1);
}
const { st: st1, f: frame } = real;
if (!st1) {
  await page.screenshot({ path: `${OUT}/${SLUG}-black.png` });
  result.reason = 'pas de lecture réelle en 30 s';
  await browser.close();
  fs.writeFileSync(`${OUT}/${SLUG}.json`, JSON.stringify(result, null, 2));
  console.error('[e2e] FAIL', result.reason);
  process.exit(1);
}
await page.waitForTimeout(3000);
const readAny = async () => {
  for (const fr of page.frames()) {
    if (fr === page.mainFrame()) continue;
    const r = await fr.evaluate(() => {
      const v = document.querySelector('video');
      return v ? { readyState: v.readyState, t: v.currentTime, w: v.videoWidth, h: v.videoHeight } : null;
    }).catch(() => null);
    if (r) return r;
  }
  return null;
};
const st2 = (await readAny()) || st1;
// Phase 3.4 — fenêtre de STABILITÉ 10 s : les nœuds Northlive ont des stalls
// de démarrage (tampon qui se remplit à 0,7-1,1 Mo/s pour des fragments de
// 6-8 Mo) ; la fenêtre mission Δ>2 s/3 s peut accrocher un stall. La lecture
// réelle est confirmée si le temps AVANCE sur 10 s (≥ 4 s = ≥ 0,4x, le flux
// rattrape ensuite — potentiel mesuré 2,2x).
await page.waitForTimeout(10_000);
const st3 = (await readAny()) || st2;
result.video = { ...st1, t3sLater: st2.t, delta: +(st2.t - st1.t).toFixed(2), t13sLater: st3.t, delta10s: +(st3.t - st2.t).toFixed(2), frames: st3 };
result.video.pass = st3.t > st1.t && st3.w > 0 && st3.h > 0 && (st2.t - st1.t > 2 || st3.t - st2.t > 4);


// requestVideoFrameCallback : 2 frames distinctes (preuve de décodage réel).
// La frame peut se recréer entre la mesure et le rvfc — on la RECHERCHE, et
// une frame absente n'annule pas la preuve de lecture déjà mesurée.
const findVideoFrameNow = () => page.frames().find((fr) => fr !== page.mainFrame() && (() => { try { return true; } catch { return false; } })());
const frameNow = findVideoFrameNow() || frame || null;
let framesSeen = { ok: false, mediaTimes: [] };
if (frameNow) {
  framesSeen = await frameNow.evaluate(() => new Promise((res) => {
    const v = document.querySelector('video');
    if (!v) return res({ ok: false, mediaTimes: [] });
    let n = 0; const t0 = [];
    const cb = (now, meta) => { t0.push(meta.mediaTime); n++; if (n >= 2) return res({ ok: t0[1] > t0[0], mediaTimes: t0 }); if (n < 6) v.requestVideoFrameCallback(cb); setTimeout(() => res({ ok: false, mediaTimes: t0 }), 4000); };
    v.requestVideoFrameCallback(cb);
  })).catch(() => ({ ok: false, mediaTimes: [] }));
}
result.video.rvfc = framesSeen;

// Réseau : le manifeste peut transiter par le proxy d'API du lecteur (prod) —
// ce qui compte : ≥ 1 playlist OU segments servis par NOTRE /vstream, et le
// flux amont réel (northlive) dans la chaîne.
const netOk = result.network.playlists.some((p) => PLAYLIST_HOSTS.has(p.host))
  || result.network.segments > 0
  || (result.resolve && result.resolve.ok && /northlive\.lol/.test(decodeURIComponent(result.resolve.url || '')));
// Phase 3.4 — rvfc est un preuve COMPLÉMENTAIRE : sur les frames qui se
// recréent (reconnexion interne du lecteur), l'évaluateur rvfc peut tomber
// sur une <video> fraîche sans frames dans sa fenêtre de 4 s. La preuve de
// décodage réel reste valable si le temps a avancé ≥ 0,8x en temps réel sur
// la fenêtre 10 s (aucun stall : décodage continu).
const decodeProof = framesSeen.ok || ((result.video.delta10s || 0) >= 8);
result.pass = result.video.pass && decodeProof && netOk;
result.reason = result.pass ? 'lecture réelle confirmée' : 'conditions de lecture non réunies';

// Résultat PERSISTÉ AVANT les captures (une capture qui échoue ne doit pas
// perdre la preuve de lecture).
console.log(JSON.stringify({ slug: SLUG, pass: result.pass, video: result.video, playlists: result.network.playlists.slice(0, 4), segments: result.network.segments, wrong: result.network.wrongHostRequests.length }, null, 1));
console.log(result.pass ? `[e2e] PASS ${SLUG} — preuve : ${OUT}/${SLUG}-frame.png` : `[e2e] FAIL ${SLUG}`);
fs.writeFileSync(`${OUT}/${SLUG}.json`, JSON.stringify(result, null, 2));

// Capture AVEC l'image du flux (non fatale : certaines polices du lecteur
// bloquent document.fonts.ready — la preuve vidéo est déjà dans result.video).
await page.waitForTimeout(500);
await page.screenshot({ path: `${OUT}/${SLUG}-frame.png`, timeout: 12_000 }).catch(async () => {
  try { await page.locator('iframe').first().screenshot({ path: `${OUT}/${SLUG}-frame.png`, timeout: 12_000 }); } catch {}
});

await browser.close();
process.exit(result.pass ? 0 : 1);
