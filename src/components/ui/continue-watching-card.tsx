import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Play, X, Info, Loader2 } from 'lucide-react';
import { type WatchingItem } from '@/lib/api';

interface ContinueWatchingCardProps {
  item: WatchingItem;
  onPlay: (item: WatchingItem) => void;
  onRemove?: (item: WatchingItem) => void;
  /** Recherche des sources en cours pour cette carte. */
  loading?: boolean;
}

function remaining(item: WatchingItem): string | null {
  if (!item.currentTime || !item.duration) return null;
  const min = Math.max(0, Math.round((item.duration - item.currentTime) / 60));
  if (min >= 60) return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} restantes`;
  return `${min} min restantes`;
}

/**
 * Carte « Continuer à regarder » façon « À suivre » d'Apple TV : 16:9, infos
 * sous l'image, barre de progression fine.
 *
 * Trois actions : lecture (toute l'image), « Détails » (ouvre la fiche sans
 * relancer la lecture) et « Retirer » (enlève l'entrée de l'historique).
 */
export default function ContinueWatchingCard({ item, onPlay, onRemove, loading }: ContinueWatchingCardProps) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const left = remaining(item);
  // Phase 3.1 : une chaîne live affiche le programme en cours (episodeInfo)
  // et le temps restant du programme — jamais « Film » ni « Série ».
  const meta = [item.episodeInfo, left].filter(Boolean).join(' · ') ||
    (item.type === 'live' ? 'Chaîne TV' : item.type === 'series' ? 'Série' : 'Film');
  const detailHref = item.url.startsWith('/') ? item.url : null;

  return (
    <div className="media-card cw-card group relative">
      <div className="media-card-image-wrapper wide">
        {!loaded && !failed && <div className="skeleton absolute inset-0 !rounded-none" />}
        <img
          src={failed || !item.cover ? '/placeholder.svg' : item.cover}
          alt={item.title}
          className={`media-card-image ${loaded ? 'opacity-100' : 'opacity-0'}`}
          style={{ objectPosition: 'center 25%' }}
          loading="lazy"
          decoding="async"
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
        />

        <button
          type="button"
          onClick={() => onPlay(item)}
          disabled={loading}
          className={`media-card-overlay cw-play${loading ? ' !opacity-100' : ''}`}
          aria-label={`Reprendre ${item.title}`}
          aria-busy={loading || undefined}
        >
          <span className="glass-icon !h-10 !w-10">
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Play className="h-4 w-4 translate-x-[1px] fill-current" />
            )}
          </span>
        </button>

        <div className="cw-tools">
          {detailHref && (
            <Link to={detailHref} className="cw-tool" aria-label={`Fiche de ${item.title}`} title="Voir la fiche">
              <Info className="h-3.5 w-3.5" strokeWidth={2} />
            </Link>
          )}
          {onRemove && (
            <button
              type="button"
              className="cw-tool"
              aria-label={`Retirer ${item.title} de l'historique`}
              title="Retirer de la liste"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onRemove(item);
              }}
            >
              <X className="h-3.5 w-3.5" strokeWidth={2.2} />
            </button>
          )}
        </div>

        <div className="absolute inset-x-0 bottom-0 pointer-events-none">
          <div className="progress-bar !rounded-none">
            <div
              className="progress-bar-fill !rounded-none"
              style={{ width: `${Math.min(100, item.progress || 0)}%` }}
            />
          </div>
        </div>
      </div>

      <div className="media-card-info">
        <h3 className="media-card-title">{item.title}</h3>
        <p className="media-card-meta">{meta}</p>
      </div>
    </div>
  );
}
