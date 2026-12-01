import { useEffect } from 'react';
import { X, CalendarClock, Clock } from 'lucide-react';
import ImdbIcon from '@/components/ui/imdb-icon';

export interface EpisodeView {
  season: number | string;
  episode: number;
  title?: string | null;
  synopsis?: string | null;
  still?: string | null;
  air_date?: string | null;
  rating?: number | null;
  status?: 'aired' | 'upcoming' | 'announced';
}

export function formatAirDate(date?: string | null) {
  if (!date) return null;
  const d = new Date(`${date}T12:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}

/**
 * Panneau de detail d'un episode : texte complet (plus de troncature), image en
 * grand, date de diffusion. Ouverture en fondu + zoom doux, fermeture par Echap
 * ou clic a cote.
 */
export default function EpisodeSheet({
  episode,
  available,
  onClose,
}: {
  episode: EpisodeView;
  available: boolean;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const date = formatAirDate(episode.air_date);
  const upcoming = episode.status === 'upcoming' || episode.status === 'announced';

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 p-0 backdrop-blur-md animate-fade-in sm:items-center sm:p-6"
      onClick={onClose}
    >
      <div
        className="glass relative w-full max-w-2xl overflow-hidden rounded-t-[22px] sm:rounded-[22px] animate-scale-in"
        style={{ animationDuration: '320ms' }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={episode.title || `Episode ${episode.episode}`}
      >
        <button onClick={onClose} className="glass-icon absolute right-3 top-3 z-10" aria-label="Fermer">
          <X className="h-5 w-5" strokeWidth={1.75} />
        </button>

        <div className="relative aspect-video w-full bg-[#121212]">
          {episode.still ? (
            <img
              src={episode.still}
              alt=""
              className={`h-full w-full object-cover transition-[filter] duration-500 ${available && !upcoming ? '' : 'grayscale-[.7]'}`}
            />
          ) : (
            <div className="coming-soon h-full">
              <Clock className="h-6 w-6" strokeWidth={1.5} />
            </div>
          )}
          <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-[#070707] to-transparent" />
        </div>

        <div className="max-h-[48vh] overflow-y-auto px-5 pb-6 pt-1 sm:px-6">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="glass-badge">
              S{episode.season} · É{episode.episode}
            </span>
            {typeof episode.rating === 'number' && episode.rating > 0 && (
              <span className="glass-badge !text-[var(--gold-bright)]">
                <ImdbIcon className="h-3 w-3" />
                {episode.rating.toFixed(1)}
              </span>
            )}
            {date && (
              <span className={`glass-badge ${upcoming ? 'glass-gold' : ''}`}>
                <CalendarClock className="h-3 w-3" />
                {upcoming ? `Sortie le ${date}` : date}
              </span>
            )}
            {!upcoming && !available && <span className="glass-badge !text-white/60">Bientôt sur Netfly</span>}
          </div>

          <h3 className="mt-3 text-[clamp(18px,1vw+12px,24px)] font-semibold leading-tight">
            {episode.title || `Épisode ${episode.episode}`}
          </h3>

          <p className="mt-2 text-[var(--fs-body)] leading-relaxed text-white/75">
            {episode.synopsis || 'Résumé pas encore publié.'}
          </p>
        </div>
      </div>
    </div>
  );
}
