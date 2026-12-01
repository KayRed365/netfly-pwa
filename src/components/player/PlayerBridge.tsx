import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Users } from 'lucide-react';
import { buildPlayerUrl, isPlayerMessage, postToPlayer, type BridgeKind, type BridgeSource } from '@/lib/player-bridge';
import '@/styles/player-bridge.css';

/**
 * Pont unique vers le Netfly Player (service séparé). Utilisé partout :
 * films, épisodes, bande-annonce, Live TV. La Watch Party pilote le même
 * Player via `frameRef` + postMessage.
 *
 * - N'affiche QUE le lecteur (mode embed=player côté Player), jamais sa page.
 * - Si une source échoue, passe automatiquement à la suivante.
 * - Remonte la progression toutes les 10 s (Continuer à regarder).
 */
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
}

export default function PlayerBridge({ sources, title, sub, kind = 'movie', startAt = 0, onClose, onProgress, onEnded, onWatchParty, frameRef, onMessage }: Props) {
  const ownRef = useRef<HTMLIFrameElement | null>(null);
  const ref = frameRef ?? ownRef;
  const list = useMemo(() => sources.filter((s) => s && /^https?:\/\//i.test(s.url)), [sources]);
  const [idx, setIdx] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const lastT = useRef(startAt);

  // L'URL initiale ne dépend que de la première source : les changements passent ensuite par postMessage (pas de rechargement).
  const initialUrl = useMemo(() => (list[0] ? buildPlayerUrl({ src: list[0].url, title, sub, t: startAt, kind }) : ''), [list.length ? list[0].url : '']); // eslint-disable-line react-hooks/exhaustive-deps

  const loadAt = useCallback((i: number, t = 0) => {
    const s = list[i];
    if (!s) return;
    setIdx(i);
    setFailed(null);
    postToPlayer(ref.current, { netfly: 'load', src: s.url, title, sub: sub || s.label || '', t });
  }, [list, ref, title, sub]);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (!isPlayerMessage(e)) return;
      const m = e.data;
      onMessage?.(m as unknown as Record<string, unknown>);
      switch (m.netfly) {
        case 'close': onClose(); break;
        case 'progress': lastT.current = m.t; onProgress?.(m.t, m.d); break;
        case 'ended': onEnded?.(); break;
        case 'error':
          if (idx + 1 < list.length) loadAt(idx + 1, lastT.current);
          else setFailed(m.detail || 'Aucune source ne répond pour le moment.');
          break;
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [idx, list.length, loadAt, onClose, onEnded, onProgress, onMessage]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  return (
    <div className="pb-backdrop" role="dialog" aria-label={title}>
      <div className="pb-shell">
        {initialUrl ? (
          <iframe
            ref={ref}
            src={initialUrl}
            title={title}
            className="pb-frame"
            allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
            allowFullScreen
            referrerPolicy="origin"
          />
        ) : (
          <div className="pb-empty">
            <p>Aucune source disponible pour l'instant.</p>
            <button className="glass-button" onClick={onClose}>Fermer</button>
          </div>
        )}

        {(list.length > 1 || onWatchParty) && (
          <div className="pb-tools">
            {onWatchParty && (
              <button className="glass-button pb-chip" onClick={onWatchParty}><Users className="h-4 w-4" /><span className="hidden sm:inline">Watch Party</span></button>
            )}
            {list.length > 1 && (
              <div className="relative">
                <button className="glass-button pb-chip" onClick={() => setMenu((v) => !v)}>
                  <span className="truncate max-w-[140px]">{list[idx]?.label || `Source ${idx + 1}`}</span>
                  <ChevronDown className="h-4 w-4" />
                </button>
                {menu && (
                  <div className="pb-menu glass">
                    {list.map((s, i) => (
                      <button key={s.url + i} className={i === idx ? 'on' : ''} onClick={() => { setMenu(false); loadAt(i, lastT.current); }}>
                        {s.label || `Source ${i + 1}`}{s.lang ? <em>{s.lang}</em> : null}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {failed && (
          <div className="pb-fail">
            <div className="glass pb-fail-card">
              <h3>Lecture impossible</h3>
              <p>{failed}</p>
              <div className="pb-fail-actions">
                {list.length > 1 && <button className="glass-button" onClick={() => loadAt(0, lastT.current)}>Réessayer</button>}
                <button className="glass-button-primary" onClick={onClose}>Fermer</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
