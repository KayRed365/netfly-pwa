import { useState } from 'react';
import { Play } from 'lucide-react';
import { type WatchingItem } from '@/lib/api';

interface ContinueWatchingCardProps {
  item: WatchingItem;
  onPlay: (item: WatchingItem) => void;
}

function remaining(item: WatchingItem): string | null {
  if (!item.currentTime || !item.duration) return null;
  const min = Math.max(0, Math.round((item.duration - item.currentTime) / 60));
  if (min >= 60) return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} restantes`;
  return `${min} min restantes`;
}

/**
 * Carte « Continuer à regarder » façon « À suivre » d'Apple TV : 16:9, infos
 * sous l'image, barre de progression fine. Le nombre de cartes par rangée
 * (.row-wide) la garde plus basse qu'une affiche de la rangée suivante.
 */
export default function ContinueWatchingCard({ item, onPlay }: ContinueWatchingCardProps) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const left = remaining(item);
  const meta = [item.episodeInfo, left].filter(Boolean).join(' · ') ||
    (item.type === 'series' ? 'Série' : 'Film');

  return (
    <button type="button" onClick={() => onPlay(item)} className="media-card text-left">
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

        <div className="media-card-overlay">
          <span className="glass-icon !h-10 !w-10">
            <Play className="h-4 w-4 translate-x-[1px] fill-current" />
          </span>
        </div>

        <div className="absolute inset-x-0 bottom-0">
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
    </button>
  );
}
