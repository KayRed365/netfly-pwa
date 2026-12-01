import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import HeroSection from '@/components/ui/hero-section';
import Carousel from '@/components/ui/content-carousel';
import TitleCard from '@/components/ui/title-card';
import ChannelCard from '@/components/ui/channel-card';
import ContinueWatchingCard from '@/components/ui/continue-watching-card';
import { MediaCardSkeleton, ChannelCardSkeleton } from '@/components/ui/custom-skeleton';
import PlayerModal, { filterPremiumPlayers } from '@/components/ui/player-modal';
import {
  getTrending,
  getTitle,
  getSources,
  resolvePlayUrl,
  type TitleCard as Card,
  type TitleDetails,
} from '@/lib/catalog';
import {
  getLiveChannels,
  getContinueWatching,
  getMovieDetails,
  type Channel,
  type WatchingItem,
} from '@/lib/api';

export default function Index() {
  const [movies, setMovies] = useState<Card[]>([]);
  const [series, setSeries] = useState<Card[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [hero, setHero] = useState<TitleDetails | null>(null);
  const [continueWatching, setContinueWatching] = useState<WatchingItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [catalogError, setCatalogError] = useState(false);
  const [selectedChannel, setSelectedChannel] = useState<Channel | null>(null);
  const [resumePlayer, setResumePlayer] = useState<{
    title: string;
    streamingOptions: Array<{ url: string; player: string; version: string }>;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      const [moviesRes, seriesRes, liveRes] = await Promise.allSettled([
        getTrending('movie', 24),
        getTrending('series', 24),
        getLiveChannels(),
      ]);
      if (cancelled) return;

      const topMovies = moviesRes.status === 'fulfilled' ? moviesRes.value.items : [];
      const topSeries = seriesRes.status === 'fulfilled' ? seriesRes.value.items : [];

      setMovies(topMovies);
      setSeries(topSeries);
      setCatalogError(topMovies.length === 0 && topSeries.length === 0);

      if (liveRes.status === 'fulfilled') {
        setChannels(liveRes.value.all_channels.slice(0, 8));
      }

      setContinueWatching(getContinueWatching());
      setIsLoading(false);

      // Hero : un des 5 titres les plus populaires, fiche complète pour obtenir
      // un vrai backdrop haute résolution plutôt qu'une affiche étirée.
      const pool = [...topMovies.slice(0, 5), ...topSeries.slice(0, 3)];
      const pick = pool[Math.floor(Math.random() * pool.length)];
      if (pick) {
        try {
          const full = await getTitle(pick.id);
          if (!cancelled) setHero({ ...full, rank: pick.rank });
        } catch {
          if (!cancelled) setHero(pick as TitleDetails);
        }
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleResumePlay = useCallback(async (item: WatchingItem) => {
    try {
      // Nouveau format : /t/<jeton>. Les sources sont résolues au clic.
      if (item.url.startsWith('/t/')) {
        const token = item.url.slice(3);
        const { sources } = await getSources(token);
        const playable = sources.filter((s) => !!s.id);
        const resolved = await Promise.allSettled(playable.map((s) => resolvePlayUrl(s.id as string)));
        const options = resolved
          .map((result, index) =>
            result.status === 'fulfilled'
              ? {
                  url: result.value.url,
                  player: playable[index].hoster || 'Lecteur',
                  version: playable[index].lang || 'VF',
                }
              : null
          )
          .filter((option): option is { url: string; player: string; version: string } => !!option);
        const filtered = filterPremiumPlayers(options);
        if (filtered.length > 0) setResumePlayer({ title: item.title, streamingOptions: filtered });
        return;
      }

      // Ancien format conservé le temps que les reprises enregistrées expirent.
      if (item.type === 'movie') {
        const details = await getMovieDetails(item.url);
        const filtered = filterPremiumPlayers(details?.streaming || []);
        if (filtered.length > 0) {
          setResumePlayer({ title: details.title, streamingOptions: filtered });
        }
      }
    } catch (error) {
      console.error('Reprise de lecture impossible', error);
    }
  }, []);

  return (
    <div className="min-h-screen bg-background">
      <div className="ambient-glow" />
      <Navbar />

      <HeroSection item={hero} isLoading={isLoading && !hero} />

      <div className="relative z-10 -mt-32 space-y-2 pb-16">
        {catalogError && !isLoading && (
          <div className="mx-4 rounded-[var(--radius-card,14px)] border border-white/10 bg-white/[0.04] p-4 text-sm text-muted-foreground md:mx-8">
            Le catalogue est momentanément indisponible. Réessaie dans quelques minutes.
          </div>
        )}

        {continueWatching.length > 0 && (
          <Carousel title="Continuer &agrave; regarder">
            {continueWatching.map((item) => (
              <div key={item.url} className="carousel-item w-44 md:w-48">
                <ContinueWatchingCard item={item} onPlay={handleResumePlay} />
              </div>
            ))}
          </Carousel>
        )}

        <section className="py-8">
          <div className="mb-6 flex items-center justify-between px-4 md:px-8">
            <div className="flex items-center gap-3">
              <div className="live-badge">
                <span className="live-dot" />
                <span>EN DIRECT</span>
              </div>
              <h2 className="text-xl font-bold md:text-2xl">Cha&icirc;nes TV</h2>
            </div>
            <Link to="/live" className="flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground">
              Voir tout
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-4 px-4 sm:grid-cols-3 md:grid-cols-4 md:px-8 lg:grid-cols-6 xl:grid-cols-8">
            {isLoading
              ? Array.from({ length: 8 }).map((_, i) => <ChannelCardSkeleton key={i} />)
              : channels.map((channel) => (
                  <ChannelCard key={channel.newsid} channel={channel} onClick={setSelectedChannel} />
                ))}
          </div>
        </section>

        <Carousel title="Films du moment" viewAllLink="/search">
          {isLoading
            ? Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="carousel-item w-40 md:w-48">
                  <MediaCardSkeleton />
                </div>
              ))
            : movies.map((item) => (
                <div key={item.id} className="carousel-item w-40 md:w-48">
                  <TitleCard item={item} />
                </div>
              ))}
        </Carousel>

        <Carousel title="S&eacute;ries du moment" viewAllLink="/search">
          {isLoading
            ? Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="carousel-item w-40 md:w-48">
                  <MediaCardSkeleton />
                </div>
              ))
            : series.map((item) => (
                <div key={item.id} className="carousel-item w-40 md:w-48">
                  <TitleCard item={item} />
                </div>
              ))}
        </Carousel>

        <Carousel title="Les Mieux Not&eacute;s">
          {isLoading
            ? Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="carousel-item w-40 md:w-48">
                  <MediaCardSkeleton />
                </div>
              ))
            : [...movies, ...series]
                .filter((item) => typeof item.rating === 'number')
                .sort((a, b) => (b.rating || 0) - (a.rating || 0))
                .slice(0, 18)
                .map((item) => (
                  <div key={`top-${item.id}`} className="carousel-item w-40 md:w-48">
                    <TitleCard item={item} />
                  </div>
                ))}
        </Carousel>
      </div>

      {selectedChannel && (
        <PlayerModal
          isOpen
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

      {resumePlayer && (
        <PlayerModal
          isOpen
          onClose={() => setResumePlayer(null)}
          title={resumePlayer.title}
          streamingOptions={resumePlayer.streamingOptions}
        />
      )}
    </div>
  );
}
