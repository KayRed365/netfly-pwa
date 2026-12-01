import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import Hls from 'hls.js';
import { ArrowLeft, Play, Film, Loader2, Plus, Check, X, Clock } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import ImdbIcon from '@/components/ui/imdb-icon';
import PlayerModal from '@/components/ui/player-modal';
import Lightbox, { type LightboxSource } from '@/components/ui/lightbox';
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

/** Bande-annonce IMDb lue directement (HLS ou MP4), sans passer par nos serveurs. */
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
    <div className="lightbox p-3" onClick={onClose}>
      <button onClick={onClose} className="glass-icon absolute right-4 top-4 z-10" aria-label="Fermer">
        <X className="h-5 w-5" strokeWidth={1.75} />
      </button>
      <div
        className="w-full max-w-5xl overflow-hidden rounded-[var(--radius-sheet)] border border-white/10 animate-scale-in"
        onClick={(e) => e.stopPropagation()}
      >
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

interface LightboxState {
  items: LightboxSource[];
  index: number;
  origin: DOMRect | null;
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
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);

  const view: TitleDetails | null = details || (state.preview as TitleDetails) || null;

  useEffect(() => {
    let cancelled = false;
    setDetails(null);
    setError(null);
    setSeason(null);
    setEpisodes([]);
    setSources([]);
    setSourcesState('idle');
    window.scrollTo({ top: 0 });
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

  function openLightbox(items: LightboxSource[], index: number, event: React.MouseEvent<HTMLElement>) {
    setLightbox({ items, index, origin: event.currentTarget.getBoundingClientRect() });
  }

  // Bouton retour : historique si on vient de l'app, sinon accueil.
  function goBack() {
    if (window.history.length > 1) navigate(-1);
    else navigate('/');
  }

  const backButton = (
    <button onClick={goBack} className="back-fab glass-icon" aria-label="Retour">
      <ArrowLeft className="h-5 w-5" strokeWidth={1.9} />
    </button>
  );

  if (error && !view) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar />
        {backButton}
        <div className="page-x pt-40 text-center">
          <p className="text-muted-foreground">{error}</p>
        </div>
      </div>
    );
  }

  if (!view) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar />
        {backButton}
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
  const gallery: LightboxSource[] = (view.backdrops || []).map((src) => ({ src, caption: view.title }));
  const castGallery: LightboxSource[] = (view.cast || [])
    .filter((p) => !!p.photo)
    .map((p) => ({ src: p.photo as string, caption: p.role ? `${p.name} · ${p.role}` : p.name }));
  const posterGallery: LightboxSource[] = [{ src: posterFor(view.poster, 'full'), caption: view.title }];
  const seasonHasLinks = season !== null && seasonsWithLinks.has(season);

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      {backButton}

      <section className="hero" style={{ height: 'auto', minHeight: 'min(78vh, 760px)' }}>
        <div className="hero-media">
          <img src={backdrop} alt="" decoding="async" fetchPriority="high" style={{ objectPosition: 'center 28%' }} />
        </div>
        <div className="hero-scrim" />

        <div
          className="relative z-10 flex min-h-[min(78vh,760px)] flex-col justify-end page-x"
          style={{ paddingTop: 'calc(var(--safe-top) + var(--nav-h) + 72px)', paddingBottom: 'clamp(28px, 4vh, 56px)' }}
        >
          <div className="flex flex-col gap-5 md:flex-row md:items-end">
            <button
              type="button"
              onClick={(e) => openLightbox(posterGallery, 0, e)}
              className="hidden w-[clamp(130px,12vw,200px)] shrink-0 overflow-hidden rounded-[var(--radius-poster)] shadow-2xl transition-transform duration-300 hover:scale-[1.03] md:block"
              aria-label="Agrandir l'affiche"
            >
              <img src={posterFor(view.poster, 'card')} alt={view.title} className="w-full" />
            </button>

            <div className="min-w-0 max-w-3xl">
              <h1 className="hero-title animate-fade-in-up">{view.title}</h1>
              {view.original_title && view.original_title !== view.title && (
                <p className="mt-1 text-[var(--fs-meta)] text-muted-foreground">{view.original_title}</p>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-1.5 animate-fade-in-up stagger-1">
                {typeof view.rating === 'number' && view.rating > 0 && (
                  <span className="glass-badge !text-[var(--gold-bright)]">
                    <ImdbIcon className="h-3 w-3" />
                    {view.rating.toFixed(1)}
                    {view.vote_count ? (
                      <span className="font-normal text-white/50">· {view.vote_count.toLocaleString('fr-FR')}</span>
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
                {view.kind === 'series' && details?.seasons?.length ? (
                  <span className="glass-badge">
                    {details.seasons.length} saison{details.seasons.length > 1 ? 's' : ''}
                  </span>
                ) : null}
                {view.certifications?.[0] && <span className="glass-badge">{view.certifications[0].split(':')[1]}</span>}
                {view.genres?.slice(0, 4).map((genre) => (
                  <span key={genre} className="glass-badge !text-white/70">{genre}</span>
                ))}
              </div>

              {view.synopsis && (
                <p className="mt-3 max-w-[62ch] text-[var(--fs-body)] leading-relaxed text-white/70 line-clamp-3 animate-fade-in-up stagger-2">
                  {view.synopsis}
                </p>
              )}

              <div className="mt-5 flex flex-wrap gap-2.5 animate-fade-in-up stagger-3">
                {isMovie && (
                  <button
                    onClick={playMovie}
                    disabled={sourcesState !== 'done' || playableSources.length === 0}
                    className="glass-button-primary disabled:opacity-50"
                    style={{ padding: '11px 24px' }}
                  >
                    {sourcesState === 'loading' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Play className="h-4 w-4 fill-current" />
                    )}
                    {sourcesState === 'loading'
                      ? 'Recherche des sources…'
                      : playableSources.length > 0
                        ? 'Regarder'
                        : 'Bientôt disponible'}
                  </button>
                )}
                {hasTrailer && (
                  <button onClick={() => setShowTrailer(true)} className="glass-button" style={{ padding: '11px 20px' }}>
                    <Film className="h-4 w-4" strokeWidth={1.75} /> Bande-annonce
                  </button>
                )}
                <button
                  onClick={onToggleFavorite}
                  className={`glass-button ${isFav ? 'glass-gold' : ''}`}
                  style={{ padding: '11px 20px' }}
                >
                  {isFav ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" strokeWidth={1.75} />}
                  {isFav ? 'Dans ma liste' : 'Ma liste'}
                </button>
              </div>

              {playError && <p className="mt-3 text-sm text-red-400">{playError}</p>}
              {isMovie && sourcesState === 'done' && playableSources.length > 0 && (
                <p className="mt-2.5 text-[11px] text-muted-foreground">
                  {playableSources.length} source{playableSources.length > 1 ? 's' : ''} disponible{playableSources.length > 1 ? 's' : ''}
                </p>
              )}
            </div>
          </div>
        </div>
      </section>

      <div className="relative z-10 pb-16 pt-6">
        {view.kind === 'series' && details?.seasons && details.seasons.length > 0 && (
          <section className="section">
            <div className="row-head !items-center">
              <h2 className="row-title">
                Épisodes
                {!episodesLoading && episodes.length > 0 && (
                  <span className="ml-2 text-[var(--fs-meta)] font-normal text-muted-foreground">
                    {episodes.length} épisode{episodes.length > 1 ? 's' : ''}
                  </span>
                )}
              </h2>
            </div>

            <div className="row !pb-3" style={{ ['--n' as string]: 'auto' }}>
              {details.seasons.map((n) => (
                <button
                  key={n}
                  onClick={() => setSeason(n)}
                  className={`filter-button !flex-none ${season === n ? 'active' : ''}`}
                >
                  Saison {n}
                  {seasonsWithLinks.has(n) && <span className="channel-live-dot" />}
                </button>
              ))}
            </div>

            <div className="row row-wide py-2">
              {episodesLoading
                ? Array.from({ length: 6 }).map((_, i) => (
                    <div key={i}>
                      <div className="skeleton aspect-video" />
                      <div className="mt-2 h-3 w-2/3 rounded-full bg-white/5" />
                    </div>
                  ))
                : episodes.map((ep) => {
                    const available = seasonHasLinks;
                    return (
                      <article key={`${ep.season}-${ep.episode}`} className="media-card">
                        <div className="media-card-image-wrapper wide">
                          {ep.still ? (
                            <button
                              type="button"
                              className="h-full w-full"
                              onClick={(e) =>
                                openLightbox(
                                  episodes.filter((x) => !!x.still).map((x) => ({ src: x.still as string, caption: `É${x.episode} · ${x.title || ''}` })),
                                  episodes.filter((x) => !!x.still).findIndex((x) => x.episode === ep.episode),
                                  e
                                )
                              }
                              aria-label={`Agrandir l'image de l'épisode ${ep.episode}`}
                            >
                              <img
                                src={ep.still}
                                alt=""
                                loading="lazy"
                                decoding="async"
                                className={`media-card-image ${available ? '' : 'grayscale-[.85] opacity-60'}`}
                              />
                            </button>
                          ) : (
                            <div className="coming-soon">
                              <Clock className="h-5 w-5" strokeWidth={1.5} />
                              <span className="text-[10px] font-semibold uppercase tracking-[.14em]">Bientôt</span>
                            </div>
                          )}
                          <span className="glass-badge absolute left-2 top-2 !text-[10px]">É{ep.episode}</span>
                          {typeof ep.rating === 'number' && ep.rating > 0 && (
                            <span className="card-rating !left-auto !right-2 !top-2">
                              <ImdbIcon className="h-2.5 w-2.5" />
                              {ep.rating.toFixed(1)}
                            </span>
                          )}
                          {!available && (
                            <span className="absolute bottom-2 left-2 rounded-full bg-black/60 px-2 py-0.5 text-[9.5px] font-semibold uppercase tracking-[.12em] text-white/60">
                              Coming soon
                            </span>
                          )}
                        </div>
                        <div className="media-card-info">
                          <h3 className="media-card-title">{ep.title || `Épisode ${ep.episode}`}</h3>
                          {ep.synopsis && <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-muted-foreground">{ep.synopsis}</p>}
                        </div>
                      </article>
                    );
                  })}
            </div>
            <p className="page-x mt-1 text-[11px] text-muted-foreground">
              Le point vert indique les saisons déjà trouvées chez nos sources. La lecture épisode par épisode arrive juste après.
            </p>
          </section>
        )}

        {gallery.length > 1 && (
          <section className="section">
            <div className="row-head">
              <h2 className="row-title">Images</h2>
            </div>
            <div className="row row-wide py-2">
              {gallery.map((item, index) => (
                <button
                  key={item.src}
                  type="button"
                  onClick={(e) => openLightbox(gallery, index, e)}
                  className="media-card"
                  aria-label={`Agrandir l'image ${index + 1}`}
                >
                  <div className="media-card-image-wrapper wide">
                    <img src={item.src} alt="" loading="lazy" decoding="async" className="media-card-image" />
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}

        {view.cast && view.cast.length > 0 && (
          <section className="section">
            <div className="row-head">
              <h2 className="row-title">Distribution</h2>
            </div>
            <div className="row py-2" style={{ ['--n' as string]: 'auto' }}>
              {view.cast.map((person, index) => {
                const photoIndex = castGallery.findIndex((p) => p.src === person.photo);
                return (
                  <div key={`${person.name}-${index}`} className="!flex-[0_0_clamp(76px,7vw,108px)] text-center">
                    <button
                      type="button"
                      disabled={!person.photo}
                      onClick={(e) => person.photo && openLightbox(castGallery, photoIndex, e)}
                      className="mx-auto mb-2 block aspect-square w-full overflow-hidden rounded-full border border-white/10 bg-white/5 transition-transform duration-300 hover:scale-105 hover:border-[rgba(210,174,109,.5)]"
                      aria-label={person.name}
                    >
                      {person.photo && <img src={person.photo} alt="" loading="lazy" className="h-full w-full object-cover" />}
                    </button>
                    <p className="line-clamp-1 text-[11px] font-semibold">{person.name}</p>
                    {person.role && <p className="line-clamp-1 text-[10px] text-muted-foreground">{person.role}</p>}
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>

      {lightbox && (
        <Lightbox
          items={lightbox.items}
          index={lightbox.index}
          origin={lightbox.origin}
          onClose={() => setLightbox(null)}
          onIndexChange={(index) => setLightbox((current) => (current ? { ...current, index, origin: null } : current))}
        />
      )}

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
