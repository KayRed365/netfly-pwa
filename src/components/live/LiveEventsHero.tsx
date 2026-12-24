import { useState } from 'react';
import { ChevronLeft, ChevronRight, Flame, Play } from 'lucide-react';
import type { HotEvent } from '@/lib/api-live';
import { formatHours } from '@/lib/api-live';

/**
 * Bloc 6 (mission 24/12) — HERO basé sur les ÉVÉNEMENTS les plus chauds :
 * vraie image/affiche (TheSportsDB ou icône XMLTVFr), titre, heure, chaîne qui
 * diffuse, CTA « Regarder la chaîne ». ZÉRO rotation automatique : navigation
 * MANUELLE aux flèches (indicateur 1/N), comme le hero Live validé.
 *
 * Hiérarchie identique au hero VOD / fiche Live : aéré, aligné à gauche,
 * voile dégradé, mêmes typos/rayons — jamais de néon.
 * Profil Enfant (kidsMode) : aucune image d'événement (règle 2.4) — le parent
 * LiveHero « sans art » reste utilisé dans ce cas.
 */
interface Props {
  events: HotEvent[];
  onWatch: (channelSlug: string, channelName: string) => void;
}

export default function LiveEventsHero({ events, onWatch }: Props) {
  const usable = events.filter((e) => e.image || e.fighters.length).slice(0, 5);
  const [idx, setIdx] = useState(0);
  if (!usable.length) return null;
  const ev = usable[Math.min(idx, usable.length - 1)];
  const chan = ev.channels[0] || null;
  const img = ev.image || ev.fighters[0] || '';
  const isLive = ev.start <= Date.now() / 1000 && ev.stop > Date.now() / 1000;

  return (
    <section className="live-hero live-hero-event" data-testid="live-events-hero" aria-label="Événement à la une">
      <div className="live-hero-media">
        {img ? (
          <img
            src={img}
            alt=""
            loading="eager"
            decoding="async"
            fetchPriority="high"
            onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
          />
        ) : null}
        <div className="live-hero-fade" />
      </div>

      <div className="live-hero-body">
        <div className="live-hero-top">
          <span className="live-hot-badge" data-testid="live-hot-badge"><Flame className="h-3.5 w-3.5" strokeWidth={1.9} />Événement chaud</span>
          {isLive ? <span className="live-badge"><span className="live-badge-dot" />En direct</span> : null}
          {chan ? (
            <span className="live-hero-channel" data-testid="live-hot-channel">{chan.name}</span>
          ) : (
            <span className="live-hero-channel live-hero-channel-muted">Chaîne non diffusée sur Netfly</span>
          )}
        </div>

        <h2 className="live-hero-title" data-testid="live-hot-title">{ev.title}</h2>

        <div className="live-hero-meta" data-testid="live-hot-when">
          <span>{formatHours(ev.start, ev.stop)}</span>
          {ev.league ? <span> · {ev.league}</span> : ev.sport ? <span> · {ev.sport}</span> : null}
          {isLive ? <span> · en cours</span> : null}
        </div>

        <div className="live-hero-actions">
          {chan ? (
            <button
              type="button"
              className="glass-button-primary live-watch"
              onClick={() => onWatch(String(chan.slug || chan.newsid || chan.name), chan.name)}
              data-testid="live-hot-watch"
            >
              <Play className="h-4 w-4 fill-current" strokeWidth={1.8} />
              Regarder la chaîne
            </button>
          ) : (
            <span className="live-hot-waiting" data-testid="live-hot-no-channel">Événement à venir — aucune chaîne de notre catalogue ne le diffuse pour l'instant.</span>
          )}
          {usable.length > 1 && (
            <div className="live-hero-nav" aria-label="Autres événements chauds">
              <button
                type="button"
                className="glass-icon !h-8 !w-8"
                onClick={() => setIdx((i) => (i - 1 + usable.length) % usable.length)}
                aria-label="Événement précédent"
              >
                <ChevronLeft className="h-4 w-4" strokeWidth={2} />
              </button>
              <span className="live-hero-count">{idx + 1}/{usable.length}</span>
              <button
                type="button"
                className="glass-icon !h-8 !w-8"
                onClick={() => setIdx((i) => (i + 1) % usable.length)}
                aria-label="Événement suivant"
              >
                <ChevronRight className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
