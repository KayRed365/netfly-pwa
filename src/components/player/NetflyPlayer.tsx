import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Hls from 'hls.js';
import {
  X,
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  RotateCcw,
  RotateCw,
  Layers,
  PictureInPicture2,
  Gauge,
  Users,
  Check,
} from 'lucide-react';
import '@/styles/player.css';

/**
 * Netfly Player : lecteur unique de toute l'application.
 *
 * Il reprend le moteur du Player autonome (Player-netfly) sans embarquer sa
 * page HTML : <video> + hls.js pour les flux directs, iframe pour les lecteurs
 * d'hebergeur, cascade automatique vers la source suivante en cas d'echec,
 * diagnostic clair, raccourcis Espace / fleches / M / F, reprise de lecture.
 *
 * Usages :
 *  - mode "overlay" : fenetre plein ecran (films, episodes, live) ;
 *  - mode "inline"  : integre dans un conteneur (Watch Party), avec un
 *    videoRef externe et des callbacks pour la synchronisation ;
 *  - chrome={false} : moteur seul, sans barres (le parent dessine ses controles).
 *
 * Aucun octet de video ne passe par nos serveurs : le navigateur lit les flux
 * directement.
 */

export type SourceKind = 'hls' | 'mp4' | 'iframe' | 'auto';

export interface PlayerSource {
  url: string;
  label: string;
  lang?: string;
  kind?: SourceKind;
}

export interface NetflyPlayerProps {
  sources: PlayerSource[];
  title: string;
  subtitle?: string;
  mode?: 'overlay' | 'inline';
  chrome?: boolean;
  live?: boolean;
  logo?: string;
  badge?: ReactNode;
  startAt?: number;
  autoPlay?: boolean;
  /** Watch Party : le parent controle la lecture. */
  videoRef?: React.MutableRefObject<HTMLVideoElement | null>;
  locked?: boolean;
  onUserPlay?: (t: number) => void;
  onUserPause?: (t: number) => void;
  onUserSeek?: (t: number) => void;
  onProgress?: (t: number, duration: number) => void;
  onEnded?: () => void;
  onClose?: () => void;
  onWatchParty?: () => void;
  onSourceChange?: (index: number, source: PlayerSource) => void;
  /** Boutons supplementaires dans la barre du haut. */
  actions?: ReactNode;
}

type Fail = { title: string; detail: string } | null;

const RATES = [0.75, 1, 1.25, 1.5, 2];

export function detectKind(url: string, hint?: SourceKind): Exclude<SourceKind, 'auto'> {
  if (hint && hint !== 'auto') return hint;
  const u = (url || '').toLowerCase();
  if (u.startsWith('blob:')) return 'mp4';
  if (/\.m3u8(\?|$)|\/hls\/|\/manifest|master\.m3u8/.test(u)) return 'hls';
  if (/\.(mp4|webm|mkv|mov)(\?|$)/.test(u)) return 'mp4';
  return 'iframe';
}

