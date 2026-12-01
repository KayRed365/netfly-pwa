/**
 * Petits appels v2 complementaires, separes de catalog.ts pour ne pas le
 * reecrire. Le serveur traduit automatiquement en francais (lang=fr par
 * defaut) les titres et resumes restes en anglais.
 */
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
const API_KEY = import.meta.env.VITE_API_KEY || '';

export function userLang(): string {
  const saved = localStorage.getItem('nf_lang');
  if (saved) return saved;
  const nav = (navigator.language || 'fr').slice(0, 2).toLowerCase();
  return ['fr', 'en', 'es', 'de', 'it'].includes(nav) ? nav : 'fr';
}

async function v2<T>(path: string): Promise<T> {
  const sep = path.includes('?') ? '&' : '?';
  const res = await fetch(`${API_BASE_URL}/v2${path}${sep}lang=${userLang()}`, {
    headers: { 'X-API-Key': API_KEY },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export interface HotKeyword {
  label: string;
  heat: 'ultra' | 'hot';
}

/** Mots-cles chauds du moment, avec leur niveau de chaleur. */
export async function getHotKeywords(): Promise<HotKeyword[]> {
  const data = await v2<{ keywords?: HotKeyword[]; items?: string[] }>('/suggestions');
  if (data.keywords?.length) return data.keywords;
  // Compatibilite avec l'ancienne forme de reponse.
  return (data.items || []).map((label, i) => ({ label, heat: i < 3 ? 'ultra' : 'hot' }));
}

/** Ancien nom, conserve pour les appels existants. */
export async function getSuggestions(): Promise<string[]> {
  return (await getHotKeywords()).map((k) => k.label);
}

export interface EpisodeSource {
  id: string;
  provider: string;
  hoster: string;
  lang: string;
}

export interface SeasonSources {
  season: number;
  /** cle = numero d'episode sous forme de chaine */
  episodes: Record<string, EpisodeSource[]>;
  status: 'matched' | 'empty' | 'no_match' | 'not_series';
}

/** Lecteurs disponibles pour chaque episode d'une saison. */
export async function getSeasonSources(token: string, season: number): Promise<SeasonSources> {
  return v2<SeasonSources>(`/title/${encodeURIComponent(token)}/season/${season}/sources`);
}
