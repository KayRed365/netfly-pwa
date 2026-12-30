import { useState, useEffect, useRef } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import {
  Play,
  Plus,
  Check,
  Share2,
  Star,
  ChevronDown,
  ArrowLeft,
  Download,
  Youtube,
  Clock,
  Calendar,
  Users,
} from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import PlayerModal, { filterPremiumPlayers } from '@/components/ui/player-modal';
import PlayerWarmup from '@/components/player/PlayerWarmup';
import CreateRoomModal from '@/components/watch-party/CreateRoomModal';
import WatchPartyPlayer from '@/components/watch-party/WatchPartyPlayer';
import { Skeleton } from '@/components/ui/custom-skeleton';
import {
  getSeriesDetails,
  getEpisodeStreams,
  toggleFavorite,
  isFavorite,
  type SeriesDetails,
  type EpisodeStreams,
} from '@/lib/api';
import { normalizeRating } from '@/lib/ratings';
import { WatchRoom } from '@/lib/watch-party';

function getYoutubeEmbedUrl(url: string) {
  if (!url) return '';
  if (url.includes('youtube.com/watch?v=')) {
    const videoId = url.split('v=')[1]?.split('&')[0];
    return `https://www.youtube.com/embed/${videoId}`;
  }
  if (url.includes('youtu.be/')) {
    const videoId = url.split('be/')[1]?.split('?')[0];
    return `https://www.youtube.com/embed/${videoId}`;
  }
  if (url.includes('youtube.com/embed/')) {
    return url;
  }
  return url;
}

type TabType = 'overview' | 'episodes' | 'cast' | 'videos';
type Ep = SeriesDetails['seasons'][0]['episodes'][0];

const toOptions = (s: EpisodeStreams) => [
  ...(s.streaming_vf || []).map((x) => ({ ...x, version: 'VF' })),
  ...(s.streaming_vostfr || []).map((x) => ({ ...x, version: 'VOSTFR' })),
];

