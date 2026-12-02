import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, Maximize2, Minimize2, CalendarClock, ListVideo, Check } from 'lucide-react';
import { buildPlayerUrl, isPlayerMessage, postToPlayer, type BridgeKind, type BridgeSource } from '@/lib/player-bridge';
import '@/styles/player-bridge.css';

/**
 * Pont unique vers le Netfly Player (service séparé). Utilisé partout :
 * films, épisodes, bande-annonce, Live TV, Watch Party (via frameRef).
 *
 * Deux modes de lecture :
 *  - flux direct (.m3u8 / .mp4) -> Netfly Player en iframe, piloté par postMessage ;
 *  - page d'hébergeur (Uqload, Vidzy, Dood, Voe, Filemoon… sans flux extrait) -> iframe de
 *    l'hébergeur lui-même.
 *
 * Relais : le Player passe LUI-MÊME par Onyx (/player/stream?url=) quand le flux
 * l'exige. La PWA ne doit donc jamais lui envoyer une URL déjà relayée, sinon il
 * la relaie une seconde fois (/player/stream?url=…/player/stream?url=…), ce que
 * le serveur ne sait pas lire. On transmet toujours l'URL d'origine.
 *
 * Règle : une source ne reste jamais bloquée.
 *  - flux direct qui ne démarre pas en 15 s, ou erreur -> source suivante ;
 *  - toutes les sources épuisées -> écran « Aucune source ne répond » avec Réessayer.
 *
 * Menu Sources en mode hébergeur : un voile (.pb-veil) est posé entre l'iframe
 * de l'hébergeur et le menu. Sans lui, l'iframe captait le focus et le clic
 * (le menu se repliait tout seul au bout d'une seconde ou le clic était perdu).
 */
const START_TIMEOUT = 15000;

/** Retire un éventuel emballage `/player/stream?url=…` : on garde l'URL d'origine. */
function stripRelay(url: string): string {
  let out = url;
  for (let i = 0; i < 3; i++) {
    try {
      const u = new URL(out, window.location.href);
      const inner = u.searchParams.get('url');
      if (/\/player\/stream\/?$/i.test(u.pathname) && inner) out = inner;
      else break;
    } catch {
      break;
    }
  }
  return out;
}

/**
 * Services de redirection utilisés par les listes IPTV publiques (jmp2.uk et
 * assimilés) : l'URL ne finit pas par .m3u8, le flux n'apparaît qu'après la
 * redirection. Les traiter comme une page d'hébergeur ouvrait un lecteur tiers
 * au lieu du Netfly Player — exactement le symptôme « Lecteur jmp2 ».
 */
const REDIRECTORS = /(^|\.)(jmp2\.uk|tinyurl\.com|bit\.ly|is\.gd|rb\.gy|cutt\.ly|shorturl\.at|t\.co)$/i;

