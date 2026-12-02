import { useEffect } from 'react';
import { X, CalendarClock, Clock, Play, Loader2 } from 'lucide-react';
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

/** Fond plein du panneau : le dégradé de l'image finit exactement sur cette couleur. */
const SHEET_BG = '#101010';

/**
 * Panneau de détail d'un épisode : texte complet, image en grand, date de
 * diffusion et lecture directe quand une source existe.
 *
 * Transition image → texte sans ligne : le panneau a un fond plein (plus de
 * verre translucide derrière l'image), le dégradé finit sur la même couleur
 * et l'image chevauche d'un pixel la zone de texte (pas d'arrondi sous-pixel).
 */
export default function EpisodeSheet({
  episode,
  available,
  playable,
  loading,
  onPlay,
  onClose,
}: {
  episode: EpisodeView;
  available: boolean;
  playable?: boolean;
  loading?: boolean;
  onPlay?: () => void;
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
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 backdrop-blur-md animate-fade-in"
      style={{
        paddingTop: 'max(16px, calc(env(safe-area-inset-top) + 12px))',
        paddingBottom: 'max(16px, calc(env(safe-area-inset-bottom) + 12px))',
        paddingLeft: 'max(12px, env(safe-area-inset-left))',
        paddingRight: 'max(12px, env(safe-area-inset-right))',
      }}
      onClick={onClose}
    >
      <div
        className="relative flex w-full max-w-2xl flex-col overflow-hidden rounded-[22px] border border-white/10 shadow-[0_24px_60px_rgba(0,0,0,.6)] animate-scale-in"
        style={{
          background: SHEET_BG,
          animationDuration: '320ms',
          maxHeight: 'calc(100dvh - max(32px, env(safe-area-inset-top) + env(safe-area-inset-bottom) + 24px))',
        }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={episode.title || `Épisode ${episode.episode}`}
      >
        <button onClick={onClose} className="glass-icon absolute right-3 top-3 z-10" aria-label="Fermer">
          <X className="h-5 w-5" strokeWidth={1.75} />
        </button>

        <div
          className="relative -mb-px w-full shrink-0 overflow-hidden"
          style={{ aspectRatio: '16 / 9', maxHeight: '38dvh', background: SHEET_BG }}
        >
          {episode.still ? (
            <img
              src={episode.still}
              alt=""
              className={`block h-full w-full object-cover transition-[filter] duration-500 ${available && !upcoming ? '' : 'grayscale-[.7]'}`}
            />
          ) : (
            <div className="coming-soon h-full">
              <Clock className="h-6 w-6" strokeWidth={1.5} />
            </div>
          )}
          <div
            className="pointer-events-none absolute inset-x-0 -bottom-px h-[55%]"
            style={{ background: `linear-gradient(to top, ${SHEET_BG} 0%, ${SHEET_BG}cc 30%, transparent 100%)` }}
          />
        </div>

        <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-6 pt-1 sm:px-6" style={{ background: SHEET_BG }}>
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
            {!upcoming && !playable && <span className="glass-badge !text-white/60">Bientôt sur Netfly</span>}
          </div>

          <h3 className="mt-3 text-[clamp(18px,1vw+12px,24px)] font-semibold leading-tight">
            {episode.title || `Épisode ${episode.episode}`}
          </h3>

          <p className="mt-2 whitespace-pre-line text-[var(--fs-body)] leading-relaxed text-white/75">
            {episode.synopsis || 'Résumé pas encore publié.'}
          </p>

          {playable && onPlay && (
            <button
              onClick={onPlay}
              disabled={loading}
              className="glass-button-primary mt-4 disabled:opacity-60"
              style={{ padding: '11px 24px' }}
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4 fill-current" />}
              {loading ? 'Préparation…' : 'Regarder cet épisode'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
