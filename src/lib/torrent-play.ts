/**
 * Lot 1.1 — contrôleur de session PLAY torrent (module PUR, testé unitairement).
 *
 * Porté par UNE instance de lecteur (PlayerBridge) :
 *  - `start`  : prépare la session PLAY du torrent demandé (L1.2/L1.3) ;
 *  - `choose` : re-préparation avec le fileIndex choisi par l'utilisateur ;
 *  - `cancel` / `destroy` : arrêt de la session de CE contrôleur UNIQUEMENT
 *    (une ancienne instance de lecteur ne peut pas arrêter une session
 *    nouvelle : elle ne connaît que SON play_id, no-op côté moteur — L1.7) ;
 *  - heartbeat : intervalle tant qu'une session est prête (le buffering
 *    prolonge la vie — le reaper du moteur n'arrête pas une lecture active) ;
 *  - les retries sur la MÊME source réutilisent la session moteur
 *    (idempotence info-hash) — jamais de torrents temporaires en doublon.
 *
 * Les dépendances (prepare/heartbeat/stop) sont injectées : les tests
 * vitest simulent le pont natif sans Tauri.
 */

import {
  prepareTorrentPlay,
  torrentPlayHeartbeat,
  torrentPlayStop,
  type TorrentPrepareOutcome,
} from './native-torrent';

export interface TorrentPlayRequest {
  source: string;
  title: string;
  season?: number;
  episode?: number;
}

export interface TorrentPlayDeps {
  prepare: typeof prepareTorrentPlay;
  heartbeat: typeof torrentPlayHeartbeat;
  stop: typeof torrentPlayStop;
  /** Intervalle entre heartbeats (ms) — 10 000 par défaut (moteur : 180 s). */
  heartbeatMs?: number;
}

export interface TorrentPlayController {
  start(req: TorrentPlayRequest): Promise<TorrentPrepareOutcome | null>;
  choose(fileIndex: number): Promise<TorrentPrepareOutcome | null>;
  /** Prépare SANS changer la session (sélection à partir des candidats). */
  currentPlayId(): string | null;
  currentSource(): string | null;
  lastRequest(): TorrentPlayRequest | null;
  cancel(): Promise<void>;
  destroy(): Promise<void>;
}

export function createTorrentPlayController(deps: TorrentPlayDeps): TorrentPlayController {
  const heartbeatMs = deps.heartbeatMs ?? 10_000;
  let playId: string | null = null;
  let source: string | null = null;
  let last: TorrentPlayRequest | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let destroyed = false;

  function armHeartbeat(id: string) {
    stopHeartbeat();
    if (destroyed) return;
    timer = setInterval(() => {
      // La session a disparu côté moteur (stop ancien, reaper…) : on cesse
      // d'émettre — l'UI restante est déjà fermée ou le sera.
      void deps.heartbeat(id).then((ok) => {
        if (!ok && timer) {
          stopHeartbeat();
        }
      });
    }, heartbeatMs);
  }

  function stopHeartbeat() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function adopt(outcome: TorrentPrepareOutcome) {
    if (outcome.status === 'ready') {
      playId = outcome.play_id;
      armHeartbeat(outcome.play_id);
    }
    return outcome;
  }

  return {
    async start(req) {
      if (destroyed) return null;
      // Même source : idempotence moteur (même info-hash → même session) —
      // les retries ne créent PAS plusieurs torrents temporaires.
      if (source && req.source === source && playId) {
        last = req;
        const outcome = await deps.prepare(req.source, {
          title: req.title,
          season: req.season,
          episode: req.episode,
        });
        return outcome ? adopt(outcome) : outcome;
      }
      // Source différente : arrêter SA propre session précédente d'abord
      // (jamais celle d'un autre lecteur).
      await this.cancel();
      last = req;
      source = req.source;
      const outcome = await deps.prepare(req.source, {
        title: req.title,
        season: req.season,
        episode: req.episode,
      });
      return outcome ? adopt(outcome) : outcome;
    },

    async choose(fileIndex) {
      if (destroyed || !last) return null;
      const outcome = await deps.prepare(last.source, {
        title: last.title,
        season: last.season,
        episode: last.episode,
        fileIndex,
      });
      return outcome ? adopt(outcome) : outcome;
    },

    currentPlayId() {
      return playId;
    },
    currentSource() {
      return source;
    },
    lastRequest() {
      return last;
    },

    async cancel() {
      stopHeartbeat();
      const id = playId;
      playId = null;
      if (id) {
        // L1.7 : on n'arrête que LE play_id de CE contrôleur ; un play_id
        // déjà remplacé est un no-op sûr côté moteur.
        await deps.stop(id);
      }
    },

    async destroy() {
      destroyed = true;
      await this.cancel();
    },
  };
}
