/**
 * Petits appels v2 complementaires, separes de catalog.ts pour ne pas le
 * reecrire. Le serveur traduit automatiquement (lang=fr par defaut) les
 * titres, resumes, anecdotes et repliques restes en anglais.
 *
 * BFF : appels vers notre propre domaine, `/api/v2/...`. Le serveur ajoute
 * l'en-tete X-API-Key avant de relayer vers l'upstream.
 */
import type { PosterSet, TitleCard } from './catalog';
import { kidMaxAge } from './kids-filter';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');

export function userLang(): string {
  const saved = localStorage.getItem('nf_lang');
  if (saved) return saved;
  const nav = (navigator.language || 'fr').slice(0, 2).toLowerCase();
  return ['fr', 'en', 'es', 'de', 'it'].includes(nav) ? nav : 'fr';
}

async function v2<T>(path: string): Promise<T> {
  const sep = path.includes('?') ? '&' : '?';
  // Pas d'en-tete X-API-Key : le BFF l'ajoute cote serveur.
  const res = await fetch(`${API_BASE_URL}/v2${path}${sep}lang=${userLang()}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function getSuggestions(): Promise<string[]> {
  // BUG 4 (QA 2026-12) : « Les plus chauds » doit suivre le profil actif.
  // Sans kids=1&max_age=N, l'API renvoyait les mots-clés adultes (Dexter,
  // Hunger Games, Pride and Prejudice…) même sur un profil Enfant 12 ans.
  const max = kidMaxAge();
  const data = await v2<{ items?: string[] }>(`/suggestions${max === null ? '' : `?kids=1&max_age=${max}`}`);
  return data.items || [];
}

export interface SimilarCard {
  id: string;
  kind: 'movie' | 'series';
  title: string;
  year?: number;
  rating?: number;
  poster?: PosterSet;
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
  top_episode?: { season?: number; episode?: number; title?: string; rating?: number; still?: string | null };
  season_ratings?: { season: number; rating: number; count: number }[];
  next_episode?: { season?: number; episode?: number; title?: string; airdate?: string; overview?: string };
}

export interface SuccessInfo {
  votes?: number;
  rating?: number;
  popularity_rank?: number;
  popularity_trend?: { direction?: 'up' | 'down' | 'flat' | null; difference: number };
  top250?: number;
  awards?: { wins: number; nominations: number; highlight?: string | null };
  renewal?: string;
  episodes_total?: number;
  reviews?: number;
}

export interface CriticsInfo {
  metascore?: number;
  metascore_is_average?: boolean;
  tomatometer?: number;
  tomatometer_is_average?: boolean;
  seasons?: { season: number; metascore?: number; tomatometer?: number }[];
}

export interface MovieGlance {
  release_world?: string;
  release_fr?: string;
  runtime?: number;
  profit_ratio?: number;
  franchise?: { previous?: SimilarCard | null; next?: SimilarCard | null };
}

export interface TitleExtra {
  awards?: { wins: number; nominations: number; highlight?: string | null };
  ranking?: { rank: number; label: string };
  metascore?: number;
  metascore_is_average?: boolean;
  taglines?: string[];
  trivia?: string[];
  quotes?: { character?: string | null; text: string; episode?: string }[];
  box_office?: { budget?: string; worldwide?: string; opening?: string };
  specs?: { countries?: string[]; languages?: string[]; locations?: string[]; companies?: string[] };
  keywords?: string[];
  creators?: { name: string; role: string; photo?: string | null }[];
  series?: SeriesInfo;
  similar?: SimilarCard[];
  success?: SuccessInfo;
  critics?: CriticsInfo;
  glance?: MovieGlance;
  certificates?: { country: string; rating: string }[];
  goofs?: string[];
  soundtrack?: string[];
  parents_guide?: { label: string; severity: string; level: number }[];
  audience_review?: { text: string; rating?: number | null; total?: number };
}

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
