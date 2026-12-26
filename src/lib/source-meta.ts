/**
 * Métadonnées de source envoyées au menu Qualité du Player :
 * `[1080p] VF · Ansembed`, `[720p - Actif] VO · Vidzy`, pastille rouge si muette.
 *
 * Ordre de sonde (dès le chargement de la liste, sans clic) :
 *   1. lecture directe dans le navigateur (master HLS → RESOLUTION, MP4 → tkhd) ;
 *   2. si CORS bloque ou qu'aucune hauteur n'est lue : sonde SERVEUR `/probe`
 *      (même domaine que la PWA, aucune restriction CORS, Referer de
 *      l'hébergeur transmis). C'est ce qui supprime les « [?] » d'Uqload et
 *      d'Ansembed, dont les masters ne renvoient pas d'en-têtes CORS ;
 *   3. en dernier recours, la qualité déclarée par l'API.
 *
 * Le Referer : celui de la source s'il est connu, sinon celui de l'hébergeur
 * deviné d'après l'URL (anti-hotlink d'Uqload et d'Ansembed). Le serveur
 * réessaie sans Referer si l'hébergeur refuse.
 *
 * Coût réseau borné : 3 sondes en parallèle, cache par URL pour la session.
 */

import { isLoopbackStream } from './native-sources-pure';

const KNOWN: [RegExp, string][] = [
  [/uqload/i, 'Uqload'],
  [/vidzy/i, 'Vidzy'],
  [/smoothpre/i, 'Smoothpre'],
  [/voe|jeremy|megankiddifference/i, 'Voe'],
  [/dood|d000d|ds2play|playmogo|myvidplay/i, 'Dood'],
  [/filemoon|moonplayer|kerapoxy|\/moon\d/i, 'Filemoon'],
  [/multiup/i, 'MultiUp'],
  [/fembed/i, 'Fembed'],
  [/ansembed|anime-sama|animesama|vmpx|vmget|fsvid/i, 'Ansembed'],
  [/sibnet/i, 'Sibnet'],
];

/** Referer anti-hotlink par hébergeur, utilisé quand la source n'en fournit pas. */
const REFERERS: [RegExp, string][] = [
  [/uqload/i, 'https://uqload.cx/'],
  [/ansembed|vmpx|vmget|fsvid/i, 'https://ansembed.net/'],
  [/vidzy/i, 'https://vidzy.org/'],
  [/sibnet/i, 'https://video.sibnet.ru/'],
];

export function guessReferer(url: string): string | undefined {
  for (const [re, ref] of REFERERS) if (re.test(url)) return ref;
  return undefined;
}

export function hosterOf(url: string): string {
  for (const [re, name] of KNOWN) if (re.test(url)) return name;
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    const base = host.split('.').slice(-2, -1)[0] || host;
    return base.charAt(0).toUpperCase() + base.slice(1);
  } catch {
    return 'Source';
  }
}

export function declaredHeight(quality?: string, label?: string): number | undefined {
  const s = `${quality || ''} ${label || ''}`;
  const m = s.match(/(2160|1440|1080|720|576|480|360|240)\s*p/i);
  if (m) return Number(m[1]);
  if (/\b4k\b|uhd/i.test(s)) return 2160;
  if (/\bfhd\b/i.test(s)) return 1080;
  if (/\bhd\b/i.test(s)) return 720;
  return undefined;
}

/* ───────────────────────── Hauteurs connues ───────────────────────── */

const measured = new Map<string, number>();
/** MISSION P4 (QA 2026-12-18) : la hauteur décodée est ramenée au palier
 *  d'affichage (360/480/720/1080…) — « Qualité réelle : 640p » n'existe pas
 *  pour l'utilisateur ; c'était une des deux sources du désaccord badge /
 *  modal qualité. */
const HEIGHT_STEPS = [144, 240, 360, 480, 576, 720, 1080, 1440, 2160];
export function snapHeight(h: number): number {
  if (!Number.isFinite(h) || h <= 0) return 0;
  let best = HEIGHT_STEPS[0];
  for (const s of HEIGHT_STEPS) if (Math.abs(h - s) < Math.abs(h - best)) best = s;
  return best;
}
export function recordMeasuredHeight(url: string, height: number) {
  if (url && Number.isFinite(height) && height > 0) measured.set(url, snapHeight(Math.round(height)));
}
export function measuredHeight(url: string) {
  return measured.get(url);
}

export interface Probe {
  height?: number;
  heights?: number[];
  ok: boolean;
  /** true = hauteur réellement lue dans le flux (pas devinée). */
  real?: boolean;
  /** PHASE 2.5 : true UNIQUEMENT si un verdict serveur explicite (HTTP 4xx/410
   *  du flux lui-même) a prouvé la mort. Un 403 CORS navigateur ou un timeout
   *  réseau ne prouvent rien — l'iframe peut jouer. */
  dead?: true;
  status?: number;
}
const probes = new Map<string, Probe>();
const inflight = new Map<string, Promise<Probe>>();

