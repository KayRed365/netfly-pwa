import { PLAYER_URL } from './player-bridge';
import { normTitle } from './extractors';

/**
 * Scans Anime-Sama, via le proxy /api du Player (la clé Onyx reste côté serveur).
 *  1. /api/catalog/search?group=anime  -> entrée dont une ref vient d'anime-sama (slug)
 *  2. /api/catalog/scans?slug=         -> panneaux (« Scans VF », « One Shot »…)
 *  3. /api/catalog/scan-chapters       -> chapitres, pages déjà réécrites vers /catalog/scan-img
 * Les images passent par le relais (Referer Anime-Sama), jamais en direct depuis le navigateur.
 */
export interface ScanPanel { name: string; path: string; lang: string }
export interface ScanChapter { n: number; pages: string[] }

const API = `${PLAYER_URL}/api`;
const cache = new Map<string, unknown>();

async function getJson<T>(url: string, ms = 20000): Promise<T | null> {
  if (cache.has(url)) return cache.get(url) as T;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) return null;
    const j = (await r.json()) as T;
    cache.set(url, j);
    return j;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

export async function findScanSlug(title: string, originalTitle?: string): Promise<string | null> {
  if (!PLAYER_URL) return null;
  const wanted = [title, originalTitle].filter(Boolean).map((t) => normTitle(t as string));
  for (const q of [title, originalTitle].filter(Boolean) as string[]) {
    const s = await getJson<{ entries?: any[] }>(`${API}/catalog/search?group=anime&q=${encodeURIComponent(q)}`);
    for (const e of s?.entries || []) {
      const name = normTitle(e?.title || '');
      if (!wanted.some((w) => w && (name === w || ` ${name} `.includes(` ${w} `) || ` ${w} `.includes(` ${name} `)))) continue;
      const ref = (e?.refs || []).find((r: any) => r?.provider === 'anime-sama' && r?.id);
      if (ref) return String(ref.id);
    }
  }
  return null;
}

export async function getScanPanels(slug: string): Promise<ScanPanel[]> {
  const r = await getJson<{ panels?: ScanPanel[] }>(`${API}/catalog/scans?slug=${encodeURIComponent(slug)}`);
  return Array.isArray(r?.panels) ? r!.panels! : [];
}

export async function getScanChapters(slug: string, path: string): Promise<ScanChapter[]> {
  const r = await getJson<{ chapters?: ScanChapter[] }>(
    `${API}/catalog/scan-chapters?slug=${encodeURIComponent(slug)}&path=${encodeURIComponent(path)}`,
    30000
  );
  const list = Array.isArray(r?.chapters) ? r!.chapters! : [];
  // /catalog/scan-img?u=… -> ${PLAYER_URL}/api/catalog/scan-img?u=…
  return list.map((c) => ({ n: c.n, pages: c.pages.map((p) => (p.startsWith('/') ? `${API}${p}` : p)) }));
}
