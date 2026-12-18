import { cn } from '@/lib/utils';

interface SkeletonProps {
  className?: string;
}

export function Skeleton({ className }: SkeletonProps) {
  return <div className={cn('skeleton', className)} />;
}

/**
 * Les squelettes reprennent exactement les dimensions des cartes réelles :
 * sans ça, la mise en page saute quand les images arrivent.
 */
export function MediaCardSkeleton() {
  return (
    <div className="media-card">
      <div className="media-card-image-wrapper">
        <Skeleton className="absolute inset-0 !rounded-none" />
      </div>
      <div className="media-card-info">
        <Skeleton className="h-3.5 w-3/4 rounded-full" />
      </div>
    </div>
  );
}

export function WideCardSkeleton() {
  return (
    <div className="media-card">
      <div className="media-card-image-wrapper wide">
        <Skeleton className="absolute inset-0 !rounded-none" />
      </div>
      <div className="media-card-info">
        <Skeleton className="mb-1.5 h-3.5 w-2/3 rounded-full" />
        <Skeleton className="h-3 w-1/3 rounded-full" />
      </div>
    </div>
  );
}

export function ChannelCardSkeleton() {
  return (
    // is-skeleton : marqueur pour les tests E2E (et l'audit DOM) — un
    // .channel-card.squelette ne doit JAMAIS être compté comme une chaîne
    // réelle (CI 50334993951 : 24 squelettes comptés « 24 chaînes Enfants »).
    <div className="is-skeleton">
      <div className="channel-card !p-0">
        <Skeleton className="absolute inset-0" />
      </div>
      <div className="media-card-info">
        <Skeleton className="h-3.5 w-2/3 rounded-full" />
      </div>
    </div>
  );
}

export function HeroSkeleton() {
  return (
    <section className="hero">
      <Skeleton className="absolute inset-0 !rounded-none" />
      <div className="hero-scrim" />
      <div className="hero-body gap-4">
        <Skeleton className="h-12 w-80 max-w-full rounded-xl" />
        <Skeleton className="h-4 w-48 rounded-full" />
        <Skeleton className="h-10 w-full max-w-md rounded-xl" />
        <div className="flex gap-3">
          <Skeleton className="h-11 w-32 rounded-full" />
          <Skeleton className="h-11 w-32 rounded-full" />
        </div>
      </div>
    </section>
  );
}