export function knownProbe(url: string): Probe | undefined {
  return probes.get(url);
}
export function knownAlive(url: string): boolean | undefined {
  return probes.get(url)?.ok;
}
/** PHASE 2.5 (QA 2026-12-17) : VRAI uniquement si la mort a été PRUUVÉE par
 *  un verdict serveur explicite (HTTP 4xx/410 du flux, cap 6 s) — champ
 *  `dead`. Un 403 CORS navigateur (probeHls/probeMp4) ou un timeout réseau
 *  ne prouvent RIEN : la lecture en iframe réussit souvent malgré eux. */
export function isVerifiedDead(url: string): boolean {
  return probes.get(url)?.dead === true;
}
/** Hauteur la plus fiable : mesurée en lecture > lue dans le flux > rien. */
export function probedHeight(url: string): number | undefined {
  return measured.get(url) ?? probes.get(url)?.height;
}
export function probedHeights(url: string): number[] | undefined {
  return probes.get(url)?.heights;
}

/* ───────────────────────── Sondes ───────────────────────── */

const TIMEOUT_MS = 1500;
const SERVER_TIMEOUT_MS = 9000;
const MP4_BYTES = 262143;
const MAX_PARALLEL = 3;

const isHls = (u: string) => /\.m3u8(\?|#|$)|mpegurl/i.test(u);
const isMp4 = (u: string) => /\.mp4(\?|#|$)/i.test(u);
const isProbeable = (u: string) => isHls(u) || isMp4(u);

async function fetchWithTimeout(url: string, init: RequestInit, ms = TIMEOUT_MS): Promise<Response> {
  const ctrl = new AbortController();
  const t = window.setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal, cache: 'no-store', credentials: 'omit' });
  } finally {
    window.clearTimeout(t);
  }
}

export function parseHlsHeights(manifest: string): number[] {
  const out = new Set<number>();
  const re = /#EXT-X-STREAM-INF:[^\n]*RESOLUTION=(\d+)x(\d+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(manifest))) {
    const h = Number(m[2]);
    if (Number.isFinite(h) && h > 0) out.add(h);
  }
  return [...out].sort((a, b) => b - a);
}

export function parseMp4Height(buf: ArrayBuffer): number | undefined {
  const view = new DataView(buf);
  const len = view.byteLength;
  for (let i = 0; i + 8 < len; i++) {
    if (view.getUint8(i) !== 0x74 || view.getUint8(i + 1) !== 0x6b) continue;
    if (view.getUint8(i + 2) !== 0x68 || view.getUint8(i + 3) !== 0x64) continue;
    const version = view.getUint8(i + 4);
    const headerSize = version === 1 ? 32 : 20;
    const afterTimes = i + 4 + 4 + headerSize;
    const matrixEnd = afterTimes + 2 + 2 + 2 + 2 + 36;
    if (matrixEnd + 8 > len) continue;
    const width = view.getUint32(matrixEnd) / 65536;
    const height = view.getUint32(matrixEnd + 4) / 65536;
    if (height > 0 && height < 10000 && width > 0) return Math.round(height);
  }
  return undefined;
}

