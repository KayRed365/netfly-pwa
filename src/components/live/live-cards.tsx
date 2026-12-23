import { Star } from 'lucide-react';
import type { LiveChannel, LiveNowNext } from '@/lib/api-live';
import { formatHours } from '@/lib/api-live';
import { CountryFlag } from '@/components/ui/channel-card';

/**
 * Phase 3 — carte chaîne enrichie (1.3) : miniature du programme en cours
 * (icône XMLTVFr, sinon logo de la chaîne sur dégradé), titre du programme,
 * horaire « 20:55 → 22:30 », barre de progression, badge LIVE animé.
 * Clic = pop-up direct (1.4) ; étoile = favori Live (1.6).
 */
interface CardProps {
  channel: LiveChannel;
  epg?: LiveNowNext | null;
  fav?: boolean;
  onClick: (c: LiveChannel) => void;
  onToggleFav?: (c: LiveChannel) => void;
}

export function LiveChannelCard({ channel, epg, fav, onClick, onToggleFav }: CardProps) {
  const now = epg?.now || null;
  const thumb = now?.icon || channel.logo || '';
  const haveEpg = Boolean(epg && (now || epg.next));

  return (
    <div className="live-card-wrap" data-testid="live-card">
      <button type="button" className="live-card" onClick={() => onClick(channel)} aria-label={`${channel.name} — regarder en direct`}>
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
          <span className="live-badge live-badge-sm"><span className="live-badge-dot" />DIRECT</span>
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
