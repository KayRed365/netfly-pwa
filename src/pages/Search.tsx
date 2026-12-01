import { useCallback, useEffect, useState } from 'react';
import { Search as SearchIcon, X, Clock, Film, Tv, Layers, TrendingUp } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import TitleCard from '@/components/ui/title-card';
import FlameIcon from '@/components/ui/flame-icon';
import { MediaCardSkeleton } from '@/components/ui/custom-skeleton';
import { getSearchHistory, saveSearchHistory, clearSearchHistory } from '@/lib/api';
import { searchTitles, type TitleCard as Card } from '@/lib/catalog';
import { getHotKeywords, type HotKeyword } from '@/lib/catalog-extra';

type TabType = 'all' | 'movie' | 'series';

const TABS: { id: TabType; label: string; icon: typeof Film }[] = [
  { id: 'all', label: 'Tout', icon: Layers },
  { id: 'movie', label: 'Films', icon: Film },
  { id: 'series', label: 'Séries', icon: Tv },
];

/**
 * Recherche unifiée : une carte par œuvre, jamais une par site scrapé.
 * Avant la frappe : mots-clés chauds (ultra avec flamme, puis hot) et
 * l'historique. Pas de rangée de contenus : la page reste un outil de recherche.
 */
export default function Search() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Card[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<TabType>('all');
  const [history, setHistory] = useState<string[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [hot, setHot] = useState<HotKeyword[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setHistory(getSearchHistory());
    getHotKeywords()
      .then(setHot)
      .catch(() => setHot([]));
  }, []);

  const run = useCallback(async (term: string) => {
    const value = term.trim();
    if (value.length < 2) return;

    setIsLoading(true);
    setHasSearched(true);
    setError(null);
    try {
      const data = await searchTitles(value);
      setResults(data.items || []);
      saveSearchHistory(value);
      setHistory(getSearchHistory());
    } catch {
      setResults([]);
      setError('Recherche momentanément indisponible.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (query.trim().length < 2) {
      setResults([]);
      setHasSearched(false);
      return;
    }
    const timer = setTimeout(() => run(query), 420);
    return () => clearTimeout(timer);
  }, [query, run]);

  const visible =
    activeTab === 'all' ? results : results.filter((item) => item.kind === activeTab);

  const counts = {
    all: results.length,
    movie: results.filter((i) => i.kind === 'movie').length,
    series: results.filter((i) => i.kind === 'series').length,
  };

  const ultra = hot.filter((k) => k.heat === 'ultra');
  const warm = hot.filter((k) => k.heat !== 'ultra');

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      <div className="pad-safe-top pb-16">
        <div className="page-x pt-6">
          <div className="mx-auto w-full max-w-3xl">
            <div className="search-input">
              <SearchIcon className="h-5 w-5 shrink-0 text-muted-foreground" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && run(query)}
                placeholder="Rechercher un film, une série…"
                aria-label="Rechercher"
              />
              {query && (
                <button
                  onClick={() => setQuery('')}
                  className="shrink-0 text-muted-foreground transition-colors hover:text-foreground"
                  aria-label="Effacer"
                >
                  <X className="h-5 w-5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {hasSearched && (
          <div className="page-x mt-5">
            <div className="mx-auto flex w-full max-w-3xl items-center justify-center gap-2">
              {TABS.map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`filter-button ${activeTab === tab.id ? 'active' : ''}`}
                >
                  <tab.icon className="h-4 w-4" />
                  <span>{tab.label}</span>
                  {counts[tab.id] > 0 && <span className="ml-1 opacity-60">{counts[tab.id]}</span>}
                </button>
              ))}
            </div>
          </div>
        )}

        {hasSearched ? (
          <div className="mt-7">
            {isLoading ? (
              <div className="grid-fluid">
                {Array.from({ length: 12 }).map((_, i) => (
                  <MediaCardSkeleton key={`sk-${i}`} />
                ))}
              </div>
            ) : visible.length > 0 ? (
              <div className="grid-fluid">
                {visible.map((item, index) => (
                  <div
                    key={item.id}
                    className="animate-fade-in-up"
                    style={{ animationDelay: `${(index % 12) * 0.04}s` }}
                  >
                    <TitleCard item={item} />
                  </div>
                ))}
              </div>
            ) : (
              <div className="page-x py-20 text-center">
                <p className="text-muted-foreground">{error || `Aucun résultat pour « ${query} »`}</p>
              </div>
            )}
          </div>
        ) : (
          <div className="mx-auto mt-8 max-w-5xl space-y-10">
            {hot.length > 0 && (
              <section>
                <div className="row-head">
                  <h2 className="row-title flex items-center gap-2">
                    <FlameIcon className="h-5 w-5" />
                    Mots-clés chauds
                  </h2>
                </div>

                <div className="page-x flex flex-wrap gap-2">
                  {ultra.map((k, i) => (
                    <button
                      key={k.label}
                      onClick={() => setQuery(k.label)}
                      className="hot-chip hot-chip--ultra animate-fade-in-up"
                      style={{ animationDelay: `${i * 0.04}s` }}
                      title="Ultra tendance"
                    >
                      <FlameIcon className="h-4 w-4" />
                      {k.label}
                    </button>
                  ))}
                  {warm.map((k, i) => (
                    <button
                      key={k.label}
                      onClick={() => setQuery(k.label)}
                      className="hot-chip animate-fade-in-up"
                      style={{ animationDelay: `${(ultra.length + i) * 0.03}s` }}
                    >
                      <TrendingUp className="h-3.5 w-3.5 text-[var(--gold-solid)]" strokeWidth={2} />
                      {k.label}
                    </button>
                  ))}
                </div>
              </section>
            )}

            {history.length > 0 && (
              <section>
                <div className="row-head">
                  <h2 className="row-title flex items-center gap-2">
                    <Clock className="h-4 w-4 text-muted-foreground" />
                    Recherches récentes
                  </h2>
                  <button
                    onClick={() => {
                      clearSearchHistory();
                      setHistory([]);
                    }}
                    className="text-sm text-muted-foreground transition-colors hover:text-foreground"
                  >
                    Effacer
                  </button>
                </div>
                <div className="page-x flex flex-wrap gap-2">
                  {history.map((term) => (
                    <button key={term} onClick={() => setQuery(term)} className="hot-chip">
                      {term}
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
