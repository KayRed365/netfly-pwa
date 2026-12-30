/**
 * Native torrent playback uses preview -> one exact file -> add -> Range URL.
 * Never call torrent_add with an empty file selection from the player: librqbit
 * interprets that as "all files", which can start an entire season pack.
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

const inFlight = new Map<string, Promise<TorrentStream | null>>();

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
  const key = [target, kind, media.season ?? '', media.episode ?? ''].join('|');
  const pending = inFlight.get(key);
  if (pending) return pending;

  const task = (async (): Promise<TorrentStream | null> => {
    try {
      const preview = await t.core!.invoke<TorrentPreview>('torrent_preview', { source: target });
      const files = Array.isArray(preview?.files) ? preview.files : [];
      const fileIndex = selectTorrentVideoFile(files, {
        kind,
        season: media.season,
        episode: media.episode,
      });
      if (fileIndex === null) {
        console.warn('[torrent] aucun fichier vidéo unique correspondant; aucun téléchargement lancé', {
          title, kind, season: media.season, episode: media.episode, files: files.length,
        });
        return null;
      }

      // One selected file only. The old empty selection implicitly meant ALL.
      const launch = await t.core!.invoke<TorrentLaunch>('torrent_add', {
        source: target,
        fileIndices: [fileIndex],
      });
      if (!launch?.id) return null;
      // AlreadyManaged can ignore AddTorrentOptions; re-apply the one-file
      // allowlist so an earlier all-files task cannot keep downloading a pack.
      const restricted = await t.core!.invoke<boolean>('torrent_update_files', {
        id: launch.id,
        fileIndices: [fileIndex],
      });
      if (restricted !== true) return null;
      const streamUrl = await t.core!.invoke<string>('torrent_stream_url', {
        id: launch.id,
        fileIndex,
      });
      if (!streamUrl || !/^https?:\/\//i.test(streamUrl)) return null;
      return {
        streamUrl,
        name: launch.name || preview.name || undefined,
        infoHash: launch.id,
      };
    } catch (error) {
      console.warn('[torrent] preview/add/stream failed', error);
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
