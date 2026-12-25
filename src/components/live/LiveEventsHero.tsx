import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Flame, Play } from 'lucide-react';
import type { HotEvent } from '@/lib/api-live';
import { formatHours, hotEventStatus } from '@/lib/api-live';

/**
 * Bloc 6 (mission 24/12) — HERO basé sur les ÉVÉNEMENTS les plus chauds :
 * vraie image/affiche (TheSportsDB ou icône XMLTVFr), titre, heure, chaîne qui
 * diffuse, CTA « Regarder la chaîne ».
 *
 * Bloc F (mission Phase 3.3) — ROTATION AUTOMATIQUE remise :
 *  - ~9 s par événement, barre de progression DORÉE (couleur boutons « Regarder »,
 *    var(--gold-bright)) en bas du hero, qui se remplit de gauche à droite sur
 *    la durée d'affichage puis repart à 0 à chaque changement ;
 *  - pause au survol ET au focus clavier (l'utilisateur lit → le timer attend) ;
 *  - `prefers-reduced-motion` : AUCUNE rotation auto (navigation manuelle) ;
 *  - indicateurs discrets cliquables (points) + flèches ;
 *  - PAS de glow, PAS d'effet lumineux : une barre fine (3 px) linéaire.
 * Le reste du hero (image, titre, chaîne, heure, CTA) est inchangé — design validé.
 */
const ROTATE_MS = 9_000;

interface Props {
  events: HotEvent[];
  onWatch: (channelSlug: string, channelName: string) => void;
}

export default function LiveEventsHero({ events, onWatch }: Props) {
  const usable = events.filter((e) => e.image || e.fighters.length).slice(0, 5);
  const [idx, setIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  // Progression 0→100 sur ROTATE_MS : un state à 60 Hz coûterait trop — on
  // anime via requestAnimationFrame uniquement quand la rotation est active.
  const barRef = useRef<HTMLDivElement | null>(null);
  const reduced = useRef(false);

  useEffect(() => {
    try { reduced.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { reduced.current = false; }
  }, []);

  const goNext = useCallback(() => setIdx((i) => (i + 1) % Math.max(1, usable.length)), [usable.length]);

  useEffect(() => {
    if (!usable.length || reduced.current || paused) return;
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / ROTATE_MS);
      if (barRef.current) barRef.current.style.width = `${(p * 100).toFixed(1)}%`;
      if (p >= 1) { goNext(); return; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [idx, paused, usable.length, goNext]);

  // Changement manuel ou automatique : la barre repart de 0 (le useEffect
  // se réarme avec idx ; au premier frame la largeur est réinitialisée).
  useEffect(() => { if (barRef.current) barRef.current.style.width = '0%'; }, [idx]);

  if (!usable.length) return null;
  const ev = usable[Math.min(idx, usable.length - 1)];
  // Phase 3.5 (Bloc 3) — défense anti-crash : channels peut manquer sur une
  // donnée externe (TheSportsDB) → optional chaining, jamais de TypeError.
  const chan = ev.channels?.[0] || null;
  const img = ev.image || ev.fighters?.[0] || '';
  // Phase 4 (Bloc 2) — le badge « En direct » n'est JAMAIS déduit du seul
  // horaire théorique : sport_status est calculé côté serveur depuis le
  // statut DÉCLARÉ (TheSportsDB/ESPN) ou la grille EPG du diffuseur. Repli :
  // fenêtre → unknown (prudent, jamais un faux direct) pour les payloads
  // Phase ≤ 3.5 encore en cache.
  const status = hotEventStatus(ev, Date.now() / 1000);
  const isLive = status === 'live';

  return (
    <section
      className="live-hero live-hero-event"
      data-testid="live-events-hero"
      aria-label="Événement à la une"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
    >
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
          {!isLive && status === 'postponed' ? <span className="live-badge live-badge-muted">Reporté</span> : null}
          {!isLive && status === 'unknown' ? <span className="live-badge live-badge-muted">Statut inconnu</span> : null}
          {chan ? (
            <span className="live-hero-channel" data-testid="live-hot-channel">{chan.name}</span>
          ) : (
            <span className="live-hero-channel live-hero-channel-muted">
              {ev.broadcast === 'unverified' ? 'Diffusion non vérifiée' : 'Chaîne non diffusée sur Netfly'}
            </span>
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

        {/* Bloc F — indicateurs discrets + barre dorée (2 à 4 px, linéaire). */}
        {usable.length > 1 && (
          <div className="live-hero-dots" role="tablist" aria-label="Événements à la une" data-testid="live-hero-dots">
            {usable.map((e, i) => (
              <button
                key={`${e.title}-${i}`}
                type="button"
                role="tab"
                aria-selected={i === idx}
                aria-label={`Événement ${i + 1} : ${e.title}`}
                className={`live-hero-dot ${i === idx ? 'on' : ''}`}
                onClick={() => setIdx(i)}
                data-testid={`live-hero-dot-${i}`}
              />
            ))}
          </div>
        )}
        <div className="live-hero-progressbar" aria-hidden>
          <div ref={barRef} className="live-hero-progressbar-fill" data-testid="live-hero-rotate-bar" style={{ width: '0%' }} />
        </div>
      </div>
    </section>
  );
}
