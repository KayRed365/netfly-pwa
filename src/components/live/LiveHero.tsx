import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Play } from 'lucide-react';
import type { TrendingItem } from '@/lib/api-live';
import { formatHours, logoProxyUrl, liveNowNextAt, liveProgressPct, remainingLabel } from '@/lib/api-live';

interface Props {
  items: TrendingItem[];
  /** Profil Enfant : pas d'art du programme (2.4 — aucun ovale blanc, aucun bloc noir). */
  kidsMode?: boolean;
  /** Raccourci secondaire : lance la lecture en pop-up sans quitter la section. */
  onWatch: (ch: TrendingItem) => void;
  /** Clic sur la chaîne : ouvre la FICHE de détail /live/<slug> (Phase 3.1). */
  onOpen: (ch: TrendingItem) => void;
}

/**
 * Phase 3.1 (Bloc B.2) — hero Live refait : AÉRÉ et hiérarchisé.
 *  - une seule chaîne à la fois : la PLUS PERTINENTE (tête du classement
 *    « Chauds » du BFF, programme en cours) — plus AUCUNE rotation auto ;
 *  - navigation MANUELLE aux flèches discrètes si plusieurs chaînes chaudes ;
 *  - contenu aligné à gauche, largeur max ~640 px, voile dégradé bas (jamais
 *    de vert, jamais d'ovale — règle P2-12), mêmes typos/rayons que le hero VOD.
 */
export default function LiveHero({ items, kidsMode = false, onWatch, onOpen }: Props) {
  const usable = items.filter((i) => i.epg?.now).slice(0, 5);
  const [idx, setIdx] = useState(0);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  // Horloge douce (30 s — Bloc D) : progression et « X min restantes » restent
  // justes sans refetch ; now/next réalignés (programme terminé → suivant).
  useEffect(() => {
    const t = window.setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 30_000);
    return () => window.clearInterval(t);
  }, []);

  if (!usable.length) return null;
  const cur = usable[Math.min(idx, usable.length - 1)];
  const { now } = liveNowNextAt(cur.epg, nowSec);
  const thumb = (!kidsMode && now?.icon) || cur.logo || '';
  const pct = liveProgressPct(now, nowSec);

  return (
    <section className="live-hero" data-testid="live-hero" aria-label="Chaîne en vedette">
      <div className={`live-hero-media ${kidsMode ? 'no-art' : ''}`}>
        {thumb ? (
          <img
            src={thumb}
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
          <span className="live-badge"><span className="live-badge-dot" />En direct</span>
          <button type="button" className="live-hero-channel" onClick={() => onOpen(cur)} title="Voir la fiche de la chaîne">
            {cur.logo ? <img src={logoProxyUrl(cur.logo)} alt="" className="live-hero-logo" loading="lazy" decoding="async" /> : null}
            {cur.name}
            <ChevronRight className="h-3.5 w-3.5 opacity-60" strokeWidth={2} />
          </button>
        </div>

        <h2 className="live-hero-title">{now?.title || cur.name}</h2>
        {now?.desc ? <p className="live-hero-desc">{now.desc}</p> : null}

        <div className="live-hero-meta">
          <span>{formatHours(now?.start, now?.stop)}</span>
          {now?.category ? <span> · {now.category}</span> : null}
          {now ? <span> · {remainingLabel(now, nowSec)}</span> : null}
        </div>

        {now && (
          <div className="live-progress live-hero-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div className="live-progress-fill" style={{ width: `${pct}%` }} />
          </div>
        )}

        <div className="live-hero-actions">
          <button type="button" className="glass-button-primary live-watch" onClick={() => onWatch(cur)}>
            <Play className="h-4 w-4 fill-current" strokeWidth={1.8} />
            Regarder
          </button>
          {usable.length > 1 && (
            <div className="live-hero-nav" aria-label="Autres chaînes en vedette">
              <button
                type="button"
                className="glass-icon !h-8 !w-8"
                onClick={() => setIdx((i) => (i - 1 + usable.length) % usable.length)}
                aria-label="Chaîne en vedette précédente"
              >
                <ChevronLeft className="h-4 w-4" strokeWidth={2} />
              </button>
              <span className="live-hero-count">{idx + 1}/{usable.length}</span>
              <button
                type="button"
                className="glass-icon !h-8 !w-8"
                onClick={() => setIdx((i) => (i + 1) % usable.length)}
                aria-label="Chaîne en vedette suivante"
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
