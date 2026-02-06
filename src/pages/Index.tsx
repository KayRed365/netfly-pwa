import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import HeroSection from '@/components/ui/hero-section';
import Carousel from '@/components/ui/content-carousel';
import MediaCard from '@/components/ui/media-card';
import ChannelCard from '@/components/ui/channel-card';
import ContinueWatchingCard from '@/components/ui/continue-watching-card';
import { MediaCardSkeleton, ChannelCardSkeleton } from '@/components/ui/custom-skeleton';
import PlayerModal, { filterPremiumPlayers } from '@/components/ui/player-modal';
import {
  getTopMovies,
  getTopSeries,
  getLiveChannels,
  getContinueWatching,
  getMovieDetails,
  getSeriesDetails,
  type Movie,
  type Series,
  type Channel,
  type WatchingItem,
} from '@/lib/api';

export default function Index() {
  const [movies, setMovies] = useState<Movie[]>([]);
  const [series, setSeries] = useState<Series[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [heroMovie, setHeroMovie] = useState<Movie | null>(null);
  const [continueWatching, setContinueWatching] = useState<WatchingItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedChannel, setSelectedChannel] = useState<Channel | null>(null);
  const [resumePlayer, setResumePlayer] = useState<{
    isOpen: boolean;
    title: string;
    streamingOptions: Array<{ url: string; player: string; version: string }>;
    trailerUrl?: string;
    resumePercent?: number;
  } | null>(null);

  useEffect(() => {
    async function fetchData() {
      try {
        const [moviesData, seriesData, liveData] = await Promise.all([
          getTopMovies(1),
          getTopSeries(1),
          getLiveChannels(),
        ]);

        setMovies(moviesData.movies);
        setSeries(seriesData.series);
        setChannels(liveData.all_channels.slice(0, 8));

        // Random hero from top 5
        const topMovies = moviesData.movies.slice(0, 5);
        setHeroMovie(topMovies[Math.floor(Math.random() * topMovies.length)]);

        // Load continue watching
        setContinueWatching(getContinueWatching());
      } catch (error) {
        console.error('Error fetching data:', error);
      } finally {
        setIsLoading(false);
      }
    }

    fetchData();
  }, []);

  const handleChannelClick = (channel: Channel) => {
    setSelectedChannel(channel);
  };

  const handleResumePlay = useCallback(async (item: WatchingItem) => {
    try {
      if (item.type === 'movie') {
        const details = await getMovieDetails(item.url);
        if (details?.streaming && details.streaming.length > 0) {
          const filtered = filterPremiumPlayers(details.streaming);
          if (filtered.length > 0) {
            setResumePlayer({
              isOpen: true,
              title: details.title,
              streamingOptions: filtered,
              trailerUrl: details.trailer,
              resumePercent: item.progress,
            });
          }
        }
      } else {
        // For series, extract the URL from continue watching
        const cleanName = item.title.replace(/\s*-\s*S\d+E\d+$/i, '').trim();
        const details = await getSeriesDetails(cleanName);

        if (details?.seasons && details.seasons.length > 0) {
          // Find the episode by matching title
          for (const season of details.seasons) {
            for (const ep of season.episodes) {
              if (item.title.includes(`E${ep.episode_number}`)) {
                const streaming = [
                  ...ep.streaming_vf.map((s) => ({ ...s, version: 'VF' })),
                  ...ep.streaming_vostfr.map((s) => ({ ...s, version: 'VOSTFR' })),
                ];
                const filtered = filterPremiumPlayers(streaming);
                if (filtered.length > 0) {
                  setResumePlayer({
                    isOpen: true,
                    title: `${details.series_name} - S${season.season_number}E${ep.episode_number}`,
                    streamingOptions: filtered,
                    resumePercent: item.progress,
                  });
                  return;
                }
              }
            }
          }
          // Fallback: use first episode of first season
          const firstEp = details.seasons[0].episodes[0];
          if (firstEp) {
            const streaming = [
              ...firstEp.streaming_vf.map((s) => ({ ...s, version: 'VF' })),
              ...firstEp.streaming_vostfr.map((s) => ({ ...s, version: 'VOSTFR' })),
            ];
            const filtered = filterPremiumPlayers(streaming);
            if (filtered.length > 0) {
              setResumePlayer({
                isOpen: true,
                title: item.title,
                streamingOptions: filtered,
                resumePercent: item.progress,
              });
            }
          }
        }
      }
    } catch (error) {
      console.error('Error loading content for resume:', error);
    }
  }, []);

  return (
    <div className="min-h-screen bg-background">
      {/* Ambient glow effect */}
      <div className="ambient-glow" />

      <Navbar />

      {/* Hero Section */}
      <HeroSection movie={heroMovie} isLoading={isLoading} />

      <div className="relative z-10 -mt-32 space-y-2 pb-16">
        {/* Continue Watching */}
        {continueWatching.length > 0 && (
          // Fix: Unicode escape for 'à' in props
          <Carousel title="Continuer &agrave; regarder">
            {continueWatching.map((item) => (
              <div key={item.url} className="carousel-item w-48 md:w-56">
                <ContinueWatchingCard item={item} onPlay={handleResumePlay} />
              </div>
            ))}
          </Carousel>
        )}

        {/* Live TV Preview */}
        <section className="py-8">
          <div className="mb-6 flex items-center justify-between px-4 md:px-8">
            <div className="flex items-center gap-3">
              <div className="live-badge">
                <span className="live-dot" />
                <span>EN DIRECT</span>
              </div>
              <h2 className="text-xl font-bold md:text-2xl">Cha&icirc;nes TV</h2>
            </div>
            <Link
              to="/live"
              className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
            >
              Voir tout
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-4 px-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 md:px-8">
            {isLoading
              ? Array.from({ length: 8 }).map((_, i) => (
                <ChannelCardSkeleton key={i} />
              ))
              : channels.map((channel) => (
                <ChannelCard
                  key={channel.newsid}
                  channel={channel}
                  onClick={handleChannelClick}
                />
              ))}
          </div>
        </section>

        {/* Trending Movies */}
        <Carousel title="Films Tendances" viewAllLink="/browse?type=movies">
          {isLoading
            ? Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="carousel-item w-40 md:w-48">
                <MediaCardSkeleton />
              </div>
            ))
            : movies.slice(0, 20).map((movie) => (
              <div key={movie.id} className="carousel-item w-40 md:w-48">
                <MediaCard
                  type="movie"
                  title={movie.title}
                  url={movie.url}
                  cover={movie.cover}
                  rating={movie.rating}
                  quality={movie.quality}
                />
              </div>
            ))}
        </Carousel>

        {/* Popular Series */}
        {/* Fix: Unicode escape for 'Séries' in props */}
        <Carousel title="S&eacute;ries Populaires" viewAllLink="/browse?type=series">
          {isLoading
            ? Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="carousel-item w-40 md:w-48">
                <MediaCardSkeleton />
              </div>
            ))
            : series.slice(0, 18).map((show) => (
              <div key={show.id} className="carousel-item w-40 md:w-48">
                <MediaCard
                  type="series"
                  title={show.title}
                  url={show.url}
                  cover={show.cover}
                  rating={show.rating}
                  episodes={show.episodes}
                />
              </div>
            ))}
        </Carousel>

        {/* Top Rated Movies */}
        {/* Fix: Unicode escape for 'Notés' in props */}
        <Carousel title="Les Mieux Not&eacute;s">
          {isLoading
            ? Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="carousel-item w-40 md:w-48">
                <MediaCardSkeleton />
              </div>
            ))
            : [...movies]
              .sort((a, b) => (b.rating || 0) - (a.rating || 0))
              .slice(0, 15)
              .map((movie) => (
                <div key={movie.id} className="carousel-item w-40 md:w-48">
                  <MediaCard
                    type="movie"
                    title={movie.title}
                    url={movie.url}
                    cover={movie.cover}
                    rating={movie.rating}
                    quality={movie.quality}
                  />
                </div>
              ))}
        </Carousel>
      </div>

      {/* Live Channel Player Modal */}
      {selectedChannel && (
        <PlayerModal
          isOpen={!!selectedChannel}
          onClose={() => setSelectedChannel(null)}
          title={selectedChannel.name}
          streamingOptions={[
            {
              url: selectedChannel.player_url,
              player: 'Live',
              version: selectedChannel.category,
            },
          ]}
        />
      )}

      {/* Resume Player Modal */}
      {resumePlayer && (
        <PlayerModal
          isOpen={resumePlayer.isOpen}
          onClose={() => setResumePlayer(null)}
          title={resumePlayer.title}
          streamingOptions={resumePlayer.streamingOptions}
          trailerUrl={resumePlayer.trailerUrl}
        />
      )}
    </div>
  );
}
