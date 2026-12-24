import type { Channel } from './api';

/**
 * Phase 3 — Live TV : pont vers les endpoints BFF /api/v2/live/*.
 * Le navigateur ne voit jamais la clé Northlive ni l'api_key amont : tous les
 * appels passent par notre propre domaine (le BFF ajoute les secrets serveur).
 */

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');

export interface LiveChannel extends Channel {
  /** Slug stable côté BFF (newsid amont ou nl-<slug> Northlive). */
  slug?: string;
  /** Source du flux : paratv (direct) ou northlive (résolu à la demande). */
  source?: 'paratv' | 'northlive';
  /** Id de chaîne EPG XMLTVFr apparié côté serveur (ex. « TF1.fr »). */
  epgId?: string | null;
  /**
   * Bloc 3 (mission 24/12) — sources multiples de la chaîne LOGIQUE :
   * les doublons dédoublonnés côté BFF deviennent des sources, comme les
   * sources d'un film VOD. Absent si la chaîne n'a qu'un seul flux.
   */
  sources?: LiveChannelSource[];
}

/** Une source de flux d'une chaîne logique (Bloc 3). */
export interface LiveChannelSource {
  slug: string;
  source?: 'paratv' | 'northlive';
  /** « Serveur B · HD », « Source 1 », « Serveur 2 · FHD »… */
  label?: string;
  quality?: string;
  player_url?: string;
}

export interface LiveProg {
  title: string;
  desc: string;
  category: string;
  icon: string;
  start: number; // epoch s
  stop: number; // epoch s
  duration_min?: number;
  progress_pct?: number;
  est_en_cours?: boolean;
}

export interface LiveNowNext {
  now: LiveProg | null;
  next: LiveProg | null;
  list?: LiveProg[];
}

export interface LiveCatalog {
  total: number;
  categories: Record<string, LiveChannel[]>;
  all_channels: LiveChannel[];
}

async function jsonFetch<T>(url: string, ms: number, fallback: T): Promise<T> {
  try {
    const c = new AbortController();
    const timer = window.setTimeout(() => c.abort(), ms);
    const r = await fetch(url, { signal: c.signal });
    window.clearTimeout(timer);
    if (!r.ok) return fallback;
    return (await r.json()) as T;
  } catch {
    return fallback;
  }
}

/** Catalogue live fusionné (ParaTV + Northlive côté serveur, EPG apparié). */
export async function fetchLiveCatalog(timeoutMs = 25_000): Promise<LiveCatalog | null> {
  return jsonFetch<LiveCatalog | null>(`${API_BASE_URL}/v2/live/channels`, timeoutMs, null);
}

/** now/next pour un lot d'ids EPG (≤ 80 par appel). */
export async function fetchLiveEpgNow(ids: string[], timeoutMs = 12_000): Promise<Record<string, LiveNowNext | null>> {
  if (!ids.length) return {};
  const qs = ids.slice(0, 80).map(encodeURIComponent).join(',');
  // Le BFF répond { server_now, generated_at, epg: { <id>: {now,next} } } —
  // on ne renvoie QUE la carte epg (le client fusionne id -> now/next).
  const d = await jsonFetch<{ server_now: number; epg?: Record<string, LiveNowNext | null> }>(
    `${API_BASE_URL}/v2/live/epg?ids=${qs}`, timeoutMs, { server_now: 0 },
  );
  return d?.epg || {};
}

export interface TrendingItem extends LiveChannel {
  epg: { now: LiveProg | null; next: LiveProg | null };
}

/** Chaînes chaudes : sport/info/cinéma EN COURS + prime time + éditorial. */
export async function fetchLiveTrending(timeoutMs = 12_000): Promise<TrendingItem[]> {
  const d = await jsonFetch<{ total: number; items: TrendingItem[] }>(`${API_BASE_URL}/v2/live/trending`, timeoutMs, { total: 0, items: [] });
  return d.items || [];
}

