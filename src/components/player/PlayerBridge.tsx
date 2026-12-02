import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, Maximize2, Minimize2 } from 'lucide-react';
import { buildPlayerUrl, isPlayerMessage, postToPlayer, type BridgeKind, type BridgeSource } from '@/lib/player-bridge';
import '@/styles/player-bridge.css';

/**
 * Pont unique vers le Netfly Player (service séparé). Utilisé partout :
 * films, épisodes, bande-annonce, Live TV, Watch Party (via frameRef).
 *
 * - La PWA ne dessine AUCUN contrôle par-dessus la vidéo : retour, sources et
 *   erreurs sont rendus par le Player. La PWA lui envoie seulement la liste
 *   complète des sources de la fiche ; le Player affiche le menu.
 * - Par défaut, le lecteur s'ouvre en fenêtre flottante (titre + synopsis
 *   autour), pas en plein écran. Bouton agrandir pour le mode cinéma.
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
  /** Affiché à côté du lecteur en mode fenêtre (synopsis, épisode…). */
  description?: string;
  poster?: string;
  onClose: () => void;
  onProgress?: (t: number, d: number | null) => void;
  onEnded?: () => void;
  onWatchParty?: () => void;
  frameRef?: React.MutableRefObject<HTMLIFrameElement | null>;
  onMessage?: (m: Record<string, unknown>) => void;
  /** Watch Party : le pont reste dans son conteneur au lieu de couvrir l'écran. */
  inline?: boolean;
}

export default function PlayerBridge({ sources, title, sub, kind = 'movie', startAt = 0, description, poster, onClose, onProgress, onEnded, onWatchParty, frameRef, onMessage, inline }: Props) {
  const ownRef = useRef<HTMLIFrameElement | null>(null);
  const ref = frameRef ?? ownRef;
  const list = useMemo(() => expand(sources.filter((s) => s && /^https?:\/\//i.test(s.url)), kind), [sources, kind]);
  const [idx, setIdx] = useState(0);
  const [failed, setFailed] = useState(false);
  // Fenêtre flottante par défaut ; le live et la bande-annonce aussi. Le mode cinéma
  // reste à un clic (et le plein écran natif reste dans le Player).
  const [cinema, setCinema] = useState(false);
  const lastT = useRef(startAt);
  const manual = useRef(false);

  useEffect(() => { setIdx(0); setFailed(false); }, [list]);

  const next = useCallback(() => {
    setIdx((i) => {
      if (i + 1 < list.length) return i + 1;
      setFailed(true);
      return i;
    });
  }, [list.length]);

  // La liste complète des sources part vers le Player dès qu'il est prêt :
  // c'est lui qui dessine le menu (plus de source unique « Démo »).
  const pushSources = useCallback(() => {
    postToPlayer(ref.current, {
      netfly: 'sources',
      current: idx,
      list: list.map((s) => ({ label: s.label, lang: s.lang, quality: (s as { quality?: string }).quality, type: /\.m3u8/i.test(s.url) ? 'hls' : 'mp4' })),
    });
  }, [idx, list, ref]);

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
          if (Number.isFinite(i) && i >= 0 && i < list.length) { manual.current = true; setFailed(false); setIdx(i); }
          break;
        }
        case 'watchparty': onWatchParty?.(); break;
        case 'progress':
          lastT.current = Number(m.t) || 0;
          onProgress?.(lastT.current, (m.d as number | null) ?? null);
          break;
        case 'ended': onEnded?.(); break;
        // Une source choisie à la main ne doit pas basculer toute seule : on prévient au lieu d'enchaîner.
        case 'error': if (!manual.current) next(); break;
        case 'close': onClose(); break;
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [list.length, next, onClose, onEnded, onMessage, onProgress, onWatchParty, pushSources]);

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
  const windowed = !inline && !cinema;

  const frame = (
    <>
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
            <p>{cur ? `Cette source ne répond pas. Essaie une autre source depuis le lecteur.` : 'Ce titre n’a pas encore de source sur Netfly.'}</p>
            <div className="pb-fail-actions">
              {cur && <button className="glass-button glass-gold" onClick={() => { manual.current = false; setFailed(false); setIdx(0); }}>Réessayer</button>}
              <button className="glass-button" onClick={onClose}>Fermer</button>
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
    <div className={cinema ? 'pb-backdrop pb-cinema' : 'pb-backdrop pb-windowed'} data-no-immersive onClick={(e) => { if (windowed && e.target === e.currentTarget) onClose(); }}>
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
              {list.length > 1 && <p className="pb-meta-src">{list.length} sources disponibles · change depuis le lecteur</p>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
