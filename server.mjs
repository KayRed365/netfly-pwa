// Serveur statique de production pour la PWA (Railway).
// Remplace `npx -y serve -s dist`, qui téléchargeait un paquet npm à CHAQUE démarrage de conteneur.
// Aucune dépendance : uniquement des modules Node intégrés, donc rien à installer et rien à auditer.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns/promises';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const PORT = Number(process.env.PORT) || 3000;
const INDEX = path.join(ROOT, 'index.html');

// === BFF (Backend-For-Frontend) ========================================
// Le navigateur ne voit JAMAIS la clé d'API. Il appelle notre propre domaine
// sur /api/*, et c'est ce serveur qui ajoute l'en-tête X-API-Key avant de
// relayer vers l'API upstream. VITE_API_KEY n'existe plus dans le bundle.
const API_UPSTREAM = (process.env.API_UPSTREAM || '').replace(/\/+$/, '');
const API_KEY = process.env.API_KEY || '';
if (!API_UPSTREAM || !API_KEY) {
  console.warn('[server] API_UPSTREAM ou API_KEY manquante : /api/* répondra 503.');
}

// === Proxy avatars (/pfp/*) ============================================
// Le shell natif (WebView Tauri Android) ne peut pas fetcher le bucket R2 en
// direct : son origine n'est pas dans la politique CORS du bucket, les icônes
// de profil restaient invisibles (ticket test Android #4). /pfp/* relaie le
// bucket en même origine, avec CORS permissif et cache immuable sur les icônes.
const PFP_UPSTREAM = (process.env.PFP_BASE || 'https://pub-3ba022b187ce417b91ce25d44f6798fd.r2.dev').replace(/\/+$/, '');
const PFP_PATH_RE = /^\/(?:catalog\.json|icons\/[0-9a-fA-F][0-9a-fA-F-]{7,71}\.(?:png|webp|jpg|jpeg))$/;

async function proxyPfp(res, subPath) {
  const cors = { 'Access-Control-Allow-Origin': '*' };
  if (!PFP_PATH_RE.test(subPath)) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain', ...cors });
  try {
    const upstream = await fetch(PFP_UPSTREAM + subPath, { redirect: 'follow' });
    if (!upstream.ok || !upstream.body) {
      return send(res, upstream.status === 404 ? 404 : 502, 'pfp upstream ' + upstream.status, { 'Content-Type': 'text/plain', ...cors });
    }
    const body = Buffer.from(await upstream.arrayBuffer());
    const type = subPath.endsWith('.json') ? 'application/json' : upstream.headers.get('content-type') || 'image/png';
    const cache = subPath.endsWith('.json') ? 'public, max-age=1800' : 'public, max-age=604800, immutable';
    send(res, 200, body, { 'Content-Type': type, 'Cache-Control': cache, ...cors });
  } catch {
    send(res, 502, 'pfp proxy error', { 'Content-Type': 'text/plain', ...cors });
  }
}
// =======================================================================

if (!fs.existsSync(INDEX)) {
  console.error('[server] dist/index.html introuvable : lancez `npm run build` avant `npm start`.');
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.ico': 'image/x-icon', '.avif': 'image/avif', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json', '.mp4': 'video/mp4',
  '.lottie': 'application/zip',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  // Micro autorisé pour notre propre origine : nécessaire au chat vocal de la Watch Party.
  'Permissions-Policy': 'camera=(), microphone=(self), geolocation=()',
};

// Cache : fichiers fingérprintés par Vite (assets/*-hash.js) = 1 an ; HTML et service worker = jamais.
function cacheControl(rel) {
  const base = path.basename(rel);
  if (rel.endsWith('.html') || base === 'sw.js' || base.startsWith('workbox-') || base === 'registerSW.js' || base.endsWith('.webmanifest')) {
    return 'no-cache';
  }
  if (rel.startsWith('assets' + path.sep) || rel.startsWith('assets/')) return 'public, max-age=31536000, immutable';
  return 'public, max-age=3600';
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}

function serveFile(req, res, file, status = 200) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
    const rel = path.relative(ROOT, file);
    const headers = {
      ...SECURITY_HEADERS,
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': cacheControl(rel),
      'Last-Modified': st.mtime.toUTCString(),
    };
    if (req.headers['if-modified-since'] && new Date(req.headers['if-modified-since']) >= new Date(st.mtime.toUTCString())) {
      res.writeHead(304, headers); return res.end();
    }
    res.writeHead(status, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
}

