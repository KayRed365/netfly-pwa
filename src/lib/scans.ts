import { PLAYER_URL } from './player-bridge';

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

const norm = (t: string) =>
  String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();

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
  const queries = [title, originalTitle].filter(Boolean) as string[];
  const wanted = queries.map(norm).filter(Boolean);
  for (const q of queries) {
    const s = await getJson<{ entries?: any[] }>(`${API}/catalog/search?group=anime&q=${encodeURIComponent(q)}`);
    for (const e of s?.entries || []) {
      const name = norm(e?.title || '');
      if (!name || !wanted.some((w) => name === w || ` ${name} `.includes(` ${w} `) || ` ${w} `.includes(` ${name} `))) continue;
      const ref = (e?.refs || []).find((r: any) => r?.provider === 'anime-sama' && r?.id);
      if (ref) return String(ref.id);
    }
  }
  return null;
}

export async function getScanPanels(slug: string): Promise<ScanPanel[]> {
  const r = await getJson<{ panels?: ScanPanel[] }>(`${API}/catalog/scans?slug=${encodeURIComponent(slug)}`);
  return Array.isArray(r?.panels) ? (r!.panels as ScanPanel[]) : [];
}

export async function getScanChapters(slug: string, path: string): Promise<ScanChapter[]> {
  const r = await getJson<{ chapters?: ScanChapter[] }>(
    `${API}/catalog/scan-chapters?slug=${encodeURIComponent(slug)}&path=${encodeURIComponent(path)}`,
    30000
  );
  const list = Array.isArray(r?.chapters) ? (r!.chapters as ScanChapter[]) : [];
  // /catalog/scan-img?u=… -> ${PLAYER_URL}/api/catalog/scan-img?u=… (le proxy ajoute la clé côté serveur)
  return list.map((c) => ({ n: c.n, pages: c.pages.map((p) => (p.startsWith('/') ? `${API}${p}` : p)) }));
}
