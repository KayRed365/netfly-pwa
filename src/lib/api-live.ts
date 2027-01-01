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

/**
 * Bloc B (mission Phase 3.3) — logo servi par le BFF : redimensionné (WebP
 * quand sharp est présent), mis en cache navigateur 7 j, jamais de hotlink
 * refusé par l'hébergeur d'origine. `w` : 96 pour les cartes, 128 pour la fiche.
 */
export function logoProxyUrl(logo: string | null | undefined, w: 96 | 128 | 256 = 96): string {
  const u = String(logo || '').trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) return u;
  return `${API_BASE_URL}/v2/live/logo?u=${encodeURIComponent(u)}&w=${w}`;
}

async function jsonFetch<T>(url: string, ms: number, fallback: T): Promise<T> {
  try {
    const c = new AbortController();
    const timer = window.setTimeout(() => c.abort(), ms);
    const r = await fetch(url, { signal: c.signal });
    window.clearTimeout(timer);
    // Phase 3.5 (Bloc 0) — RÉVEIL des services plan Free : 502/503/504 signifient
    // « le service amont démarre » (réveil réel mesuré 4-60 s). Une reprise
    // après 2,5 s récupère la majorité des cas — au lieu d'afficher un état
    // vide/final à l'utilisateur. Le message UX « Réveil du service en cours »
    // est porté par les composants (LivePlayer, PlayerBridge).
    if (r.status === 502 || r.status === 503 || r.status === 504) {
      await new Promise((res) => window.setTimeout(res, 2500));
      const c2 = new AbortController();
      const timer2 = window.setTimeout(() => c2.abort(), ms);
      try {
        const r2 = await fetch(url, { signal: c2.signal });
        if (!r2.ok) return fallback;
        return (await r2.json()) as T;
      } finally { window.clearTimeout(timer2); }
    }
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
  /**
   * Phase 4 (Bloc 2, 7.1) — DEUX dimensions indépendantes, jamais fusionnées :
   * sport_status = état sportif DÉCLARÉ par la source ou la grille EPG
   * (jamais déduit du seul horaire théorique) ; broadcast = disponibilité de
   * la diffusion après sonde serveur. Payloads Phase ≤ 3.5 n'ont pas ces
   * champs → l'affichage retombe sur la fenêtre horaire (dégradé, pas cassé).
   */
  sport_status?: 'upcoming' | 'live' | 'finished' | 'postponed' | 'unknown';
  status_source?: 'source' | 'epg' | 'clock' | 'clock-provisional' | 'contradiction';
  broadcast?: 'confirmed' | 'potential' | 'unavailable' | 'unverified';
  match_kind?: 'epg' | 'broadcaster' | 'keyword';
  match_score?: number;
}

/** Statut sportif effectif : champ serveur d'abord, repli fenêtre horaire. */
export function hotEventStatus(ev: Pick<HotEvent, 'sport_status' | 'start' | 'stop'>, nowSec: number): HotEvent['sport_status'] {
  if (ev.sport_status) return ev.sport_status;
  if (nowSec >= ev.start && nowSec < ev.stop) return 'unknown';
  if (nowSec < ev.start) return 'upcoming';
  return 'finished';
}

/** Événements chauds (hero + rangée) : images réelles, heure, chaîne diffusante. */
export async function fetchLiveHotEvents(timeoutMs = 20_000): Promise<HotEvent[]> {
  const d = await jsonFetch<{ total: number; items: HotEvent[] }>(`${API_BASE_URL}/v2/live/hot-events`, timeoutMs, { total: 0, items: [] });
  return d.items || [];
}

/* ---------- Phase 4 (Bloc 7) — récapitulatifs sportifs (terminés) ---------- */

/** Événement TERMINÉ : score UNIQUEMENT si la source le fournit (jamais
 *  fabriqué) ; video UNIQUEMENT si la source expose une URL réelle — sinon
 *  null et l'UI affiche l'état vide honnête (les vidéos restent sur leurs
 *  plateformes d'origine, Netfly ne stocke rien). */
export interface LiveRecap {
  title: string;
  sport: string;
  league: string;
  start: number;
  finished_at: number;
  /** idEvent TheSportsDB (correspondance exacte avec les highlights). */
  id?: string | null;
  teams: string[];
  score: { home: number; away: number } | null;
  status_declared: string | null;
  venue: string | null;
  image: string;
  /** URL source du résumé (YouTube/Dailymotion) — jamais fabriquée. */
  video: string | null;
  /** Phase 5.1 (P1-1) — URL d'embed prête pour l'iframe du modal. */
  embed_url?: string | null;
  /** Provenance réelle de la vidéo. */
  video_source?: 'thesportsdb' | 'dailymotion' | null;
  /** Miniature dédiée au résumé (peut différer de image). */
  video_thumb?: string | null;
  video_duration_s?: number | null;
  /** Retransmission terminée de notre catalogue (rediffusion possible). */
  channel?: LiveChannel;
}

/** Récapitulatifs (hier + aujourd'hui) — chargé DIFFÉRÉMENT (à l'ouverture de
 *  l'onglet uniquement, cache serveur 30 min) : jamais au boot de la page. */
export async function fetchLiveRecaps(timeoutMs = 15_000): Promise<LiveRecap[]> {
  const d = await jsonFetch<{ total: number; items: LiveRecap[] }>(`${API_BASE_URL}/v2/live/recaps`, timeoutMs, { total: 0, items: [] });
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

/**
 * Phase 5.2 (P1-3) — URL média D'UNE chaîne live pour la Watch Party.
 * La Phase 5.1 a retiré `player_url` des réponses BFF (clé Northlive en
 * query string jamais exposée) — les deux consommateurs Watch Party
 * (CreateRoomModal via LiveTV, ContentSelectorModal pickChannel) recevaient
 * `undefined` et créaient des rooms muettes. Cette aide résout le flux via le
 * BFF (`/v2/live/stream/<slug>`, sondes serveur + fallback sources) et rend
 * l'URL m3u8 RÉSOLUE — identique à ce que le lecteur Netfly reçoit au clic.
 * Les canaux plugin (URL directe locale) restent servis sans résolution.
 */
export async function resolveLiveMediaUrl(c: { slug?: string; newsid?: string; name?: string; player_url?: string; url?: string }): Promise<string | null> {
  const direct = c.player_url || c.url;
  if (direct) return direct;
  const slug = String(c.slug || c.newsid || c.name || '').trim();
  if (!slug) return null;
  const r = await resolveLiveStream(slug, { timeoutMs: 30_000 }).catch(() => null);
  return r?.ok && r.url ? r.url : null;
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

/**
 * Bloc D (mission Phase 3.3) — libellé du temps, cohérent avec l'horloge :
 *  - programme futur → « À venir à HH:MM » (barre à 0) ;
 *  - en cours → « 42 min restantes » / « 1 h 05 restantes » ;
 *  - terminé → « Terminé » (la barre passe à 100 % et la fiche bascule sur
 *    le programme suivant).
 * L'ancien libellé « 1 h 07 restantes » sur un programme de 25 min venait d'un
 * mélange horloge figée/programmes dépassés — l'affichage est désormais
 * recalculé à chaque tick de 30 s côté client (aucune valeur figée).
 */
export function remainingLabel(prog: { start: number; stop: number }, nowSec: number): string {
  if (prog.start > nowSec) {
    return `À venir à ${fmtAbidjanHM(prog.start)}`;
  }
  const min = liveProgRemainingMin(prog, nowSec);
  if (min <= 0) return 'Terminé';
  if (min < 60) return `${min} min restantes`;
  const h = Math.floor(min / 60);
  return `${h} h ${String(min % 60).padStart(2, '0')} restantes`;
}

/* ---------- Bloc D — progression calculée CÔTÉ CLIENT (jamais figée) ------- */

export type LiveProgPhase = 'live' | 'upcoming' | 'ended' | 'none';

/** Phase d'un programme à l'instant T : en cours / à venir / terminé. */
export function liveProgramPhase(prog: { start: number; stop: number } | null | undefined, nowSec: number): LiveProgPhase {
  if (!prog || !(prog.stop > prog.start)) return 'none';
  if (nowSec >= prog.start && nowSec < prog.stop) return 'live';
  if (nowSec < prog.start) return 'upcoming';
  return 'ended';
}

/** progression_pct = clamp(0, 100, (now - début) / (fin - début) × 100). */
export function liveProgressPct(prog: { start: number; stop: number } | null | undefined, nowSec: number): number {
  if (!prog || prog.stop <= prog.start) return 0;
  if (nowSec <= prog.start) return 0;
  if (nowSec >= prog.stop) return 100;
  return Math.min(100, Math.max(0, Math.round(((nowSec - prog.start) / (prog.stop - prog.start)) * 100)));
}

/**
 * now/next RÉELS à l'instant T : si le programme « now » récupéré du serveur
 * est déjà terminé (données vieilles de quelques minutes), on bascule sur
 * « next » sans refetch ; si « now » est futur, il reste affiché « À venir ».
 * Durée restante fausse (« 1 h 07 restantes » pour 25 min) éliminée : le
 * couple {now, next} est réaligné sur l'horloge avant tout rendu.
 */
export function liveNowNextAt(epg: LiveNowNext | null | undefined, nowSec: number): { now: LiveProg | null; next: LiveProg | null; phase: LiveProgPhase } {
  let now = epg?.now || null;
  let next = epg?.next || null;
  let phase = liveProgramPhase(now, nowSec);
  if (phase === 'ended' || phase === 'none') {
    // now dépassé : next devient l'affiché (À venir ou En cours).
    const candidate = next;
    next = null;
    now = candidate;
    phase = liveProgramPhase(now, nowSec);
  }
  if (!now) return { now: null, next: null, phase: 'none' };
  return { now, next, phase };
}

/** « Aujourd'hui 20:55 » / « Demain 08:00 » / « Hier 23:30 » / « jeu. 26 12:30 »
 *  — fuseau d'affichage Africa/Abidjan (UTC+0 : frontières de jour = jours UTC,
 *  calcul d'écart de jours exact sans dépendre de l'horloge de l'appareil). */
export function formatDayHour(start: number, nowSec: number): string {
  const hm = fmtAbidjanHM(start);
  const dayIdx = (t: number) => Math.floor(t / 86400);
  const diffDays = dayIdx(start) - dayIdx(nowSec);
  if (diffDays === 0) return `Aujourd'hui ${hm}`;
  if (diffDays === 1) return `Demain ${hm}`;
  if (diffDays === -1) return `Hier ${hm}`;
  return `${fmtAbidjanDay(start)} ${hm}`;
}

/**
 * Résolution du flux d'une chaîne par le BFF (Bloc 5) : le serveur sonde les
 * sources de la chaîne logique dans l'ordre et renvoie la PREMIÈRE SAINEMENT
 * vérifiée (placeholders [OFFLINE] ParaTV écartés, variantes Northlive essayées
 * avec empreinte navigateur). `src` : source précise demandée (sélecteur).
 * Phase 4 (Bloc 3, 8.3) — `signal` : annulation d'une résolution devenue
 * inutile (l'utilisateur a changé de source / fermé le lecteur pendant que la
 * précédente tournait) : plus de fetch fantôme ni de réponse appliquée en retard.
 */
export async function resolveLiveStream(slug: string, opts?: { src?: string; timeoutMs?: number; signal?: AbortSignal }): Promise<LiveStreamResolve> {
  const qs = opts?.src ? `?src=${encodeURIComponent(opts.src)}` : '';
  const c = new AbortController();
  const onOuterAbort = () => c.abort(new Error('superseded'));
  if (opts?.signal) {
    if (opts.signal.aborted) return { ok: false, url: '', error: 'annule', reason: 'résolution remplacée' };
    opts.signal.addEventListener('abort', onOuterAbort, { once: true });
  }
  const timer = window.setTimeout(() => c.abort(), opts?.timeoutMs ?? 25_000);
  try {
    // Une reconnexion doit toujours consulter le résolveur : ne pas rejouer
    // une réponse HTTP mise en cache contenant un jeton de flux expiré.
    const r = await fetch(`${API_BASE_URL}/v2/live/stream/${encodeURIComponent(slug)}${qs}`, {
      signal: c.signal,
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    });
    window.clearTimeout(timer);
    const j = (await r.json()) as LiveStreamResolve;
    return j;
  } catch (e) {
    if (opts?.signal?.aborted) return { ok: false, url: '', error: 'annule', reason: 'résolution remplacée' };
    return { ok: false, url: '', error: 'stream_indisponible', reason: String(e instanceof Error ? e.message : e).slice(0, 120) };
  } finally {
    window.clearTimeout(timer);
    opts?.signal?.removeEventListener('abort', onOuterAbort);
  }
}

/* ---------- Phase 4 (Bloc 2, exigence 7.3) — affichage horaire UTC+0 -------- */
/** Fuseau d'affichage UNIQUE des événements/EPG : Africa/Abidjan (UTC+0 fixe,
 *  sans changement d'heure — abidjannais = UTC pur, aucune ambiguïté DST). */
export const DISPLAY_TZ = 'Africa/Abidjan';
const TZ_HM = new Intl.DateTimeFormat('fr-FR', { timeZone: DISPLAY_TZ, hour: '2-digit', minute: '2-digit', hour12: false });
const TZ_DAY = new Intl.DateTimeFormat('fr-FR', { timeZone: DISPLAY_TZ, weekday: 'short', day: 'numeric', month: 'short' });
/** « HH:MM » en Africa/Abidjan depuis un epoch secondes (pur, testé). */
export function fmtAbidjanHM(start?: number): string {
  if (!start) return '';
  return TZ_HM.format(new Date(start * 1000));
}
/** « jeu. 26 déc. » en Africa/Abidjan (pur, testé). */
export function fmtAbidjanDay(start: number): string {
  return TZ_DAY.format(new Date(start * 1000));
}

/* ---------- Helpers purs (testés par vitest) ---------- */

/** « 20:55 → 22:30 » à partir d'epochs (fuseau d'affichage Africa/Abidjan). */
export function formatHours(start?: number, stop?: number): string {
  const a = fmtAbidjanHM(start);
  const b = fmtAbidjanHM(stop);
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

/** Filtre recherche : nom de chaîne, numéro stable, OU programme en cours. */
export function liveSearchMatch(c: LiveChannel, term: string, epg?: LiveNowNext | null): boolean {
  const t = term.trim().toLowerCase();
  if (!t) return true;
  if ((c.name || '').toLowerCase().includes(t)) return true;
  // P0-6 (Phase 5.3) — recherche PAR NUMÉRO : « 1 » → TF1, « 5101 » → Northlive.
  // Préfixe : « 51 » affiche toutes les chaînes dont le numéro commence par 51.
  if (Number.isFinite(c.num as number) && /^\d{1,4}$/.test(t)) {
    const n = String(c.num);
    if (n === t || (t !== '0' && n.startsWith(t.replace(/^0+/, '')))) return true;
  }
  if (epg?.now?.title && epg.now.title.toLowerCase().includes(t)) return true;
  if (epg?.next?.title && epg.next.title.toLowerCase().includes(t)) return true;
  return false;
}
