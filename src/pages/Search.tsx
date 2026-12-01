import { useCallback, useEffect, useState } from 'react';
import { Search as SearchIcon, X, Clock, Film, Tv, Layers } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import TitleCard from '@/components/ui/title-card';
import FlameIcon from '@/components/ui/flame-icon';
import { MediaCardSkeleton } from '@/components/ui/custom-skeleton';
import { getSearchHistory, saveSearchHistory, clearSearchHistory } from '@/lib/api';
import { searchTitles, type TitleCard as Card } from '@/lib/catalog';
import { getSuggestions } from '@/lib/catalog-extra';

type TabType = 'all' | 'movie' | 'series';

const TABS: { id: TabType; label: string; icon: typeof Film }[] = [
  { id: 'all', label: 'Tout', icon: Layers },
  { id: 'movie', label: 'Films', icon: Film },
  { id: 'series', label: 'Series', icon: Tv },
];

/** Les 4 premiers titres du classement sont les plus chauds : flamme doree. */
const ULTRA_HOT = 4;

/**
 * Recherche unifiee : une carte par oeuvre, jamais une par site scrape.
 * Avant la frappe : mots-cles chauds du moment + historique. Rien d'autre :
 * une rangee de series ici faisait doublon avec l'accueil.
 */
export default function Search() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Card[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<TabType>('all');
  const [history, setHistory] = useState<string[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [hot, setHot] = useState<string[]>([]);

  useEffect(() => {
    setHistory(getSearchHistory());
    getSuggestions()
      .then(setHot)
      .catch(() => setHot([]));
  }, []);

  const run = useCallback(async (value: string) => {
    const term = value.trim();
    if (term.length < 2) {
      setResults([]);
      setHasSearched(false);
      return;
    }
    setIsLoading(true);
    setHasSearched(true);
    try {
      const data = await searchTitles(term);
      setResults(data.items || []);
      saveSearchHistory(term);
      setHistory(getSearchHistory());
    } catch {
      setResults([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const id = setTimeout(() => void run(query), 420);
    return () => clearTimeout(id);
  }, [query, run]);

  const visible = results.filter((item) => activeTab === 'all' || item.kind === activeTab);
  const counts = {
    all: results.length,
    movie: results.filter((i) => i.kind === 'movie').length,
    series: results.filter((i) => i.kind === 'series').length,
  };

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      <div className="pad-safe-top pb-24">
        <div className="page-x pt-6">
          <div className="relative mx-auto max-w-2xl">
            <SearchIcon
              className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-white/40"
              strokeWidth={1.75}
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Rechercher un film, une serie..."
              autoFocus
              className="glass h-[52px] w-full rounded-full pl-12 pr-11 text-[var(--fs-body)] outline-none placeholder:text-white/35 focus:border-[rgba(210,174,109,.45)]"
            />
            {query && (
              <button
                onClick={() => setQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-white/50 transition-colors hover:text-white"
                aria-label="Effacer"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            )}
          </div>
        </div>

        {!hasSearched && (
          <>
            {hot.length > 0 && (
              <section className="section">
                <div className="row-head !items-center">
                  <h2 className="row-title inline-flex items-center gap-2">
                    <FlameIcon className="h-[1.05em] w-[1.05em]" />
                    Les plus chauds
                  </h2>
                </div>
                <div className="page-x flex flex-wrap gap-2">
                  {hot.slice(0, ULTRA_HOT).map((word) => (
                    <button
                      key={word}
                      onClick={() => setQuery(word)}
                      className="glass-button glass-gold !py-2 !text-sm"
                    >
                      <FlameIcon className="h-3.5 w-3.5" />
                      {word}
                    </button>
                  ))}
                </div>

                {hot.length > ULTRA_HOT && (
                  <div className="page-x mt-3 flex flex-wrap gap-2">
                    {hot.slice(ULTRA_HOT).map((word) => (
                      <button key={word} onClick={() => setQuery(word)} className="glass-button !py-2 !text-sm">
                        {word}
                      </button>
                    ))}
                  </div>
                )}
              </section>
            )}

            {history.length > 0 && (
              <section className="section">
                <div className="row-head !items-center">
                  <h2 className="row-title inline-flex items-center gap-2">
                    <Clock className="h-[1em] w-[1em] text-white/50" strokeWidth={1.75} />
                    Recherches recentes
                  </h2>
                  <button
                    onClick={() => {
                      clearSearchHistory();
                      setHistory([]);
                    }}
                    className="text-[var(--fs-meta)] text-muted-foreground transition-colors hover:text-white"
                  >
                    Effacer
                  </button>
                </div>
                <div className="page-x flex flex-wrap gap-2">
                  {history.map((word) => (
                    <button key={word} onClick={() => setQuery(word)} className="glass-button !py-2 !text-sm">
                      {word}
                    </button>
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        {hasSearched && (
          <>
            <div className="page-x mt-6 flex justify-center">
              <div className="glass inline-flex gap-1 rounded-full p-1">
                {TABS.map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`filter-button !border-0 !bg-transparent ${activeTab === tab.id ? 'active' : ''}`}
                  >
                    <tab.icon className="h-4 w-4" strokeWidth={1.75} />
                    {tab.label}
                    {!isLoading && <span className="ml-1 text-white/40">{counts[tab.id]}</span>}
                  </button>
                ))}
              </div>
            </div>

            <section className="section">
              {isLoading ? (
                <div className="grid-cards page-x">
                  {Array.from({ length: 12 }).map((_, i) => (
                    <MediaCardSkeleton key={i} />
                  ))}
                </div>
              ) : visible.length > 0 ? (
                <div className="grid-cards page-x">
                  {visible.map((item) => (
                    <TitleCard key={item.id} item={item} />
                  ))}
                </div>
              ) : (
                <p className="page-x py-10 text-center text-muted-foreground">
                  Aucun resultat pour "{query}".
                </p>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
