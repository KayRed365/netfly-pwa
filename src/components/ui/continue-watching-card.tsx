import { useState } from 'react';
import { Play, Clock } from 'lucide-react';
import { type WatchingItem } from '@/lib/api';

interface ContinueWatchingCardProps {
  item: WatchingItem;
  onPlay: (item: WatchingItem) => void;
}

export default function ContinueWatchingCard({ item, onPlay }: ContinueWatchingCardProps) {
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageError, setImageError] = useState(false);

  const handleClick = () => {
    onPlay(item);
  };

  // Format remaining time if available
  const getRemainingTime = () => {
    if (item.currentTime && item.duration) {
      const remaining = item.duration - item.currentTime;
      const minutes = Math.floor(remaining / 60);
      if (minutes > 60) {
        const hours = Math.floor(minutes / 60);
        const mins = minutes % 60;
        return `${hours}h ${mins}min restant`;
      }
      return `${minutes} min restant`;
    }
    return null;
  };

  const remainingTime = getRemainingTime();

  return (
    <div 
      className="media-card group cursor-pointer"
      onClick={handleClick}
    >
      <div className="media-card-image-wrapper">
        {/* Skeleton */}
        {!imageLoaded && !imageError && <div className="skeleton absolute inset-0" />}

        {/* Image */}
        <img
          src={imageError ? '/placeholder.svg' : item.cover}
          alt={item.title}
          className={`media-card-image ${imageLoaded ? 'opacity-100' : 'opacity-0'}`}
          loading="lazy"
          onLoad={() => setImageLoaded(true)}
          onError={() => setImageError(true)}
        />

        {/* Progress overlay on image */}
        <div className="absolute bottom-0 left-0 right-0 p-2 bg-gradient-to-t from-black/90 to-transparent">
          <div className="flex items-center gap-2">
            <div className="progress-bar flex-1 h-1.5">
              <div
                className="progress-bar-fill"
                style={{ width: `${item.progress}%` }}
              />
            </div>
            <span className="text-[10px] font-bold text-primary">
              {item.progress}%
            </span>
          </div>
          {remainingTime && (
            <div className="flex items-center gap-1 mt-1 text-[9px] text-white/70">
              <Clock className="h-3 w-3" />
              {remainingTime}
            </div>
          )}
        </div>

        {/* Episode info badge */}
        {item.episodeInfo && (
          <div className="absolute top-2 right-2">
            <span className="glass-badge text-[9px]">{item.episodeInfo}</span>
          </div>
        )}

        {/* Hover Overlay with Play */}
        <div className="media-card-overlay">
          <button className="glass-button-primary !rounded-full !p-4">
            <Play className="h-6 w-6 fill-current" />
          </button>
        </div>
      </div>

      {/* Info */}
      <div className="media-card-info">
        <h3 className="line-clamp-2 text-sm font-semibold">{item.title}</h3>
        <div className="mt-1 text-xs text-muted-foreground">
          {item.type === 'series' ? 'Série' : 'Film'}
        </div>
      </div>
    </div>
  );
}
