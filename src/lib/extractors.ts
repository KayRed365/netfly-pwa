import { PLAYER_URL } from './player-bridge';

/**
 * Sources extraites par le Netfly Player (via Onyx) : flux directement lisibles.
 *
 * 1. recherche du titre chez le Player (/api/catalog/search), groupes vod ET anime
 *    interrogés EN PARALLÈLE puis fusionnés. Avant, le groupe anime n'était tenté
 *    que si vod ne renvoyait rien : une série d'animation présente à la fois chez
 *    Frembed et chez AnimeSama (ex. Gravity Falls) n'avait jamais les sources
 *    AnimeSama ;
 * 2. choix STRICT de l'entrée : titre proche (normalisé) ET année compatible ;
 * 3. extraction des flux (/api/catalog/sources) ;
 * 4. leurres écartés (Voe : vidéo de test), doublons retirés, HLS puis MP4.
 *
 * La clé d'API reste côté serveur du Player. En cas d'échec, renvoie [].
 */

export interface ExtractedSource {
  url: string;
  hoster: string;
  lang?: string;
  quality?: string;
  type: 'hls' | 'mp4';
  provider?: string;
}

export interface ExtractQuery {
  title: string;
  /** Titre original (IMDb) : souvent celui qu'utilisent les sites anime. */
  originalTitle?: string;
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

export function normTitle(s: string): string {
  return String(s || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\u2018\u2019'`]/g, '')
    .replace(/\b(vf|vostfr|vfq|multi|french|truefrench|hd|4k|uhd)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/^(le|la|les|l|un|une|des|the|a|an)\s+/, '')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Correspondance de titre : égalité, ou l'un contient l'autre (mots entiers). */
function titleMatches(entryTitle: string, wanted: string[]): boolean {
  const e = normTitle(entryTitle);
  if (!e) return false;
  return wanted.some((w) => {
    if (!w) return false;
    if (e === w) return true;
    const pad = (x: string) => ` ${x} `;
    return pad(e).includes(pad(w)) || pad(w).includes(pad(e));
  });
}

function pickEntry(entries: any[], p: ExtractQuery, group?: 'anime'): any | null {
  const wanted = [p.title, p.originalTitle].filter(Boolean).map((t) => normTitle(t as string));
  const byTitle = entries.filter((e) => titleMatches(e?.title || e?.name || '', wanted));
  if (!byTitle.length) return null;

  // Film / série : AnimeSama ne distingue pas toujours, on ne filtre pas en anime.
  const byKind = group === 'anime'
    ? byTitle
    : byTitle.filter((e) => (p.kind === 'movie' ? e?.kind === 'movie' : e?.kind !== 'movie'));
  if (!byKind.length) return null;

  if (!p.year) return byKind[0];
  // Année : rejet si les deux sont connues et ne collent pas (±1 an).
  const ok = byKind.filter((e) => !e?.year || Math.abs(Number(e.year) - p.year!) <= 1);
  if (!ok.length) return null;
  const exact = ok.find((e) => wanted.includes(normTitle(e?.title || e?.name || '')));
  return exact || ok[0];
}

async function sourcesForGroup(p: ExtractQuery, group?: 'anime'): Promise<ExtractedSource[]> {
  const queries = Array.from(new Set([p.title, p.originalTitle].filter(Boolean))) as string[];
  let pick: any = null;
  for (const q of queries) {
    const sq = new URLSearchParams({ q });
    if (group) sq.set('group', group);
    const s = await getJson(`${PLAYER_URL}/api/catalog/search?${sq.toString()}`, 15000);
    const entries: any[] = Array.isArray(s?.entries) ? s.entries : [];
    pick = pickEntry(entries, p, group);
    if (pick) break;
  }
  if (!pick?.refs?.length) return [];

  const q = new URLSearchParams({
    refs: JSON.stringify(pick.refs),
    sa: String(p.season || 1),
    epi: String(p.episode || 1),
  });
  const r = await getJson(`${PLAYER_URL}/api/catalog/sources?${q.toString()}`, 30000);
  const list: any[] = Array.isArray(r?.sources) ? r.sources : [];

  return list
    .filter((x) => x?.success !== false && x?.url && !DECOY.test(String(x.url)))
    .filter((x) => x.type === 'hls' || x.type === 'mp4')
    .map((x) => ({
      url: String(x.url),
      hoster: String(x.hoster || x.name || 'Source'),
      lang: x.lang || x.version || undefined,
      quality: x.quality || undefined,
      type: x.type as 'hls' | 'mp4',
      provider: x.provider || undefined,
    }));
}

export async function extractedSources(p: ExtractQuery): Promise<ExtractedSource[]> {
  if (!PLAYER_URL || !p.title) return [];
  const key = JSON.stringify(p);
  const hit = CACHE.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.data;

  try {
    const [vod, anime] = await Promise.all([
      sourcesForGroup(p).catch(() => [] as ExtractedSource[]),
      sourcesForGroup(p, 'anime').catch(() => [] as ExtractedSource[]),
    ]);
    const seen = new Set<string>();
    const data = [...vod, ...anime]
      .filter((s) => (seen.has(s.url) ? false : (seen.add(s.url), true)))
      .sort((a, b) => (a.type === 'hls' ? 0 : 1) - (b.type === 'hls' ? 0 : 1));
    CACHE.set(key, { at: Date.now(), data });
    return data;
  } catch {
    return [];
  }
}
