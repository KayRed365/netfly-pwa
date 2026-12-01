import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Play, Info, Volume2, VolumeX } from 'lucide-react';
import Hls from 'hls.js';
import ImdbIcon from '@/components/ui/imdb-icon';
import RankBadge from '@/components/ui/rank-badge';
import { posterFor, titleHref, type TitleDetails } from '@/lib/catalog';

interface HeroSectionProps {
  item: TitleDetails | null;
  isLoading?: boolean;
}

/** Seuil de défilement au-delà duquel l'aperçu se met en pause. */
const TOP_THRESHOLD = 140;
/** Délai avant lancement, comme Netflix : on laisse d'abord lire l'image. */
const START_DELAY = 2200;

function saveData(): boolean {
  const c = (navigator as any).connection;
  if (!c) return false;
  return !!c.saveData || /(^|-)2g$/.test(c.effectiveType || '');
}

function compactVotes(n?: number) {
  if (!n) return null;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace('.', ',')} M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)} k`;
  return String(n);
}

/**
 * Hero d'accueil façon Netflix.
 *
 * Lecture de l'aperçu : MP4 d'abord (pas de CORS), puis HLS natif, puis hls.js.
 * L'image reste visible jusqu'à la première image vidéo, puis fondu. Pause dès
 * qu'on quitte le haut de page ou l'onglet. Rien ne passe par nos serveurs.
 */
export default function HeroSection({ item, isLoading }: HeroSectionProps) {
  const [imgLoaded, setImgLoaded] = useState(false);
  const [videoOn, setVideoOn] = useState(false);
  const [muted, setMuted] = useState(true);
  const [atTop, setAtTop] = useState(true);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const armedRef = useRef(false);

  const image = item ? item.backdrops?.[0] || posterFor(item.poster, 'full') : '';
  const isBackdrop = !!item?.backdrops?.[0];
  const mp4 = item?.trailer?.mp4 || null;
  const hls = item?.trailer?.hls || null;
  const hasTrailer = !!(mp4 || hls);

  useEffect(() => {
    setImgLoaded(false);
    setVideoOn(false);
    armedRef.current = false;
  }, [image]);

  useEffect(() => {
    const onScroll = () => setAtTop(window.scrollY < TOP_THRESHOLD);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !hasTrailer || saveData()) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled || armedRef.current) return;
      armedRef.current = true;

      const tryHls = () => {
        if (!hls) return;
        if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = hls;
        } else if (Hls.isSupported()) {
          const instance = new Hls({ maxBufferLength: 12, capLevelToPlayerSize: true });
          hlsRef.current = instance;
          instance.loadSource(hls);
          instance.attachMedia(video);
          instance.on(Hls.Events.ERROR, (_e, data) => {
            if (data.fatal) {
              instance.destroy();
              hlsRef.current = null;
              setVideoOn(false);
            }
          });
        }
      };

      if (mp4) {
        video.src = mp4;
        video.addEventListener('error', tryHls, { once: true });
      } else {
        tryHls();
      }

      if (window.scrollY < TOP_THRESHOLD && !document.hidden) {
        video.play().catch(() => undefined);
      }
    }, START_DELAY);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      hlsRef.current?.destroy();
      hlsRef.current = null;
      video.removeAttribute('src');
      video.load();
    };
  }, [mp4, hls, hasTrailer]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !armedRef.current) return;
    if (atTop && !document.hidden) video.play().catch(() => undefined);
    else video.pause();
  }, [atTop]);

  useEffect(() => {
    const onVisibility = () => {
      const video = videoRef.current;
      if (!video || !armedRef.current) return;
      if (document.hidden) video.pause();
      else if (window.scrollY < TOP_THRESHOLD) video.play().catch(() => undefined);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  if (isLoading || !item) {
    return (
      <section className="hero">
        <div className="skeleton absolute inset-0 !rounded-none" />
        <div className="hero-scrim" />
      </section>
    );
  }

  const runtime = item.runtime_minutes
    ? `${Math.floor(item.runtime_minutes / 60)}h${String(item.runtime_minutes % 60).padStart(2, '0')}`
    : null;
  const meta = [
    item.year,
    item.kind === 'series' ? 'Série' : runtime,
    ...(item.genres || []).slice(0, 2),
  ]
    .filter(Boolean)
    .join(' · ');
  const votes = compactVotes(item.vote_count);

  return (
    <section className="hero">
      <div className="hero-media">
        {!imgLoaded && <div className="skeleton absolute inset-0 !rounded-none" />}
        <img
          src={image}
          alt=""
          onLoad={() => setImgLoaded(true)}
          className="absolute inset-0"
          style={{
            objectPosition: isBackdrop ? 'center 30%' : 'center 20%',
            opacity: imgLoaded && !videoOn ? 1 : 0,
            transition: 'opacity .9s cubic-bezier(.4,0,.2,1)',
          }}
          fetchPriority="high"
        />
        {hasTrailer && (
          <video
            ref={videoRef}
            muted={muted}
            playsInline
            loop
            preload="none"
            onPlaying={() => setVideoOn(true)}
            onEnded={() => setVideoOn(false)}
            className="absolute inset-0"
            style={{ opacity: videoOn ? 1 : 0, transition: 'opacity .9s cubic-bezier(.4,0,.2,1)' }}
            aria-hidden
          />
        )}
      </div>
      <div className="hero-scrim" />

      <div className="hero-body">
        {typeof item.rank === 'number' && item.rank > 0 && item.rank <= 10 && (
          <RankBadge rank={item.rank} kind={item.kind} />
        )}

        <h1 className="hero-title animate-fade-in-up">{item.title}</h1>

        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--fs-meta)] text-muted-foreground animate-fade-in-up stagger-1">
          {item.rating != null && (
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--gold-bright)]">
              <ImdbIcon className="h-[14px] w-auto" />
              {item.rating.toFixed(1)}
              {votes && <span className="font-normal text-white/45">({votes} votes)</span>}
            </span>
          )}
          {meta && <span>{meta}</span>}
          {item.certifications?.[0] && (
            <span className="rounded border border-white/25 px-1.5 text-[11px] leading-[1.6] text-white/70">
              {item.certifications[0].split(':')[1]}
            </span>
          )}
        </div>

        {item.synopsis && <p className="hero-synopsis mt-3 animate-fade-in-up stagger-2">{item.synopsis}</p>}

        <div className="mt-5 flex flex-wrap items-center gap-2.5 animate-fade-in-up stagger-3">
          <Link to={titleHref(item.id)} state={{ preview: item, autoplay: true }} className="glass-button-primary">
            <Play className="h-4 w-4 fill-current" />
            Lecture
          </Link>
          <Link to={titleHref(item.id)} state={{ preview: item }} className="glass-button">
            <Info className="h-4 w-4" />
            Plus d'infos
          </Link>
        </div>
      </div>

      {videoOn && (
        <button
          onClick={() => setMuted((m) => !m)}
          className="glass-icon absolute z-20 animate-fade-in"
          style={{ right: 'var(--page-x)', bottom: 'clamp(44px, 5.5vh, 86px)' }}
          aria-label={muted ? 'Activer le son' : 'Couper le son'}
        >
          {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
        </button>
      )}
    </section>
  );
}
