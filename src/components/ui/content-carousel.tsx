import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface CarouselProps {
  title: React.ReactNode;
  children: React.ReactNode;
  viewAllLink?: string;
  /** Rangée 16:9 (Continuer à regarder, épisodes) : moins de cartes, plus larges. */
  wide?: boolean;
  /** Action secondaire à droite du titre (ex. « Tout effacer »). */
  action?: React.ReactNode;
  className?: string;
}

/**
 * Rangée défilante façon Apple TV : le nombre de cartes visibles est fixé par
 * palier d'écran (voir .row dans index.css), la dernière est coupée par le bord.
 * Les chevrons n'apparaissent qu'avec une souris ; au doigt on fait glisser.
 */
export default function Carousel({ title, children, viewAllLink, wide, action, className = '' }: CarouselProps) {
  const ref = useRef<HTMLDivElement>(null);

  const scroll = (dir: -1 | 1) => {
    const el = ref.current;
    if (!el) return;
    el.scrollBy({ left: dir * el.clientWidth * 0.85, behavior: 'smooth' });
  };

  return (
    <section className={`section group/row ${className}`}>
      <div className="row-head">
        <h2 className="row-title">{title}</h2>
        <div className="flex items-center gap-2">
          {action}
          {viewAllLink && (
            <Link
              to={viewAllLink}
              className="text-[13px] font-medium text-muted-foreground transition-colors hover:text-[var(--gold-bright)]"
            >
              Voir tout
            </Link>
          )}
          <div className="hidden gap-2 opacity-0 transition-opacity duration-200 group-hover/row:opacity-100 [@media(hover:hover)]:flex">
            <button onClick={() => scroll(-1)} className="glass-icon !h-9 !w-9" aria-label="Précédent">
              <ChevronLeft className="h-4 w-4" strokeWidth={1.75} />
            </button>
            <button onClick={() => scroll(1)} className="glass-icon !h-9 !w-9" aria-label="Suivant">
              <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </div>

      {/* padding vertical : laisse la place à l'agrandissement au survol */}
      <div ref={ref} className={`row py-2 ${wide ? 'row-wide' : ''}`}>
        {children}
      </div>
    </section>
  );
}
