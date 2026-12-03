import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Play } from 'lucide-react';
import ImdbIcon from '@/components/ui/imdb-icon';
import { posterFor, titleHref, type TitleCard as Card } from '@/lib/catalog';

interface TitleCardProps {
  item: Card;
  className?: string;
  /** Appelé au clic (avant la navigation) : sert à enregistrer le titre dans les recherches récentes. */
  onOpen?: (item: Card) => void;
}

/**
 * Affiche 2:3. La note IMDb reste visible en permanence (une cover muette
 * paraît morte). Au survol souris, la carte pivote et révèle le synopsis.
 * Sur écran tactile il n'y a pas de survol : un appui ouvre directement la fiche.
 */
export default function TitleCard({ item, className = '', onOpen }: TitleCardProps) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  const src = failed ? '/placeholder.svg' : posterFor(item.poster, 'card');
  const thumb = posterFor(item.poster, 'thumb');
  const runtime = item.runtime_minutes
    ? `${Math.floor(item.runtime_minutes / 60)}h${String(item.runtime_minutes % 60).padStart(2, '0')}`
    : null;
  const meta = [item.year, item.kind === 'series' ? 'Série' : runtime].filter(Boolean).join(' · ');

  return (
    <Link
      to={titleHref(item.id)}
      state={{ preview: item }}
      className={`media-card ${className}`}
      onClick={onOpen ? () => onOpen(item) : undefined}
    >
      <div className="media-card-image-wrapper flip">
        <div className="flip-inner">
          <div className="flip-face">
            {!loaded && !failed && <div className="skeleton absolute inset-0 !rounded-none" />}
            <img
              src={src}
              srcSet={failed ? undefined : `${thumb} 300w, ${src} 780w`}
              sizes="(max-width: 600px) 26vw, (max-width: 1280px) 15vw, 190px"
              alt={item.title}
              className={`media-card-image ${loaded ? 'opacity-100' : 'opacity-0'}`}
              loading="lazy"
              decoding="async"
              onLoad={() => setLoaded(true)}
              onError={() => setFailed(true)}
            />

            {typeof item.rating === 'number' && item.rating > 0 && (
              <span className="card-rating">
                <ImdbIcon className="h-2.5 w-2.5" />
                {item.rating.toFixed(1)}
              </span>
            )}
          </div>

          <div className="flip-face flip-back">
            <h4 className="line-clamp-2 text-[13px] font-semibold leading-tight">{item.title}</h4>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-white/55">
              {typeof item.rating === 'number' && item.rating > 0 && (
                <span className="inline-flex items-center gap-1 font-semibold text-[var(--gold-bright)]">
                  <ImdbIcon className="h-2.5 w-2.5" />
                  {item.rating.toFixed(1)}
                </span>
              )}
              {meta && <span>{meta}</span>}
            </div>

            {item.genres && item.genres.length > 0 && (
              <p className="line-clamp-1 text-[10px] text-[var(--gold-solid)]/80">
                {item.genres.slice(0, 3).join(' · ')}
              </p>
            )}

            {item.synopsis && <p className="flip-synopsis">{item.synopsis}</p>}

            <span className="mt-auto inline-flex items-center justify-center gap-1.5 rounded-full border border-[rgba(210,174,109,.45)] bg-[rgba(210,174,109,.16)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--gold-bright)]">
              <Play className="h-3 w-3 fill-current" />
              Voir la fiche
            </span>
          </div>
        </div>
      </div>

      <div className="media-card-info">
        <h3 className="media-card-title">{item.title}</h3>
      </div>
    </Link>
  );
}
