import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import Hls from 'hls.js';
import { ArrowLeft, Play, Film, Loader2, Plus, Check, X } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import ImdbIcon from '@/components/ui/imdb-icon';
import PlayerModal from '@/components/ui/player-modal';
import { isFavorite, toggleFavorite } from '@/lib/api';
import {
  getSeason,
  getSources,
  getTitle,
  posterFor,
  resolvePlayUrl,
  type Episode,
  type SourceLink,
  type TitleCard,
  type TitleDetails,
} from '@/lib/catalog';

/** Bande-annonce IMDb lue directement (HLS ou MP4), sans YouTube. */
function TrailerPlayer({ hls, mp4, onClose }: { hls?: string | null; mp4?: string | null; onClose: () => void }) {
  const ref = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    let instance: Hls | null = null;
    if (hls && Hls.isSupported()) {
      instance = new Hls();
      instance.loadSource(hls);
      instance.attachMedia(video);
    } else if (hls && video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = hls;
    } else if (mp4) {
      video.src = mp4;
    }
    video.play().catch(() => undefined);
    return () => {
      instance?.destroy();
      video.removeAttribute('src');
      video.load();
    };
  }, [hls, mp4]);

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/95 p-2" onClick={onClose}>
      <div className="relative w-full max-w-5xl overflow-hidden rounded-2xl border border-white/10" onClick={(e) => e.stopPropagation()}>
        <button
          onClick={onClose}
          className="absolute right-3 top-3 z-10 glass-button !rounded-full !p-2"
          aria-label="Fermer"
        >
          <X className="h-4 w-4" />
        </button>
        <video ref={ref} className="aspect-video w-full bg-black" controls playsInline />
      </div>
    </div>
  );
}

