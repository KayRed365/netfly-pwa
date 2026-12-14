/**
 * Profil de goûts « Pour toi » — ISOLE PAR PROFIL et adossé à Supabase.
 *
 * QA 2026-12 (fuite inter-profils) : la clé `netfly_taste_v1` était GLOBALE au
 * navigateur — tous les profils d'un compte partageaient exactement les mêmes
 * suggestions. Désormais :
 *
 * 1. STOCKAGE LOCAL ISOLÉ : chaque lecture/écriture passe par une clé suffixée
 *    par l'id du profil actif (`nf_taste_v1::<profile_id>`, cf.
 *    profile-storage.ts). Le mode invité retombe sur la clé historique. La
 *    première lecture d'un profil migre l'ancienne valeur globale : personne
 *    ne perd ses goûts à la mise à jour, mais les profils ne se mélangent plus.
 *
 * 2. MIROIR SERVEUR (Supabase) : les goûts sont copiés dans le JSONB
 *    `settings` du profil via la RPC `profile_save_settings` (SECURITY DEFINER,
 *    table en RLS sans policy — le navigateur ne touche jamais la table).
 *    Écriture différée (3 s) à chaque signal ; hydratation à l'activation du
 *    profil depuis `active.settings.taste` (une autre session/appareil du même
 *    profil retrouve ses goûts). Erreur réseau : le cache local suffit.
 *
 * Chaque lecture ajoute du poids aux genres du titre ; l'ouverture d'une fiche
 * en ajoute un peu. Les poids s'estompent avec le temps (demi-vie ~21 jours).
 */
import type { TitleCard } from './catalog';
import { readScoped, writeScoped, SCOPED } from './profile-storage';
import { readActive, settingsOf, saveSettings } from './profiles';

const BASE_KEY = 'netfly_taste_v1'; // clé historique (migration)
const HALF_LIFE_MS = 21 * 24 * 3600 * 1000;
const MIRROR_DEBOUNCE_MS = 3000;

export interface Taste {
  genres: Record<string, { w: number; t: number }>;
  seen: string[]; // jetons des titres déjà regardés (exclus des suggestions)
}

function load(): Taste {
  // readScoped gère : clé par profil + migration unique depuis la clé globale.
  const raw = readScoped(BASE_KEY);
  if (raw) {
    try {
      const t = JSON.parse(raw) as Taste;
      if (t && t.genres && Array.isArray(t.seen)) return t;
    } catch {
      // JSON corrompu : on repart d'un profil de goûts vide
    }
  }
  return { genres: {}, seen: [] };
}

function save(t: Taste) {
  writeScoped(BASE_KEY, JSON.stringify(t));
  scheduleMirror(t);
}

/* ------------------------------------------------------------------ */
/* Miroir Supabase (settings du profil actif)                          */
/* ------------------------------------------------------------------ */

let mirrorTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleMirror(t: Taste) {
  try { clearTimeout(mirrorTimer); } catch { /* premier tour */ }
  mirrorTimer = setTimeout(() => void mirrorNow(t), MIRROR_DEBOUNCE_MS);
}

/**
 * Copie les goûts dans le JSONB settings du profil. Fusionne avec les
 * réglages COURANTS du profil actif (ne réécrit pas une copie périmée).
 * Fire-and-forget : en échec réseau, la prochaine écriture refera le point.
 */
export async function mirrorTaste(t: Taste): Promise<boolean> {
  const active = readActive();
  if (!active) return false; // invité : rien côté serveur (comportement historique)
  const merged = { ...settingsOf(active), taste: t } as unknown as Record<string, unknown>;
  const r = await saveSettings(active.id, merged as never);
  if (!r.ok) console.warn('[taste] miroir Supabase des goûts en échec (local conservé)');
  return r.ok;
}

function mirrorNow(t: Taste) {
  void mirrorTaste(t).catch(() => undefined);
}

/**
 * Hydrate le cache local du profil depuis Supabase (active.settings.taste).
 * Appelé à l'activation d'un profil (use-profile.setActiveProfile) : un
 * appareil qui découvre ce profil hérite de ses goûts déjà appris ailleurs.
 * Le local gagne SI le profil a déjà des goûts locaux plus récents côté
 * contenu — on n'écrase jamais une donnée locale existante par du vide.
 */
export function hydrateTasteFromProfile(): boolean {
  const active = readActive();
  const stored = (active?.settings as Record<string, unknown> | undefined)?.taste as Taste | undefined;
  if (!stored || !stored.genres || !Array.isArray(stored.seen)) return false;
  const local = readScoped(BASE_KEY);
  if (local) return false; // le profil a déjà ses goûts sur cet appareil
  writeScoped(BASE_KEY, JSON.stringify(stored));
  return true;
}

/**
 * Fusionne les goûts à jour dans un objet de réglages avant sauvegarde.
 * Utilisé par la page Paramètres : sa copie de `settingsOf(active)` peut être
 * antérieure à un signal de goût — sans cette fusion, l'enregistrement des
 * réglages réécraserait les goûts avec une version périmée.
 */
export function withLiveTaste<T extends Record<string, unknown>>(settings: T): T {
  return { ...settings, taste: load() } as T;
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

/** Clé effective du cache local (tests + diagnostic). */
export function tasteStorageKey(): string {
  const id = readActive()?.id;
  return id ? `${BASE_KEY}::${id}` : BASE_KEY;
}

// Ré-export du nom SCOPED pour garder un seul point d'import des clés métier.
export { SCOPED };