export interface LiveEvent {
  start: number;
  stop: number;
  title: string;
  icon: string;
  category: string;
  channel: LiveChannel;
}

/** Événements (sport) à venir depuis l'EPG XMLTVFr. */
export async function fetchLiveEvents(timeoutMs = 12_000): Promise<LiveEvent[]> {
  const d = await jsonFetch<{ total: number; items: LiveEvent[] }>(`${API_BASE_URL}/v2/live/events`, timeoutMs, { total: 0, items: [] });
  return d.items || [];
}

/* ---------- Bloc 6 (mission 24/12) — événements CHAUDS avec vraies images --- */

/** Chaîne qui diffuse l'événement (matchée côté BFF via l'EPG). */
export interface HotEventChannel extends LiveChannel {
  epg_match?: { title: string; start: number; stop: number };
}

/** Événement chaud : TheSportsDB/ESPN + retransmissions de notre EPG. */
export interface HotEvent {
  title: string;
  sport: string;
  league: string;
  start: number;
  stop: number;
  /** Affiche/thumb réelle (TheSportsDB) ou icône XMLTVFr du programme. */
  image: string;
  /** Têtes de combattants (ESPN) en complément d'affiche. */
  fighters: string[];
  /** Chaînes de notre base qui diffusent (vide = à venir sans CTA lecture). */
  channels: HotEventChannel[];
}

/** Événements chauds (hero + rangée) : images réelles, heure, chaîne diffusante. */
export async function fetchLiveHotEvents(timeoutMs = 20_000): Promise<HotEvent[]> {
  const d = await jsonFetch<{ total: number; items: HotEvent[] }>(`${API_BASE_URL}/v2/live/hot-events`, timeoutMs, { total: 0, items: [] });
  return d.items || [];
}

/** Rangées « Pour vous » : favoris d'abord puis catégories les plus vues. */
export async function fetchLiveForYou(params: { favs?: string[]; hist?: string[]; cats?: string[]; maxAge?: number | null }, timeoutMs = 12_000): Promise<LiveChannel[]> {
  const qs = new URLSearchParams();
  if (params.favs?.length) qs.set('favs', params.favs.join(','));
  if (params.hist?.length) qs.set('hist', params.hist.join(','));
  if (params.cats?.length) qs.set('cats', params.cats.join(','));
  if (params.maxAge === 12) qs.set('maxAge', '12');
  const d = await jsonFetch<{ total: number; all_channels: LiveChannel[] }>(`${API_BASE_URL}/v2/live/for-you?${qs.toString()}`, timeoutMs, { total: 0, all_channels: [] });
  return d.all_channels || [];
}

export interface LiveStreamResolve {
  ok: boolean;
  url: string;
  referer_required?: boolean;
  expires_at?: string | null;
  /** Source active renvoyée par le BFF (après fallback serveur). */
  active_source?: LiveChannelSource;
  /** Sources testées par le BFF : les ok:true sont jouables. */
  sources?: Array<LiveChannelSource & { ok: boolean; reason?: string }>;
  error?: string;
  reason?: string;
}

/* ---------- Phase 3.1 — fiche chaîne /live/<slug> ---------- */

export interface LiveChannelFull {
  channel: LiveChannel;
  /** now/next + grille « À suivre » (en cours + à venir, 40 max). */
  epg: { now: LiveProg | null; next: LiveProg | null; list: LiveProg[] };
  /** Même catégorie puis même pays — chacune avec son now/next. */
  similar: Array<LiveChannel & { epg?: { now: LiveProg | null; next: LiveProg | null } }>;
  server_now: number;
}

/** Fiche complète d'une chaîne en UNE requête BFF (jamais le catalogue entier). */
export async function fetchLiveChannel(slug: string, timeoutMs = 15_000): Promise<LiveChannelFull | null> {
  return jsonFetch<LiveChannelFull | null>(
    `${API_BASE_URL}/v2/live/channel/${encodeURIComponent(slug)}`, timeoutMs, null,
  );
}

