import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Play, Info } from 'lucide-react';
import ImdbIcon from '@/components/ui/imdb-icon';
import { posterFor, titleHref, type TitleDetails } from '@/lib/catalog';

interface HeroSectionProps {
  item: TitleDetails | null;
  isLoading?: boolean;
}

/**
 * Hero d'accueil alimenté par le classement IMDb du moment.
 * Image en 1920 px (backdrop) ou affiche 1280 px : plus de cover floue.
 * Plus aucun compteur de likes.
 */
export default function HeroSection({ item, isLoading }: HeroSectionProps) {
  const [imageLoaded, setImageLoaded] = useState(false);

  const image = item
    ? item.backdrops?.[0] || posterFor(item.poster, 'full')
    : '';

  useEffect(() => {
    setImageLoaded(false);
  }, [image]);

  if (isLoading || !item) {
    return (
      <section className="hero-section">
        <div className="skeleton absolute inset-0" />
        <div className="hero-gradient" />
        <div className="hero-content min-h-[60vh] animate-pulse">
          <div className="mb-4 h-8 w-48 rounded-lg bg-muted" />
          <div className="mb-4 h-12 w-96 max-w-full rounded-lg bg-muted" />
          <div className="mb-6 h-24 w-full max-w-xl rounded-lg bg-muted" />
          <div className="flex gap-4">
            <div className="h-12 w-32 rounded-full bg-muted" />
            <div className="h-12 w-32 rounded-full bg-muted" />
          </div>
        </div>
      </section>
    );
  }

  const href = titleHref(item.id);
  const isBackdrop = !!item.backdrops?.[0];

  return (
    <section className="hero-section">
      <div className="hero-backdrop">
        {!imageLoaded && <div className="skeleton absolute inset-0" />}
        <img
          src={image}
          alt={item.title}
          decoding="async"
          fetchPriority="high"
          style={{ objectFit: 'cover', objectPosition: isBackdrop ? 'center' : 'center 20%' }}
          className={`transition-opacity duration-700 ${imageLoaded ? 'opacity-100' : 'opacity-0'}`}
          onLoad={() => setImageLoaded(true)}
        />
      </div>

      <div className="hero-gradient" />

      <div className="hero-content min-h-[70vh] pt-32">
        {typeof item.rank === 'number' && item.rank <= 10 && (
          <span className="glass-badge mb-4 inline-block animate-fade-in-up">
            N°{item.rank} {item.kind === 'series' ? 'des séries' : 'des films'} du moment
          </span>
        )}

        <h1 className="mb-4 text-4xl font-bold leading-tight tracking-tight md:text-6xl animate-fade-in-up stagger-1">
          {item.title}
        </h1>

        <div className="mb-4 flex flex-wrap items-center gap-3 text-sm animate-fade-in-up stagger-2">
          {typeof item.rating === 'number' && item.rating > 0 && (
            <span className="glass-badge flex items-center gap-1.5">
              <ImdbIcon className="h-3.5 w-3.5 text-primary" />
              {item.rating.toFixed(1)}
            </span>
          )}
          {item.year && <span className="glass-badge">{item.year}</span>}
          {item.runtime_minutes ? (
            <span className="glass-badge">
              {Math.floor(item.runtime_minutes / 60)}h{String(item.runtime_minutes % 60).padStart(2, '0')}
            </span>
          ) : null}
          {item.genres?.slice(0, 3).map((genre) => (
            <span key={genre} className="glass-badge">{genre}</span>
          ))}
        </div>

        {item.synopsis && (
          <p className="mb-8 line-clamp-3 max-w-xl text-lg text-muted-foreground animate-fade-in-up stagger-3">
            {item.synopsis}
          </p>
        )}

        <div className="flex flex-wrap gap-4 animate-fade-in-up stagger-4">
          <Link to={href} state={{ preview: item, autoplay: true }} className="glass-button-primary !px-8 !py-4 text-lg">
            <Play className="h-5 w-5 fill-current" />
            Regarder
          </Link>
          <Link to={href} state={{ preview: item }} className="glass-button !px-8 !py-4 text-lg">
            <Info className="h-5 w-5" />
            Plus d'infos
          </Link>
        </div>
      </div>
    </section>
  );
}
