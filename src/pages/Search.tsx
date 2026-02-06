import { useState, useEffect, useCallback } from 'react';
import { Search as SearchIcon, X, Clock, TrendingUp, Film, Tv, Flame } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import MediaCard from '@/components/ui/media-card';
import { MediaCardSkeleton } from '@/components/ui/custom-skeleton';
import {
  searchMovies,
  searchSeries,
  getSearchHistory,
  saveSearchHistory,
  clearSearchHistory,
  getTopSeries,
  type SearchResult,
  type Series,
} from '@/lib/api';

type TabType = 'all' | 'movies' | 'series';

export default function Search() {
  const [query, setQuery] = useState('');
  const [movieResults, setMovieResults] = useState<SearchResult[]>([]);
  const [seriesResults, setSeriesResults] = useState<SearchResult[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<TabType>('all');
  const [searchHistory, setSearchHistory] = useState<string[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [trendingSeries, setTrendingSeries] = useState<Series[]>([]);

  useEffect(() => {
    setSearchHistory(getSearchHistory());
    // Fetch trending series
    getTopSeries(1).then((data) => {
      setTrendingSeries(data.series.slice(0, 15));
    }).catch(console.error);
  }, []);

  const performSearch = useCallback(async (searchQuery: string, saveToHistory = false) => {
    if (searchQuery.length < 2) {
      setMovieResults([]);
      setSeriesResults([]);
      setHasSearched(false);
      return;
    }

    setIsLoading(true);
    setHasSearched(true);

    try {
      const [moviesData, seriesData] = await Promise.all([
        searchMovies(searchQuery),
        searchSeries(searchQuery),
      ]);

      setMovieResults(moviesData.results);
      setSeriesResults(seriesData.results);

      // Only save to history when explicitly requested (Enter key or search icon click)
      if (saveToHistory) {
        saveSearchHistory(searchQuery);
        setSearchHistory(getSearchHistory());
      }
    } catch (error) {
      console.error('Search error:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const timeoutId = setTimeout(() => {
      if (query.trim()) {
        performSearch(query.trim());
      }
    }, 300);

    return () => clearTimeout(timeoutId);
  }, [query, performSearch]);

  const handleHistoryClick = (term: string) => {
    setQuery(term);
  };

  const handleClearHistory = () => {
    clearSearchHistory();
    setSearchHistory([]);
  };

  const allResults = [
    ...movieResults.map((r) => ({ ...r, type: 'movie' as const })),
    ...seriesResults.map((r) => ({ ...r, type: 'series' as const })),
  ].sort((a, b) => {
    // Sort by matches in title first (exact overlap)
    const queryLower = query.toLowerCase();
    const aTitle = a.title.toLowerCase();
    const bTitle = b.title.toLowerCase();

    // Exact startsWith gets priority
    const aStarts = aTitle.startsWith(queryLower);
    const bStarts = bTitle.startsWith(queryLower);
    if (aStarts && !bStarts) return -1;
    if (!aStarts && bStarts) return 1;

    // Then sort by popularity
    const aPop = ((a as any).vote_count || 0) + ((a as any).likes || 0);
    const bPop = ((b as any).vote_count || 0) + ((b as any).likes || 0);
    return bPop - aPop;
  });

  const displayResults =
    activeTab === 'all'
      ? allResults
      : activeTab === 'movies'
        ? movieResults.map((r) => ({ ...r, type: 'movie' as const }))
        : seriesResults.map((r) => ({ ...r, type: 'series' as const }));

  const tabs = [
    { id: 'all', label: 'Tout', count: allResults.length },
    { id: 'movies', label: 'Films', count: movieResults.length, icon: Film },
    { id: 'series', label: 'S\u00E9ries', count: seriesResults.length, icon: Tv },
  ];

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      <div className="container mx-auto px-4 pt-24 pb-16 md:px-8">
        {/* Search Input */}
        <div className="mx-auto max-w-2xl">
          <div className="search-input mb-8">
            <button
              onClick={() => {
                if (query.trim()) {
                  performSearch(query.trim(), true);
                }
              }}
              className="p-1 hover:bg-glass-hover rounded-full transition-colors"
              aria-label="Rechercher"
            >
              <SearchIcon className="h-5 w-5 text-muted-foreground" />
            </button>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && query.trim()) {
                  performSearch(query.trim(), true);
                }
              }}
              placeholder={"Rechercher un film, une s\u00E9rie..."}
              className="text-lg"
              autoFocus
            />
            {query && (
              <button
                onClick={() => setQuery('')}
                className="p-1 hover:bg-glass-hover rounded-full transition-colors"
              >
                <X className="h-5 w-5" />
              </button>
            )}
          </div>
        </div>

        {/* No Query - Show History */}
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
                    onClick={handleClearHistory}
                    className="text-sm text-muted-foreground hover:text-foreground"
                  >
                    Effacer
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {searchHistory.map((term) => (
                    <button
                      key={term}
                      onClick={() => handleHistoryClick(term)}
                      className="glass-button !py-2 !px-4 text-sm"
                    >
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
                {trendingSeries.map((series, index) => (
                  <button
                    key={series.id}
                    onClick={() => handleHistoryClick(series.title)}
                    className="glass-button !py-2 !px-4 text-sm flex items-center gap-1.5"
                    style={{ whiteSpace: 'nowrap' }}
                  >
                    {index < 5 && <Flame className="h-3.5 w-3.5 text-orange-500" />}
                    {series.title}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Results */}
        {(query || hasSearched) && (
          <>
            {/* Tabs */}
            <div className="tabs-list mb-6 justify-center flex">
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id as TabType)}
                  className={`tab-trigger flex items-center gap-2 ${activeTab === tab.id ? 'active' : ''
                    }`}
                >
                  {tab.icon && <tab.icon className="h-4 w-4" />}
                  {tab.label}
                  <span className="rounded-full bg-glass-hover px-2 py-0.5 text-xs">
                    {tab.count}
                  </span>
                </button>
              ))}
            </div>

            {/* Results Grid */}
            {isLoading ? (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                {Array.from({ length: 12 }).map((_, i) => (
                  <MediaCardSkeleton key={i} />
                ))}
              </div>
            ) : displayResults.length > 0 ? (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                {displayResults.map((result, index) => (
                  <div
                    key={`${result.type}-${result.url}-${index}`}
                    className="animate-fade-in-up"
                    style={{ animationDelay: `${(index % 12) * 0.05}s` }}
                  >
                    <MediaCard
                      type={result.type}
                      title={result.title}
                      url={result.url}
                      cover={result.image}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-20 text-center">
                <p className="text-lg text-muted-foreground">
                  Aucun r&eacute;sultat pour "{query}"
                </p>
                <p className="mt-2 text-sm text-muted-foreground">
                  Essayez une autre recherche
                </p>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
