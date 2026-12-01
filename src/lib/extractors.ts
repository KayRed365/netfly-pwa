import { PLAYER_URL } from './player-bridge';

/**
 * Sources extraites par le Netfly Player (service separe).
 *
 * Le Player expose /api/catalog/search et /api/catalog/sources, qui
 * transforment les pages d'hebergeurs (Uqload, Vidzy, Voe, Dood...) en flux
 * directement lisibles (HLS ou MP4). La cle reste cote serveur du Player :
 * le navigateur n'en a pas besoin.
 *
 * Si l'appel echoue (reseau, CORS, delai), on renvoie une liste vide :
 * l'appelant retombe alors sur ses sources habituelles, sans casser la page.
 */

export interface ExtractedSource {
  url: string;
  hoster: string;
  type: 'hls' | 'mp4';
  lang?: string;
  quality?: string;
  label?: string;
  player?: string;
  version?: string;
}

export interface ExtractQuery {
  title: string;
  year?: number;
  kind: 'movie' | 'series';
  season?: number;
  episode?: number;
}

// Voe renvoie actuellement une video de test au lieu du film : on l'ecarte.
const DECOY = /test-videos\.co\.uk|big[_-]?buck[_-]?bunny/i;

const cache = new Map<string, { at: number; data: ExtractedSource[] }>();
const TTL = 10 * 60 * 1000;

function timeout(ms: number): AbortSignal | undefined {
  try {
    return (AbortSignal as unknown as { timeout?: (n: number) => AbortSignal }).timeout?.(ms);
  } catch {
    return undefined;
  }
}

interface RawEntry { kind?: string; year?: number | string; refs?: unknown[] }
interface RawSource { success?: boolean; url?: string; type?: string; hoster?: string; lang?: string; quality?: string }

export async function extractedSources(p: ExtractQuery): Promise<ExtractedSource[]> {
  if (!PLAYER_URL || !p.title) return [];
  const key = JSON.stringify(p);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.data;

  try {
    const sRes = await fetch(`${PLAYER_URL}/api/catalog/search?q=${encodeURIComponent(p.title)}`, {
      signal: timeout(12000),
    });
    if (!sRes.ok) return [];
    const s = (await sRes.json()) as { entries?: RawEntry[] };
    const entries = (s.entries || []).filter((e) =>
      p.kind === 'movie' ? e.kind === 'movie' : e.kind !== 'movie'
    );
    const pick =
      entries.find((e) => !p.year || Math.abs(Number(e.year) - p.year) <= 1) || entries[0];
    if (!pick?.refs?.length) return [];

    const q = new URLSearchParams({
      refs: JSON.stringify(pick.refs),
      sa: String(p.season || 1),
      epi: String(p.episode || 1),
    });
    const rRes = await fetch(`${PLAYER_URL}/api/catalog/sources?${q.toString()}`, {
      signal: timeout(25000),
    });
    if (!rRes.ok) return [];
    const r = (await rRes.json()) as { sources?: RawSource[] };

    const data: ExtractedSource[] = (r.sources || [])
      .filter((x) => x.success && x.url && !DECOY.test(x.url) && (x.type === 'hls' || x.type === 'mp4'))
      .sort((a, b) => (a.type === 'hls' ? 0 : 1) - (b.type === 'hls' ? 0 : 1))
      .map((x) => {
        const hoster = x.hoster || 'Source';
        const version = x.lang || '';
        return {
          url: x.url as string,
          hoster,
          type: x.type as 'hls' | 'mp4',
          lang: x.lang,
          quality: x.quality,
          player: hoster,
          version,
          label: version ? `${hoster} · ${version}` : hoster,
        };
      });

    cache.set(key, { at: Date.now(), data });
    return data;
  } catch {
    return [];
  }
}