async function probeHls(url: string): Promise<Probe> {
  const res = await fetchWithTimeout(url, { method: 'GET', mode: 'cors' });
  if (!res.ok && res.status !== 206) return { ok: false }; // PAS dead:true : un 403 CORS navigateur ne prouve pas la mort (l'iframe joue souvent)
  const text = await res.text();
  const heights = parseHlsHeights(text);
  if (heights.length) return { ok: true, height: heights[0], heights, real: true };
  return { ok: /#EXTINF|#EXT-X-TARGETDURATION/i.test(text) };
}

async function probeMp4(url: string): Promise<Probe> {
  const res = await fetchWithTimeout(url, { method: 'GET', mode: 'cors', headers: { Range: `bytes=0-${MP4_BYTES}` } });
  if (!res.ok && res.status !== 206) return { ok: false };
  const height = parseMp4Height(await res.arrayBuffer());
  return height ? { ok: true, height, heights: [height], real: true } : { ok: true };
}

/** Sonde serveur : même domaine, pas de CORS, Referer de l'hébergeur transmis. */
async function probeServer(url: string, referer?: string): Promise<Probe | null> {
  try {
    const qs = new URLSearchParams({ u: url });
    if (referer) qs.set('r', referer);
    const res = await fetchWithTimeout(`/probe?${qs}`, { method: 'GET' }, SERVER_TIMEOUT_MS);
    if (!res.ok) return null;
    const j = (await res.json()) as { ok?: boolean; height?: number; heights?: number[]; status?: number };
    if (j.heights?.length) return { ok: true, height: j.heights[0], heights: j.heights, real: true };
    if (j.height) return { ok: true, height: j.height, heights: [j.height], real: true };
    // 4xx/5xx explicites seulement = source muette ; une erreur réseau n'est pas une preuve.
    if (j.ok === false && typeof j.status === 'number' && j.status >= 400) return { ok: false, dead: true, status: j.status };
    return { ok: j.ok !== false };
  } catch {
    return null;
  }
}

async function runProbe(url: string, quality?: string, label?: string, referer?: string): Promise<Probe> {
  // P56 (P0-1) : loopback torrent — jamais sondé (cf. probeFresh).
  if (isLoopbackStream(url)) return { ok: true };
  let out: Probe | null = null;
  try {
    out = isHls(url) ? await probeHls(url) : isMp4(url) ? await probeMp4(url) : null;
  } catch {
    out = null; // CORS ou délai : on passe à la sonde serveur
  }
  if (!out?.real) {
    const srv = await probeServer(url, referer || guessReferer(url));
    if (srv && (srv.real || !out)) out = srv;
  }
  if (!out) out = { ok: true };
  if (!out.height) {
    const fallback = declaredHeight(quality, label);
    if (fallback) out = { ...out, height: fallback };
  }
  return out;
}

export function probeSource(url: string, quality?: string, label?: string, referer?: string): Promise<Probe> {
  const known = probes.get(url);
  if (known) return Promise.resolve(known);
  const running = inflight.get(url);
  if (running) return running;
  const p = runProbe(url, quality, label, referer)
    .then((r) => {
      probes.set(url, r);
      return r;
    })
    .finally(() => inflight.delete(url));
  inflight.set(url, p);
  return p;
}

/**
 * BUG 4 (QA réelle 2026-12) : prévol AU CLIC d'un flux direct. Les URLs
 * directes expirent (jetons temporaires t=…) ou sont géobloquées : la sonde
 * en cache (posée au chargement de la liste) peut être périmée. Cette sonde
 * FRAÎCHE re-teste l'URL maintenant — verdict 4xx/410 explicite = source
 * muette, on bascule sans erreur sur la suivante. Une erreur réseau de la
 * sonde n'est PAS une preuve de mort : on tente quand même la lecture.
 */
export async function probeFresh(url: string, referer?: string): Promise<Probe> {
  // P56 (P0-1) : le flux du moteur torrent natif (loopback 127.0.0.1) n'est
  // JAMAIS sondé — la sonde serveur verrait le 127.0.0.1 de RAILWAY (refus
  // url_refusee → verdict ok:false → « source morte » alors que le flux tourne
  // sur la machine de l'utilisateur). Le moteur a déjà répondu torrent_add ok.
  if (isLoopbackStream(url)) {
    const out = { ok: true } as Probe;
    probes.set(url, out);
    return out;
  }
  try {
    const qs = new URLSearchParams({ u: url });
    const ref = referer || guessReferer(url);
    if (ref) qs.set('r', ref);
    const res = await fetchWithTimeout(`/probe?${qs}`, { method: 'GET' }, 6000);
    if (!res.ok) {
      const out = { ok: true } as Probe; // sonde injoignable : on ne bloque pas la lecture
      probes.set(url, out);
      return out;
    }
    const j = (await res.json()) as { ok?: boolean; height?: number; heights?: number[]; status?: number };
    let out: Probe;
    if (j.heights?.length) out = { ok: true, height: j.heights[0], heights: j.heights, real: true };
    else if (j.height) out = { ok: true, height: j.height, heights: [j.height], real: true };
    else if (j.ok === false && typeof j.status === 'number' && j.status >= 400) out = { ok: false, dead: true, status: j.status };
    else out = { ok: j.ok !== false };
    probes.set(url, out);
    return out;
  } catch {
    return { ok: true }; // timeout/réseau : lecture tentée quand même
  }
}

export function markDead(url: string) {
  const prev = probes.get(url) || { ok: false };
  probes.set(url, { ...prev, ok: false });
}
/** PHASE 2.5 : mort OBSERVÉE (échec de démarrage réel, watchdog) — preuve plus
 *  forte qu'un 403 CORS : élève le verdict au rang de « prouvé ». */
export function markDeadVerified(url: string) {
  const prev = probes.get(url) || { ok: false };
  probes.set(url, { ...prev, ok: false, dead: true });
}
export function markAlive(url: string) {
  const prev = probes.get(url);
  if (prev && !prev.ok) probes.set(url, { ...prev, ok: true });
}

export function pingSource(url: string): Promise<boolean> {
  return probeSource(url).then((p) => p.ok);
}

export async function probeAll(
  list: { url: string; quality?: string; label?: string; referer?: string }[],
  onBatch?: () => void,
): Promise<void> {
  const todo = list.filter((s) => s?.url && isProbeable(s.url) && !probes.has(s.url));
  for (let i = 0; i < todo.length; i += MAX_PARALLEL) {
    const batch = todo.slice(i, i + MAX_PARALLEL);
    await Promise.all(batch.map((s) => probeSource(s.url, s.quality, s.label, s.referer).catch(() => ({ ok: true }))));
    onBatch?.();
  }
}

export async function pingAll(urls: string[]): Promise<void> {
  await probeAll(urls.map((url) => ({ url })));
}
