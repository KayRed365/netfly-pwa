import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { sessionToken } from '@/lib/account';
import { activeProfileId } from '@/lib/profile-storage';
import type { WatchingItem } from '@/lib/api';

type Rpc = Record<string, unknown>;

async function rpc(fn: string, args: Rpc): Promise<Rpc | null> {
  if (!isSupabaseConfigured) return null;
  const { data, error } = await (supabase as unknown as {
    rpc: (f: string, a: Rpc) => Promise<{ data: unknown; error: unknown }>;
  }).rpc(fn, args);
  if (error) return null;
  return (data || null) as Rpc | null;
}

function context() {
  const token = sessionToken();
  const profileId = activeProfileId();
  return token && profileId ? { token, profileId } : null;
}

const titleId = (url: string) => url;
const mediaType = (type: WatchingItem['type']) => (type === 'series' ? 'series' : 'movie');

/**
 * Durable profile-scoped continuation/history storage.
 *
 * LocalStorage remains the instant/offline cache used by the UI. These helpers
 * mirror each change to Supabase RPCs backed by app_continue_watching and
 * app_watch_history, both keyed by profile_id. A network failure never blocks
 * playback; the next local update retries the write.
 */
export async function syncContinueUpsert(item: WatchingItem): Promise<boolean> {
  // Phase 3.1 : les chaînes live restent locales au profil (le schéma
  // Supabase ne porte que movie/series) — aucune écriture, non-régression VOD.
  if (item.type === 'live') return false;
  const ctx = context();
  if (!ctx) return false;
  const result = await rpc('profile_continue_upsert', {
    p_token: ctx.token,
    p_profile_id: ctx.profileId,
    p_title_id: titleId(item.url),
    p_title_name: item.title,
    p_media_type: mediaType(item.type),
    p_season: null,
    p_episode: null,
    p_position_seconds: Math.max(0, Math.floor(item.currentTime || 0)),
    p_duration_seconds: Math.max(0, Math.floor(item.duration || 0)),
    p_poster_url: item.cover || null,
    p_backdrop_url: null,
  });
  // CHANTIER 6 : la fonction SQL RETURNS TABLE — PostgREST renvoie la LIGNE
  // écrite (pas {ok:true}). La présence d'un id/title_id prouve la réussite.
  return Boolean(result && (result.ok === true || result.id || result.title_id));
}

export async function syncHistoryUpsert(item: WatchingItem): Promise<boolean> {
  // Phase 3.1 : idem — les chaînes live ne quittent jamais le stockage local.
  if (item.type === 'live') return false;
  const ctx = context();
  if (!ctx) return false;
  const result = await rpc('profile_history_upsert', {
    p_token: ctx.token,
    p_profile_id: ctx.profileId,
    p_title_id: titleId(item.url),
    p_title_name: item.title,
    p_media_type: mediaType(item.type),
    p_season: null,
    p_episode: null,
    p_position_seconds: Math.max(0, Math.floor(item.currentTime || 0)),
    p_duration_seconds: Math.max(0, Math.floor(item.duration || 0)),
    p_source_url: item.url,
    p_poster_url: item.cover || null,
  });
  // CHANTIER 6 : même convention RETURNS TABLE que profile_continue_upsert.
  return Boolean(result && (result.ok === true || result.id || result.title_id));
}

export async function syncContinueRemove(url: string): Promise<boolean> {
  const ctx = context();
  if (!ctx) return false;
  const result = await rpc('profile_continue_remove', {
    p_token: ctx.token,
    p_profile_id: ctx.profileId,
    p_title_id: titleId(url),
    p_season: null,
    p_episode: null,
  });
  return Boolean(result?.ok === true);
}

export async function fetchContinueWatching(limit = 20): Promise<WatchingItem[] | null> {
  const ctx = context();
  if (!ctx) return null;
  const result = await rpc('profile_continue_list', {
    p_token: ctx.token,
    p_profile_id: ctx.profileId,
    p_limit: limit,
  });
  // CHANTIER 6 : RETURNS TABLE -> PostgREST renvoie un TABLEAU NU. L'ancien
  // test `result.ok === true && Array.isArray(result.items)` ne pouvait JAMAIS
  // être vrai : l'hydratation depuis le nuage était muette (le miroir écrivait
  // côté base mais la liste n'était jamais relue).
  const items = Array.isArray(result) ? result : Array.isArray(result?.items) ? result.items : null;
  if (!items) return null;
  return items.map((row: any) => ({
    type: row.media_type === 'series' ? 'series' : 'movie',
    url: String(row.title_id || ''),
    title: String(row.title_name || ''),
    cover: String(row.poster_url || ''),
    progress: progressOf(Number(row.position_seconds || 0), Number(row.duration_seconds || 0)),
    currentTime: Number(row.position_seconds || 0),
    duration: Number(row.duration_seconds || 0),
    lastWatched: row.last_watched_at ? new Date(row.last_watched_at).getTime() : Date.now(),
  })).filter((item: WatchingItem) => item.url && item.title);
}

function progressOf(position: number, duration: number): number {
  if (!duration || duration <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((position / duration) * 100)));
}
