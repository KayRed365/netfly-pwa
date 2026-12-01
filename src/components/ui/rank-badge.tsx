import FlameIcon from '@/components/ui/flame-icon';

interface RankBadgeProps {
  rank: number;
  kind: 'movie' | 'series';
  className?: string;
}

/**
 * Ligne doree du hero : « N° 3 des films du moment ».
 * Le N° 1 recoit la flamme : c'est le titre le plus chaud du jour.
 */
export default function RankBadge({ rank, kind, className = '' }: RankBadgeProps) {
  const label = kind === 'series' ? 'des séries du moment' : 'des films du moment';
  return (
    <div className={`rank-badge ${className}`}>
      {rank === 1 ? <FlameIcon className="h-[1.1em] w-[1.1em]" /> : <span className="rank-chip">TOP</span>}
      <span className="rank-number">N°&nbsp;{rank}</span>
      <span className="rank-label">{label}</span>
    </div>
  );
}
