import { useState } from 'react';
import { Clock, CalendarClock, Play, Loader2, AlignLeft } from 'lucide-react';
import ImdbIcon from '@/components/ui/imdb-icon';
import EpisodeSheet, { formatAirDate, type EpisodeView } from '@/components/ui/episode-sheet';

/**
 * Rangée d'épisodes.
 *  - diffusé + source trouvée : bouton « Regarder » toujours visible sous la carte
 *  - diffusé sans source : image grisée + « Bientôt sur Netfly »
 *  - à venir : image grisée + « À venir · 12 déc. »
 * « Lire la suite » ouvre le résumé complet. La miniature n'est plus le seul
 * point d'entrée (pratique au tactile et quand les flux média arriveront).
 */
export default function EpisodeRow({
  episodes,
  seasonHasLinks,
  playableEpisodes,
  playingEpisode,
  onPlayEpisode,
}: {
  episodes: EpisodeView[];
  seasonHasLinks: boolean;
  playableEpisodes?: number[];
  playingEpisode?: number | null;
  onPlayEpisode?: (episode: number) => void;
}) {
  const [open, setOpen] = useState<EpisodeView | null>(null);
  const playable = new Set(playableEpisodes || []);

  return (
    <>
      <div className="row row-wide py-2">
        {episodes.map((ep) => {
          const upcoming = ep.status === 'upcoming' || ep.status === 'announced';
          const canPlay = playable.has(ep.episode) && !upcoming;
          const available = (seasonHasLinks || canPlay) && !upcoming;
          const date = formatAirDate(ep.air_date);
          const label = upcoming ? (date ? `À venir · ${date}` : 'À venir') : 'Bientôt sur Netfly';
          const busy = playingEpisode === ep.episode;
          return (
            <div key={`${ep.season}-${ep.episode}`} className="media-card episode-card group relative">
              <button
                type="button"
                onClick={() => setOpen(ep)}
                className="block w-full text-left"
                aria-label={`Voir le détail de l'épisode ${ep.episode}`}
              >
                <div className="media-card-image-wrapper wide">
                  {ep.still ? (
                    <img
                      src={ep.still}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className={`media-card-image transition-[filter,opacity] duration-500 ${
                        available ? '' : 'grayscale-[.85] opacity-60 group-hover:opacity-80'
                      }`}
                    />
                  ) : (
                    <div className="coming-soon">
                      {upcoming ? (
                        <CalendarClock className="h-5 w-5" strokeWidth={1.5} />
                      ) : (
                        <Clock className="h-5 w-5" strokeWidth={1.5} />
                      )}
                    </div>
                  )}
                  <span className="glass-badge absolute left-2 top-2 !text-[10px]">E{ep.episode}</span>
                  {typeof ep.rating === 'number' && ep.rating > 0 && (
                    <span className="card-rating !left-auto !right-2 !top-2">
                      <ImdbIcon className="h-2.5 w-2.5" />
                      {ep.rating.toFixed(1)}
                    </span>
                  )}
                  {!available && (
                    <span
                      className={`absolute bottom-2 left-2 rounded-full px-2 py-0.5 text-[9.5px] font-semibold uppercase tracking-[.12em] ${
                        upcoming ? 'bg-[rgba(210,174,109,.22)] text-[var(--gold-bright)]' : 'bg-black/60 text-white/60'
                      }`}
                    >
                      {label}
                    </span>
                  )}
                </div>
              </button>

              <div className="media-card-info">
                <h3 className="media-card-title">{ep.title || `Épisode ${ep.episode}`}</h3>
                {ep.synopsis && (
                  <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-muted-foreground">{ep.synopsis}</p>
                )}
                <div className="ep-actions">
                  {canPlay && onPlayEpisode && (
                    <button
                      type="button"
                      onClick={() => onPlayEpisode(ep.episode)}
                      disabled={busy}
                      className="ep-action play"
                      aria-label={`Regarder l'épisode ${ep.episode}`}
                    >
                      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5 fill-current" />}
                      Regarder
                    </button>
                  )}
                  {(ep.synopsis || ep.title) && (
                    <button type="button" onClick={() => setOpen(ep)} className="ep-action">
                      <AlignLeft className="h-3.5 w-3.5" strokeWidth={1.9} />
                      Lire la suite
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {open && (
        <EpisodeSheet
          episode={open}
          available={seasonHasLinks && open.status !== 'upcoming' && open.status !== 'announced'}
          playable={playable.has(open.episode) && open.status !== 'upcoming' && open.status !== 'announced'}
          loading={playingEpisode === open.episode}
          onPlay={() => onPlayEpisode?.(open.episode)}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}
