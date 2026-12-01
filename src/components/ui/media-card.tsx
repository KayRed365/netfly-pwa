import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Play, Info, Star, Plus, Check } from 'lucide-react';
import { toggleFavorite, isFavorite } from '@/lib/api';
import { normalizeRating } from '@/lib/ratings';

interface MediaCardProps {
  type: 'movie' | 'series';
  title: string;
  url: string;
  cover: string;
  rating?: number;
  quality?: string;
  year?: string;
  episodes?: { current: number; total: number };
  className?: string;
}

/** Lien de fiche : les favoris récents stockent déjà une route Netfly (/t/nf_…). */
function buildDetailUrl(type: 'movie' | 'series', url: string, title: string) {
  if (url.startsWith('/t/')) return url;
  return type === 'movie' ? `/movie?url=${encodeURIComponent(url)}` : `/series?name=${encodeURIComponent(title)}`;
}

export default function MediaCard({
  type,
  title,
  url,
  cover,
  rating,
  quality,
  year,
  episodes,
  className = '',
}: MediaCardProps) {
  const [isFav, setIsFav] = useState(isFavorite(url));
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageError, setImageError] = useState(false);

  const normalizedRating = normalizeRating(rating);
  const isCanonical = url.startsWith('/t/');

  const handleFavorite = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const newState = toggleFavorite({ type, url, title, cover });
    setIsFav(newState);
  };

  const detailUrl = buildDetailUrl(type, url, title);

  return (
    <Link
      to={detailUrl}
      state={
        isCanonical
          ? { preview: { title, poster: cover, kind: type } }
          : {
              initialData: {
                title,
                url,
                cover,
                rating,
                quality,
                year,
                episodes,
                description: '',
              },
            }
      }
      className={`media-card group ${className}`}
    >
      <div className="media-card-image-wrapper">
        {!imageLoaded && !imageError && <div className="skeleton absolute inset-0" />}

        <img
          src={imageError ? '/placeholder.svg' : cover}
          alt={title}
          className={`media-card-image ${imageLoaded ? 'opacity-100' : 'opacity-0'}`}
          loading="lazy"
          decoding="async"
          onLoad={() => setImageLoaded(true)}
          onError={() => setImageError(true)}
        />

        <div className="media-card-badges">
          {quality && <span className="glass-badge text-[10px]">{quality}</span>}
          {normalizedRating && (
            <span className="glass-badge text-[10px] flex items-center gap-1">
              <Star className="h-2.5 w-2.5 fill-primary text-primary" />
              {normalizedRating.toFixed(1)}
            </span>
          )}
        </div>

        <div className="media-card-overlay">
          <button className="glass-button-primary !rounded-full !p-4">
            <Play className="h-6 w-6 fill-current" />
          </button>
          <div className="flex gap-2">
            <button
              onClick={handleFavorite}
              className={`glass-button !rounded-full !p-3 ${isFav ? 'bg-primary text-primary-foreground' : ''}`}
            >
              {isFav ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            </button>
            <button className="glass-button !rounded-full !p-3">
              <Info className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      <div className="media-card-info">
        <h3 className="line-clamp-2 text-sm font-semibold">{title}</h3>
        <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
          {year && <span>{year}</span>}
          {episodes && <span>{episodes.current}/{episodes.total} épisodes</span>}
          {type === 'series' && !episodes && <span>Série</span>}
        </div>
      </div>
    </Link>
  );
}
