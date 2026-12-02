/**
 * Profil de goûts « Pour toi », 100 % local (localStorage) : rien n'est envoyé au serveur.
 * Chaque lecture ajoute du poids aux genres du titre ; l'ouverture d'une fiche en ajoute un peu.
 * Les poids s'estompent avec le temps (demi-vie ~21 jours) pour suivre les envies du moment.
 */
import type { TitleCard } from './catalog';

const KEY = 'netfly_taste_v1';
const HALF_LIFE_MS = 21 * 24 * 3600 * 1000;

interface Taste {
  genres: Record<string, { w: number; t: number }>;
  seen: string[]; // jetons des titres déjà regardés (exclus des suggestions)
}

function load(): Taste {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const t = JSON.parse(raw) as Taste;
      if (t && t.genres && Array.isArray(t.seen)) return t;
    }
  } catch {
    // stockage indisponible
  }
  return { genres: {}, seen: [] };
}

function save(t: Taste) {
  try {
    localStorage.setItem(KEY, JSON.stringify(t));
  } catch {
    // quota : on ignore
  }
}

function decayed(w: number, t: number, now: number) {
  return w * Math.pow(0.5, (now - t) / HALF_LIFE_MS);
}

/** Enregistre un signal de goût. `played` = vraie lecture (poids fort). */
export function recordTaste(item: { id?: string; genres?: string[] }, played = false) {
  if (!item.genres?.length) return;
  const t = load();
  const now = Date.now();
  const add = played ? 3 : 1;
  for (const g of item.genres.slice(0, 4)) {
    const cur = t.genres[g];
    t.genres[g] = { w: (cur ? decayed(cur.w, cur.t, now) : 0) + add, t: now };
  }
  if (played && item.id && !t.seen.includes(item.id)) t.seen = [item.id, ...t.seen].slice(0, 300);
  save(t);
}

/** Genres préférés, du plus fort au plus faible. */
export function topGenres(limit = 3): string[] {
  const t = load();
  const now = Date.now();
  return Object.entries(t.genres)
    .map(([g, v]) => [g, decayed(v.w, v.t, now)] as const)
    .filter(([, w]) => w >= 1.5)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([g]) => g);
}

/**
 * Suggestions « Pour toi » : titres d'un pool (tendances, classements) qui partagent
 * les genres préférés, notés par nombre de genres en commun puis par note IMDb.
 */
export function forYou(pool: TitleCard[], limit = 18): { genres: string[]; items: TitleCard[] } {
  const genres = topGenres(3);
  if (!genres.length) return { genres, items: [] };
  const seen = new Set(load().seen);
  const uniq = new Map<string, TitleCard>();
  for (const it of pool) if (!uniq.has(it.id) && !seen.has(it.id)) uniq.set(it.id, it);
  const scored = [...uniq.values()]
    .map((it) => {
      const g = it.genres || [];
      const score = genres.reduce((s, name, i) => s + (g.includes(name) ? 3 - i : 0), 0);
      return { it, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || (b.it.rating || 0) - (a.it.rating || 0));
  return { genres, items: scored.slice(0, limit).map((x) => x.it) };
}
