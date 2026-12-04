/**
 * Contrat du pont PWA -> Netfly Player.
 * Le Player reste un service séparé (Player-netfly). La PWA ne fait que l'ouvrir
 * en iframe en mode `embed=player` et dialoguer avec lui par postMessage.
 */
export const PLAYER_URL = ((import.meta.env.VITE_PLAYER_URL as string | undefined) || 'https://netfly-player-production.up.railway.app').replace(/\/+$/, '');
export const PLAYER_ORIGIN = (() => { try { return new URL(PLAYER_URL).origin; } catch { return ''; } })();

export type BridgeKind = 'movie' | 'episode' | 'live' | 'trailer';

export interface BridgeSource {
  url: string;
  label?: string;
  lang?: string;
  quality?: string;
}

/**
 * Contexte Skip Intro / Outro.
 *
 * `titleToken` reste côté PWA et BFF : il n'est jamais écrit dans l'URL de
 * l'iframe. Dans l'URL, seul `skip=1` indique au Player de demander les
 * segments à la PWA par postMessage. Celle-ci résout le jeton nf_ via son BFF.
 *
 * Les champs imdb/mal ne servent qu'au Player autonome (compatibilité avec la
 * première version du moteur) et ne sont jamais alimentés par la PWA catalogue.
 */
export interface SkipIds {
  titleToken?: string;
  imdb?: string;
  mal?: string | number;
  anime?: boolean;
  season?: number;
  episode?: number;
  /** Un épisode suivant existe : active le bouton « Prochain épisode ». */
  hasNext?: boolean;
}

export function buildPlayerUrl(p: { src: string; title?: string; sub?: string; t?: number; kind?: BridgeKind } & SkipIds): string {
  const q = new URLSearchParams({ embed: 'player', src: p.src, kind: p.kind === 'trailer' ? 'movie' : (p.kind || 'movie') });
  if (p.title) q.set('title', p.title);
  if (p.sub) q.set('sub', p.sub);
  if (p.t && p.t > 5) q.set('t', String(Math.floor(p.t)));
  if (p.titleToken) q.set('skip', '1');
  // Compatibilité Player autonome (la PWA catalogue ne passe jamais ces IDs).
  if (p.imdb) q.set('imdb', p.imdb);
  if (p.mal) { q.set('mal', String(p.mal)); if (p.anime !== false) q.set('anime', '1'); }
  if (p.season) q.set('season', String(p.season));
  if (p.episode) q.set('episode', String(p.episode));
  if (p.hasNext) q.set('next', '1');
  return `${PLAYER_URL}/?${q.toString()}`;
}

export type PlayerMessage =
  | { netfly: 'mounted' | 'close' | 'watchparty' | 'ui-ready' | 'locked-action' }
  | { netfly: 'ready'; d: number | null; live?: boolean }
  | { netfly: 'playing' | 'pause' | 'seeked' | 'ended'; t: number; user?: boolean }
  | { netfly: 'progress'; t: number; d: number | null }
  | { netfly: 'rate'; rate: number }
  | { netfly: 'pick'; i: number }
  | { netfly: 'skip'; kind: 'intro'; t: number }
  | { netfly: 'skip-need'; d: number }
  | { netfly: 'next-episode'; t: number }
  | { netfly: 'error'; code: string; detail?: string }
  | { netfly: 'state'; t: number; paused: boolean; rate: number; d: number | null };

/** Messages envoyés par la PWA au Player (sens inverse). */
export type HostMessage =
  | { netfly: 'play' | 'pause' }
  | { netfly: 'seek'; t: number }
  | { netfly: 'volume'; v: number }
  | { netfly: 'lock'; on: boolean }
  | { netfly: 'skip-data'; intro: { start: number; end: number } | null; outro: { start: number; end: number } | null; sources?: string[] }
  | { netfly: 'sources'; list: BridgeSource[]; current: number };

export function isPlayerMessage(e: MessageEvent): e is MessageEvent<PlayerMessage> {
  return !!PLAYER_ORIGIN && e.origin === PLAYER_ORIGIN && !!e.data && typeof e.data === 'object' && typeof (e.data as { netfly?: unknown }).netfly === 'string';
}

export function postToPlayer(frame: HTMLIFrameElement | null, msg: Record<string, unknown> & { netfly: string }) {
  if (!frame?.contentWindow || !PLAYER_ORIGIN) return;
  frame.contentWindow.postMessage(msg, PLAYER_ORIGIN);
}
