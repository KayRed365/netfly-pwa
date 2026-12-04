/**
 * Métadonnées de source envoyées au menu Qualité du Player :
 * `[720p - Actif] VF · Uqload`, `[1080p] VO · Vidzy`, pastille rouge si muette.
 *
 * - hoster : nom lisible de l'hébergeur réel, d'après l'URL.
 * - height : hauteur mesurée par le Player (`source-resolution`), sinon
 *            déduite de la qualité déclarée (« 1080p », « HD »…).
 * - ok     : résultat d'un ping. Un ping coûte une requête, jamais le flux :
 *            HEAD sinon GET Range 0-1 ; résultat mis en cache 10 minutes.
 *            Une erreur CORS (opaque) n'est PAS comptée comme panne : seules
 *            les vraies réponses 4xx/5xx ou un délai dépassé le sont.
 */

const KNOWN: [RegExp, string][] = [
  [/uqload/i, 'Uqload'],
  [/vidzy/i, 'Vidzy'],
  [/smoothpre/i, 'Smoothpre'],
  [/voe|jeremy|megankiddifference/i, 'Voe'],
  [/dood|d000d|ds2play/i, 'Dood'],
  [/filemoon|moonplayer|kerapoxy/i, 'Filemoon'],
  [/multiup/i, 'MultiUp'],
  [/fembed/i, 'Fembed'],
  [/ansembed|anime-sama|animesama/i, 'Ansembed'],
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

/** Hauteurs mesurées par le Player, par URL. */
const measured = new Map<string, number>();
export function recordMeasuredHeight(url: string, height: number) {
  if (url && Number.isFinite(height) && height > 0) measured.set(url, Math.round(height));
}
export function measuredHeight(url: string) {
  return measured.get(url);
}

type Ping = { ok: boolean; at: number };
const PING_TTL = 10 * 60 * 1000;
const pings = new Map<string, Ping>();
const inflight = new Map<string, Promise<boolean>>();

async function doPing(url: string): Promise<boolean> {
  const tryOnce = async (init: RequestInit) => {
    const ctrl = new AbortController();
    const t = window.setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await fetch(url, { ...init, signal: ctrl.signal, cache: 'no-store', credentials: 'omit' });
      if (res.type === 'opaque') return true; // no-cors : réponse reçue, pas d'info → considéré vivant
      return res.ok || res.status === 206 || res.status === 405;
    } finally {
      window.clearTimeout(t);
    }
  };
  try {
    return await tryOnce({ method: 'HEAD', mode: 'cors' });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') return false;
    try {
      // CORS refusé : on vérifie au moins que le serveur répond.
      return await tryOnce({ method: 'GET', mode: 'no-cors', headers: { Range: 'bytes=0-1' } });
    } catch (e2) {
      return (e2 as Error)?.name === 'AbortError' ? false : true;
    }
  }
}

/** État connu sans réseau (undefined = jamais testé). */
export function knownAlive(url: string): boolean | undefined {
  const p = pings.get(url);
  return p && Date.now() - p.at < PING_TTL ? p.ok : undefined;
}

export function pingSource(url: string): Promise<boolean> {
  const known = knownAlive(url);
  if (known !== undefined) return Promise.resolve(known);
  const running = inflight.get(url);
  if (running) return running;
  const p = doPing(url)
    .then((ok) => {
      pings.set(url, { ok, at: Date.now() });
      return ok;
    })
    .finally(() => inflight.delete(url));
  inflight.set(url, p);
  return p;
}

/** Ping de toutes les sources directes en parallèle (embeds ignorés). */
export async function pingAll(urls: string[]): Promise<void> {
  await Promise.all(urls.filter((u) => /\.m3u8|\.mp4|mpegurl/i.test(u)).map((u) => pingSource(u)));
}
