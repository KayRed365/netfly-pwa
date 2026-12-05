/**
 * Métadonnées de source envoyées au menu Qualité du Player :
 * `[1080p] VF · Ansembed`, `[720p - Actif] VO · Vidzy`, pastille rouge si muette.
 *
 * - hoster  : nom lisible de l'hébergeur réel, d'après l'URL.
 * - height  : hauteur RÉELLE, lue dans le manifeste HLS ou la boîte tkhd du MP4
 *             dès le chargement de la liste. Plus besoin de jouer la source
 *             pour voir « 1080p » à la place de « [?] ».
 * - heights : toutes les variantes du master HLS (1080, 720, 480…), pour que le
 *             menu Qualité les propose sans attendre.
 * - ok      : la source répond. Une erreur CORS (réponse opaque) n'est jamais
 *             comptée comme panne : seules les vraies 4xx/5xx ou un délai
 *             dépassé le sont.
 *
 * Coût réseau borné : 3 sondes en parallèle, 1,2 s par source, 256 Ko lus au
 * maximum pour un MP4, embeds ignorés, résultat caché par URL.
 */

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

/** Hauteur mesurée par le Player sur la source réellement jouée (prioritaire). */
const measured = new Map<string, number>();
export function recordMeasuredHeight(url: string, height: number) {
  if (url && Number.isFinite(height) && height > 0) measured.set(url, Math.round(height));
}
export function measuredHeight(url: string) {
  return measured.get(url);
}

/** Résultat de la sonde : hauteur max + toutes les variantes. */
export interface Probe {
  height?: number;
  heights?: number[];
  ok: boolean;
}
const probes = new Map<string, Probe>();
const inflight = new Map<string, Promise<Probe>>();

export function knownProbe(url: string): Probe | undefined {
  return probes.get(url);
}
export function knownAlive(url: string): boolean | undefined {
  return probes.get(url)?.ok;
}
/** Hauteur la plus fiable connue pour une URL, sans réseau. */
export function probedHeight(url: string): number | undefined {
  return measured.get(url) ?? probes.get(url)?.height;
}
export function probedHeights(url: string): number[] | undefined {
  return probes.get(url)?.heights;
}

/* ───────────────────────── Sondes ───────────────────────── */

const TIMEOUT_MS = 1200;
const MP4_BYTES = 262143; // 256 Ko : assez pour un moov en tête de fichier
const MAX_PARALLEL = 3;

const isHls = (u: string) => /\.m3u8(\?|#|$)|mpegurl/i.test(u);
const isMp4 = (u: string) => /\.mp4(\?|#|$)/i.test(u);
const isProbeable = (u: string) => isHls(u) || isMp4(u);

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const ctrl = new AbortController();
  const t = window.setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal, cache: 'no-store', credentials: 'omit' });
  } finally {
    window.clearTimeout(t);
  }
}

/** Toutes les hauteurs déclarées par un master HLS, de la plus grande à la plus petite. */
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

/** Hauteur réelle depuis la boîte tkhd d'un MP4 (version 0 et version 1). */
export function parseMp4Height(buf: ArrayBuffer): number | undefined {
  const view = new DataView(buf);
  const len = view.byteLength;
  for (let i = 0; i + 8 < len; i++) {
    // "tkhd"
    if (view.getUint8(i) !== 0x74 || view.getUint8(i + 1) !== 0x6b) continue;
    if (view.getUint8(i + 2) !== 0x68 || view.getUint8(i + 3) !== 0x64) continue;
    const version = view.getUint8(i + 4);
    // tkhd : version(1) flags(3) [times] trackId reserved duration ... matrix(36) width height
    const headerSize = version === 1 ? 32 : 20;
    const afterTimes = i + 4 + 4 + headerSize;
    const matrixEnd = afterTimes + 2 + 2 + 2 + 2 + 36; // layer, altGroup, volume, reserved, matrix
    if (matrixEnd + 8 > len) continue;
    const width = view.getUint32(matrixEnd) / 65536;
    const height = view.getUint32(matrixEnd + 4) / 65536;
    if (height > 0 && height < 10000 && width > 0) return Math.round(height);
  }
  return undefined;
}

