import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Film, Tv, Star, Flame, Sparkles } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import TitleCard from '@/components/ui/title-card';
import { MediaCardSkeleton } from '@/components/ui/custom-skeleton';
import {
  getChart,
  getKidsRow,
  KIDS_ROWS,
  type ChartName,
  type KidsChartName,
  type TitleCard as Card,
} from '@/lib/catalog';
import { readActive } from '@/lib/profiles';

/**
 * Explorateur : 100 % IMDb.
 *
 * Avant, cette page appelait getTopMovies/getTopSeries, c'est-à-dire le "top"
 * de French-Stream. Le classement dépendait donc d'un site scrapé, de ses choix
 * éditoriaux et de son domaine du moment. On part maintenant des classements
 * IMDb : populaires et mieux notés, films et séries.
 *
 * Profil Enfant : la page n'affiche QUE les onglets Jeunesse (Animation, Pixar,
 * Cartoons). Ces rangées sont filtrées côté API (modules/kids_gate.py), donc
 * aucun titre adulte ne descend jusqu'à l'écran. Les classements généraux
 * (populaires, mieux notés) sont masqués pour un profil Enfant car ils peuvent
 * contenir des films 16+/18+.
 */

type TabId = ChartName | KidsChartName;

const ADULT_TABS: { id: ChartName; label: string; icon: typeof Film }[] = [
  { id: 'popular_movies', label: 'Films populaires', icon: Flame },
  { id: 'popular_series', label: 'Séries populaires', icon: Tv },
  { id: 'top_movies', label: 'Films les mieux notés', icon: Star },
  { id: 'top_series', label: 'Séries les mieux notées', icon: Film },
];

const KIDS_TABS: { id: KidsChartName; label: string; icon: typeof Film }[] =
  KIDS_ROWS.map((r) => ({ id: r.name, label: r.label, icon: Sparkles }));

export default function Browse() {
  const isKid = !!readActive()?.is_kid;
  const tabs = isKid ? KIDS_TABS : ADULT_TABS;
  const fallback: TabId = isKid ? 'kids_animation' : 'popular_movies';

  const [searchParams, setSearchParams] = useSearchParams();
  const initial = (searchParams.get('chart') as TabId) || fallback;
  const [chart, setChart] = useState<TabId>(
    tabs.some((t) => t.id === initial) ? initial : fallback
  );
  const [items, setItems] = useState<Card[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (name: TabId) => {
    setIsLoading(true);
    setError(null);
    try {
      // Les rangées Jeunesse passent par getKidsRow (filtrage API garanti) ;
      // les classements généraux par getChart (qui filtre aussi en profil Enfant).
      const isKidsRow = KIDS_ROWS.some((r) => r.name === name);
      const data = isKidsRow
        ? await getKidsRow(name as KidsChartName, 50)
        : await getChart(name as ChartName, 50);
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

  const select = (name: TabId) => {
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
            {isKid ? 'Rien que des dessins animés, choisis pour toi.' : 'Classements IMDb, mis à jour chaque jour.'}
          </p>
        </div>

        <div className="page-x mb-6 flex flex-wrap gap-2">
          {tabs.map((tab) => (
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
