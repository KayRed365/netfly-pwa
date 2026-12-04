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
 * Identifiants du titre pour le moteur Skip Intro / Outro du Player
 * (AniSkip pour les animes, TheIntroDB + SkipDB pour films et séries).
 * Tout est facultatif : sans identifiant, aucune requête n'est faite et aucun
 * bouton n'apparaît.
 */
export interface SkipIds {
  /** Identifiant IMDb du titre, ex. tt1865718. */
  imdb?: string;
  /** Identifiant MyAnimeList, pour AniSkip. */
  mal?: string | number;
  /** Force la route AniSkip (anime). */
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
  // Skip Intro / Outro : le Player n'interroge les API que si un identifiant arrive.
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
  | { netfly: 'next-episode'; t: number }
  | { netfly: 'error'; detail?: string }
  | { netfly: 'needs-relay'; url?: string }
  | { netfly: 'state'; t: number; playing: boolean };

export type HostMessage =
  | { netfly: 'play' | 'pause' }
  | { netfly: 'seek'; t: number }
  | { netfly: 'rate'; rate: number }
  | { netfly: 'mute'; on: boolean }
  | { netfly: 'volume'; v: number }
  | { netfly: 'lock'; on: boolean }
  | { netfly: 'load'; src: string; title?: string; t?: number; fresh?: boolean }
  | { netfly: 'sources'; current: number; list: Array<{ label?: string; lang?: string; quality?: string }> }
  | { netfly: 'state' };

export function isPlayerMessage(event: MessageEvent): boolean {
  if (!PLAYER_ORIGIN || event.origin !== PLAYER_ORIGIN) return false;
  const d = event.data as { netfly?: unknown } | null;
  return !!d && typeof d === 'object' && typeof d.netfly === 'string';
}

export function postToPlayer(frame: HTMLIFrameElement | null, msg: HostMessage | Record<string, unknown>) {
  const win = frame?.contentWindow;
  if (!win || !PLAYER_ORIGIN) return;
  try { win.postMessage(msg, PLAYER_ORIGIN); } catch { /* iframe pas encore prête */ }
}
