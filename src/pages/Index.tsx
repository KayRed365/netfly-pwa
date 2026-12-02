import { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import HeroSection from '@/components/ui/hero-section';
import Carousel from '@/components/ui/content-carousel';
import TitleCard from '@/components/ui/title-card';
import ChannelCard from '@/components/ui/channel-card';
import ContinueWatchingCard from '@/components/ui/continue-watching-card';
import { MediaCardSkeleton, WideCardSkeleton, ChannelCardSkeleton } from '@/components/ui/custom-skeleton';
import PlayerModal, { filterPremiumPlayers } from '@/components/ui/player-modal';
import { forYou } from '@/lib/taste';
import { removeFromHistory, clearHistory } from '@/lib/history';
import {
  getTrending,
  getChart,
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

type ResumeState = {
  title: string;
  streamingOptions: Array<{ url: string; player: string; version: string }>;
  trackingKey: string;
  startAt?: number;
  poster?: string;
  sub?: string;
};

export default function Index() {
  const [movies, setMovies] = useState<Card[]>([]);
  const [series, setSeries] = useState<Card[]>([]);
  const [personal, setPersonal] = useState<{ genres: string[]; items: Card[] }>({ genres: [], items: [] });
  const [channels, setChannels] = useState<Channel[]>([]);
  const [hero, setHero] = useState<TitleDetails | null>(null);
  const [continueWatching, setContinueWatching] = useState<WatchingItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [catalogError, setCatalogError] = useState(false);
  const [selectedChannel, setSelectedChannel] = useState<Channel | null>(null);
  const [resumePlayer, setResumePlayer] = useState<ResumeState | null>(null);
  // « Tout effacer » : premier clic arme le bouton, second clic (dans les 4 s) confirme.
  const [clearArmed, setClearArmed] = useState(false);
  const clearTimer = useRef<number | null>(null);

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

      // « Pour toi » : calculé dans le navigateur à partir des genres regardés (profil local).
      const first = forYou([...topMovies, ...topSeries]);
      if (!cancelled) setPersonal(first);
      if (first.genres.length) {
        Promise.allSettled([
          getChart('popular_movies', 60),
          getChart('popular_series', 60),
          getChart('top_movies', 60),
          getChart('top_series', 60),
        ]).then((charts) => {
          if (cancelled) return;
          const extra = charts.flatMap((c) => (c.status === 'fulfilled' ? c.value.items : []));
          setPersonal(forYou([...topMovies, ...topSeries, ...extra]));
        });
      }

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
      if (clearTimer.current) window.clearTimeout(clearTimer.current);
    };
  }, []);

  const handleResumePlay = useCallback(async (item: WatchingItem) => {
    // Reprise au temps enregistré (on recule de 5 s pour retrouver le fil).
    const startAt = item.currentTime && item.currentTime > 10 ? Math.max(0, item.currentTime - 5) : 0;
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
        if (filtered.length > 0) {
          setResumePlayer({
            title: item.title,
            streamingOptions: filtered,
            trackingKey: item.url,
            startAt,
            poster: item.cover,
            sub: item.episodeInfo,
          });
        }
        return;
      }

      // Ancien format conservé le temps que les reprises enregistrées expirent.
      if (item.type === 'movie') {
        const details = await getMovieDetails(item.url);
        const filtered = filterPremiumPlayers(details?.streaming || []);
        if (filtered.length > 0) {
          setResumePlayer({
            title: details.title,
            streamingOptions: filtered,
            trackingKey: item.url,
            startAt,
            poster: item.cover,
          });
        }
      }
    } catch (error) {
      console.error('Reprise de lecture impossible', error);
    }
  }, []);

  const handleRemove = useCallback((item: WatchingItem) => {
    setContinueWatching(removeFromHistory(item.url));
  }, []);

  const handleClearAll = useCallback(() => {
    if (!clearArmed) {
      setClearArmed(true);
      if (clearTimer.current) window.clearTimeout(clearTimer.current);
      clearTimer.current = window.setTimeout(() => setClearArmed(false), 4000);
      return;
    }
    if (clearTimer.current) window.clearTimeout(clearTimer.current);
    clearHistory();
    setContinueWatching([]);
    setClearArmed(false);
  }, [clearArmed]);

  const closeResume = useCallback(() => {
    setResumePlayer(null);
    // La barre de progression reflète le nouveau temps dès la fermeture.
    setContinueWatching(getContinueWatching());
  }, []);

  const topRated = [...movies, ...series]
    .filter((item) => typeof item.rating === 'number')
    .sort((a, b) => (b.rating || 0) - (a.rating || 0))
    .slice(0, 18);

  const forYouTitle = personal.genres.length
    ? `Pour toi · ${personal.genres.slice(0, 2).join(' & ')}`
    : 'Pour toi';

  const clearAction = (
    <button
      type="button"
      className={`cw-clear${clearArmed ? ' armed' : ''}`}
      onClick={handleClearAll}
      aria-label={clearArmed ? "Confirmer : vider l'historique" : "Vider l'historique"}
    >
      {clearArmed ? 'Confirmer' : 'Tout effacer'}
    </button>
  );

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

        {isLoading ? (
          <Carousel title="Continuer à regarder" wide>
            {Array.from({ length: 4 }).map((_, i) => <WideCardSkeleton key={i} />)}
          </Carousel>
        ) : continueWatching.length > 0 ? (
          <Carousel title="Continuer à regarder" wide action={clearAction}>
            {continueWatching.map((item) => (
              <ContinueWatchingCard key={item.url} item={item} onPlay={handleResumePlay} onRemove={handleRemove} />
            ))}
          </Carousel>
        ) : null}

        {/* N'apparaît qu'une fois que l'utilisateur a regardé ou ouvert quelques titres. */}
        {personal.items.length >= 4 && (
          <Carousel title={forYouTitle}>
            {personal.items.map((item) => <TitleCard key={`fy-${item.id}`} item={item} />)}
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
        <PlayerModal
          isOpen
          live
          onClose={() => setSelectedChannel(null)}
          title={selectedChannel.name}
          sub="En direct"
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
          onClose={closeResume}
          title={resumePlayer.title}
          sub={resumePlayer.sub}
          poster={resumePlayer.poster}
          trackingKey={resumePlayer.trackingKey}
          initialTimeSeconds={resumePlayer.startAt}
          streamingOptions={resumePlayer.streamingOptions}
        />
      )}
    </div>
  );
}
