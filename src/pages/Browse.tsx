import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Film, Tv, Star, Flame } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import TitleCard from '@/components/ui/title-card';
import { MediaCardSkeleton } from '@/components/ui/custom-skeleton';
import { getChart, type ChartName, type TitleCard as Card } from '@/lib/catalog';

/**
 * Explorateur : 100 % IMDb.
 *
 * Avant, cette page appelait getTopMovies/getTopSeries, c'est-à-dire le "top"
 * de French-Stream. Le classement dépendait donc d'un site scrapé, de ses choix
 * éditoriaux et de son domaine du moment. On part maintenant des classements
 * IMDb : populaires et mieux notés, films et séries.
 */

const TABS: { id: ChartName; label: string; icon: typeof Film }[] = [
  { id: 'popular_movies', label: 'Films populaires', icon: Flame },
  { id: 'popular_series', label: 'Séries populaires', icon: Tv },
  { id: 'top_movies', label: 'Films les mieux notés', icon: Star },
  { id: 'top_series', label: 'Séries les mieux notées', icon: Film },
];

export default function Browse() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initial = (searchParams.get('chart') as ChartName) || 'popular_movies';
  const [chart, setChart] = useState<ChartName>(
    TABS.some((t) => t.id === initial) ? initial : 'popular_movies'
  );
  const [items, setItems] = useState<Card[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (name: ChartName) => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await getChart(name, 50);
      setItems(data.items || []);
    } catch {
      setItems([]);
      setError('Catalogue momentanément indisponible.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    load(chart);
  }, [chart, load]);

  const select = (name: ChartName) => {
    setChart(name);
    setSearchParams({ chart: name });
  };

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      <div className="pad-safe-top pb-16">
        <div className="page-x mb-6 pt-6">
          <h1 className="hero-title !text-[clamp(24px,1.4vw+16px,38px)]">Explorer</h1>
          <p className="mt-1 text-muted-foreground">
            Classements IMDb, mis à jour chaque jour.
          </p>
        </div>

        <div className="page-x mb-6 flex flex-wrap gap-2">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              onClick={() => select(tab.id)}
              className={`filter-button ${chart === tab.id ? 'active' : ''}`}
            >
              <tab.icon className="h-4 w-4" />
              {tab.label}
            </button>
          ))}
        </div>

        <div className="grid-fluid">
          {items.map((item, index) => (
            <div
              key={item.id}
              className="animate-fade-in-up"
              style={{ animationDelay: `${(index % 12) * 0.04}s` }}
            >
              <TitleCard item={item} />
            </div>
          ))}

          {isLoading &&
            Array.from({ length: 18 }).map((_, i) => <MediaCardSkeleton key={`sk-${i}`} />)}
        </div>

        {!isLoading && items.length === 0 && (
          <div className="page-x py-20 text-center text-muted-foreground">
            {error || 'Aucun contenu trouvé'}
          </div>
        )}
      </div>
    </div>
  );
}