function isRedirector(url: string) {
  try {
    return REDIRECTORS.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Vrai si le Netfly Player peut lire l'URL lui-même. */
export function isDirectStream(url: string) {
  return /\.m3u8|\.mp4(\?|#|$)|mpegurl|\/player\/stream\?|\.ts(\?|$)/i.test(url) || isRedirector(url);
}

function expand(list: BridgeSource[]): BridgeSource[] {
  const seen = new Set<string>();
  const out: BridgeSource[] = [];
  for (const s of list) {
    const url = stripRelay(s.url);
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({ ...s, url });
  }
  return out;
}

function describe(list: BridgeSource[]) {
  return list.map((s) => ({
    label: s.label,
    lang: s.lang,
    quality: (s as { quality?: string }).quality,
    type: /\.m3u8|mpegurl/i.test(s.url) ? 'hls' : /\.mp4/i.test(s.url) ? 'mp4' : 'embed',
  }));
}

function hosterName(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '').split('.').slice(-2, -1)[0] || 'hébergeur';
  } catch {
    return 'hébergeur';
  }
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

type View = 'player' | 'embed';

export default function PlayerBridge({ sources, title, sub, kind = 'movie', startAt = 0, description, poster, onClose, onProgress, onEnded, onWatchParty, frameRef, onMessage, inline }: Props) {
  const ownRef = useRef<HTMLIFrameElement | null>(null);
  const ref = frameRef ?? ownRef;
  const list = useMemo(() => expand(sources.filter((s) => s && /^https?:\/\//i.test(s.url))), [sources]);

  /**
   * En direct, TOUTE source passe par le Netfly Player : une chaîne Live n'est
   * jamais une page d'hébergeur, et beaucoup de flux IPTV n'ont pas d'extension
   * (.m3u8 absent, redirection, chemin opaque). Le Player suit la redirection,
   * applique la politique de Referer et bascule seul sur le relais Onyx.
   */
  const playable = useCallback((url: string) => kind === 'live' || isDirectStream(url), [kind]);

  const [idx, setIdx] = useState(0);
  const idxRef = useRef(0);
  const [view, setView] = useState<View>('player');
  const viewRef = useRef<View>('player');
  const [playerIdx, setPlayerIdx] = useState(0);
  const playerAlive = useRef(false);
  const [failed, setFailed] = useState(false);
  const [cinema, setCinema] = useState(false);
  const [menu, setMenu] = useState(false);
  const [nonce, setNonce] = useState(0);
  const lastT = useRef(startAt);
  const watchdog = useRef<number | null>(null);
  const playerKind = kind === 'trailer' ? 'movie' : kind;

  const setViewBoth = (v: View) => {
    viewRef.current = v;
    setView(v);
  };

  const clearWatchdog = () => {
    if (watchdog.current) window.clearTimeout(watchdog.current);
    watchdog.current = null;
  };

  // Iframe du Player : fixée à l'ouverture, au « Réessayer » ou au retour depuis le mode hébergeur.
  const frameSrc = useMemo(() => {
    const s = list[playerIdx];
    return s && playable(s.url) ? buildPlayerUrl({ src: s.url, title, sub: sub || s.label, t: lastT.current, kind }) : '';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, playerIdx, nonce]);

  const pushSources = useCallback(() => {
    postToPlayer(ref.current, { netfly: 'sources', current: idxRef.current, list: describe(list) });
  }, [list, ref]);

  const nextRef = useRef<() => void>(() => {});

  const armWatchdog = useCallback(() => {
    clearWatchdog();
    // Le direct laisse au Player le temps de tenter seul le relais.
    const delay = kind === 'live' ? START_TIMEOUT + 10000 : START_TIMEOUT;
    watchdog.current = window.setTimeout(() => nextRef.current(), delay);
  }, [kind]);

  const go = useCallback(
    (i: number) => {
      const s = list[i];
      if (!s) return;
      idxRef.current = i;
      setIdx(i);
      setFailed(false);
      setMenu(false);

      if (!playable(s.url)) {
        clearWatchdog();
        setViewBoth('embed');
        return;
      }

      if (viewRef.current === 'player' && playerAlive.current) {
        postToPlayer(ref.current, { netfly: 'load', src: s.url, title, sub: sub || s.label || '', kind: playerKind, t: lastT.current });
        postToPlayer(ref.current, { netfly: 'sources', current: i, list: describe(list) });
      } else {
        playerAlive.current = false;
        setPlayerIdx(i);
        setNonce((n) => n + 1);
        setViewBoth('player');
      }
      armWatchdog();
    },
    [list, ref, title, sub, playerKind, armWatchdog, playable]
  );

  const next = useCallback(() => {
    clearWatchdog();
    const i = idxRef.current + 1;
    if (i < list.length) go(i);
    else setFailed(true);
  }, [go, list.length]);

  useEffect(() => {
    nextRef.current = next;
  }, [next]);

  useEffect(() => {
    clearWatchdog();
    idxRef.current = 0;
    setIdx(0);
    setFailed(false);
    playerAlive.current = false;
    const first = list[0];
    if (first && !playable(first.url)) {
      setViewBoth('embed');
    } else {
      setPlayerIdx(0);
      setViewBoth('player');
      if (first) armWatchdog();
    }
    return clearWatchdog;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list]);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (!isPlayerMessage(e)) return;
      const m = e.data as unknown as Record<string, unknown> & { netfly: string };
      onMessage?.(m);
      switch (m.netfly) {
        case 'mounted':
        case 'ui-ready':
          playerAlive.current = true;
          pushSources();
          break;
        case 'ready':
        case 'playing':
          playerAlive.current = true;
          clearWatchdog();
          if (m.netfly === 'ready') pushSources();
          break;
        case 'pick': {
          const i = Number(m.i);
          if (Number.isFinite(i) && i >= 0 && i < list.length) go(i);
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
          if (viewRef.current === 'player') next();
          break;
        case 'needs-relay':
          // Le Player tente seul le relais ; le chien de garde prendra le relais s'il échoue.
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
      if (e.key === 'Escape' && !document.fullscreenElement) {
        if (menu) setMenu(false);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [inline, onClose, menu]);

  const cur = list[idx];
  const windowed = !inline && !cinema;
  const hosterMode = view === 'embed' && !!cur && !failed;

  // Le menu n'a de sens qu'en mode hébergeur : on le referme si on bascule
  // sur un flux direct (le Player a alors son propre menu) ou en cas d'échec.
  useEffect(() => {
    if (!hosterMode) setMenu(false);
  }, [hosterMode]);

  const retry = () => {
    clearWatchdog();
    idxRef.current = 0;
    setIdx(0);
    setFailed(false);
    playerAlive.current = false;
    const first = list[0];
    if (first && !playable(first.url)) setViewBoth('embed');
    else {
      setPlayerIdx(0);
      setNonce((n) => n + 1);
      setViewBoth('player');
      armWatchdog();
    }
  };

  const frame = (
    <>
      {view === 'player' && frameSrc && !failed && (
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
      {hosterMode && (
        <iframe
          key={`embed#${idx}`}
          src={cur.url}
          title={`${title} · ${cur.label || 'lecteur'}`}
          className="pb-frame"
          allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
          allowFullScreen
          referrerPolicy="no-referrer"
        />
      )}
      {(failed || !cur) && (
        <div className="pb-fail">
          <div className="pb-fail-card glass">
            <CalendarClock className="pb-fail-ico" strokeWidth={1.6} />
            <h3>{cur ? 'Aucune source ne répond' : 'Bientôt disponible sur Netfly'}</h3>
            <p>
              {cur
                ? `Les ${list.length} sources de ce titre ne répondent pas pour l'instant. Réessaie dans un moment.`
                : 'Ce titre n’a pas encore de source sur Netfly.'}
            </p>
            <div className="pb-fail-actions">
              {cur && (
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

  const menuOpen = menu && hosterMode && list.length > 1;

  const sourceMenu = menuOpen && (
    <>
      {/* Voile : neutralise l'iframe de l'hébergeur et ferme le menu au clic à côté. */}
      <div
        className="pb-veil"
        aria-hidden="true"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          setMenu(false);
        }}
      />
      <div
        className="pb-srcmenu glass"
        role="menu"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <h4>
          Sources <small>{list.length}</small>
        </h4>
        {list.map((s, i) => (
          <button
            key={`${s.url}-${i}`}
            type="button"
            role="menuitem"
            className={i === idx ? 'on' : ''}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => go(i)}
          >
            <span>
              {s.label || `Source ${i + 1}`}
              <small>{playable(s.url) ? 'Flux direct' : `Lecteur ${hosterName(s.url)}`}</small>
            </span>
            {i === idx && <Check className="h-4 w-4" strokeWidth={2.2} />}
          </button>
        ))}
      </div>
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
          {sourceMenu}
          <div className="pb-winbar">
            {hosterMode && list.length > 1 && (
              <button
                type="button"
                className="glass-button pb-srcbtn"
                aria-label="Changer de source"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation();
                  setMenu((v) => !v);
                }}
              >
                <ListVideo className="h-4 w-4" strokeWidth={1.75} />
                <span>Sources</span>
              </button>
            )}
            <button type="button" className="glass-button glass-round" aria-label={cinema ? 'Réduire' : 'Mode cinéma'} onClick={() => setCinema((v) => !v)}>
              {cinema ? <Minimize2 className="h-4 w-4" strokeWidth={1.75} /> : <Maximize2 className="h-4 w-4" strokeWidth={1.75} />}
            </button>
            <button type="button" className="glass-button glass-round" aria-label="Fermer" onClick={onClose}>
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
                  {hosterMode ? ` · lecteur ${hosterName(cur.url)}` : ' · flux direct'}
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