export default function SeriesDetail() {
  const [searchParams] = useSearchParams();
  const seriesName = searchParams.get('name') || '';

  const [series, setSeries] = useState<SeriesDetails | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isFav, setIsFav] = useState(false);
  const [selectedSeason, setSelectedSeason] = useState(0);
  const [activeTab, setActiveTab] = useState<TabType>('episodes');
  const [isSeasonDropdownOpen, setIsSeasonDropdownOpen] = useState(false);
  const [isPlayerOpen, setIsPlayerOpen] = useState(false);
  const [selectedEpisode, setSelectedEpisode] = useState<{
    title: string;
    streaming: Array<{ url: string; player: string; version: string }>;
    trailerUrl?: string;
  } | null>(null);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [showAllCast, setShowAllCast] = useState(false);
  const [showWatchPartyModal, setShowWatchPartyModal] = useState(false);
  const [activeWatchRoom, setActiveWatchRoom] = useState<WatchRoom | null>(null);
  const [watchPartyEpisode, setWatchPartyEpisode] = useState<{
    title: string;
    url: string;
    cover: string;
  } | null>(null);
  // Liens d'épisodes chargés à la demande (clé "saison-épisode")
  const [streamCache, setStreamCache] = useState<Record<string, EpisodeStreams>>({});
  const [loadingEpisode, setLoadingEpisode] = useState<number | null>(null);

  useEffect(() => {
    async function fetchSeries() {
      if (!seriesName) return;
      setIsLoading(true);
      try {
        const cleanName = seriesName.replace(/\s*-\s*Saison\s*\d+/i, '').trim();
        const data = await getSeriesDetails(cleanName);
        setSeries(data);
        setIsFav(isFavorite(seriesName));
      } catch {
        // ignore
      } finally {
        setIsLoading(false);
      }
    }

    fetchSeries();
  }, [seriesName]);

  const handleFavorite = () => {
    if (!series) return;
    const season = series.seasons[selectedSeason];
    const newState = toggleFavorite({
      type: 'series',
      url: seriesName,
      title: series.series_name,
      cover: season?.cover || '',
    });
    setIsFav(newState);
  };

  const handleShare = async () => {
    const shareData = {
      title: series?.series_name,
      text: `🎬 Je regarde ${series?.series_name} sur Netfly, la plateforme de streaming premium. Rejoins-moi !`,
      url: window.location.href,
    };

    if (navigator.share && navigator.canShare?.(shareData)) {
      try {
        await navigator.share(shareData);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          copyToClipboard();
        }
      }
    } else {
      copyToClipboard();
    }
  };

  const copyToClipboard = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
    } catch {
      const textArea = document.createElement('textarea');
      textArea.value = window.location.href;
      textArea.style.position = 'fixed';
      textArea.style.opacity = '0';
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand('copy');
      document.body.removeChild(textArea);
    }
    const toast = document.createElement('div');
    toast.className = 'fixed bottom-4 left-1/2 -translate-x-1/2 glass-button z-[9999] animate-fade-in-up';
    toast.textContent = '\u2713 Lien copi\u00E9 !';
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 2000);
  };

  // Récupère les liens d'un épisode (déjà présents, en cache, ou via /series/episode)
  // PHASE A FINALE (recadrage 17/12) : le préchargement est mémorisé sous forme
  // de PROMESSE partagée, pas seulement de résultat. Avant, si le clic
  // « Regarder » arrivait pendant le préchargement (fiche à peine ouverte),
  // streamCache était encore vide (écrit uniquement À LA RÉSOLUTION) : une
  // DEUXIÈME requête /series/episode partait en parallèle — du travail doublé
  // et un clic qui attendait le plus lent des deux.
  const streamPromises = useRef(new Map<string, Promise<EpisodeStreams>>());
  const loadStreams = async (episode: Ep): Promise<EpisodeStreams> => {
    const hasLinks =
      (episode.streaming_vf?.length || 0) +
        (episode.streaming_vostfr?.length || 0) +
        (episode.streaming_vo?.length || 0) >
      0;
    if (hasLinks || !series?.tmdb) return episode;

    const season = series.seasons[selectedSeason];
    const key = `${season.season_number}-${episode.episode_number}`;
    if (streamCache[key]) return streamCache[key];

    let pending = streamPromises.current.get(key);
    if (pending) return pending;
    pending = getEpisodeStreams(series.tmdb, season.season_number, episode.episode_number)
      .then((data) => {
        setStreamCache((c) => ({ ...c, [key]: data }));
        return data;
      })
      .catch((error) => {
        // Ne jamais transformer un échec réseau en résultat « valide » :
        // sinon le .catch() du demandeur ne voit jamais l'erreur et la
        // promesse rejetée reste mémorisée, empêchant toute nouvelle tentative.
        if (streamPromises.current.get(key) === pending) {
          streamPromises.current.delete(key);
        }
        throw error;
      });
    streamPromises.current.set(key, pending);
    return pending;
  };

  // PHASE 2.1 (QA réelle 2026-12) — PRÉCHARGEMENT DES LIENS. Sur le vrai
  // catalogue, `/series/episode` met jusqu'à 16 s à répondre : c'était la
  // première cause des « 25 s avant lecture » sur Vikings. Les liens du
  // premier épisode de la saison affichée sont résolus dès l'affichage (et au
  // survol pour les autres), le clic « Regarder » devient alors immédiat.
  useEffect(() => {
    if (!series) return;
    const season = series.seasons[selectedSeason];
    const first = season?.episodes?.[0];
    if (!first) return;
    void loadStreams(first).catch(() => { /* best-effort */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series?.series_name, selectedSeason]);

  // PHASE 2.1 (QA réelle 2026-12) — OUVERTURE IMMÉDIATE DU LECTEUR. L'ancien
  // code ATTENDAIT la résolution des liens (jusqu'à 16 s sur le vrai catalogue)
  // avant d'ouvrir la fenêtre : l'utilisateur cliquait et rien ne se passait.
  // La fenêtre s'ouvre maintenant tout de suite avec « Recherche des sources… »,
  // et les sources arrivent dedans dès qu'elles sont résolues.
  const handlePlayEpisode = (episode: Ep) => {
    setLoadingEpisode(episode.episode_number);
    const title = `${series?.series_name} - S${series?.seasons[selectedSeason].season_number}E${episode.episode_number}`;
    setSelectedEpisode({ title, streaming: [] });
    setIsPlayerOpen(true);
    void loadStreams(episode)
      .then((streams) => {
        setSelectedEpisode((prev) =>
          prev ? { ...prev, streaming: filterPremiumPlayers(toOptions(streams)) } : { title, streaming: filterPremiumPlayers(toOptions(streams)) },
        );
      })
      .catch(() => { /* la fenêtre reste ouverte : l'utilisateur voit l'état vide */ })
      .finally(() => setLoadingEpisode(null));
  };

  const handleWatchPartyEpisode = async (episode: Ep) => {
    setLoadingEpisode(episode.episode_number);
    const streams = await loadStreams(episode);
    setLoadingEpisode(null);
    const streamUrl = filterPremiumPlayers(toOptions(streams))[0]?.url || '';
    if (!streamUrl) return;
    setWatchPartyEpisode({
      title: `${series?.series_name} - S${series?.seasons[selectedSeason].season_number}E${episode.episode_number}`,
      url: streamUrl,
      cover: episode.poster || series?.seasons[selectedSeason].cover || '',
    });
    setShowWatchPartyModal(true);
  };

  const handleWatchPartyCreated = (room: WatchRoom) => {
    setShowWatchPartyModal(false);
    setActiveWatchRoom(room);
  };

  if (activeWatchRoom && watchPartyEpisode) {
    const currentEpisode = series?.seasons[selectedSeason]?.episodes.find(
      ep => watchPartyEpisode.title.includes(`E${ep.episode_number}`)
    );
    const cached =
      currentEpisode &&
      streamCache[`${series?.seasons[selectedSeason].season_number}-${currentEpisode.episode_number}`];
    const source = cached || currentEpisode;
    const streamingOpts = source
      ? toOptions(source).filter((s) => !s.player.toLowerCase().includes('premium'))
      : [];

    return (
      <WatchPartyPlayer
        room={activeWatchRoom}
        streamUrl={activeWatchRoom.media_url}
        onClose={() => {
          setActiveWatchRoom(null);
          setWatchPartyEpisode(null);
        }}
        streamingOptions={streamingOpts}
      />
    );
  }

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar />
        <div className="relative min-h-screen">
          <Skeleton className="absolute inset-0" />
          <div className="hero-gradient" />
          <div className="container mx-auto px-4 pt-32 pb-16 md:px-8">
            <Skeleton className="mb-4 h-16 w-96" />
            <Skeleton className="mb-8 h-32 w-full max-w-xl" />
          </div>
        </div>
      </div>
    );
  }

  if (!series || series.seasons.length === 0) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar />
        <div className="container mx-auto px-4 pt-32 text-center">
          <p className="text-lg text-muted-foreground">S&eacute;rie non trouv&eacute;e</p>
          <Link to="/" className="glass-button mt-4 inline-flex">
            Retour &agrave; l'accueil
          </Link>
        </div>
      </div>
    );
  }

  const currentSeason = series.seasons[selectedSeason];
  const seriesCast = series.seasons.find(s => s.cast && s.cast.length > 0)?.cast || [];

  const tabs = [
    { id: 'episodes', label: '\u00C9pisodes' },
    { id: 'overview', label: "Vue d'ensemble" },
    { id: 'cast', label: 'Distribution' },
    { id: 'videos', label: 'Vid\u00E9os' },
  ];

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      {/* PHASE A FINALE : les fichiers du lecteur se chargent pendant la lecture
          de la fiche — le clic « Regarder » ne les télécharge plus. */}
      <PlayerWarmup />

      <div className="relative min-h-[60vh]">
        <div className="absolute inset-0">
          {!imageLoaded && <Skeleton className="h-full w-full" />}
          <img
            src={currentSeason.cover}
            alt={series.series_name}
            className={`h-full w-full object-cover transition-opacity duration-700 ${imageLoaded ? 'opacity-100' : 'opacity-0'}`}
            onLoad={() => setImageLoaded(true)}
          />
        </div>
        <div className="hero-gradient" />

        <Link
          to="/"
          className="glass-button !rounded-full !p-3 absolute left-4 top-24 z-20 md:left-8"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>

        <div className="container relative z-10 mx-auto flex min-h-[60vh] flex-col justify-end px-4 pb-8 md:px-8">
          <h1 className="mb-4 text-4xl font-bold leading-tight md:text-6xl animate-fade-in-up">
            {series.series_name}
          </h1>

          <div className="mb-4 flex flex-wrap items-center gap-3 text-sm animate-fade-in-up stagger-1">
            {normalizeRating(currentSeason.rating) && (
              <span className="glass-button !py-1.5 !px-3 flex items-center gap-1.5">
                <Star className="h-4 w-4 fill-yellow-400 text-yellow-400" />
                {normalizeRating(currentSeason.rating)?.toFixed(1)}
              </span>
            )}
            {currentSeason.year && (
              <span className="glass-button !py-1.5 !px-3 flex items-center gap-1.5">
                <Calendar className="h-4 w-4" />
                {currentSeason.year}
              </span>
            )}
            {currentSeason.details?.duration && (
              <span className="glass-button !py-1.5 !px-3 flex items-center gap-1.5">
                <Clock className="h-4 w-4" />
                {currentSeason.details.duration}
              </span>
            )}
            {currentSeason.details?.certification && (
              <span className="glass-button !py-1.5 !px-3">
                {currentSeason.details.certification.replace('-', '')}
              </span>
            )}
            <span className="glass-button !py-1.5 !px-3">
              {series.seasons_count} saison{series.seasons_count > 1 ? 's' : ''}
            </span>
            <span className="glass-button !py-1.5 !px-3">
              {series.total_episodes} &eacute;pisode{series.total_episodes > 1 ? 's' : ''}
            </span>
          </div>

          {currentSeason.description && (
            <p className="mb-6 max-w-3xl text-base text-muted-foreground leading-relaxed animate-fade-in-up stagger-1">
              {currentSeason.description}
            </p>
          )}

          <div className="flex flex-wrap gap-3 animate-fade-in-up stagger-2">
            {currentSeason.trailer && (
              <button
                onClick={() => {
                  setSelectedEpisode({
                    title: `${series.series_name} - Trailer`,
                    streaming: [],
                    trailerUrl: currentSeason.trailer,
                  });
                  setIsPlayerOpen(true);
                }}
                className="glass-button-primary !px-6 !py-4"
              >
                <Youtube className="h-5 w-5" />
                Voir le trailer
              </button>
            )}
            <button
              onClick={handleFavorite}
              className={`glass-button !px-6 !py-4 ${isFav ? 'bg-primary text-primary-foreground' : ''}`}
            >
              {isFav ? <Check className="h-5 w-5" /> : <Plus className="h-5 w-5" />}
              {isFav ? 'Dans ma liste' : 'Ma Liste'}
            </button>
            <button onClick={handleShare} className="glass-button !p-4">
              <Share2 className="h-5 w-5" />
            </button>
          </div>
        </div>
      </div>

      <div className="container mx-auto px-4 py-8 md:px-8">
        <div className="tabs-list mb-8">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as TabType)}
              className={`tab-trigger ${activeTab === tab.id ? 'active' : ''}`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="animate-fade-in">
          {activeTab === 'episodes' && (
            <>
              <div className="relative mb-8">
                <button
                  onClick={() => setIsSeasonDropdownOpen(!isSeasonDropdownOpen)}
                  className="glass-button !px-6 !py-4 text-lg"
                >
                  {currentSeason.title}
                  <ChevronDown
                    className={`ml-2 h-5 w-5 transition-transform ${isSeasonDropdownOpen ? 'rotate-180' : ''}`}
                  />
                </button>

                {isSeasonDropdownOpen && (
                  <div className="absolute left-0 top-full z-50 mt-2 w-80 rounded-xl border border-glass-border bg-card shadow-glass animate-scale-in">
                    {series.seasons.map((season, index) => (
                      <button
                        key={season.season_number}
                        onClick={() => {
                          setSelectedSeason(index);
                          setIsSeasonDropdownOpen(false);
                        }}
                        className={`flex w-full items-center gap-4 px-4 py-3 text-left transition-colors first:rounded-t-xl last:rounded-b-xl hover:bg-glass-hover ${selectedSeason === index ? 'bg-primary/10 text-primary' : ''}`}
                      >
                        <img
                          src={season.cover}
                          alt={season.title}
                          loading="lazy"
                          decoding="async"
                          className="h-16 w-12 rounded-lg object-cover"
                        />
                        <div>
                          <p className="font-medium">{season.title}</p>
                          <p className="text-sm text-muted-foreground">
                            {season.episode_count} &eacute;pisode{season.episode_count > 1 ? 's' : ''}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-4">
                {currentSeason.episodes.map((episode, index) => (
                  <div
                    key={episode.episode_number}
                    className="glass-card flex flex-col gap-4 p-4 md:flex-row md:items-center animate-fade-in-up"
                    style={{ animationDelay: `${index * 0.05}s` }}
                  >
                    <div className="relative aspect-video w-full overflow-hidden rounded-xl md:w-48 flex-shrink-0">
                      <img
                        src={episode.poster || currentSeason.cover}
                        alt={episode.title}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover"
                      />
                      <div className="absolute inset-0 flex items-center justify-center bg-background/50 opacity-0 transition-opacity hover:opacity-100">
                        <button
                          onClick={() => handlePlayEpisode(episode)}
                          className="glass-button-primary !rounded-full !p-4"
                        >
                          <Play className="h-6 w-6 fill-current" />
                        </button>
                      </div>
                    </div>

                    <div className="flex-1">
                      <div className="mb-2 flex items-center gap-2">
                        <span className="rounded-lg bg-glass-hover px-2 py-1 text-sm font-medium">
                          E{episode.episode_number}
                        </span>
                        <h3 className="font-semibold">{episode.title}</h3>
                      </div>
                      {episode.synopsis && (
                        <p className="line-clamp-2 text-sm text-muted-foreground">
                          {episode.synopsis}
                        </p>
                      )}
                    </div>

                    <div className="flex gap-2">
                      <button
                        onClick={() => handlePlayEpisode(episode)}
                        onMouseEnter={() => void loadStreams(episode).catch(() => { /* best-effort */ })}
                        className="glass-button !py-2 !px-4 text-sm"
                      >
                        <Play className="h-4 w-4" />
                        {loadingEpisode === episode.episode_number ? '...' : episode.version || 'Lire'}
                      </button>
                      {episode.downloads?.length > 0 && (
                        <button
                          onClick={() => window.open(episode.downloads[0]?.url, '_blank')}
                          className="glass-button !py-2 !px-4 text-sm"
                        >
                          <Download className="h-4 w-4" />
                        </button>
                      )}
                      <button
                        onClick={() => handleWatchPartyEpisode(episode)}
                        className="glass-button !py-2 !px-4 text-sm"
                        title="Regarder ensemble"
                      >
                        <Users className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {activeTab === 'overview' && (
            <div className="grid gap-8 lg:grid-cols-3">
              <div className="lg:col-span-2">
                <h3 className="mb-4 text-xl font-semibold">Synopsis</h3>
                <p className="text-muted-foreground leading-relaxed">
                  {currentSeason.description || 'Aucun synopsis disponible pour cette saison.'}
                </p>
              </div>
            </div>
          )}

          {activeTab === 'cast' && (
            <div>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                {(showAllCast ? seriesCast : seriesCast.slice(0, 12)).map((person, index) => (
                  <div key={index} className="glass-card p-4 text-center">
                    <div className="mx-auto mb-3 h-24 w-24 overflow-hidden rounded-full bg-glass-hover">
                      <img
                        src={person.image || '/placeholder.svg'}
                        alt={person.name}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <h4 className="font-medium line-clamp-1">{person.name}</h4>
                    <p className="text-sm text-muted-foreground line-clamp-1">
                      {person.character}
                    </p>
                  </div>
                ))}
              </div>
              {seriesCast.length > 12 && (
                <button
                  onClick={() => setShowAllCast(!showAllCast)}
                  className="glass-button mx-auto mt-6 flex items-center gap-2"
                >
                  {showAllCast ? 'Voir moins' : `Voir tout le casting (${seriesCast.length})`}
                  <ChevronDown
                    className={`h-4 w-4 transition-transform ${showAllCast ? 'rotate-180' : ''}`}
                  />
                </button>
              )}
            </div>
          )}

          {activeTab === 'videos' && (
            <div>
              {currentSeason.trailer ? (
                <div className="aspect-video max-w-3xl overflow-hidden rounded-2xl">
                  <iframe
                    src={getYoutubeEmbedUrl(currentSeason.trailer)}
                    className="h-full w-full"
                    allowFullScreen
                  />
                </div>
              ) : (
                <p className="text-muted-foreground">Aucune vid&eacute;o disponible pour cette saison.</p>
              )}
            </div>
          )}
        </div>
      </div>

      <PlayerModal
        isOpen={isPlayerOpen}
        onClose={() => setIsPlayerOpen(false)}
        title={selectedEpisode?.title || series.series_name}
        streamingOptions={selectedEpisode?.streaming || []}
        loading={loadingEpisode !== null && (selectedEpisode?.streaming?.length || 0) === 0}
        trailerUrl={selectedEpisode?.trailerUrl}
        trackingKey={selectedEpisode ? `${seriesName}_s${series.seasons[selectedSeason].season_number}_e${selectedEpisode.title.match(/E(\d+)/)?.[1] || '0'}` : undefined}
        durationSeconds={2700}
      />

      {watchPartyEpisode && (
        <CreateRoomModal
          isOpen={showWatchPartyModal}
          onClose={() => setShowWatchPartyModal(false)}
          onRoomCreated={handleWatchPartyCreated}
          mediaTitle={watchPartyEpisode.title}
          mediaUrl={watchPartyEpisode.url}
          mediaType="series"
          coverUrl={watchPartyEpisode.cover}
        />
      )}
    </div>
  );
}