async function proxyApi(req, res, originalUrl) {
  if (!API_UPSTREAM || !API_KEY) {
    return send(res, 503, JSON.stringify({ error: 'api_not_configured' }),
      { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  }
  // On enlève le préfixe `/api` et on conserve la querystring d'origine.
  const idxQ = originalUrl.indexOf('?');
  const pathPart = idxQ >= 0 ? originalUrl.slice(0, idxQ) : originalUrl;
  const qs = idxQ >= 0 ? originalUrl.slice(idxQ) : '';
  const upstreamPath = pathPart.replace(/^\/api/, '') || '/';
  const target = API_UPSTREAM + upstreamPath + qs;

  try {
    const upstream = await fetch(target, {
      method: req.method,
      headers: {
        'X-API-Key': API_KEY,
        'User-Agent': req.headers['user-agent'] || 'netfly-pwa',
        'Accept': req.headers['accept'] || '*/*',
        'Accept-Language': req.headers['accept-language'] || 'fr',
      },
      redirect: 'follow',
    });
    const outHeaders = {
      ...SECURITY_HEADERS,
      'Cache-Control': upstream.headers.get('cache-control') || 'no-store',
    };
    const ct = upstream.headers.get('content-type'); if (ct) outHeaders['Content-Type'] = ct;
    res.writeHead(upstream.status, outHeaders);
    if (req.method === 'HEAD' || !upstream.body) return res.end();
    const reader = upstream.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!res.write(Buffer.from(value))) await new Promise(r => res.once('drain', r));
      }
    } finally { res.end(); }
  } catch (e) {
    send(res, 502, JSON.stringify({ error: 'upstream_unreachable', message: String(e && e.message || e) }),
      { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  }
}

// === Résolution de flux (/extract) =====================================
// Règle d'or QA (2026-12) : les extracteurs partout. Le navigateur ne charge
// une iframe hébergeur (Uqload, Voe, Dood, Vidzy…) qu'en DERNIER recours : dès
// qu'une URL d'hébergeur est détectée, la PWA appelle /extract, qui délègue au
// résolveur Onyx (mêmes extracteurs que le Player) et renvoie un flux direct
// .m3u8 / .mp4 jouable dans un <video>.
const ONYX_UPSTREAM = (process.env.ONYX_UPSTREAM || '').replace(/\/+$/, '');
const ONYX_RESOLVE_KEY = process.env.ONYX_RESOLVE_KEY || '';
// Seuls les domaines d'hébergeurs connus sont résolus : pas de proxy générique.
const HOSTER_RE = /(uqload|voe\.|voe-|dood|dsvplay|d0o0d|ds2play|vidzy|vidmoly|filemoon|moonplayer|kerapoxy|ansembed|vidara|smoothpre|trakx\.lol|fembed|sibnet|sendvid|streamtape|mixdrop|upstream\.to|multiup|frembed)/i;
const extractCache = new Map();       // url|referer -> { t, v }
const extractRate = new Map();        // ip -> { n, window }

// === Sonde de résolution côté serveur ===================================
// GET /probe?u=<url>[&r=<referer>]  ->  { ok, heights:[1080,720,…], height, kind }
// Ne renvoie JAMAIS le contenu distant, seulement des nombres. Sert à remplir
// le menu Qualité quand l'hébergeur refuse le CORS au navigateur.
const PROBE_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const PROBE_MAX = 262144, PROBE_TIMEOUT = 4000;
const probeCache = new Map();

function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v.startsWith('::ffff:127.') || v.startsWith('::ffff:10.') || v.startsWith('::ffff:192.168.');
}
async function safeUrl(raw) {
  let u; try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password) return null;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (/^(localhost|.*\.local|.*\.internal|.*\.railway\.internal)$/i.test(host)) return null;
  try {
    const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
    if (!addrs.length || addrs.some(a => privateIp(a.address))) return null;
  } catch { return null; }
  return u;
}
async function readCapped(r) {
  if (!r.body) return Buffer.alloc(0);
  const reader = r.body.getReader(), chunks = []; let n = 0;
  try {
    while (n < PROBE_MAX) { const { done, value } = await reader.read(); if (done) break; chunks.push(Buffer.from(value)); n += value.length; }
  } finally { try { await reader.cancel(); } catch {} }
  return Buffer.concat(chunks).subarray(0, PROBE_MAX);
}
function hlsHeights(text) {
  const out = new Set(); const re = /#EXT-X-STREAM-INF:[^\n]*RESOLUTION=(\d+)x(\d+)/gi; let m;
  while ((m = re.exec(text))) { const h = +m[2]; if (h > 0 && h < 5000) out.add(h); }
  return [...out].sort((a, b) => b - a);
}
function mp4Height(buf) {
  for (let i = 0; i + 8 < buf.length; i++) {
    if (buf[i] !== 0x74 || buf[i + 1] !== 0x6b || buf[i + 2] !== 0x68 || buf[i + 3] !== 0x64) continue;
    const v = buf[i + 4], end = i + 8 + (v === 1 ? 32 : 20) + 8 + 36;
    if (end + 8 > buf.length) continue;
    const w = buf.readUInt32BE(end) / 65536, h = buf.readUInt32BE(end + 4) / 65536;
    if (h > 0 && h < 10000 && w > 0) return Math.round(h);
  }
  return undefined;
}
// Un seul aller-retour, avec le jeu d'en-têtes fourni. Renvoie {done, out} ou {done:false, status}.
async function probeOnce(raw, headersBase) {
  let cur = await safeUrl(raw); if (!cur) return { done: true, out: { ok: false, error: 'url_refusee' } };
  for (let hop = 0; hop < 4; hop++) {
    const isMp4 = /\.mp4(\?|#|$)/i.test(cur.pathname + cur.search);
    const r = await fetch(cur, { headers: isMp4 ? { ...headersBase, Range: `bytes=0-${PROBE_MAX - 1}` } : headersBase, redirect: 'manual', signal: AbortSignal.timeout(PROBE_TIMEOUT) });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
      const nx = await safeUrl(new URL(r.headers.get('location'), cur).toString()); if (!nx) return { done: true, out: { ok: false, error: 'redirection_refusee' } };
      cur = nx; continue;
    }
    if (!r.ok && r.status !== 206) return { done: false, status: r.status };
    const buf = await readCapped(r);
    const head = buf.subarray(0, 64).toString('latin1');
    if (head.includes('#EXTM3U')) {
      const text = buf.toString('utf8'); const heights = hlsHeights(text);
      if (heights.length) return { done: true, out: { ok: true, kind: 'master', heights, height: heights[0] } };
      return { done: true, out: { ok: /#EXTINF/.test(text), kind: 'media' } };
    }
    const h = mp4Height(buf);
    return { done: true, out: h ? { ok: true, kind: 'mp4', height: h, heights: [h] } : { ok: true, kind: 'unknown' } };
  }
  return { done: true, out: { ok: false, error: 'trop_de_redirections' } };
}
async function runProbe(raw, referer) {
  const base = { 'User-Agent': PROBE_UA, Accept: '*/*' };
  const withRef = { ...base };
  if (referer && /^https?:\/\//i.test(referer) && referer.length < 300) {
    withRef.Referer = referer;
    try { withRef.Origin = new URL(referer).origin; } catch {}
  }
  const first = await probeOnce(raw, withRef);
  if (first.done) return first.out;
  // 401/403 avec Referer : certains CDN refusent un Referer étranger. On réessaie sans.
  if ((first.status === 401 || first.status === 403) && withRef.Referer) {
    const retry = await probeOnce(raw, base);
    if (retry.done) return retry.out;
    return { ok: false, status: retry.status };
  }
  return { ok: false, status: first.status };
}
async function handleProbe(req, res) {
  const q = new URL(req.url, 'http://x').searchParams;
  const u = q.get('u') || '', r = q.get('r') || '';
  if (!u || u.length > 2000) return send(res, 400, JSON.stringify({ ok: false, error: 'u requis' }), { 'Content-Type': 'application/json' });
  const key = u + '|' + r, hit = probeCache.get(key);
  let out;
  if (hit && Date.now() - hit.t < 10 * 60e3) out = hit.v;
  else {
    try { out = await runProbe(u, r); } catch (e) { out = { ok: false, error: String(e && e.name === 'TimeoutError' ? 'delai' : 'erreur') }; }
    probeCache.set(key, { t: Date.now(), v: out });
    if (probeCache.size > 500) probeCache.delete(probeCache.keys().next().value);
  }
  send(res, 200, JSON.stringify(out), { 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=600' });
}

// GET /extract?url=<embed hébergeur>[&label=Uqload][&referer=...]
// -> { ok, direct, url, type:'hls'|'mp4', hoster, referer? }
// Délègue au résolveur Onyx (/resolve/one) : Uqload, Voe, Dood, Vidzy, Filemoon,
// Ansembed, Vidara, Smoothpre… Anti-abus : domaine d'hébergeur obligatoire,
// 20 req/min/IP, cache 5 min. Réponse 503 tant que ONYX_UPSTREAM manque.
async function handleExtract(req, res) {
  const cors = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'private, max-age=300' };
  if (!ONYX_UPSTREAM || !ONYX_RESOLVE_KEY) {
    return send(res, 503, JSON.stringify({ ok: false, error: 'extracteur_non_configure' }), cors);
  }
  const q = new URL(req.url, 'http://x').searchParams;
  const u = q.get('url') || '', label = (q.get('label') || '').slice(0, 60), referer = q.get('referer') || '';
  if (!u || u.length > 2000) return send(res, 400, JSON.stringify({ ok: false, error: 'url requise' }), cors);
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || '?';
  const now = Date.now();
  const rl = extractRate.get(ip);
  if (!rl || now - rl.window > 60e3) extractRate.set(ip, { n: 1, window: now });
  else if (++rl.n > 20) return send(res, 429, JSON.stringify({ ok: false, error: 'trop de requêtes' }), cors);
  if (!HOSTER_RE.test(u)) return send(res, 400, JSON.stringify({ ok: false, error: 'hébergeur non géré' }), cors);
  const target = await safeUrl(u);
  if (!target) return send(res, 400, JSON.stringify({ ok: false, error: 'url refusée' }), cors);
  const key = u + '|' + referer, hit = extractCache.get(key);
  let out;
  if (hit && now - hit.t < 5 * 60e3) out = hit.v;
  else {
    try {
      const ps = new URLSearchParams({ url: u, full: '1' });
      if (label) ps.set('label', label);
      if (referer && /^https?:\/\//i.test(referer) && referer.length < 300) ps.set('referer', referer);
      const r = await fetch(`${ONYX_UPSTREAM}/resolve/one?${ps.toString()}`, {
        headers: { 'x-api-key': ONYX_RESOLVE_KEY },
        signal: AbortSignal.timeout(30000),
      });
      const j = await r.json().catch(() => null);
      const direct = !!(j && j.success && j.url && /^https?:\/\//i.test(j.url) && !/\.html?(?:\?|#|$)/i.test(new URL(j.url).pathname));
      out = direct
        ? { ok: true, direct: true, url: j.url, type: j.type === 'hls' || /\.m3u8/i.test(j.url) ? 'hls' : 'mp4', hoster: j.hoster || label || '', referer: j.referer || undefined }
        : { ok: false, error: (j && j.error) || 'aucun flux direct', steps: j && j.steps };
    } catch (e) {
      out = { ok: false, error: String(e && e.name === 'TimeoutError' ? 'délai résolveur' : 'erreur résolveur') };
    }
    extractCache.set(key, { t: now, v: out });
    if (extractCache.size > 400) extractCache.delete(extractCache.keys().next().value);
  }
  send(res, 200, JSON.stringify(out), cors);
}
// =======================================================================

const startedAt = Date.now();

http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });

  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
  catch { return send(res, 400, 'Bad request'); }

  if (pathname === '/health' || pathname === '/ready') {
    return send(res, 200, JSON.stringify({
      status: 'ok',
      uptime_s: Math.round((Date.now() - startedAt) / 1000),
      bff: Boolean(API_UPSTREAM && API_KEY),
      probe: true,
      extract: Boolean(ONYX_UPSTREAM && ONYX_RESOLVE_KEY),
    }), { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  }

  if (pathname === '/probe') return void handleProbe(req, res);
  if (pathname === '/extract') return void handleExtract(req, res);
  if (pathname === '/api' || pathname.startsWith('/api/')) return proxyApi(req, res, req.url);
  if (pathname === '/pfp' || pathname.startsWith('/pfp/')) return void proxyPfp(res, pathname.slice('/pfp'.length) || '/catalog.json');

  // Anti traversée de répertoire : le chemin résolu doit rester sous dist/
  const file = path.normalize(path.join(ROOT, pathname));
  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) return send(res, 403, 'Forbidden');

  fs.stat(file, (err, st) => {
    if (!err && st.isFile()) return serveFile(req, res, file);
    // Un fichier avec extension absent = vrai 404 (évite de renvoyer index.html pour un .js manquant)
    if (path.extname(pathname)) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
    // Route SPA (react-router) : on sert index.html
    serveFile(req, res, INDEX);
  });
}).listen(PORT, () => console.log(`[server] PWA servie sur le port ${PORT} · BFF ${API_UPSTREAM && API_KEY ? 'actif' : 'désactivé'} · /probe actif`));
