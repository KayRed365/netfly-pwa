import { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import HeroSection from '@/components/ui/hero-section';
import Carousel from '@/components/ui/content-carousel';
import TitleCard from '@/components/ui/title-card';
import ChannelCard from '@/components/ui/channel-card';
import ContinueWatchingCard from '@/components/ui/continue-watching-card';
import { MediaCardSkeleton, ChannelCardSkeleton } from '@/components/ui/custom-skeleton';
import NetflyPlayer, { type PlayerSource } from '@/components/player/NetflyPlayer';
import LivePlayer from '@/components/live/LivePlayer';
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
  updateWatchProgress,
  type Channel,
  type WatchingItem,
} from '@/lib/api';

interface ResumeState {
  url: string;
  title: string;
  sources: PlayerSource[];
  startAt?: number;
}

export default function Index() {
  const navigate = useNavigate();
  const [movies, setMovies] = useState<Card[]>([]);
  const [series, setSeries] = useState<Card[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [hero, setHero] = useState<TitleDetails | null>(null);
  const [continueWatching, setContinueWatching] = useState<WatchingItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [catalogError, setCatalogError] = useState(false);
  const [selectedChannel, setSelectedChannel] = useState<Channel | null>(null);
  const [resumePlayer, setResumePlayer] = useState<ResumeState | null>(null);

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
        setChannels(liveRes.value.all_channels.slice(0, 12));
      }

      setContinueWatching(getContinueWatching());
      setIsLoading(false);

      // Hero : un des titres les plus populaires, fiche complète pour obtenir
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
    const startAt = (item as WatchingItem & { currentTime?: number }).currentTime;
    try {
      // Nouveau format : /t/<jeton>. Les sources sont résolues au clic.
      if (item.url.startsWith('/t/')) {
        const token = item.url.slice(3);
        const { sources } = await getSources(token);
        const playable = sources.filter((s) => !!s.id);
        const resolved = await Promise.allSettled(playable.map((s) => resolvePlayUrl(s.id as string)));
        const list = resolved
          .map((result, index) =>
            result.status === 'fulfilled'
              ? { url: result.value.url, label: playable[index].hoster || 'Lecteur', lang: playable[index].lang || 'VF' }
              : null
          )
          .filter((s): s is PlayerSource => !!s && !!s.url && !s.label.toLowerCase().includes('premium'));
        if (list.length > 0) setResumePlayer({ url: item.url, title: item.title, sources: list, startAt });
        else navigate(item.url);
        return;
      }

      // Ancien format conservé le temps que les reprises enregistrées expirent.
      if (item.type === 'movie') {
        const details = await getMovieDetails(item.url);
        const list = (details?.streaming || [])
          .filter((s: { player: string }) => !s.player.toLowerCase().includes('premium'))
          .map((s: { url: string; player: string; version: string }) => ({ url: s.url, label: s.player, lang: s.version }));
        if (list.length > 0) setResumePlayer({ url: item.url, title: details.title, sources: list, startAt });
      }
    } catch (error) {
      console.error('Reprise de lecture impossible', error);
    }
  }, [navigate]);

  const topRated = [...movies, ...series]
    .filter((item) => typeof item.rating === 'number')
    .sort((a, b) => (b.rating || 0) - (a.rating || 0))
    .slice(0, 18);

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      <HeroSection item={hero} isLoading={isLoading && !hero} />

      {/* La première rangée remonte sur le bas du hero : continuité Apple TV. */}
      <div className="after-hero pb-10">
        {catalogError && !isLoading && (
          <div className="page-x mb-6">
            <div className="surface-panel p-4 text-[var(--fs-meta)] text-muted-foreground">
              Le catalogue est momentanément indisponible. Réessaie dans quelques minutes.
            </div>
          </div>
        )}

        {continueWatching.length > 0 && (
          <Carousel title="Continuer à regarder" wide>
            {continueWatching.map((item) => (
              <ContinueWatchingCard key={item.url} item={item} onPlay={handleResumePlay} />
            ))}
          </Carousel>
        )}

        <Carousel title="Films du moment" viewAllLink="/search">
          {isLoading
            ? Array.from({ length: 8 }).map((_, i) => <MediaCardSkeleton key={i} />)
            : movies.map((item) => <TitleCard key={item.id} item={item} />)}
        </Carousel>

        <Carousel title="Séries du moment" viewAllLink="/search">
          {isLoading
            ? Array.from({ length: 8 }).map((_, i) => <MediaCardSkeleton key={i} />)
            : series.map((item) => <TitleCard key={item.id} item={item} />)}
        </Carousel>

        <section className="section">
          <div className="row-head">
            <div className="flex items-center gap-3">
              <h2 className="row-title">Chaînes TV</h2>
              <span className="live-badge">
                <span className="live-dot" />
                En direct
              </span>
            </div>
            <Link
              to="/live"
              className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:text-[var(--gold-bright)]"
            >
              Voir tout
              <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
            </Link>
          </div>

          <div className="row">
            {isLoading
              ? Array.from({ length: 8 }).map((_, i) => <ChannelCardSkeleton key={i} />)
              : channels.map((channel) => (
                  <ChannelCard key={channel.newsid} channel={channel} onClick={setSelectedChannel} />
                ))}
          </div>
        </section>

        {(isLoading || topRated.length > 0) && (
          <Carousel title="Les mieux notés">
            {isLoading
              ? Array.from({ length: 8 }).map((_, i) => <MediaCardSkeleton key={i} />)
              : topRated.map((item) => <TitleCard key={`top-${item.id}`} item={item} />)}
          </Carousel>
        )}
      </div>

      {selectedChannel && (
        <LivePlayer
          channel={selectedChannel}
          onClose={() => setSelectedChannel(null)}
          onWatchParty={() => navigate('/watch-party')}
        />
      )}

      {resumePlayer && (
        <NetflyPlayer
          title={resumePlayer.title}
          sources={resumePlayer.sources}
          startAt={resumePlayer.startAt}
          onClose={() => {
            setResumePlayer(null);
            setContinueWatching(getContinueWatching());
          }}
          onProgress={(t, d) => updateWatchProgress(resumePlayer.url, t, d)}
        />
      )}
    </div>
  );
}
