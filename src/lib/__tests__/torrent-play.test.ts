import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTorrentPlayController, type TorrentPlayDeps } from '@/lib/torrent-play';
import type { TorrentPrepareOutcome } from '@/lib/native-torrent';

const ready = (playId = 'play-1', streamUrl = 'http://127.0.0.1:9/torrents/7/stream/0'): TorrentPrepareOutcome => ({
  status: 'ready',
  play_id: playId,
  torrent_id: '7',
  stream_url: streamUrl,
  file_index: 0,
  file_name: 'Show.S01E01.mkv',
  torrent_name: 'Show S01',
  already_active: false,
});

function makeDeps(overrides: Partial<TorrentPlayDeps> = {}) {
  const calls = {
    prepare: vi.fn(async (...args: Parameters<TorrentPlayDeps['prepare']>) => ready() as TorrentPrepareOutcome),
    heartbeat: vi.fn(async () => true),
    stop: vi.fn(async () => true),
  };
  const deps: TorrentPlayDeps = { heartbeatMs: 10_000, ...calls, ...overrides } as TorrentPlayDeps;
  return { deps, calls };
}

const REQ = { source: 'magnet:?xt=urn:btih:abc', title: 'Show', season: 1, episode: 1 };

describe('createTorrentPlayController — cycle de vie PLAY (L1.7)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('prépare la session et émet des heartbeats réguliers', async () => {
    const { deps, calls } = makeDeps();
    const ctl = createTorrentPlayController(deps);
    const out = await ctl.start(REQ);
    expect(out?.status).toBe('ready');
    expect(ctl.currentPlayId()).toBe('play-1');
    expect(calls.prepare).toHaveBeenCalledWith(REQ.source, {
      title: 'Show', season: 1, episode: 1,
    });
    vi.advanceTimersByTime(10_000);
    expect(calls.heartbeat).toHaveBeenCalledWith('play-1');
    vi.advanceTimersByTime(20_000);
    expect(calls.heartbeat.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it('destroy arrête UNIQUEMENT son propre play_id (L1.7)', async () => {
    const { deps, calls } = makeDeps();
    const ctl = createTorrentPlayController(deps);
    await ctl.start(REQ);
    // Un AUTRE lecteur a démarré une autre session après celle-ci.
    await ctl.destroy();
    expect(calls.stop).toHaveBeenCalledTimes(1);
    expect(calls.stop).toHaveBeenCalledWith('play-1');
    // plus aucun heartbeat après destroy
    const n = calls.heartbeat.mock.calls.length;
    vi.advanceTimersByTime(60_000);
    expect(calls.heartbeat.mock.calls.length).toBe(n);
  });

  it("une ancienne instance ne peut pas arrêter une session nouvelle", async () => {
    const { deps, calls } = makeDeps();
    const old = createTorrentPlayController(deps);
    await old.start({ ...REQ, source: 'magnet:?xt=urn:btih:OLD' });
    // Simule le remplacement côté moteur : l'ancienne session n'existe plus,
    // l'instance détruite tarde à s'arrêter → stop d'un id périmé = no-op.
    await old.destroy();
    // Une nouvelle session existe (autre instance) :
    const next = createTorrentPlayController(deps);
    await next.start({ ...REQ, source: 'magnet:?xt=urn:btih:NEW' });
    // L'ancienne instance retarde son destroy : rien à arrêter de plus.
    await old.destroy();
    expect(calls.stop).toHaveBeenCalledTimes(1); // seulement son propre id
    expect(calls.stop).not.toHaveBeenCalledWith(expect.stringContaining('play-2'));
  });

  it('retry sur la même source réutilise la session (pas de doublon)', async () => {
    const { deps, calls } = makeDeps({ heartbeat: undefined } as Partial<TorrentPlayDeps>);
    const ctl = createTorrentPlayController(deps);
    await ctl.start(REQ);
    const out2 = await ctl.start({ ...REQ });
    expect(out2?.status).toBe('ready');
    expect(calls.prepare).toHaveBeenCalledTimes(2); // prepare re-demandé (idempotence moteur)
    expect(ctl.currentPlayId()).toBe('play-1');
  });

  it('source différente : arrête SA session puis prépare la nouvelle', async () => {
    const { deps, calls } = makeDeps();
    const ctl = createTorrentPlayController(deps);
    await ctl.start(REQ);
    await ctl.start({ ...REQ, source: 'magnet:?xt=urn:btih:other', title: 'Other' });
    expect(calls.stop).toHaveBeenCalledWith('play-1');
    expect(calls.prepare).toHaveBeenLastCalledWith('magnet:?xt=urn:btih:other', {
      title: 'Other', season: 1, episode: 1,
    });
  });

  it('choose re-prépare avec le fileIndex choisi (L1.2)', async () => {
    const { deps, calls } = makeDeps();
    const ctl = createTorrentPlayController(deps);
    await ctl.start(REQ);
    await ctl.choose(2);
    expect(calls.prepare).toHaveBeenLastCalledWith(REQ.source, {
      title: 'Show', season: 1, episode: 1, fileIndex: 2,
    });
  });

  it('cancel sans session ne fait aucun appel stop', async () => {
    const { deps, calls } = makeDeps();
    const ctl = createTorrentPlayController(deps);
    await ctl.cancel();
    expect(calls.stop).not.toHaveBeenCalled();
  });

  it('heartbeat en échec (session morte) cesse la boucle', async () => {
    const failing = vi.fn(async () => false);
    const { deps } = makeDeps();
    const ctl = createTorrentPlayController({ ...deps, heartbeat: failing });
    await ctl.start(REQ);
    await vi.advanceTimersByTimeAsync(30_000);
    const n = failing.mock.calls.length;
    expect(n).toBe(1); // un seul essai : la boucle s'arrête sur false
    await vi.advanceTimersByTimeAsync(30_000);
    expect(failing.mock.calls.length).toBe(n);
  });

  it('ambiguous/not_found : pas de heartbeat ni de stop intempestif', async () => {
    const ambiguous: TorrentPrepareOutcome = {
      status: 'ambiguous',
      candidates: [
        { index: 0, name: 'A.S01E01.mkv', size_bytes: 10 },
        { index: 1, name: 'A.S01E01.1080p.mkv', size_bytes: 20 },
      ],
      message: 'PLAY_ERROR_AMBIGUOUS_EPISODE: 2 fichiers',
    };
    const prepare = vi.fn(async () => ambiguous);
    const { deps, calls } = makeDeps();
    const ctl = createTorrentPlayController({ ...deps, prepare });
    const out = await ctl.start(REQ);
    expect(out?.status).toBe('ambiguous');
    expect(ctl.currentPlayId()).toBeNull();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls.heartbeat).not.toHaveBeenCalled();
    expect(calls.stop).not.toHaveBeenCalled();
    // L'utilisateur choisit → le fileIndex passe au moteur
    (prepare as ReturnType<typeof vi.fn>).mockResolvedValue(ready('play-9'));
    const picked = await ctl.choose(1);
    expect(picked?.status).toBe('ready');
    expect(ctl.currentPlayId()).toBe('play-9');
  });

  it('destroyed : start ne prépare plus rien', async () => {
    const { deps, calls } = makeDeps();
    const ctl = createTorrentPlayController(deps);
    await ctl.destroy();
    const out = await ctl.start(REQ);
    expect(out).toBeNull();
    expect(calls.prepare).not.toHaveBeenCalled();
  });
});
