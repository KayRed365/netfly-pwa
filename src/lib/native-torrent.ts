/**
 * Native torrent playback delegates strict title/episode matching to the
 * Rust engine. PLAY is a separate, temporary session from permanent DOWNLOAD.
 */
import { isNativeShell } from '@/lib/native-shell';

type TauriWindow = Window & {
  __TAURI__?: { core?: { invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> } };
  __TAURI_INTERNALS__?: unknown;
};

function tauri(): TauriWindow['__TAURI__'] | null {
  if (typeof window === 'undefined') return null;
  const t = (window as TauriWindow).__TAURI__;
  return t?.core?.invoke ? t : null;
}

const MAGNET_RE = /^magnet:\\?xt=urn:(btih|sha1|sha256):/i;
const TORRENT_FILE_RE = /\\.torrent(\\?|#|$)/i;
const CUSTOM_SCHEME_RE = /^netfly-torrent:\\/\\//i;

export function isTorrentUrl(url: string): boolean {
  const u = String(url || '').trim();
  return !!u && (MAGNET_RE.test(u) || TORRENT_FILE_RE.test(u) || CUSTOM_SCHEME_RE.test(u));
}

export interface TorrentStream {
  streamUrl: string;
  name?: string;
  infoHash?: string;
  playId: string;
}

interface PrepareReady {
  status: 'ready';
  play_id: string;
  torrent_id: string;
  stream_url: string;
  file_index: number;
  file_name: string;
  torrent_name?: string | null;
  already_active: boolean;
}
interface PrepareRejected {
  status: 'ambiguous' | 'not_found' | 'conflict';
  message: string;
  candidates?: Array<{ index: number; name: string; size_bytes: number }>;
}
type PrepareOutcome = PrepareReady | PrepareRejected;

const inFlight = new Map<string, Promise<TorrentStream | null>>();
let activePlayId: string | null = null;
let heartbeatTimer: number | null = null;

function startHeartbeat(playId: string) {
  if (heartbeatTimer !== null) window.clearInterval(heartbeatTimer);
  activePlayId = playId;
  heartbeatTimer = window.setInterval(async () => {
    if (activePlayId !== playId) return;
    const t = tauri();
    if (!t?.core?.invoke) return;
    try {
      const alive = await t.core.invoke<boolean>('torrent_play_heartbeat', { playId });
      if (alive !== true && activePlayId === playId) {
        window.clearInterval(heartbeatTimer!);
        heartbeatTimer = null;
        activePlayId = null;
      }
    } catch (error) {
      console.warn('[torrent] PLAY heartbeat failed', error);
      if (activePlayId === playId) {
        if (heartbeatTimer !== null) window.clearInterval(heartbeatTimer);
        heartbeatTimer = null;
        activePlayId = null;
      }
    }
  }, 10_000);
}

export async function stopTorrentPlay(): Promise<void> {
  const playId = activePlayId;
  activePlayId = null;
  if (heartbeatTimer !== null) {
    window.clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (!playId) return;
  const t = tauri();
  if (!t?.core?.invoke) return;
  try {
    await t.core.invoke<boolean>('torrent_play_stop', { playId });
  } catch (error) {
    console.warn('[torrent] PLAY cleanup failed', error);
  }
}

export async function resolveTorrentStream(
  url: string,
  title?: string,
  media: { kind?: 'movie' | 'series'; season?: number; episode?: number } = {},
): Promise<TorrentStream | null> {
  const target = String(url || '').trim();
  if (!isTorrentUrl(target) || !isNativeShell()) return null;
  const t = tauri();
  if (!t?.core?.invoke) return null;

  const kind = media.kind || 'movie';
  const key = [target, title || '', kind, media.season ?? '', media.episode ?? ''].join('|');
  const pending = inFlight.get(key);
  if (pending) return pending;

  const task = (async (): Promise<TorrentStream | null> => {
    await stopTorrentPlay();
    try {
      const outcome = await t.core!.invoke<PrepareOutcome>('torrent_prepare', {
        source: target,
        title: String(title || ''),
        season: media.season ?? null,
        episode: media.episode ?? null,
        fileIndex: null,
      });
      if (!outcome || outcome.status !== 'ready') {
        console.warn('[torrent] strict PLAY selection refused; no file started', {
          status: outcome?.status,
          message: outcome && 'message' in outcome ? outcome.message : 'empty response',
          title, season: media.season, episode: media.episode,
        });
        return null;
      }
      if (!outcome.stream_url || !/^https?:\\/\\//i.test(outcome.stream_url) || !outcome.play_id) {
        console.warn('[torrent] native engine returned an incomplete PLAY session');
        return null;
      }
      startHeartbeat(outcome.play_id);
      return {
        streamUrl: outcome.stream_url,
        name: outcome.file_name || outcome.torrent_name || undefined,
        infoHash: outcome.torrent_id,
        playId: outcome.play_id,
      };
    } catch (error) {
      console.warn('[torrent] native prepare/play failed', error);
      return null;
    }
  })();

  inFlight.set(key, task);
  try {
    return await task;
  } finally {
    if (inFlight.get(key) === task) inFlight.delete(key);
  }
}
