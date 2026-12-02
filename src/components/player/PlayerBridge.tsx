import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, Maximize2, Minimize2, CalendarClock } from 'lucide-react';
import { buildPlayerUrl, isPlayerMessage, postToPlayer, type BridgeKind, type BridgeSource } from '@/lib/player-bridge';
import '@/styles/player-bridge.css';

/**
 * Pont unique vers le Netfly Player (service séparé). Utilisé partout :
 * films, épisodes, bande-annonce, Live TV, Watch Party (via frameRef).
 *
 * - Fenêtre flottante par défaut (titre, épisode, synopsis sous le lecteur), mode cinéma à un clic.
 * - La PWA envoie au Player la liste COMPLÈTE des sources ; le Player dessine le menu.
 * - Changer de source n'recharge PAS l'iframe : la PWA envoie { netfly:'load' } au Player.
 * - Erreur automatique -> source suivante ; source choisie à la main -> pas de bascule silencieuse.
 * - Live : flux direct d'abord, puis repli via le relais.
 */
const RELAY_BASE = ((import.meta.env.VITE_STREAM_RELAY as string | undefined) || 'https://onyx-tv-api-production.up.railway.app').replace(/\/+$/, '');

function relayed(url: string) {
  return `${RELAY_BASE}/player/stream?url=${encodeURIComponent(url)}`;
}

function expand(list: BridgeSource[], kind: BridgeKind): BridgeSource[] {
  const out: BridgeSource[] = [];
  for (const s of list) {
    const isHttp = /^http:\/\//i.test(s.url);
    const isStream = /\.m3u8|\.ts(\?|$)|\/live\/|mpegurl/i.test(s.url);
    if (!isHttp) out.push(s);
    if (kind === 'live' && (isHttp || isStream)) out.push({ ...s, url: relayed(s.url), label: (s.label || 'Flux') + ' · relais' });
  }
  return out;
}

function describe(list: BridgeSource[]) {
  return list.map((s) => ({
    label: s.label,
    lang: s.lang,
    quality: (s as { quality?: string }).quality,
    type: /\.m3u8/i.test(s.url) ? 'hls' : /\.mp4/i.test(s.url) ? 'mp4' : 'embed',
  }));
}

interface Props {
  sources: BridgeSource[];
  title: string;
  sub?: string;
  kind?: BridgeKind;
  startAt?: number;
  description?: string;
  poster?: string;
  onClose: () => void;
  onProgress?: (t: number, d: number | null) => void;
  onEnded?: () => void;
  onWatchParty?: () => void;
  frameRef?: React.MutableRefObject<HTMLIFrameElement | null>;
  onMessage?: (m: Record<string, unknown>) => void;
  inline?: boolean;
}

