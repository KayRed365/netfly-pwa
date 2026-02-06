import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Film, Tv, Radio, SlidersHorizontal } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import MediaCard from '@/components/ui/media-card';
import { MediaCardSkeleton } from '@/components/ui/custom-skeleton';
import { getTopMovies, getTopSeries, type Movie, type Series } from '@/lib/api';

type ContentType = 'all' | 'movies' | 'series';
type SortOption = 'popularity' | 'rating' | 'title';

export default function Browse() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [contentType, setContentType] = useState<ContentType>(
    (searchParams.get('type') as ContentType) || 'all'
  );
  const [sortBy, setSortBy] = useState<SortOption>('popularity');
  const [movies, setMovies] = useState<Movie[]>([]);
  const [series, setSeries] = useState<Series[]>([]);
  const [moviesPage, setMoviesPage] = useState(1);
  const [seriesPage, setSeriesPage] = useState(1);
  const [isLoading, setIsLoading] = useState(true);
  const [hasMoreMovies, setHasMoreMovies] = useState(true);
  const [hasMoreSeries, setHasMoreSeries] = useState(true);
  const observerRef = useRef<IntersectionObserver | null>(null);
  const loadMoreRef = useRef<HTMLDivElement>(null);

  const fetchContent = useCallback(async () => {
    setIsLoading(true);
    try {
      const promises: Promise<any>[] = [];

      if (contentType === 'all' || contentType === 'movies') {
        promises.push(getTopMovies(moviesPage));
      }
      if (contentType === 'all' || contentType === 'series') {
        promises.push(getTopSeries(seriesPage));
      }

      const results = await Promise.all(promises);

      let resultIndex = 0;
      if (contentType === 'all' || contentType === 'movies') {
        const moviesData = results[resultIndex++];
        if (moviesPage === 1) {
          setMovies(moviesData.movies);
        } else {
          setMovies((prev) => [...prev, ...moviesData.movies]);
        }
        setHasMoreMovies(moviesData.movies.length > 0);
      }

      if (contentType === 'all' || contentType === 'series') {
        const seriesData = results[resultIndex];
        if (seriesPage === 1) {
          setSeries(seriesData.series);
        } else {
          setSeries((prev) => [...prev, ...seriesData.series]);
        }
        setHasMoreSeries(seriesData.series.length > 0);
      }
    } catch (error) {
      console.error('Error fetching content:', error);
    } finally {
      setIsLoading(false);
    }
  }, [contentType, moviesPage, seriesPage]);

  useEffect(() => {
    fetchContent();
  }, [fetchContent]);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && !isLoading) {
          if ((contentType === 'all' || contentType === 'movies') && hasMoreMovies) {
            setMoviesPage((p) => p + 1);
          }
          if ((contentType === 'all' || contentType === 'series') && hasMoreSeries) {
            setSeriesPage((p) => p + 1);
          }
        }
      },
      { threshold: 0.1 }
    );

    observerRef.current = observer;

    if (loadMoreRef.current) {
      observer.observe(loadMoreRef.current);
    }

    return () => observer.disconnect();
  }, [contentType, hasMoreMovies, hasMoreSeries, isLoading]);

  const handleTypeChange = (type: ContentType) => {
    setContentType(type);
    setMovies([]);
    setSeries([]);
    setMoviesPage(1);
    setSeriesPage(1);
    setSearchParams({ type });
  };

  const sortContent = <T extends { title: string; rating?: number }>(
    items: T[]
  ): T[] => {
    return [...items].sort((a, b) => {
      switch (sortBy) {
        case 'rating':
          return (b.rating || 0) - (a.rating || 0);
        case 'title':
          return a.title.localeCompare(b.title);
        default:
          return 0;
      }
    });
  };

  const allContent = [
    ...sortContent(movies).map((m) => ({ ...m, type: 'movie' as const })),
    ...sortContent(series).map((s) => ({ ...s, type: 'series' as const })),
  ];

  const displayContent =
    contentType === 'all'
      ? allContent
      : contentType === 'movies'
        ? sortContent(movies).map((m) => ({ ...m, type: 'movie' as const }))
        : sortContent(series).map((s) => ({ ...s, type: 'series' as const }));

  const filters = [
    { id: 'all', label: 'Tout', icon: SlidersHorizontal },
    { id: 'movies', label: 'Films', icon: Film },
    { id: 'series', label: 'S\u00E9ries', icon: Tv },
  ];

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      <div className="container mx-auto px-4 pt-24 pb-16 md:px-8">
        {/* Header */}
        <div className="mb-8">
          <h1 className="mb-2 text-3xl font-bold md:text-4xl">Explorer</h1>
          <p className="text-muted-foreground">
            D&eacute;couvrez notre catalogue de films et s&eacute;ries
          </p>
        </div>

        {/* Filters */}
        <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div className="flex gap-2">
            {filters.map((filter) => (
              <button
                key={filter.id}
                onClick={() => handleTypeChange(filter.id as ContentType)}
                className={`filter-button ${contentType === filter.id ? 'active' : ''}`}
              >
                <filter.icon className="h-4 w-4" />
                {filter.label}
              </button>
            ))}
          </div>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortOption)}
            className="glass-button cursor-pointer !py-2 !px-4 text-sm"
          >
            <option value="popularity">Popularit&eacute;</option>
            <option value="rating">Note</option>
            <option value="title">A-Z</option>
          </select>
        </div>

        {/* Content Grid */}
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {displayContent.map((item, index) => (
            <div key={`${item.type}-${item.url}-${index}`} className="animate-fade-in-up" style={{ animationDelay: `${(index % 12) * 0.05}s` }}>
              <MediaCard
                type={item.type}
                title={item.title}
                url={item.url}
                cover={item.cover}
                rating={item.rating}
                quality={'quality' in item ? item.quality : undefined}
                episodes={'episodes' in item ? item.episodes : undefined}
              />
            </div>
          ))}

          {/* Loading Skeletons */}
          {isLoading &&
            Array.from({ length: 12 }).map((_, i) => (
              <MediaCardSkeleton key={`skeleton-${i}`} />
            ))}
        </div>

        {/* Load More Trigger */}
        <div ref={loadMoreRef} className="mt-8 h-10" />

        {/* No Results */}
        {!isLoading && displayContent.length === 0 && (
          <div className="py-20 text-center">
            <p className="text-lg text-muted-foreground">Aucun contenu trouv&eacute;</p>
          </div>
        )}
      </div>
    </div>
  );
}
