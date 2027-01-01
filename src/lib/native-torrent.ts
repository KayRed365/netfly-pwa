/**
 * Native torrent playback delegates strict title/episode matching to the
 * Rust engine. PLAY is a separate, temporary session from permanent DOWNLOAD.
 */
import { isNativeShell } from '@/lib/native-shell';
import { logDiag } from '@/lib/telemetry';

type TauriWindow = Window & {
  __TAURI__?: { core?: { invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> } };
  __TAURI_INTERNALS__?: unknown;
};

function tauri(): TauriWindow['__TAURI__'] | null {
  if (typeof window === 'undefined') return null;
  const t = (window as TauriWindow).__TAURI__;
  return t?.core?.invoke ? t : null;
}

const MAGNET_RE = /^magnet:\?xt=urn:(btih|sha1|sha256):/i;
const TORRENT_FILE_RE = /\.torrent(\?|#|$)/i;
const CUSTOM_SCHEME_RE = /^netfly-torrent:\/\//i;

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

interface TorrentPreviewFile {
  index: number;
  name: string;
  size_bytes: number;
}
interface TorrentPreview {
  name?: string | null;
  files: TorrentPreviewFile[];
}
interface TorrentLaunch {
  id: string;
  name?: string | null;
}

/** Strictly select the requested episode. Ambiguous season packs are rejected. */
export function selectTorrentVideoFile(
  files: TorrentPreviewFile[],
  media: { kind: 'movie' | 'series'; season?: number; episode?: number },
): number | null {
  const videos = files.filter((f) => /\.(mkv|mp4|m4v|avi|mov|webm|ts)$/i.test(f.name));
  if (!videos.length) return null;
  if (media.kind === 'series') {
    if (!Number.isInteger(media.season) || !Number.isInteger(media.episode)) return null;
    const s = String(media.season).padStart(2, '0');
    const e = String(media.episode).padStart(2, '0');
    const patterns = [
      new RegExp(`(?:^|[^a-z0-9])s0?${Number(s)}[ ._-]*e0?${Number(e)}(?:[^0-9]|$)`, 'i'),
      new RegExp(`(?:^|[^0-9])${Number(s)}x0?${Number(e)}(?:[^0-9]|$)`, 'i'),
      new RegExp(`season[ ._-]*0?${Number(s)}.*episode[ ._-]*0?${Number(e)}(?:[^0-9]|$)`, 'i'),
    ];
    const matches = videos.filter((f) => patterns.some((re) => re.test(f.name)));
    return matches.length === 1 ? matches[0].index : null;
  }
  // A generic/manual torrent entry has no episode coordinates. Never guess
  // inside a season pack, even when one episode happens to be much larger.
  if (videos.some((f) =>
    /(?:^|[^a-z0-9])s\d{1,2}[ ._-]*e\d{1,2}(?:[^0-9]|$)/i.test(f.name) ||
    /(?:^|[^0-9])\d{1,2}x\d{1,2}(?:[^0-9]|$)/i.test(f.name) ||
    /season[ ._-]*\d{1,2}.*episode[ ._-]*\d{1,2}/i.test(f.name)
  )) return null;
  // Movies: a single video is unambiguous. For a multi-file movie torrent,
  // choose the clearly dominant main video; otherwise refuse ambiguity.
  if (videos.length === 1) return videos[0].index;
  const ranked = [...videos].sort((a, b) => b.size_bytes - a.size_bytes);
  if (ranked.length > 1 && ranked[0].size_bytes > ranked[1].size_bytes * 1.5) return ranked[0].index;
  return null;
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
  isCurrent?: () => boolean,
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
    if (isCurrent && !isCurrent()) return null;
    try {
      const outcome = await t.core!.invoke<PrepareOutcome>('torrent_prepare', {
        source: target,
        title: String(title || ''),
        season: media.season ?? null,
        episode: media.episode ?? null,
        fileIndex: null,
      });
      if (!outcome || outcome.status !== 'ready') {
        const reason = outcome && 'message' in outcome ? String(outcome.message) : 'empty response';
        const status = outcome?.status || 'empty';
        console.warn('[torrent] strict PLAY selection refused; no file started', {
          status, message: reason, title, season: media.season, episode: media.episode,
        });
        logDiag('torrent', 'torrent_prepare rejected', {
          status, reason, title, season: media.season ?? null, episode: media.episode ?? null,
        });
        return null;
      }
      // Le lecteur peut avoir changé de source pendant l'attente des métadonnées
      // du magnet. Ne jamais publier le flux tardif ni garder sa session active.
      if (isCurrent && !isCurrent()) {
        try {
          await t.core!.invoke<boolean>('torrent_play_stop', { playId: outcome.play_id });
        } catch (error) {
          console.warn('[torrent] stale PLAY cleanup failed', error);
        }
        return null;
      }
      if (!outcome.stream_url || !/^https?:\/\//i.test(outcome.stream_url) || !outcome.play_id) {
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
      const reason = String(error instanceof Error ? error.message : error).slice(0, 240);
      console.warn('[torrent] native prepare/play failed', reason);
      logDiag('torrent', 'torrent_prepare error', {
        reason, title, kind, season: media.season ?? null, episode: media.episode ?? null,
      });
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
