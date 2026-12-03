/**
 * Lecture par episode. Le navigateur ne manipule que des jetons nf_ : ni ID
 * IMDb, ni URL d'hebergeur. Le titre et l'annee de la fiche sont renvoyes au
 * serveur pour lui eviter un aller-retour vers IMDb.
 *
 * BFF : les appels partent vers notre propre domaine, `/api/v2/...`. Le serveur
 * ajoute l'en-tete X-API-Key avant de relayer vers l'upstream.
 */
import { userLang } from './catalog-extra';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');

export interface EpisodeSource {
  id: string;
  hoster: string;
  lang: string;
  season: number;
  episode: number;
}

export interface TitleMeta {
  title: string;
  original_title?: string | null;
  year?: number | null;
}

function metaQuery(meta: TitleMeta) {
  const params = new URLSearchParams({ title: meta.title, lang: userLang() });
  if (meta.original_title) params.set('original', meta.original_title);
  if (meta.year) params.set('year', String(meta.year));
  return params.toString();
}

async function call<T>(path: string): Promise<T> {
  // Pas d'en-tete X-API-Key : le BFF l'ajoute cote serveur.
  const res = await fetch(`${API_BASE_URL}${path}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Lecteurs disponibles pour un episode precis. */
export async function getEpisodeSources(
  token: string,
  season: number,
  episode: number,
  meta: TitleMeta
): Promise<EpisodeSource[]> {
  const data = await call<{ sources?: EpisodeSource[] }>(
    `/v2/title/${token}/episode/${season}/${episode}/sources?${metaQuery(meta)}`
  );
  return data.sources || [];
}

/** Numeros d'episodes reellement disponibles chez nos sources, pour une saison. */
export async function getSeasonAvailable(
  token: string,
  season: number,
  meta: TitleMeta
): Promise<number[]> {
  try {
    const data = await call<{ episodes?: number[] }>(
      `/v2/title/${token}/season/${season}/available?${metaQuery(meta)}`
    );
    return data.episodes || [];
  } catch {
    return [];
  }
}