export default function PlayerBridge({ sources, title, sub, kind = 'movie', startAt = 0, description, poster, onClose, onProgress, onEnded, onWatchParty, frameRef, onMessage, inline }: Props) {
  const ownRef = useRef<HTMLIFrameElement | null>(null);
  const ref = frameRef ?? ownRef;
  const list = useMemo(() => expand(sources.filter((s) => s && /^https?:\/\//i.test(s.url)), kind), [sources, kind]);
  const [idx, setIdx] = useState(0);
  const idxRef = useRef(0);
  const [failed, setFailed] = useState(false);
  const [cinema, setCinema] = useState(false);
  const [nonce, setNonce] = useState(0);
  const lastT = useRef(startAt);
  const manual = useRef(false);
  const playerKind = kind === 'trailer' ? 'movie' : kind;

  // L'URL de l'iframe est fixée à l'ouverture (et au "Réessayer") : les changements de source passent par message.
  const frameSrc = useMemo(() => {
    const first = list[0];
    return first ? buildPlayerUrl({ src: first.url, title, sub: sub || first.label, t: startAt, kind }) : '';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, nonce]);

  useEffect(() => {
    idxRef.current = 0;
    setIdx(0);
    setFailed(false);
    manual.current = false;
  }, [list]);

  const pushSources = useCallback(() => {
    postToPlayer(ref.current, { netfly: 'sources', current: idxRef.current, list: describe(list) });
  }, [list, ref]);

  const go = useCallback(
    (i: number) => {
      const s = list[i];
      if (!s) return;
      idxRef.current = i;
      setIdx(i);
      setFailed(false);
      postToPlayer(ref.current, { netfly: 'load', src: s.url, title, sub: sub || s.label || '', kind: playerKind, t: lastT.current });
      postToPlayer(ref.current, { netfly: 'sources', current: i, list: describe(list) });
    },
    [list, ref, title, sub, playerKind]
  );

  const next = useCallback(() => {
    const i = idxRef.current + 1;
    if (i < list.length) go(i);
    else setFailed(true);
  }, [go, list.length]);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (!isPlayerMessage(e)) return;
      const m = e.data as unknown as Record<string, unknown> & { netfly: string };
      onMessage?.(m);
      switch (m.netfly) {
        case 'mounted':
        case 'ui-ready':
        case 'ready':
          pushSources();
          break;
        case 'pick': {
          const i = Number(m.i);
          if (Number.isFinite(i) && i >= 0 && i < list.length) {
            manual.current = true;
            go(i);
          }
          break;
        }
        case 'watchparty':
          onWatchParty?.();
          break;
        case 'progress':
          lastT.current = Number(m.t) || 0;
          onProgress?.(lastT.current, (m.d as number | null) ?? null);
          break;
        case 'ended':
          onEnded?.();
          break;
        case 'error':
          if (!manual.current) next();
          break;
        case 'close':
          onClose();
          break;
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [go, list.length, next, onClose, onEnded, onMessage, onProgress, onWatchParty, pushSources]);

  useEffect(() => {
    if (inline) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.fullscreenElement) onClose();
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [inline, onClose]);

  const cur = list[idx];
  const windowed = !inline && !cinema;

  const retry = () => {
    manual.current = false;
    idxRef.current = 0;
    setIdx(0);
    setFailed(false);
    setNonce((n) => n + 1);
  };

  const frame = (
    <>
      {frameSrc && !failed && (
        <iframe
          key={`${frameSrc}#${nonce}`}
          ref={ref}
          src={frameSrc}
          title={title}
          className="pb-frame"
          allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
          allowFullScreen
          referrerPolicy="origin"
        />
      )}
      {(!frameSrc || failed) && (
        <div className="pb-fail">
          <div className="pb-fail-card glass">
            <CalendarClock className="pb-fail-ico" strokeWidth={1.6} />
            <h3>{frameSrc ? 'Aucune source ne répond' : 'Bientôt disponible sur Netfly'}</h3>
            <p>
              {frameSrc
                ? `Les ${list.length} sources de ce titre ne répondent pas pour l'instant. Réessaie dans un moment.`
                : 'Ce titre n’a pas encore de source sur Netfly.'}
            </p>
            <div className="pb-fail-actions">
              {frameSrc && (
                <button className="glass-button glass-gold" onClick={retry}>
                  Réessayer
                </button>
              )}
              <button className="glass-button" onClick={onClose}>
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );

  if (inline) {
    return (
      <div className="pb-inline" data-no-immersive>
        <div className="pb-shell">{frame}</div>
      </div>
    );
  }

  return (
    <div
      className={cinema ? 'pb-backdrop pb-cinema' : 'pb-backdrop pb-windowed'}
      data-no-immersive
      onClick={(e) => {
        if (windowed && e.target === e.currentTarget) onClose();
      }}
    >
      <div className="pb-window">
        <div className="pb-stage">
          {frame}
          <div className="pb-winbar">
            <button className="glass-button glass-round" aria-label={cinema ? 'Réduire' : 'Mode cinéma'} onClick={() => setCinema((v) => !v)}>
              {cinema ? <Minimize2 className="h-4 w-4" strokeWidth={1.75} /> : <Maximize2 className="h-4 w-4" strokeWidth={1.75} />}
            </button>
            <button className="glass-button glass-round" aria-label="Fermer" onClick={onClose}>
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {windowed && (
          <div className="pb-meta">
            {poster && <img className="pb-meta-poster" src={poster} alt="" loading="lazy" />}
            <div className="pb-meta-txt">
              <h3>{title}</h3>
              {sub && <p className="pb-meta-sub">{sub}</p>}
              {description && <p className="pb-meta-desc">{description}</p>}
              {list.length > 0 && (
                <p className="pb-meta-src">
                  {list.length} source{list.length > 1 ? 's' : ''} · {cur?.label || 'Source'}
                  {list.length > 1 ? ' · change depuis le menu Sources du lecteur' : ''}
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