function secureUrl(raw: string): string {
  const u = (raw || '').trim();
  if (!u) return '';
  if (u.startsWith('blob:')) return u;
  if (window.location.protocol === 'https:' && u.startsWith('http://')) return 'https://' + u.slice(7);
  if (!/^https?:\/\//i.test(u)) return 'https://' + u;
  return u;
}

function fmt(t: number): string {
  if (!Number.isFinite(t) || t < 0) return '0:00';
  const s = Math.floor(t % 60);
  const m = Math.floor((t / 60) % 60);
  const h = Math.floor(t / 3600);
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export default function NetflyPlayer({
  sources,
  title,
  subtitle,
  mode = 'overlay',
  chrome = true,
  live = false,
  logo,
  badge,
  startAt = 0,
  autoPlay = true,
  videoRef: externalRef,
  locked = false,
  onUserPlay,
  onUserPause,
  onUserSeek,
  onProgress,
  onEnded,
  onClose,
  onWatchParty,
  onSourceChange,
  actions,
}: NetflyPlayerProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const localRef = useRef<HTMLVideoElement | null>(null);
  const videoRef = externalRef || localRef;
  const hlsRef = useRef<Hls | null>(null);
  const idleRef = useRef<number | null>(null);
  const retriesRef = useRef(0);
  const resumedRef = useRef(false);
  const progressTickRef = useRef(0);

  const [index, setIndex] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [fail, setFail] = useState<Fail>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(() => Number(localStorage.getItem('nf_vol') ?? 1));
  const [rate, setRate] = useState(1);
  const [fs, setFs] = useState(false);
  const [idle, setIdle] = useState(false);
  const [menu, setMenu] = useState<'sources' | 'rate' | null>(null);
  const [triedAll, setTriedAll] = useState(false);

  const usable = useMemo(() => sources.filter((s) => !!s.url), [sources]);
  const current = usable[index];
  const src = current ? secureUrl(current.url) : '';
  const kind = current ? detectKind(src, current.kind) : 'iframe';
  const isVideo = kind !== 'iframe';

  // Nouvelle liste de sources : on repart de la premiere.
  useEffect(() => {
    setIndex(0);
    setTriedAll(false);
    resumedRef.current = false;
  }, [sources]);

  const poke = useCallback(() => {
    setIdle(false);
    if (idleRef.current) window.clearTimeout(idleRef.current);
    idleRef.current = window.setTimeout(() => setIdle(true), 3000);
  }, []);

  /** Passe a la source suivante automatiquement (logique du Player autonome). */
  const nextSource = useCallback(
    (reason: Fail) => {
      if (index + 1 < usable.length) {
        retriesRef.current = 0;
        setIndex((i) => i + 1);
        onSourceChange?.(index + 1, usable[index + 1]);
        return;
      }
      setTriedAll(true);
      setLoading(false);
      setFail(reason);
    },
    [index, usable, onSourceChange]
  );

  // Moteur de lecture : un <video> + hls.js, ou une iframe d'hebergeur.
  useEffect(() => {
    setFail(null);
    setTime(0);
    setDuration(0);
    setBuffered(0);
    if (!current || !src) {
      setLoading(false);
      setFail({ title: 'Aucune source', detail: "Aucun lecteur n'est disponible pour ce contenu pour le moment." });
      return;
    }
    if (!isVideo) {
      setLoading(true);
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    setLoading(true);

    const wasHttp = (current.url || '').startsWith('http://') && window.location.protocol === 'https:';
    const timeout = window.setTimeout(() => {
      nextSource({ title: 'La source ne répond pas', detail: 'Délai dépassé. Les autres sources ont aussi été essayées.' });
    }, 15000);

    const giveUp = (type: 'network' | 'media', code?: number) => {
      window.clearTimeout(timeout);
      if (wasHttp) {
        nextSource({
          title: 'Flux non sécurisé',
          detail: "Ce flux n'existe qu'en http et le navigateur le bloque. Il sera lisible dans l'application Netfly (APK / Windows).",
        });
      } else if (type === 'media') {
        nextSource({
          title: 'Format non pris en charge',
          detail: "Ce flux utilise un codec que ton navigateur ne sait pas lire (HEVC, AC3, DTS…). Essaie une autre source ou l'application Netfly.",
        });
      } else {
        nextSource({
          title: live ? 'La chaîne ne répond pas' : 'Source indisponible',
          detail: code
            ? `L'hébergeur a renvoyé une erreur ${code}. Le flux est peut-être hors ligne ou réservé à son pays.`
            : "L'hébergeur refuse la lecture depuis un navigateur, ou le flux est hors ligne.",
        });
      }
    };

    const onPlaying = () => {
      window.clearTimeout(timeout);
      setLoading(false);
      setPlaying(true);
      retriesRef.current = 0;
    };
    const onLoaded = () => {
      setDuration(Number.isFinite(video.duration) ? video.duration : 0);
      if (!resumedRef.current && startAt > 5 && Number.isFinite(video.duration) && startAt < video.duration - 10) {
        try { video.currentTime = startAt; } catch { /* ignore */ }
      }
      resumedRef.current = true;
    };
    const onPause = () => setPlaying(false);
    const onWaiting = () => setLoading(true);
    const onCanPlay = () => {
      window.clearTimeout(timeout);
      setLoading(false);
    };
    const onTime = () => {
      setTime(video.currentTime);
      try {
        if (video.buffered.length) setBuffered(video.buffered.end(video.buffered.length - 1));
      } catch { /* ignore */ }
      const now = Date.now();
      if (onProgress && now - progressTickRef.current > 10000 && video.duration > 0) {
        progressTickRef.current = now;
        onProgress(video.currentTime, video.duration);
      }
    };
    const onEnd = () => {
      setPlaying(false);
      onEnded?.();
    };
    const onNativeError = () => giveUp('network');

    video.addEventListener('playing', onPlaying);
    video.addEventListener('loadedmetadata', onLoaded);
    video.addEventListener('durationchange', onLoaded);
    video.addEventListener('pause', onPause);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('canplay', onCanPlay);
    video.addEventListener('timeupdate', onTime);
    video.addEventListener('ended', onEnd);

    const native = video.canPlayType('application/vnd.apple.mpegurl');
    if (kind === 'hls' && Hls.isSupported() && !native) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 30,
        maxBufferLength: 30,
        manifestLoadingMaxRetry: 2,
        levelLoadingMaxRetry: 3,
        fragLoadingMaxRetry: 4,
      });
      hlsRef.current = hls;
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal) return;
        const status = (data.response as { code?: number } | undefined)?.code;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && retriesRef.current < 2 && data.details !== 'manifestLoadError') {
          retriesRef.current += 1;
          window.setTimeout(() => hls.startLoad(), 800 * retriesRef.current);
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && retriesRef.current < 1) {
          retriesRef.current += 1;
          hls.recoverMediaError();
          return;
        }
        hls.destroy();
        hlsRef.current = null;
        giveUp(data.type === Hls.ErrorTypes.MEDIA_ERROR ? 'media' : 'network', status);
      });
      hls.loadSource(src);
      hls.attachMedia(video);
    } else {
      video.src = src;
      video.addEventListener('error', onNativeError);
    }

    video.volume = Math.min(1, Math.max(0, volume));
    video.muted = muted;
    video.playbackRate = rate;
    if (autoPlay && !locked) {
      video.play().catch(() => {
        // Autoplay avec son bloque : on relance en sourdine.
        video.muted = true;
        setMuted(true);
        video.play().catch(() => setLoading(false));
      });
    }

    return () => {
      window.clearTimeout(timeout);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('loadedmetadata', onLoaded);
      video.removeEventListener('durationchange', onLoaded);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('timeupdate', onTime);
      video.removeEventListener('ended', onEnd);
      video.removeEventListener('error', onNativeError);
      hlsRef.current?.destroy();
      hlsRef.current = null;
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch { /* ignore */ }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, kind, attempt]);

  // Volume / vitesse
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !chrome) return;
    v.muted = muted;
    v.volume = volume;
    localStorage.setItem('nf_vol', String(volume));
  }, [muted, volume, videoRef, chrome]);

  useEffect(() => {
    const v = videoRef.current;
    if (v && chrome) v.playbackRate = rate;
  }, [rate, videoRef, chrome]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v || !isVideo || locked) return;
    if (v.paused) {
      v.play().catch(() => undefined);
      onUserPlay?.(v.currentTime);
    } else {
      v.pause();
      onUserPause?.(v.currentTime);
    }
    poke();
  }, [videoRef, isVideo, locked, onUserPlay, onUserPause, poke]);

  const seekTo = useCallback(
    (t: number) => {
      const v = videoRef.current;
      if (!v || !isVideo || locked || live) return;
      const target = Math.max(0, Math.min(t, v.duration || t));
      try { v.currentTime = target; } catch { /* ignore */ }
      setTime(target);
      onUserSeek?.(target);
      poke();
    },
    [videoRef, isVideo, locked, live, onUserSeek, poke]
  );

  const toggleFs = useCallback(async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else {
        await rootRef.current?.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
        try {
          await (screen.orientation as unknown as { lock?: (o: string) => Promise<void> })?.lock?.('landscape');
        } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
  }, []);

  const togglePip = useCallback(async () => {
    const v = videoRef.current as (HTMLVideoElement & { requestPictureInPicture?: () => Promise<unknown> }) | null;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await v?.requestPictureInPicture?.();
    } catch { /* ignore */ }
  }, [videoRef]);

  // Raccourcis clavier et plein ecran (uniquement avec l'interface du Player)
  useEffect(() => {
    if (!chrome) return;
    if (mode === 'overlay') document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape' && !document.fullscreenElement && mode === 'overlay') onClose?.();
      if (e.key === ' ' || e.key === 'k') { e.preventDefault(); togglePlay(); }
      if (e.key === 'ArrowRight') seekTo((videoRef.current?.currentTime || 0) + 10);
      if (e.key === 'ArrowLeft') seekTo((videoRef.current?.currentTime || 0) - 10);
      if (e.key === 'ArrowUp') { e.preventDefault(); setVolume((v) => Math.min(1, v + 0.1)); setMuted(false); }
      if (e.key === 'ArrowDown') { e.preventDefault(); setVolume((v) => Math.max(0, v - 0.1)); }
      if (e.key === 'm' || e.key === 'M') setMuted((m) => !m);
      if (e.key === 'f' || e.key === 'F') void toggleFs();
      poke();
    };
    const onFs = () => setFs(!!document.fullscreenElement);
    window.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFs);
    poke();
    return () => {
      if (mode === 'overlay') document.body.style.overflow = '';
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFs);
      if (idleRef.current) window.clearTimeout(idleRef.current);
    };
  }, [chrome, mode, onClose, togglePlay, seekTo, toggleFs, poke, videoRef]);

  const pct = duration > 0 ? (time / duration) * 100 : 0;
  const bufPct = duration > 0 ? (buffered / duration) * 100 : 0;
  const hideUi = idle && playing && !fail && !menu;

  const onSeekPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!duration || locked || live) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    seekTo(ratio * duration);
  };

  const pickSource = (i: number) => {
    retriesRef.current = 0;
    setTriedAll(false);
    setIndex(i);
    setMenu(null);
    onSourceChange?.(i, usable[i]);
  };

  const sourcesMenu = usable.length > 1 && (
    <div className="relative">
      <button
        className={`np-btn ${menu === 'sources' ? 'np-on' : ''}`}
        onClick={() => setMenu(menu === 'sources' ? null : 'sources')}
        aria-label="Sources"
      >
        <Layers className="h-[18px] w-[18px]" />
        <span className="hidden sm:inline">Sources · {usable.length}</span>
      </button>
      {menu === 'sources' && (
        <div className={`np-menu ${isVideo ? '' : 'np-menu-down'}`}>
          <div className="np-menu-head">Choisir une source</div>
          {usable.map((s, i) => {
            const k = detectKind(secureUrl(s.url), s.kind);
            return (
              <button key={`${s.url}-${i}`} className={`np-item ${i === index ? 'np-sel' : ''}`} onClick={() => pickSource(i)}>
                <span className="min-w-0 flex-1 truncate">{s.label}</span>
                {s.lang && <small>{s.lang}</small>}
                <small>{k === 'iframe' ? 'Lecteur' : k.toUpperCase()}</small>
                {i === index && <Check className="h-4 w-4" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );

  const stage = (
    <div
      ref={rootRef}
      className={`np-root ${mode === 'inline' ? 'np-inline' : ''}`}
      data-idle={chrome && hideUi ? 'true' : 'false'}
      onMouseMove={chrome ? poke : undefined}
      onTouchStart={chrome ? poke : undefined}
    >
      <div className="np-stage" onDoubleClick={chrome ? () => void toggleFs() : undefined}>
        {isVideo ? (
          <video ref={videoRef} playsInline preload="auto" onClick={chrome ? togglePlay : undefined} />
        ) : (
          src && (
            <iframe
              key={src}
              src={src}
              title={title}
              allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
              allowFullScreen
              referrerPolicy="no-referrer"
              onLoad={() => setLoading(false)}
            />
          )
        )}

        {loading && !fail && (
          <div className="np-center">
            <div className="grid place-items-center gap-3">
              <div className="np-spin" />
              <span className="text-[13px] text-white/70">
                {live ? 'Connexion à la chaîne…' : `Chargement · ${current?.label || 'source'}`}
              </span>
            </div>
          </div>
        )}

        {chrome && isVideo && !loading && !playing && !fail && !locked && (
          <div className="np-center">
            <button className="np-big" onClick={togglePlay} aria-label="Lecture">
              <Play className="h-8 w-8 fill-current" />
            </button>
          </div>
        )}

        {fail && (
          <div className="np-center">
            <div className="np-fail">
              <h3>{fail.title}</h3>
              <p>{fail.detail}</p>
              {triedAll && usable.length > 1 && (
                <p className="mt-2 !text-[12px] !text-white/45">{usable.length} sources essayées.</p>
              )}
              <div className="np-fail-actions">
                <button
                  className="np-btn"
                  onClick={() => {
                    retriesRef.current = 0;
                    setTriedAll(false);
                    setIndex(0);
                    setAttempt((a) => a + 1);
                  }}
                >
                  <RotateCcw className="h-4 w-4" /> Réessayer
                </button>
                {onClose && (
                  <button className="np-btn np-primary" onClick={onClose}>
                    {live ? 'Autre chaîne' : 'Fermer'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {chrome && (
          <div className="np-top">
            {logo && <img src={logo} alt="" className="h-9 w-9 shrink-0 rounded-[10px] bg-[#121212] object-contain p-1" />}
            <div className="min-w-0">
              <div className="np-title truncate">{title}</div>
              <div className="np-sub">
                {live && (
                  <span className="np-live">
                    <i />Direct
                  </span>
                )}
                {badge}
                {subtitle && <span className="truncate">{subtitle}</span>}
                {current && !live && (
                  <span className="np-badge">
                    {current.label}
                    {current.lang ? ` · ${current.lang}` : ''}
                  </span>
                )}
              </div>
            </div>
            <div className="np-spacer" />
            {actions}
            {/* Source iframe : ses propres controles sont en bas, on garde tout en haut. */}
            {!isVideo && sourcesMenu}
            {!isVideo && (
              <button className="np-btn" onClick={() => void toggleFs()} aria-label="Plein écran">
                {fs ? <Minimize className="h-5 w-5" /> : <Maximize className="h-5 w-5" />}
              </button>
            )}
            {onWatchParty && (
              <button className="np-btn" onClick={onWatchParty} title="Regarder ensemble">
                <Users className="h-4 w-4" />
                <span className="hidden sm:inline">Watch Party</span>
              </button>
            )}
            {onClose && mode === 'overlay' && (
              <button className="np-btn" onClick={onClose} aria-label="Fermer">
                <X className="h-5 w-5" />
              </button>
            )}
          </div>
        )}

        {chrome && !isVideo && !fail && !loading && (
          <div className="np-note">
            Lecteur de l'hébergeur : ses propres contrôles s'appliquent. Pour la synchronisation, choisis une source HLS ou MP4.
          </div>
        )}

        {chrome && isVideo && (
          <div className="np-bottom">
            {!live && (
              <div
                className="np-seek"
                onPointerDown={onSeekPointer}
                role="slider"
                aria-label="Progression"
                aria-valuemin={0}
                aria-valuemax={Math.round(duration)}
                aria-valuenow={Math.round(time)}
              >
                <div className="np-seek-track">
                  <div className="np-seek-buffer" style={{ width: `${bufPct}%` }} />
                  <div className="np-seek-fill" style={{ width: `${pct}%` }} />
                </div>
                <div className="np-seek-knob" style={{ left: `${pct}%` }} />
              </div>
            )}
            <div className="np-row">
              <button className="np-btn" onClick={togglePlay} disabled={locked} aria-label={playing ? 'Pause' : 'Lecture'}>
                {playing ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
              </button>
              {!live && (
                <>
                  <button className="np-btn" onClick={() => seekTo(time - 10)} disabled={locked} aria-label="Reculer de 10 secondes">
                    <RotateCcw className="h-[18px] w-[18px]" />
                  </button>
                  <button className="np-btn" onClick={() => seekTo(time + 10)} disabled={locked} aria-label="Avancer de 10 secondes">
                    <RotateCw className="h-[18px] w-[18px]" />
                  </button>
                </>
              )}
              <button className="np-btn" onClick={() => setMuted((m) => !m)} aria-label="Son">
                {muted || volume === 0 ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
              </button>
              <input
                className="np-vol"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={(e) => {
                  setVolume(Number(e.target.value));
                  setMuted(false);
                }}
                aria-label="Volume"
              />
              {!live && <span className="np-time">{fmt(time)} / {fmt(duration)}</span>}
              <div className="np-spacer" />

              {!live && (
                <div className="relative">
                  <button className={`np-btn ${menu === 'rate' ? 'np-on' : ''}`} onClick={() => setMenu(menu === 'rate' ? null : 'rate')} aria-label="Vitesse">
                    <Gauge className="h-[18px] w-[18px]" />
                    <span className="hidden sm:inline">{rate}×</span>
                  </button>
                  {menu === 'rate' && (
                    <div className="np-menu !w-40">
                      <div className="np-menu-head">Vitesse</div>
                      {RATES.map((r) => (
                        <button key={r} className={`np-item ${r === rate ? 'np-sel' : ''}`} onClick={() => { setRate(r); setMenu(null); }}>
                          {r}×{r === rate && <Check className="ml-auto h-4 w-4" />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {sourcesMenu}

              {'pictureInPictureEnabled' in document && (
                <button className="np-btn hidden sm:inline-flex" onClick={() => void togglePip()} aria-label="Image dans l'image">
                  <PictureInPicture2 className="h-[18px] w-[18px]" />
                </button>
              )}
              <button className="np-btn" onClick={() => void toggleFs()} aria-label="Plein écran">
                {fs ? <Minimize className="h-5 w-5" /> : <Maximize className="h-5 w-5" />}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  if (mode === 'inline') return stage;

  return (
    <div className="np-backdrop" onClick={onClose}>
      <div className={`np-shell ${fs ? 'np-fs' : ''}`} onClick={(e) => e.stopPropagation()}>
        {stage}
      </div>
    </div>
  );
}
