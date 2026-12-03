/**
 * Client de l'API stickers Telegram (telegram-sticker-api.onrender.com).
 *
 * /get/<pack> renvoie {files:[{url, extension, is_video, is_animated}]} servis
 * depuis Cloudinary. Attention : /packs et /stats ne lisent que le cache
 * mémoire du service (vide après chaque redémarrage) ; un "0 pack" n'empêche
 * donc pas /get/<pack> de répondre.
 *
 * Extensions : webp (statique), webm (vidéo), tgs (Lottie gzippé, rendu par
 * TgsSticker via lottie-web + pako chargés à la demande).
 * Cache localStorage 24 h + timeout ; les packs Noto restent en secours.
 */

const BASE = 'https://telegram-sticker-api.onrender.com';
const TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_PREFIX = 'netfly_tg_pack_v2_';

export interface RemoteSticker {
  /** URL Cloudinary directe du sticker. */
  url: string;
  /** Extension en minuscules (webp | webm | tgs | png | gif). */
  ext: string;
  /** true pour un webm (rendu via <video>). */
  video: boolean;
  /** true pour un tgs (rendu Lottie). */
  lottie: boolean;
}

const RENDERABLE = new Set(['webp', 'png', 'gif', 'webm', 'jpg', 'jpeg', 'tgs']);

function readCache(name: string): RemoteSticker[] | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + name);
    if (!raw) return null;
    const { at, items } = JSON.parse(raw) as { at: number; items: RemoteSticker[] };
    if (!Array.isArray(items) || Date.now() - at > TTL_MS) return null;
    return items;
  } catch {
    return null;
  }
}

function writeCache(name: string, items: RemoteSticker[]): void {
  try {
    localStorage.setItem(CACHE_PREFIX + name, JSON.stringify({ at: Date.now(), items }));
  } catch {
    /* quota plein : le cache n'est qu'une optimisation */
  }
}

/**
 * Récupère les stickers d'un pack Telegram. Ne lève jamais : renvoie [] si le
 * pack est introuvable, vide ou si le service ne répond pas à temps.
 */
export async function fetchPack(name: string, timeoutMs = 12000): Promise<RemoteSticker[]> {
  const cached = readCache(name);
  if (cached) return cached;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${BASE}/get/${encodeURIComponent(name)}`, { signal: ctrl.signal });
    if (!res.ok) return [];
    const data = await res.json();
    const files: unknown[] = Array.isArray(data?.files) ? data.files : [];
    const items: RemoteSticker[] = files
      .map((f) => {
        const file = f as { url?: string; extension?: string; is_video?: boolean };
        const ext = String(file.extension || '').toLowerCase();
        return { url: String(file.url || ''), ext, video: ext === 'webm' || !!file.is_video, lottie: ext === 'tgs' };
      })
      .filter((s) => s.url && RENDERABLE.has(s.ext));
    if (items.length) writeCache(name, items);
    return items;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Packs proposés dans le tray (vérifiés le 03/12 : ChilledCat = .tgs animés,
 * Pusheen = 30 .webp). Un pack vide est masqué automatiquement côté UI.
 */
export const TELEGRAM_PACKS: { id: string; label: string }[] = [
  { id: 'ChilledCat', label: 'Chilled Cat' },
  { id: 'Pusheen', label: 'Pusheen' },
  { id: 'Peach_and_Goma', label: 'Peach & Goma' },
  { id: 'Capoo_Bugcat', label: 'Bugcat Capoo' },
];
