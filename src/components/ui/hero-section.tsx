import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Play, Info, Volume2, VolumeX } from 'lucide-react';
import Hls from 'hls.js';
import ImdbIcon from '@/components/ui/imdb-icon';
import { posterFor, titleHref, type TitleDetails } from '@/lib/catalog';

interface HeroSectionProps {
  item: TitleDetails | null;
  isLoading?: boolean;
}

/**
 * Hero d'accueil. Quatre éléments : titre, une ligne de méta, deux lignes de
 * synopsis, deux boutons.
 *
 * Aperçu vidéo façon Netflix : la bande-annonce démarre en sourdine après un
 * court délai, uniquement quand l'utilisateur est en haut de page et que
 * l'onglet est visible. Le flux vient directement d'IMDb : aucun octet de vidéo
 * ne passe par nos serveurs.
 */
export default function HeroSection({ item, isLoading }: HeroSectionProps) {
  const [loaded, setLoaded] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const videoRef = useRef<HTMLVideoElement>(null);

  const image = item ? item.backdrops?.[0] || posterFor(item.poster, 'full') : '';
  const isBackdrop = !!item?.backdrops?.[0];
  const hls = item?.trailer?.hls || null;
  const mp4 = item?.trailer?.mp4 || null;

  useEffect(() => setLoaded(false), [image]);

  useEffect(() => {
    setPlaying(false);
    if (!hls && !mp4) return;

    // Connexion lente ou économie de données : on reste sur l'image fixe.
    const connection = (navigator as unknown as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (connection?.saveData || (connection?.effectiveType && /2g/.test(connection.effectiveType))) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    let instance: Hls | null = null;
    let disposed = false;

    const timer = window.setTimeout(() => {
      if (disposed || window.scrollY > 80 || document.hidden) return;
      const video = videoRef.current;
      if (!video) return;

      if (hls && Hls.isSupported()) {
        instance = new Hls({ capLevelToPlayerSize: true, maxBufferLength: 20 });
        instance.loadSource(hls);
        instance.attachMedia(video);
      } else if (hls && video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = hls;
      } else if (mp4) {
        video.src = mp4;
      } else {
        return;
      }

      video.play().then(() => !disposed && setPlaying(true)).catch(() => undefined);
    }, 2600);

    const stopIfAway = () => {
      const video = videoRef.current;
      if (!video) return;
      if (window.scrollY > 160 || document.hidden) {
        video.pause();
      } else if (playing && video.paused) {
        video.play().catch(() => undefined);
      }
    };

    window.addEventListener('scroll', stopIfAway, { passive: true });
    document.addEventListener('visibilitychange', stopIfAway);

    return () => {
      disposed = true;
      window.clearTimeout(timer);
      window.removeEventListener('scroll', stopIfAway);
      document.removeEventListener('visibilitychange', stopIfAway);
      instance?.destroy();
      const video = videoRef.current;
      if (video) {
        video.pause();
        video.removeAttribute('src');
        video.load();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hls, mp4]);

  if (isLoading || !item) {
    return (
      <section className="hero">
        <div className="skeleton absolute inset-0 !rounded-none" />
        <div className="hero-scrim" />
        <div className="hero-body gap-4">
          <div className="h-10 w-72 max-w-full rounded-xl bg-white/5" />
          <div className="h-4 w-44 rounded-full bg-white/5" />
          <div className="h-9 w-full max-w-md rounded-xl bg-white/5" />
          <div className="flex gap-3">
            <div className="h-10 w-32 rounded-full bg-white/5" />
            <div className="h-10 w-32 rounded-full bg-white/5" />
          </div>
        </div>
      </section>
    );
  }

  const href = titleHref(item.id);
  const runtime = item.runtime_minutes
    ? `${Math.floor(item.runtime_minutes / 60)} h ${String(item.runtime_minutes % 60).padStart(2, '0')}`
    : null;
  const meta = [
    item.year,
    item.kind === 'series' ? 'Série' : runtime,
    item.genres?.slice(0, 2).join(' · '),
  ].filter(Boolean);

  return (
    <section className="hero">
      <div className="hero-media">
        <img
          src={image}
          alt=""
          decoding="async"
          fetchPriority="high"
          style={{ objectPosition: isBackdrop ? 'center 30%' : 'center 18%' }}
          className={`transition-opacity duration-700 ${loaded && !playing ? 'opacity-100' : playing ? 'opacity-0' : 'opacity-0'}`}
          onLoad={() => setLoaded(true)}
        />
        {(hls || mp4) && (
          <video
            ref={videoRef}
            muted={muted}
            loop
            playsInline
            preload="none"
            aria-hidden="true"
            className={`absolute inset-0 transition-opacity duration-1000 ${playing ? 'opacity-100' : 'opacity-0'}`}
            style={{ objectPosition: 'center 30%' }}
          />
        )}
      </div>
      <div className="hero-scrim" />

      {playing && (
        <button
          onClick={() => setMuted((value) => !value)}
          className="glass-icon absolute bottom-5 right-[var(--page-x)] z-10 !h-10 !w-10"
          aria-label={muted ? 'Activer le son' : 'Couper le son'}
        >
          {muted ? <VolumeX className="h-4 w-4" strokeWidth={1.75} /> : <Volume2 className="h-4 w-4" strokeWidth={1.75} />}
        </button>
      )}

      <div className="hero-body">
        {typeof item.rank === 'number' && item.rank <= 10 && (
          <span className="mb-2.5 text-[11px] font-semibold uppercase tracking-[.14em] text-[var(--gold-bright)] animate-fade-in-up">
            N°{item.rank} {item.kind === 'series' ? 'des séries' : 'des films'} du moment
          </span>
        )}

        <h1 className="hero-title animate-fade-in-up stagger-1">{item.title}</h1>

        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--fs-meta)] text-white/75 animate-fade-in-up stagger-2">
          {typeof item.rating === 'number' && item.rating > 0 && (
            <span className="inline-flex items-center gap-1.5 font-semibold text-white">
              <ImdbIcon className="h-3.5 w-3.5 text-[var(--gold-bright)]" />
              {item.rating.toFixed(1)}
            </span>
          )}
          {meta.map((value, i) => (
            <span key={i} className="inline-flex items-center gap-3">
              <span className="h-1 w-1 rounded-full bg-white/35" />
              {value}
            </span>
          ))}
        </div>

        {item.synopsis && <p className="hero-synopsis mt-2.5 animate-fade-in-up stagger-3">{item.synopsis}</p>}

        <div className="mt-4 flex flex-wrap gap-3 animate-fade-in-up stagger-4">
          <Link to={href} state={{ preview: item, autoplay: true }} className="glass-button-primary" style={{ padding: '11px 22px' }}>
            <Play className="h-4 w-4 fill-current" />
            Regarder
          </Link>
          <Link to={href} state={{ preview: item }} className="glass-button" style={{ padding: '11px 20px' }}>
            <Info className="h-4 w-4" strokeWidth={1.75} />
            Plus d'infos
          </Link>
        </div>
      </div>
    </section>
  );
}
