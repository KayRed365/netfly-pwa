import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildPlayerUrl, isPlayerMessage, type BridgeKind, type BridgeSource } from '@/lib/player-bridge';
import '@/styles/player-bridge.css';

/**
 * Pont unique vers le Netfly Player (service séparé). Utilisé partout :
 * films, épisodes, bande-annonce, Live TV, Watch Party (via frameRef).
 *
 * - La PWA n'ajoute AUCUN contrôle par-dessus : tout (retour, sources,
 *   erreurs) est dessiné par le Player lui-même. Avant, la PWA posait ses
 *   propres boutons au-dessus de ceux du Player : d'où la superposition.
 * - Si une source échoue, la suivante est essayée automatiquement.
 * - Live : flux direct d'abord ; s'il échoue (http, en-têtes, CORS), repli
 *   via le relais du Player/Onyx, comme dans l'onglet Live du Player.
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
    // Un flux http est bloqué sur un site https : on passe directement par le relais.
    if (!isHttp) out.push(s);
    if (kind === 'live' && (isHttp || isStream)) out.push({ ...s, url: relayed(s.url), label: (s.label || 'Flux') + ' · relais' });
  }
  return out;
}

interface Props {
  sources: BridgeSource[];
  title: string;
  sub?: string;
  kind?: BridgeKind;
  startAt?: number;
  onClose: () => void;
  onProgress?: (t: number, d: number | null) => void;
  onEnded?: () => void;
  onWatchParty?: () => void;
  frameRef?: React.MutableRefObject<HTMLIFrameElement | null>;
  onMessage?: (m: Record<string, unknown>) => void;
  /** Watch Party : le pont reste dans son conteneur au lieu de couvrir l'écran. */
  inline?: boolean;
}

export default function PlayerBridge({ sources, title, sub, kind = 'movie', startAt = 0, onClose, onProgress, onEnded, frameRef, onMessage, inline }: Props) {
  const ownRef = useRef<HTMLIFrameElement | null>(null);
  const ref = frameRef ?? ownRef;
  const list = useMemo(() => expand(sources.filter((s) => s && /^https?:\/\//i.test(s.url)), kind), [sources, kind]);
  const [idx, setIdx] = useState(0);
  const [failed, setFailed] = useState(false);
  const lastT = useRef(startAt);

  useEffect(() => { setIdx(0); setFailed(false); }, [list]);

  const next = useCallback(() => {
    setIdx((i) => {
      if (i + 1 < list.length) return i + 1;
      setFailed(true);
      return i;
    });
  }, [list.length]);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (!isPlayerMessage(e)) return;
      const m = e.data as unknown as Record<string, unknown> & { netfly: string };
      onMessage?.(m);
      switch (m.netfly) {
        case 'progress':
          lastT.current = Number(m.t) || 0;
          onProgress?.(lastT.current, (m.d as number | null) ?? null);
          break;
        case 'ended': onEnded?.(); break;
        case 'error': next(); break;
        case 'close': onClose(); break;
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [next, onClose, onEnded, onMessage, onProgress]);

  useEffect(() => {
    if (inline) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.fullscreenElement) onClose(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [inline, onClose]);

  const cur = list[idx];
  const src = cur ? buildPlayerUrl({ src: cur.url, title, sub: sub || cur.label, t: idx === 0 ? startAt : lastT.current, kind }) : '';

  return (
    <div className={inline ? 'pb-inline' : 'pb-backdrop'} data-no-immersive>
      <div className="pb-shell">
        {cur && !failed && (
          <iframe
            key={src}
            ref={ref}
            src={src}
            title={title}
            className="pb-frame"
            allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
            allowFullScreen
            referrerPolicy="origin"
          />
        )}
        {(!cur || failed) && (
          <div className="pb-fail">
            <div className="pb-fail-card glass">
              <h3>{cur ? 'Lecture impossible' : 'Aucune source disponible'}</h3>
              <p>{cur ? `Aucune des ${list.length} sources n’a répondu. Réessaie, ou choisis un autre titre.` : 'Ce titre n’a pas encore de source sur Netfly.'}</p>
              <div className="pb-fail-actions">
                {cur && <button className="glass-button glass-gold" onClick={() => { setFailed(false); setIdx(0); }}>Réessayer</button>}
                <button className="glass-button" onClick={onClose}>Fermer</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
