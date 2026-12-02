import { PLAYER_URL } from './player-bridge';

/**
 * Sources extraites par le Netfly Player (via Onyx) : flux directement lisibles.
 *
 * 1. recherche du titre chez le Player (/api/catalog/search) ;
 * 2. choix de l'entrée dont l'année correspond (±1) ;
 * 3. extraction des flux (/api/catalog/sources) ;
 * 4. on écarte les leurres (Voe renvoie parfois une vidéo de test) et on garde
 *    uniquement HLS et MP4, HLS en premier.
 *
 * Groupes Onyx : les providers sont séparés en `vod` (Frembed, French-Stream)
 * et `anime` (AnimeSama). Sans `group=anime`, AnimeSama n'est jamais interrogé
 * — c'est la raison pour laquelle aucune source anime ne remontait. On tente
 * donc `vod`, puis `anime` en repli.
 *
 * La clé d'API reste côté serveur du Player : le navigateur n'en a pas besoin.
 * En cas d'échec (réseau, CORS, délai), la fonction renvoie [] sans lever d'erreur.
 */

export interface ExtractedSource {
  url: string;
  hoster: string;
  lang?: string;
  quality?: string;
  type: 'hls' | 'mp4';
}

export interface ExtractQuery {
  title: string;
  year?: number;
  kind: 'movie' | 'series';
  season?: number;
  episode?: number;
}

const DECOY = /test-videos\.co\.uk|bigbuckbunny|big_buck_bunny/i;
const CACHE = new Map<string, { at: number; data: ExtractedSource[] }>();
const TTL = 10 * 60 * 1000;

async function getJson(url: string, ms: number): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Un groupe de providers Onyx : vod (films/séries) ou anime (AnimeSama). */
async function sourcesForGroup(p: ExtractQuery, group?: 'anime'): Promise<ExtractedSource[]> {
  const sq = new URLSearchParams({ q: p.title });
  if (group) sq.set('group', group);

  const s = await getJson(`${PLAYER_URL}/api/catalog/search?${sq.toString()}`, 12000);
  const entries: any[] = Array.isArray(s?.entries) ? s.entries : [];
  if (!entries.length) return [];

  // Le groupe anime ne distingue pas toujours film et série : on ne filtre
  // par `kind` que lorsque c'est exploitable.
  const sameKind = entries.filter((e) => (p.kind === 'movie' ? e?.kind === 'movie' : e?.kind !== 'movie'));
  const pool = group === 'anime' ? entries : (sameKind.length ? sameKind : entries);
  const pick = pool.find((e) => !p.year || !e?.year || Math.abs(Number(e.year) - p.year) <= 1) || pool[0];
  if (!pick?.refs?.length) return [];

  const q = new URLSearchParams({
    refs: JSON.stringify(pick.refs),
    sa: String(p.season || 1),
    epi: String(p.episode || 1),
  });
  const r = await getJson(`${PLAYER_URL}/api/catalog/sources?${q.toString()}`, 25000);
  const list: any[] = Array.isArray(r?.sources) ? r.sources : [];

  return list
    .filter((x) => x?.success !== false && x?.url && !DECOY.test(String(x.url)))
    .filter((x) => x.type === 'hls' || x.type === 'mp4')
    .sort((a, b) => (a.type === 'hls' ? 0 : 1) - (b.type === 'hls' ? 0 : 1))
    .map((x) => ({
      url: String(x.url),
      hoster: String(x.hoster || x.name || 'Source'),
      lang: x.lang || x.version || undefined,
      quality: x.quality || undefined,
      type: x.type as 'hls' | 'mp4',
    }));
}

export async function extractedSources(p: ExtractQuery): Promise<ExtractedSource[]> {
  if (!PLAYER_URL || !p.title) return [];
  const key = JSON.stringify(p);
  const hit = CACHE.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.data;

  try {
    let data = await sourcesForGroup(p);
    // Aucune source côté vod : l'œuvre est peut-être un anime (AnimeSama).
    if (!data.length) data = await sourcesForGroup(p, 'anime');
    CACHE.set(key, { at: Date.now(), data });
    return data;
  } catch {
    return [];
  }
}
