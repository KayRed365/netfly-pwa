import { useEffect, useState } from 'react';
import { Play, Radio } from 'lucide-react';
import type { TrendingItem } from '@/lib/api-live';
import { formatHours } from '@/lib/api-live';

interface Props {
  items: TrendingItem[];
  /** Profil Enfant : pas d'art du programme (2.4 — aucun ovale blanc, aucun bloc noir). */
  kidsMode?: boolean;
  onWatch: (ch: TrendingItem) => void;
}

/**
 * Hero Live TV dédié (1.1) : met en avant une chaîne EN COURS (rangée
 * « Chauds » du BFF), avec miniature du programme, titre, description,
 * progression début→fin et rotation douce toutes les 9 s (fondu, pas de
 * clignotement : une seule opacité animée, aucun remontage d'img).
 */
export default function LiveHero({ items, kidsMode = false, onWatch }: Props) {
  const usable = items.filter((i) => i.epg?.now).slice(0, 5);
  const [idx, setIdx] = useState(0);
  const [shown, setShown] = useState(0); // index réellement affiché (fondu sortant)

  useEffect(() => {
    if (idx >= usable.length) setIdx(0);
  }, [idx, usable.length]);

  useEffect(() => {
    if (usable.length <= 1) return;
    const t = window.setInterval(() => setIdx((i) => (i + 1) % usable.length), 9000);
    return () => window.clearInterval(t);
  }, [usable.length]);

  // Fondu : on garde l'ancien contenu pendant la transition d'opacité.
  useEffect(() => {
    const t = window.setTimeout(() => setShown(idx), 260);
    return () => window.clearTimeout(t);
  }, [idx]);

  if (!usable.length) return null;
  const cur = usable[Math.min(idx, usable.length - 1)];
  const vis = usable[Math.min(shown, usable.length - 1)];
  const thumb = !kidsMode && vis.epg.now?.icon ? vis.epg.now.icon : vis.logo;
  const now = vis.epg.now;

  return (
    <section className="live-hero glass" data-testid="live-hero" aria-label="Chaîne en vedette">
      <div className={`live-hero-media ${kidsMode ? 'no-art' : ''}`}>
        {thumb ? (
          <img
            src={thumb}
            alt=""
            loading="eager"
            decoding="async"
            className={`live-hero-thumb ${idx === shown ? 'in' : ''}`}
            onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
          />
        ) : null}
        <div className="live-hero-fade" />
      </div>

      <div className="live-hero-body">
        <div className="live-hero-top">
          <span className="live-badge"><span className="live-badge-dot" />DIRECT</span>
          <span className="live-hero-channel">
            {vis.logo ? <img src={vis.logo} alt="" className="live-hero-logo" loading="lazy" /> : <Radio className="h-4 w-4 text-[var(--live-green)]" />}
            {vis.name}
          </span>
        </div>

        <h2 className="live-hero-title">{now?.title || vis.name}</h2>
        {now?.desc && <p className="live-hero-desc">{now.desc.slice(0, 160)}</p>}
        <div className="live-hero-meta">
          <span>{formatHours(now?.start, now?.stop)}</span>
          {now?.category ? <span> · {now.category}</span> : null}
        </div>

        {now && (
          <div className="live-progress" role="progressbar" aria-valuenow={now.progress_pct} aria-valuemin={0} aria-valuemax={100}>
            <div className="live-progress-fill" style={{ width: `${now.progress_pct ?? 0}%` }} />
          </div>
        )}

        <div className="live-hero-actions">
          <button type="button" className="glass-button-primary live-watch" onClick={() => onWatch(cur)}>
            <Play className="h-4 w-4 fill-current" strokeWidth={1.8} />
            Regarder
          </button>
          {usable.length > 1 && (
            <div className="live-hero-dots" aria-hidden>
              {usable.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  tabIndex={-1}
                  className={`live-dot ${i === idx ? 'on' : ''}`}
                  onClick={() => setIdx(i)}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