function formatRuntime(minutes?: number) {
  if (!minutes) return null;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}h${String(m).padStart(2, '0')}` : `${m} min`;
}

export default function TitleDetail() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const state = (location.state || {}) as { preview?: TitleCard; autoplay?: boolean };

  const [details, setDetails] = useState<TitleDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [season, setSeason] = useState<number | null>(null);
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [episodesLoading, setEpisodesLoading] = useState(false);
  const [sources, setSources] = useState<SourceLink[]>([]);
  const [sourcesState, setSourcesState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [player, setPlayer] = useState<{ title: string; options: Array<{ url: string; player: string; version: string }> } | null>(null);
  const [playError, setPlayError] = useState<string | null>(null);
  const [showTrailer, setShowTrailer] = useState(false);
  const [isFav, setIsFav] = useState(() => isFavorite(`/t/${token}`));

  // Affichage immédiat avec la carte déjà connue, puis complétion par la fiche.
  const view: TitleDetails | null = details || (state.preview as TitleDetails) || null;

  useEffect(() => {
    let cancelled = false;
    setDetails(null);
    setError(null);
    setSeason(null);
    setEpisodes([]);
    setSources([]);
    setSourcesState('idle');
    getTitle(token)
      .then((data) => {
        if (cancelled) return;
        setDetails(data);
        if (data.kind === 'series' && data.seasons?.length) setSeason(data.seasons[0]);
      })
      .catch(() => !cancelled && setError('Cette fiche est introuvable ou momentanément indisponible.'));
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Sources : chargées en arrière-plan, la fiche s'affiche sans les attendre.
  useEffect(() => {
    if (!details) return;
    let cancelled = false;
    setSourcesState('loading');
    getSources(token)
      .then((data) => {
        if (cancelled) return;
        setSources(data.sources || []);
        setSourcesState('done');
      })
      .catch(() => !cancelled && setSourcesState('error'));
    return () => {
      cancelled = true;
    };
  }, [details, token]);

  useEffect(() => {
    if (season === null) return;
    let cancelled = false;
    setEpisodesLoading(true);
    getSeason(token, season)
      .then((data) => !cancelled && setEpisodes(data.episodes || []))
      .catch(() => !cancelled && setEpisodes([]))
      .finally(() => !cancelled && setEpisodesLoading(false));
    return () => {
      cancelled = true;
    };
  }, [season, token]);

  const playableSources = useMemo(() => sources.filter((s) => !!s.id), [sources]);
  const seasonsWithLinks = useMemo(
    () => new Set(sources.filter((s) => typeof s.season === 'number').map((s) => s.season as number)),
    [sources]
  );

  async function playMovie() {
    if (!view || playableSources.length === 0) return;
    setPlayError(null);
    try {
      // Les jetons sont résolus au clic uniquement : aucun lien réel dans la page.
      const resolved = await Promise.allSettled(playableSources.map((s) => resolvePlayUrl(s.id as string)));
      const options = resolved
        .map((result, index) =>
          result.status === 'fulfilled'
            ? {
                url: result.value.url,
                player: playableSources[index].hoster || 'Lecteur',
                version: playableSources[index].lang || 'VF',
              }
            : null
        )
        .filter((option): option is { url: string; player: string; version: string } => !!option)
        .filter((option) => !option.player.toLowerCase().includes('premium'));
      if (options.length === 0) {
        setPlayError('Aucune source ne répond pour le moment.');
        return;
      }
      setPlayer({ title: view.title, options });
    } catch {
      setPlayError('Lecture indisponible pour le moment.');
    }
  }

  // « Regarder » depuis l'accueil : lancement dès que les sources sont prêtes.
  const autoplayDone = useRef(false);
  useEffect(() => {
    if (!state.autoplay || autoplayDone.current) return;
    if (view?.kind === 'movie' && sourcesState === 'done' && playableSources.length > 0) {
      autoplayDone.current = true;
      void playMovie();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourcesState, playableSources.length, view?.kind]);

  function onToggleFavorite() {
    if (!view) return;
    const added = toggleFavorite({
      type: view.kind,
      url: `/t/${token}`,
      title: view.title,
      cover: posterFor(view.poster, 'card'),
    });
    setIsFav(added);
  }

  if (error && !view) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar />
        <div className="container mx-auto px-4 pt-32 text-center">
          <p className="text-lg text-muted-foreground">{error}</p>
          <button onClick={() => navigate(-1)} className="glass-button mt-6 !px-6 !py-3">
            <ArrowLeft className="h-4 w-4" /> Retour
          </button>
        </div>
      </div>
    );
  }

  if (!view) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar />
        <div className="flex min-h-screen items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      </div>
    );
  }

  const backdrop = view.backdrops?.[0] || posterFor(view.poster, 'full');
  const runtime = formatRuntime(view.runtime_minutes);
  const hasTrailer = !!(view.trailer?.hls || view.trailer?.mp4);
  const isMovie = view.kind === 'movie';

  return (
    <div className="min-h-screen bg-background">
      <div className="ambient-glow" />
      <Navbar />

      <section className="hero-section">
        <div className="hero-backdrop">
          <img src={backdrop} alt="" decoding="async" style={{ objectFit: 'cover' }} />
        </div>
        <div className="hero-gradient" />

        <div className="hero-content min-h-[70vh] pt-28">
          <button onClick={() => navigate(-1)} className="glass-button mb-6 !px-4 !py-2 text-sm">
            <ArrowLeft className="h-4 w-4" /> Retour
          </button>

          <div className="flex flex-col gap-6 md:flex-row md:items-end">
            <img
              src={posterFor(view.poster, 'card')}
              alt={view.title}
              className="hidden w-48 shrink-0 rounded-[var(--radius-poster,10px)] shadow-2xl md:block"
            />
            <div className="min-w-0">
              <h1 className="mb-3 text-3xl font-bold leading-tight md:text-5xl">{view.title}</h1>
              {view.original_title && view.original_title !== view.title && (
                <p className="mb-3 text-sm text-muted-foreground">{view.original_title}</p>
              )}

              <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
                {typeof view.rating === 'number' && view.rating > 0 && (
                  <span className="glass-badge flex items-center gap-1.5">
                    <ImdbIcon className="h-3.5 w-3.5 text-primary" />
                    {view.rating.toFixed(1)}
                    {view.vote_count ? (
                      <span className="text-muted-foreground">· {view.vote_count.toLocaleString('fr-FR')}</span>
                    ) : null}
                  </span>
                )}
                {view.year && (
                  <span className="glass-badge">
                    {view.year}
                    {view.end_year && view.end_year !== view.year ? `–${view.end_year}` : ''}
                  </span>
                )}
                {runtime && <span className="glass-badge">{runtime}</span>}
                {view.certifications?.[0] && <span className="glass-badge">{view.certifications[0].split(':')[1]}</span>}
                {view.genres?.map((genre) => (
                  <span key={genre} className="glass-badge">{genre}</span>
                ))}
              </div>

              {view.synopsis && <p className="mb-6 max-w-2xl text-base text-muted-foreground md:text-lg">{view.synopsis}</p>}

              <div className="flex flex-wrap gap-3">
                {isMovie && (
                  <button
                    onClick={playMovie}
                    disabled={sourcesState !== 'done' || playableSources.length === 0}
                    className="glass-button-primary !px-8 !py-4 text-lg disabled:opacity-50"
                  >
                    {sourcesState === 'loading' ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <Play className="h-5 w-5 fill-current" />
                    )}
                    {sourcesState === 'loading'
                      ? 'Recherche des sources…'
                      : playableSources.length > 0
                        ? 'Regarder'
                        : 'Aucune source'}
                  </button>
                )}
                {hasTrailer && (
                  <button onClick={() => setShowTrailer(true)} className="glass-button !px-6 !py-4">
                    <Film className="h-5 w-5" /> Bande-annonce
                  </button>
                )}
                <button onClick={onToggleFavorite} className="glass-button !px-6 !py-4">
                  {isFav ? <Check className="h-5 w-5" /> : <Plus className="h-5 w-5" />}
                  {isFav ? 'Dans ma liste' : 'Ma liste'}
                </button>
              </div>

              {playError && <p className="mt-3 text-sm text-red-400">{playError}</p>}
              {isMovie && sourcesState === 'done' && playableSources.length > 0 && (
                <p className="mt-3 text-xs text-muted-foreground">
                  {playableSources.length} source{playableSources.length > 1 ? 's' : ''} disponible{playableSources.length > 1 ? 's' : ''}
                </p>
              )}
            </div>
          </div>
        </div>
      </section>

      <div className="relative z-10 mx-auto max-w-7xl space-y-12 px-4 pb-16 md:px-8">
        {view.kind === 'series' && details?.seasons && details.seasons.length > 0 && (
          <section>
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <h2 className="mr-2 text-xl font-bold md:text-2xl">Épisodes</h2>
              {details.seasons.map((n) => (
                <button
                  key={n}
                  onClick={() => setSeason(n)}
                  className={`rounded-full px-4 py-1.5 text-sm font-medium transition-all ${
                    season === n
                      ? 'bg-primary text-primary-foreground'
                      : 'border border-white/10 bg-white/5 text-white/70 hover:bg-white/10'
                  }`}
                >
                  Saison {n}
                  {seasonsWithLinks.has(n) && <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-[hsl(var(--live-green,142_71%_45%))] align-middle" />}
                </button>
              ))}
            </div>

            {episodesLoading ? (
              <div className="flex justify-center py-10">
                <Loader2 className="h-6 w-6 animate-spin text-primary" />
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {episodes.map((ep) => (
                  <article key={`${ep.season}-${ep.episode}`} className="overflow-hidden rounded-[var(--radius-card,14px)] border border-white/10 bg-white/[0.04]">
                    <div className="relative aspect-video bg-black/40">
                      {ep.still && <img src={ep.still} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />}
                      <span className="glass-badge absolute left-2 top-2 text-[10px]">Épisode {ep.episode}</span>
                    </div>
                    <div className="p-3">
                      <h3 className="line-clamp-1 text-sm font-semibold">{ep.title || `Épisode ${ep.episode}`}</h3>
                      {ep.synopsis && <p className="mt-1 line-clamp-3 text-xs text-muted-foreground">{ep.synopsis}</p>}
                    </div>
                  </article>
                ))}
              </div>
            )}
            <p className="mt-4 text-xs text-muted-foreground">
              La lecture par épisode arrive avec la prochaine mise à jour. Le point vert indique les saisons déjà trouvées chez nos sources.
            </p>
          </section>
        )}

        {view.cast && view.cast.length > 0 && (
          <section>
            <h2 className="mb-4 text-xl font-bold md:text-2xl">Distribution</h2>
            <div className="carousel-scroll gap-4">
              {view.cast.map((person, index) => (
                <div key={`${person.name}-${index}`} className="carousel-item w-28 shrink-0 text-center">
                  <div className="mx-auto mb-2 h-24 w-24 overflow-hidden rounded-full border border-white/10 bg-white/5">
                    {person.photo && <img src={person.photo} alt={person.name} loading="lazy" className="h-full w-full object-cover" />}
                  </div>
                  <p className="line-clamp-1 text-xs font-semibold">{person.name}</p>
                  {person.role && <p className="line-clamp-1 text-[11px] text-muted-foreground">{person.role}</p>}
                </div>
              ))}
            </div>
          </section>
        )}

        {view.backdrops && view.backdrops.length > 1 && (
          <section>
            <h2 className="mb-4 text-xl font-bold md:text-2xl">Images</h2>
            <div className="carousel-scroll gap-4">
              {view.backdrops.slice(1).map((src) => (
                <img key={src} src={src} alt="" loading="lazy" className="carousel-item h-40 w-72 shrink-0 rounded-[var(--radius-card,14px)] object-cover" />
              ))}
            </div>
          </section>
        )}
      </div>

      {showTrailer && hasTrailer && (
        <TrailerPlayer hls={view.trailer?.hls} mp4={view.trailer?.mp4} onClose={() => setShowTrailer(false)} />
      )}

      {player && (
        <PlayerModal
          isOpen
          onClose={() => setPlayer(null)}
          title={player.title}
          streamingOptions={player.options}
        />
      )}
    </div>
  );
}
