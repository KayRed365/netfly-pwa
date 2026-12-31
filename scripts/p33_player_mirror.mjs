/**
 * Phase 3.3 — miroir LOCAL du lecteur Netfly pour E2E.
 * Le lecteur de prod pose CSP frame-ancestors='self' + origine PWA de prod :
 * impossible de le frammer depuis http://127.0.0.1 (blocage navigateur, PAS un
 * bug Netfly). Ce miroir télécharge les actifs RÉELS du lecteur (page HTML,
 * JS, CSS, config) et les re-sert en local SANS frame-ancestors — le flux
 * vidéo reste 100 % réel (il passe par notre BFF /vstream → Northlive).
 * La preuve de référence reste l'E2E sur la prod (origine autorisée).
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import vm from 'node:vm';

const PLAYER = 'https://netfly-player.netflyapp.workers.dev';
const PORT = Number(process.env.MIRROR_PORT || 8390);
const cache = new Map();

async function fetchAsset(p) {
  if (cache.has(p)) return cache.get(p);
  const r = await fetch(`${PLAYER}${p}`, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0.0.0 Safari/537.36' } });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${p}`);
  const buf = Buffer.from(await r.arrayBuffer());
  const ct = r.headers.get('content-type') || 'application/octet-stream';
  cache.set(p, { buf, ct });
  return { buf, ct };
}

// La page HTML référence des assets listés après le <script defer> :
// on télécharge aussi les scripts découverts dans le HTML.
function discoverAssets(html) {
  const out = new Set();
  for (const m of html.matchAll(/(?:src|href)="(\/[^"]+)"/g)) out.add(m[1]);
  for (const m of html.matchAll(/['"](\/netfly-[a-z-]+\.(?:js|css))['"]/g)) out.add(m[1]);
  return [...out].filter((p) => !/\.(png|jpg|webp|ico|svg)$/i.test(p));
}

const seen = new Set();
async function warm() {
  // Les query params d'embed changent la page servie (le player complet n'est
  // renvoyé qu'avec embed=player) : chauffer AVEC ces paramètres.
  const { buf } = await fetchAsset('/player?embed=player&kind=live&src=');
  const html = buf.toString('utf8');
  for (const p of discoverAssets(html)) {
    if (seen.has(p)) continue;
    seen.add(p);
    try { await fetchAsset(p); } catch (e) { console.log('[mirror] ignoré', p, String(e.message).slice(0, 50)); }
  }
  console.log(`[mirror] ${cache.size} actifs du lecteur en cache`);
}

const server = http.createServer(async (req, res) => {
  let p = (req.url || '/').split('?')[0];
  if (p === '/') p = '/'; // la page HTML garde ses query params utiles
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/config.js') {
      // Réécrit PARENT_ORIGINS pour autoriser l'origine PWA de test locale.
      const { buf } = await fetchAsset('/config.js');
      const js = buf.toString('utf8').replace(
        /\"PARENT_ORIGINS\":\[[^\]]*\]/,
        '\"PARENT_ORIGINS\":[\"http://127.0.0.1:8321\"]',
      );
      res.writeHead(200, { 'Content-Type': 'application/javascript' });
      return res.end(js);
    }
    const { buf, ct } = await fetchAsset(url.pathname);
    res.writeHead(200, { 'Content-Type': ct, 'Cache-Control': 'no-store' });
    return res.end(buf);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('not found');
  }
});

await warm();
// Re-chauffe toutes les 60 s (actifs du lecteur susceptibles d'évoluer).
setInterval(() => warm().catch(() => undefined), 60_000);
server.listen(PORT, '127.0.0.1', () => console.log(`[mirror] lecteur local sur http://127.0.0.1:${PORT}`));
