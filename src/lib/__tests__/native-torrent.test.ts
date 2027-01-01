import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/native-shell', () => ({ isNativeShell: () => true }));

import { isTorrentUrl, resolveTorrentStream, stopTorrentPlay } from '@/lib/native-torrent';

describe('native torrent PLAY bridge', () => {
  const invoke = vi.fn();
  const setIntervalMock = vi.fn(() => 123);
  const clearIntervalMock = vi.fn();

  beforeEach(() => {
    invoke.mockReset();
    setIntervalMock.mockClear();
    clearIntervalMock.mockClear();
    vi.stubGlobal('window', {
      __TAURI__: { core: { invoke } },
      setInterval: setIntervalMock,
      clearInterval: clearIntervalMock,
    });
  });

  afterEach(async () => {
    await stopTorrentPlay();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('recognizes magnets and direct .torrent files', () => {
    expect(isTorrentUrl('magnet:?xt=urn:btih:0123456789abcdef')).toBe(true);
    expect(isTorrentUrl('https://cdn.example/show.torrent')).toBe(true);
    expect(isTorrentUrl('https://cdn.example/show.mp4')).toBe(false);
  });

  it('delegates exact S/E matching to native Rust and starts heartbeat', async () => {
    invoke.mockResolvedValue({
      status: 'ready',
      play_id: 'play-1',
      torrent_id: 'torrent-1',
      stream_url: 'http://127.0.0.1:8787/stream/torrent-1/file-0',
      file_index: 0,
      file_name: 'Vikings.S01E01.mkv',
      torrent_name: 'Vikings Pack',
      already_active: false,
    });

    const result = await resolveTorrentStream(
      'magnet:?xt=urn:btih:0123456789abcdef',
      'Vikings',
      { kind: 'series', season: 1, episode: 1 },
    );

    expect(invoke).toHaveBeenCalledWith('torrent_prepare', {
      source: 'magnet:?xt=urn:btih:0123456789abcdef',
      title: 'Vikings',
      season: 1,
      episode: 1,
      fileIndex: null,
    });
    expect(result).toEqual({
      streamUrl: 'http://127.0.0.1:8787/stream/torrent-1/file-0',
      name: 'Vikings.S01E01.mkv',
      infoHash: 'torrent-1',
      playId: 'play-1',
    });
    expect(setIntervalMock).toHaveBeenCalledTimes(1);
  });

  it('refuses ambiguous or missing episode matches without starting playback', async () => {
    invoke.mockResolvedValue({
      status: 'ambiguous',
      message: 'Two releases match the requested episode',
      candidates: [{ index: 0, name: 'Vikings.S01E01.720p.mkv', size_bytes: 10 }],
    });

    const result = await resolveTorrentStream(
      'magnet:?xt=urn:btih:0123456789abcdef',
      'Vikings',
      { kind: 'series', season: 1, episode: 1 },
    );

    expect(result).toBeNull();
    expect(setIntervalMock).not.toHaveBeenCalled();
  });

  it('deduplicates concurrent requests for the same exact episode', async () => {
    let resolvePrepare!: (value: unknown) => void;
    invoke.mockReturnValue(new Promise((resolve) => { resolvePrepare = resolve; }));

    const args = [
      'magnet:?xt=urn:btih:0123456789abcdef',
      'Harry Potter',
      { kind: 'series' as const, season: 1, episode: 1 },
    ] as const;
    const first = resolveTorrentStream(...args);
    const second = resolveTorrentStream(...args);
    await Promise.resolve();
    resolvePrepare({
      status: 'ready',
      play_id: 'play-hp',
      torrent_id: 'torrent-hp',
      stream_url: 'http://127.0.0.1:8787/stream/hp/file-0',
      file_index: 0,
      file_name: 'Harry.Potter.S01E01.mkv',
      torrent_name: 'Harry Potter',
      already_active: false,
    });

    const [a, b] = await Promise.all([first, second]);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(a?.playId).toBe('play-hp');
    expect(b?.playId).toBe('play-hp');
  });

  it('stops a PLAY result that arrives after the user changed source', async () => {
    let resolvePrepare!: (value: unknown) => void;
    invoke.mockImplementation(async (command: string) => {
      if (command === 'torrent_prepare') return new Promise((resolve) => { resolvePrepare = resolve; });
      return true;
    });

    let isCurrent = true;
    const current = vi.fn(() => isCurrent);
    const pending = resolveTorrentStream(
      'magnet:?xt=urn:btih:stale0123456789',
      'Harry Potter',
      { kind: 'series', season: 1, episode: 2 },
      current,
    );
    await Promise.resolve();
    isCurrent = false;
    resolvePrepare({
      status: 'ready', play_id: 'play-stale', torrent_id: 'torrent-stale',
      stream_url: 'http://127.0.0.1:8787/stream/stale/file-0', file_index: 0,
      file_name: 'Harry.Potter.S01E02.mkv', torrent_name: 'Harry Potter', already_active: false,
    });

    await expect(pending).resolves.toBeNull();
    expect(invoke).toHaveBeenCalledWith('torrent_play_stop', { playId: 'play-stale' });
    expect(setIntervalMock).not.toHaveBeenCalled();
  });

  it('stops the PLAY session and clears its heartbeat', async () => {
    invoke.mockImplementation(async (command: string) => {
      if (command === 'torrent_prepare') {
        return {
          status: 'ready',
          play_id: 'play-stop',
          torrent_id: 'torrent-stop',
          stream_url: 'http://127.0.0.1:8787/stream/stop/file-0',
          file_index: 0,
          file_name: 'movie.mkv',
          torrent_name: 'movie',
          already_active: false,
        };
      }
      return true;
    });

    await resolveTorrentStream('magnet:?xt=urn:btih:abcdef0123456789', 'Movie');
    await stopTorrentPlay();

    expect(invoke).toHaveBeenCalledWith('torrent_play_stop', { playId: 'play-stop' });
    expect(clearIntervalMock).toHaveBeenCalledWith(123);
  });
});
