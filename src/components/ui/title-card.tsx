import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Play } from 'lucide-react';
import ImdbIcon from '@/components/ui/imdb-icon';
import { posterFor, titleHref, type TitleCard as Card } from '@/lib/catalog';

interface TitleCardProps {
  item: Card;
  className?: string;
}

/** Vignette de catalogue. Lien interne opaque, aucune info externe dans l'URL. */
export default function TitleCard({ item, className = '' }: TitleCardProps) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  const src = failed ? '/placeholder.svg' : posterFor(item.poster, 'card');
  const thumb = posterFor(item.poster, 'thumb');

  return (
    <Link
      to={titleHref(item.id)}
      state={{ preview: item }}
      className={`media-card group ${className}`}
    >
      <div className="media-card-image-wrapper">
        {!loaded && !failed && <div className="skeleton absolute inset-0" />}
        <img
          src={src}
          srcSet={failed ? undefined : `${thumb} 300w, ${src} 780w`}
          sizes="(max-width: 640px) 45vw, 200px"
          alt={item.title}
          className={`media-card-image ${loaded ? 'opacity-100' : 'opacity-0'}`}
          loading="lazy"
          decoding="async"
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
        />

        <div className="media-card-badges">
          {typeof item.rating === 'number' && item.rating > 0 && (
            <span className="glass-badge text-[10px] flex items-center gap-1">
              <ImdbIcon className="h-3 w-3 text-primary" />
              {item.rating.toFixed(1)}
            </span>
          )}
        </div>

        <div className="media-card-overlay">
          <span className="glass-button-primary !rounded-full !p-4">
            <Play className="h-6 w-6 fill-current" />
          </span>
        </div>
      </div>

      <div className="media-card-info">
        <h3 className="line-clamp-2 text-sm font-semibold">{item.title}</h3>
        <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
          {item.year && <span>{item.year}</span>}
          <span>{item.kind === 'series' ? 'Série' : 'Film'}</span>
        </div>
      </div>
    </Link>
  );
}
