import { cn } from '@/lib/utils';

interface SkeletonProps {
  className?: string;
}

export function Skeleton({ className }: SkeletonProps) {
  return <div className={cn('skeleton', className)} />;
}

export function MediaCardSkeleton() {
  return (
    <div className="glass-card">
      <div className="aspect-[2/3] rounded-t-2xl">
        <Skeleton className="h-full w-full rounded-t-2xl" />
      </div>
      <div className="p-4">
        <Skeleton className="mb-2 h-4 w-3/4" />
        <Skeleton className="h-3 w-1/2" />
      </div>
    </div>
  );
}

export function ChannelCardSkeleton() {
  return (
    <div className="glass-card flex flex-col items-center p-6">
      <Skeleton className="mb-4 h-20 w-20 rounded-2xl" />
      <Skeleton className="mb-3 h-6 w-16 rounded-lg" />
      <Skeleton className="mb-2 h-4 w-24" />
      <Skeleton className="h-3 w-16" />
    </div>
  );
}

export function HeroSkeleton() {
  return (
    <section className="hero-section">
      <Skeleton className="absolute inset-0" />
      <div className="hero-gradient" />
      <div className="hero-content min-h-[60vh]">
        <Skeleton className="mb-4 h-8 w-20 rounded-lg" />
        <Skeleton className="mb-4 h-16 w-96 rounded-xl" />
        <Skeleton className="mb-6 h-24 w-full max-w-xl rounded-xl" />
        <div className="flex gap-4">
          <Skeleton className="h-14 w-36 rounded-xl" />
          <Skeleton className="h-14 w-36 rounded-xl" />
        </div>
      </div>
    </section>
  );
}
