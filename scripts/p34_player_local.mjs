/**
 * Phase 3.4 — serveur LOCAL du lecteur avec les changements Bloc F
 * (repos/player-netfly/public) pour l'E2E avant déploiement du player.
 * Même principe que p33_player_mirror.mjs mais sert les fichiers LOCAUX du
 * clone Player-netfly (pas la prod) — le flux vidéo reste 100 % réel via /vstream.
 * config.js est réécrit : PARENT_ORIGINS autorise l'origine PWA de test.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'player-netfly', 'public');
const PORT = Number(process.env.LOCAL_PLAYER_PORT || 8391);
const PARENT_ORIGIN = process.env.PARENT_ORIGIN || 'http://127.0.0.1:8321';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2',
};

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  let p = decodeURIComponent(u.pathname);
  if (p === '/') {
    // Injection EMBARQUE équivalente au server.js du player (renderIndex embed
    // = true) : classe nf-embed, CSS + scripts d'intégration, quality + dvr
    // après hls.js, referer dans <head>. Sans ça la page brute ne démarre pas
    // le mode lecteur intégré (constat E2E : iframe ouverte, aucun fetch média).
    let html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
    const tail = '<script src="/netfly-embed.js" defer></script>\n<script src="/netfly-embed-ui.js" defer></script>\n<script src="/netfly-embed-error.js" defer></script>\n<script src="/netfly-subs.js" defer></script>\n<script src="/netfly-subs-style.js" defer></script>\n<script src="/netfly-prefs-subs.js" defer></script>\n<script src="/netfly-skip.js" defer></script>\n<script src="/netfly-prefs.js" defer></script>\n<script src="/netfly-media-tracks.js" defer></script>\n<script src="/netfly-local-media.js" defer></script>\n<script src="/netfly-hls-audio.js" defer></script>\n<script src="/netfly-ux.js" defer></script>\n<script src="/netfly-relay.js" defer></script>';
    html = html.includes('</body>') ? html.replace('</body>', tail + '\n</body>') : html + tail;
    html = html.replace(/(<script[^>]+hls\.js[^>]*><\/script>)/i, '$1\n<script src="/netfly-quality.js"></script>\n<script src="/netfly-live-dvr.js"></script>');
    let head = ['<script src="/netfly-referer.js"></script>'];
    html = html.replace(/<html([^>]*)>/i, (m, attrs) => /class=/i.test(attrs)
      ? m.replace(/class=(["'])/i, 'class=$1nf-embed ')
      : `<html${attrs} class="nf-embed">`);
    head = ['<link rel="stylesheet" href="/netfly-embed.css">', '<link rel="stylesheet" href="/netfly-embed-error.css">', '<link rel="stylesheet" href="/netfly-subs.css">', '<link rel="stylesheet" href="/netfly-skip.css">', ...head];
    html = html.replace(/<head>/i, '<head>\n' + head.join('\n'));
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Access-Control-Allow-Origin': '*' });
    return res.end(html);
  }
  p = p.split('?')[0];
  // Synthèse équivalente au server.js du player : la config locale autorise
  // l'origine PWA de test comme parent embed (config.js n'existe pas comme
  // fichier statique — il est généré par le serveur player en prod).
  if (p === '/config.js') {
    const cfg = { PARENT_ORIGINS: [PARENT_ORIGIN] };
    res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-store' });
    return res.end('window.NETFLY_CONFIG=' + JSON.stringify(cfg) + ';');
  }
  const file = path.join(PUB, p);
  if (!file.startsWith(PUB) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    return void (res.writeHead(404), res.end('not found'));
  }
  let buf = fs.readFileSync(file);
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(p)] || 'application/octet-stream',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store',
  });
  res.end(buf);
});

server.listen(PORT, () => console.log(`[p34-player] lecteur LOCAL (Bloc F) sur 127.0.0.1:${PORT} · parent=${PARENT_ORIGIN}`));
