/**
 * Petits appels v2 complementaires, separes de catalog.ts pour ne pas le
 * reecrire. Le serveur traduit automatiquement (lang=fr par defaut) les
 * titres, resumes, anecdotes et repliques restes en anglais.
 */
import type { PosterSet, TitleCard } from './catalog';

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

/** Mots-cles chauds du moment pour la page Recherche. */
export async function getSuggestions(): Promise<string[]> {
  const data = await v2<{ items?: string[] }>('/suggestions');
  return data.items || [];
}

export interface SimilarCard {
  id: string;
  kind: 'movie' | 'series';
  title: string;
  year?: number;
  rating?: number;
  poster?: PosterSet;
  /** Champs du serveur, renommes pour TitleCard (voir normalizeSimilar). */
  overview?: string;
  genres?: string[];
  runtime?: number;
}

export interface SeriesInfo {
  network?: string;
  status?: string;
  running?: boolean;
  premiered?: string;
  ended?: string;
  episodes_total?: number;
  episodes_aired?: number;
  top_episode?: {
    season?: number;
    episode?: number;
    title?: string;
    rating?: number;
    still?: string | null;
  };
  season_ratings?: { season: number; rating: number; count: number }[];
  next_episode?: {
    season?: number;
    episode?: number;
    title?: string;
    airdate?: string;
    overview?: string;
  };
}

/** Details enrichis : chaque bloc est optionnel, la fiche masque ce qui manque. */
export interface TitleExtra {
  awards?: { wins: number; nominations: number; highlight?: string | null };
  ranking?: { rank: number; label: string };
  metascore?: number;
  taglines?: string[];
  trivia?: string[];
  quotes?: { character?: string | null; text: string }[];
  box_office?: { budget?: string; worldwide?: string; opening?: string };
  specs?: { countries?: string[]; languages?: string[]; locations?: string[]; companies?: string[] };
  keywords?: string[];
  creators?: { name: string; role: string; photo?: string | null }[];
  series?: SeriesInfo;
  similar?: SimilarCard[];
}

/**
 * Le serveur renvoie overview/runtime ; TitleCard lit synopsis/runtime_minutes.
 * Sans cette conversion, le dos des cartes « Vous aimerez aussi » reste vide.
 */
export function normalizeSimilar(cards?: SimilarCard[]): TitleCard[] {
  return (cards || []).map((card) => ({
    ...(card as unknown as TitleCard),
    synopsis: card.overview ?? (card as unknown as TitleCard).synopsis,
    runtime_minutes: card.runtime ?? (card as unknown as TitleCard).runtime_minutes,
  }));
}

export async function getTitleExtra(token: string): Promise<TitleExtra> {
  return v2<TitleExtra>(`/title/${encodeURIComponent(token)}/extra`);
}
