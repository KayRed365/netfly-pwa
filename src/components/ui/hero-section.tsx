import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Play, Info, Volume2, VolumeX } from 'lucide-react';
import Hls from 'hls.js';
import ImdbIcon from '@/components/ui/imdb-icon';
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

/**
 * Hero d'accueil façon Netflix.
 *
 * Lecture de l'aperçu :
 * 1. MP4 en premier : un <video src> ne demande pas de CORS, contrairement à
 *    hls.js qui charge en XHR. C'était la cause la plus probable d'un aperçu
 *    qui ne démarrait jamais.
 * 2. HLS natif (Safari, iOS) ensuite.
 * 3. hls.js en dernier recours.
 *
 * L'image reste visible tant que la vidéo n'a pas produit d'image ('playing'),
 * puis fondu enchaîné. Pause dès qu'on quitte le haut de page ou l'onglet,
 * reprise quand on y revient. Rien ne passe par nos serveurs.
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

  // Suivi du haut de page.
  useEffect(() => {
    const onScroll = () => setAtTop(window.scrollY < TOP_THRESHOLD);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Branchement de la source, une seule fois par titre.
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

  // Pause / reprise selon la position et la visibilité de l'onglet.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !armedRef.current) return;
    if (atTop && !document.hidden) {
      video.play().catch(() => undefined);
    } else {
      video.pause();
    }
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

  const meta = [
    item.year,
    item.kind === 'series' ? 'Série' : null,
    ...(item.genres || []).slice(0, 2),
  ]
    .filter(Boolean)
    .join(' · ');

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
            opacity: imgLoaded && !videoOn ? 1 : videoOn ? 0 : 0,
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
            onPause={() => undefined}
            onEnded={() => setVideoOn(false)}
            className="absolute inset-0"
            style={{
              opacity: videoOn ? 1 : 0,
              transition: 'opacity .9s cubic-bezier(.4,0,.2,1)',
            }}
            aria-hidden
          />
        )}
      </div>
      <div className="hero-scrim" />

      <div className="hero-body">
        <h1 className="hero-title animate-fade-in-up">{item.title}</h1>

        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--fs-meta)] text-muted-foreground animate-fade-in-up stagger-1">
          {item.rating != null && (
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--gold-bright)]">
              <ImdbIcon className="h-[14px] w-auto" />
              {item.rating.toFixed(1)}
            </span>
          )}
          {meta && <span>{meta}</span>}
        </div>

        {item.synopsis && (
          <p className="hero-synopsis mt-3 animate-fade-in-up stagger-2">{item.synopsis}</p>
        )}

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
