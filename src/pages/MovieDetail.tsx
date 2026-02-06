import { useState, useEffect } from 'react';
import { useSearchParams, Link, useNavigate, useLocation } from 'react-router-dom';
import {
  Play,
  Plus,
  Check,
  Share2,
  ThumbsUp,
  Star,
  Clock,
  Calendar,
  Globe,
  User,
  DollarSign,
  Download,
  ChevronDown,
  ArrowLeft,
  Users,
} from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import PlayerModal, { filterPremiumPlayers } from '@/components/ui/player-modal';
import CreateRoomModal from '@/components/watch-party/CreateRoomModal';
import WatchPartyPlayer from '@/components/watch-party/WatchPartyPlayer';
import { Skeleton } from '@/components/ui/custom-skeleton';
import {
  getMovieDetails,
  toggleFavorite,
  isFavorite,
  saveProgress,
  type MovieDetails,
} from '@/lib/api';
import { normalizeRating } from '@/lib/ratings';
import { WatchRoom } from '@/lib/watch-party';
import { getUserVote, toggleLike } from '@/lib/votes';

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

type TabType = 'overview' | 'cast' | 'videos' | 'comments';

export default function MovieDetail() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation(); // Hook for state
  const movieUrl = searchParams.get('url') || '';

  // Initialize with passed state if available
  const initialData = location.state?.initialData as MovieDetails | null;
  const [movie, setMovie] = useState<MovieDetails | null>(initialData || null);
  // If we have initial data, we are not "loading" the skeleton, but we are "fetching" updates
  const [isLoading, setIsLoading] = useState(!initialData);
  const [isFav, setIsFav] = useState(false);
  const [activeTab, setActiveTab] = useState<TabType>('overview');
  const [isPlayerOpen, setIsPlayerOpen] = useState(false);
  const [showAllCast, setShowAllCast] = useState(false);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [showWatchPartyModal, setShowWatchPartyModal] = useState(false);
  const [activeWatchRoom, setActiveWatchRoom] = useState<WatchRoom | null>(null);
  const [userVote, setUserVote] = useState<'like' | 'dislike' | null>(null);
  const [likesCount, setLikesCount] = useState(0);

  useEffect(() => {
    async function fetchMovie() {
      if (!movieUrl) return;

      if (!movie) setIsLoading(true); // Only show full sceleton if no data at all

      try {
        const data = await getMovieDetails(movieUrl);
        setMovie(data); // Update with full details
        setIsFav(isFavorite(movieUrl));
        setUserVote(getUserVote(movieUrl));
        setLikesCount(data.likes || 0);

        // Save to continue watching with initial progress (don't overwrite if already exists)
        const continueWatching = JSON.parse(localStorage.getItem('continueWatching') || '[]');
        const existing = continueWatching.find((i: any) => i.url === movieUrl);

        if (!existing) {
          saveProgress({
            type: 'movie',
            url: movieUrl,
            title: data.title,
            cover: data.cover,
            progress: 0,
          });
        }
      } catch (error) {
        console.error('Error fetching movie:', error);
      } finally {
        setIsLoading(false);
      }
    }

    fetchMovie();
  }, [movieUrl]);

  const handleFavorite = () => {
    if (!movie) return;
    const newState = toggleFavorite({
      type: 'movie',
      url: movieUrl,
      title: movie.title,
      cover: movie.cover,
    });
    setIsFav(newState);
  };

  const handleLike = () => {
    const newVote = toggleLike(movieUrl);
    setUserVote(newVote);
    // Update local count
    if (newVote === 'like') {
      setLikesCount(prev => prev + 1);
    } else {
      setLikesCount(prev => Math.max(0, prev - 1));
    }
  };

  const handleShare = async () => {
    const shareData = {
      title: movie?.title,
      text: movie?.description?.slice(0, 100),
      url: window.location.href,
    };

    if (navigator.share && navigator.canShare?.(shareData)) {
      try {
        await navigator.share(shareData);
      } catch (err) {
        // User cancelled share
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
      // Fallback for older browsers
      const textArea = document.createElement('textarea');
      textArea.value = window.location.href;
      textArea.style.position = 'fixed';
      textArea.style.opacity = '0';
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand('copy');
      document.body.removeChild(textArea);
    }
    // Show toast notification
    const toast = document.createElement('div');
    toast.className = 'fixed bottom-4 left-1/2 -translate-x-1/2 glass-button z-[9999] animate-fade-in-up';
    // Fix: Unicode escape for 'copié'
    toast.textContent = '\u2713 Lien copi\u00E9 !';
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 2000);
  };

  const handleWatchPartyCreated = (room: WatchRoom) => {
    setShowWatchPartyModal(false);
    setActiveWatchRoom(room);
  };

  // If watch party is active, show the player
  if (activeWatchRoom && movie) {
    const filteredStreaming = filterPremiumPlayers(movie.streaming || []);
    return (
      <WatchPartyPlayer
        room={activeWatchRoom}
        streamUrl={activeWatchRoom.media_url}
        onClose={() => setActiveWatchRoom(null)}
        streamingOptions={filteredStreaming}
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
            <Skeleton className="mb-4 h-8 w-48" />
            <Skeleton className="mb-4 h-16 w-96" />
            <Skeleton className="mb-8 h-32 w-full max-w-xl" />
          </div>
        </div>
      </div>
    );
  }

  if (!movie) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar />
        <div className="container mx-auto px-4 pt-32 text-center">
          <p className="text-lg text-muted-foreground">Film non trouv&eacute;</p>
          <Link to="/" className="glass-button mt-4 inline-flex">
            Retour &agrave; l'accueil
          </Link>
        </div>
      </div>
    );
  }

  const tabs = [
    { id: 'overview', label: 'Vue d\'ensemble' },
    { id: 'cast', label: 'Casting' },
    // Fix: Unicode escape for 'Vidéos' in JS string
    { id: 'videos', label: 'Vid\u00E9os' },
    { id: 'comments', label: 'Commentaires' },
  ];

  const displayedCast = showAllCast ? movie.cast : movie.cast?.slice(0, 8);

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      {/* Hero Backdrop */}
      <div className="relative min-h-[70vh]">
        <div className="absolute inset-0">
          {!imageLoaded && <Skeleton className="h-full w-full" />}
          <img
            src={movie.cover}
            alt={movie.title}
            className={`h-full w-full object-cover transition-opacity duration-700 ${imageLoaded ? 'opacity-100' : 'opacity-0'
              }`}
            onLoad={() => setImageLoaded(true)}
          />
        </div>
        <div className="hero-gradient" />

        {/* Back Button */}
        <Link
          to="/"
          className="glass-button !rounded-full !p-3 absolute left-4 top-24 z-20 md:left-8"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>

        {/* Content */}
        <div className="container relative z-10 mx-auto flex min-h-[70vh] flex-col justify-end px-4 pb-8 md:px-8">
          {/* Quality Badge */}
          {movie.details?.quality && (
            <span className="glass-badge mb-4 inline-block w-fit animate-fade-in-up">
              {movie.details.quality}
            </span>
          )}

          {/* Title */}
          <h1 className="mb-4 text-4xl font-bold leading-tight md:text-6xl animate-fade-in-up stagger-1">
            {movie.title}
          </h1>

          {/* Meta */}
          <div className="mb-4 flex flex-wrap items-center gap-3 text-sm animate-fade-in-up stagger-2">
            {normalizeRating(movie.rating) && (
              <span className="glass-button !py-1.5 !px-3 flex items-center gap-1.5">
                <Star className="h-4 w-4 fill-yellow-400 text-yellow-400" />
                {normalizeRating(movie.rating)?.toFixed(1)}
              </span>
            )}
            {movie.year && (
              <span className="glass-button !py-1.5 !px-3 flex items-center gap-1.5">
                <Calendar className="h-4 w-4" />
                {movie.year}
              </span>
            )}
            {movie.details?.duration && (
              <span className="glass-button !py-1.5 !px-3 flex items-center gap-1.5">
                <Clock className="h-4 w-4" />
                {movie.details.duration}
              </span>
            )}
            {movie.details?.language && (
              <span className="glass-button !py-1.5 !px-3 flex items-center gap-1.5">
                <Globe className="h-4 w-4" />
                {movie.details.language}
              </span>
            )}
            {movie.likes && (
              <span className="glass-button !py-1.5 !px-3 flex items-center gap-1.5">
                <ThumbsUp className="h-4 w-4" />
                {movie.likes.toLocaleString()}
              </span>
            )}
            {movie.vote_count && (
              <span className="glass-button !py-1.5 !px-3 flex items-center gap-1.5">
                <Users className="h-4 w-4" />
                {movie.vote_count} votes
              </span>
            )}
          </div>

          {/* Genres */}
          {movie.details?.genres && movie.details.genres.length > 0 && (
            <div className="mb-6 flex flex-wrap gap-2 animate-fade-in-up stagger-3">
              {movie.details.genres.map((genre) => (
                <span key={genre} className="glass-button !py-1 !px-3 text-xs">
                  {genre}
                </span>
              ))}
            </div>
          )}

          {/* Actions */}
          <div className="flex flex-wrap gap-3 animate-fade-in-up stagger-4">
            <button
              onClick={() => setIsPlayerOpen(true)}
              className="glass-button-primary !px-8 !py-4 text-lg"
            >
              <Play className="h-5 w-5 fill-current" />
              Regarder
            </button>
            <button
              onClick={() => setShowWatchPartyModal(true)}
              className="glass-button !px-6 !py-4"
              title="Regarder ensemble"
            >
              <Users className="h-5 w-5" />
              <span className="hidden sm:inline">Watch Party</span>
            </button>
            <button
              onClick={handleFavorite}
              className={`glass-button !p-4 ${isFav ? 'bg-primary text-primary-foreground' : ''
                }`}
            >
              {isFav ? <Check className="h-5 w-5" /> : <Plus className="h-5 w-5" />}
            </button>
            <button
              onClick={handleLike}
              className={`glass-button !px-4 !py-4 flex items-center gap-2 ${userVote === 'like' ? 'bg-primary/20 text-primary' : ''
                }`}
            >
              <ThumbsUp className={`h-5 w-5 ${userVote === 'like' ? 'fill-current' : ''}`} />
              <span className="text-sm font-medium">{likesCount.toLocaleString()}</span>
            </button>
            <button onClick={handleShare} className="glass-button !p-4">
              <Share2 className="h-5 w-5" />
            </button>
          </div>
        </div>
      </div>

      {/* Tabs & Content */}
      <div className="container mx-auto px-4 py-8 md:px-8">
        {/* Tabs */}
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

        {/* Tab Content */}
        <div className="animate-fade-in">
          {activeTab === 'overview' && (
            <div className="grid gap-8 lg:grid-cols-3">
              {/* Synopsis */}
              <div className="lg:col-span-2">
                <h3 className="mb-4 text-xl font-semibold">Synopsis</h3>
                <p className="text-muted-foreground leading-relaxed">
                  {movie.description}
                </p>
              </div>

              {/* Details */}
              <div className="glass-card p-6">
                <h3 className="mb-4 text-lg font-semibold">D&eacute;tails</h3>
                <dl className="space-y-4">
                  {movie.details?.director && (
                    <div>
                      <dt className="flex items-center gap-2 text-sm text-muted-foreground">
                        <User className="h-4 w-4" />
                        R&eacute;alisateur
                      </dt>
                      <dd className="mt-1 font-medium">{movie.details.director}</dd>
                    </div>
                  )}
                  {movie.details?.budget && (
                    <div>
                      <dt className="flex items-center gap-2 text-sm text-muted-foreground">
                        <DollarSign className="h-4 w-4" />
                        Budget
                      </dt>
                      <dd className="mt-1 font-medium">{movie.details.budget}</dd>
                    </div>
                  )}
                  {movie.vote_count && (
                    <div>
                      <dt className="text-sm text-muted-foreground">Votes</dt>
                      <dd className="mt-1 font-medium">
                        {movie.vote_count.toLocaleString()}
                      </dd>
                    </div>
                  )}
                  {movie.likes && (
                    <div>
                      <dt className="text-sm text-muted-foreground">J'aime</dt>
                      <dd className="mt-1 font-medium">
                        {movie.likes.toLocaleString()}
                      </dd>
                    </div>
                  )}
                </dl>
              </div>
            </div>
          )}

          {activeTab === 'cast' && (
            <div>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                {displayedCast?.map((person, index) => (
                  <div key={index} className="glass-card p-4 text-center">
                    <div className="mx-auto mb-3 h-24 w-24 overflow-hidden rounded-full bg-glass-hover">
                      <img
                        src={person.image || '/placeholder.svg'}
                        alt={person.name}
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
              {movie.cast && movie.cast.length > 8 && (
                <button
                  onClick={() => setShowAllCast(!showAllCast)}
                  className="glass-button mx-auto mt-6 flex items-center gap-2"
                >
                  {showAllCast ? 'Voir moins' : 'Voir tout le casting'}
                  <ChevronDown
                    className={`h-4 w-4 transition-transform ${showAllCast ? 'rotate-180' : ''
                      }`}
                  />
                </button>
              )}
            </div>
          )}

          {activeTab === 'videos' && (
            <div>
              {movie.trailer ? (
                <div className="aspect-video max-w-3xl overflow-hidden rounded-2xl">
                  <iframe
                    src={getYoutubeEmbedUrl(movie.trailer)}
                    className="h-full w-full"
                    allowFullScreen
                  />
                </div>
              ) : (
                <p className="text-muted-foreground">Aucune vid&eacute;o disponible</p>
              )}
            </div>
          )}
        </div>

        {/* Downloads- with updated HTML entities */}
        {movie.downloads && movie.downloads.length > 0 && (
          <div className="mt-12">
            <h3 className="mb-4 flex items-center gap-2 text-xl font-semibold">
              <Download className="h-5 w-5" />
              T&eacute;l&eacute;chargements
            </h3>
            <div className="flex flex-wrap gap-3">
              {movie.downloads.map((dl, index) => (
                <a
                  key={index}
                  href={dl.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="glass-button"
                >
                  <Download className="h-4 w-4" />
                  {dl.quality}
                </a>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Player Modal - Lecteurs Premium filtrés */}
      <PlayerModal
        isOpen={isPlayerOpen}
        onClose={() => setIsPlayerOpen(false)}
        title={movie.title}
        streamingOptions={filterPremiumPlayers(movie.streaming || [])}
        trailerUrl={movie.trailer}
        trackingKey={movieUrl}
        durationSeconds={movie.details?.duration ? parseInt(movie.details.duration) * 60 : 7200} // Approx parsing or default 2h
      />

      {/* Watch Party Modal */}
      <CreateRoomModal
        isOpen={showWatchPartyModal}
        onClose={() => setShowWatchPartyModal(false)}
        onRoomCreated={handleWatchPartyCreated}
        mediaTitle={movie.title}
        mediaUrl={filterPremiumPlayers(movie.streaming || [])[0]?.url || ''}
        mediaType="movie"
        coverUrl={movie.cover}
      />
    </div>
  );
}
