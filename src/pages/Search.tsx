import { useState, useEffect, useCallback } from 'react';
import { Search as SearchIcon, X, Clock, TrendingUp, Film, Tv, Flame } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import TitleCard from '@/components/ui/title-card';
import { MediaCardSkeleton } from '@/components/ui/custom-skeleton';
import { getSearchHistory, saveSearchHistory, clearSearchHistory } from '@/lib/api';
import { searchTitles, getTrending, type TitleCard as Card } from '@/lib/catalog';

type TabType = 'all' | 'movies' | 'series';

/**
 * Recherche unifiée : une carte par œuvre.
 *
 * Avant, la même série pouvait apparaître plusieurs fois, une par site scrapé.
 * Désormais la recherche interroge IMDb : chaque résultat est une œuvre unique,
 * et les sources sont rattachées à sa fiche.
 */
export default function Search() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Card[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<TabType>('all');
  const [searchHistory, setSearchHistory] = useState<string[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [trending, setTrending] = useState<Card[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSearchHistory(getSearchHistory());
    getTrending('series', 15)
      .then((data) => setTrending(data.items))
      .catch(() => setTrending([]));
  }, []);

  const performSearch = useCallback(async (searchQuery: string, saveToHistory = false) => {
    if (searchQuery.length < 2) {
      setResults([]);
      setHasSearched(false);
      return;
    }

    setIsLoading(true);
    setHasSearched(true);
    setError(null);

    try {
      const data = await searchTitles(searchQuery);
      setResults(data.items);
      if (saveToHistory) {
        saveSearchHistory(searchQuery);
        setSearchHistory(getSearchHistory());
      }
    } catch {
      setResults([]);
      setError('La recherche est momentanément indisponible.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const timeoutId = setTimeout(() => {
      if (query.trim()) performSearch(query.trim());
    }, 300);
    return () => clearTimeout(timeoutId);
  }, [query, performSearch]);

  const movies = results.filter((item) => item.kind === 'movie');
  const series = results.filter((item) => item.kind === 'series');
  const displayed = activeTab === 'movies' ? movies : activeTab === 'series' ? series : results;

  const tabs = [
    { id: 'all', label: 'Tout', count: results.length },
    { id: 'movies', label: 'Films', count: movies.length, icon: Film },
    { id: 'series', label: 'S\u00E9ries', count: series.length, icon: Tv },
  ];

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      <div className="container mx-auto px-4 pb-16 pt-24 md:px-8">
        <div className="mx-auto max-w-2xl">
          <div className="search-input mb-8">
            <button
              onClick={() => query.trim() && performSearch(query.trim(), true)}
              className="rounded-full p-1 transition-colors hover:bg-glass-hover"
              aria-label="Rechercher"
            >
              <SearchIcon className="h-5 w-5 text-muted-foreground" />
            </button>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && query.trim()) performSearch(query.trim(), true);
              }}
              placeholder={'Rechercher un film, une s\u00E9rie...'}
              className="text-lg"
              autoFocus
            />
            {query && (
              <button onClick={() => setQuery('')} className="rounded-full p-1 transition-colors hover:bg-glass-hover">
                <X className="h-5 w-5" />
              </button>
            )}
          </div>
        </div>

        {!query && !hasSearched && (
          <div className="mx-auto max-w-2xl">
            {searchHistory.length > 0 && (
              <div className="mb-8">
                <div className="mb-4 flex items-center justify-between">
                  <h3 className="flex items-center gap-2 text-lg font-semibold">
                    <Clock className="h-5 w-5" />
                    Recherches r&eacute;centes
                  </h3>
                  <button
                    onClick={() => {
                      clearSearchHistory();
                      setSearchHistory([]);
                    }}
                    className="text-sm text-muted-foreground hover:text-foreground"
                  >
                    Effacer
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {searchHistory.map((term) => (
                    <button key={term} onClick={() => setQuery(term)} className="glass-button !px-4 !py-2 text-sm">
                      {term}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <h3 className="mb-4 flex items-center gap-2 text-lg font-semibold">
                <TrendingUp className="h-5 w-5" />
                Tendances
              </h3>
              <div className="flex flex-wrap gap-2">
                {trending.map((item, index) => (
                  <button
                    key={item.id}
                    onClick={() => setQuery(item.title)}
                    className="glass-button flex items-center gap-1.5 !px-4 !py-2 text-sm"
                    style={{ whiteSpace: 'nowrap' }}
                  >
                    {index < 5 && <Flame className="h-3.5 w-3.5 text-primary" />}
                    {item.title}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {(query || hasSearched) && (
          <>
            <div className="tabs-list mb-6 flex justify-center">
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id as TabType)}
                  className={`tab-trigger flex items-center gap-2 ${activeTab === tab.id ? 'active' : ''}`}
                >
                  {tab.icon && <tab.icon className="h-4 w-4" />}
                  {tab.label}
                  <span className="rounded-full bg-glass-hover px-2 py-0.5 text-xs">{tab.count}</span>
                </button>
              ))}
            </div>

            {isLoading ? (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                {Array.from({ length: 12 }).map((_, i) => (
                  <MediaCardSkeleton key={i} />
                ))}
              </div>
            ) : displayed.length > 0 ? (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                {displayed.map((item, index) => (
                  <div
                    key={item.id}
                    className="animate-fade-in-up"
                    style={{ animationDelay: `${(index % 12) * 0.05}s` }}
                  >
                    <TitleCard item={item} />
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-20 text-center">
                <p className="text-lg text-muted-foreground">
                  {error || `Aucun r\u00E9sultat pour "${query}"`}
                </p>
                <p className="mt-2 text-sm text-muted-foreground">Essayez une autre recherche</p>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