/** Minutes restantes du programme en cours (horloge fournie, testable). */
export function liveProgRemainingMin(prog: { start: number; stop: number }, nowSec: number): number {
  return Math.max(0, Math.round((prog.stop - nowSec) / 60));
}

/** « 42 min restantes » / « 1 h 05 restante » — pur, testé par vitest. */
export function remainingLabel(prog: { start: number; stop: number }, nowSec: number): string {
  const min = liveProgRemainingMin(prog, nowSec);
  if (min <= 0) return 'se termine';
  if (min < 60) return `${min} min restantes`;
  const h = Math.floor(min / 60);
  return `${h} h ${String(min % 60).padStart(2, '0')} restantes`;
}

/** « Aujourd'hui 20:55 » / « Demain 08:00 » / « jeu. 26 12:30 » — pur, testé. */
export function formatDayHour(start: number, nowSec: number): string {
  const d = new Date(start * 1000);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const dayStart = (t: number) => { const x = new Date(t * 1000); x.setHours(0, 0, 0, 0); return Math.floor(x.getTime() / 1000); };
  const diffDays = Math.round((dayStart(start) - dayStart(nowSec)) / 86400);
  if (diffDays === 0) return `Aujourd'hui ${hm}`;
  if (diffDays === 1) return `Demain ${hm}`;
  return `${d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })} ${hm}`;
}

/**
 * Résolution du flux d'une chaîne par le BFF (Bloc 5) : le serveur sonde les
 * sources de la chaîne logique dans l'ordre et renvoie la PREMIÈRE SAINEMENT
 * vérifiée (placeholders [OFFLINE] ParaTV écartés, variantes Northlive essayées
 * avec empreinte navigateur). `src` : source précise demandée (sélecteur).
 */
export async function resolveLiveStream(slug: string, opts?: { src?: string; timeoutMs?: number }): Promise<LiveStreamResolve> {
  const qs = opts?.src ? `?src=${encodeURIComponent(opts.src)}` : '';
  try {
    const c = new AbortController();
    const timer = window.setTimeout(() => c.abort(), opts?.timeoutMs ?? 25_000);
    const r = await fetch(`${API_BASE_URL}/v2/live/stream/${encodeURIComponent(slug)}${qs}`, { signal: c.signal });
    window.clearTimeout(timer);
    const j = (await r.json()) as LiveStreamResolve;
    return j;
  } catch (e) {
    return { ok: false, url: '', error: 'stream_indisponible', reason: String(e instanceof Error ? e.message : e).slice(0, 120) };
  }
}

/* ---------- Helpers purs (testés par vitest) ---------- */

/** « 20:55 → 22:30 » à partir d'epochs (format HH:MM, heure locale). */
export function formatHours(start?: number, stop?: number): string {
  const hm = (s?: number) => {
    if (!s) return '';
    const d = new Date(s * 1000);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  const a = hm(start);
  const b = hm(stop);
  if (!a) return '';
  return b ? `${a} → ${b}` : a;
}

/** Rangées visibles filtrées pour un profil Enfant (2.4 / 1.6 non-régression). */
export function kidAllowsChannel(c: LiveChannel, maxAge: number | null): boolean {
  if (maxAge === null) return true;
  const cid = (c.category_id || '').toLowerCase();
  if (maxAge <= 12) return cid === 'kids';
  return cid === 'kids' || cid === 'anime';
}

/** Filtre recherche : nom de chaîne OU programme en cours. */
export function liveSearchMatch(c: LiveChannel, term: string, epg?: LiveNowNext | null): boolean {
  const t = term.trim().toLowerCase();
  if (!t) return true;
  if ((c.name || '').toLowerCase().includes(t)) return true;
  if (epg?.now?.title && epg.now.title.toLowerCase().includes(t)) return true;
  if (epg?.next?.title && epg.next.title.toLowerCase().includes(t)) return true;
  return false;
}
