import { Play, Star } from 'lucide-react';
import type { LiveChannel, LiveNowNext } from '@/lib/api-live';
import { formatHours } from '@/lib/api-live';
import { CountryFlag } from '@/components/ui/channel-card';

/**
 * Phase 3 — carte chaîne enrichie (1.3) : miniature du programme en cours
 * (icône XMLTVFr, sinon logo de la chaîne sur dégradé), titre du programme,
 * horaire « 20:55 → 22:30 », barre de progression, badge sobre.
 *
 * Phase 3.1 (Bloc A.1) : le CLIC ouvre la FICHE de détail /live/<slug> —
 * le pop-up de lecture n'est plus le comportement par défaut : il devient le
 * raccourci secondaire du bouton lecture (onPlay, coin bas droit).
 */
interface CardProps {
  channel: LiveChannel;
  epg?: LiveNowNext | null;
  fav?: boolean;
  /** Ouvre la fiche de détail (comportement par défaut du clic). */
  onClick: (c: LiveChannel) => void;
  /** Raccourci secondaire : lecture directe en pop-up. */
  onPlay?: (c: LiveChannel) => void;
  onToggleFav?: (c: LiveChannel) => void;
}

export function LiveChannelCard({ channel, epg, fav, onClick, onPlay, onToggleFav }: CardProps) {
  const now = epg?.now || null;
  const thumb = now?.icon || channel.logo || '';
  const haveEpg = Boolean(epg && (now || epg.next));

  return (
    <div className="live-card-wrap" data-testid="live-card">
      <button type="button" className="live-card" onClick={() => onClick(channel)} aria-label={`${channel.name} — voir la fiche de la chaîne`}>
        <span className="live-card-thumb">
          {thumb ? (
            <img
              src={thumb}
              alt=""
              loading="lazy"
              decoding="async"
              className={now?.icon ? 'live-card-art' : 'live-card-logo'}
              onError={(e) => { (e.currentTarget as HTMLImageElement).style.opacity = '0'; }}
            />
          ) : (
            <span className="live-card-logo-fallback">{(channel.name || '?').slice(0, 2).toUpperCase()}</span>
          )}
          {!haveEpg && <span className="live-card-program">Programme non renseigné</span>}
          <span className="live-badge live-badge-sm"><span className="live-badge-dot" />Direct</span>
          {now && (
            <span className="live-progress live-progress-card" aria-hidden>
              <span className="live-progress-fill" style={{ width: `${now.progress_pct ?? 0}%` }} />
            </span>
          )}
        </span>
        <span className="live-card-info">
          <span className="live-card-name">
            {channel.country_code ? <CountryFlag code={channel.country_code} size="sm" /> : null}
            {channel.name}
          </span>
          {now ? (
            <span className="live-card-prog">
              <span className="live-card-prog-title">{now.title}</span>
              <span className="live-card-prog-hours">{formatHours(now.start, now.stop)}</span>
            </span>
          ) : (
            <span className="live-card-prog"><span className="live-card-prog-hours">{channel.category}</span></span>
          )}
        </span>
      </button>
      {onPlay && (
        <button
          type="button"
          className="live-play"
          onClick={(e) => { e.stopPropagation(); onPlay(channel); }}
          aria-label={`Regarder ${channel.name} en direct`}
          title="Regarder maintenant"
        >
          <Play className="h-3.5 w-3.5 fill-current" strokeWidth={1.8} />
        </button>
      )}
      {onToggleFav && (
        <button
          type="button"
          className={`live-fav ${fav ? 'on' : ''}`}
          onClick={(e) => { e.stopPropagation(); onToggleFav(channel); }}
          aria-pressed={fav}
          aria-label={fav ? `Retirer ${channel.name} des favoris` : `Ajouter ${channel.name} aux favoris`}
          title={fav ? 'Retirer des favoris' : 'Ajouter aux favoris'}
        >
          <Star className="h-4 w-4" strokeWidth={1.9} fill={fav ? 'currentColor' : 'none'} />
        </button>
      )}
    </div>
  );
}

interface RowProps {
  title: string;
  children: React.ReactNode;
  testId?: string;
}

/** Rangée horizontale (1.5) — défilement doux, sans pagination lourde. */
export function LiveRow({ title, children, testId }: RowProps) {
  return (
    <section className="live-row" data-testid={testId}>
      <h3 className="live-row-title">{title}</h3>
      <div className="live-row-track">{children}</div>
    </section>
  );
}

/** Squelette de rangée : mêmes dimensions que la rangée réelle (CLS < 0,1). */
export function LiveRowSkeleton({ title, testId }: { title: string; testId?: string }) {
  return (
    <section className="live-row" data-testid={testId} aria-hidden>
      <h3 className="live-row-title">{title}</h3>
      <div className="live-row-track">
        {Array.from({ length: 6 }).map((_, i) => (
          <div className="live-row-item" key={i}>
            <div className="live-card is-skeleton">
              <span className="skeleton block w-full" style={{ aspectRatio: '16 / 9', borderRadius: 0 }} />
              <span className="live-card-info">
                <span className="skeleton block h-3.5 w-2/3 rounded-full" />
                <span className="skeleton mt-2 block h-3 w-1/2 rounded-full" />
              </span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
