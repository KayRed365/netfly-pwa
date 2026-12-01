import { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { X, Maximize, Minimize, Volume2, VolumeX, Users, RotateCcw, Play, Pause } from 'lucide-react';
import { CountryFlag } from '@/components/ui/channel-card';
import type { Channel } from '@/lib/api';
import '@/styles/live.css';

/**
 * Lecteur Live au nouveau thème (Player Netfly) : <video> + hls.js, contrôles
 * en glass qui se masquent après 3 s, reprise automatique sur erreur réseau,
 * et diagnostic clair quand un flux ne peut pas être lu par un navigateur
 * (flux http sur page https, CORS refusé, flux hors ligne). Aucun octet ne
 * passe par nos serveurs : le navigateur lit le flux directement.
 */

type Fail = { title: string; detail: string } | null;

interface Props {
  channel: Channel;
  onClose: () => void;
  onWatchParty?: () => void;
}

function upgradeUrl(raw: string): string {
  const u = (raw || '').trim();
  if (!u) return '';
  // Une page https ne peut pas charger un flux http (contenu mixte bloqué).
  if (window.location.protocol === 'https:' && u.startsWith('http://')) {
    return 'https://' + u.slice('http://'.length);
  }
  return u;
}

export default function LivePlayer({ channel, onClose, onWatchParty }: Props) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideRef = useRef<number | null>(null);
  const retriesRef = useRef(0);

  const [loading, setLoading] = useState(true);
  const [fail, setFail] = useState<Fail>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(() => Number(localStorage.getItem('nf_live_vol') ?? 1));
  const [fs, setFs] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const original = channel.player_url || channel.url || '';
  const src = upgradeUrl(original);
  const wasHttp = original.startsWith('http://') && window.location.protocol === 'https:';

  const poke = useCallback(() => {
    setHidden(false);
    if (hideRef.current) window.clearTimeout(hideRef.current);
    hideRef.current = window.setTimeout(() => setHidden(true), 3000);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) {
      setFail({ title: 'Flux introuvable', detail: "Cette chaîne n'a pas d'adresse de lecture." });
      setLoading(false);
      return;
    }
    setLoading(true);
    setFail(null);

    const onPlaying = () => { setLoading(false); setPlaying(true); retriesRef.current = 0; };
    const onPause = () => setPlaying(false);
    const onWaiting = () => setLoading(true);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('pause', onPause);
    video.addEventListener('waiting', onWaiting);

    const giveUp = (kind: 'network' | 'media' | 'other', code?: number) => {
      setLoading(false);
      if (wasHttp) {
        setFail({
          title: 'Chaîne non sécurisée',
          detail: "Cette chaîne n'est diffusée qu'en http. Les navigateurs bloquent ce type de flux sur un site sécurisé. Elle sera lisible dans l'application Netfly (APK / Windows).",
        });
      } else if (kind === 'network') {
        setFail({
          title: 'La chaîne ne répond pas',
          detail: code
            ? `Le diffuseur a renvoyé une erreur ${code}. La chaîne est peut-être hors ligne ou réservée à son pays.`
            : "Le diffuseur refuse la lecture depuis un navigateur, ou la chaîne est hors ligne. Essaie une autre chaîne.",
        });
      } else {
        setFail({
          title: 'Format non pris en charge',
          detail: "Ce flux utilise un codec que ton navigateur ne sait pas lire. Il sera lisible dans l'application Netfly.",
        });
      }
    };

    const isHls = /\.m3u8(\?|$)/i.test(src) || !/\.(mp4|webm|ts)(\?|$)/i.test(src);

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        backBufferLength: 30,
        manifestLoadingMaxRetry: 2,
        levelLoadingMaxRetry: 2,
        fragLoadingMaxRetry: 3,
      });
      hlsRef.current = hls;
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal) return;
        const status = (data.response as { code?: number } | undefined)?.code;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && retriesRef.current < 2 && data.details !== 'manifestLoadError') {
          retriesRef.current += 1;
          hls.startLoad();
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && retriesRef.current < 1) {
          retriesRef.current += 1;
          hls.recoverMediaError();
          return;
        }
        hls.destroy();
        giveUp(data.type === Hls.ErrorTypes.MEDIA_ERROR ? 'media' : 'network', status);
      });
      hls.loadSource(src);
      hls.attachMedia(video);
    } else {
      video.src = src;
      video.onerror = () => giveUp('network');
    }

    video.volume = Math.min(1, Math.max(0, volume));
    video.play().catch(() => { setLoading(false); setPlaying(false); });
    poke();

    return () => {
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('waiting', onWaiting);
      hlsRef.current?.destroy();
      hlsRef.current = null;
      video.removeAttribute('src');
      video.load();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, attempt]);

  useEffect(() => {
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.fullscreenElement) onClose();
      if (e.key === ' ') { e.preventDefault(); togglePlay(); }
      if (e.key === 'm' || e.key === 'M') setMuted((m) => !m);
      if (e.key === 'f' || e.key === 'F') toggleFs();
    };
    const onFs = () => setFs(!!document.fullscreenElement);
    window.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFs);
      if (hideRef.current) window.clearTimeout(hideRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = muted;
    v.volume = volume;
    localStorage.setItem('nf_live_vol', String(volume));
  }, [muted, volume]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {}); else v.pause();
  };

  const toggleFs = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else {
        await shellRef.current?.requestFullscreen();
        try { await (screen.orientation as unknown as { lock?: (o: string) => Promise<void> })?.lock?.('landscape'); } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
  };

  return (
    <div className="lp-backdrop" onClick={onClose}>
      <div
        ref={shellRef}
        className={`lp-shell ${fs ? 'fs' : ''} ${hidden && playing && !fail ? 'lp-hidden' : ''}`}
        onClick={(e) => e.stopPropagation()}
        onMouseMove={poke}
        onTouchStart={poke}
      >
        <div className="lp-stage" onDoubleClick={toggleFs}>
          <video ref={videoRef} playsInline autoPlay onClick={togglePlay} />

          {loading && !fail && (
            <div className="lp-center"><div className="lp-spinner" /><span className="text-sm">Connexion à la chaîne…</span></div>
          )}

          {fail && (
            <div className="lp-center">
              <div className="lp-err glass">
                <h3>{fail.title}</h3>
                <p>{fail.detail}</p>
                <div className="mt-4 flex justify-center gap-2">
                  <button className="glass-button" onClick={() => { retriesRef.current = 0; setAttempt((a) => a + 1); }}>
                    <RotateCcw className="h-4 w-4" /> Réessayer
                  </button>
                  <button className="glass-button-primary" onClick={onClose}>Autre chaîne</button>
                </div>
              </div>
            </div>
          )}

          <div className="lp-top">
            {channel.logo && <img src={channel.logo} alt="" className="lp-logo" />}
            <div className="min-w-0">
              <div className="lp-title truncate">{channel.name}</div>
              <div className="lp-sub">
                <span className="live-badge !px-2 !py-0.5 !text-[10px]"><span className="live-dot" />Direct</span>
                {channel.country_code && <CountryFlag code={channel.country_code} size="sm" />}
                {channel.category && <span className="truncate">{channel.category}</span>}
              </div>
            </div>
            <div className="lp-spacer" />
            {onWatchParty && (
              <button className="glass-button !py-2 !text-[13px]" onClick={onWatchParty} title="Regarder ensemble">
                <Users className="h-4 w-4" /><span className="hidden sm:inline">Watch Party</span>
              </button>
            )}
            <button className="glass-icon" onClick={onClose} aria-label="Fermer"><X className="h-5 w-5" /></button>
          </div>

          <div className="lp-bottom">
            <button className="glass-icon" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Lecture'}>
              {playing ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
            </button>
            <button className="glass-icon" onClick={() => setMuted((m) => !m)} aria-label="Son">
              {muted || volume === 0 ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
            </button>
            <input
              className="lp-vol hidden sm:block"
              type="range" min={0} max={1} step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => { setVolume(Number(e.target.value)); setMuted(false); }}
              aria-label="Volume"
            />
            <div className="lp-spacer" />
            <button className="glass-icon" onClick={toggleFs} aria-label="Plein écran">
              {fs ? <Minimize className="h-5 w-5" /> : <Maximize className="h-5 w-5" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
