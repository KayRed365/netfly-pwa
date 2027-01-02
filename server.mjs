// Serveur statique de production pour la PWA (Railway).
// Remplace `npx -y serve -s dist`, qui téléchargeait un paquet npm à CHAQUE démarrage de conteneur.
// Aucune dépendance : uniquement des modules Node intégrés, donc rien à installer et rien à auditer.
import http from 'node:http';
// P5.9 (fix déploiement, 27/12) : `fs` était UTILISÉ partout (fs.existsSync(INDEX)
// au boot, fs.readFileSync du cache plugins P57, purge disque…) mais JAMAIS
// importé — chaque build Railway depuis la 5.7 crashait au boot
// (ReferenceError: fs is not defined) et Railway restait sur un vieux build.
// Cause racine du « les fixes n'arrivent jamais en prod ».
import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns/promises';
import net from 'node:net';
import zlib from 'node:zlib';
import { Readable } from 'node:stream';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
// Bloc 3 + 4.4 (mission 24/12) — canonisation/dédup + classement pays/catégorie
// : module partagé avec les tests vitest (lib/live-canon.mjs).
import { nlCanonName, nlCanonKey, nlQualityOf, nlServerLetter, nlCountryOf, nlCategoryOf, liveCategoryLabel, teamsMatchTitle, teamNamesOf } from './lib/live-canon.mjs';
// Phase 5.1 (P0-3) — chien de garde HORS-THREAD (worker_threads) : son timer
// tire même quand la boucle principale est gelée — un gel muet ne peut plus
// durer des heures (gels réels 24/12 19:17→21:36 et 25/12 03:30).
import { startWatchdog, noteJob } from './watchdog.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const PORT = Number(process.env.PORT) || 3000;
const INDEX = path.join(ROOT, 'index.html');

// Phase 4 (Bloc 1) — CHIEN DE GARDE d'évent-boucle (crash-only). Deux gels
// complets du process ont été constatés en PRODUCTION (24/12 ~19:17 → 21:36
// et 25/12 ~03:30) : conteneur resté « SUCCESS » mais plus AUCUNE sortie ni
// réponse — reproduit sur le code Phase 3.5 comme sur la Phase 4, la cause
// profonde (blocage silencieux) reste à identifier. Défense assumée et bornée
// : si la boucle d'événements ne bat plus pendant 20 s, on quitte avec un
// code non nul — Railway redémarre le déploiement (liveness retries) au lieu
// de laisser l'app gelée des heures. Un redémarrage coûte quelques secondes
// de préchauffage ; un gel permanent coûte une indisponibilité totale.
// Phase 5.1 (P0-3) — le watchdog vit dans un worker_threads (voir watchdog.mjs) :
// le thread principal gelé ne peut plus empêcher la détection. En cas de gel,
// le worker écrit l'état (gel cumulé + dernier job) puis process.exit(1) —
// Railway redémarre automatiquement le déploiement.
// Phase 5.2 (P0-1) — grâce au boot 60 s (le préchauffage EPG+catalogue+sondes
// ne doit plus déclencher un kill dès la première minute), seuil 45 s (le
// budget sondes hot-events = 30 s rendait le seuil de 20 s trop juste) et
// CAP de kills : en prod 25/12, un gel récurrent toutes les 2-8 min a tué le
// process 7 fois en ~2 h jusqu'à l'abandon de Railway (CRASHED = « service
// non disponible »). Au-delà de 3 kills, le watchdog se désarme et l'app reste
// servie en mode dégradé surveillé (exposé par /health et /status).
const watchdog = startWatchdog({ timeoutMs: 45_000, bootGraceMs: 60_000, maxKills: 3 });
console.log(`[watchdog] hors-thread armé — mode ${watchdog.mode}, tick ${watchdog.interval_ms} ms, exit après ${watchdog.timeout_ms / 1000} s muette${watchdog.freezes ? ` · ${watchdog.freezes} gel(s) cumulé(s)` : ''}`);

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

// Phase 4 (Bloc 1) — fetch amont BORNÉ : l'abort ne porte que sur l'ENTÊTE de
// réponse (time-to-first-byte). Deux leçons du projet combinées :
//  - la panne /health du 24/12 (2 h 20 d'indisponibilité) venait d'un fetch
//    amont resté pendante SANS signal — classe de bug éliminée ici pour les
//    deux proxies (/api, /pfp) ;
//  - AbortSignal.timeout() GLOBAL aurait tué aussi le CORPS (leçon Bloc F
//    Phase 3.4 : un gros JSON/VTT lent était avorté en pleine lecture).
// Après réception des entêtes le corps coule librement, borné par les
// timeouts socket d'undici (300 s) et par la déconnexion du client.
function fetchUpstreamBounded(url, init = {}, ttfbMs = 20_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('ttfb_timeout')), ttfbMs);
  const promise = fetch(url, { ...init, signal: controller.signal })
    .finally(() => clearTimeout(timer));
  return { promise, controller };
}

