import { useState } from 'react';
import { Clock, CalendarClock } from 'lucide-react';
import ImdbIcon from '@/components/ui/imdb-icon';
import EpisodeSheet, { formatAirDate, type EpisodeView } from '@/components/ui/episode-sheet';

/**
 * Rangee d'episodes.
 *  - diffuse + source trouvee : couleurs normales
 *  - diffuse sans source : image grisee + "Bientot sur Netfly"
 *  - a venir (date future ou sans date) : image grisee + "A venir · 12 dec."
 * Un clic ouvre le panneau avec le resume complet (plus de texte tronque).
 */
export default function EpisodeRow({
  episodes,
  seasonHasLinks,
}: {
  episodes: EpisodeView[];
  seasonHasLinks: boolean;
}) {
  const [open, setOpen] = useState<EpisodeView | null>(null);

  return (
    <>
      <div className="row row-wide py-2">
        {episodes.map((ep) => {
          const upcoming = ep.status === 'upcoming' || ep.status === 'announced';
          const available = seasonHasLinks && !upcoming;
          const date = formatAirDate(ep.air_date);
          const label = upcoming ? (date ? `À venir · ${date}` : 'À venir') : 'Bientôt sur Netfly';
          return (
            <button
              type="button"
              key={`${ep.season}-${ep.episode}`}
              onClick={() => setOpen(ep)}
              className="media-card episode-card text-left"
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
                    {upcoming ? <CalendarClock className="h-5 w-5" strokeWidth={1.5} /> : <Clock className="h-5 w-5" strokeWidth={1.5} />}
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
                  <span
                    className={`absolute bottom-2 left-2 rounded-full px-2 py-0.5 text-[9.5px] font-semibold uppercase tracking-[.12em] ${
                      upcoming ? 'bg-[rgba(210,174,109,.22)] text-[var(--gold-bright)]' : 'bg-black/60 text-white/60'
                    }`}
                  >
                    {label}
                  </span>
                )}
              </div>
              <div className="media-card-info">
                <h3 className="media-card-title">{ep.title || `Épisode ${ep.episode}`}</h3>
                {ep.synopsis && (
                  <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-muted-foreground">{ep.synopsis}</p>
                )}
                {ep.synopsis && ep.synopsis.length > 90 && (
                  <span className="mt-1 inline-block text-[10.5px] font-semibold text-[var(--gold-solid)]">Lire la suite</span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {open && (
        <EpisodeSheet
          episode={open}
          available={seasonHasLinks && open.status !== 'upcoming' && open.status !== 'announced'}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}
