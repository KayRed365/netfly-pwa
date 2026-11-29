import { useState, useEffect, useMemo } from 'react';
import { X, Search, Film, Tv, Radio, Loader2 } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import {
  getTopMovies,
  getTopSeries,
  getLiveChannels,
  searchMovies,
  searchSeries,
  getMovieDetails,
  getSeriesDetails,
  type Movie,
  type Series,
  type Channel,
} from '@/lib/api';
import { Upload } from 'lucide-react';
import CustomMediaTab from './CustomMediaTab';

interface ContentSelectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectContent: (content: {
    title: string;
    mediaUrl: string;
    mediaType: 'movie' | 'series' | 'live';
    coverUrl: string;
    streamingOptions?: Array<{ url: string; player: string; version: string }>;
    rawFile?: File; // For P2P Transfer
  }) => void;
}

type ContentType = 'movies' | 'series' | 'live' | 'custom';

export default function ContentSelectorModal({
  isOpen,
  onClose,
  onSelectContent,
}: ContentSelectorModalProps) {
  const [activeTab, setActiveTab] = useState<ContentType>('movies');
  const [movies, setMovies] = useState<Movie[]>([]);
  const [series, setSeries] = useState<Series[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingContent, setIsLoadingContent] = useState(false);

  // Global search (movies/series)
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<{ movies: Movie[]; series: Series[] }>({
    movies: [],
    series: [],
  });
  const [isSearching, setIsSearching] = useState(false);

  // Live search (inside live tab)
  const [liveSearchQuery, setLiveSearchQuery] = useState('');

  useEffect(() => {
    if (!isOpen) return;

    async function loadData() {
      setIsLoading(true);
      try {
        const [moviesData, seriesData, liveData] = await Promise.all([
          getTopMovies(1),
          getTopSeries(1),
          getLiveChannels(),
        ]);
        // Increased preview limits
        setMovies(moviesData.movies.slice(0, 40));
        setSeries(seriesData.series.slice(0, 40));
        setChannels(liveData.all_channels.slice(0, 90));
      } catch (error) {
        console.error('Error loading content:', error);
      } finally {
        setIsLoading(false);
      }
    }

    loadData();
  }, [isOpen]);

  useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchResults({ movies: [], series: [] });
      setIsSearching(false);
      return;
    }

    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const [moviesRes, seriesRes] = await Promise.all([
          searchMovies(searchQuery, 20),
          searchSeries(searchQuery, 20),
        ]);
        setSearchResults({
          movies: moviesRes.results as unknown as Movie[],
          series: seriesRes.results as unknown as Series[],
        });
      } catch (error) {
        console.error('Search error:', error);
      } finally {
        setIsSearching(false);
      }
    }, 450);

    return () => clearTimeout(timer);
  }, [searchQuery]);

  const liveFilteredChannels = useMemo(() => {
    const q = liveSearchQuery.trim().toLowerCase();
    if (!q) return channels;
    return channels.filter((c) => c.name.toLowerCase().includes(q));
  }, [channels, liveSearchQuery]);

  const handleSelectMovie = async (movie: Movie) => {
    setIsLoadingContent(true);
    try {
      const details = await getMovieDetails(movie.url);
      const nonPremium = (details?.streaming || []).filter(
        (s) => !s.player.toLowerCase().includes('premium')
      );

      // [New] Check downloads for direct links (Sync Ready) - STRICT FILTER
      const isDirectVideo = (u: string) => /\.(mp4|m3u8|webm|mkv)(\?|$)/i.test(u);

      const syncSources = (details?.downloads || []).map(d => ({
        url: d.url,
        player: `Serveur Synchro (${d.quality})`,
        version: 'MP4'
      })).filter(s => isDirectVideo(s.url));

      const allOptions = [...syncSources, ...nonPremium];

      if (!allOptions.length) {
        toast.error('Aucune source stable disponible pour ce film');
        return;
      }

      onSelectContent({
        title: details.title,
        mediaUrl: allOptions[0].url,
        mediaType: 'movie',
        coverUrl: details.cover,
        streamingOptions: allOptions,
      });
      onClose();
    } catch (error) {
      console.error('Error loading movie details:', error);
      toast.error('Erreur lors du chargement');
    } finally {
      setIsLoadingContent(false);
    }
  };

  const handleSelectSeries = async (show: Series) => {
    setIsLoadingContent(true);
    try {
      const cleanName = show.title.replace(/\s*-\s*Saison\s*\d+/i, '').trim();
      const details = await getSeriesDetails(cleanName);
      if (details?.seasons && details.seasons.length > 0) {
        const firstSeason = details.seasons[0];
        const firstEp = firstSeason.episodes[0];
        if (firstEp) {
          const streaming = [
            ...(firstEp.streaming_vf || []).map((s) => ({ ...s, version: 'VF' })),
            ...(firstEp.streaming_vostfr || []).map((s) => ({ ...s, version: 'VOSTFR' })),
          ].filter((s) => !s.player.toLowerCase().includes('premium'));

          // [New] Check downloads for direct links (Sync Ready) - STRICT FILTER
          const isDirectVideo = (u: string) => /\.(mp4|m3u8|webm|mkv)(\?|$)/i.test(u);

          const syncSources = (firstEp.downloads || []).map(d => ({
            url: d.url,
            player: `Serveur Synchro (${d.quality})`,
            version: d.type || 'MP4'
          })).filter(s => isDirectVideo(s.url));

          const allOptions = [...syncSources, ...streaming];

          if (!allOptions.length) {
            toast.error('Aucune source stable disponible pour cette série');
            return;
          }

          onSelectContent({
            title: `${details.series_name} - S${firstSeason.season_number}E${firstEp.episode_number}`,
            mediaUrl: allOptions[0].url,
            mediaType: 'series',
            coverUrl: firstSeason.cover,
            streamingOptions: allOptions,
          });
          onClose();
        }
      }
    } catch (error) {
      console.error('Error loading series details:', error);
      toast.error('Erreur lors du chargement');
    } finally {
      setIsLoadingContent(false);
    }
  };

  const handleSelectChannel = (channel: Channel) => {
    onSelectContent({
      title: channel.name,
      mediaUrl: channel.player_url,
      mediaType: 'live',
      coverUrl: channel.logo,
    });
    onClose();
  };

  if (!isOpen) return null;

  const tabs = [
    { id: 'movies', label: 'Films', icon: Film },
    { id: 'series', label: 'Séries', icon: Tv },
    { id: 'live', label: 'Live TV', icon: Radio },
    { id: 'custom', label: 'Média Perso', icon: Upload },
  ] as const;

  const hasSearchResults =
    searchQuery && (searchResults.movies.length > 0 || searchResults.series.length > 0);

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/80 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-4xl max-h-[80vh] mx-4 rounded-2xl overflow-hidden"
        style={{
          background:
            'linear-gradient(180deg, rgba(28,28,30,0.98) 0%, rgba(18,18,20,0.98) 100%)',
          backdropFilter: 'blur(25px)',
          border: '1px solid rgba(255,255,255,0.1)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {isLoadingContent && (
          <div className="absolute inset-0 z-50 bg-black/60 flex items-center justify-center">
            <div className="flex items-center gap-3 glass-button !py-3 !px-6">
              <Loader2 className="h-5 w-5 animate-spin" />
              Chargement...
            </div>
          </div>
        )}

        <div className="flex items-center justify-between p-4 border-b border-white/10">
          <h2 className="text-lg font-semibold">Sélectionner un contenu</h2>
          <button onClick={onClose} className="glass-button !p-2">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Search (movies/series) */}
        <div className="p-4 border-b border-white/10">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Rechercher un film ou une série..."
              className="pl-10 bg-white/5 border-white/10"
            />
            {isSearching && (
              <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 animate-spin text-primary" />
            )}
          </div>
        </div>

        {!hasSearchResults && (
          <div className="flex gap-2 p-4 border-b border-white/10">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all ${activeTab === tab.id
                  ? 'bg-primary/20 text-primary border border-primary/30'
                  : 'bg-white/5 text-white/70 border border-transparent hover:bg-white/10'
                  }`}
              >
                <tab.icon className="h-4 w-4" />
                {tab.label}
              </button>
            ))}
          </div>
        )}

        <div className="p-4 overflow-y-auto max-h-[50vh]">
          {isLoading ? (
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3">
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i} className="aspect-[2/3] rounded-lg bg-white/5 animate-pulse" />
              ))}
            </div>
          ) : hasSearchResults ? (
            <div className="space-y-6">
              {searchResults.movies.length > 0 && (
                <div>
                  <h3 className="text-sm font-medium text-muted-foreground mb-3 flex items-center gap-2">
                    <Film className="h-4 w-4" />
                    Films
                  </h3>
                  <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3">
                    {searchResults.movies.map((movie) => (
                      <button
                        key={movie.url || movie.id}
                        onClick={() => handleSelectMovie(movie)}
                        className="group relative aspect-[2/3] rounded-lg overflow-hidden bg-white/5"
                      >
                        <img
                          src={(movie as any).image || movie.cover}
                          alt={movie.title}
                          className="h-full w-full object-cover transition-transform group-hover:scale-110"
                          loading="lazy"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-end p-2">
                          <span className="text-xs font-medium line-clamp-2">{movie.title}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {searchResults.series.length > 0 && (
                <div>
                  <h3 className="text-sm font-medium text-muted-foreground mb-3 flex items-center gap-2">
                    <Tv className="h-4 w-4" />
                    Séries
                  </h3>
                  <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3">
                    {searchResults.series.map((show) => (
                      <button
                        key={(show as any).url || show.id}
                        onClick={() => handleSelectSeries(show)}
                        className="group relative aspect-[2/3] rounded-lg overflow-hidden bg-white/5"
                      >
                        <img
                          src={(show as any).image || show.cover}
                          alt={show.title}
                          className="h-full w-full object-cover transition-transform group-hover:scale-110"
                          loading="lazy"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-end p-2">
                          <span className="text-xs font-medium line-clamp-2">{show.title}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <>
              {activeTab === 'movies' && (
                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3">
                  {movies.map((movie) => (
                    <button
                      key={movie.id}
                      onClick={() => handleSelectMovie(movie)}
                      className="group relative aspect-[2/3] rounded-lg overflow-hidden bg-white/5"
                    >
                      <img
                        src={movie.cover}
                        alt={movie.title}
                        className="h-full w-full object-cover transition-transform group-hover:scale-110"
                        loading="lazy"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-end p-2">
                        <span className="text-xs font-medium line-clamp-2">{movie.title}</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {activeTab === 'series' && (
                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3">
                  {series.map((show) => (
                    <button
                      key={show.id}
                      onClick={() => handleSelectSeries(show)}
                      className="group relative aspect-[2/3] rounded-lg overflow-hidden bg-white/5"
                    >
                      <img
                        src={show.cover}
                        alt={show.title}
                        className="h-full w-full object-cover transition-transform group-hover:scale-110"
                        loading="lazy"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-end p-2">
                        <span className="text-xs font-medium line-clamp-2">{show.title}</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {activeTab === 'live' && (
                <div className="space-y-3">
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      value={liveSearchQuery}
                      onChange={(e) => setLiveSearchQuery(e.target.value)}
                      placeholder="Rechercher une chaîne..."
                      className="pl-10 bg-white/5 border-white/10"
                    />
                  </div>

                  <div className="grid grid-cols-4 sm:grid-cols-5 md:grid-cols-6 gap-3">
                    {liveFilteredChannels.map((channel) => (
                      <button
                        key={channel.newsid}
                        onClick={() => handleSelectChannel(channel)}
                        className="group flex flex-col items-center gap-2 p-3 rounded-xl bg-white/5 hover:bg-white/10 transition-colors"
                      >
                        <div className="h-12 w-12 rounded-full bg-white p-2 flex items-center justify-center">
                          <img
                            src={channel.logo}
                            alt={channel.name}
                            className="max-h-full max-w-full object-contain"
                            loading="lazy"
                          />
                        </div>
                        <span className="text-[10px] text-center line-clamp-1 text-muted-foreground group-hover:text-foreground">
                          {channel.name}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {activeTab === 'custom' && (
                <CustomMediaTab onSelect={(content) => {
                  onSelectContent(content);
                  onClose();
                }} />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