async function proxyPfp(res, subPath) {
  const cors = { 'Access-Control-Allow-Origin': '*' };
  if (!PFP_PATH_RE.test(subPath)) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain', ...cors });
  // Redirect to the public R2 object. Render must not relay avatar/logo bytes.
  res.writeHead(302, {
    Location: PFP_UPSTREAM + subPath,
    'Cache-Control': subPath.endsWith('.json') ? 'public, max-age=1800' : 'public, max-age=604800, immutable',
    ...cors,
  });
  return res.end();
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

// P57 P2-2 (26/12) — COMPRESSION GZIP des grosses réponses. Mesuré prod 26/12 :
// /api/v2/live/channels = 2,64 Mo NON compressés (2 387 chaînes) — sur 4G réelle
// c'est 5-10 s de téléchargement à CHAQUE boot de Live TV. Désormais toute
// réponse > 8 Ko dont le client accepte gzip est servie compressée
// (~400-600 Ko mesuré local sur ce payload), cache CPU 20 entrées.
const gzipCache = new Map(); // clé -> Buffer compressé
function send(res, status, body, headers = {}) {
  try {
    const ae = String(req2ae(res) || '');
    if (status === 200 && body && Buffer.byteLength(body) > 8192 && /\bgzip\b/.test(ae)) {
      const ck = res.req?.url || String(headers['Content-Type'] || '');
      const hit = gzipCache.get(ck);
      if (hit && hit.src === body) {
        res.writeHead(status, { ...SECURITY_HEADERS, ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
        return res.end(hit.buf);
      }
      const buf = zlib.gzipSync(body, { level: 6 });
      if (gzipCache.size > 20) gzipCache.delete(gzipCache.keys().next().value);
      gzipCache.set(ck, { src: body, buf });
      res.writeHead(status, { ...SECURITY_HEADERS, ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
      return res.end(buf);
    }
  } catch { /* compression indisponible : réponse brute */ }
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}
/** lit l'en-tête Accept-Encoding depuis l'objet res (pas toujours req dispo). */
function req2ae(res) {
  try { return res.req?.headers?.['accept-encoding']; } catch { return ''; }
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
    // Phase 4 (Bloc 1) — entête amont plafonnée (TTFB) : jamais de requête
    // cliente pendante indéfiniment sur un amont endormi/bloqué.
    // Phase 5.2 (P0-3) — budgets PAR ROUTE : en prod 25/12, /v2/play/<jeton>
    // (extraction Onyx FROIDE de l'épisode : frembed.blog parcouru + cascade
    // extracteurs) répondait en 30-90 s pendant que le proxy BFF coupait à
    // 25 s → 502 ttfb_timeout → « aucun flux ne marche » (Gravity Falls S1E1)
    // pendant que Vikings (cache amont chaud) marchait. Mesuré réel local :
    // /v2/play amont = 200 en 1,4 s (cache chaud) vs >25 s (froid).
    //   /v2/play/…            → 90 s (extraction Onyx froide, sonde 25/12)
    //   /v2/title/…           → 45 s (find_refs Onyx _POOL 25-30 s + FS 25 s)
    //   défaut (catalogues)   → 25 s (inchangé — non-régression)
    const ttfbBudget = upstreamPath.startsWith('/v2/play/') ? 90_000
      : upstreamPath.startsWith('/v2/title/') ? 45_000
      : 25_000;
    const { promise: upstreamP, controller } = fetchUpstreamBounded(target, {
      method: req.method,
      headers: {
        ...(API_KEY ? { 'X-API-Key': API_KEY } : {}),
        'User-Agent': req.headers['user-agent'] || 'netfly-pwa',
        'Accept': req.headers['accept'] || '*/*',
        'Accept-Language': req.headers['accept-language'] || 'fr',
        ...(upstreamPath.startsWith('/v2/live/stream/') ? { 'Cache-Control': 'no-cache' } : {}),
      },
      redirect: 'follow',
    }, ttfbBudget);
    // Le client parti en cours de stream libère immédiatement le fetch amont
    // (plus de sockets amont accumulées derrière un utilisateur pressé).
    res.on('close', () => { if (!res.writableEnded) controller.abort(new Error('client_gone')); });
    const upstream = await upstreamP;
    const outHeaders = {
      ...SECURITY_HEADERS,
      'Cache-Control': upstreamPath.startsWith('/v2/live/stream/')
        ? 'no-store'
        : (upstream.headers.get('cache-control') || 'no-store'),
    };
    // BUG 2 (QA 2026-12) : les sous-titres VTT sont chargés par le lecteur
    // Netfly (domaine netfly-player-…) en mode CORS anonyme via <track src>.
    // Sans cet en-tête, le fetch cross-origin du VTT était bloqué et les cues
    // n'arrivaient jamais — sous-titres invisibles même après sélection.
    if (/^\/v2\/subtitles\/content\//.test(upstreamPath)) {
      outHeaders['Access-Control-Allow-Origin'] = '*';
    }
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

// === Barrière Jeunesse v2 (Phase 3.3 — QA 2026-12) =====================
// L'API v2 applique sa barrière certifications quand kids=1&max_age=N est
// passé (echo « kids: true »), mais son fail-closed (classification inconnue
// = 18) rendait la recherche quasi vide sur les profils 12/14 : les titres
// sans classification IMDb disparaissaient tous, et une série TV-Y7 comme
// Gravity Falls était rejetée à cause d'un code étranger exotique.
//
// La passerelle applique SA barrière en UNION avec celle de l'API :
//  1. réponse API AVEC kids (titres certifiés ≤ N) — conservée telle quelle ;
//  2. réponse API SANS kids, filtrée par le REPLI GENRES (titres sans
//     classification) :
//       - Animation / Famille / Jeunesse → 0 (visible dès 12 ans) ;
//       - Horreur / Thriller / Crime / Guerre / Érotique → 18 (bloqué) ;
//       - sinon → 16 (visible dès 16 ans, bloqué en 12/14) ;
//  3. fusion dédupliquée dans l'ordre de pertinence de la liste complète.
// L'union ne peut qu'AJOUTER des titres à la réponse de l'API (jamais en
// retirer) : les décisions par certifications restent la base. Le contrôle
// strict par certifications reste appliqué sur la fiche (garde client + PIN).
const KIDS_GATE_PATHS = /^\/v2\/(?:search|trending|charts)$/;
const KID_GENRES_RE = /(animation|famille|family|jeunesse|kids?|enfants|dessin|court[- ]métrage|puppet|marionnette)/i;
const ADULT_GENRES_RE = /(horreur|horror|épouvante|epouvante|thriller|crime|policier|guerre|war|érotique|erotique|erotic|pornographi)/i;
const gateCache = new Map(); // clé|N -> { t, v }

function genreAge(item) {
  const g = Array.isArray(item && item.genres) ? item.genres.join('|') : '';
  if (!g) return 18; // sans aucun genre : fail-closed (dernier recours)
  if (KID_GENRES_RE.test(g)) return 0;
  if (ADULT_GENRES_RE.test(g)) return 18;
  return 16;
}

// === BUG 3 (QA réelle 2026-12-15) : le repli GENRES ne doit jamais réadmettre
// un titre que la barrière certifications vient d'écarter (Wildwood US:PG-13,
// Black Clover US:TV-14 sur un profil 12 ans, réadmis par genre Animation).
// Décision finale = marché PRIMAIRE US->FR (miroir exact de age-rating.ts) :
// un candidat du repli dont la classification primaire dépasse max_age est
// retiré ; le repli ne sauve que les titres SANS classification exploitable.
// QA 2026-12-17 : PG et TV-PG valent 13 comme dans age-rating.ts, kids_gate.py
// (API) et l'audit E2E — les valeurs 10 d'ici réadmettaient via l'union BFF des
// titres US:TV-PG (Planète Terre, Cosmos, Batman TAS…) que l'API bloque à 12.
const CERT_LABELS = {
  G: 0, U: 0, TP: 0, ALL: 0, AL: 0, A: 0, L: 0, T: 0, TE: 0, AA: 0,
  TOUSPUBLICS: 0, TOUTPUBLICS: 0,
  PG: 13, M: 12, MA: 15, 'M/12': 12,
  'PG-13': 13, 'TV-Y': 0, 'TV-G': 0, 'TV-Y7': 7, 'TV-Y7-FV': 7, 'TV-PG': 13, 'TV-14': 14,
  R: 17, 'TV-MA': 18, 'NC-17': 18, // CHANTIER 2 : X/XXX ignorés (parité kids_gate.py)
  '12A': 12, '15A': 15, '16+': 16, '18+': 18,
};
const CERT_MARKET_ORDER = ['US', 'FR', 'GB', 'CA', 'AU', 'BR', 'DE'];
// CHANTIER 2 : « 18+ » sort des codes adultes — suffixe générique porté par
// des codes exotiques (RU:18+ sur My Little Pony qui porte AUSSI RU:0+,
// TR:18+ sur Lightyear US:PG). Miroir kids_gate.py / age-rating.ts.
const CERT_ADULT_CODES = new Set(['TV-MA', 'NC-17', 'X', 'XXX', 'AO', 'R18', 'MA15+']);
const certAgeCache = new Map(); // id -> { t, age|null }

function certRatingAge(rating) {
  if (rating in CERT_LABELS) return CERT_LABELS[rating];
  const digits = rating.replace(/[^0-9]/g, '');
  if (!digits) return null;
  const n = parseInt(digits, 10);
  return Number.isFinite(n) ? n : null;
}

function primaryCertAge(certs) {
  if (!Array.isArray(certs) || !certs.length) return null;
  const byCountry = new Map();
  let adultProof = 0;
  for (const raw of certs) {
    const s = String(raw || '').toUpperCase().trim();
    const i = s.indexOf(':');
    const country = i >= 0 ? s.slice(0, i).trim() : '';
    const rating = (i >= 0 ? s.slice(i + 1) : s).replace(/\s+/g, '');
    if (!rating) continue;
    let age = certRatingAge(rating);
    if (rating === 'R' && country !== 'US' && country !== 'GB') age = null;
    if (age === null || age < 0 || age > 21) continue;
    if (CERT_ADULT_CODES.has(rating)) adultProof = Math.max(adultProof, age);
    const known = byCountry.get(country);
    if (known === undefined || age > known) byCountry.set(country, age);
  }
  for (const country of CERT_MARKET_ORDER) {
    const base = byCountry.get(country);
    if (base !== undefined) return Math.max(base, adultProof);
  }
  let max = 0;
  for (const a of byCountry.values()) max = Math.max(max, a);
  return max > 0 ? Math.max(max, adultProof) : null;
}

/** Âge du marché primaire d'un titre (cache 1 h). null = inconnu/échec. */
async function certInfoOf(id) {
  const key = String(id || '');
  if (!key) return null;
  const hit = certAgeCache.get(key);
  if (hit && Date.now() - hit.t < 3600e3) return hit.info;
  let info = null;
  try {
    const j = await fetchUpstreamJson(`/v2/title/${encodeURIComponent(key)}`, '');
    info = { certs: Array.isArray(j && j.certifications) ? j.certifications : [], genres: Array.isArray(j && j.genres) ? j.genres : [] };
  } catch {
    info = null; // fiche injoignable : la décision genre reste appliquée
  }
  certAgeCache.set(key, { t: Date.now(), info });
  if (certAgeCache.size > 4000) certAgeCache.delete(certAgeCache.keys().next().value);
  return info;
}

// === MISSION P1 (QA 2026-12-18) : verdict ENFANT, miroir exact de
// kid_title_age (API modules/kids_gate.py) et kidTitleAge (PWA age-rating.ts).
// Avant, la re-vérification des candidats du repli genres rejetait ici des
// dessins animés légitimes : Toy Story 5 (US:PG + Animation, PG=13), Phineas
// and Ferb (TV-G/TV-Y7/TV-PG mélangés) — visibles côté API (règle POOL) mais
// retirés de la recherche par l'union BFF. Règle : autorisé si UNE SEULE de
// ces conditions suffit : (a) genre Animation/Family ET codes du marché
// primaire tous <= PG (aucun code au-dessus du plafond) ; code adulte univoque
// et code numérique US >= 14 (TV-14, Black Clover) restent bloqués.
const KID_BASE_US = { G: 0, 'TV-Y': 0, 'TV-G': 0, 'TV-Y7': 7, 'TV-Y7-FV': 7 };
const KID_PG_US = new Set(['PG', 'TV-PG']);
const KID_TOO_OLD_US = new Set(['PG-13', 'TV-14', 'R', 'NC-17', 'X', 'AO', 'TV-MA', 'MA15+', '18+']);

function kidCertAge(certs, kidGenre) {
  const list = Array.isArray(certs) ? certs.map(String) : [];
  // 1. code adulte univoque : aucune clémence.
  for (const raw of list) {
    const rating = (String(raw).split(':').pop() || '').toUpperCase().trim();
    if (CERT_ADULT_CODES.has(rating)) return 18;
  }
  const us = new Set();
  for (const raw of list) {
    const s = String(raw).toUpperCase().trim();
    const i = s.indexOf(':');
    if (i >= 0 && s.slice(0, i).trim() === 'US' && s.slice(i + 1).trim()) us.add(s.slice(i + 1).trim());
  }
  if (us.size) {
    for (const r of us) {
      if (KID_TOO_OLD_US.has(r)) return 18;
      const digits = r.replace(/[^0-9]/g, '');
      if (digits && parseInt(digits, 10) >= 14) return 18;
    }
    const base = Object.entries(KID_BASE_US).filter(([code]) => us.has(code)).map(([, a]) => a);
    if (base.length) return Math.max(...base);
    if ([...us].some((r) => KID_PG_US.has(r))) return kidGenre ? 7 : 13;
  }
  if (list.length) {
    const strict = primaryCertAge(list);
    if (strict !== null && strict !== 18) return strict;
  }
  return null; // inconnu : la décision du repli genres reste appliquée
}

async function fetchUpstreamJson(upstreamPath, qs) {
  const r = await fetch(API_UPSTREAM + upstreamPath + qs, {
    headers: {
      ...(API_KEY ? { 'X-API-Key': API_KEY } : {}),
      'User-Agent': 'netfly-pwa',
      'Accept': 'application/json',
      'Accept-Language': 'fr',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(25_000),
  });
  if (!r.ok) throw new Error(`upstream ${r.status}`);
  return await r.json();
}

async function handleKidsGate(req, res, upstreamPath, qs, originalUrl) {
  const params = new URLSearchParams(qs.startsWith('?') ? qs.slice(1) : qs);
  const maxAge = Number(params.get('max_age'));
  if (params.get('kids') !== '1' || !Number.isFinite(maxAge) || maxAge >= 18) {
    return proxyApi(req, res, originalUrl); // profil non restreint : proxy simple
  }
  const base = new URLSearchParams(params);
  base.delete('kids');
  base.delete('max_age');
  const withKids = new URLSearchParams(base);
  withKids.set('kids', '1');
  withKids.set('max_age', String(maxAge));
  // CHANTIER 2 (QA 2026-12-17) : « Les mieux notés » d'un profil restreint
  // (top_movies / top_series) ne passe PAS par l'union : la réponse de l'API
  // (kid_top_chart <= 12 : pool Enfant certifié trié par note, documentaires
  // exclus ; 13-16 : classement général à barrière stricte) fait foi. L'union
  // y réadmettait les documentaires TV-G (Planet Earth II, Blue Planet II)
  // via le repli genre « Famille » — exactement le leak mission.
  const chartName = (params.get('name') || '').toLowerCase();
  const topRatedRow = upstreamPath.includes('/v2/charts') && (chartName === 'top_movies' || chartName === 'top_series');
  if (topRatedRow) {
    return proxyApi(req, res, originalUrl);
  }
  const cacheKey = `${upstreamPath}|${maxAge}|${base.toString()}`;
  const hit = gateCache.get(cacheKey);
  if (hit && Date.now() - hit.t < 120e3) {
    return send(res, 200, JSON.stringify(hit.v), { 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=120' });
  }
  // Les deux variantes en parallèle : barrière certifications de l'API
  // (avec kids) et liste complète (pour le repli genres).
  let failure = null;
  const [full, gated] = await Promise.all([
    fetchUpstreamJson(upstreamPath, `?${base.toString()}`).catch((e) => { failure = e; return null; }),
    fetchUpstreamJson(upstreamPath, `?${withKids.toString()}`).catch((e) => { failure = e; return null; }),
  ]);
  const fullItems = Array.isArray(full && full.items) ? full.items : null;
  const gatedVal = gated && Array.isArray(gated.items) ? gated : null;
  let out = null;
  if (gatedVal && fullItems) {
    // Union : la liste complète, restreinte aux titres validés par l'API ou
    // admis par le repli genres — dans l'ordre de pertinence de la liste.
    const inGated = new Set(gatedVal.items.map((x) => String(x && x.id)));
    // BUG 3 : les candidats du repli (rejetés par la barrière certifications)
    // sont re-vérifiés sur leur classification PRIMAIRE US->FR avant réadmission.
    const candidates = fullItems
      .filter((i) => !inGated.has(String(i && i.id)) && genreAge(i) <= maxAge)
      .slice(0, 80);
    const blocked = new Set();
    let ci = 0;
    const runCheck = async () => {
      while (ci < candidates.length) {
        const it = candidates[ci++];
        const info = await certInfoOf(it && it.id);
        if (!info) continue; // fiche injoignable : la décision genre reste appliquée
        const kid = KID_GENRES_RE.test((info.genres || []).join('|'));
        const age = maxAge <= 12 ? kidCertAge(info.certs, kid) : primaryCertAge(info.certs);
        if (age !== null && age > maxAge) blocked.add(String(it && it.id));
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, candidates.length) }, runCheck));
    if (blocked.size) console.log(`[kids-gate] repli genres : ${blocked.size} titre(s) écarté(s) par la classification primaire (> ${maxAge})`);
    const merged = fullItems.filter((i) =>
      inGated.has(String(i && i.id)) || (genreAge(i) <= maxAge && !blocked.has(String(i && i.id)))
    );
    for (const i of gatedVal.items) {
      if (!merged.some((m) => String(m && m.id) === String(i && i.id))) merged.push(i);
    }
    out = { ...gatedVal, items: merged, count: merged.length, kids: true, max_age: maxAge, gate: 'bff-union' };
  } else if (gatedVal) {
    out = gatedVal; // seule l'API a répondu : sa barrière fait foi (echo préservé)
  } else if (fullItems) {
    // L'API n'a pas traité kids (version ancienne) : repli genres appliqué ici.
    const merged = fullItems.filter((i) => genreAge(i) <= maxAge);
    out = { ...full, items: merged, count: merged.length, kids: true, max_age: maxAge, gate: 'bff-genres' };
  } else {
    console.log(`[kids-gate] ${upstreamPath} max_age=${maxAge} → upstream en échec (${String((failure && failure.message) || failure).slice(0, 80)})`);
    return send(res, 502, JSON.stringify({ error: 'upstream_unreachable' }),
      { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  }
  gateCache.set(cacheKey, { t: Date.now(), v: out });
  if (gateCache.size > 200) gateCache.delete(gateCache.keys().next().value);
  console.log(`[kids-gate] ${upstreamPath} max_age=${maxAge} → ${out.count} résultat(s) (gate=${out.gate})`);
  send(res, 200, JSON.stringify(out), { 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=120' });
}

// === Résolution de flux (/extract) =====================================
// Règle d'or QA (2026-12, MISSION FINALE) : LES EXTRACTEURS CLOUDSTREAM JVM
// PARTOUT, L'IFRAME EN DERNIER RECOURS. Le BFF appelle d'abord le résolveur
// JVM (netfly-resolver-jvm sur Railway : 324 extracteurs library-jvm +
// Moviez maison + page-walker P.A.C.K.E.R.), puis Onyx-tv en complément
// (résolution rapide des sources populaires). L'iframe hébergeur n'est
// renvoyée que si TOUTES les chaînes ont échoué.
// Chaque tentative est loggée : [extract] <hébergeur> → tenté extracteur
// '<nom>' → status: success/fail — et la liste attempts[] est renvoyée au
// client pour audit.
const ONYX_UPSTREAM = (process.env.ONYX_UPSTREAM || '').replace(/\/+$/, '');
const ONYX_RESOLVE_KEY = process.env.ONYX_RESOLVE_KEY || '';
// Résolveur JVM CloudStream (324 extracteurs) — LA source principale.
const RESOLVER_JVM_URL = (process.env.RESOLVER_JVM_URL || '').replace(/\/+$/, '');
const RESOLVER_JVM_KEY = process.env.RESOLVER_JVM_KEY || '';
// Domaines d'hébergeurs connus : étendu aux familles couvertes par le registre
// library-jvm + Moviez/Trakx/MultiUp (la résolution garde safeUrl en garde-fou).
// Phase 5.2 (QA 2026-12) : les miroirs Voe tournent leurs domaines en
// permanence (teresapoliticallearn.com, megankiddifference.com,
// johnbeyondnation.com…) sans lien de nom avec le registre — leur empreinte
// stable est le CHEMIN /e/<id> (8-24 alphanumériques), qui rejoint la
// signatureCandidates du résolveur JVM. Un domaine inconnu sur /e/<id> est
// donc éligible à la résolution (le résolveur tranchera, repli iframe sinon).
const HOSTER_RE = /(uqload|voe\.|voe-|voembed|dood|dsvplay|d0o0d|ds2play|vidzy|vidmoly|filemoon|moonplayer|kerapoxy|ansembed|vidara|smoothpre|trakx|fembed|sibnet|sendvid|streamtape|mixdrop|upstream\.to|multiup|frembed|moviez|streamwish|vidoza|supervideo|multimovies|bigwarp|okru|mail\.ru|kokoflix|tokyo_go\.php|\/e\/[a-z0-9]{8,24}(?:\/?$|[\/?#]))/i;
// Familles VidMoly (voembed.net, staticmoly…) + Ansembed + netu.frembed.bond :
// la page embed embarque le flux HLS/MP4 en clair dans le setup jwplayer — le
// repli SCRAPE (ci-dessous) la transforme en flux direct quand les extracteurs
// n'ont pas le domaine.
// CHANTIER 11 (2026-12-18) : preuve réelle — ansembed.net/embed-*.html publie
// le master.m3u8 vmptp en clair (regex SCRAPE_BARE_RE validée sur la page
// réelle) mais les 20 tentatives du résolveur JVM (Vidmoly*/page-walker)
// échouent et Onyx répond « Hoster non supporté » : 0/3 extraites. Le scrape
// direct ne prenait pas ansembed en charge — corrigé, avec sonde #EXTM3U (la
// page est interrogée et le manifeste validé avant d'être renvoyé).
// CHANTIER 17 (2026-12-18) : netu.frembed.bond/e/<id> (les lecteurs internes
// de Frembed) publie AUSSI son manifeste en clair (227 Ko, m3u8 cfglobalcdn
// visible au regex — prouvé curl sur Vikings S1E1 et film 278) ; sans lui la
// moitié des liens Frembed restait en échec total.
// (La définition de SCRAPE_FAMILIES — incluant vidzy — vit près des regex de
// scrape, ligne ~625, avec SCRAPE_VIDZY_SRC_RE.)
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
  // Phase 3.3 (Bloc A) — les hôtes Northlive refusent toute empreinte TLS non
  // navigateur : sonde Node directe = 403 systématique = source marquée morte
  // côté lecteur (saut prévol, jamais d'iframe). La sonde passe donc par le
  // sidecar chrome124 — même chemin que le /vstream qui servira le lecteur.
  try {
    const h = new URL(raw).hostname;
    if (/(^|\.)northlive\.lol$/i.test(h)) {
      const r = await nlMediaFetch(raw, { referer: 'northlive.lol', timeoutMs: 15_000, headers: { Accept: '*/*' } });
      if (!r.ok) return { ok: false, status: r.status };
      const head = Buffer.from(await r.arrayBuffer()).subarray(0, 512).toString('utf8');
      if (!/#EXTM3U/.test(head)) return { ok: false, status: 415 };
      return { ok: true, real: true };
    }
  } catch (e) {
    return { ok: false, status: 0, error: String(e && e.message).slice(0, 60) };
  }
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
// -> { ok, direct, url, type:'hls'|'mp4', hoster, extractor?, attempts?, referer? }
// Chaîne exhaustive (règle QA 2026-12) :
//   1. Résolveur JVM CloudStream (324 extracteurs + Moviez + page-walker) — LA
//      source principale ; TOUS les extracteurs compatibles sont essayés, avec
//      retries de Referer, avant un quelconque repli iframe ;
//   2. Onyx-tv (/resolve/one) en complément ;
//   3. sinon { ok:false } — le client garde l'iframe (dernier recours documenté).
// Anti-abus : domaine d'hébergeur obligatoire, 40 req/min/IP, cache 5 min
// (succès) / 60 s (échecs, pour retenter vite un hébergeur qui revient).
async function resolveViaJvm(u, referer) {
  if (!RESOLVER_JVM_URL) return null;
  const body = { url: u };
  if (referer && /^https?:\/\//i.test(referer) && referer.length < 300) body.referer = referer;
  const r = await fetch(`${RESOLVER_JVM_URL}/extract`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(RESOLVER_JVM_KEY ? { 'x-api-key': RESOLVER_JVM_KEY } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(75_000),
  });
  if (!r.ok) return { ok: false, error: `résolveur JVM HTTP ${r.status}`, chain: 'jvm' };
  return await r.json();
}

async function resolveViaOnyx(u, label, referer) {
  if (!ONYX_UPSTREAM || !ONYX_RESOLVE_KEY) return { ok: false, error: 'onyx_non_configure', chain: 'onyx' };
  const ps = new URLSearchParams({ url: u, full: '1' });
  if (label) ps.set('label', label);
  if (referer && /^https?:\/\//i.test(referer) && referer.length < 300) ps.set('referer', referer);
  const r = await fetch(`${ONYX_UPSTREAM}/resolve/one?${ps.toString()}`, {
    headers: { 'x-api-key': ONYX_RESOLVE_KEY },
    signal: AbortSignal.timeout(30_000),
  });
  const j = await r.json().catch(() => null);
  const direct = !!(j && j.success && j.url && /^https?:\/\//i.test(j.url) && !/\.html?(?:\?|#|$)/i.test(new URL(j.url).pathname));
  return direct
    ? { ok: true, direct: true, url: j.url, type: j.type === 'hls' || /\.m3u8/i.test(j.url) ? 'hls' : 'mp4', hoster: j.hoster || label || '', referer: j.referer || undefined, chain: 'onyx' }
    : { ok: false, error: (j && j.error) || 'aucun flux direct', steps: j && j.steps, chain: 'onyx' };
}

function hosterTag(u) {
  try {
    const h = new URL(u).hostname.replace(/^www\./, '');
    const m = h.match(/([a-z0-9-]+)\.(ac|us|org|co|to|sx|vc|watch|lol|net|com|biz|me|cc|site|cloud|pm|sh|ws|wf|yt|la|so)$/i);
    return (m && m[1]) || h.split('.')[0] || h;
  } catch { return '?'; }
}

// === Repli SCRAPE (MISSION P2, 2026-12-18) ==============================
// Les familles VidMoly (voembed.net…) servent désormais les liens de
// Frembed ; leurs pages embed embarquent le flux HLS/MP4 EN CLAIR dans le
// setup jwplayer (`sources: [{ file: 'https://…/master.m3u8?…' }]`). Le
// résolveur JVM n'a pas encore de domaine voembed : sans ce repli, une
// source parfaitement vivante était renvoyée en iframe externe (compteur
// « 4 sources, 0 directes » sur Black Clover S1E1 — preuve curl du
// 2026-12-18). Ce pass lit la page (UA navigateur, 256 Ko max) et renvoie
// la PREMIÈRE URL directe prouvée. Aucune évaluation de JS : ce n'est pas
// un contournement, c'est l'extraction du manifeste publié par l'hébergeur.
const SCRAPE_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SCRAPE_FILE_RE = /(?:sources|files)\s*:\s*\[\s*\{[^}]{0,600}?file\s*:\s*["']([^"']+\.(?:m3u8|mp4)(?:\?[^"']*)?)["']/i;
const SCRAPE_BARE_RE = /["'](https?:\/\/[^"']{20,}?\.(?:m3u8|mp4)(?:\?[^"']{0,300})?)["']/i;
// CHANTIER 11 (QA 2026-12-18) : les pages vidzy.org ont quitté le setup
// jwplayer pour un script videojs/VHS qui publie le manifeste SIGNÉ en clair :
//   var TOK="…",EXP="…",SRC="https:\/\/v6.vidzy.org\/hls\/<id>\/master.m3u8?s=…&e=…"
// (slashes échappés « \/ »). Le manifeste signé est servi réellement à une IP
// différente de celle du scrape (preuve curl directe sur master.m3u8 :
// #EXTM3U + v_hd/index.m3u8 1440x720) — plus de leurre IP-bound historique.
const SCRAPE_VIDZY_SRC_RE = /[,;]?SRC\s*=\s*"((?:[^"\\]|\\.)+\.(?:m3u8|mp4)(?:\?[^"]*)?)"/i;
const SCRAPE_FAMILIES = /(voembed|vidmoly|staticmoly|imgvm|vmpx\.online|ansembed|frembed\.bond|vidzy)/i;
const scrapeCache = new Map(); // url -> { t, v }

async function scrapeDirect(u, tag) {
  const hit = scrapeCache.get(u);
  if (hit && Date.now() - hit.t < 300e3) return hit.v;
  let out = null;
  try {
    const r = await fetch(u, {
      headers: {
        'User-Agent': SCRAPE_UA,
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
        'Referer': new URL(u).origin + '/',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(15_000),
    });
    if (r.ok) {
      const html = (await r.text()).slice(0, 262_144);
      // CHANTIER 11 : vidzy (script videojs/VHS « var SRC=… ») AVANT les
      // regex génériques — la valeur contient des « \/ » que SCRAPE_BARE_RE
      // ne matche pas.
      let m = html.match(SCRAPE_VIDZY_SRC_RE) || html.match(SCRAPE_FILE_RE) || html.match(SCRAPE_BARE_RE);
      if (m && /^https?:\/\//i.test(m[1].replace(/\\/g, ''))) {
        const url = m[1].replace(/\\/g, '');
        // Le manifeste est-il réellement servi (et pas une 403/404 decoy) ?
        try {
          const probe = await fetch(url, {
            headers: { 'User-Agent': SCRAPE_UA, Referer: new URL(u).origin + '/' },
            redirect: 'follow',
            signal: AbortSignal.timeout(8_000),
          });
          const head = probe.ok ? (await probe.text()).slice(0, 120) : '';
          const isStream = probe.ok && (/#EXTM3U/i.test(head) || probe.headers.get('content-type')?.includes('mpegurl') || /ftyp|moov/i.test(head));
          if (isStream) {
            out = { ok: true, direct: true, url, type: /\.m3u8/i.test(url) || head.includes('#EXTM3U') ? 'hls' : 'mp4', hoster: tag, chain: 'scrape' };
          } else if ((probe.status === 403 || probe.status === 401) && /\.m3u8/i.test(url)) {
            // CHANTIER 17 : CDN lié à l'IP du serveur (cfglobalcdn, certains
            // voe) — la sonde datacenter reçoit 403 mais le manifeste a été
            // publié EXPLICITEMENT par la page hébergeur : on le conserve,
            // l'IP résidentielle de l'utilisateur est généralement acceptée.
            // Prouvé : CI e2e-real décode de vraies frames sur ces familles.
            console.log(`[extract] ${tag} → sonde ${probe.status} (IP-bound), manifeste explicite conservé : ${url.slice(0, 80)}`);
            out = { ok: true, direct: true, url, type: 'hls', hoster: tag, chain: 'scrape-ipbound' };
          }
        } catch { /* sonde lente : on renvoie quand même si l'URL est explicite */
          if (/\.m3u8/i.test(url)) out = { ok: true, direct: true, url, type: 'hls', hoster: tag, chain: 'scrape' };
        }
      }
    }
  } catch { /* page injoignable : repli iframe */ }
  scrapeCache.set(u, { t: Date.now(), v: out });
  if (scrapeCache.size > 300) scrapeCache.delete(scrapeCache.keys().next().value);
  return out;
}

async function handleExtract(req, res) {
  const cors = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'private, max-age=300' };
  if (!RESOLVER_JVM_URL && !(ONYX_UPSTREAM && ONYX_RESOLVE_KEY)) {
    return send(res, 503, JSON.stringify({ ok: false, error: 'extracteur_non_configure' }), cors);
  }
  const q = new URL(req.url, 'http://x').searchParams;
  const u = q.get('url') || '', label = (q.get('label') || '').slice(0, 60), referer = q.get('referer') || '';
  // CHANTIER 4 : contexte de titre (Vikings, Black Clover, …) pour corréler
  // les logs d'audit [extract-attempt] côté serveur.
  const titleCtx = (q.get('title') || '').slice(0, 80);
  if (!u || u.length > 2000) return send(res, 400, JSON.stringify({ ok: false, error: 'url requise' }), cors);
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || '?';
  const now = Date.now();
  const rl = extractRate.get(ip);
  if (!rl || now - rl.window > 60e3) extractRate.set(ip, { n: 1, window: now });
  else if (++rl.n > 40) return send(res, 429, JSON.stringify({ ok: false, error: 'trop de requêtes' }), cors);
  if (!HOSTER_RE.test(u)) return send(res, 400, JSON.stringify({ ok: false, error: 'hébergeur non géré' }), cors);
  const target = await safeUrl(u);
  if (!target) return send(res, 400, JSON.stringify({ ok: false, error: 'url refusée' }), cors);
  const key = u + '|' + referer, hit = extractCache.get(key);
  let out;
  if (hit && now - hit.t < hit.ttlMs) out = hit.v;
  else {
    const tag = label || hosterTag(u);
    // 0. MISSION P2 : scrape DIRECT pour les familles VidMoly (voembed.net…) —
    // la page embed publie le manifeste en clair (setup jwplayer). Lecture
    // directe ~2 s contre ~40 s de tentatives extracteurs inutiles. Pass
    // PRINCIPAL pour ces domaines ; les autres vont à la chaîne JVM → Onyx.
    if (SCRAPE_FAMILIES.test(u) || SCRAPE_FAMILIES.test(tag)) {
      try {
        const scraped = await scrapeDirect(u, tag);
        if (scraped && scraped.ok) {
          console.log(`[extract] ${tag} → tenté scrape jwplayer → status: success type=${scraped.type}`);
          console.log(`[extract-attempt] source=${tag} extractor=page-scrape status=success title=${titleCtx || '?'} type=${scraped.type}`);
          extractCache.set(key, { t: now, v: scraped, ttlMs: 5 * 60e3 });
          return send(res, 200, JSON.stringify(scraped), cors);
        }
        console.log(`[extract-attempt] source=${tag} extractor=page-scrape status=fail title=${titleCtx || '?'}`);
      } catch { /* scrape indisponible : chaînes normales */ }
    }
    // 1. Résolveur JVM CloudStream — source principale.
    let jvm = null;
    if (RESOLVER_JVM_URL) {
      try {
        jvm = await resolveViaJvm(u, referer);
      } catch (e) {
        jvm = { ok: false, error: String(e && e.name === 'TimeoutError' ? 'délai résolveur JVM' : 'erreur résolveur JVM'), chain: 'jvm' };
      }
      const attempts = Array.isArray(jvm.attempts) ? jvm.attempts : [];
      if (jvm.ok && jvm.direct && jvm.url && /^https?:\/\//i.test(jvm.url)) {
        console.log(`[extract] ${tag} → tenté résolveur JVM (${attempts.length} tentative(s)) → status: success extractor=${jvm.extractor || '?'} type=${jvm.type || '?'}`);
        // CHANTIER 4 : log structuré d'audit par source + par tentative.
        console.log(`[extract-attempt] source=${tag} extractor=resolver-jvm status=success title=${titleCtx || '?'} type=${jvm.type || '?'}`);
        for (const a of attempts) {
          console.log(`[extract-attempt] source=${tag} extractor=${a.extractor || '?'} pass=${a.pass || '-'} status=${a.result || 'fail'} title=${titleCtx || '?'}`);
        }
        out = {
          ok: true, direct: true, url: jvm.url, type: jvm.type === 'hls' || /\.m3u8/i.test(jvm.url) ? 'hls' : 'mp4',
          hoster: jvm.hoster || label || tag, extractor: jvm.extractor || undefined,
          attempts, referer: jvm.referer || undefined, chain: 'jvm',
        };
        extractCache.set(key, { t: now, v: out, ttlMs: 5 * 60e3 });
        if (extractCache.size > 400) extractCache.delete(extractCache.keys().next().value);
        return send(res, 200, JSON.stringify(out), cors);
      }
      for (const a of attempts) {
        console.log(`[extract] ${tag} → tenté extracteur '${a.extractor || '?'}' (${a.pass || '-'}) → status: ${a.result || 'fail'}${a.reason ? ` (${String(a.reason).slice(0, 80)})` : ''}`);
        console.log(`[extract-attempt] source=${tag} extractor=${a.extractor || '?'} pass=${a.pass || '-'} status=${a.result || 'fail'} title=${titleCtx || '?'}`);
      }
      if (jvm.error) console.log(`[extract] ${tag} → résolveur JVM → status: fail (${String(jvm.error).slice(0, 100)})`);
    }
    // 2. Onyx-tv en complément (résolution rapide, sources populaires).
    let onyx = null;
    try {
      onyx = await resolveViaOnyx(u, label, referer);
    } catch (e) {
      onyx = { ok: false, error: String(e && e.name === 'TimeoutError' ? 'délai résolveur' : 'erreur résolveur'), chain: 'onyx' };
    }
    if (onyx.ok && onyx.direct && onyx.url && /^https?:\/\//i.test(onyx.url)) {
      console.log(`[extract] ${tag} → tenté Onyx /resolve/one → status: success type=${onyx.type}`);
      console.log(`[extract-attempt] source=${tag} extractor=onyx status=success title=${titleCtx || '?'} type=${onyx.type}`);
      out = onyx;
    } else {
      if (onyx.error) console.log(`[extract] ${tag} → tenté Onyx /resolve/one → status: fail (${String(onyx.error).slice(0, 100)})`);
      // MISSION P2 : repli SCRAPE des familles VidMoly avant l'iframe — la
      // page embed publie son manifeste en clair (setup jwplayer).
      let scraped = null;
      if (SCRAPE_FAMILIES.test(u) || SCRAPE_FAMILIES.test(tag || '')) {
        try {
          scraped = await scrapeDirect(u, tag);
        } catch (e) {
          scraped = null;
        }
        if (scraped && scraped.ok) {
          console.log(`[extract] ${tag} → tenté repli scrape jwplayer → status: success type=${scraped.type}`);
          console.log(`[extract-attempt] source=${tag} extractor=page-scrape status=success title=${titleCtx || '?'} type=${scraped.type}`);
          out = scraped;
          extractCache.set(key, { t: now, v: out, ttlMs: 5 * 60e3 });
          return send(res, 200, JSON.stringify(out), cors);
        }
        console.log(`[extract-attempt] source=${tag} extractor=page-scrape status=fail title=${titleCtx || '?'}`);
      }
      console.log(`[extract] ${tag} → toutes chaînes en échec → repli iframe (règle : dernier recours)`);
      console.log(`[extract-attempt] source=${tag} extractor=chain-final status=fail title=${titleCtx || '?'}`);
      out = { ok: false, error: 'toutes les chaînes d\'extraction ont échoué', attempts: (jvm && jvm.attempts) || [], onyx: onyx.error || undefined };
    }
    extractCache.set(key, { t: now, v: out, ttlMs: 60e3 });
    if (extractCache.size > 400) extractCache.delete(extractCache.keys().next().value);
  }
  send(res, 200, JSON.stringify(out), cors);
}

// === Plugins .cs3 exécutés côté serveur (CHANTIER 4) ====================
// Le profil active des dépôts de plugins (table profile_repos). Sur le web,
// un plugin ne peut pas tourner dans le navigateur : le BFF relaie vers le
// résolveur JVM (Railway) qui télécharge le .cs3, le convertit dex2jvm et
// exécute search/load/loadLinks RÉELLEMENT. Senpai Stream (GramFlix) est la
// source prioritaire (mission QA 2026-12). Chaque tentative est loggée :
// [plugin-attempt] plugin=<nom> status=<...>.
const PLUGIN_CACHE_TTL = 60 * 60e3;
const repoPluginsCache = new Map();     // repoUrl -> { t, plugins: [{name,url}] }
const pluginRate = new Map();           // ip -> { n, window }

// P57 P0-1 (26/12) — CACHE DE RÉSOLUTION PLUGINS 24 H + PERSISTANCE DISQUE.
// Cause racine des « 7 min pour des sources » : AUCUN cache sur
// /plugin-search, /plugin-load, /plugin-links — chaque ouverture de lecteur
// rejouait toute la cascade (search 18 s GramFlix avec 0 résultat + load 90 s
// + links 120 s de plafond serveur par plugin). CloudStream, lui, garde les
// résultats en mémoire. Désormais :
//   • search  → 24 h (résultat positif) / 1 h (résultat vide ou échec amont,
//     pour retenter tôt sans marteler le résolveur) ;
//   • load    → 24 h (fiche + épisodes, contenu stable) ;
//   • links   → 6 h (les jetons hébergeurs expirent : &e=14400 = 4 h mesuré
//     sur Uqload/Movix — au-delà, l'URL replayée serait morte au clic).
// Persistance disque best-effort (data/plugin-cache.json, flush debounce 10 s)
// : un restart Railway ne vide plus le cache — la réouverture d'un épisode
// déjà résolu reste instantanée.
const RESOLVE_CACHE_TTL = {
  search: 24 * 60 * 60e3,
  searchEmpty: 1 * 60 * 60e3,
  load: 24 * 60 * 60e3,
  links: 6 * 60 * 60e3,
  stremio: 6 * 60 * 60e3,
};
const resolveCache = new Map();         // clé -> { t, v, kind }
const RESOLVE_CACHE_MAX = 800;
// P57 P0-1 : data/ du projet (process.cwd() = racine Railway) — survit aux
// restarts du process ; un rebuild dist ne le touche pas. Fallback dist/data.
const RESOLVE_CACHE_FILE = fs.existsSync(path.join(process.cwd(), 'data'))
  ? path.join(process.cwd(), 'data', 'plugin-cache.json')
  : path.join(ROOT, 'data', 'plugin-cache.json');
let resolveCacheFlushTimer = null;
let resolveCacheLoaded = false;

function resolveCacheLoad() {
  if (resolveCacheLoaded) return;
  resolveCacheLoaded = true;
  try {
    if (fs.existsSync(RESOLVE_CACHE_FILE)) {
      const raw = JSON.parse(fs.readFileSync(RESOLVE_CACHE_FILE, 'utf8'));
      const now = Date.now();
      let n = 0;
      for (const [k, e] of Object.entries(raw || {})) {
        if (e && typeof e.t === 'number' && e.v !== undefined && now - e.t < 24 * 60 * 60e3) {
          resolveCache.set(k, { t: e.t, v: e.v, kind: e.kind || 'search' });
          if (++n >= RESOLVE_CACHE_MAX) break;
        }
      }
      console.log(`[plugin-cache] rechargé : ${resolveCache.size} entrée(s) valide(s) depuis data/plugin-cache.json`);
    }
  } catch (e) {
    console.log(`[plugin-cache] rechargement ignoré : ${String(e && e.message).slice(0, 80)}`);
  }
}

function resolveCacheFlush() {
  if (resolveCacheFlushTimer) return;
  resolveCacheFlushTimer = setTimeout(() => {
    resolveCacheFlushTimer = null;
    try {
      fs.mkdirSync(path.dirname(RESOLVE_CACHE_FILE), { recursive: true });
      const now = Date.now();
      const out = {};
      for (const [k, e] of resolveCache) {
        if (now - e.t < 24 * 60 * 60e3) out[k] = { t: e.t, v: e.v, kind: e.kind || 'search' };
      }
      fs.writeFileSync(RESOLVE_CACHE_FILE, JSON.stringify(out));
    } catch { /* disque indisponible (FS éphémère) : cache mémoire seul */ }
  }, 10_000);
  if (typeof resolveCacheFlushTimer.unref === 'function') resolveCacheFlushTimer.unref();
}

function resolveCacheGet(key) {
  resolveCacheLoad();
  const hit = resolveCache.get(key);
  if (!hit) return null;
  const age = Date.now() - hit.t;
  const ttl = hit.kind && RESOLVE_CACHE_TTL[hit.kind] ? RESOLVE_CACHE_TTL[hit.kind] : RESOLVE_CACHE_TTL.search;
  if (age > ttl) {
    resolveCache.delete(key);
    return null;
  }
  return hit.v;
}

function resolveCachePut(key, value, kind) {
  resolveCacheLoad();
  resolveCache.set(key, { t: Date.now(), v: value, kind: kind || 'search' });
  if (resolveCache.size > RESOLVE_CACHE_MAX) resolveCache.delete(resolveCache.keys().next().value);
  resolveCacheFlush();
}

function pluginNameOf(url) {
  try { return String((url || '').split('/').pop() || '').replace(/\.cs3.*$/i, '') || 'plugin'; }
  catch { return 'plugin'; }
}

const MEGAREPO_INDEX_URL = 'https://raw.githubusercontent.com/recloudstream/cs-repos/master/repos-db.json';
const MEGAREPO_REPO_URL = /githubusercontent\.com\/self-similarity\/MegaRepo\/.*repo\.json/i;

function cacheRepoPlugins(repoUrl, plugins) {
  repoPluginsCache.set(repoUrl, { t: Date.now(), plugins });
  if (repoPluginsCache.size > 40) repoPluginsCache.delete(repoPluginsCache.keys().next().value);
}

async function fetchRepoPluginLists(repoUrl) {
  const rj = await fetch(repoUrl, { signal: AbortSignal.timeout(15_000) });
  if (!rj.ok) throw new Error(`repo.json HTTP ${rj.status}`);
  const meta = await rj.json();
  const lists = Array.isArray(meta.pluginLists) ? meta.pluginLists : [];
  const bodies = new Array(lists.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(8, lists.length) }, async () => {
    for (;;) {
      const index = cursor++;
      if (index >= lists.length) return;
      try {
        const listUrl = new URL(String(lists[index]), repoUrl).href;
        const response = await fetch(listUrl, { signal: AbortSignal.timeout(15_000) });
        if (response.ok) bodies[index] = { url: listUrl, body: await response.json().catch(() => null) };
        else console.warn(`[plugin-repo] liste HTTP ${response.status}: ${listUrl.slice(0, 100)}`);
      } catch (e) {
        console.warn(`[plugin-repo] liste ${index + 1}/${lists.length} indisponible : ${String(e && e.message).slice(0, 80)}`);
      }
    }
  });
  await Promise.all(workers);

  const out = [];
  const seen = new Set();
  for (const item of bodies) {
    if (!Array.isArray(item?.body)) continue;
    for (const p of item.body) {
      if (!p || typeof p.url !== 'string' || p.status === 0) continue;
      try {
        const pluginUrl = new URL(p.url, item.url).href;
        if (!/^https?:\/\//i.test(pluginUrl) || !/\.cs3(?:$|\?)/i.test(pluginUrl) || seen.has(pluginUrl)) continue;
        seen.add(pluginUrl);
        out.push({ name: String(p.name || pluginNameOf(pluginUrl)), url: pluginUrl });
      } catch { /* URL de plugin invalide : entrée ignorée, les autres restent disponibles. */ }
    }
  }
  console.log(`[plugin-repo] ${repoUrl.slice(0, 90)} : ${lists.length} liste(s), ${out.length} plugin(s) uniques`);
  return out;
}

/** Charge les plugins d'un dépôt CloudStream standard, ou développe MegaRepo
 * en dépôts concrets depuis son index communautaire (chaînes et objets {url}).
 * Les erreurs d'un dépôt enfant sont partielles : elles ne masquent pas les
 * autres dépôts ni leurs plugins. Seules les métadonnées sont conservées ici. */
async function repoPlugins(repoUrl) {
  const hit = repoPluginsCache.get(repoUrl);
  if (hit && Date.now() - hit.t < PLUGIN_CACHE_TTL) return hit.plugins;

  if (MEGAREPO_REPO_URL.test(repoUrl)) {
    const indexResponse = await fetch(MEGAREPO_INDEX_URL, { signal: AbortSignal.timeout(15_000) });
    if (!indexResponse.ok) throw new Error(`MegaRepo index HTTP ${indexResponse.status}`);
    const index = await indexResponse.json();
    if (!Array.isArray(index)) throw new Error('MegaRepo index invalide : tableau attendu');

    const repoUrls = [];
    const seenRepos = new Set();
    for (const entry of index) {
      const raw = typeof entry === 'string' ? entry : entry && typeof entry.url === 'string' ? entry.url : '';
      if (!raw) continue;
      try {
        const url = new URL(raw).href;
        if (url.startsWith('https://') && /\.json(?:$|\?)/i.test(url) &&
            !MEGAREPO_REPO_URL.test(url) && !seenRepos.has(url)) {
          seenRepos.add(url);
          repoUrls.push(url);
        }
      } catch { /* entrées invalides ignorées */ }
    }

    const results = new Array(repoUrls.length);
    let cursor = 0;
    const workers = Array.from({ length: Math.min(4, repoUrls.length) }, async () => {
      for (;;) {
        const index = cursor++;
        if (index >= repoUrls.length) return;
        const childUrl = repoUrls[index];
        try {
          results[index] = await fetchRepoPluginLists(childUrl);
        } catch (e) {
          console.warn(`[megarepo] dépôt enfant indisponible : ${childUrl.slice(0, 90)} (${String(e && e.message).slice(0, 80)})`);
          results[index] = [];
        }
      }
    });
    await Promise.all(workers);

    const plugins = [];
    const seenPlugins = new Set();
    for (const list of results) {
      for (const plugin of list || []) {
        if (seenPlugins.has(plugin.url)) continue;
        seenPlugins.add(plugin.url);
        plugins.push(plugin);
      }
    }
    console.log(`[megarepo] ${repoUrls.length} dépôt(s) découverts, ${seenPlugins.size} plugin(s) uniques`);
    cacheRepoPlugins(repoUrl, plugins);
    return plugins;
  }

  const plugins = await fetchRepoPluginLists(repoUrl);
  cacheRepoPlugins(repoUrl, plugins);
  return plugins;
}

/** Priorité mission : Senpai Stream en tête, ensuite les autres (ordre stable).
 * CHANTIER 12 : `kind=iptv` — priorité aux plugins IPTV/M3U8 (IPTVPlayer,
 * Microtv, OneTouchTV, QuickIPTV…) pour la TV en direct de la PWA. */
function orderPlugins(plugins, queryLower, kind) {
  const score = (p) => {
    const n = p.name.toLowerCase();
    let s = 0;
    if (kind === 'iptv') {
      if (/iptv/.test(n)) s += 100;
      if (/m3u|tv$|tvplayer|microtv|onetouch/.test(n)) s += 60;
      return s;
    }
    if (n.includes('senpai')) s += 100;
    if (queryLower && (queryLower.includes('black clover') || queryLower.includes('one piece') || queryLower.includes('naruto')) && (n.includes('anime') || n.includes('nebryx') || n.includes('papadu'))) s += 20;
    return s;
  };
  return [...plugins].sort((a, b) => score(b) - score(a));
}

// Limiteur GLOBAL au niveau du processus : les dépôts sont parcourus en parallèle,
 // mais ils ne peuvent pas multiplier chacun leur propre pool JVM. La borne
 // s'applique à toutes les routes search/load/links/torrent qui passent ici.
const RESOLVER_MAX_CONCURRENCY = Math.max(1, Math.min(16, Number(process.env.RESOLVER_MAX_CONCURRENCY || 8)));
const RESOLVER_MAX_QUEUE = 256;
let resolverActive = 0;
const resolverWaiters = [];

async function acquireResolverSlot() {
  if (resolverActive < RESOLVER_MAX_CONCURRENCY) {
    resolverActive++;
    return;
  }
  if (resolverWaiters.length >= RESOLVER_MAX_QUEUE) {
    throw new Error('résolveur saturé : file d’attente pleine');
  }
  await new Promise((resolve) => resolverWaiters.push(resolve));
}

function releaseResolverSlot() {
  const next = resolverWaiters.shift();
  if (next) next();
  else resolverActive = Math.max(0, resolverActive - 1);
}

async function resolverPost(pathname, body, timeoutMs = 90_000) {
  if (!RESOLVER_JVM_URL) return { ok: false, error: 'résolveur non configuré' };
  await acquireResolverSlot();
  try {
    const r = await fetch(`${RESOLVER_JVM_URL}${pathname}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(RESOLVER_JVM_KEY ? { 'x-api-key': RESOLVER_JVM_KEY } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const j = await r.json().catch(() => ({ ok: false, error: `réponse invalide (${r.status})` }));
    return j;
  } finally {
    releaseResolverSlot();
    console.log(`[resolver-pool] active=${resolverActive}/${RESOLVER_MAX_CONCURRENCY} queued=${resolverWaiters.length}`);
  }
}
async function handlePluginSearch(req, res) {
  const cors = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'private, max-age=120' };
  const q = new URL(req.url, 'http://x').searchParams;
  const title = (q.get('title') || '').slice(0, 120);
  const singlePlugin = (q.get('plugin') || '').slice(0, 500);
  const repoUrl = (q.get('repo') || '').slice(0, 500);
  // CHANTIER 12 : kind=iptv -> priorité aux plugins IPTV/M3U8 (Live TV).
  const kind = (q.get('kind') || '').slice(0, 12) === 'iptv' ? 'iptv' : null;
  const maxPlugins = Math.min(Math.max(1, Number(q.get('max') || 16) || 16), 16);
  const offset = Math.max(0, Math.floor(Number(q.get('offset') || 0) || 0));
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || '?';
  const now = Date.now();
  const rl = pluginRate.get(ip);
  if (!rl || now - rl.window > 60e3) pluginRate.set(ip, { n: 1, window: now });
  else if (++rl.n > 60) return send(res, 429, JSON.stringify({ ok: false, error: 'trop de requêtes plugin', retryAfterSeconds: 60 }), cors);
  if (!title && !singlePlugin) return send(res, 400, JSON.stringify({ ok: false, error: 'title requis' }), cors);
  if (!RESOLVER_JVM_URL) return send(res, 503, JSON.stringify({ ok: false, error: 'résolveur non configuré' }), cors);
  try {
    let targets = [];
    let pluginCount = 0;
    if (singlePlugin) { targets = [{ name: pluginNameOf(singlePlugin), url: singlePlugin }]; pluginCount = 1; }
    else if (repoUrl) {
      const all = await repoPlugins(repoUrl);
      const needle = title.toLowerCase();
      const ordered = orderPlugins(all, needle, kind);
      pluginCount = ordered.length;
      targets = ordered.slice(offset, offset + maxPlugins);
    }
    if (!targets.length) return send(res, 200, JSON.stringify({ ok: true, title, offset, pluginCount, nextOffset: null, hasMore: false, plugins: [], sources: [] }), cors);
    // P57 P0-1 : cache 24 h (résultat positif) / 1 h (vide) — la réouverture
    // d'un titre déjà résolu ne re-sollicite PLUS le résolveur JVM (fini les
    // 18 s de GramFlix « 0 résultat » rejoués à chaque clic).
    const cacheKey = `s|${repoUrl || singlePlugin}|${title.toLowerCase()}|${offset}|${maxPlugins}`;
    const cached = resolveCacheGet(cacheKey);
    if (cached) {
      console.log(`[plugin-search] cache hit : ${cached.plugins?.length || 0} plugin(s), ${cached.sources?.length || 0} source(s) (${title.slice(0, 60)})`);
      return send(res, 200, JSON.stringify(cached), cors);
    }
    const SEARCH_TIMEOUT = 4_500; // Phase 5.12 : timeout court, le BFF ne bloque pas la cascade
    const pageResults = new Array(targets.length);
    let cursor = 0;
    const workers = Array.from({ length: Math.min(8, targets.length) }, async () => {
      for (;;) {
        const index = cursor++;
        if (index >= targets.length) return;
        const p = targets[index];
      try {
        const r = await resolverPost('/plugin/search', { plugin: p.url, query: title }, SEARCH_TIMEOUT);
        const providerResults = Array.isArray(r.results) ? r.results : [];
        console.log(`[plugin-attempt] plugin=${p.name} action=search status=${r.ok ? 'success' : 'fail'} results=${providerResults.length}${r.error ? ` (${String(r.error).slice(0, 90)})` : ''}`);
        pageResults[index] = { plugin: p.name, pluginUrl: p.url, ok: !!r.ok, error: r.error || undefined,
                 results: providerResults.map((x) => ({ name: x.name, url: x.url, type: x.type || null })) };
      } catch (e) {
        if (String(e && e.name) === 'TimeoutError') console.log(`[plugin] timeout après ${Math.round(SEARCH_TIMEOUT / 1000)}s — plugin ignoré : ${p.name}`);
        console.log(`[plugin-attempt] plugin=${p.name} action=search status=fail (${String(e && e.message).slice(0, 90)})`);
        pageResults[index] = { plugin: p.name, pluginUrl: p.url, ok: false, error: String(e && e.message) };
      }
      }
    });
    await Promise.all(workers);
    const plugins = pageResults.filter(Boolean);
    const sources = [];
    for (const p of plugins) {
      for (const r of p.results || []) {
        // data contient déjà un flux direct (.m3u8/.mp4) ? (plugins IPTV/M3U8)
        let direct = null;
        try {
          const d = typeof r.url === 'string' ? r.url : '';
          const m = d.match(/https?:\/\/[^\s"']+\.(?:m3u8|mp4)(?:\?[^\s"']*)?/i);
          if (m) direct = m[0];
        } catch { /* pas un JSON-URL */ }
        // CHANTIER 12 : le NOM de la chaîne (IPTV) est dans r.name — sans lui
        // le Live TV afficherait « IPTVPlayer » pour chaque chaîne.
        if (direct) sources.push({ url: direct, hoster: r.name || p.plugin, provider: p.plugin, lang: 'VO', quality: null, type: /\.m3u8/i.test(direct) ? 'hls' : 'mp4', direct: true, via: 'plugin' });
      }
    }
    const nextOffset = offset + targets.length < pluginCount ? offset + targets.length : null;
    const payload = { ok: true, title, offset, pluginCount, nextOffset, hasMore: nextOffset !== null, plugins, sources };
    if (plugins.some((p) => p.ok)) resolveCachePut(cacheKey, payload, sources.length ? 'search' : 'searchEmpty');
    return send(res, 200, JSON.stringify(payload), cors);
  } catch (e) {
    return send(res, 502, JSON.stringify({ ok: false, error: String(e && e.message).slice(0, 200) }), cors);
  }
}

async function handlePluginCall(req, res, action) {
  const cors = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
  const q = new URL(req.url, 'http://x').searchParams;
  const plugin = (q.get('plugin') || '').slice(0, 500);
  const data = (q.get('data') || '').slice(0, 1000);
  const title = (q.get('title') || '').slice(0, 120);
  if (!plugin || !data) return send(res, 400, JSON.stringify({ ok: false, error: 'plugin + data requis' }), cors);
  if (!RESOLVER_JVM_URL) return send(res, 503, JSON.stringify({ ok: false, error: 'résolveur non configuré' }), cors);
  try {
    // P57 P0-1 : cache load 24 h / links 6 h (jetons hébergeurs à &e=14400
    // mesurés = 4 h de vie — au-delà l'URL replayée serait morte au clic) +
    // plafonds raccourcis 90/120 s → 35/40 s : un plugin qui pend n'occupe
    // plus la cascade plusieurs minutes.
    const ckLoad = `l|${plugin}|${data}`;
    const ckLinks = `k|${plugin}|${data}|${title.toLowerCase()}`;
    if (action === 'load') {
      const hit = resolveCacheGet(ckLoad);
      if (hit) { console.log(`[plugin-attempt] plugin=${pluginNameOf(plugin)} action=load status=cache title=${title || '?'}`); return send(res, 200, JSON.stringify(hit), cors); }
    } else {
      const hit = resolveCacheGet(ckLinks);
      if (hit) { console.log(`[plugin-attempt] plugin=${pluginNameOf(plugin)} action=links status=cache sources=${hit.sources?.length ?? 0} title=${title || '?'}`); return send(res, 200, JSON.stringify(hit), cors); }
    }
    const timeoutMs = 4_500; // Phase 5.12 : load et links plafonnés à 4,5 s chacun
    const r = await resolverPost(`/plugin/${action}`, { plugin, data }, timeoutMs);
    console.log(`[plugin-attempt] plugin=${pluginNameOf(plugin)} action=${action} status=${r.ok ? 'success' : 'fail'} sources=${r.sourceCount ?? '-'}${r.error ? ` (${String(r.error).slice(0, 90)})` : ''} title=${title || '?'}`);
    if (r.ok) resolveCachePut(action === 'load' ? ckLoad : ckLinks, r, action === 'load' ? 'load' : 'links');
    return send(res, 200, JSON.stringify(r), cors);
  } catch (e) {
    if (String(e && e.name) === 'TimeoutError') console.log(`[plugin] timeout après ${action === 'links' ? 40 : 35}s — plugin ignoré : ${pluginNameOf(plugin)} (${action})`);
    console.log(`[plugin-attempt] plugin=${pluginNameOf(plugin)} action=${action} status=fail (${String(e && e.message).slice(0, 90)})`);
    return send(res, 502, JSON.stringify({ ok: false, error: String(e && e.message).slice(0, 200) }), cors);
  }
}

// === Extraction audio serveur (CHANTIER 5 — mixage VO/VF) ================
// GET /audio-extract?url=<flux direct>  -> { ok, audioId, audioUrl:'/audio-stream/<id>', status }
// GET /audio-status?id=<id>             -> { ok, status: running|done|error, bytes }
// GET /audio-stream/<id>                -> flux AAC de la piste extraite (FFmpeg -map 0:a:0 -vn -c:a copy)
async function resolverGet(pathname, timeoutMs = 30_000) {
  const r = await fetch(`${RESOLVER_JVM_URL}${pathname}`, {
    headers: RESOLVER_JVM_KEY ? { 'x-api-key': RESOLVER_JVM_KEY } : {},
    signal: AbortSignal.timeout(timeoutMs),
  });
  return r;
}

async function handleAudioExtract(req, res) {
  const cors = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
  if (!RESOLVER_JVM_URL) return send(res, 503, JSON.stringify({ ok: false, error: 'résolveur non configuré' }), cors);
  const q = new URL(req.url, 'http://x').searchParams;
  const url = (q.get('url') || '').slice(0, 2000);
  const referer = (q.get('referer') || '').slice(0, 500);
  if (!url) return send(res, 400, JSON.stringify({ ok: false, error: 'url requise' }), cors);
  const target = await safeUrl(url);
  if (!target) return send(res, 400, JSON.stringify({ ok: false, error: 'url refusée' }), cors);
  try {
    const r = await resolverPost('/audio/extract', { url, referer: referer || undefined }, 30_000);
    const j = r;
    if (j.audioUrl) j.audioUrl = j.audioUrl.replace(/^\/audio\/file\//, '/audio-stream/');
    console.log(`[audio] extract ${url.slice(0, 80)} → status=${j.status || '?'} id=${j.audioId || '?'}`);
    return send(res, 200, JSON.stringify(j), cors);
  } catch (e) {
    return send(res, 502, JSON.stringify({ ok: false, error: String(e && e.message).slice(0, 200) }), cors);
  }
}

async function handleAudioStatus(req, res) {
  const cors = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
  if (!RESOLVER_JVM_URL) return send(res, 503, JSON.stringify({ ok: false, error: 'résolveur non configuré' }), cors);
  const q = new URL(req.url, 'http://x').searchParams;
  const id = (q.get('id') || '').slice(0, 80);
  if (!id || !/^a[a-z0-9]+-[a-z0-9]+$/.test(id)) return send(res, 400, JSON.stringify({ ok: false, error: 'id requis' }), cors);
  try {
    const r = await resolverGet(`/audio/status?id=${encodeURIComponent(id)}`, 20_000);
    const j = await r.json().catch(() => ({ ok: false, error: 'réponse invalide' }));
    return send(res, 200, JSON.stringify(j), cors);
  } catch (e) {
    return send(res, 502, JSON.stringify({ ok: false, error: String(e && e.message).slice(0, 200) }), cors);
  }
}

async function handleAudioStream(req, res, id) {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=300' };
  if (!RESOLVER_JVM_URL) return send(res, 503, 'résolveur non configuré', { 'Content-Type': 'text/plain', ...cors });
  if (!id || !/^a[a-z0-9]+-[a-z0-9]+$/.test(id)) return send(res, 400, 'id invalide', { 'Content-Type': 'text/plain', ...cors });
  try {
    // CHANTIER 13 (mission 19/12) : HTTP Range transparent — le lecteur PWA
    // sert la piste externe en streaming (même pendant l'extraction : le
    // résolveur livre le .part.aac) et peut seeking via bytes=X-Y (206).
    const upstream = await fetch(`${RESOLVER_JVM_URL}/audio/file/${encodeURIComponent(id)}`, {
      headers: {
        ...(RESOLVER_JVM_KEY ? { 'x-api-key': RESOLVER_JVM_KEY } : {}),
        ...(req.headers.range ? { Range: req.headers.range } : {}),
      },
      signal: AbortSignal.timeout(120_000),
    });
    if (!upstream.ok && upstream.status !== 206) {
      return send(res, upstream.status, `audio upstream ${upstream.status}`, { 'Content-Type': 'text/plain', ...cors });
    }
    const headers = { ...cors, 'Content-Type': 'audio/aac', 'Accept-Ranges': 'bytes' };
    const cr = upstream.headers.get('content-range');
    if (upstream.status === 206 || cr) {
      headers['Content-Range'] = cr || '';
      res.writeHead(206, headers);
    } else {
      if (upstream.headers.get('content-length')) headers['Content-Length'] = upstream.headers.get('content-length');
      res.writeHead(200, headers);
    }
    if (req.method === 'HEAD') return res.end();
    const reader = upstream.body.getReader();
    const out = res;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!out.write(value)) {
        await new Promise((ok) => out.once('drain', ok));
      }
    }
    out.end();
  } catch (e) {
    try { res.end(); } catch { /* déjà fermé */ }
  }
}
// =======================================================================

// === Proxy HLS /vstream (PHASE A v2 — faststart) ========================
// PHASE A (préchargement des sources) rendait le CLIC instantané mais la
// première image restait à ~14 s sur Fast 3G : après le clic, hls.js devait
// encore télécharger master + playlist + segments sur le lien throttlé.
// /vstream est un proxy HLS même-origine avec CACHE SERVEUR :
//   - la fiche préchauffe via /vstream?warm=1&url=<master> dès que les
//     sources de l'épisode sont résolues (le lien Railway → hébergeur n'est
//     PAS throttlé) : master, première playlist variante et les 2 premiers
//     segments sont placés en cache mémoire côté serveur ;
//   - au clic, le player reçoit une URL /vstream (le src HLS direct est
//     réécrit par player-bridge.ts) : master + segments 0-1 sont servis
//     depuis le cache — seule la playlist media (1 RTT) et le premier
//     segment (~1 Mo, incompressible) traversent le 3G ⇒ première image
//     mesurée à ~4-6 s au lieu de 14 s.
// Les playlists MEDIA ne sont jamais cachées (live TV : elles se régénèrent
// toutes les ~6 s) — seuls master et segments le sont.
const VSTREAM_TTL = 8 * 60e3;
const VSTREAM_MAX_BYTES = 96 * 1024 * 1024; // garde-fou mémoire (LRU)
// Phase 3.4 (Bloc F) — TTL court pour les playlists NORTHLIVE : leur URL
// contient un jeton `tok=` valable ~300 s. L'ancienne TTL unique de 8 min
// pouvait servir jusqu'à 8 min un master dont le jeton était EXPIRÉ (le
// player bouclait sur un manifeste mort — « Aucune source ne répond » avec
// un resolve pourtant ok).
// P0-3 Fix 3.3 (Phase 5.11, APPLIQUÉ en 5.12 — le patch download/phase511-patches/
// server-mjs-ttl-10s.patch n'avait jamais été poussé : preuve Kay 28/12,
// « chaîne qui s'arrête après 2-5 min ») : un master caché 60 s peut encore
// servir un jeton à MOINS de 60 s de son expiration — le player démarre avec
// un flux qui meurt au bout de quelques minutes, et la reconnexion (stall
// watchdog côté PWA) recevait le MÊME master périmé depuis ce cache. TTL
// live = 10 s MAX : tout manifeste servi a un jeton jeune, chaque
// reconnexion part d'un master frais.
const VSTREAM_TTL_NORTHLIVE = 10e3;
// Phase 3.4 (Bloc F) — plafond de mise en cache lors du STREAM-through : au-delà
// (segments géants), on transmet sans cacher (le LRU de 96 Mo ne mérite pas
// 3 segments de 7 Mo qui évinceraient 40 segments ParaTV utiles).
const VSTREAM_TEE_MAX = 16 * 1024 * 1024;
const vstreamCache = new Map(); // url -> { t, ttl, buf, type }

function vstreamCacheTtl(url) {
  try {
    const h = new URL(url).hostname;
    if (/(^|\.)northlive\.lol$/i.test(h)) return VSTREAM_TTL_NORTHLIVE;
  } catch { /* URL déjà validée en amont */ }
  return VSTREAM_TTL;
}

function vstreamCachePut(url, buf, type) {
  let total = 0;
  for (const v of vstreamCache.values()) total += v.buf.length;
  while (total + buf.length > VSTREAM_MAX_BYTES && vstreamCache.size) {
    const oldest = vstreamCache.keys().next().value;
    const v = vstreamCache.get(oldest);
    total -= v ? v.buf.length : 0;
    vstreamCache.delete(oldest);
  }
  vstreamCache.set(url, { t: Date.now(), ttl: vstreamCacheTtl(url), buf, type });
}

// Phase 3.4 (Bloc F) — registre des fetch AMONT actifs par URL : les origines
// Northlive (Xtream) limitent les connexions TS SIMULTANÉES par IP (constat
// réel : warm + lecteur fetchant le MÊME segment en parallèle → les deux
// connexions pendent indéfiniment → le lecteur reste sans fragment). Le warm
// consulte ce registre et SAUTE un segment qu'un lecteur est en train de
// récupérer (le tee-cache le mettra en cache pour les suivants).
const vstreamActiveFetch = new Map(); // url -> timestamp de démarrage
function vstreamFetchActive(url) {
  const t = vstreamActiveFetch.get(url);
  // Filet de sécurité : une entrée de plus de 90 s est un résidu (fetch tué
  // sans finally) — on la considère morte.
  if (t && Date.now() - t > 90_000) { vstreamActiveFetch.delete(url); return false; }
  return Boolean(t);
}

function vstreamTypeOf(url, ct) {
  const p = new URL(url).pathname.toLowerCase();
  if (p.endsWith('.m3u8') || /mpegurl/i.test(ct || '')) return 'application/vnd.apple.mpegurl';
  if (p.endsWith('.ts') || /mp2t/i.test(ct || '')) return 'video/mp2t';
  if (p.endsWith('.mp4') || /mp4/i.test(ct || '')) return 'video/mp4';
  if (p.endsWith('.key') || /octet-stream/i.test(ct || '')) return 'application/octet-stream';
  return ct || 'application/octet-stream';
}

/** Réécrit chaque URI d'une playlist en URL /vstream absolue (même origine). */
function vstreamRewrite(text, origin, upstreamUrl) {
  const base = new URL(upstreamUrl);
  return text.split('\n').map((line) => {
    const t = line.trim();
    if (!t || t.startsWith('#')) {
      // #EXT-X-KEY:...URI="..." et #EXT-X-MAP:...URI="..." pointent aussi vers
      // des ressources relatives : les réécrire pour rester sur le proxy.
      return line.replace(/URI="([^"]+)"/g, (_, uri) => {
        if (/^https?:\/\//i.test(uri)) return `URI="${origin}/vstream?url=${encodeURIComponent(uri)}"`;
        try { return `URI="${origin}/vstream?url=${encodeURIComponent(new URL(uri, base).toString())}"`; }
        catch { return `URI="${uri}"`; }
      });
    }
    if (/^https?:\/\//i.test(t)) return `${origin}/vstream?url=${encodeURIComponent(t)}`;
    try { return `${origin}/vstream?url=${encodeURIComponent(new URL(t, base).toString())}`; }
    catch { return line; }
  }).join('\n');
}

/** Domaine Referer explicite (&ref=) : uniquement des hosts publics valides. */
function safeRefHost(raw) {
  const v = String(raw || '').trim().toLowerCase();
  return /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(v) && !/\.(local|internal|localhost)$/i.test(v) ? v : null;
}

/**
 * Render est strictement control-plane : aucun préchauffage média, aucun
 * téléchargement/cache de segment. Les flux sont lus directement à l'origine.
 * Les fonctions restent définies pour compatibilité avec les anciens appels,
 * mais sont volontairement inertes.
 */
function vstreamWarmLiveCycle() { return; }
function vstreamWarm() { return; }

// === Feature C (mission Phase 2) — agrégateur Stremio HTTP/JSON ==========
// GET /stremio-streams?token=<nf_…>&season=1&episode=2   (ou &imdb=tt…&type=series|movie)
// Interroge en parallèle Torrentio / MediaFusion / Comet (endpoints publics
// Stremio, AUCUN .cs3, AUCUN JVM), fusionne, dédoublonne par infoHash et trie
// par seeders. Zéro mock : chaque appel part vers l'addon réel.
function stremioParse(title) {
  const t = String(title || '');
  const qm = /(\d{3,4})\s*p\b/i.exec(t) || /(\d{1,2})\s?k\b/i.exec(t);
  const sm = /👤\s*(\d[\d ]*)/i.exec(t) || /(\d[\d ]*)\s*seed(?:ers)?\b/i.exec(t);
  const lang = /\b(MULTI|VFI|VFF|VFQ|VOSTFR|TRUEFRENCH|FRENCH|VO|VOST)\b/i.exec(t);
  let q = qm ? Number(qm[1]) : undefined;
  if (q && q <= 16) q = q === 8 ? 4320 : q * 540; // « 4k » → 2160, « 8k » → 4320
  return {
    quality: q ? `${Math.min(4320, q)}p` : undefined,
    seeders: sm ? Number(String(sm[1]).replace(/\s/g, '')) || 0 : 0,
    lang: lang ? lang[1].toUpperCase() : undefined,
  };
}

async function fetchOneAddon(name, url, ms) {
  const startedAt = Date.now();
  try {
    const r = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (Netfly) AppleWebKit/537.36' },
      signal: AbortSignal.timeout(ms),
    });
    if (!r.ok) {
      console.warn(`[stremio-addon] ${name} HTTP ${r.status} in ${Date.now() - startedAt}ms`);
      return [];
    }
    const j = await r.json();
    const list = Array.isArray(j?.streams) ? j.streams : [];
    const out = [];
    for (const s of list) {
      const infoHash = s.infoHash || (s.url && /^magnet:\?xt=urn:btih:([0-9a-f]{32,40})/i.exec(s.url)?.[1]) || undefined;
      const label = `${name} · Torrent`;
      const meta = stremioParse(s.title || s.name || '');
      if (!infoHash && !s.url) continue;
      out.push({
        url: s.url || (infoHash ? `magnet:?xt=urn:btih:${infoHash}` : ''),
        infoHash,
        title: s.title || s.name || label,
        addon: name,
        seeders: meta.seeders,
        quality: meta.quality,
        lang: meta.lang,
      });
    }
    console.log(`[stremio-addon] ${name} ${out.length}/${list.length} torrent(s) in ${Date.now() - startedAt}ms`);
    return out;
  } catch (e) {
    console.warn(`[stremio-addon] ${name} échec après ${Date.now() - startedAt}ms : ${String(e && e.message).slice(0, 90)}`);
    return [];
  }
}

// GET /imdb-suggest?q=<titre>&year=<année>&kind=series|movie
// L'endpoint public IMDb suggestion (v2.sg.media-imdb.com) n'envoie PAS
// d'en-têtes CORS : le navigateur ne peut pas l'appeler directement — le BFF
// relaie et choisit la meilleure entrée (titre normalisé + année ±1 + kind).
function normImdb(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

async function suggestImdbForTitle(title, year = 0, kind = null) {
  const clean = String(title || '').trim().slice(0, 100);
  if (!clean) return null;
  const letter = normImdb(clean).charAt(0) || 'a';
  const encoded = encodeURIComponent(clean.toLowerCase().slice(0, 60)).replace(/%20/g, '+');
  const urls = [
    `https://v3.sg.media-imdb.com/suggestion/x/${encoded}.json`,
    `https://v2.sg.media-imdb.com/suggestion/${encodeURIComponent(letter)}/${encoded}.json`,
  ];
  try {
    let j = null;
    for (const url of urls) {
      try {
        const r = await fetch(url, {
          headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (Netfly)' },
          signal: AbortSignal.timeout(8_000),
        });
        if (r.ok) { j = await r.json(); break; }
      } catch { /* try the compatibility endpoint */ }
    }
    if (!j) return null;
    const needle = normImdb(clean);
    const entries = (Array.isArray(j?.d) ? j.d : []).filter((e) => /^tt\d+$/.test(String(e.id || '')));
    let best = null;
    for (const e of entries) {
      const candidate = normImdb(e.l || '');
      if (!candidate || (candidate !== needle && !candidate.includes(needle) && !needle.includes(candidate))) continue;
      const eYear = Number(e.y) || 0;
      const yearOk = !year || !eYear || Math.abs(eYear - year) <= 1;
      const kindOk = !kind || !e.qid || (kind === 'series' ? /TV/i.test(e.qid) : /movie/i.test(e.qid));
      const score = (candidate === needle ? 3 : 1) + (yearOk ? 1 : 0) + (kindOk ? 1 : 0);
      if (!best || score > best.score) best = { score, e };
    }
    if (!best) return null;
    return { imdb: String(best.e.id), title: best.e.l, year: Number(best.e.y) || null, qid: best.e.qid || null };
  } catch {
    return null;
  }
}

async function handleImdbSuggest(req, res) {
  const cors = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=3600' };
  if (req.method === 'OPTIONS') return send(res, 204, '', { ...cors, 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' });
  const q = new URL(req.url, 'http://x').searchParams;
  const title = (q.get('q') || '').slice(0, 100).trim();
  const year = Number(q.get('year')) || 0;
  const kind = q.get('kind') === 'movie' ? 'movie' : (q.get('kind') === 'series' ? 'series' : null);
  if (!title) return send(res, 400, JSON.stringify({ ok: false, error: 'q requis' }), cors);
  const letter = normImdb(title).charAt(0) || 'a';
  try {
    const r = await fetch(`https://v2.sg.media-imdb.com/suggestion/${encodeURIComponent(letter)}/${encodeURIComponent(title.toLowerCase().slice(0, 60))}.json`, {
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (Netfly)' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) return send(res, 200, JSON.stringify({ ok: false, error: `suggest HTTP ${r.status}` }), cors);
    const j = await r.json();
    const entries = (Array.isArray(j?.d) ? j.d : []).filter(e => /^tt\d+$/.test(String(e.id || '')));
    const needle = normImdb(title);
    let best = null;
    for (const e of entries) {
      const n = normImdb(e.l || '');
      if (!n) continue;
      const exact = n === needle;
      const contains = n.includes(needle) || needle.includes(n);
      if (!exact && !contains) continue;
      const eYear = Number(e.y) || 0;
      const yearOk = !year || !eYear || Math.abs(eYear - year) <= 1;
      const kindOk = !kind || !e.qid || (kind === 'series' ? /TV/i.test(e.qid) : /movie/i.test(e.qid));
      const score = (exact ? 3 : 1) + (yearOk ? 1 : 0) + (kindOk ? 1 : 0);
      if (!best || score > best.score) best = { score, e };
    }
    if (!best) return send(res, 200, JSON.stringify({ ok: false, error: 'aucune entrée IMDb' }), cors);
    const e = best.e;
    return send(res, 200, JSON.stringify({ ok: true, imdb_id: e.id, title: e.l, year: e.y || null, qid: e.qid || null, image: e.i?.imageUrl || null }), cors);
  } catch (e) {
    return send(res, 200, JSON.stringify({ ok: false, error: String(e && e.message).slice(0, 120) }), cors);
  }
}

// P56 (P2-1) — collecte des crashes client (ErrorBoundary). Corps JSON borné
// 8 Ko : { label, message, stack, href, ua }. Log Railway + compteur 24 h
// exposé dans /health — plus aucun crash silencieux.
const crashStats = { day: '', count: 0, last: null };
function crashStamp() {
  const d = new Date().toISOString().slice(0, 10);
  if (crashStats.day !== d) { crashStats.day = d; crashStats.count = 0; }
}
async function handleCrashReport(req, res) {
  try {
    const chunks = [];
    let total = 0;
    for await (const c of req) {
      total += c.length;
      if (total > 8192) break;
      chunks.push(c);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    crashStamp();
    crashStats.count += 1;
    crashStats.last = { at: new Date().toISOString(), label: String(body.label || '').slice(0, 60), message: String(body.message || '').slice(0, 200) };
    console.error(`[crash-report] #${crashStats.count} ${crashStats.last.label} :: ${crashStats.last.message} :: ${String(body.href || '').slice(0, 80)} :: ${String(body.stack || '').slice(0, 400).replace(/\n/g, ' | ')}`);
    send(res, 204, '', { 'Access-Control-Allow-Origin': '*' });
  } catch {
    send(res, 204, '');
  }
}

const stremioTokenCache = new Map();
const STREMIO_TOKEN_CACHE_TTL = 6 * 60 * 60 * 1000;

async function handleStremioStreams(req, res) {
  const lookupStartedAt = Date.now();
  const cors = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'private, max-age=21600' };
  if (req.method === 'OPTIONS') return send(res, 204, '', { ...cors, 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' });
  const q = new URL(req.url, 'http://x').searchParams;
  const requestedType = q.get('type') || q.get('kind');
  let type = requestedType === 'movie' ? 'movie' : 'series';
  let imdb = (q.get('imdb') || '').slice(0, 20);
  const season = Math.max(1, Number(q.get('season')) || 1);
  const episode = Math.max(1, Number(q.get('episode')) || 1);
  const token = (q.get('token') || '').slice(0, 80);
  // P5.9 (27/12, trouvé par l'E2E B-5) — la résolution token→imdb DOIT se
  // faire AVANT le calcul de la clé de cache : avec token seul (modal
  // Télécharger), imdb='' et la clé `st|:series:1:1` était PARTAGÉE par tous
  // les titres — Spider-Man servi pour Gravity Falls, Vikings pour Autre…
  // Empoisonnement du cache 6 h, bouton Télécharger désactivé côté fiche.
  if (!imdb && token && API_UPSTREAM && API_KEY) {
    const tokenHit = stremioTokenCache.get(token);
    if (tokenHit && tokenHit.expiresAt > Date.now()) {
      imdb = tokenHit.imdb;
      type = tokenHit.type;
      console.log(`[stremio] token→IMDb cache hit ${imdb} in ${Date.now() - lookupStartedAt}ms`);
    } else {
      try {
        const r = await fetch(`${API_UPSTREAM}/v2/title/${encodeURIComponent(token)}/external`, {
          headers: API_KEY ? { 'X-API-Key': API_KEY } : {}, signal: AbortSignal.timeout(12_000),
        });
        if (r.ok) {
          const j = await r.json();
          if (j?.imdb_id) {
            imdb = String(j.imdb_id);
            if (j?.kind) type = j.kind === 'series' ? 'series' : 'movie';
          }
        }
        // A title can exist in the catalogue while its external IMDb mapping
        // is absent. Resolve by original/localized title + year before saying
        // "no source"; this distinguishes a missing mapping from zero torrents.
        if (!imdb) {
          try {
            const metaResponse = await fetch(`${API_UPSTREAM}/v2/title/${encodeURIComponent(token)}`, {
              headers: API_KEY ? { 'X-API-Key': API_KEY } : {},
              signal: AbortSignal.timeout(8_000),
            });
            if (metaResponse.ok) {
              const raw = await metaResponse.json();
              const meta = raw?.data && typeof raw.data === 'object' ? raw.data : raw;
              const metaTitle = String(meta?.title || meta?.name || '').trim();
              const originalTitle = String(meta?.original_title || meta?.originalTitle || '').trim();
              const year = Number(meta?.year || meta?.release_year) || 0;
              const kindHint = String(meta?.kind || meta?.type || '').toLowerCase();
              const metaKind = /series|tv/.test(kindHint) ? 'series' : 'movie';
              type = metaKind;
              const candidates = [...new Set([originalTitle, metaTitle].filter(Boolean))];
              for (const candidate of candidates) {
                const match = await suggestImdbForTitle(candidate, year, metaKind);
                if (match?.imdb) {
                  imdb = match.imdb;
                  console.info(`[stremio] token→IMDb fallback ${token} → ${imdb} (${candidate}, ${year || 'année inconnue'})`);
                  break;
                }
              }
            }
          } catch (fallbackError) {
            console.warn(`[stremio] token→IMDb fallback échec : ${String(fallbackError?.message || fallbackError).slice(0, 100)}`);
          }
        }
        if (imdb) {
          if (stremioTokenCache.size >= 5000) stremioTokenCache.delete(stremioTokenCache.keys().next().value);
          stremioTokenCache.set(token, { imdb, type, expiresAt: Date.now() + STREMIO_TOKEN_CACHE_TTL });
        }
      } catch (e) {
        console.warn(`[stremio] token→IMDb échec après ${Date.now() - lookupStartedAt}ms : ${String(e && e.message).slice(0, 90)}`);
      }
    }
  }
  // P57 P0-1 : cache serveur 6 h par (imdb:type:s:e) — les listes torrent sont
  // quasi stables (seeders varient, pas le contenu) et les addons publics
  // (Torrentio/MediaFusion/Comet) sont rate-limités ; mesuré prod 26/12 :
  // 0,7 s chaud vs ~5-12 s froid × 3 addons.
  const cacheKey = `st|${imdb}:${type}:${season}:${episode}`;
  const cachedStreams = resolveCacheGet(cacheKey);
  if (cachedStreams) {
    console.log(`[stremio] cache hit ${imdb} S${season}E${episode} → ${cachedStreams.count} torrent(s) in ${Date.now() - lookupStartedAt}ms`);
    return send(res, 200, JSON.stringify({ ...cachedStreams, cached: true }), cors);
  }
  if (!/^tt\d{5,12}$/.test(imdb)) {
    console.warn(`[stremio] aucun IMDb résolu pour token=${token || 'absent'} type=${type} — aucune requête addon envoyée`);
    return send(res, 400, JSON.stringify({ ok: false, error: 'IMDb introuvable : titre non résolu, aucun addon interrogé' }), cors);
  }
  const streamPath = type === 'movie' ? `stream/movie/${imdb}.json` : `stream/series/${imdb}:${season}:${episode}.json`;
  const addons = [
    { name: 'Torrentio', url: `https://torrentio.strem.fun/${streamPath}` },
    { name: 'MediaFusion', url: `https://mediafusion.elfhosted.com/${streamPath}` },
    { name: 'Comet', url: `https://comet.elfhosted.com/${streamPath}` },
  ];
  const settled = await Promise.allSettled(addons.map(a => fetchOneAddon(a.name, a.url, 12_000)));
  const merged = settled.flatMap(x => (x.status === 'fulfilled' ? x.value : []));
  // Dédoublonnage par infoHash (le premier addon à répondre garde la main),
  // puis tri qualité décroissante + seeders décroissants.
  const seen = new Set();
  const streams = merged.filter(s => {
    if (!s.url) return false;
    const k = s.infoHash || s.url;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).sort((a, b) => {
    const qa = parseInt(a.quality || '0', 10) || 0, qb = parseInt(b.quality || '0', 10) || 0;
    if (qb !== qa) return qb - qa;
    return (b.seeders || 0) - (a.seeders || 0);
  });
  console.log(`[stremio] ${imdb} S${season}E${episode} → ${streams.length} torrent(s) depuis ${addons.length} addons en ${Date.now() - lookupStartedAt}ms`);
  const stremioPayload = { ok: true, imdb, type, count: streams.length, streams };
  if (streams.length) resolveCachePut(cacheKey, stremioPayload, 'stremio');
  return send(res, 200, JSON.stringify(stremioPayload), cors);
}

async function handleVStream(req, res) {
  const origin = `http${(req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https') ? 's' : ''}://${req.headers.host || 'netfly.local'}`;
  const q = new URL(req.url, 'http://x').searchParams;
  const raw = q.get('url') || '';
  const warm = q.get('warm') === '1';
  const u = await safeUrl(raw);
  if (!u) return send(res, 400, 'url invalide', { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Range', 'Access-Control-Expose-Headers': 'Content-Length, Content-Range' };
  const key = u.toString();
  const hit = vstreamCache.get(key);
  // Phase 3.4 — TTL PAR ENTRÉE (60 s Northlive, 8 min ailleurs) : un master
  // dont le jeton est périmé n'est plus servi du cache.
  if (hit && Date.now() - hit.t < (hit.ttl || vstreamCacheTtl(key))) {
    hit.t = Date.now();
    const type = hit.type;
    const full = hit.buf;
    // Plage (ExoPlayer/mpv demandent des Range sur les MP4) : slice du buffer.
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d+)-(\d*)$/.exec(range);
      if (m) {
        const start = Number(m[1]);
        const end = m[2] ? Math.min(Number(m[2]), full.length - 1) : full.length - 1;
        if (start <= end && start < full.length) {
          res.writeHead(206, { ...SECURITY_HEADERS, ...cors, 'Content-Type': type, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${full.length}`, 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' });
          if (req.method === 'HEAD') return res.end();
          return res.end(full.subarray(start, end + 1));
        }
      }
    }
    res.writeHead(200, { ...SECURITY_HEADERS, ...cors, 'Content-Type': type, 'Content-Length': full.length, 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' });
    if (req.method === 'HEAD') return res.end();
    return res.end(full);
  }
  // 0.2 (mission 19/12, logs 502 à 13,4 s et 40,9 s) : un hoquet réseau amont
  // transitoire tuait le flux sans second essai — chaque échec est LOGUÉ
  // (hôte + statut + essai) et une seule reprise est tentée avant le 502.
  // Bloc 5.2 (mission 24/12) : les hôtes Northlive (northlive.lol et
  // node*.northlive.lol) exigent Referer https://northlive.lol/ ET une
  // empreinte TLS navigateur (fetch Node → 403 réel) — on passe par le
  // sidecar chrome124 via nlMediaFetch.
  const isNorthlive = /(^|\.)northlive\.lol$/i.test(u.hostname) || /node\d*\.northlive\.lol/i.test(u.hostname);
  const upstreamHeaders = {
    'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/124 Mobile Safari/537.36',
    ...(req.headers.range && !warm ? { Range: req.headers.range } : {}),
    // Phase 3 (Live) : certaines chaînes (Northlive) exigent le Referer
    // de LEUR site (pas celui du CDN) — transmis via &ref=<domaine>,
    // validé strictement pour ne jamais repartir vers un host interne.
    ...(safeRefHost(q.get('ref'))
      ? { Referer: `https://${safeRefHost(q.get('ref'))}/`, Origin: `https://${safeRefHost(q.get('ref'))}` }
      : { Referer: `${u.protocol}//${u.host}/` }),
  };
  let upstream = null;
  let lastErr = null;
  // Registre pour le warm (voir vstreamFetchActive) : ce fetch est le SEUL
  // autorisé pour cette URL — le préchauffage saute les URL actives.
  vstreamActiveFetch.set(key, Date.now());
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      if (isNorthlive) {
        // Referer FORCÉ à northlive.lol pour tous les flux Northlive (mission
        // Bloc 4/5), quel que soit le ref du client — le CDN ne connaît que lui.
        upstream = await nlMediaFetch(key, {
          referer: 'northlive.lol',
          headers: { ...(req.headers.range && !warm ? { Range: req.headers.range } : {}), Accept: '*/*' },
          timeoutMs: 30_000,
        });
      } else {
        // Phase 3.4 (Bloc F) — délai sur l'ENTÊTE seulement (time-to-first-
        // byte) : le corps streamé vers le lecteur ne doit pas être avorté au
        // bout de 30 s (VOD MP4 de plusieurs Go, segments live lents).
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(new Error('ttfb_timeout')), 30_000);
        try {
          upstream = await fetch(key, { headers: upstreamHeaders, redirect: 'follow', signal: ctrl.signal });
        } finally { clearTimeout(t); }
      }
      if (upstream.ok && upstream.body) break;
      console.warn(`[vstream] upstream ${upstream.status} host=${u.host} essai=${attempt}/2 url=${u.pathname.slice(0, 80)}`);
      if (upstream.status < 500 || attempt === 2) break; // 4xx : pas de reprise
    } catch (e) {
      lastErr = e;
      upstream = null;
      console.warn(`[vstream] échec réseau host=${u.host} essai=${attempt}/2 : ${String(e && e.message).slice(0, 90)}`);
    }
  }
  if (!upstream || !upstream.ok || !upstream.body) {
    const status = upstream ? upstream.status : (lastErr ? 504 : 502);
    return send(res, status || 502, `vstream upstream ${status}`, { 'Content-Type': 'text/plain', 'X-Vstream-Hop': 'retry-exhausted', ...cors });
  }
  try {
    const ct = upstream.headers.get('content-type') || '';
    const isPlaylist = /mpegurl/i.test(ct) || /\.m3u8(\?|$)/i.test(u.pathname);
    if (isPlaylist) {
      const text = await upstream.text();
      const type = vstreamTypeOf(key, ct);
      // FIX Phase 3 (QA 23/12, France 2) : on met en cache le texte DÉJÀ
      // RÉÉCRIT. L'ancien code stockait le texte BRUT du master : toute
      // requête suivante dans la TTL (hls.js du player, sonde, redémarrage)
      // recevait des URLs hébergeur absolues non chargeables (CORS) →
      // « la vidéo ne répond pas » → « Aucune source ne répond ». Les
      // playlists MEDIA restent non cachées (live-safe) et réécrites à chaud.
      const body = vstreamRewrite(text, origin, key);
      if (/#EXT-X-STREAM-INF/i.test(text)) vstreamCachePut(key, Buffer.from(body), type);
      res.writeHead(200, { ...SECURITY_HEADERS, ...cors, 'Content-Type': type, 'Cache-Control': 'no-store' });
      if (req.method === 'HEAD') return res.end();
      return res.end(body);
    }
    // Phase 3.4 (Bloc F) — STREAM-THROUGH pour les segments : l'ancien code
    // téléchargeait le segment ENTIERS avant de répondre (await arrayBuffer).
    // Constat réel 24/12 (Boomerang FHD, node3.northlive.lol) : segments de
    // 6,8 Mo — le player attendait le transfert COMPLET (jusqu'au timeout 30 s
    // → 502 → « Aucune source ne répond »), alors que le premier octet arrive
    // en ~1 s. On transmet désormais le corps à la volée (le player démarre
    // pendant le transfert) tout en le « tee »-ant dans le cache pour les
    // relectures/reprises — avec un plafond (VSTREAM_TEE_MAX) pour ne pas
    // évincer le LRU des petits segments ParaTV.
    const type = vstreamTypeOf(key, ct);
    const status = upstream.status === 206 ? 206 : 200;
    const headers = { ...SECURITY_HEADERS, ...cors, 'Content-Type': type, 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' };
    const contentRange = upstream.headers.get('content-range');
    if (status === 206 && contentRange) headers['Content-Range'] = contentRange;
    // Phase 3.4 — PAS de Content-Length en stream-through : le sidecar/amont
    // peut couper avant la fin (timeout lecture 25 s sur un nœud lent). Une
    // longueur déclarée non atteinte est une ERREUR DE PROTOCOLE en HTTP/2
    // (ERR_HTTP2_PROTOCOL_ERROR constaté réel en prod sur Boomerang FHD) ;
    // en chunked, une coupure amont est rétentable proprement par hls.js.
    if (req.method === 'HEAD') {
      res.writeHead(status, headers);
      try { upstream.body.cancel(); } catch { /* déjà fermé */ }
      return res.end();
    }
    res.writeHead(status, headers);
    console.log(`[vstream] stream START host=${u.host} status=${status} ct=${ct.slice(0, 40)} url=${u.pathname.slice(0, 40)}`);
    await new Promise((resolvePipe) => {
      const teeChunks = [];
      let teeTotal = 0;
      let bytesOut = 0;
      // Cache possible tant qu'on ne dépasse pas le plafond et qu'on connaît
      // la fin (taille déclarée ou fin de flux).
      let teeOk = !req.headers.range; // une requête Range partielle ne va pas en cache
      let done = false;
      const finish = () => { if (!done) { done = true; resolvePipe(); } };
      // undici livre un Web ReadableStream : conversion en flux Node pour
      // pipe + backpressure (pause/resume) vers la socket du lecteur.
      const reader = Readable.fromWeb(upstream.body);
      reader.on('error', (e) => { console.log(`[vstream] stream ERR host=${u.host} bytes=${bytesOut}: ${String(e && e.message).slice(0, 90)}`); try { res.end(); } catch { /* socket morte */ } finish(); });
      res.on('close', () => {
        console.log(`[vstream] res CLOSE host=${u.host} bytes=${bytesOut} destroyed=${reader.destroyed}`);
        // Le lecteur a avorté (navigation, changement de chaîne) : on coupe
        // l'amont pour libérer le nœud Northlive (segment de 7 Mo inutile).
        try { reader.destroy(); } catch { /* déjà détruit */ }
        finish();
      });
      reader.on('data', (chunk) => {
        bytesOut += chunk.length;
        if (teeOk) {
          teeTotal += chunk.length;
          if (teeTotal > VSTREAM_TEE_MAX) { teeOk = false; teeChunks.length = 0; }
          else teeChunks.push(chunk);
        }
        // backpressure : write() false → on met en pause le lecteur amont
        const ok = res.write(chunk);
        if (!ok) {
          reader.pause();
          res.once('drain', () => reader.resume());
        }
      });
      reader.on('end', () => {
        console.log(`[vstream] stream done host=${u.host} bytes=${bytesOut} tee=${teeOk ? teeTotal : 'off'} status=${status}`);
        if (teeOk && teeTotal > 0) vstreamCachePut(key, Buffer.concat(teeChunks), type);
        res.end();
        finish();
      });
    });
    return;
  } catch (e) {
    console.warn(`[vstream] stream CATCH host=${u.host} : ${String(e && e.message).slice(0, 120)}`);
    // En-têtes déjà envoyés (stream-through) : impossible de renvoyer un statut
    // propre — on coupe simplement la connexion (le player retentera le segment).
    if (res.headersSent) { try { res.end(); } catch { /* socket morte */ } return; }
    return send(res, 502, `vstream error ${String(e && e.message).slice(0, 120)}`, { 'Content-Type': 'text/plain', ...cors });
  } finally {
    vstreamActiveFetch.delete(key);
    if (warm) vstreamWarm(key, origin);
  }
}
// =======================================================================

// === LIVE TV (Phase 3) ===================================================
// Sources : catalogue live amont (/live/channels, ParaTV/Samsung via l'API
// Flask) + Northlive (flux, si NORTHLIVE_API_KEY est configurée côté serveur,
// JAMAIS dans le bundle) + EPG XMLTVFr pré-compilé (data/live/epg.json.gz,
// régénéré chaque nuit par scripts/live-epg-build.mjs / workflow Actions).
// Le navigateur ne voit jamais la clé Northlive ni l'api_key amont : il parle
// uniquement à /api/v2/live/* sur notre propre domaine.
const REPO_DIR = path.dirname(fileURLToPath(import.meta.url));
const LIVE_EPG_FILE = path.join(REPO_DIR, 'data', 'live', 'epg.json.gz');
const LIVE_EPG_URL = (process.env.LIVE_EPG_URL || '').trim();
// Bloc 4.1 (mission 24/12) : la clé Northlive est STRICTEMENT serveur.
// Phase 5.1 (P0-1) : la constante en dur est SUPPRIMÉE — la clé ne vit plus
// que dans la variable d'environnement Railway NORTHLIVE_API_KEY (créée
// préalablement avec la même valeur : zéro interruption de service). Rien ne
// sort jamais dans le bundle client ni dans les réponses BFF : le navigateur
// ne parle qu'à /api/v2/live/* sur notre propre domaine.
const NORTHLIVE_API_KEY = (process.env.NORTHLIVE_API_KEY || '').trim();
if (!NORTHLIVE_API_KEY) console.warn('[server] NORTHLIVE_API_KEY absente : les chaînes Northlive seront indisponibles (catalogue ParaTV seul).');
const NORTHLIVE_API = 'https://northlive.lol/api/v1/index.php';
const NORTHLIVE_ORIGIN = 'https://northlive.lol';
const NORTHLIVE_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// --- Bloc 4.1 (mission 24/12) — sidecar TLS « chrome124 » -----------------
// Constat réel du jour (sondes scripts/northlive_probe*.mjs/.py) : les nœuds
// MÉDIA Northlive (node*.northlive.lol/api/tv_proxy.php) refusent toute
// empreinte TLS non navigateur — Node fetch/undici → 403, urllib Python → 403,
// agent Node à ciphers « chrome-like » → socket reset — alors que curl_cffi
// impersonate="chrome124" obtient 200 + #EXTM3U (m3u8 ET segments). Le BFF
// délègue donc les requêtes MÉDIA Northlive à ce sidecar local :
// 127.0.0.1 uniquement, GET uniquement, aucun secret (le sidecar ne fait que
// rejouer des URL média déjà construites ici). Indispensable : le proxy
// /vstream du BFF fetch aussi ces nœuds pour le lecteur (Bloc 5.2).
const NL_SIDECAR_PORT = Number(process.env.NL_SIDECAR_PORT || 9467);
const NL_SIDECAR_URL = `http://127.0.0.1:${NL_SIDECAR_PORT}`;
let nlSidecarUp = false;
let nlSidecarError = '';
// Phase 4 (Bloc 1) — compteur de relances (backoff) : avant ce fix, un crash
// du sidecar (OOM, curl_cffi killé, update python) dégradait le média
// Northlive en silence jusqu'au REBOOT complet du conteneur.
let nlSidecarRespawns = 0;
let nlSidecarRespawnTimer = null;
function nlSpawnSidecar() {
  // Candidats : venv déterministe du build (nixpacks), python3, python.
  // La réussite est marquée par l'événement 'spawn' de Node (l'appel spawn()
  // retourne un handle MÊME si le binaire est absent : l'erreur ENOENT arrive
  // en asynchrone — d'où le chaînage sur 'spawn'/'error').
  const candidates = [
    process.env.NL_PYTHON,
    '/app/.nl-venv/bin/python',
    'python3',
    'python',
  ].filter(Boolean);
  const args = [path.join(REPO_DIR, 'scripts', 'northlive-sidecar.py')];
  const env = { ...process.env, NL_SIDECAR_PORT: String(NL_SIDECAR_PORT) };
  const tryNext = (i) => {
    if (i >= candidates.length) {
      nlSidecarError = `aucun interpréteur python disponible (${candidates.join(', ')})`;
      return;
    }
    try {
      const child = spawn(candidates[i], args, { stdio: ['ignore', 'inherit', 'inherit'], env });
      child.on('error', (e) => {
        nlSidecarError = `${candidates[i]} : ${String(e && e.message).slice(0, 90)}`;
        console.warn(`[live] sidecar ${candidates[i]} indisponible (${nlSidecarError}) — essai suivant`);
        tryNext(i + 1);
      });
      child.on('spawn', () => {
        nlSidecarError = '';
        nlSidecarRespawns = 0; // spawn réussi → le backoff repart de zéro
        console.log(`[live] sidecar Northlive lancé (${candidates[i]}, port ${NL_SIDECAR_PORT})`);
      });
      child.on('exit', (c) => {
        nlSidecarUp = false;
        if (c && c !== 0) nlSidecarError = `sidecar quitté (code ${c}) — curl_cffi absent ?`;
        // Phase 4 (Bloc 1) — RESPAWN avec backoff 10 s → plafonné 5 min. Le
        // health-check 30 s existant ne fait que OBSERVER ; lui seul ne
        // relançait jamais le process.
        nlSidecarRespawns += 1;
        const delay = Math.min(10_000 * nlSidecarRespawns, 300_000);
        console.warn(`[live] sidecar quitté (code ${c}) — relance dans ${Math.round(delay / 1000)} s (tentative ${nlSidecarRespawns})`);
        if (nlSidecarRespawnTimer) clearTimeout(nlSidecarRespawnTimer);
        nlSidecarRespawnTimer = setTimeout(() => { try { nlSpawnSidecar(); } catch (e) { console.warn(`[live] sidecar relance échouée : ${String(e && e.message).slice(0, 90)}`); } }, delay);
      });
    } catch (e) {
      nlSidecarError = `${candidates[i]} : ${String(e && e.message).slice(0, 90)}`;
      tryNext(i + 1);
    }
  };
  tryNext(0);
}
async function nlSidecarCheck() {
  try {
    const r = await fetch(`${NL_SIDECAR_URL}/health`, { signal: AbortSignal.timeout(1500) });
    nlSidecarUp = r.ok;
  } catch { nlSidecarUp = false; }
  return nlSidecarUp;
}
// Vérification légère toutes les 30 s (coût ~0) + rattrapage au boot : le
// sidecar met ~1-2 s à écouter ; sans le rattrapage /status affichait
// « sidecar: false » pendant 30 s après chaque déploiement.
nlSidecarCheck();
for (const ms of [2_000, 6_000]) setTimeout(() => void nlSidecarCheck(), ms);
setInterval(() => void nlSidecarCheck(), 30_000);
/** Fetch d'une URL MÉDIA Northlive avec empreinte navigateur (sidecar).
 *  Les en-têtes (Range notamment) sont transmis tels quels au sidecar. */
async function nlMediaFetch(url, { referer = 'northlive.lol', headers = {}, timeoutMs = 25_000 } = {}) {
  // Phase 3.4 (Bloc F) — le délai ne porte plus que sur l'ENTÊTE de réponse
  // (time-to-first-byte). L'ancien AbortSignal.timeout(timeoutMs) tuait aussi
  // le CORPS : un segment Northlive de 6,8 Mo qui mettait >30 s à transiter
  // était avorté en pleine lecture → 502 côté /vstream → « Aucune source ne
  // répond ». Désormais : abort si l'entête n'arrive pas à temps, puis le
  // corps coule librement (borné par les timeouts socket et le lecteur).
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('ttfb_timeout')), timeoutMs);
  try {
    if (nlSidecarUp) {
      const b64 = Buffer.from(url).toString('base64url');
      const r = await fetch(`${NL_SIDECAR_URL}/get?url=${encodeURIComponent(b64)}&ref=${encodeURIComponent(referer)}`, { headers, signal: controller.signal });
      return r;
    }
    // Repli : fetch direct (l'API JSON passe ; les nœuds média peuvent 403).
    return await fetch(url, { headers: { 'User-Agent': NORTHLIVE_UA, Referer: referer ? `https://${referer}/` : undefined, Origin: referer ? `https://${referer}` : undefined, ...headers }, signal: controller.signal, redirect: 'follow' });
  } finally {
    clearTimeout(timer);
  }
}

// Normalisation d'appariement EPG ↔ catalogue (identique côté build script) :
// minuscule sans accent, préfixe numérique (« 1. TF1 ») retiré, tout non
// alphanumérique supprimé.
function liveNorm(s) {
  let out = String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  out = out.replace(/^\s*\d{1,4}\s*[.)\-–]\s*/, '');
  return out.replace(/[^a-z0-9+]/g, '');
}

let liveEpgPromise = null;
let liveEpg = null; // { byName: Map(norm -> epgId), channels: Map(epgId -> {n,i,p}) }
async function loadLiveEpg() {
  if (liveEpgPromise) return liveEpgPromise;
  liveEpgPromise = (async () => {
    try {
      let raw;
      if (LIVE_EPG_URL) {
        const r = await fetch(LIVE_EPG_URL, { signal: AbortSignal.timeout(60_000) });
        if (!r.ok) throw new Error(`LIVE_EPG_URL HTTP ${r.status}`);
        raw = Buffer.from(await r.arrayBuffer());
      } else {
        raw = fs.readFileSync(LIVE_EPG_FILE);
      }
      const json = JSON.parse(zlib.gunzipSync(raw).toString('utf8'));
      const byName = new Map();
      // Phase 3.3 (Bloc C) — index CANONIQUE des noms EPG : la correspondance
      // exacte sur le nom canonisé (suffixes qualité/serveur/pays retirés)
      // remplace l'ancien fuzzy « sous-chaîne » qui fusionnait des chaînes
      // DISTINCTES (constat réel : « NICKELODEON JUNIOR FR HD » attrapait
      // l'id de « Nickelodeon » car nickelodeon ⊂ nickelodeonjuniorfrhd — la
      // chaîne Nickelodeon Junior disparaissait du catalogue).
      const byCanon = new Map();
      const channels = new Map();
      for (const [id, c] of Object.entries(json.channels || {})) {
        channels.set(id, c);
        for (const n of c.n || []) {
          const k = liveNorm(n);
          if (k && !byName.has(k)) byName.set(k, id);
          const kc = nlCanonName(n);
          if (kc && !byCanon.has(kc)) byCanon.set(kc, id);
        }
      }
      liveEpg = { generated_at: json.generated_at, byName, byCanon, channels };
      console.log(`[live] EPG chargé : ${channels.size} chaînes (XMLTVFr ${json.generated_at || 'n/a'})${LIVE_EPG_URL ? ' via LIVE_EPG_URL' : ' via data/live/epg.json.gz'}`);
      return liveEpg;
    } catch (e) {
      console.warn(`[live] EPG indisponible (${String(e && e.message).slice(0, 100)}) — repli « Programme non renseigné »`);
      liveEpg = null;
      return null;
    }
  })();
  return liveEpgPromise;
}

function liveEpgIdFor(name) {
  if (!liveEpg) return null;
  const k = liveNorm(name);
  if (!k) return null;
  // 1) nom brut normalisé : exact uniquement.
  if (liveEpg.byName.has(k)) return liveEpg.byName.get(k);
  // 2) nom CANONISÉ (suffixes technique/pays retirés) : exact uniquement.
  const kc = nlCanonName(name);
  if (kc && liveEpg.byCanon.has(kc)) return liveEpg.byCanon.get(kc);
  // 3) repli PRUDENT : préfixe strict (l'un est préfixe de l'autre), avec
  //    noms assez longs (≥ 8) et un écart ≤ 3 caractères — « tf1 » ne matche
  //    plus « tf1series », « nickelodeon » ne capture plus « nickelodeonjunior ».
  for (const [key, id] of liveEpg.byCanon) {
    if (key.length >= 8 && (kc || '').length >= 8) {
      const diff = Math.abs(key.length - kc.length);
      if (diff <= 3 && (kc.startsWith(key) || key.startsWith(kc))) return id;
    }
  }
  return null;
}

/** Programme « maintenant » + « suivant » pour un id EPG, à l'instant T. */
function liveEpgNowNext(epgId, nowSec = Math.floor(Date.now() / 1000)) {
  const c = liveEpg && liveEpg.channels.get(epgId);
  const progs = (c && Array.isArray(c.p)) ? c.p : [];
  let now = null, next = null;
  for (const p of progs) {
    if (p[0] <= nowSec && p[1] > nowSec) { now = p; continue; }
    if (p[0] > nowSec) { next = p; break; }
  }
  const shape = (p, refStart) => p ? ({
    title: p[2], desc: p[3] || '', category: (p[4] || '').split('|')[0] || '',
    icon: p[5] || '', start: p[0], stop: p[1], duration_min: Math.max(1, Math.round((p[1] - p[0]) / 60)),
    progress_pct: refStart ? Math.min(100, Math.max(0, Math.round(((nowSec - p[0]) / Math.max(1, p[1] - p[0])) * 100))) : undefined,
    est_en_cours: Boolean(refStart),
  }) : null;
  return { now: shape(now, now), next: shape(next, 0) };
}

// --- Catalogue live fusionné (amont ParaTV + Northlive) ------------------
const LIVE_CAT_TTL = 15 * 60 * 1000;
const liveCatCache = { t: 0, v: null, inflight: null };
// Phase 3.4 (Bloc A) — CONSTRUCTION décorrélée du chargement : la reconstruction
// (amont ParaTV + 18 pages Northlive + Mewdew + dédup + appariement EPG) prend
// 15-25 s mesuré réel. Elle ne doit JAMAIS être payée par une requête quand un
// catalogue (même périmé) est disponible : les requêtes reçoivent le cache
// périmé INSTANTANÉMENT pendant qu'un worker reconstruit en arrière-plan.
/** Phase 3.5 (Bloc 0/3) — fenêtre de RÉVEIL Railway plan Free : le service
 *  amont (netfly-api-temp) s'endort après ~5 min d'inactivité ; sa première
 *  requête de réveil traîne 30-60 s (cold start réel mesuré : 4-12 s, jusqu'à
 *  60 s sur un nœud froid). Un seul fetch sans retry = catalogue amont à 0
 *  pendant un cycle TTL complet → « 0 chaîne », « À la une » vide, fiches 404
 *  (panne réelle 24/12 15:58-16:12). On retente dans la fenêtre de réveil :
 *  2 reprises après 8 s / 15 s (30_000 s timeout inchangé par tentative). */
async function fetchUpstreamChannelsWithWake() {
  const delays = [0, 8_000, 15_000];
  let lastErr = '';
  for (const d of delays) {
    if (d) await new Promise((res) => setTimeout(res, d));
    try {
      const r = await fetch(`${API_UPSTREAM}/live/channels`, {
        headers: { 'X-API-Key': API_KEY }, signal: AbortSignal.timeout(30_000),
      });
      if (r.ok) return r.json();
      lastErr = `HTTP ${r.status}`;
      // 502/503/504 = réveil en cours : on retente ; 401/404 = inutile.
      if (r.status !== 502 && r.status !== 503 && r.status !== 504) break;
    } catch (e) {
      lastErr = String(e && e.message).slice(0, 90);
    }
  }
  console.warn(`[live] catalogue amont injoignable après reprises de réveil : ${lastErr}`);
  return null;
}

async function buildLiveCatalog() {
  {
    const channels = [];
    // 1) Catalogue amont (ParaTV/Samsung, ~3 400 chaînes M3U8 directs).
    if (API_UPSTREAM && API_KEY) {
      try {
        const j = await fetchUpstreamChannelsWithWake();
        if (j) {
          const list = Array.isArray(j?.all_channels) ? j.all_channels : [];
          for (const c of list) {
            if (!c?.name || !c?.player_url) continue;
            // Bloc C — libellé de catégorie ramené sur le set FERMÉ
            // (« Cuisine & auto » → Divertissement, « Films » → Cinéma…).
            // category_id amont CONSERVÉ tel quel : le filtrage Enfant
            // (kids/anime) en dépend — non-régression.
            channels.push({
              ...c,
              category: liveCategoryLabel(c.category, c.name),
              source: 'paratv', slug: String(c.newsid || c.name).slice(0, 80), epgId: null,
            });
          }
        }
      } catch (e) {
        console.warn(`[live] catalogue amont injoignable : ${String(e && e.message).slice(0, 90)}`);
      }
    }
    // 2) Northlive — catalogue COMPLET (mission 4.2 : toutes les pages).
    //    Sonde réelle du jour : 889 chaînes / 18 pages (per_page 50) · l'API
    //    JSON répond au fetch Node standard (seuls les nœuds MÉDIA exigent le
    //    sidecar TLS). Pipelines résolus au clic, jamais d'URL m3u8 ni
    //    d'api_key exposées au client.
    //    Phase 3.4 (Bloc A) — pages 2..N récupérées EN PARALLÈLE (paquets de
    //    6) : l'ancienne boucle séquentielle faisait jusqu'à 30 × (latence
    //    amont) — jusqu'à plusieurs MINUTES quand l'amont rame, c'était LA
    //    cause des « Chauds maintenant » à ~10 min sans cache.
    let northliveCount = 0;
    if (NORTHLIVE_API_KEY) {
      const nlHeaders = {
        Accept: 'application/json',
        Referer: `${NORTHLIVE_ORIGIN}/`,
        Origin: NORTHLIVE_ORIGIN,
        'User-Agent': NORTHLIVE_UA,
        'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
      };
      const nlPushItems = (items) => {
        for (const it of items) {
          const slug = String(it?.slug || '').trim();
          const name = String(it?.name || '').trim();
          if (!slug || !name) continue;
          const [cat, catId] = nlCategoryOf(name, it?.category);
          channels.push({
            name, newsid: `nl-${slug}`, slug: `nl-${slug}`, logo: String(it?.logo || ''),
            category: cat, category_id: catId,
            country: nlCountryOf(name, slug, it?.country) || null,
            country_code: nlCountryOf(name, slug, it?.country),
            player_url: String(it?.player_url || ''), url: '', live: true,
            source: 'northlive', epgId: null,
          });
          northliveCount++;
        }
      };
      const nlFetchPage = async (page, attempt = 1) => {
        try {
          const queryUrl = `${NORTHLIVE_API}?route=tv&api_key=${encodeURIComponent(NORTHLIVE_API_KEY)}&page=${page}&per_page=50`;
          const requestOptions = { headers: nlHeaders, signal: AbortSignal.timeout(15_000) };
          let r = await fetch(queryUrl, requestOptions);
          // Some Northlive deployments accept the same credential as Bearer
          // even when the query-key form is rejected. Retry once, without
          // placing the credential in the URL a second time.
          if (r.status === 401) {
            const bearerHeaders = { ...nlHeaders, Authorization: `Bearer ${NORTHLIVE_API_KEY}` };
            const bearerUrl = `${NORTHLIVE_API}?route=tv&page=${page}&per_page=50`;
            r = await fetch(bearerUrl, { headers: bearerHeaders, signal: AbortSignal.timeout(15_000) });
          }
          // Phase 3.4 — 5xx transitoire réel (24/12 : page 1 → HTTP 500 alors
          // que la même URL répond 200 via curl 10 s plus tard) : UNE reprise
          // après 2 s avant d'abandonner la page.
          // Phase 3.5 (Bloc 0) — DEUX reprises (2 s puis 8 s) : la fenêtre
          // 5xx Northlive a duré >10 s le 24/12 (page 1 échouée = catalogue
          // privé de 891 chaînes Northlive).
          if (!r.ok) {
            if (r.status >= 500 && attempt <= 2) {
              await new Promise((res) => setTimeout(res, attempt === 1 ? 2000 : 8000));
              return nlFetchPage(page, attempt + 1);
            }
            // Diagnostic Northlive (sans secret) : le corps et les en-têtes d'erreur
            // distinguent une clé rejetée d'un refus réseau/IP côté fournisseur.
            let diagnostic = '';
            try {
              const rawError = await r.clone().text();
              let safeError = '';
              try {
                const parsed = JSON.parse(rawError);
                const fields = ['error', 'message', 'detail', 'code', 'status']
                  .filter((k) => parsed && typeof parsed[k] === 'string' || typeof parsed?.[k] === 'number')
                  .map((k) => `${k}=${String(parsed[k]).slice(0, 100)}`);
                safeError = fields.join(' ');
              } catch {
                safeError = rawError.replace(NORTHLIVE_API_KEY, '[REDACTED]').replace(/api_key=[^&\s]+/gi, 'api_key=[REDACTED]').slice(0, 120);
              }
              diagnostic = ` ct=${r.headers.get('content-type') || '-'} server=${r.headers.get('server') || '-'} www-auth=${r.headers.get('www-authenticate') || '-'} cf-ray=${r.headers.get('cf-ray') || '-'} body=${safeError.replace(/[\\r\\n]+/g, ' ').slice(0, 180)}`;
            } catch {}
            console.warn(`[live] northlive page ${page} HTTP ${r.status}${diagnostic}`);
            return null;
            return null;
          }
          const j = await r.json();
          const items = Array.isArray(j?.data) ? j.data : (Array.isArray(j?.items) ? j.items : (Array.isArray(j?.channels) ? j.channels : []));
          return { items, totalPages: Number(j?.pagination?.total_pages || j?.meta?.total_pages || 0) };
        } catch (e) {
          if (attempt <= 2) {
            await new Promise((res) => setTimeout(res, attempt === 1 ? 2000 : 8000));
            return nlFetchPage(page, attempt + 1);
          }
          console.warn(`[live] northlive page ${page} échec : ${String(e && e.message).slice(0, 80)}`);
          return null;
        }
      };
      try {
        // Page 1 d'abord : elle révèle total_pages pour paralléliser le reste.
        const p1 = await nlFetchPage(1);
        if (p1) {
          nlPushItems(p1.items);
          const totalPages = Math.min(p1.totalPages || 1, 30);
          if (p1.items.length && totalPages > 1 && northliveCount < 2000) {
            const restPages = [];
            for (let p = 2; p <= totalPages && northliveCount < 2000; p++) restPages.push(p);
            const BATCH = 6;
            for (let i = 0; i < restPages.length; i += BATCH) {
              const results = await Promise.all(restPages.slice(i, i + BATCH).map(nlFetchPage));
              for (const res of results) if (res) nlPushItems(res.items);
            }
          }
        }
        console.log(`[live] northlive : ${northliveCount} chaînes récupérées (catalogue complet, pages parallèles)`);
      } catch (e) {
        console.warn(`[live] northlive injoignable : ${String(e && e.message).slice(0, 90)}`);
      }
    }
    // 3) Appariement EPG par nom normalisé (nom brut puis nom canonisé).
    await loadLiveEpg();
    let matched = 0;
    for (const c of channels) {
      c.epgId = liveEpgIdFor(c.name) || liveEpgIdFor(nlCanonName(c.name));
      if (c.epgId) matched++;
    }
    // 3.5) Phase 3.3 (Bloc B/C) — enrichissement Mewdew : la liste publique
    // https://mewdew.tv/api/chaines (819 chaînes) fournit logo webp, pays et
    // catégorie pour les chaînes FR/BE/CH/CA. Appariement par nom canonisé.
    // Sans clé, sans empreinte TLS (API JSON publique) ; échec = non bloquant.
    let mewdewByCanon = new Map();
    try {
      const r = await fetch('https://mewdew.tv/api/chaines', {
        headers: { Accept: 'application/json', 'User-Agent': NORTHLIVE_UA }, signal: AbortSignal.timeout(15_000),
      });
      if (r.ok) {
        const j = await r.json();
        for (const ch of (Array.isArray(j?.chaines) ? j.chaines : [])) {
          const nom = String(ch?.nom || '').trim();
          if (!nom) continue;
          const kc = nlCanonName(nom);
          if (!kc || mewdewByCanon.has(kc)) continue;
          mewdewByCanon.set(kc, {
            logo: ch?.logo?.src ? `https://mewdew.tv${ch.logo.src}` : '',
            country: String(ch?.pays || '').trim(),
            category: String(ch?.cat || '').trim(),
          });
        }
        console.log(`[live] mewdew : ${mewdewByCanon.size} entrées (logos/pays/catégories)`);
      } else console.warn(`[live] mewdew HTTP ${r.status} — enrichissement ignoré`);
    } catch (e) {
      console.warn(`[live] mewdew injoignable (${String(e && e.message).slice(0, 80)}) — enrichissement ignoré`);
    }

    // 4) Bloc 3 — DÉDUPLICATION : une seule entité logique par chaîne, les
    //    flux doublons deviennent `sources[]` (comme les sources d'un film
    //    VOD). Une seule carte par chaîne dans les rangées / hero / grille.
    const groups = new Map();
    for (const c of channels) {
      const k = nlCanonKey(c);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(c);
    }
    const preDedup = channels.length;
    const merged = [];
    for (const members of groups.values()) {
      // Chaîne canonique : ParaTV avec logo > ParaTV > Northlive avec logo >
      // Northlive ; sinon la première. Le nom d'affichage est nettoyé des
      // suffixes techniques (« TF1 FHD » → « TF1 ») quand on a un meilleur nom.
      const rank = (c) => (c.source === 'paratv' ? (c.logo ? 0 : 1) : (c.logo ? 2 : 3));
      members.sort((a, b) => rank(a) - rank(b));
      const head = members[0];
      if (head.source !== 'paratv') {
        const clean = String(head.name || '').replace(/\s*[-–]?\s*(fhd|fullhd|uhd|4k|hd|sd)\b\s*/i, ' ').replace(/\s{2,}/g, ' ').replace(/\s*[-–]\s*[a-z]\s*$/i, '').trim();
        if (clean && clean.length >= 2 && members.some((m) => m !== head)) head.name = clean;
      }
      // Phase 3.3 (Blocs B/C) — PROPAGATION membres → tête : logo, pays et
      // catégorie du premier membre qui les porte. Constat réel : 482 chaînes
      // Northlive « France » perdaient leur pays dès qu'une tête ParaTV les
      // absorbait (d'où FR-18 dans les filtres au lieu de FR-900+).
      for (const m of members) {
        if (!head.logo && m.logo) head.logo = m.logo;
        if (!head.country_code && m.country_code) { head.country_code = m.country_code; head.country = m.country || head.country; }
        if ((!head.category || head.category === 'Généralistes') && m.category && m.category !== 'Généralistes') {
          head.category = m.category; head.category_id = m.category_id || head.category_id;
        }
      }
      // Mewdew : logo + pays quand ni l'amont ni Northlive n'en ont.
      const mew = mewdewByCanon.get(nlCanonName(head.name)) || null;
      if (mew) {
        if (!head.logo && mew.logo) head.logo = mew.logo;
        if (!head.country_code && mew.country) {
          const cc = nlCountryOf('', '', mew.country);
          if (cc) { head.country_code = cc; head.country = mew.country; }
        }
      }
      // Bloc C.3 — préfixe numérique ParaTV retiré du NOM AFFICHÉ sur TOUTES
      // les têtes (« 12. Gulli » → « Gulli ») ; slugs et clés inchangés.
      const unnumbered = String(head.name || '').replace(/^\s*\d{1,4}\s*[.)\-–]\s*/, '').trim();
      if (unnumbered && unnumbered.length >= 2) head.name = unnumbered;
      head.sources = members.map((m, i) => {
        const q = nlQualityOf(m.slug) || nlQualityOf(m.name) || '';
        const letter = nlServerLetter(m.slug);
        const srv = letter ? `Serveur ${letter}` : (m.source === 'paratv' ? `Source ${i + 1}` : `Serveur ${i + 1}`);
        return {
          slug: m.slug, source: m.source || 'paratv',
          // player_url de CE flux (le head peut être northlive avec des
          // membres paratv — sans ça, la sonde viserait la mauvaise URL).
          player_url: m.player_url || '',
          label: [srv, q].filter(Boolean).join(' · ') || m.name,
          quality: q || undefined,
        };
      });
      merged.push(head);
    }
    channels.length = 0;
    channels.push(...merged);
    const dupMerged = preDedup - channels.length;
    // ── P0-6 (Phase 5.3) — NUMÉROS DE CHAÎNES STABLES + recherche par numéro ──
    // Demande utilisateur : « rechercher par numéros aussi, et que les numéros
    // restent fixes ». Attribution :
    //   · ParaTV : le préfixe NUMÉRIQUE du slug EST le numéro historique de la
    //     chaîne (`1_1__tf1` → 1, `3001_3001__tf1` → 3001) — identique au zapping.
    //   · Northlive (slug `nl-…`) : 5000 + hash FNV-1a du slug (mod 4000) —
    //     déterministe et immuable (même slug = même numéro, redémarrages et
    //     redéploiements compris). Collision → on avance d'un cran jusqu'à un
    //     numéro libre (dans l'ordre trié des slugs, donc reproductible).
    // La map `byNum` sert à la recherche « par numéro » côté /live/channels.
    {
      const used = new Set();
      const byNum = new Map();
      const fnv = (str) => {
        let h = 0x811c9dc5;
        for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
        return h >>> 0;
      };
      // Priorité aux chaînes FRANÇAISES pour les préfixes numériques : le
      // zapping attendu (« 1 » = TF1) — sinon le tri alphabétique des slugs
      // donnait « 1 » à Aniverse TV (`1_1__aniverse_tv` trié avant
      // `1_1__tf1`), TF1 tombant sur un numéro hashé (mesuré prod 26/12).
      const ordered = [...channels].sort((a, b) => {
        const frA = String(a.country_code || '') === 'FR' ? 0 : 1;
        const frB = String(b.country_code || '') === 'FR' ? 0 : 1;
        if (frA !== frB) return frA - frB;
        return String(a.slug).localeCompare(String(b.slug));
      });
      for (const c of ordered) {
        const mPre = /^\s*(\d{1,4})\s*[._-]/.exec(String(c.slug || ''));
        let num = mPre ? Number(mPre[1]) : 0;
        if (num > 0 && num < 5000) {
          if (used.has(num)) num = 0; // préfixe dupliqué (variante) : numéro hashé
        } else num = 0;
        if (!num) {
          num = 5000 + (fnv(String(c.slug)) % 4000);
          while (used.has(num) && num < 8999) num++;
          if (used.has(num)) num = 0; // extrêmement improbable : pas de numéro
        }
        if (num) { used.add(num); c.num = num; byNum.set(num, c.slug); }
      }
      liveNumIndex = byNum;
      const numbered = [...used].length;
      console.log(`[live] numéros de chaînes attribués : ${numbered}/${channels.length} (ParaTV préfixe, Northlive hash 5000+)`);
    }
    const v = {
      at: Date.now(), channels,
      bySlug: new Map(channels.map((c) => [c.slug, c])),
      byNewsid: new Map(channels.map((c) => [String(c.newsid || ''), c])),
      // Bloc 3 — routage des slugs MEMBRES : un slug absorbé par la fusion
      // (ancien doublon, variante Northlive) pointe vers sa chaîne canonique.
      // Les deep links (favoris, historique, cartes partagées) ne 404ent plus.
      byAnySlug: (() => {
        const m = new Map();
        for (const c of channels) {
          m.set(c.slug, c);
          m.set(String(c.newsid || ''), c);
          for (const s of (c.sources || [])) {
            if (!m.has(s.slug)) m.set(s.slug, c);
          }
        }
        return m;
      })(),
      northliveCount, matchedEpg: matched, dedupMerged: dupMerged,
    };
    // P56 (P0-2/P1-5, incident réel 26/12 11:51) — GARDE-FOU AMONTEMENT : un
    // build qui perd >40 % des chaînes (amont partiellement épuisé : 2881 → 809)
    // ne remplace JAMAIS un catalogue sain récent. Avant ce garde-fou, le
    // catalogue amputé restait en cache 15 min → « Northlive invisible ».
    const prevCat = liveCatCache.v;
    if (prevCat && prevCat.channels.length >= 500 && channels.length < prevCat.channels.length * 0.6) {
      console.warn(`[live] catalogue amputé ignoré : ${channels.length} chaînes vs ${prevCat.channels.length} en cache — l'ancien reste servi, nouvelle tentative au prochain cycle`);
      return prevCat;
    }
    liveCatCache.v = v;
    liveCatCache.t = Date.now();
    console.log(`[live] catalogue fusionné : ${channels.length} chaînes logiques (amont+nl brutes ${preDedup} · dédup ${dupMerged} · northlive ${northliveCount} · EPG apparié ${matched})`);
    return v;
  }
}
// Phase 3.4 (Bloc A) — chargement « jamais > 2 s » :
//  · cache frais        → servi immédiatement (chemin nominal, <1 ms) ;
//  · cache PÉRMÉ        → servi immédiatement (stale) + reconstruction en
//    tâche de fond (une seule à la fois) : aucune requête n'attend les
//    15-25 s de build ;
//  · AUCUN cache (boot) → on attend la construction, mais `maxWaitMs` borne
//    l'attente d'un appelant (le préchauffage au boot rend ce cas rare).
async function loadLiveCatalog({ maxWaitMs = 0 } = {}) {
  if (liveCatCache.v && Date.now() - liveCatCache.t < LIVE_CAT_TTL) return liveCatCache.v;
  noteJob('catalogue live : reconstruction');
  // Phase 3.5 (Bloc 0/3) — un build VIDE n'est plus un succès cachable : panne
  // réelle 24/12 15:58→16:12, le catalogue 0 (amont endormi) restait collé en
  // cache 15 min alors même que l'amont était réveillé. Désormais :
  //  · build vide → PAS de cache, cooldown 45 s (anti-tempête), la requête
  //    suivante retentera — le réveil de l'amont est donc récupéré automatiquement ;
  //  · build non vide → comportement inchangé (garde-fou anti-écrasement conservé).
  if (liveCatEmptyCooldown.t > Date.now() && liveCatCache.v && liveCatCache.v.channels.length > 0) return liveCatCache.v;
  if (liveCatCache.v) {
    if (!liveCatCache.inflight) {
      liveCatCache.inflight = buildLiveCatalog()
        .then((v) => {
          // Phase 3.4 — GARDE-FOU : une reconstruction qui aboutit à ZÉRO
          // chaîne (amont + Northlive indisponibles simultanément, 5xx réel
          // constaté 24/12) ne doit JAMAIS écraser le catalogue sain en cache
          // — sinon toutes les rangées/fiches 404 jusqu'au redémarrage.
          if (v.channels.length === 0 && liveCatCache.v && liveCatCache.v.channels.length > 0) {
            console.warn(`[live] reconstruction vide ignorée — catalogue sain conservé (${liveCatCache.v.channels.length} chaînes)`);
            return liveCatCache.v;
          }
          if (v.channels.length === 0) {
            // Phase 3.5 — cache vide déjà présent : on ne rafraîchit pas le
            // timestamp (rebuild 45 s au lieu de 15 min) pour sortir vite de l'état 0.
            return liveCatCache.v;
          }
          liveCatCache.v = v; liveCatCache.t = Date.now(); return v;
        })
        .catch((e) => {
          console.warn(`[live] reconstruction catalogue échouée — cache périmé conservé : ${String(e && e.message).slice(0, 110)}`);
          return liveCatCache.v;
        })
        .finally(() => { liveCatCache.inflight = null; });
    }
    return liveCatCache.v;
  }
  if (!liveCatCache.inflight) {
    if (liveCatEmptyCooldown.t > Date.now()) {
      // Phase 3.5 — juste après un build vide : réponse immédiate vide (les
      // rangées restent en squelette), la reconstruction repart au prochain appel
      // après cooldown — sans marteler les amonts en réveil.
      return buildLiveCatalog.__lastEmpty || { at: Date.now(), channels: [], bySlug: new Map(), byNewsid: new Map(), byAnySlug: new Map(), northliveCount: 0, matchedEpg: 0, dedupMerged: 0 };
    }
    liveCatCache.inflight = buildLiveCatalog()
      .then((v) => {
        if (!v.channels.length) {
          liveCatEmptyCooldown.t = Date.now() + 45_000;
          buildLiveCatalog.__lastEmpty = v;
          console.warn(`[live] catalogue reconstruit VIDE (amont/northlive indisponibles) — nouvelles tentatives dans 45 s`);
          return v;
        }
        buildLiveCatalog.__lastEmpty = null;
        liveCatCache.v = v; liveCatCache.t = Date.now(); return v;
      })
      .finally(() => { liveCatCache.inflight = null; });
  }
  if (maxWaitMs > 0) {
    return await Promise.race([
      liveCatCache.inflight,
      new Promise((resolve) => setTimeout(() => resolve(null), maxWaitMs)),
    ]);
  }
  return await liveCatCache.inflight;
}

// --- Résolution de flux Northlive v2 (mission 4.3 + Bloc 5) ---------------
// Pipeline officiel : player_url → PLAY_TOKEN (+ PRIMARY_SLUG, VARIANTS) →
// stream_auth → play_url → m3u8 avec pt=, VALIDÉ côté serveur (GET #EXTM3U
// via le sidecar TLS chrome124 — sans lui les nœuds média répondent 403,
// cause réelle des « Aucune source ne répond »). Si le serveur primaire ne
// répond pas, on essaie les VARIANTS dans l'ordre (Bloc 5.6) avant d'échouer.
// Cache 90 s (jetons ~300 s) ; échec → {ok:false, reason} propre.
const liveStreamCache = new Map();
// Phase 3.5 (Bloc 0/3) — cooldown anti-tempête après un build catalogue vide.
const liveCatEmptyCooldown = { t: 0 };
function nlExtractVariants(html) {
  try {
    const m = /const\s+VARIANTS\s*=\s*(\[[\s\S]*?\])\s*;/.exec(html);
    if (!m) return [];
    const arr = JSON.parse(m[1]);
    return Array.isArray(arr)
      ? arr.filter((v) => v && v.slug).map((v) => ({ slug: String(v.slug), label: String(v.label || ''), active: Boolean(v.active) }))
      : [];
  } catch { return []; }
}
/** Joue UN variant : stream_auth → play_url → validation m3u8 via sidecar. */
// Phase 3.4 (Bloc E/F) — validation du PREMIER segment d'une playlist média
// Northlive : certaines tranches de nœuds (node4 réel 24/12) servent un
// manifeste parfait puis RESET chaque gros segment (~1,4 Mo reçus sur 6-8 Mo,
// h2 « PROTOCOL_ERROR » / h1.1 « bytes missing »). On télécharge le premier
// segment via le sidecar ; la complétude est jugée sur content-length quand
// l'amont le déclare, sinon sur une coupure SANS fin de flux. Le segment
// validé est mis en cache — il servira au lecteur (démarrage instantané).
// Cas KALTURA (La3 réel) : la « playlist » du tv_proxy est un MASTER avec des
// variants imbriqués (index-s32/s44/s33.m3u8) — on descend d'un niveau avant
// de chercher un vrai segment média.
async function nlPlayVariant(token, variantSlug, { validate = true, attempts = 2, quick = false } = {}) {
  const post = (route, body) => fetch(`${NORTHLIVE_API}?route=${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', Referer: `${NORTHLIVE_ORIGIN}/`, Origin: NORTHLIVE_ORIGIN, 'User-Agent': NORTHLIVE_UA, 'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
  }).then((r) => r.json());
  let last = { ok: false, reason: 'variant non tenté' };
  // Phase 3.3 (Bloc A) : les nœuds média répondent parfois au-delà de la
  // première fenêtre (sonde 403/lente) — DEUX tentatives par variant avant de
  // conclure, la seconde rattrape les timeouts transitoires (Nick Junior réel).
  for (let a = 0; a < Math.max(1, attempts); a++) {
    const auth = await post('stream_auth', { play_token: token }).catch(() => null);
    if (!auth?.stream_auth) { last = { ok: false, reason: 'stream_auth refusé' }; continue; }
    const play = await post('play_url', { slug: variantSlug, play_token: token }).catch(() => null);
    if (!play?.success || !play?.url) { last = { ok: false, reason: play?.error || 'play_url refusé' }; continue; }
    let url = String(play.url);
    if (!/[?&]pt=/.test(url)) url += (url.includes('?') ? '&' : '?') + `pt=${encodeURIComponent(token)}`;
    if (!validate) return { ok: true, url, reason: '' };
    // Sonde réelle du m3u8 avec empreinte navigateur (sidecar) : c'est LA
    // validation qui manquait — un 403 CDN n'atteint plus jamais le lecteur.
    try {
      const r = await nlMediaFetch(url, { referer: 'northlive.lol', timeoutMs: 15_000, headers: { Accept: '*/*' } });
      if (!r.ok) { last = { ok: false, url, reason: `m3u8 HTTP ${r.status}` }; continue; }
      const m3u8buf = Buffer.from(await r.arrayBuffer());
      const head = m3u8buf.subarray(0, 512).toString('utf8');
      if (!/#EXTM3U/.test(head)) {
        const contentType = r.headers?.get?.('content-type') || 'unknown';
        const titleStart = head.toLowerCase().indexOf('<title');
        const titleOpen = titleStart >= 0 ? head.indexOf('>', titleStart) : -1;
        const titleClose = titleOpen >= 0 ? head.toLowerCase().indexOf('</title>', titleOpen + 1) : -1;
        const htmlTitle = titleClose > titleOpen ? head.slice(titleOpen + 1, titleClose).trim().slice(0, 60) : '';
        const hint = htmlTitle ? ': ' + htmlTitle : '';
        last = { ok: false, url, reason: 'réponse non-m3u8 (' + contentType + hint + ')' };
        continue;
      }
      // Manifest-only validation. No segment fetch or Render-side media cache.
      // The player requests all segments directly from the provider origin.
      return { ok: true, url, reason: '' };
    } catch (e) {
      last = { ok: false, url, reason: String(e && e.message).slice(0, 90) };
    }
  }
  return last;
}
async function northliveResolveStream(slug, playerUrlHint, { preferVariant = '', allowFallback = true, req = null, quick = false } = {}) {
  const cacheKey = preferVariant ? `${slug}::${preferVariant}` : slug;
  const cached = liveStreamCache.get(cacheKey);
  if (cached && Date.now() - cached.t < 90_000) return cached.v;
  const fail = (reason) => ({ ok: false, error: 'stream_indisponible', reason });
  try {
    const playerUrl = playerUrlHint || `${NORTHLIVE_API}?route=tv/${encodeURIComponent(slug)}/player&api_key=${encodeURIComponent(NORTHLIVE_API_KEY)}`;
    const page = await fetch(playerUrl, {
      headers: { 'User-Agent': NORTHLIVE_UA, Referer: 'https://mewdew.tv/', Origin: NORTHLIVE_ORIGIN, 'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(20_000),
    });
    if (!page.ok) return fail(`player HTTP ${page.status}`);
    const html = await page.text();
    const token = /PLAY_TOKEN\s*=\s*["']([^"']+)["']/.exec(html)?.[1] || '';
    const primary = /PRIMARY_SLUG\s*=\s*["']([^"']+)["']/.exec(html)?.[1] || slug;
    if (!token) return fail('PLAY_TOKEN introuvable');
    const variants = nlExtractVariants(html);
    // Ordre d'essai : variant demandé → primaire → variants actifs → variants restants.
    const order = [];
    if (preferVariant) order.push(preferVariant);
    order.push(primary);
    for (const v of variants) if (!order.includes(v.slug) && v.active) order.push(v.slug);
    if (allowFallback) for (const v of variants) if (!order.includes(v.slug)) order.push(v.slug);
    // Phase 3.3 (Bloc A) — variants essayés EN PARALLÈLE (5 max) : le premier
    // sain gagne. Le séquentiel mettait 12-20 s par variant mort : Nickelodeon
    // Junior dépassait le budget du lecteur avant même le premier variant sain.
    // Le journal reste complet : chaque variant avec son résultat honnête.
    // Phase 3.4 (Bloc E) — PREMIÈRE SAINNE GAGNE : la validation segment
    // (anti-nœud-tronqué) rend le diagnostic d'un variant mort LONG (node4 :
    // le segment pende 25-30 s avant le reset h2). La réponse part dès que la
    // première variante valide son segment ; les autres continuent en tâche
    // de fond et complètent le cache/journal (utilisé par le resolve suivant).
    const list = order.slice(0, 5);
    const tagged = list.map((vs) => nlPlayVariant(token, vs, { validate: true, quick })
      .then((r) => ({ slug: vs, label: variants.find((x) => x.slug === vs)?.label || '', ...r })));
    let winner = null;
    try {
      winner = await Promise.any(tagged.map((p) => p.then((r) => { if (!r.ok) throw new Error(r.reason || 'échec'); return r; })));
    } catch { /* aucune saine : diagnostic complet attendu ci-dessous */ }
    if (winner) {
      void Promise.allSettled(tagged).then((all) => {
        const triedFull = all.map((x, i) => ({
          slug: list[i],
          label: variants.find((v) => v.slug === list[i])?.label || '',
          ok: x.status === 'fulfilled' && x.value.ok,
          reason: x.status === 'fulfilled' ? (x.value.ok ? undefined : (x.value.reason || 'échec')) : String(x.reason && x.reason.message || 'échec').slice(0, 90),
        }));
        console.log(`[live] résolu ${slug} via ${winner.slug} — essais complets : ${triedFull.map((t) => `${t.slug}:${t.ok ? 'ok' : (t.reason || 'échec')}`).join(', ')}`);
        // Enrichit l'entrée de cache avec la liste complète des sources (le
        // client affiche « Serveur S/B » — utile au changement manuel).
        const entry = liveStreamCache.get(cacheKey);
        if (entry && entry.v && entry.v.ok) entry.v.sources = triedFull.filter((t) => t.ok).concat(triedFull.filter((t) => !t.ok).map((t) => ({ ...t, ok: false })));
      });
      const v = { ok: true, url: winner.url, upstream_url: winner.url, referer_required: true, expires_at: new Date(Date.now() + 90_000).toISOString(), active_variant: winner.slug, sources: [winner], media_proxy_disabled: true };
      liveStreamCache.set(cacheKey, { t: Date.now(), v });
      // Phase 3.3 (Bloc A) — PRÉCHAUFFE du flux résolu (comme la VOD) : le
      // master + les premiers segments entrent dans le cache /vstream via
      // le sidecar PENDANT que le lecteur démarre. Sans lui, le premier
      // segment traverse relais → BFF → sidecar → nœud à froid (> 25 s sur
      // les chaînes lentes — Canal Family réel) : le watchdog tuait la
      // lecture avant la première image.
      // Phase 3.4 — origine RÉELLE de la requête (le https forcé produisait
      // un master mis en cache avec des URLs https://127.0.0.1:8321 en local
      // — ERR_SSL_PROTOCOL_ERROR du lecteur ; en prod https partout, l'origine
      // correcte reste neutre). Même logique que handleVStream.
      // No Render-side warm-up: direct source URL is returned to the player.
      return v;
    }
    const all = await Promise.allSettled(tagged);
    const tried = all.map((x, i) => ({
      slug: list[i],
      label: variants.find((v) => v.slug === list[i])?.label || '',
      ok: x.status === 'fulfilled' && x.value.ok,
      reason: x.status === 'fulfilled' ? (x.value.ok ? undefined : (x.value.reason || 'échec')) : String((x.reason && x.reason.message) || 'échec').slice(0, 90),
    }));
    for (const t of tried) if (!t.ok) console.warn(`[live] northlive variant ${t.slug} injoignable (${t.reason})`);
    // Render egress is not a reliable validator for provider CDN URLs: some
    // Northlive nodes return 401/403 to the server-side TLS probe even though
    // the signed play_url can still be opened directly by the viewer's browser.
    // In that specific case, return the signed URL without fetching any media
    // bytes here. The browser/player talks directly to the provider; no HLS
    // manifest, segment, or logo is relayed through Render.
    const onlyServerForbidden = tried.length > 0 && tried.every((t) => /m3u8 HTTP (?:401|403)/i.test(String(t.reason || '')));
    if (onlyServerForbidden) {
      const fallbackSlug = preferVariant || primary || list[0] || slug;
      const fallback = await nlPlayVariant(token, fallbackSlug, { validate: false, quick });
      if (fallback.ok && fallback.url) {
        const variant = variants.find((v) => v.slug === fallbackSlug);
        const v = {
          ok: true,
          url: fallback.url,
          upstream_url: fallback.url,
          referer_required: true,
          expires_at: new Date(Date.now() + 90_000).toISOString(),
          active_variant: fallbackSlug,
          sources: [{ slug: fallbackSlug, label: variant?.label || fallbackSlug, ok: true, unverified: true }],
          media_proxy_disabled: true,
          unverified: true,
        };
        liveStreamCache.set(cacheKey, { t: Date.now(), v });
        console.warn(`[live] ${slug} : sidecar Render 401/403 — URL signée directe transmise au lecteur, sans relais média`);
        return v;
      }
    }
    return { ...fail(tried.length ? `aucun variant ne répond (${tried.map((t) => `${t.slug}: ${t.reason || 'ok'}`).join('; ')})` : 'aucun variant'), sources: tried };
  } catch (e) {
    return fail(String(e && e.message).slice(0, 120));
  }
}

// --- Bloc 5 — sonde ParaTV (placeholders [OFFLINE] détectés côté serveur) --
// Les flux ParaTV renvoient parfois un manifeste factice [OFFLINE] : le
// lecteur n'a plus à le découvrir tout seul, le BFF sonde le m3u8 de la même
// façon que son /vstream le fera (même Referer), et signale la source morte.
// Cache de sonde 45 s : ré-ouvrir une chaîne ne re-sonde pas inutilement.
const paratvProbeCache = new Map();
function paratvProbeCached(playerUrl) {
  const hit = paratvProbeCache.get(playerUrl);
  if (hit && Date.now() - hit.t < 45_000) return Promise.resolve(hit.v);
  return paratvProbe(playerUrl).then((v) => {
    paratvProbeCache.set(playerUrl, { t: Date.now(), v });
    return v;
  });
}
async function paratvProbe(playerUrl) {
  if (!/^https?:\/\//i.test(playerUrl || '')) return { ok: false, reason: 'chaîne sans flux' };
  let referer = 'https://www.google.com/';
  try { referer = `${new URL(playerUrl).protocol}//${new URL(playerUrl).host}/`; } catch { /* garde le défaut */ }
  try {
    const r = await fetch(playerUrl, { headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/124 Mobile Safari/537.36', Referer: referer, Accept: '*/*' }, signal: AbortSignal.timeout(6_000) });
    if (!r.ok) return { ok: false, reason: `HTTP ${r.status}` };
    const head = Buffer.from(await r.arrayBuffer()).subarray(0, 1024).toString('utf8');
    if (/\[OFFLINE\]/i.test(head)) return { ok: false, reason: 'flux [OFFLINE] (placeholder amont)' };
    if (!/#EXTM3U/.test(head)) return { ok: false, reason: 'réponse non-m3u8' };
    return { ok: true, reason: '' };
  } catch (e) {
    return { ok: false, reason: String(e && e.message).slice(0, 90) };
  }
}

// --- Handlers /api/v2/live/* ---------------------------------------------
function liveCors() {
  return { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
}
function liveChannelShape(c) {
  return {
    name: c.name, url: c.url || '', newsid: c.newsid, slug: c.slug, logo: c.logo || '',
    // P0-6 (Phase 5.3) : numéro de chaîne STABLE (ParaTV = préfixe du slug,
    // Northlive = hash immuable 5000+) affiché sur les cartes et cherchable.
    num: c.num || null,
    category: c.category || 'Direct', category_id: c.category_id || '',
    // Phase 5.1 (P0-1) — player_url RETIRÉ de la réponse : c'était la porte de
    // sortie de la clé Northlive (862 chaînes servaient api_key=… au client,
    // mesuré en prod le 25/12). Le lecteur et la Watch Party passent
    // exclusivement par /api/v2/live/stream/{slug} (resolve côté BFF).
    country: c.country ?? null, country_code: c.country_code ?? null, quality: c.quality, live: true,
    source: c.source || 'paratv', epgId: c.epgId || null,
    // Bloc 3 — sources multiples de la chaîne logique (self en premier),
    // SANS player_url : le serveur la garde pour ses sondes internes.
    sources: Array.isArray(c.sources) && c.sources.length > 1
      ? c.sources.map((s) => ({ slug: s.slug, source: s.source, label: s.label, quality: s.quality }))
      : undefined,
  };
}
async function handleLiveChannels(req, res, u) {
  const cat = await loadLiveCatalog();
  let list = cat.channels;
  const q = u.searchParams;
  const country = (q.get('country') || '').toUpperCase();
  const category = (q.get('category') || '').trim();
  const term = (q.get('q') || '').trim().toLowerCase();
  if (country) list = list.filter((c) => (c.country_code || '').toUpperCase() === country || (c.country || '').toUpperCase() === country);
  if (category && category !== 'all') list = list.filter((c) => (c.category || '').trim() === category || (c.category_id || '') === category);
  if (term) list = list.filter((c) =>
    (c.name || '').toLowerCase().includes(term)
    // P0-6 : recherche PAR NUMÉRO — « 1 » → TF1, « 5101 » → chaîne Northlive.
    || (Number.isFinite(c.num) && (String(c.num) === term || String(c.num).startsWith(term.replace(/^0+/, '') || ' ')))
  );
  const categories = {};
  for (const c of list) {
    const key = (c.category || 'Autres').trim();
    (categories[key] = categories[key] || []).push(liveChannelShape(c));
  }
  const body = { total: list.length, categories, all_channels: list.map(liveChannelShape) };
  return send(res, 200, JSON.stringify(body), { ...liveCors(), 'Cache-Control': 'public, max-age=300' });
}
async function handleLiveEpg(req, res, u) {
  await loadLiveEpg();
  const nowSec = Math.floor(Date.now() / 1000);
  const q = u.searchParams;
  const ids = (q.get('ids') || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 80);
  const from = Number(q.get('from')) || 0;
  const to = Number(q.get('to')) || 0;
  const out = {};
  for (const id of ids) {
    if (!liveEpg || !liveEpg.channels.has(id)) { out[id] = null; continue; }
    const base = liveEpgNowNext(id, nowSec);
    if (from && to) {
      const progs = (liveEpg.channels.get(id).p || []).filter((p) => p[1] > from && p[0] < to);
      out[id] = { ...base, list: progs.map((p) => ({ title: p[2], desc: p[3] || '', category: (p[4] || '').split('|')[0] || '', icon: p[5] || '', start: p[0], stop: p[1] })) };
    } else out[id] = base;
  }
  return send(res, 200, JSON.stringify({ server_now: nowSec, generated_at: liveEpg?.generated_at || null, epg: out }), { ...liveCors(), 'Cache-Control': 'public, max-age=30' });
}
// Chauds : programmes EN COURS dans les catégories à forte audience
// (Sport > Info > Cinéma), bonus prime time 19h-23h Paris + liste éditoriale.
const LIVE_HOT_NAMES = ['tf1', 'france2', 'm6', 'bfmtv', 'cnews', 'lci', 'beinsports1', 'canal+', 'rmcsport', 'eurosport1', 'w9', 'tmc', 'rmcdecouverte'];
// Phase 3.4 (Bloc A) — INSTANTANÉ « Chauds maintenant » précalculé :
// le scoring (parcours des ~2 800 chaînes × EPG) est fait en tâche de fond
// (boot + toutes les 4 min), jamais pendant la requête. La requête répond en
// <5 ms avec le dernier instantané — même périmé — tandis qu'une
// reconstruction est lancée si besoin (stale-while-revalidate).
const liveTrendingSnap = { t: 0, v: null, building: null };
// P56 (P1-5) — le scoring est CHUNKÉ avec yields : le parcours des ~2 900
// chaînes × programmes EPG + regex de catégorie restait UN BLOC SYNCHRONE
// (l'event loop muette 47 s au 26/12 13:02 collait au log « instantané
// trending reconstruit »). Boucle découpée par lots de 400 chaînes avec
// setImmediate entre chaque lot — les requêtes HTTP restent servies.
async function buildTrendingPayload(cat) {
  const nowSec = Math.floor(Date.now() / 1000);
  const parisHour = Number(new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', hour12: false, timeZone: 'Europe/Paris' }).format(nowSec * 1000));
  const scored = [];
  const chans = cat.channels;
  for (let i = 0; i < chans.length; i++) {
    if (i % 400 === 399) await new Promise((r) => setImmediate(r));
    const c = chans[i];
    if (!c.epgId) continue;
    const nn = liveEpgNowNext(c.epgId, nowSec);
    if (!nn.now) continue;
    const cats = String(nn.now.category || '').toLowerCase();
    let score = 0;
    if (/sport|match|foot|rugby|tennis|basket|course/.test(cats)) score += 5;
    else if (/info|actualité|journal|news|débat/.test(cats)) score += 3;
    else if (/film|cinéma|téléfilm/.test(cats)) score += 2;
    if (parisHour >= 19 && parisHour <= 23) score += 1;
    const n = liveNorm(c.name);
    if (LIVE_HOT_NAMES.some((h) => n.includes(h))) score += 1;
    if (score > 0) scored.push({ channel: c, score, now: nn.now, next: nn.next });
  }
  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, 24);
  return { total: top.length, items: top.map((x) => ({ ...liveChannelShape(x.channel), epg: { now: x.now, next: x.next } })), server_now: nowSec };
}
function refreshTrendingInBackground() {
  if (liveTrendingSnap.building) return liveTrendingSnap.building;
  liveTrendingSnap.building = (async () => {
    const cat = await loadLiveCatalog();
    if (!cat) return;
    await loadLiveEpg();
    liveTrendingSnap.v = await buildTrendingPayload(cat);
    liveTrendingSnap.t = Date.now();
    console.log(`[live] instantané trending reconstruit : ${liveTrendingSnap.v.total} chaînes (${new Date().toISOString().slice(11, 19)})`);
  })().catch((e) => console.warn(`[live] trending background échec : ${String(e && e.message).slice(0, 100)}`))
    .finally(() => { liveTrendingSnap.building = null; });
  return liveTrendingSnap.building;
}
async function handleLiveTrending(req, res) {
  const FRESH_MS = 120_000; // l'EPG bouge : recalcul léger toutes les 2 min max
  const age = Date.now() - liveTrendingSnap.t;
  if (!liveTrendingSnap.v || age > FRESH_MS) refreshTrendingInBackground();
  if (liveTrendingSnap.v) {
    return send(res, 200, JSON.stringify(liveTrendingSnap.v), { ...liveCors(), 'Cache-Control': 'public, max-age=30' });
  }
  // Froid total (boot sans préchauffage terminé) : budget court — on ne fait
  // JAMAIS attendre la construction complète au fil de la requête. Repli
  // honnête `pending:true` : le client peut re-tenter dans quelques secondes.
  const cat = await loadLiveCatalog({ maxWaitMs: 1500 });
  if (!cat) return send(res, 200, JSON.stringify({ total: 0, items: [], pending: true }), { ...liveCors(), 'Cache-Control': 'no-store' });
  const v = await buildTrendingPayload(cat);
  liveTrendingSnap.v = v;
  liveTrendingSnap.t = Date.now();
  return send(res, 200, JSON.stringify(v), { ...liveCors(), 'Cache-Control': 'public, max-age=30' });
}

// --- Phase 5.2 (P2-1) — HERO « Qui regarde ? » (backdrops 16:9) ------------
// Retour utilisateur 25/12 : le fond du sélecteur de profils montrait des
// POSTERS nus (2:3) et « ne s'affiche pas à la première visite ». Attendu :
// des BACKDROPS 16:9 « comme les héros VOD », avec métadonnées (titre,
// chaîne/network, note, genre) — discret (opacité ~0.7), sans concurrencer
// les profils.
// Une requête UNIQUE et RAPIDE : le client n'attend plus deux fetches
// trending en série (cause du « rien au premier rendu »). Sources réelles :
//   · live : hot-events déjà construits (images 16:9 + diffuseur + sport) ;
//   · VOD : trending amont (note + genres) enrichi des BACKDROPS de la fiche
//     IMDb (/v2/title/<id> → backdrops[], images 1920px 16:9 réelles).
// Cache 10 min, fiches amont en parallèle (budget 8 s chacune), échec =
// élément retiré (jamais de placeholder mensonger).
const heroCache = { t: 0, v: null, building: null };
async function buildHeroPayload() {
  const items = [];
  // 1) Live : événements chauds 16:9 avec diffuseur (le plus récent d'abord).
  //    Phase 5.2 (itération) — budget COURT (8 s) : si les hot-events sont
  //    encore en reconstruction (32-42 s mesurés après un boot froid), le hero
  //    part avec les VOD seuls plutôt que de faire attendre le client au-delà
  //    de son timeout — le prochain refresh les ajoutera.
  try {
    const fresh = hotEventsCache.v && Date.now() - hotEventsCache.t < 10 * 60_000;
    const hot = fresh ? hotEventsCache.v : await Promise.race([
      fetchHotEvents().catch(() => null),
      new Promise((r) => setTimeout(() => r(null), 8_000)),
    ]);
    for (const ev of (hot?.items || []).slice(0, 12)) {
      if (!ev.image) continue;
      if (ev.broadcast === 'unavailable') continue;
      items.push({
        kind: 'live',
        title: String(ev.title || ''),
        backdrop: String(ev.image),
        meta: [ev.station, ev.league, ev.sport].filter(Boolean).map(String).slice(0, 2).join(' · '),
        live: ev.sport_status === 'live',
        start: ev.start || null,
        // P1-1 : champs distincts pour le bandeau « ice » (diffuseur, sport).
        station: String(ev.station || ''),
        sport: String(ev.sport || ''),
      });
      if (items.filter((x) => x.kind === 'live').length >= 5) break;
    }
  } catch { /* hot-events indisponible : VOD seul */ }
  // 2) VOD : trending amont → fiches → backdrops 16:9 (note + genres).
  if (API_UPSTREAM && API_KEY) {
    try {
      const tFetch = (kind) => fetchUpstreamBounded(`${API_UPSTREAM}/v2/trending?kind=${kind}&limit=10`, {
        headers: { 'X-API-Key': API_KEY, Accept: 'application/json' },
      }, 12_000).promise.then((r) => (r.ok ? r.json() : { items: [] })).catch(() => ({ items: [] }));
      const [movies, series] = await Promise.all([tFetch('movie'), tFetch('series')]);
      const pool = [];
      const seenIds = new Set();
      for (const list of [movies.items || [], series.items || []]) {
        for (const it of list) {
          if (!it?.id || seenIds.has(it.id)) continue;
          seenIds.add(it.id);
          pool.push(it);
        }
      }
      pool.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
      const fiches = await Promise.allSettled(pool.slice(0, 7).map((it) =>
        fetchUpstreamBounded(`${API_UPSTREAM}/v2/title/${encodeURIComponent(it.id)}`, {
          headers: { 'X-API-Key': API_KEY, Accept: 'application/json' },
        }, 10_000).promise.then((r) => (r.ok ? r.json() : null)).catch(() => null)
      ));
      for (const f of fiches) {
        if (f.status !== 'fulfilled' || !f.value) continue;
        const card = f.value;
        const backdrop = Array.isArray(card.backdrops) ? String(card.backdrops[0] || '') : '';
        if (!backdrop) continue;
        items.push({
          kind: 'vod',
          title: String(card.title || ''),
          backdrop,
          meta: [Number.isFinite(card.rating) ? `★ ${card.rating}` : '', (card.genres || []).slice(0, 2).join(', ')].filter(Boolean).join(' · '),
          rating: Number(card.rating) || null,
          genres: (card.genres || []).slice(0, 3),
          // P1-18 (Phase 5.5) : durée demandée explicitement (chips plus
          // riches — note, année, genres, type, durée).
          runtime: Number(card.runtime_minutes) || null,
          // P1-1 (Phase 5.3) : année demandée explicitement (« trop peu
          // d'informations ») — release_date année du titre.
          year: /^\d{4}/.test(String(card.release_date || '')) ? Number(String(card.release_date).slice(0, 4)) : (Number(card.year) || null),
        });
        if (items.filter((x) => x.kind === 'vod').length >= 6) break;
      }
    } catch { /* amont indisponible : live seul */ }
  }
  // Alternance live/VOD pour la rotation (chaîne + cinéma mêlés).
  const live = items.filter((x) => x.kind === 'live');
  const vod = items.filter((x) => x.kind === 'vod');
  const mixed = [];
  for (let i = 0; i < Math.max(live.length, vod.length); i++) {
    if (vod[i]) mixed.push(vod[i]);
    if (live[i]) mixed.push(live[i]);
  }
  return { total: mixed.length, items: mixed.slice(0, 12), server_now: Math.floor(Date.now() / 1000) };
}
async function handleTrendingHero(req, res) {
  // P0-3 (Phase 5.3) — STALE-WHILE-REVALIDATE : « premier chargement +1 min ».
  // Le build froid mesuré en prod prend 50 s (event loop occupé + fiches amont) ;
  // le client n'attend plus JAMAIS le build : cache périmé = servi instantanément
  // + rebuild en arrière-plan ; cache vide = repli `pending` honnête immédiat.
  if (heroCache.v) {
    if (Date.now() - heroCache.t >= 10 * 60_000 && !heroCache.building) {
      heroCache.building = buildHeroPayload()
        .then((v) => { heroCache.v = v; heroCache.t = Date.now(); return v; })
        .catch(() => null)
        .finally(() => { heroCache.building = null; });
    }
    return send(res, 200, JSON.stringify(heroCache.v), { ...liveCors(), 'Cache-Control': 'public, max-age=60' });
  }
  // Une seule construction à la fois ; le premier visiteur après un boot froid
  // reçoit `pending` sans attendre (le fond VOD s'affiche d'abord côté client).
  if (!heroCache.building) {
    heroCache.building = buildHeroPayload()
      .then((v) => { heroCache.v = v; heroCache.t = Date.now(); return v; })
      .catch(() => null)
      .finally(() => { heroCache.building = null; });
  }
  return send(res, 200, JSON.stringify({ total: 0, items: [], pending: true }), { ...liveCors(), 'Cache-Control': 'no-store' });
}
// --- Bloc 6 (mission 24/12) — ÉVÉNEMENTS CHAUDS avec vraies images --------
// Sources gratuites réelles (testées du jour) :
//   · TheSportsDB clé publique « 123 » (l'ancienne clé « 3 » est désactivée) :
//     eventsday.php?d=YYYY-MM-DD&s=<Sport> → strEvent, strTimestamp, strThumb/
//     strPoster/strBanner (sonde réelle : « Jake Paul vs Cédric Doumbé » du
//     jour avec thumb 212 Ko) ;
//   · ESPN site API publique (mma/ufc, soccer, etc.) avec têtes de combattants.
// Matching avec NOTRE base : pour chaque événement, on cherche dans l'EPG
// (programmes en cours et à venir, 5 jours) les chaînes qui diffusent un titre
// partageant des mots-clés significatifs (équipes / combattants) — comme un
// IMDb TV. Un événement sans chaîne reste affiché « à venir » sans CTA lecture.
const SPORTSDB_KEY = (process.env.SPORTSDB_KEY || '123').trim();

// --- Phase 5.1 (P1-4) — observabilité TheSportsDB --------------------------
// Ambiguïté levée : chaque appel est loggé ([thesportsdb] HTTP {status} en
// {ms}) et compté (fenêtre du jour) — /api/v2/live/status expose les compteurs
// pour mesurer si la clé publique 123 est rate-limitée en prod (>100/j ?).
const sportsdbStats = { day: '', calls: 0, errors: 0, last_status: null, last_ms: null };
const sportsdbCache = new Map(); // url → { t, data } (réponses réelles)
const sportsdbInflight = new Map(); // URL → Promise partagée (évite les doublons concurrents)
const SPORTSDB_CACHE_TTL = 10 * 60_000;
const SPORTSDB_STALE_TTL = 90 * 60_000;
// Clé publique « 123 » : espacement global pour éviter les 429 à froid après
// un redémarrage Render. Les pipelines hot-events et recaps partagent la file.
const SPORTSDB_MIN_INTERVAL_MS = 6_500; // < 10 appels/min, marge sous la limite observée
let sportsdbQueue = Promise.resolve();
let sportsdbLastStart = 0;
function sportsdbStamp() {
  const d = new Date().toISOString().slice(0, 10);
  if (sportsdbStats.day !== d) { sportsdbStats.day = d; sportsdbStats.calls = 0; sportsdbStats.errors = 0; }
}
function enqueueSportsDb(task) {
  const run = sportsdbQueue.then(async () => {
    const wait = SPORTSDB_MIN_INTERVAL_MS - (Date.now() - sportsdbLastStart);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    sportsdbLastStart = Date.now();
    return task();
  });
  // Une erreur isolée ne doit jamais casser la file pour les appels suivants.
  sportsdbQueue = run.catch(() => null);
  return run;
}
async function fetchSportsDb(url, timeoutMs = 12_000) {
  // Cache partagé + stale-while-error : même URL demandée par plusieurs
  // pipelines = une seule requête réelle, même après un redémarrage à froid.
  const cached = sportsdbCache.get(url);
  if (cached && Date.now() - cached.t < SPORTSDB_CACHE_TTL) return cached.data;
  const pending = sportsdbInflight.get(url);
  if (pending) return pending;
  const task = enqueueSportsDb(async () => {
    // Une requête identique a pu remplir le cache pendant l'attente dans la file.
    const fresh = sportsdbCache.get(url);
    if (fresh && Date.now() - fresh.t < SPORTSDB_CACHE_TTL) return fresh.data;
    const fallback = fresh || cached || null;
    const t0 = Date.now();
    sportsdbStamp();
    let status = 0;
    let data = null;
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': NORTHLIVE_UA }, signal: AbortSignal.timeout(timeoutMs) });
      status = r.status;
      if (r.ok) data = await r.json();
    } catch { status = 0; }
    finally {
      const ms = Date.now() - t0;
      sportsdbStats.calls += 1;
      sportsdbStats.last_status = status;
      sportsdbStats.last_ms = ms;
      if (!status || status >= 400) sportsdbStats.errors += 1;
      const kind = url.includes('eventshighlights') ? 'eventshighlights' : url.includes('eventsday') ? 'eventsday' : 'autre';
      console.log(`[thesportsdb] HTTP ${status || 'échec'} en ${ms} ms clé=${SPORTSDB_KEY} · ${kind} (jour : ${sportsdbStats.calls} appels, ${sportsdbStats.errors} erreurs)`);
    }
    if (data) {
      sportsdbCache.set(url, { t: Date.now(), data });
      if (sportsdbCache.size > 60) for (const k of [...sportsdbCache.keys()].slice(0, 20)) sportsdbCache.delete(k);
      return data;
    }
    if (fallback && Date.now() - fallback.t < SPORTSDB_STALE_TTL) {
      console.warn(`[thesportsdb] HTTP ${status} — sert une valeur réelle en cache (${Math.round((Date.now() - fallback.t) / 60_000)} min) pendant le rate-limit`);
      return fallback.data;
    }
    return null;
  });
  sportsdbInflight.set(url, task);
  try { return await task; }
  finally { if (sportsdbInflight.get(url) === task) sportsdbInflight.delete(url); }
}

// --- Phase 5.1 (P1-1a) — vidéos récap RÉELLES ------------------------------
// Source retenue (audit réel 25/12) : TheSportsDB eventshighlights.php
// (strVideo YouTube réel, correspondance EXACTE par idEvent).
// Phase 5.2 (P1-2) — le repli Dailymotion est RETIRÉ : retour utilisateur en
// Côte d'Ivoire = embed Dailymotion « forbidden » (blocage géo réel, pas un
// artefact de sandbox). Aucun bouton ne doit mener à une vidéo injouable —
// sans vidéo YouTube réelle, le bouton reste désactivé honnêtement (l'UI
// Phase 5.1 gère déjà ce cas). Réactivation possible plus tard si Dailymotion
// redevient lisible dans la région (voir git : fonction retirée ce commit).
// AUCUNE vidéo téléchargée/stockée : métadonnées seulement (URL embed +
// miniature), cache 24 h par événement — y compris les résultats négatifs
// (évite de re-chercher toutes les 30 min un résumé inexistant).
const recapVideoCache = new Map(); // clé événement → { t, val }
const RECAP_VIDEO_TTL = 24 * 3600_000;
function recapVideoGet(key) {
  const e = recapVideoCache.get(key);
  return e && Date.now() - e.t < RECAP_VIDEO_TTL ? e.val : undefined;
}
function recapVideoSet(key, val) {
  recapVideoCache.set(key, { t: Date.now(), val });
  // bornage mémoire : au-delà de 400 entrées, on purge les plus anciennes.
  if (recapVideoCache.size > 400) for (const k of [...recapVideoCache.keys()].slice(0, 100)) recapVideoCache.delete(k);
}
function youtubeEmbedOf(url) {
  const s = String(url || '');
  const m = s.match(/^https?:\/\/(?:www\.)?youtube\.com\/watch\?(?:[^#]*&)?v=([\w-]{11})/i) || s.match(/^https?:\/\/(?:www\.)?youtu\.be\/([\w-]{11})/i);
  return m ? `https://www.youtube-nocookie.com/embed/${m[1]}?autoplay=1&rel=0` : null;
}
// P0-6 (Phase 5.3) — index numéro de chaîne → slug (recherche « par numéro »).
let liveNumIndex = new Map();
const hotEventsCache = { t: 0, v: null };
// Phase 4 (Bloc 2) — GARDE anti-chevauchement : les reconstrutions trop lentes
// se chevauchaient (interval 4 min + requêtes clientes), multipliant sondes et
// connexions amont — une seule reconstruction à la fois désormais.
let hotEventsInflight = null;
async function fetchHotEvents() {
  if (hotEventsCache.v && Date.now() - hotEventsCache.t < 10 * 60_000) return hotEventsCache.v;
  if (hotEventsInflight) return hotEventsInflight;
  hotEventsInflight = fetchHotEventsInner().finally(() => { hotEventsInflight = null; });
  return hotEventsInflight;
}
async function fetchJsonSafe(url, timeoutMs = 12_000) {
  try {
    const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': NORTHLIVE_UA }, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}
function eventTokens(title) {
  const STOP = new Set(['vs', 'v', 'the', 'le', 'la', 'les', 'de', 'du', 'et', 'match', 'day', 'journée', 'week']);
  return String(title || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .split(/[^a-z0-9]+/).filter((t) => t.length >= 4 && !STOP.has(t));
}
// Phase 3.5 (Bloc 1.2) — le matching événement→chaîne exige un NOM (combattant,
// équipe) : les mots GÉNÉRIQUES du sport (« boxing », « soccer », « ligue »…)
// ne sont PAS discriminants et produisaient des diffuseurs hors sujet (hero
// « Jake Paul vs Cédric Doumbé » matché sur une chaîne de boxe générique).
const GENERIC_SPORT_TOKENS = new Set([
  'boxing', 'boxe', 'soccer', 'football', 'foot', 'rugby', 'tennis', 'basket', 'basketball',
  'hockey', 'baseball', 'cricket', 'golf', 'combat', 'mma', 'ufc', 'pfl', 'liga', 'cup',
  'coupe', 'league', 'ligue', 'championnat', 'championship', 'finale', 'final', 'match',
  'live', 'direct', 'sport', 'sports', 'sportif', 'evenement', 'evenements', 'nfl', 'nba',
  'grand', 'prix', 'formule', 'formula', 'race', 'course', 'day', 'week', 'night', 'event',
]);

// Phase 3.5 (Bloc 1.3) — sonde de JOUABILITÉ d'une chaîne (cache 10 min).
// Règle absolue : le hero n'affiche « Regarder la chaîne » QUE si la chaîne
// a au moins une source joignable VÉRIFIÉE côté serveur (panne réelle 24/12 :
// le hero proposait BLUE ZOOM DE dont le flux ParaTV timeout → « Aucune
// source disponible » au clic). ParaTV : sonde m3u8 existante. Northlive :
// resolve en mode `quick` (manifeste seul — la lecture refait la validation
// complète au clic, et le resolve préchauffe le flux : double bénéfice).
const liveChanProbeCache = new Map();
async function liveChannelPlayProbe(chan) {
  const slug = String(chan?.slug || chan?.newsid || '').trim();
  if (!slug) return false;
  const hit = liveChanProbeCache.get(slug);
  if (hit && Date.now() - hit.t < 10 * 60_000) return hit.ok;
  let ok = false;
  try {
    const cat = await loadLiveCatalog({ maxWaitMs: 1500 });
    const c = cat ? (cat.byAnySlug.get(slug) || cat.bySlug.get(slug) || cat.byNewsid.get(slug)) : null;
    const allSources = (Array.isArray(c?.sources) && c.sources.length)
      ? c.sources
      : (c ? [{ slug: c.slug, source: c.source || 'paratv', player_url: c.player_url }] : []);
    for (const s of allSources.slice(0, 2)) {
      if ((s.source || 'paratv') === 'northlive') {
        const v = await northliveResolveStream(String(s.slug || '').replace(/^nl-/, ''), '', { allowFallback: true, quick: true });
        ok = Boolean(v?.ok);
      } else {
        const probe = await paratvProbeCached(s.player_url || c?.player_url || '');
        ok = Boolean(probe?.ok);
      }
      if (ok) break;
    }
  } catch { ok = false; }
  liveChanProbeCache.set(slug, { t: Date.now(), ok });
  return ok;
}
// Phase 4 (Bloc 2, exigences 7.1/7.2) — STATUT SPORTIF × DISPONIBILITÉ DE
// DIFFUSION : deux dimensions INDÉPENDANTES, jamais fusionnées.
//  · sport_status ∈ upcoming|live|finished|postponed|unknown. Le direct n'est
//    JAMAIS déduit du seul horaire théorique : priorité au statut DÉCLARÉ par
//    la source (TheSportsDB strStatus/strPostponed — codes réels vérifiés le
//    25/12 : « NS », « 1H/2H/HT », « FT » ; ESPN status.type.state), puis à la
//    grille EPG du diffuseur (programme de diffusion réel), et EN DERNIER
//    recours à l'horloge — qui ne produit alors jamais un « live » invérifiable
//    (unknown plutôt qu'un faux direct). Un événement fini ne peut JAMAIS
//    redevenir live : les statuts source finis sont verrouillés.
//  · broadcast ∈ confirmed|potential|unavailable|unverified — fixé par la sonde
//    de jouabilité (phase 3.5) et la nature du matching (cf. infra).
const SDB_LIVE_CODES = new Set(['1H', '2H', 'HT', 'ET', 'BT', 'P', 'LIVE', 'IN PLAY', '1ST', '2ND', 'Q1', 'Q2', 'Q3', 'Q4']);
const SDB_DONE_CODES = new Set(['FT', 'AET', 'PEN', 'PT', 'MATCH FINISHED', 'FINISHED', 'AFTER ET', 'AFTER PENS', 'FINAL']);
function sportStatusOf({ declared, postponed, start, stop, nowSec, epgWindow }) {
  const d = String(declared || '').trim();
  if (d && SDB_DONE_CODES.has(d.toUpperCase())) return { status: 'finished', source: 'source' };
  if (postponed || /postpon|cancel|suspend|abandon/i.test(d)) return { status: 'postponed', source: 'source' };
  if (d && SDB_LIVE_CODES.has(d.toUpperCase())) return { status: 'live', source: 'source' };
  if (d && /^(NS|NOT STARTED|SCHEDULED|PRE)$/i.test(d)) {
    // La source déclare « pas commencé » : si l'horloge contredit (fenêtre
    // engagée), données contradictoires → unknown (jamais un faux direct).
    if (nowSec >= start && nowSec < stop) return { status: 'unknown', source: 'contradiction' };
    if (nowSec < start) return { status: 'upcoming', source: 'source' };
    return { status: 'finished', source: 'clock' };
  }
  // Sans statut déclarable : la grille EPG du diffuseur est elle-même une
  // source (programme de diffusion réel, bornée stop>start) ; l'horloge seule
  // ne dit JAMAIS « live ».
  if (epgWindow && epgWindow.stop > epgWindow.start) {
    if (nowSec < epgWindow.start) return { status: 'upcoming', source: 'epg' };
    if (nowSec >= epgWindow.stop) return { status: 'finished', source: 'epg' };
    return { status: 'live', source: 'epg' };
  }
  if (nowSec < start) return { status: 'upcoming', source: 'clock' };
  if (nowSec >= stop) return { status: 'finished', source: 'clock' };
  return { status: 'unknown', source: 'clock-provisional' };
}
// Score de confiance du matching événement→chaîne (7.5) : 1.0 = l'événement
// NAÎT de notre EPG (la chaîne est certaine) ; 0.8 = diffuseur DÉCLARÉ par la
// source et matché par nom canonisé ; sinon les tokens du titre partagés avec
// l'EPG (0.1-0.7) — jamais présenté comme une certitude côté client.
function matchScoreOf(kind, hits, toks) {
  if (kind === 'epg') return 1;
  if (kind === 'broadcaster') return 0.8;
  const denom = Math.max(toks.length, 1);
  return Math.min(0.1 + 0.6 * (hits / denom), 0.7);
}

async function fetchHotEventsInner() {
  if (hotEventsCache.v && Date.now() - hotEventsCache.t < 10 * 60_000) return hotEventsCache.v;
  noteJob('hot-events : reconstruction');
  const t0 = Date.now();
  const nowSec = Math.floor(Date.now() / 1000);
  const seen = new Set();
  const evs = [];
  const mark = (title, ts) => `${liveNorm(title)}@${Math.floor(ts / 1800)}`;

  // 1) Notre EPG d'abord : les retransmissions sportives de NOS chaînes sont
  //    elles-mêmes des événements chauds (titre, heure, chaîne, icône
  //    XMLTVFr) — base GARANTIE même si les sources externes sont lentes.
  const cat = await loadLiveCatalog();
  await loadLiveEpg();
  const byEpg = new Map();
  for (const c of cat.channels) if (c.epgId && !byEpg.has(c.epgId)) byEpg.set(c.epgId, c);
  // P0-3 (Phase 5.3) : index canonique UNE fois — plus de nlCanonName par
  // chaîne × par événement (le rescanning CPU saturait l'event loop).
  const canonIndex = new Map();
  for (const c of cat.channels) {
    const kn = nlCanonName(c.name || '');
    if (!kn) continue;
    let arr = canonIndex.get(kn);
    if (!arr) { arr = []; canonIndex.set(kn, arr); }
    arr.push(c);
  }
  const windowEnd = nowSec + 5 * 86_400;
  // \b obligatoire : sans lui « montgolfière » matche « golf », « navigate »
  // matche « aviron »… FILTRE PROMO : les bandes-annonces de chaînes (« Chaîne
  // événementielle pour suivre tous les matchs », « Ça se passe sur beIN »…)
  // ne sont PAS des événements — exclues de la base et du matching.
  const SPORT_PROG_RE = /\b(sport|match|foot(?:ball)?|rugby|tennis|basket(?:ball)?|combat|boxe|mma|ufc|course|cup|liga|championnat|hockey|baseball|cricket|golf|cyclisme|natation|athletisme|pfl|nba|nfl|f1|formule)\b/i;
  const PROMO_RE = /chain(e|es)\s|chaine\b|pour suivre|suivez|retrouvez|abonne[zé]|abonnement|evenementiel|evenements? sportifs?|se passe sur|numerique, la chaine|rejoignez|ensembles? de/i;
  const sportProgs = [];
  if (liveEpg) {
    for (const [epgId, ch] of liveEpg.channels) {
      const chan = byEpg.get(epgId);
      if (!chan) continue;
      for (const p of (ch.p || [])) {
        if (p[0] > windowEnd || p[1] < nowSec - 3600) continue;
        const cats = String(p[4] || '');
        const ptitle = String(p[2] || '');
        if (PROMO_RE.test(ptitle)) continue; // promo de chaîne : jamais un événement
        if (!SPORT_PROG_RE.test(cats) && !SPORT_PROG_RE.test(ptitle)) continue;
        sportProgs.push({ epgId, chan, title: p[2], start: p[0], stop: p[1], tokens: new Set(eventTokens(p[2]).filter((t) => t.length >= 5)) });
        const k = mark(p[2], p[0]);
        if (!seen.has(k)) {
          seen.add(k);
          evs.push({ title: p[2], start: p[0], stop: p[1], sport: 'Sport', league: '', image: p[5] || '', fighters: [], teams: [], direct: chan, source: 'epg' });
        }
      }
    }
  }

  // 2) TheSportsDB — aujourd'hui + demain, 6 sports à audience (12 requêtes,
  //    cache 10 min : la clé publique de test est rate-limitée, on reste polie).
  const days = [0, 1].map((d) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10));
  const sports = ['Fighting', 'Soccer', 'Rugby', 'Basketball', 'Ice Hockey', 'American Football'];
  const jobs = [];
  for (const d of days) for (const s of sports) jobs.push(fetchSportsDb(`https://www.thesportsdb.com/api/v1/json/${SPORTSDB_KEY}/eventsday.php?d=${d}&s=${encodeURIComponent(s)}`));
  const results = await Promise.allSettled(jobs);
  for (const r of results) {
    const list = r.status === 'fulfilled' && r.value ? (r.value.events || []) : [];
    for (const e of list) {
      const title = String(e.strEvent || '').trim();
      const tsRaw = String(e.strTimestamp || '');
      if (!title || !tsRaw) continue;
      // Phase 3.5 (Bloc 4) — HORODATAGE : strTimestamp est un ISO UTC explicite
      // (vérifié réel 24/12 : « 2026-12-24T13:00:00 » pour un combat à 17:00 à
      // Dubai, UTC+4 — strTime=13:00 UTC, strTimeLocal=17:00). Suffixe Z
      // appliqué UNIQUEMENT si l'horodatage n'en porte pas ; aucun décalage
      // Paris/ET n'est jamais introduit côté serveur — le client affiche
      // l'epoch UTC dans le fuseau de l'appareil (Intl, device tz).
      const ts = Math.floor(new Date(/[zZ]$|[+\-]\d{2}:?\d{2}$/.test(tsRaw) ? tsRaw : `${tsRaw}Z`).getTime() / 1000);
      if (!Number.isFinite(ts) || ts < nowSec - 3 * 3600) continue; // déjà passé ce matin → gardé 3 h
      const k = mark(title, ts);
      if (seen.has(k)) continue;
      seen.add(k);
      evs.push({
        title, start: ts, stop: ts + 3 * 3600,
        sport: String(e.strSport || ''), league: String(e.strLeague || ''),
        image: e.strThumb || e.strPoster || e.strBanner || '',
        teams: [e.strHomeTeam, e.strAwayTeam].filter(Boolean).map((t) => String(t)),
        // Phase 5.1 (P1-3) — provenance réelle de l'événement (audit/observabilité).
        source: 'thesportsdb',
        // Phase 5.1 (P1-1a) — idEvent conserve la correspondance exacte avec
        // eventshighlights.php (strVideo réel) — jamais une recherche floue.
        id: e.idEvent || null,
        // Phase 3.5 (Bloc 1.2) — diffuseur déclaré par la source (rarement
        // renseigné sur v1, mais PRIMÉ quand il l'est).
        station: [e.strTVStation, e.strChannel].filter(Boolean).map((s) => String(s).trim()).filter(Boolean).join(' / '),
        // Phase 4 (Bloc 2) — statut DÉCLARÉ par la source (verrouillé : un
        // « FT » ne redeviendra jamais live, quelle que soit la fenêtre).
        declared: String(e.strStatus || '').trim(),
        postponed: String(e.strPostponed || '').trim().toLowerCase() === 'yes',
      });
    }
  }
  // 3) ESPN UFC — combats avec têtes de combattants (images réelles).
  const espn = await fetchJsonSafe('https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard');
  for (const e of (espn?.events || [])) {
    const title = String(e.name || e.shortName || '').trim();
    const ts = Math.floor(new Date(e.date).getTime() / 1000);
    if (!title || !Number.isFinite(ts)) continue;
    const k = mark(title, ts);
    const comp0 = e.competitions?.[0] || {};
    const competitors = (comp0.competitors || []).map((c) => c?.athlete?.headshot?.href).filter(Boolean);
    // Phase 3.5 (Bloc 1.2) — diffuseur ESPN (broadcasts[].names).
    const station = ((comp0.broadcasts || []).flatMap((b) => b?.names || []).join(' ') || '').trim();
    // Phase 4 (Bloc 2) — statut DÉCLARÉ ESPN : state ∈ pre|in|post (+ cas
    // reporté/delay/suspendu/cancel via la description). « post » = fini,
    // verrouillé ; « in » = live vérifié par la source.
    const st0 = e.status?.type || {};
    const espnDeclared = st0.state === 'in' ? 'LIVE' : st0.state === 'post' ? 'FT' : st0.state === 'pre' ? 'NS' : String(st0.state || '').toUpperCase();
    const espnPostponed = /postpon|delay|suspend|cancel/i.test(String(st0.description || st0.detail || ''));
    const existing = evs.find((x) => mark(x.title, x.start) === k);
    if (existing) {
      existing.fighters = competitors; if (station && !existing.station) existing.station = station;
      // ESPN est authoritative pour l'UFC : son statut prime sur le code
      // TheSportsDB (sauf fini verrouillé).
      if ((espnDeclared === 'LIVE' || espnDeclared === 'FT') && !SDB_DONE_CODES.has(String(existing.declared || '').toUpperCase())) {
        existing.declared = espnDeclared; existing.postponed = espnPostponed || existing.postponed;
      }
      continue;
    }
    if (ts < nowSec - 3 * 3600) continue;
    seen.add(k);
    evs.push({ title, start: ts, stop: ts + 4 * 3600, sport: 'Fighting', league: 'UFC', image: '', fighters: competitors, teams: [], station, declared: espnDeclared, postponed: espnPostponed, source: 'espn' });
  }
  // 4) Événement → chaîne (Phase 3.5, Bloc 1.2) — ordre de PRESSION :
  //    (a) les événements nés de NOTRE EPG portent déjà leur chaîne (certaine) ;
  //    (b) le diffuseur DÉCLARÉ par la source (strTVStation / ESPN broadcast)
  //        est matché par nom canonisé sur le catalogue — PRIMAIRE ;
  //    (c) sinon mots-clés du TITRE partagés avec les programmes sportifs de
  //        l'EPG — en excluant les mots génériques du sport (jamais « Boxing »
  //        seul qui matchait n'importe quelle chaîne de boxe).
  //    Aucun candidat crédible → affiché « à venir » SANS chaîne (jamais de
  //    chaîne au hasard).
  const out = [];
  let _evSinceYield = Date.now();
  for (const ev of evs) {
    // P0-3 : yield au moins toutes les ~8 ms — l'event loop sert les requêtes
    // pendant la reconstruction (les endpoints ne répondent plus 0 octet).
    if (Date.now() - _evSinceYield >= 8) {
      await new Promise((r) => setImmediate(r));
      _evSinceYield = Date.now();
    }
    if (ev.direct) {
      // Événement né de NOTRE grille EPG : la fenêtre start/stop est le
      // programme de diffusion réel du diffuseur → statut source-backé.
      const st = sportStatusOf({ declared: ev.declared, postponed: ev.postponed, start: ev.start, stop: ev.stop, nowSec, epgWindow: { start: ev.start, stop: ev.stop } });
      out.push({
        title: ev.title, sport: ev.sport, league: ev.league,
        start: ev.start, stop: ev.stop, image: ev.image || '', fighters: ev.fighters || [],
        source: ev.source || 'unknown',
        sport_status: st.status, status_source: st.source,
        match_kind: 'epg', match_score: matchScoreOf('epg'),
        channels: [{ ...liveChannelShape(ev.direct), epg_match: { title: ev.title, start: ev.start, stop: ev.stop } }],
      });
      continue;
    }
    const mkOut = (channels, kind, score) => {
      const st = sportStatusOf({ declared: ev.declared, postponed: ev.postponed, start: ev.start, stop: ev.stop, nowSec });
      return {
        title: ev.title, sport: ev.sport, league: ev.league,
        start: ev.start, stop: ev.stop, image: ev.image || '', fighters: ev.fighters || [],
        source: ev.source || 'unknown',
        sport_status: st.status, status_source: st.source,
        match_kind: kind, match_score: score,
        channels,
      };
    };
    // (b) DIFFUSEUR DÉCLARÉ — prioritaire sur les mots-clés.
    const station = String(ev.station || '').trim();
    if (station) {
      const kst = nlCanonName(station);
      if (kst) {
        // P0-3 : hit EXACT via l'index (cas dominant), sinon substring scan
        // sur les CLÉS UNIQUES (~1 500) au lieu des 2 885 chaînes × canonisation.
        const exact = canonIndex.get(kst) || [];
        const byName = [];
        const seenNames = new Set();
        if (exact.length) {
          for (const c of exact) { byName.push(c); seenNames.add(kst); }
        } else {
          for (const [kn, arr] of canonIndex) {
            if (seenNames.has(kn)) continue;
            if (kn.includes(kst) || kst.includes(kn)) { seenNames.add(kn); byName.push(...arr); }
          }
        }
        if (byName.length) {
          const seenCh2 = new Set();
          const uniq2 = byName.filter((c) => { const k = c.slug; if (seenCh2.has(k)) return false; seenCh2.add(k); return true; });
          out.push(mkOut(uniq2.slice(0, 2).map((c) => {
            const shape = { ...liveChannelShape(c), match_type: 'broadcaster' };
            // L'EPG de CE diffuseur ancre l'horaire réel quand il est connu.
            const ep = c.epgId && liveEpg ? (liveEpg.channels.get(c.epgId)?.p || []) : [];
            const prog = ep.find((p) => p[0] <= ev.stop + 6 * 3600 && p[1] >= ev.start - 6 * 3600);
            if (prog) shape.epg_match = { title: prog[2], start: prog[0], stop: prog[1] };
            return shape;
          }), 'broadcaster', matchScoreOf('broadcaster')));
          continue;
        }
      }
    }
    // (c) mots-clés du TITRE — uniquement des NOMS (le token partagé ne doit
    // jamais être un mot générique du sport).
    // Phase 5.2 (P1-4) — VALIDATION ÉQUIPES DISTINCTIVES : quand les deux
    // équipes sont identifiables (champs source ou découpe du titre), le
    // programme EPG doit contenir le token DISTINCTIF de chacune (token de
    // ville/qualificatif pondéré 2 — cf. live-canon.teamsMatchTitle). Constat
    // incident 25/12 : « Lokomotiv Yaroslavl / CSKA Moscou » (KHL) matchait le
    // programme « Lokomotiv Moscou - CSKA Moscou » (football) par le seul
    // token partagé « lokomotiv » — le CTA faisait croire au match KHL sur la
    // chaîne diffusant le match de football.
    const evTeams = (ev.teams || []).filter(Boolean).length >= 2
      ? ev.teams
      : teamNamesOf(ev.title);
    const teamsKnown = evTeams.length >= 2;
    const etoks = eventTokens(ev.title).filter((t) => t.length >= 5 && !GENERIC_SPORT_TOKENS.has(t));
    const matches = [];
    for (const sp of sportProgs) {
      let hits = 0;
      for (const t of etoks) if (sp.tokens.has(t)) hits++;
      if (hits < 1) continue;
      if (teamsKnown && !teamsMatchTitle(sp.title, evTeams)) continue;
      matches.push({ channel: sp.chan, prog: { title: sp.title, start: sp.start, stop: sp.stop }, hits });
    }
    matches.sort((a, b) => b.hits - a.hits || a.prog.start - b.prog.start);
    const seenCh = new Set();
    const uniq = matches.filter((m) => { const k = m.channel.slug; if (seenCh.has(k)) return false; seenCh.add(k); return true; });
    out.push(mkOut(uniq.slice(0, 2).map((m) => ({ ...liveChannelShape(m.channel), epg_match: { title: m.prog.title, start: m.prog.start, stop: m.prog.stop } })), 'keyword', matchScoreOf('keyword', uniq[0]?.hits || 0, etoks)));
  }
  // Phase 3.5 (Bloc 1.3) — SONDE de jouabilité avant tout CTA + réconciliation
  // horaire avec l'EPG du diffuseur. Budget global borné (30 s) : au-delà,
  // les événements restants perdent leur CTA (fail-closed — jamais de
  // « Regarder la chaîne » vers une source morte).
  // Phase 4 (Bloc 2) — le TRI passe AVANT les sondes : les mieux classés
  // (vrais événements, live confirmé, avec chaînes et image) sont sondés EN
  // PREMIER. Avant ce fix, le budget de 30 s partait sur les premiers
  // programmes EPG venus et expirait avant les événements réellement affichés.
  const hero = out.filter((ev) => ev.sport_status !== 'finished');
  const statusRank = (s) => (s === 'live' ? 0 : s === 'unknown' ? 1 : s === 'upcoming' ? 2 : 3);
  const eventy = (t) => (/\bvs\b|\bvs\.\b|\s\/\s|\bcontre\b|\brematch\b|\bjournée\s*\d|\bmatch\b|\bderby\b/i.test(String(t)) ? 0 : 1);
  hero.sort((a, b) => {
    const evA = eventy(a.title); const evB = eventy(b.title);
    if (evA !== evB) return evA - evB;
    const liveA = statusRank(a.sport_status); const liveB = statusRank(b.sport_status);
    if (liveA !== liveB) return liveA - liveB;
    const chA = a.channels.length > 0 ? 0 : 1;
    const chB = b.channels.length > 0 ? 0 : 1;
    if (chA !== chB) return chA - chB;
    const imgA = a.image ? 0 : 1;
    const imgB = b.image ? 0 : 1;
    if (imgA !== imgB) return imgA - imgB;
    return a.start - b.start;
  });
  // Sonde de jouabilité avant tout CTA + réconciliation horaire avec l'EPG du
  // diffuseur. Budgets bornés (P56) : 15 s global ET 12 sondes maximum — le
  // hero n'affiche que ~16 éléments et la rangée une vingtaine : sonder des
  // centaines de programmes EPG serait un gaspillage réseau (briefing 14).
  // Au-delà des plafonds : diffusion « unverified » (fail-closed — jamais de
  // « Regarder la chaîne » vers une source non vérifiée).
  const probeDeadline = Date.now() + 15_000;
  // P56 (P0-2/P1-5) : 40 sondes × sidecar TLS = tempête CPU dans le container
  // (Node affamé 46-50 s, watchdog tuait, Railway redémarrait — cycle mesuré
  // 11:19→12:00 le 26/12). Le hero n'affiche que 16 éléments : 12 sondes
  // plafonnées à 15 s suffisent, les suivantes partent « unverified » (fail-closed).
  const PROBE_MAX = 12;
  let probedCount = 0;
  for (const ev of hero) {
    // P56 (P0-2/P1-5) : yield EXPLICITE entre chaque sonde — pendant que le
    // sidecar gère ses TLS, l'event loop doit servir les requêtes HTTP
    // (sans ce yield, les /api et / restent suspendus pendant le lot entier).
    await new Promise((r) => setImmediate(r));
    if (!ev.channels.length) { ev.broadcast = 'unavailable'; continue; }
    // P0-3 (Phase 5.3) : plus de lot « démarré juste avant l'échéance » qui
    // dépassait le budget de 30 s de ~20 s (mesuré 50,3 s le 26/12) — sous
    // 5 s restantes on arrête les sondes proprement.
    if (probedCount >= PROBE_MAX || Date.now() > probeDeadline - 5_000) {
      // Plafond dépassé : diffusion NON VÉRIFIÉE (on n'affirme ni l'un ni
      // l'autre) — le CTA lecture reste retiré (fail-closed inchangé).
      ev.channels = []; ev.broadcasterUnavailable = true; ev.broadcast = 'unverified'; continue;
    }
    probedCount += 1;
    const probes = await Promise.allSettled(ev.channels.map((ch) => liveChannelPlayProbe(ch)));
    const kept = ev.channels.filter((_, i) => probes[i].status === 'fulfilled' && probes[i].value === true);
    if (kept.length) {
      ev.channels = kept;
      // Dimension diffusion (7.1) : certaine quand l'événement naît de notre
      // EPG OU que le diffuseur est déclaré par la source (canon matché) ;
      // « potential » pour un matching par mots-clés (jamais présenté comme
      // une certitude).
      ev.broadcast = ev.match_kind === 'epg' || ev.match_kind === 'broadcaster' ? 'confirmed' : 'potential';
      // Réconciliation horaire (Bloc 1) : l'horaire AFFICHÉ est celui de la
      // fenêtre EPG du diffuseur retenu (heure réelle de diffusion), pas la
      // fenêtre synthétique de la source externe (+3 h). Les epochs restent
      // UTC ; le client affiche dans le fuseau Africa/Abidjan (fixe UTC+0).
      const m = kept[0]?.epg_match;
      if (m && m.stop > m.start) {
        ev.start = m.start; ev.stop = m.stop;
        // Recomputation du statut avec la VRAIE fenêtre — sauf statut déjà
        // verrouillé par la source (un « FT » déclaré ne redevient jamais live).
        if (ev.status_source !== 'source') {
          const st = sportStatusOf({ start: ev.start, stop: ev.stop, nowSec, epgWindow: { start: ev.start, stop: ev.stop } });
          ev.sport_status = st.status; ev.status_source = st.source;
        }
      }
    } else {
      ev.channels = [];
      ev.broadcasterUnavailable = true;
      ev.broadcast = 'unavailable';
      console.log(`[live] événement « ${String(ev.title).slice(0, 60)} » : diffuseur non joignable → CTA lecture retiré (badge « Diffuseur non disponible »)`);
    }
  }
  const v = { total: hero.length, items: hero.slice(0, 16), server_now: nowSec };
  hotEventsCache.t = Date.now();
  hotEventsCache.v = v;
  console.log(`[live] hot-events reconstruit en ${((Date.now() - t0) / 1000).toFixed(1)} s : ${v.total} événements (${probedCount} sondés, ${v.items.length} servis)`);
  noteJob('hot-events : terminé');
  return v;
}
// Phase 4 (Bloc 1) — READINESS : dépendances plafonnées, jamais bloquantes.
async function handleReady(res) {
  const checks = { amont: 'non configuré', 'resolver-jvm': 'non configuré', player: 'non configuré', onyx: 'non configuré' };
  const targets = [
    API_UPSTREAM && API_KEY ? { key: 'amont', url: `${API_UPSTREAM}/health` } : null,
    RESOLVER_JVM_URL ? { key: 'resolver-jvm', url: `${RESOLVER_JVM_URL}/health` } : null,
    { key: 'player', url: (process.env.PLAYER_PING_URL || 'https://netfly-player.netflyapp.workers.dev') + '/health' },
    process.env.ONYX_UPSTREAM ? { key: 'onyx', url: `${String(process.env.ONYX_UPSTREAM).replace(/\/+$/, '')}/health` } : null,
  ].filter(Boolean);
  await Promise.allSettled(targets.map(async (t) => {
    try {
      const r = await fetch(t.url, { signal: AbortSignal.timeout(2500), headers: { 'User-Agent': 'netfly-ready/1.0' } });
      checks[t.key] = r.ok ? 'ok' : `HTTP ${r.status}`;
    } catch (e) {
      checks[t.key] = String(e && e.message || 'échec').slice(0, 40);
    }
  }));
  // Critique = l'amont catalogue (sans lui le BFF ne remplit pas son rôle) ;
  // resolver/player/onyx dégradent des fonctionnalités mais pas la disponibilité.
  const criticalDown = Boolean(API_UPSTREAM && API_KEY) && checks.amont !== 'ok';
  return send(res, criticalDown ? 503 : 200, JSON.stringify({
    ready: !criticalDown,
    critical: 'amont',
    checks,
    uptime_s: Math.round((Date.now() - startedAt) / 1000),
  }), { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
}

// === Phase 4 Bloc 7 — RÉCAPITULATIFS SPORTIFS ==========================
// Événements TERMINÉS (hier + aujourd'hui, 6 sports TheSportsDB + notre EPG)
// avec score UNIQUEMENT quand la source le fournit (jamais fabriqué) et
// vidéo UNIQUEMENT quand la source expose une URL réelle (rare sur v1 →
// l'état vide honnête est normal). Aucun stockage : lecture directe source,
// cache 30 min (données finies = stables). Aucun moteur de recherche vidéo
// n'est supposé (pas de clé YouTube : section 12.3 du briefing respectée).
const recapsCache = { t: 0, v: null };
const RECAPS_DONE_RE = /^(FT|AET|PEN|PT|MATCH FINISHED|FINISHED|AFTER ET|AFTER PENS|FINAL)$/i;
async function fetchRecaps() {
  if (recapsCache.v && Date.now() - recapsCache.t < 30 * 60_000) return recapsCache.v;
  noteJob('récapitulatifs : reconstruction');
  const nowSec = Math.floor(Date.now() / 1000);
  const out = [];
  const seen = new Set();
  const push = (ev) => {
    const k = `${liveNorm(ev.title)}@${Math.floor(ev.start / 1800)}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push(ev);
  };
  // TheSportsDB — hier + aujourd'hui (les finis d'hier restent pertinents).
  const days = [1, 0].map((d) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10));
  const sports = ['Fighting', 'Soccer', 'Rugby', 'Basketball', 'Ice Hockey', 'American Football'];
  const jobs = [];
  for (const d of days) for (const s of sports) jobs.push(fetchSportsDb(`https://www.thesportsdb.com/api/v1/json/${SPORTSDB_KEY}/eventsday.php?d=${d}&s=${encodeURIComponent(s)}`));
  const results = await Promise.allSettled(jobs);
  for (const r of results) {
    const list = r.status === 'fulfilled' && r.value ? (r.value.events || []) : [];
    for (const e of list) {
      const title = String(e.strEvent || '').trim();
      const tsRaw = String(e.strTimestamp || '');
      if (!title || !tsRaw) continue;
      const ts = Math.floor(new Date(/[zZ]$|[+\-]\d{2}:?\d{2}$/.test(tsRaw) ? tsRaw : `${tsRaw}Z`).getTime() / 1000);
      if (!Number.isFinite(ts)) continue;
      const declared = String(e.strStatus || '').trim();
      const done = RECAPS_DONE_RE.test(declared) || ts + 3 * 3600 < nowSec;
      if (!done) continue;
      const hs = e.intHomeScore, as = e.intAwayScore;
      // Vidéo : SEULEMENT une URL réelle exposée par la source (jamais
      // construite, jamais devinée — sinon null et l'UI affiche l'état vide).
      // Phase 5.1 (P1-1a) — l'embed YouTube est dérivé IMMÉDIATEMENT quand la
      // source expose déjà strVideo (avant, seuls les highlights en
      // bénéficiaient : 6/10 vidéos restaient sans embed en test réel).
      const video = /^https?:\/\/\S+$/.test(String(e.strVideo || '')) ? String(e.strVideo) : null;
      push({
        title,
        sport: String(e.strSport || ''), league: String(e.strLeague || ''),
        start: ts, finished_at: ts,
        // Phase 5.1 (P1-1a) — idEvent : correspondance EXACTE avec les
        // eventshighlights (strVideo réel), jamais une recherche floue.
        id: e.idEvent || null,
        teams: [e.strHomeTeam, e.strAwayTeam].filter(Boolean).map((t) => String(t)),
        score: (hs !== null && hs !== undefined && as !== null && as !== undefined) ? { home: Number(hs), away: Number(as) } : null,
        status_declared: declared || null,
        venue: String(e.strVenue || '') || null,
        image: e.strThumb || e.strPoster || e.strBanner || '',
        video,
        embed_url: video ? youtubeEmbedOf(video) : null,
        video_source: video ? 'thesportsdb' : null,
      });
    }
  }
  // Notre EPG : retransmissions sportives terminées (stop réel XMLTV) — sans
  // vidéo (le résumé reste disponible via les chaînes de rediffusion).
  try {
    const cat = await loadLiveCatalog({ maxWaitMs: 1500 });
    await loadLiveEpg();
    if (liveEpg && cat) {
      const byEpg = new Map();
      for (const c of cat.channels) if (c.epgId && !byEpg.has(c.epgId)) byEpg.set(c.epgId, c);
      const SPORT_RE = /\b(sport|match|foot(?:ball)?|rugby|tennis|basket(?:ball)?|combat|boxe|mma|ufc|course|cup|liga|championnat|hockey|baseball|cricket|golf|cyclisme|natation|athletisme|pfl|nba|nfl|f1|formule)\b/i;
      const PROMO_RE = /chain(e|es)\s|chaine\b|pour suivre|suivez|retrouvez|abonne[zé]|abonnement|evenementiel|rejoignez/i;
      for (const [epgId, ch] of liveEpg.channels) {
        const chan = byEpg.get(epgId);
        if (!chan) continue;
        for (const p of (ch.p || [])) {
          if (p[1] >= nowSec || p[1] < nowSec - 12 * 3600) continue; // fini depuis < 12 h
          const ptitle = String(p[2] || '');
          if (PROMO_RE.test(ptitle) || !SPORT_RE.test(ptitle) && !SPORT_RE.test(String(p[4] || ''))) continue;
          push({
            title: ptitle, sport: 'Sport', league: '',
            start: p[0], finished_at: p[1],
            teams: [], score: null, status_declared: null, venue: null,
            image: p[5] || '', video: null, channel: liveChannelShape(chan),
          });
        }
      }
    }
  } catch { /* EPG indisponible : les recaps TheSportsDB restent servis */ }
  // --- Phase 5.1 (P1-1a) — VIDÉOS RÉELLES (embeds externes uniquement) ------
  // 1) TheSportsDB eventshighlights.php : correspondance EXACTE par idEvent →
  //    strVideo (YouTube) + strThumb. 2) Repli Dailymotion (sans clé, budget
  //    8 recherches/reconstruction) validé par tokens d'équipes. 3) Cache 24 h
  //    par événement (y compris négatif). Jamais d'URL fabriquée : sans vidéo
  //    réelle, video/embed_url restent null et l'UI désactive le bouton.
  {
    const hlResults = await Promise.allSettled(days.map((d) => fetchSportsDb(`https://www.thesportsdb.com/api/v1/json/${SPORTSDB_KEY}/eventshighlights.php?d=${d}`, 8000)));
    const byId = new Map();
    for (const r of hlResults) {
      const list = r.status === 'fulfilled' && r.value ? (r.value.tvhighlights || []) : [];
      for (const h of list) if (h.idEvent && /^https?:\/\/\S+$/.test(String(h.strVideo || ''))) byId.set(String(h.idEvent), h);
    }
    // Phase 5.2 (P1-2) — YouTube (TheSportsDB strVideo) SEUL : le repli
    // Dailymotion est retiré (embed « forbidden » réel en Côte d'Ivoire).
    // Sans vidéo réelle → pas d'entrée vidéo (l'UI désactive le bouton).
    // P2 (Phase 5.3) — repli ScoreBat Video API (football, résumés OFFICIELS)
    // pour les événements sans YouTube TheSportsDB. La v3 exige un token
    // (variable SCOREBAT_TOKEN — sans token, 403 mesuré) ; la v1 publique est
    // FIGÉE depuis 27/04/2026 (warning officiel de l'endpoint) : elle ne peut
    // matcher que des événements anciens, on l'accepte avec une fenêtre de
    // date large (7 jours) et les tokens d'équipes (jamais de faux positif).
    let scorebatFeed = null;
    const scorebatToken = (process.env.SCOREBAT_TOKEN || '').trim();
    try {
      if (scorebatToken) {
        const sb = await fetchJsonSafe(`https://www.scorebat.com/video-api/v3/feed/?token=${encodeURIComponent(scorebatToken)}`, 9000);
        if (sb && Array.isArray(sb.feed) && sb.feed.length) scorebatFeed = sb.feed;
      }
      if (!scorebatFeed) {
        const v1 = await fetchJsonSafe('https://www.scorebat.com/video-api/v1/', 9000);
        if (Array.isArray(v1) && v1.length) scorebatFeed = v1;
      }
    } catch { /* ScoreBat indisponible : récaps YouTube seuls */ }
    // Le champ `embed` de ScoreBat = bloc HTML avec iframe ; on extrait le src.
    const scorebatIframeSrc = (embedHtml) => {
      const m = /<iframe[^>]*src='([^']+)'|<iframe[^>]*src="([^"]+)"/i.exec(String(embedHtml || ''));
      return (m && (m[1] || m[2])) || '';
    };
    const sbTokensOf = (title) => eventTokens(String(title || ''));
    for (const ev of out) {
      const key = `${liveNorm(ev.title)}@${Math.floor(ev.start / 1800)}`;
      const cached = recapVideoGet(key);
      if (cached !== undefined) { Object.assign(ev, cached || {}); continue; }
      const h = ev.id ? byId.get(String(ev.id)) : null;
      if (h) {
        const embed = youtubeEmbedOf(h.strVideo);
        if (embed) {
          const val = { video: String(h.strVideo), embed_url: embed, video_source: 'thesportsdb', video_thumb: String(h.strThumb || ev.image || ''), video_duration_s: null };
          recapVideoSet(key, val);
          Object.assign(ev, val);
          continue;
        }
      }
      // Repli ScoreBat : l'iframe officielle extraite du champ `embed`
      // (ou l'URL YouTube ré-embeddée) ; validation : ≥ 2 tokens d'équipes
      // partagés ET (v1 figée) date à ± 7 jours de l'événement.
      if (scorebatFeed) {
        const evT = sbTokensOf(ev.title);
        if (evT.length) {
          const score = (item) => {
            const itT = new Set([...sbTokensOf(item.title), ...sbTokensOf(item.side1?.name), ...sbTokensOf(item.side2?.name)]);
            let n = 0;
            for (const t of evT) if (itT.has(t)) n++;
            return n;
          };
          let best = null, bestN = 0;
          for (const item of scorebatFeed) {
            const n = score(item);
            if (n > bestN) { best = item; bestN = n; }
          }
          if (best && bestN >= 2) {
            // Fenêtre de date : l'item porte `date` (v1) ou `date` ISO (v3).
            const dOk = (() => {
              const itd = Date.parse(String(best.date || ''));
              if (!Number.isFinite(itd)) return true; // pas de date : on laisse les tokens décider
              return Math.abs(itd - ev.start * 1000) <= 7 * 24 * 3600 * 1000;
            })();
            const src = scorebatIframeSrc(best.embed) || youtubeEmbedOf(best.embed || '') || '';
            if (dOk && /^https:\/\//.test(src)) {
              const val = {
                video: String(best.websiteUrl || src),
                embed_url: src,
                video_source: 'scorebat',
                video_thumb: String(best.thumbnail || best.thumbnailUrl || ev.image || ''),
                video_duration_s: null,
              };
              recapVideoSet(key, val);
              Object.assign(ev, val);
              continue;
            }
          }
        }
      }
      recapVideoSet(key, null); // négatif mis en cache 24 h
    }
  }
  // Phase 5.1 (P1-1) — les récaps AVEC vidéo réelle passent en tête (la
  // récence reste le tri INSIDE chaque groupe) : l'onglet existe pour les
  // résumés vidéo — sans ce boost, les ~150 événements EPG des 12 dernières
  // heures (sans vidéo) éjectaient du slice de 40 tous les événements
  // TheSportsDB d'hier, seuls à porter des résumés réels.
  out.sort((a, b) => {
    const av = a.embed_url ? 1 : 0;
    const bv = b.embed_url ? 1 : 0;
    if (av !== bv) return bv - av;
    return b.finished_at - a.finished_at;
  });
  const v = { total: out.length, items: out.slice(0, 40), server_now: nowSec };
  recapsCache.t = Date.now();
  recapsCache.v = v;
  noteJob('récapitulatifs : terminé');
  return v;
}
async function handleLiveRecaps(req, res) {
  const v = await fetchRecaps().catch(() => ({ total: 0, items: [] }));
  return send(res, 200, JSON.stringify(v), { ...liveCors(), 'Cache-Control': 'public, max-age=600' });
}

// === Phase 4 Bloc 5 — INSTRUMENTATION SEEK (métriques bornées) ==========
// Le client (PlayerBridge) envoie des lots (≤ 50 événements, ≤ 16 Ko) via
// sendBeacon/fetch keepalive. Anneau mémoire 500 événements, AUCUNE base de
// données, AUCUN disque — le GET agrège p50/p95 latence de seek, reprise,
// buffering et taux d'échec. Rate-limit 20 POST/min/IP (les dépassés sont
// ignorés : l'instrumentation ne doit jamais peser sur l'infra).
const seekMetricsRing = [];
const seekMetricsRate = new Map(); // ip -> timestamps des POST de la minute
function seekRateOk(ip) {
  const now = Date.now();
  const arr = (seekMetricsRate.get(ip) || []).filter((t) => now - t < 60_000);
  if (arr.length >= 20) { seekMetricsRate.set(ip, arr); return false; }
  arr.push(now); seekMetricsRate.set(ip, arr);
  if (seekMetricsRate.size > 5000) { for (const [k, v] of seekMetricsRate) if (v.every((t) => now - t >= 60_000)) seekMetricsRate.delete(k); }
  return true;
}
async function handleSeekMetrics(req, res) {
  const ip = (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'x').toString().split(',')[0].trim();
  if (req.method === 'POST') {
    if (!seekRateOk(ip)) return send(res, 429, '{"ok":false,"error":"rate_limited"}', { 'Content-Type': 'application/json', ...liveCors() });
    let body = '';
    let overflow = false;
    req.on('data', (c) => { body += c; if (body.length > 16_384) { overflow = true; req.destroy(); } });
    req.on('end', () => {
      if (overflow) return;
      try {
        const arr = JSON.parse(body);
        const list = Array.isArray(arr) ? arr : (Array.isArray(arr?.events) ? arr.events : []);
        for (const e of list.slice(0, 50)) {
          if (!e || typeof e !== 'object') continue;
          seekMetricsRing.push({
            kind: String(e.kind || 'seek').slice(0, 16),
            media: String(e.media || 'vod').slice(0, 8),
            mediaType: String(e.mediaType || '').slice(0, 16),
            sourceType: String(e.sourceType || '').slice(0, 24),
            requested: Number.isFinite(Number(e.requested)) ? Number(e.requested) : null,
            target: Number.isFinite(Number(e.target)) ? Number(e.target) : null,
            deltaSec: Number.isFinite(Number(e.deltaSec)) ? Number(e.deltaSec) : null,
            latencyMs: Number.isFinite(Number(e.latencyMs)) ? Math.round(Number(e.latencyMs)) : null,
            resumeMs: Number.isFinite(Number(e.resumeMs)) ? Math.round(Number(e.resumeMs)) : null,
            bufferingMs: Number.isFinite(Number(e.bufferingMs)) ? Math.round(Number(e.bufferingMs)) : null,
            segments: Number.isFinite(Number(e.segments)) ? Number(e.segments) : null,
            fetchErrors: Number.isFinite(Number(e.fetchErrors)) ? Number(e.fetchErrors) : null,
            failed: Boolean(e.failed),
            ts: Number.isFinite(Number(e.ts)) ? Number(e.ts) : Date.now(),
          });
        }
        while (seekMetricsRing.length > 500) seekMetricsRing.shift();
        return send(res, 204, '', { ...liveCors() });
      } catch { return send(res, 400, '{"ok":false,"error":"bad_json"}', { 'Content-Type': 'application/json', ...liveCors() }); }
    });
    return;
  }
  // GET — agrégats exploitables (objectifs du tableau 10 du briefing).
  const seeks = seekMetricsRing.filter((e) => e.kind === 'seek' && !e.failed && Number.isFinite(e.latencyMs));
  const pct = (arr, p) => { if (!arr.length) return null; const s = [...arr].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  const buf = seekMetricsRing.filter((e) => Number.isFinite(e.bufferingMs));
  const payload = {
    total: seekMetricsRing.length,
    seeks: seekMetricsRing.filter((e) => e.kind === 'seek').length,
    seek_latency_p50_ms: pct(seeks.map((e) => e.latencyMs), 0.5),
    seek_latency_p95_ms: pct(seeks.map((e) => e.latencyMs), 0.95),
    seek_accuracy_p50_s: pct(seekMetricsRing.filter((e) => e.kind === 'seek' && !e.failed && Number.isFinite(e.deltaSec)).map((e) => e.deltaSec), 0.5),
    resume_p50_ms: pct(seekMetricsRing.filter((e) => e.kind === 'seek' && !e.failed && Number.isFinite(e.resumeMs)).map((e) => e.resumeMs), 0.5),
    buffering_avg_ms: buf.length ? Math.round(buf.reduce((s, e) => s + (e.bufferingMs || 0), 0) / buf.length) : null,
    seek_fail_rate: (() => { const s = seekMetricsRing.filter((e) => e.kind === 'seek'); return s.length ? s.filter((e) => e.failed).length / s.length : null; })(),
    media_breakdown: seekMetricsRing.reduce((m, e) => { const k = `${e.media}${e.mediaType ? ':' + e.mediaType : ''}`; m[k] = (m[k] || 0) + 1; return m; }, {}),
  };
  return send(res, 200, JSON.stringify(payload), { 'Content-Type': 'application/json', ...liveCors(), 'Cache-Control': 'no-store' });
}

async function handleLiveHotEvents(req, res) {
  // P1-2 (Phase 5.3) — STALE-WHILE-REVALIDATE : le client ne doit JAMAIS
  // attendre une reconstruction (26 s mesurés en prod sur cache périmé,
  // « au chaud / pour vous +3 min »). Cache présent (même périmé) : servi
  // immédiatement, rebuild déclenché en arrière-plan. Cache vide (boot) :
  // repli `pending` honnête, reconstruction en tâche de fond, le client
  // re-tente (le LiveTV recharge déjà périodiquement).
  if (hotEventsCache.v) {
    if (Date.now() - hotEventsCache.t >= 10 * 60_000 && !hotEventsInflight) {
      void fetchHotEvents().catch(() => null);
    }
    return send(res, 200, JSON.stringify(hotEventsCache.v), { ...liveCors(), 'Cache-Control': 'public, max-age=60' });
  }
  if (!hotEventsInflight) void fetchHotEvents().catch(() => null);
  return send(res, 200, JSON.stringify({ total: 0, items: [], pending: true }), { ...liveCors(), 'Cache-Control': 'no-store' });
}
// Événements : programmes à venir (sport d'abord) sur les 5 jours EPG.
async function handleLiveEvents(req, res) {
  const cat = await loadLiveCatalog();
  await loadLiveEpg();
  if (!liveEpg) return send(res, 200, JSON.stringify({ total: 0, items: [] }), liveCors());
  const nowSec = Math.floor(Date.now() / 1000);
  const events = [];
  for (const [epgId, c] of liveEpg.channels) {
    for (const p of (c.p || [])) {
      const cats = String(p[4] || '').toLowerCase();
      if (!/sport|match|foot|rugby|tennis|basket|course|compétition/.test(cats)) continue;
      if (p[1] <= nowSec) continue;
      const chan = cat.channels.find((x) => x.epgId === epgId);
      if (!chan) continue;
      events.push({ start: p[0], stop: p[1], title: p[2], icon: p[5] || '', category: (p[4] || '').split('|')[0], channel: liveChannelShape(chan) });
    }
  }
  events.sort((a, b) => a.start - b.start);
  const body = { total: Math.min(events.length, 40), items: events.slice(0, 40) };
  return send(res, 200, JSON.stringify(body), { ...liveCors(), 'Cache-Control': 'public, max-age=300' });
}
// Pour vous : favoris d'abord, puis catégories les plus regardées.
// Le client envoie ses slugs favoris/historique et ses poids de catégories
// (aucune donnée personnelle ne quitte le stockage local du profil).
async function handleLiveForYou(req, res, u) {
  const cat = await loadLiveCatalog();
  await loadLiveEpg();
  const q = u.searchParams;
  const favs = (q.get('favs') || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20);
  const hist = (q.get('hist') || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 40);
  const cats = (q.get('cats') || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 8);
  const maxAge = Number(q.get('maxAge')) || 0;
  const KID_CATS = new Set(['kids', 'anime', 'enfants', 'jeunesse']);
  const allowed = (c) => !(c.category_id && /adult|porn|xxx|18\+/i.test(c.category_id)) && (maxAge !== 12 || !c.category_id || KID_CATS.has(c.category_id));
  const ranked = [];
  const seen = new Set();
  const push = (c, weight) => { if (c && !seen.has(c.slug)) { seen.add(c.slug); ranked.push({ channel: c, w: weight }); } };
  for (const s of favs) push(cat.bySlug.get(s) || cat.byNewsid.get(s), 10);
  for (const s of hist) push(cat.bySlug.get(s) || cat.byNewsid.get(s), 6);
  let base = cat.channels.filter(allowed);
  if (cats.length) {
    for (const spec of cats) {
      const [label, wRaw] = spec.split(':');
      const w = Number(wRaw) || 1;
      const target = liveNorm(label);
      for (const c of base) {
        const cid = liveNorm(c.category_id || '') || liveNorm(c.category || '');
        if (cid && (cid === target || cid.includes(target))) push(c, 3 + w);
      }
    }
  }
  for (const c of base.slice(0, 400)) push(c, 1);
  ranked.sort((a, b) => b.w - a.w);
  const top = ranked.slice(0, 30).map((x) => x.channel);
  const body = { total: top.length, all_channels: top.map(liveChannelShape) };
  return send(res, 200, JSON.stringify(body), { ...liveCors(), 'Cache-Control': 'private, max-age=60' });
}
async function handleLiveStream(req, res, slug, u) {
  const cat = await loadLiveCatalog();
  // byAnySlug : un slug membre (ancien doublon, variante absorbée) résout la
  // chaîne canonique — et cette source est essayée en PREMIER (?src implicite).
  const c = cat.byAnySlug.get(slug) || cat.bySlug.get(slug) || cat.byNewsid.get(slug);
  if (!c) return send(res, 404, JSON.stringify({ error: 'chaine_inconnue', reason: `slug ${slug} absent du catalogue` }), liveCors());
  // Slug membre demandé sans ?src → cette source est essayée en premier
  // (l'utilisateur visait explicitement cette variante).
  const prefer = (u && u.searchParams.get('src') || '').trim() || (cat.bySlug.get(slug) === c ? '' : slug);
  const preferVariant = u ? (u.searchParams.get('variant') || '').trim() : '';
  // Bloc 5.6 — FALLBACK AUTOMATIQUE : on sonde les sources de la chaîne
  // logique dans l'ordre (source demandée d'abord), jusqu'à la première
  // SAINEMENT vérifiée. Fini le « Aucune source ne répond » au premier
  // placeholder [OFFLINE] ou 403 CDN : le lecteur ne reçoit que du jouable.
  const allSources = Array.isArray(c.sources) && c.sources.length
    ? c.sources
    : [{ slug: c.slug, source: c.source || 'paratv', label: 'Source 1' }];
  const ordered = prefer
    ? [...allSources].sort((a, b) => (String(a.slug) === prefer ? -1 : String(b.slug) === prefer ? 1 : 0))
    : allSources;
  // Phase 5.1 (P0-1) — active_source ASSAINI : les objets sources internes
  // portent player_url (clé Northlive en query string) pour les sondes
  // serveur — jamais exposé au client. Slug/label/qualité suffisent au
  // sélecteur de sources du lecteur.
  const activeSourceShape = (s) => ({ slug: s.slug, source: s.source, label: s.label, quality: s.quality });
  const tried = [];
  for (const s of ordered.slice(0, 5)) {
    const sSlug = String(s.slug || '').replace(/^nl-/, '');
    if ((s.source || 'paratv') === 'northlive') {
      // NB : on ne passe JAMAIS le player_url de la chaîne canonique (qui peut
      // être un m3u8 ParaTV) — northliveResolveStream reconstruit l'URL player
      // officielle depuis le slug de la source. Si l'utilisateur a choisi
      // cette source précise (?src=<slug>), son variant est tenté en premier,
      // avec repli sur les variantes actives (Bloc 5.6).
      const wantFirst = prefer && String(s.slug) === prefer;
      const v = await northliveResolveStream(sSlug, '', { preferVariant: preferVariant || (wantFirst ? sSlug : ''), allowFallback: true, req });
      if (v.ok) {
        return send(res, 200, JSON.stringify({
          ok: true, url: v.url, referer_required: true, expires_at: v.expires_at,
          active_source: activeSourceShape(s), sources: tried.concat({ slug: s.slug, source: s.source, label: s.label || sSlug, ok: true }).concat((v.sources || []).filter((t) => t.ok && t.slug !== s.slug)),
          upstream_tried: v.sources || [],
        }), liveCors());
      }
      tried.push({ slug: s.slug, source: s.source, label: s.label || sSlug, ok: false, reason: v.reason });
      console.warn(`[live] source northlive ${s.slug} injoignable (${v.reason}) — source suivante`);
    } else {
      // ParaTV : m3u8 public — sonde serveur (détecte les placeholders [OFFLINE]).
      const probe = await paratvProbeCached(s.player_url || c.player_url || '');
      if (probe.ok) {
        return send(res, 200, JSON.stringify({
          ok: true, url: s.player_url || c.player_url || '', referer_required: false, expires_at: null, source: 'paratv',
          active_source: activeSourceShape(s), sources: tried.concat({ slug: s.slug, source: 'paratv', label: s.label || sSlug, ok: true }),
        }), { ...liveCors(), 'Cache-Control': 'public, max-age=60' });
      }
      tried.push({ slug: s.slug, source: 'paratv', label: s.label || sSlug, ok: false, reason: probe.reason });
      console.warn(`[live] source paratv ${s.slug} injoignable (${probe.reason}) — source suivante`);
    }
  }
  // Toutes les sources ont échoué : réponse 200 avec un diagnostic honnête
  // (le client affiche son état propre ; jamais d'écran bloquant).
  return send(res, 200, JSON.stringify({
    ok: false, error: 'stream_indisponible',
    reason: `Les ${tried.length} source(s) de cette chaîne ne répondent pas pour l'instant`,
    sources: tried,
  }), liveCors());
}
// Phase 3.1 (Bloc A) — fiche chaîne Live : TOUT ce dont /live/<slug> a besoin
// en UNE requête (le client ne télécharge plus le catalogue de 3 390 chaînes
// juste pour une fiche) : chaîne, EPG (now/next + grille en cours/à venir),
// chaînes similaires (même catégorie puis même pays, avec leur programme).
async function handleLiveChannel(req, res, slug) {
  const cat = await loadLiveCatalog();
  // byAnySlug : fiche d'un slug membre = fiche de la chaîne canonique (deep
  // links des favoris/historique/cartes créés avant la déduplication).
  const c = cat.byAnySlug.get(slug) || cat.bySlug.get(slug) || cat.byNewsid.get(slug);
  if (!c) return send(res, 404, JSON.stringify({ error: 'chaine_inconnue', reason: `slug ${slug} absent du catalogue` }), liveCors());
  await loadLiveEpg();
  const nowSec = Math.floor(Date.now() / 1000);
  let epg = { now: null, next: null, list: [] };
  if (c.epgId && liveEpg && liveEpg.channels.has(c.epgId)) {
    const base = liveEpgNowNext(c.epgId, nowSec);
    // En cours + à venir (et le programme commencé depuis moins de 2 h) —
    // jamais la nuit passée : la grille « À suivre » reste lisible.
    const list = (liveEpg.channels.get(c.epgId).p || [])
      .filter((p) => p[1] > nowSec - 2 * 3600)
      .slice(0, 40)
      .map((p) => ({ title: p[2], desc: p[3] || '', category: (p[4] || '').split('|')[0] || '', icon: p[5] || '', start: p[0], stop: p[1], duration_min: Math.max(1, Math.round((p[1] - p[0]) / 60)) }));
    epg = { ...base, list };
  }
  const shape = (ch, nn) => ({ ...liveChannelShape(ch), epg: nn ? { now: nn.now, next: nn.next } : undefined });
  const similar = [];
  const seen = new Set([c.slug, c.newsid]);
  const push = (ch) => {
    if (!ch || seen.has(ch.slug) || similar.length >= 14) return;
    seen.add(ch.slug);
    const nn = ch.epgId ? liveEpgNowNext(ch.epgId, nowSec) : null;
    similar.push(shape(ch, nn));
  };
  const sameCat = (c.category || '').trim()
    ? cat.channels.filter((x) => x !== c && (x.category || '').trim() === (c.category || '').trim())
    : [];
  const sameCountry = c.country_code
    ? cat.channels.filter((x) => x !== c && x.country_code === c.country_code)
    : [];
  for (const x of sameCat) push(x);
  for (const x of sameCountry) push(x);
  // Repli : chaînes à EPG apparié (jamais une rangée vide sur une fiche EPG).
  if (similar.length < 6) for (const x of cat.channels) { if (x.epgId) push(x); }
  const body = { channel: liveChannelShape(c), epg, similar, server_now: nowSec };
  return send(res, 200, JSON.stringify(body), { ...liveCors(), 'Cache-Control': 'public, max-age=60' });
}
// --- Phase 3.3 (Bloc B) — proxy LOGOS même-origine ------------------------
// Pourquoi : plusieurs hébergeurs de logos (Pluto, Samsung, voomotion…) sont
// lents, certains refusent le hotlinking selon le Referer, et les redirects
// HTTP→HTTPS multiplient les requêtes de la grille (2 600 chaînes). Le BFF
// sert donc les logos : cache mémoire 24 h + Cache-Control navigateur 7 j,
// resize WebP quand sharp est disponible (64–96 px cartes, 128 px fiche) ;
// sinon les octets originaux sont transmis tels quels (jamais d'échec dur).
const LOGO_TTL = 24 * 3600e3;
const LOGO_MAX_BYTES = 64 * 1024 * 1024;
const logoCache = new Map();
let sharpMod = null;
async function sharpOnce() {
  if (sharpMod !== null) return sharpMod;
  try { sharpMod = (await import('sharp')).default; } catch { sharpMod = false; }
  return sharpMod;
}
function logoCachePut(url, buf, type) {
  let total = 0;
  for (const v of logoCache.values()) total += v.buf.length;
  while (total + buf.length > LOGO_MAX_BYTES && logoCache.size) {
    const oldest = logoCache.keys().next().value;
    total -= logoCache.get(oldest)?.buf.length || 0;
    logoCache.delete(oldest);
  }
  logoCache.set(url, { t: Date.now(), buf, type });
}
async function handleLiveLogo(req, res, u) {
  const raw = u.searchParams.get('u') || '';
  let target;
  try { target = new URL(raw); } catch { return send(res, 400, 'url invalide', { 'Content-Type': 'text/plain' }); }
  if (target.protocol !== 'https:' ||
      !/^[a-z0-9][a-z0-9.-]*\\.[a-z]{2,}$/i.test(target.hostname) ||
      /^(localhost|127\\.|10\\.|192\\.168\\.|172\\.(1[6-9]|2\\d|3[01])\\.|169\\.254\\.)/i.test(target.hostname)) {
    return send(res, 400, 'hôte logo non autorisé', { 'Content-Type': 'text/plain' });
  }
  // Channel logos are loaded from their own HTTPS origin; do not proxy or cache
  // image bytes on Render. Browser image rendering does not require CORS.
  res.writeHead(302, {
    Location: target.toString(),
    'Cache-Control': 'public, max-age=300',
    'Access-Control-Allow-Origin': '*',
  });
  return res.end();
}

async function handleLiveStatus(req, res) {
  const epg = await loadLiveEpg();
  // Bloc 4 : le catalogue charge désormais même sans amont ParaTV (Northlive
  // seul fonctionne grâce à la clé serveur) — le statut reflète la réalité.
  const cat = await loadLiveCatalog().catch(() => null);
  return send(res, 200, JSON.stringify({
    epg: { loaded: Boolean(epg), generated_at: epg?.generated_at || null, channels: epg?.channels.size || 0, source: LIVE_EPG_URL ? 'url' : (fs.existsSync(LIVE_EPG_FILE) ? 'file' : 'none') },
    catalog: { total: cat?.channels.length ?? 0, northlive: cat?.northliveCount ?? 0, matched_epg: cat?.matchedEpg ?? 0, dedup_merged: cat?.dedupMerged ?? 0 },
    logos: (() => { const l = cat?.channels || []; const withLogo = l.filter((c) => c.logo).length; return { with: withLogo, total: l.length }; })(),
    // Phase 3.4 (Bloc A) — santé du précalcul : l'instantané trending doit
    // être prêt (préchauffe boot) ; age_s révèle un worker bloqué.
    trending: {
      ready: Boolean(liveTrendingSnap.v),
      total: liveTrendingSnap.v?.total ?? 0,
      age_s: liveTrendingSnap.t ? Math.round((Date.now() - liveTrendingSnap.t) / 1000) : null,
      building: Boolean(liveTrendingSnap.building),
    },
    // Phase 5.2 (P0-2) — état Northlive HONNÊTE et structuré : enabled +
    // reason explicite quand la clé manque (le rapport d'incident 25/12
    // exigeait « northlive: { enabled, reason } » au lieu d'un booléen muet).
    northlive: {
      enabled: Boolean(NORTHLIVE_API_KEY),
      reason: NORTHLIVE_API_KEY ? null : 'missing_key',
      sidecar: nlSidecarUp,
      sidecar_error: nlSidecarError || null,
    },
    northlive_key: Boolean(NORTHLIVE_API_KEY),
    northlive_sidecar: nlSidecarUp,
    northlive_sidecar_error: nlSidecarError || null,
    // Phase 5.1 (P1-4) — taux d'appel réel de la clé publique 123.
    thesportsdb: { calls_today: sportsdbStats.calls, errors_today: sportsdbStats.errors, last_status: sportsdbStats.last_status, last_ms: sportsdbStats.last_ms },
  }), { ...liveCors(), 'Cache-Control': 'no-store' });
}
// =========================================================================

// Résilience proxy (constaté réel 20/12, Node 24) : undici peut lever une
// assertion interne (assert(!this.paused)) quand le navigateur avorte un
// flux relayé — uncaughtException isolée, le serveur reste en vie.
process.on('uncaughtException', (err) => {
  console.warn('[server] exception non fatale interceptée :', String(err && err.message).slice(0, 160));
});

// Phase 5.1 (P0-4) — téléchargement APK via le BFF : le bucket R2 public
// (r2.dev) n'expose aucun header personnalisable et sa réponse est SANS
// Content-Disposition → le navigateur tablette ouvrait l'APK dans un onglet
// qui se refermait sans jamais démarrer le téléchargement (ticket réel
// 25/12). Cette route même-origine streame l'APK R2 avec
// Content-Disposition: attachment + Content-Type APK — le téléchargement
// démarre partout (aucun stockage sur notre infra : simple relais de flux).
const APK_R2_BASE = (process.env.APK_R2_BASE || 'https://pub-4f3b6cf109a84c4792dc21f663beede4.r2.dev').replace(/\/+$/, '');
const APK_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,80}\.apk$/;
async function handleApkDownload(req, res, name) {
  if (!APK_NAME_RE.test(name) || name.includes('..')) return send(res, 400, 'Bad filename');
  let upstream;
  try {
    upstream = await fetch(`${APK_R2_BASE}/android/${encodeURIComponent(name)}`, { signal: AbortSignal.timeout(120_000) });
  } catch { upstream = null; }
  if (!upstream || !upstream.ok || !upstream.body) {
    console.warn(`[apk] amont indisponible pour ${name} (${upstream ? `HTTP ${upstream.status}` : 'fetch échoué'})`);
    return send(res, 502, 'APK indisponible');
  }
  const len = upstream.headers.get('content-length');
  res.writeHead(200, {
    'Content-Type': 'application/vnd.android.package-archive',
    'Content-Disposition': `attachment; filename="${name}"`,
    ...(len ? { 'Content-Length': String(Number(len)) } : {}),
    'Cache-Control': 'public, max-age=300',
    'X-Content-Type-Options': 'nosniff',
  });
  console.log(`[apk] téléchargement ${name} (${len ? `${len} o` : 'taille inconnue'})`);
  Readable.fromWeb(upstream.body).pipe(res);
}

const startedAt = Date.now();

http.createServer((req, res) => {
  // Mission 4.1 (Phase 2.2) : préflight CORS du contenu de sous-titres —
  // traité AVANT la garde GET/HEAD (le routeur renvoyait 405 sur tout
  // OPTIONS : mesure prod 20/12). Le GET text/vtt + ACO:* reste inchangé.
  {
    let p0;
    try { p0 = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
    catch { p0 = ''; }
    if (req.method === 'OPTIONS' && /^\/api\/v2\/subtitles\/content\//.test(p0)) {
      return send(res, 204, '', {
        ...SECURITY_HEADERS,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '86400',
        'Cache-Control': 'no-store',
      });
    }
  }
  // Phase 4 (Bloc 5) — le POST groupé de l'instrumentation seek est admis
  // malgré le garde global GET/HEAD (corps ≤ 16 Ko borné dans le handler).
  // P56 (P2-1) — idem pour le rapport de crash client (corps ≤ 8 Ko borné
  // dans handleCrashReport).
  const isSeekMetricsPost = req.method === 'POST' && (req.url || '').startsWith('/api/v2/metrics/seek');
  const isCrashReportPost = req.method === 'POST' && (req.url || '').startsWith('/api/v2/crash-report');
  if (req.method !== 'GET' && req.method !== 'HEAD' && !isSeekMetricsPost && !isCrashReportPost) return send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });

  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
  catch { return send(res, 400, 'Bad request'); }

  // Phase 4 (Bloc 1) — LIVENESS vs READINESS clairement séparés :
  //  · /health  = liveness, réponse STATIQUE et instantanée (le process
  //    tourne) — aucune sonde réseau, ne peut plus jamais bloquer (la panne
  //    du 24/12 venait d'un fetch amont pendante) ;
  //  · /ready   = readiness, dépendances sondées avec un plafond DUR de 2,5 s
  //    chacune (Promise.allSettled : aucune sonde ne retarde la réponse),
  //    503 si l'amont CRITIQUE (API catalogue) est indisponible. Le détail
  //    reste dans le corps : pas de vert artificiel, pas de rouge inventé.
  if (pathname === '/health') {
    return send(res, 200, JSON.stringify({
      status: 'ok',
      uptime_s: Math.round((Date.now() - startedAt) / 1000),
      bff: Boolean(API_UPSTREAM && API_KEY),
      kidsGate: Boolean(API_UPSTREAM && API_KEY),
      probe: true,
      extract: Boolean(ONYX_UPSTREAM && ONYX_RESOLVE_KEY),
      resolverJvm: Boolean(RESOLVER_JVM_URL),
      plugins: Boolean(RESOLVER_JVM_URL),
      audioMix: Boolean(RESOLVER_JVM_URL),
      live: Boolean(API_UPSTREAM && API_KEY),
      northlive: Boolean(NORTHLIVE_API_KEY),
      sidecar: nlSidecarUp,
      watchdog_freezes: watchdog.freezes,
      crash_reports_24h: crashStats.count,
      crash_last: crashStats.last,
      watchdog: { mode: watchdog.mode, interval_ms: watchdog.interval_ms, timeout_ms: watchdog.timeout_ms, boot_grace_ms: watchdog.boot_grace_ms, max_kills: watchdog.max_kills, kills: watchdog.kills, degraded: watchdog.degraded, last_freeze_at: watchdog.last_freeze_at, last_job: watchdog.last_job },
    }), { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  }
  if (pathname === '/ready') return void handleReady(res);
  // Phase 5.1 (P0-4) — téléchargement APK (avant le fallback SPA /download).
  if (pathname.startsWith('/download/android/')) return void handleApkDownload(req, res, pathname.slice('/download/android/'.length));

  if (pathname === '/probe') return void handleProbe(req, res);
  if (pathname === '/extract') return void handleExtract(req, res);
  if (pathname === '/plugin-search') return void handlePluginSearch(req, res);
  if (pathname === '/plugin-load') return void handlePluginCall(req, res, 'load');
  if (pathname === '/plugin-links') return void handlePluginCall(req, res, 'links');
  if (pathname === '/audio-extract') return void handleAudioExtract(req, res);
  if (pathname === '/audio-status') return void handleAudioStatus(req, res);
  // Phase 3.3 (Bloc A) — alias /vstream.m3u8 : le lecteur Netfly ne branche
  // hls.js que si l'URL contient « .m3u8 » (sinon lecteur natif MP4 → blocage
  // sur un manifeste HLS). Les flux Northlive proxyfis y passent donc par CE
  // chemin (même handler, même cache) ; l'ancien /vstream reste servi (VOD,
  // warm, clients existants).
  // Video manifests and segments are never relayed by this service.
  if (pathname === '/vstream' || pathname === '/vstream.m3u8') {
    return send(res, 410, JSON.stringify({ error: 'media_proxy_disabled', message: 'Use the original media source or an authorized R2 object.' }), {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
  }
  if (pathname === '/stremio-streams') return void handleStremioStreams(req, res);
  if (pathname === '/imdb-suggest') return void handleImdbSuggest(req, res);
  // P56 (P2-1) — rapport de crash client : l'ErrorBoundary POST ses erreurs
  // (fire-and-forget, firewalled par un rate-limit doux) — les crashes réels
  // deviennent visibles dans les logs Railway + compteur /health.
  if (pathname === '/api/v2/crash-report') return void handleCrashReport(req, res);
  // Phase 3 — Live TV : endpoints BFF dédiés (AVANT le proxy /api/* générique).
  // Le catalogue fusionne l'amont ParaTV + Northlive (clé serveur uniquement)
  // et l'EPG XMLTVFr pré-compilé ; aucun jeton/api_key ne sort du serveur.
  if (pathname === '/api/v2/live/status') return void handleLiveStatus(req, res);
  if (pathname === '/api/v2/live/logo') return void handleLiveLogo(req, res, new URL(req.url, 'http://x'));
  if (pathname.startsWith('/api/v2/live/channel/')) return void handleLiveChannel(req, res, decodeURIComponent(pathname.slice('/api/v2/live/channel/'.length)));
  if (pathname === '/api/v2/live/channels') return void handleLiveChannels(req, res, new URL(req.url, 'http://x'));
  if (pathname === '/api/v2/live/epg') return void handleLiveEpg(req, res, new URL(req.url, 'http://x'));
  if (pathname === '/api/v2/live/trending') return void handleLiveTrending(req, res);
  if (pathname === '/api/v2/trending/hero') return void handleTrendingHero(req, res);
  if (pathname === '/api/v2/live/events') return void handleLiveEvents(req, res);
  if (pathname === '/api/v2/live/hot-events') return void handleLiveHotEvents(req, res);
  if (pathname === '/api/v2/live/recaps') return void handleLiveRecaps(req, res);
  if (pathname === '/api/v2/metrics/seek') return void handleSeekMetrics(req, res);
  if (pathname === '/api/v2/live/for-you') return void handleLiveForYou(req, res, new URL(req.url, 'http://x'));
  if (pathname.startsWith('/api/v2/live/stream/')) return void handleLiveStream(req, res, decodeURIComponent(pathname.slice('/api/v2/live/stream/'.length)), new URL(req.url, 'http://x'));
  if (pathname.startsWith('/audio-stream/')) return void handleAudioStream(req, res, pathname.slice('/audio-stream/'.length));
  if (pathname === '/api' || pathname.startsWith('/api/')) {
    // Phase 3.3 : barrière Jeunesse v2 sur les endpoints de liste v2.
    const iq = req.url.indexOf('?');
    const upPath = (iq >= 0 ? req.url.slice(0, iq) : req.url).replace(/^\/api/, '') || '/';
    if (KIDS_GATE_PATHS.test(upPath)) {
      return void handleKidsGate(req, res, upPath, iq >= 0 ? req.url.slice(iq) : '', req.url);
    }
    return proxyApi(req, res, req.url);
  }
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
}).listen(PORT, () => {
  console.log(`[server] PWA servie sur le port ${PORT} · BFF ${API_UPSTREAM && API_KEY ? 'actif' : 'désactivé'} · /probe actif`);
  // Bloc 4.1 : sidecar TLS Northlive — démarré AVEC le serveur (le repli
  // « fetch direct » reste automatique si python3 ou curl_cffi manque).
  nlSpawnSidecar();
  // Phase 3.4 (Bloc A) — PRÉCHAUFFE LIVE au démarrage : catalogue + EPG +
  // instantané trending + événements chauds construits EN TÂCHE DE FOND dès
  // le boot. Le premier utilisateur ne paie plus la chaîne froide (23 s
  // mesuré réel, jusqu'à ~10 min quand la pagination amont rame) : les
  // requêtes reçoivent l'instantané immédiatement (ou un repli `pending`).
  const prewarmLive = async () => {
    const t0 = Date.now();
    try {
      const cat = await loadLiveCatalog();
      await loadLiveEpg();
      if (cat) { liveTrendingSnap.v = await buildTrendingPayload(cat); liveTrendingSnap.t = Date.now(); }
      console.log(`[live] préchauffe terminée en ${((Date.now() - t0) / 1000).toFixed(1)} s (catalogue ${cat?.channels.length ?? 0} · trending ${liveTrendingSnap.v?.total ?? 0})`);
    } catch (e) {
      console.warn(`[live] préchauffe échec (non bloquant) : ${String(e && e.message).slice(0, 120)}`);
    }
    try { await fetchHotEvents(); } catch { /* non bloquant */ }
  };
  void prewarmLive();
  // Phase 5.2 (P2-1, itération) — le hero « Qui regarde ? » est préchauffé au
  // boot : le PREMIER visiteur ne paie jamais la construction froide (le
  // client abandonne au-delà de son timeout et n'aurait pas de fond).
  void buildHeroPayload()
    .then((v) => { heroCache.v = v; heroCache.t = Date.now(); })
    .catch(() => { /* repli dégradé côté client */ });
  // Rafraîchissement en tâche de fond : le catalogue TTL 15 min, l'instantané
  // trending 2 min et les événements chauds (cache interne 10 min) sont
  // recalculés HORS requête — plus jamais une rangée qui attend.
  // P56 (P1-5) : le couple trending + hot-events passe de 4 à 8 min — les deux
  // caches internes (10 min) rendaient les ticks intermédiaires inutiles et
  // multipliaient les tempêtes de sondes/sidecar pour rien.
  setInterval(() => {
    void refreshTrendingInBackground();
    void fetchHotEvents().catch(() => undefined);
  }, 8 * 60_000);
  // EPG XMLTVFr : le fichier amont est régénéré chaque jour (workflow) — on
  // le re-télécharge toutes les 6 h pour rester à jour sans reboot.
  setInterval(() => {
    liveEpgPromise = null;
    void loadLiveEpg();
  }, 6 * 3600_000);

  // Phase 3.5 (Bloc 0) — KEEP-ALIVE anti-veille des services du projet.
  // Railway plan Free endort les services sans trafic (~5 min) : le service
  // amont s'est ré-endormi à 15:17 le 24/12 et TOUS les rebuilds catalogue
  // ont rendu 0 jusqu'à réveil manuel (16:10). Le BFF interroge lui-même ses
  // dépendances toutes les 4 min — maintenir le trafic de base évite la
  // panne « catalogue 0 », sans toucher à la facturation (heures déjà actives).
  const PING_TARGETS = [
    API_UPSTREAM ? { name: 'amont', url: `${API_UPSTREAM}/health` } : null,
    RESOLVER_JVM_URL ? { name: 'resolver-jvm', url: `${RESOLVER_JVM_URL}/health` } : null,
    // No player keep-alive: do not consume Railway or Render free hours just to prevent sleep.
    process.env.ONYX_UPSTREAM ? { name: 'onyx', url: `${String(process.env.ONYX_UPSTREAM).replace(/\/+$/, '')}/health` } : null,
  ].filter(Boolean);
  let lastPingLog = 0;
  const keepAliveTick = async () => {
    const results = await Promise.allSettled(PING_TARGETS.map(async (t) => {
      const r = await fetch(t.url, { signal: AbortSignal.timeout(20_000), headers: { 'User-Agent': 'netfly-keepalive/1.0' } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return t.name;
    }));
    const ok = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
    const bad = results.filter((r) => r.status === 'rejected').map((r) => String(r.reason && r.reason.message || 'échec').slice(0, 40));
    // Log discret : résumé toutes les ~30 min, et immédiat sur anomalie.
    if (bad.length || Date.now() - lastPingLog > 30 * 60_000) {
      console.log(`[keepalive] services réveillés : ${ok.join(', ') || 'aucun'}${bad.length ? ` · échecs : ${bad.join(', ')}` : ''}`);
      lastPingLog = Date.now();
    }
  };
  // Phase 4 (Bloc 1) — recalibré : les 4 monitors UptimeRobot (interval 300 s,
  // mis en place le 24/12) sont devenus le mécanisme PRIMAIRE anti-veille —
  // mesuré : 4 services UP en continu depuis leur création. Le keep-alive
  // interne passe de 4 min à 15 min : simple FILET si le monitoring externe
  // tombe, sans multiplier les requêtes (briefing : éviter les appels
  // répétitifs ; le coût principal — services éveillés — est identique).
  setInterval(() => { void keepAliveTick(); }, 15 * 60_000);
  setTimeout(() => { void keepAliveTick(); }, 20_000);

  // Phase 3.5 (Bloc 3) — boucle de REPRISE catalogue : si le build reste vide
  // (amont réveillé entre-temps), on retente en tâche de fond toutes les 45 s
  // jusqu'au retour d'un catalogue non vide (fin de la panne auto-réparée).
  const catalogRecoveryLoop = async () => {
    for (let i = 0; i < 40; i++) {
      const cat = await loadLiveCatalog().catch(() => null);
      if (cat && cat.channels.length > 0) return;
      await new Promise((r) => setTimeout(r, 45_000));
    }
  };
  void catalogRecoveryLoop();
});
