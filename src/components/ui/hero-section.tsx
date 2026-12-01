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
 * Hero d'accueil. Quatre éléments seulement : titre, une ligne de méta,
 * deux lignes de synopsis, deux boutons. Le reste vit dans la fiche.
 */
export default function HeroSection({ item, isLoading }: HeroSectionProps) {
  const [loaded, setLoaded] = useState(false);
  const image = item ? item.backdrops?.[0] || posterFor(item.poster, 'full') : '';
  const isBackdrop = !!item?.backdrops?.[0];

  useEffect(() => setLoaded(false), [image]);

  if (isLoading || !item) {
    return (
      <section className="hero">
        <div className="skeleton absolute inset-0 !rounded-none" />
        <div className="hero-scrim" />
        <div className="hero-body gap-4">
          <div className="h-12 w-80 max-w-full rounded-xl bg-white/5" />
          <div className="h-4 w-48 rounded-full bg-white/5" />
          <div className="h-10 w-full max-w-md rounded-xl bg-white/5" />
          <div className="flex gap-3">
            <div className="h-11 w-32 rounded-full bg-white/5" />
            <div className="h-11 w-32 rounded-full bg-white/5" />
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
          className={`transition-opacity duration-700 ${loaded ? 'opacity-100' : 'opacity-0'}`}
          onLoad={() => setLoaded(true)}
        />
      </div>
      <div className="hero-scrim" />

      <div className="hero-body">
        {typeof item.rank === 'number' && item.rank <= 10 && (
          <span className="mb-3 text-[12px] font-semibold uppercase tracking-[.14em] text-[var(--gold-bright)] animate-fade-in-up">
            N°{item.rank} {item.kind === 'series' ? 'des séries' : 'des films'} du moment
          </span>
        )}

        <h1 className="hero-title animate-fade-in-up stagger-1">{item.title}</h1>

        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--fs-meta)] text-white/75 animate-fade-in-up stagger-2">
          {typeof item.rating === 'number' && item.rating > 0 && (
            <span className="inline-flex items-center gap-1.5 font-semibold text-white">
              <ImdbIcon className="h-3.5 w-3.5 text-[var(--gold-bright)]" />
              {item.rating.toFixed(1)}
            </span>
          )}
          {meta.map((m, i) => (
            <span key={i} className="inline-flex items-center gap-3">
              <span className="h-1 w-1 rounded-full bg-white/35" />
              {m}
            </span>
          ))}
        </div>

        {item.synopsis && <p className="hero-synopsis mt-3 animate-fade-in-up stagger-3">{item.synopsis}</p>}

        <div className="mt-5 flex flex-wrap gap-3 animate-fade-in-up stagger-4">
          <Link to={href} state={{ preview: item, autoplay: true }} className="glass-button-primary" style={{ padding: '12px 24px' }}>
            <Play className="h-4 w-4 fill-current" />
            Regarder
          </Link>
          <Link to={href} state={{ preview: item }} className="glass-button" style={{ padding: '12px 22px' }}>
            <Info className="h-4 w-4" strokeWidth={1.75} />
            Plus d'infos
          </Link>
        </div>
      </div>
    </section>
  );
}
