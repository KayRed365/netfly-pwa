/**
 * Client de l'API stickers Telegram (telegram-sticker-api.onrender.com).
 *
 * L'API renvoie, par pack, une liste de fichiers {url, extension, is_video}.
 * Les extensions possibles sont webp (statique/animé), webm (vidéo) et tgs
 * (Lottie gzippé). Le navigateur sait afficher webp/webm/png/gif nativement,
 * mais PAS tgs sans une lib Lottie : on écarte donc les .tgs au lieu de les
 * afficher cassés (c'est ce qui faisait planter l'ancienne intégration).
 *
 * Le service tourne sur un Render gratuit : il peut dormir ~15 min et répondre
 * lentement au premier appel, et son cache mémoire repart vide à chaque
 * redémarrage. On met donc un timeout, un cache localStorage de 24 h, et les
 * packs Noto (instantanés) restent toujours disponibles en secours côté UI.
 */

const BASE = 'https://telegram-sticker-api.onrender.com';
const TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_PREFIX = 'netfly_tg_pack_';

export interface RemoteSticker {
  /** URL Cloudinary directe du sticker. */
  url: string;
  /** Extension en minuscules (webp | webm | png | gif). */
  ext: string;
  /** true pour un webm (rendu via <video>). */
  video: boolean;
}

/** Extensions que le navigateur affiche sans librairie supplémentaire. */
const RENDERABLE = new Set(['webp', 'png', 'gif', 'webm', 'jpg', 'jpeg']);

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
    /* quota plein : on ignore, le cache n'est qu'une optimisation */
  }
}

/**
 * Récupère les stickers affichables d'un pack Telegram.
 * Renvoie un tableau vide (jamais d'exception) si le pack est introuvable,
 * vide, ou si le service ne répond pas à temps : l'appelant garde alors les
 * packs Noto.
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
        return { url: String(file.url || ''), ext, video: ext === 'webm' || !!file.is_video };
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
 * Packs Telegram proposés dans le tray, en plus des packs Noto instantanés.
 * Un pack qui ne renvoie aucun sticker affichable (ex. 100 % tgs ou absent)
 * est masqué automatiquement côté UI.
 */
export const TELEGRAM_PACKS: { id: string; label: string }[] = [
  { id: 'ChilledCat', label: 'Chilled Cat' },
  { id: 'Peach_and_Goma', label: 'Peach & Goma' },
  { id: 'Pusheen', label: 'Pusheen' },
  { id: 'Capoo_Bugcat', label: 'Bugcat Capoo' },
];
