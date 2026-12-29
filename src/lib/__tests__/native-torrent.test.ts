import { afterEach, describe, expect, it, vi } from 'vitest';
import { isTorrentUrl, prepareTorrentPlay, torrentPlayStop } from '@/lib/native-torrent';

type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

function withTauri(invoke: Invoke) {
  (globalThis as unknown as { window: Record<string, unknown> }).window = {
    __TAURI__: { core: { invoke } },
  } as unknown as Record<string, unknown>;
}

function withoutTauri() {
  (globalThis as unknown as { window?: unknown }).window = undefined;
}

afterEach(() => {
  withoutTauri();
  vi.restoreAllMocks();
});

describe('isTorrentUrl', () => {
  it('reconnaît magnet / .torrent / netfly-torrent://', () => {
    expect(isTorrentUrl('magnet:?xt=urn:btih:ABCDEF')).toBe(true);
    expect(isTorrentUrl('https://x/y.torrent?dl=1')).toBe(true);
    expect(isTorrentUrl('netfly-torrent://abc')).toBe(true);
    expect(isTorrentUrl('https://exemple.com/video.mp4')).toBe(false);
    expect(isTorrentUrl('')).toBe(false);
  });
});

describe('prepareTorrentPlay — pont torrent_prepare (Lot 1.1)', () => {
  it('passe source/titre/saison/épisode au moteur et renvoie ready', async () => {
    const invoke = vi.fn(async () => ({
      status: 'ready',
      play_id: 'play-1',
      torrent_id: '7',
      stream_url: 'http://127.0.0.1:9/torrents/7/stream/1',
      file_index: 1,
      file_name: 'Vikings.S01E02.mkv',
      torrent_name: 'Vikings S01',
      already_active: false,
    }));
    withTauri(invoke);
    const out = await prepareTorrentPlay('magnet:?xt=urn:btih:ABC', { title: 'Vikings', season: 1, episode: 2 });
    expect(invoke).toHaveBeenCalledWith('torrent_prepare', {
      source: 'magnet:?xt=urn:btih:ABC',
      title: 'Vikings',
      season: 1,
      episode: 2,
      fileIndex: null,
    });
    expect(out?.status).toBe('ready');
  });

  it('expose les candidats (ambiguous) sans en choisir un (L1.2)', async () => {
    const invoke = vi.fn(async () => ({
      status: 'ambiguous',
      candidates: [
        { index: 0, name: 'Vikings.S01E01.720p.mkv', size_bytes: 1 },
        { index: 1, name: 'Vikings.S01E01.1080p.mkv', size_bytes: 2 },
      ],
      message: 'PLAY_ERROR_AMBIGUOUS_EPISODE: 2 fichiers',
    }));
    withTauri(invoke);
    const out = await prepareTorrentPlay('magnet:?xt=urn:btih:ABC', { title: 'Vikings', season: 1, episode: 1 });
    expect(out?.status).toBe('ambiguous');
    if (out?.status === 'ambiguous') {
      expect(out.candidates).toHaveLength(2);
    }
  });

  it('expose le conflit PLAY/DOWNLOAD tel quel (L1.1)', async () => {
    const invoke = vi.fn(async () => ({
      status: 'conflict',
      owner: 'download',
      message: 'PLAY_CONFLICT_DOWNLOAD: le torrent 7 est un téléchargement PERMANENT',
    }));
    withTauri(invoke);
    const out = await prepareTorrentPlay('magnet:?xt=urn:btih:ABC', { title: 'Vikings' });
    expect(out?.status).toBe('conflict');
  });

  it('transforme une erreur moteur en status error (jamais masquée)', async () => {
    const invoke = vi.fn(async () => {
      throw new Error('PLAY_ERROR_METADATA_TIMEOUT: métadonnées indisponibles');
    });
    withTauri(invoke);
    const out = await prepareTorrentPlay('magnet:?xt=urn:btih:ABC', { title: 'Vikings' });
    expect(out?.status).toBe('error');
    if (out?.status === 'error') {
      expect(out.message).toContain('PLAY_ERROR_METADATA_TIMEOUT');
    }
  });

  it('renvoie null hors shell natif (PWA navigateur)', async () => {
    withoutTauri();
    const out = await prepareTorrentPlay('magnet:?xt=urn:btih:ABC', { title: 'Vikings' });
    expect(out).toBeNull();
  });

  it('renvoie null pour une source non torrent', async () => {
    const invoke = vi.fn(async () => null);
    withTauri(invoke);
    const out = await prepareTorrentPlay('https://exemple.com/video.mp4', { title: 'X' });
    expect(out).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('torrentPlayStop — arrêt propre (L1.7)', () => {
  it('appelle torrent_play_stop avec le playId', async () => {
    const invoke = vi.fn(async () => true);
    withTauri(invoke);
    expect(await torrentPlayStop('play-42')).toBe(true);
    expect(invoke).toHaveBeenCalledWith('torrent_play_stop', { playId: 'play-42' });
  });
});
