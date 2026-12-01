// Serveur statique de production pour la PWA (Railway).
// Remplace `npx -y serve -s dist`, qui téléchargeait un paquet npm à CHAQUE démarrage de conteneur.
// Aucune dépendance : uniquement des modules Node intégrés, donc rien à installer et rien à auditer.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const PORT = Number(process.env.PORT) || 3000;
const INDEX = path.join(ROOT, 'index.html');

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

const startedAt = Date.now();

http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });

  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
  catch { return send(res, 400, 'Bad request'); }

  if (pathname === '/health' || pathname === '/ready') {
    return send(res, 200, JSON.stringify({ status: 'ok', uptime_s: Math.round((Date.now() - startedAt) / 1000) }),
      { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  }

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
}).listen(PORT, () => console.log(`[server] PWA servie sur le port ${PORT}`));
