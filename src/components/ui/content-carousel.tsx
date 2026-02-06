import { useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface CarouselProps {
  title: string;
  children: React.ReactNode;
  viewAllLink?: string;
}

export default function Carousel({ title, children, viewAllLink }: CarouselProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  const scroll = (direction: 'left' | 'right') => {
    if (!scrollRef.current) return;
    const scrollAmount = scrollRef.current.clientWidth * 0.8;
    scrollRef.current.scrollBy({
      left: direction === 'left' ? -scrollAmount : scrollAmount,
      behavior: 'smooth',
    });
  };

  return (
    <section className="carousel-container py-6">
      {/* Header */}
      <div className="mb-4 flex items-center justify-between px-4 md:px-8">
        <h2 className="text-xl font-bold md:text-2xl">{title}</h2>
        <div className="flex items-center gap-2">
          {viewAllLink && (
            <a
              href={viewAllLink}
              className="text-sm text-muted-foreground hover:text-foreground"
            >
              Voir tout
            </a>
          )}
          <button
            onClick={() => scroll('left')}
            className="glass-button !rounded-full !p-2"
            aria-label="Précédent"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            onClick={() => scroll('right')}
            className="glass-button !rounded-full !p-2"
            aria-label="Suivant"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Scroll Container */}
      <div
        ref={scrollRef}
        className="carousel-scroll px-4 md:px-8"
      >
        {children}
      </div>
    </section>
  );
}