async function probeHls(url: string): Promise<Probe> {
  const res = await fetchWithTimeout(url, { method: 'GET', mode: 'cors' });
  if (!res.ok && res.status !== 206) return { ok: false };
  const text = await res.text();
  const heights = parseHlsHeights(text);
  if (heights.length) return { ok: true, height: heights[0], heights };
  // Playlist de média (pas un master) : le flux répond, mais sans variante déclarée.
  return { ok: /#EXTINF|#EXT-X-TARGETDURATION/i.test(text) };
}

async function probeMp4(url: string): Promise<Probe> {
  const res = await fetchWithTimeout(url, {
    method: 'GET',
    mode: 'cors',
    headers: { Range: `bytes=0-${MP4_BYTES}` },
  });
  if (!res.ok && res.status !== 206) return { ok: false };
  const buf = await res.arrayBuffer();
  const height = parseMp4Height(buf);
  return height ? { ok: true, height } : { ok: true };
}

/** Dernier recours quand CORS interdit la lecture : la source répond-elle ? */
async function probeAlive(url: string): Promise<Probe> {
  try {
    const res = await fetchWithTimeout(url, { method: 'HEAD', mode: 'cors' });
    if (res.type === 'opaque') return { ok: true };
    return { ok: res.ok || res.status === 206 || res.status === 405 };
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') return { ok: false };
    try {
      await fetchWithTimeout(url, { method: 'GET', mode: 'no-cors', headers: { Range: 'bytes=0-1' } });
      return { ok: true }; // réponse opaque : le serveur a répondu
    } catch (e2) {
      return { ok: (e2 as Error)?.name !== 'AbortError' };
    }
  }
}

async function runProbe(url: string, quality?: string, label?: string): Promise<Probe> {
  let out: Probe = { ok: true };
  try {
    out = isHls(url) ? await probeHls(url) : isMp4(url) ? await probeMp4(url) : await probeAlive(url);
  } catch {
    out = await probeAlive(url).catch(() => ({ ok: true }));
  }
  // Pas de hauteur lue (CORS, moov en fin de fichier…) : on garde la déclarée.
  if (!out.height) {
    const fallback = declaredHeight(quality, label);
    if (fallback) out = { ...out, height: fallback };
  }
  return out;
}

export function probeSource(url: string, quality?: string, label?: string): Promise<Probe> {
  const known = probes.get(url);
  if (known) return Promise.resolve(known);
  const running = inflight.get(url);
  if (running) return running;
  const p = runProbe(url, quality, label)
    .then((r) => {
      probes.set(url, r);
      return r;
    })
    .finally(() => inflight.delete(url));
  inflight.set(url, p);
  return p;
}

/** Marque une source comme muette après un échec réel de lecture. */
export function markDead(url: string) {
  const prev = probes.get(url) || { ok: false };
  probes.set(url, { ...prev, ok: false });
}
export function markAlive(url: string) {
  const prev = probes.get(url);
  if (prev && !prev.ok) probes.set(url, { ...prev, ok: true });
}

/** Compat : ancien nom, utilisé ailleurs dans le code. */
export function pingSource(url: string): Promise<boolean> {
  return probeSource(url).then((p) => p.ok);
}

/**
 * Sonde toutes les sources directes, au plus MAX_PARALLEL à la fois.
 * `onBatch` est appelé après chaque lot pour rafraîchir le menu au fil de l'eau
 * au lieu d'attendre la dernière source.
 */
export async function probeAll(
  list: { url: string; quality?: string; label?: string }[],
  onBatch?: () => void,
): Promise<void> {
  const todo = list.filter((s) => s?.url && isProbeable(s.url) && !probes.has(s.url));
  for (let i = 0; i < todo.length; i += MAX_PARALLEL) {
    const batch = todo.slice(i, i + MAX_PARALLEL);
    await Promise.all(batch.map((s) => probeSource(s.url, s.quality, s.label).catch(() => ({ ok: true }))));
    onBatch?.();
  }
}

/** Compat : ancien nom. */
export async function pingAll(urls: string[]): Promise<void> {
  await probeAll(urls.map((url) => ({ url })));
}
