import { useState } from 'react';
import { Info, Play, Star } from 'lucide-react';
import type { LiveChannel, LiveNowNext } from '@/lib/api-live';
import { formatHours, logoProxyUrl, liveNowNextAt, liveProgressPct } from '@/lib/api-live';
import { CountryFlag } from '@/components/ui/channel-card';

/**
 * Phase 3.2 (mission 24/12 — Bloc 2) — carte chaîne SOBRE façon accueil VOD :
 *
 *  - AU REPOS : logo de la chaîne (JAMAIS la miniature du programme — c'était
 *    des dizaines d'images EPG chargées d'un coup → lag sur appareil modeste),
 *    nom, badge « Direct » discret, pays/catégorie minimal ;
 *  - DESKTOP (hover/focus) : la carte se RETOURNE (flip 3D) pour révéler le
 *    programme en cours (titre, horaires, progression), une description courte,
 *    la catégorie/pays et les boutons « Voir la fiche » / « Regarder » ;
 *    Phase 3.4 (Bloc B) : la MINIATURE du programme en cours se révèle en
 *    fondu progressif (dégradé « graduation » type Apple) pendant le survol —
 *    chargée UNIQUEMENT au survol (une requête par carte survolée, proxy BFF
 *    cache 7 j : zéro coût au repos, même sur la grille de 2 800 chaînes) ;
 *  - MOBILE (pas de hover) : carte légère, TAP = fiche /live/<slug> (l'info
 *    complète vit sur la fiche, validée) ;
 *  - les visuels du programme restent dans le HERO et la FICHE /live/<slug>
 *    (autorisés et souhaités — jamais au repos sur la grille).
 *
 * Phase 3.3 (Blocs B + D) : logo servi par le proxy BFF (WebP, cache 7 j) et
 * progression recalculée à chaque tick d'horloge (plus JAMAIS de barre figée
 * à 0 % — l'ancien `now.progress_pct` serveur était figé au moment du fetch).
 */
interface CardProps {
  channel: LiveChannel;
  epg?: LiveNowNext | null;
  fav?: boolean;
  /** Horloge partagée (tick 30 s du parent) : progression juste sans 60 intervalles. */
  nowSec?: number;
  /** Ouvre la fiche de détail (comportement par défaut du clic). */
  onClick: (c: LiveChannel) => void;
  /** Raccourci secondaire : lecture directe en pop-up. */
  onPlay?: (c: LiveChannel) => void;
  onToggleFav?: (c: LiveChannel) => void;
}

export function LiveChannelCard({ channel, epg, fav, nowSec, onClick, onPlay, onToggleFav }: CardProps) {
  // Bloc D — now/next réalignés sur l'horloge : un programme terminé laisse
  // place au suivant, la progression est recalculée (jamais figée au fetch).
  const t = nowSec ?? Math.floor(Date.now() / 1000);
  const { now } = liveNowNextAt(epg, t);
  const pct = now ? liveProgressPct(now, t) : 0;
  const slug = String(channel.slug || channel.newsid || channel.name);
  const goDetail = () => onClick(channel);
  // Phase 3.4 (Bloc B) — preview progressive : l'icône EPG du programme en
  // cours n'est montée qu'au premier survol/focus (dégradé d'apparition en
  // CSS). Une fois chargée elle reste (cache navigateur) — pas de re-fetch.
  const [previewOn, setPreviewOn] = useState(false);
  const previewUrl = now?.icon ? logoProxyUrl(now.icon, 256) : '';

  return (
    <div className="live-card-wrap" data-testid="live-card">
      <div
        className="live-flip"
        onMouseEnter={() => { if (previewUrl) setPreviewOn(true); }}
        onFocusCapture={() => { if (previewUrl) setPreviewOn(true); }}
      >
        {/* ---------- Face avant : sobre (logo + nom + badge) ---------- */}
        <button type="button" className="live-card" onClick={goDetail} aria-label={`${channel.name} — voir la fiche de la chaîne`}>
          <span className="live-card-thumb">
            {previewOn && previewUrl ? (
              <img
                src={previewUrl}
                alt=""
                loading="lazy"
                decoding="async"
                className="live-card-preview"
                data-testid="live-card-preview"
                onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
              />
            ) : null}
            <span className="live-card-preview-shade" aria-hidden />
            {channel.logo ? (
              <img
                src={logoProxyUrl(channel.logo)}
                alt=""
                width={96}
                height={54}
                loading="lazy"
                decoding="async"
                className="live-card-logo"
                onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = 'hidden'; }}
              />
            ) : (
              <span className="live-card-logo-fallback">{(channel.name || '?').slice(0, 2).toUpperCase()}</span>
            )}
            {channel.num ? <span className="live-card-num" data-testid="live-card-num" title={`Numéro ${channel.num}`}>{channel.num}</span> : null}
            <span className="live-badge live-badge-sm"><span className="live-badge-dot" />Direct</span>
            <span className="live-card-hint" aria-hidden><Info className="h-3.5 w-3.5" strokeWidth={1.9} /></span>
          </span>
          <span className="live-card-info">
            <span className="live-card-name">
              {channel.country_code ? <CountryFlag code={channel.country_code} size="sm" /> : null}
              {channel.name}
            </span>
            <span className="live-card-prog">
              <span className="live-card-prog-title">{channel.category}</span>
            </span>
          </span>
        </button>

        {/* ---------- Face arrière (hover/focus desktop) ---------- */}
        <div className="live-flip-back" aria-hidden={false}>
          <div className="live-flip-back-head">
            <span className="live-flip-back-name">
              {channel.country_code ? <CountryFlag code={channel.country_code} size="sm" /> : null}
              {channel.name}
            </span>
            <span className="live-badge live-badge-sm"><span className="live-badge-dot" />Direct</span>
          </div>
          <span className="live-flip-back-meta">{channel.category}{channel.country_code ? ` · ${channel.country_code}` : ''}</span>
          {now ? (
            <>
              <span className="live-flip-back-prog">
                <b className="live-flip-back-prog-title">{now.title}</b>
                <span className="live-flip-back-prog-hours">{formatHours(now.start, now.stop)}</span>
              </span>
              <span className="live-progress live-flip-progress" aria-hidden>
                <span className="live-progress-fill" style={{ width: `${pct}%` }} />
              </span>
              {now.desc ? <span className="live-flip-back-desc">{now.desc}</span> : null}
            </>
          ) : (
            <span className="live-flip-back-desc">Programme non renseigné pour le moment.</span>
          )}
          <div className="live-flip-back-actions">
            <button type="button" className="live-flip-watch" onClick={(e) => { e.stopPropagation(); onPlay?.(channel); }} aria-label={`Regarder ${channel.name} en direct`} data-testid="live-card-play">
              <Play className="h-3.5 w-3.5 fill-current" strokeWidth={1.8} /> Regarder
            </button>
            <button type="button" className="live-flip-detail" onClick={goDetail} data-testid="live-card-detail">
              Voir la fiche
            </button>
          </div>
        </div>
      </div>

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

/**
 * Phase 3.4 (Bloc D) — PAGINATION AVANCÉE de la grille TV en direct.
 * Remplace le chargement incrémental (« Charger les chaînes », source de bugs
 * de scroll) par un contrôle de page dans la DA Netfly : flèches ‹ ›, numéros
 * de page avec ellipses (1 … p-1 p p+1 … N), libellé « Page X sur Y · N chaînes ».
 * Accessible : aria-current sur la page courante, aria-labels explicites.
 */
export function LivePagination({ page, totalPages, total, onPage }: {
  page: number;
  totalPages: number;
  total: number;
  onPage: (p: number) => void;
}) {
  if (totalPages <= 1) return null;
  // Fenêtre de numéros : toujours 1 et N visibles, 2 voisins autour de p.
  const nums: (number | '…')[] = [];
  const win = [page - 1, page, page + 1].filter((p) => p >= 1 && p <= totalPages);
  let last = 0;
  for (const p of [1, ...win, totalPages]) {
    if (p - last > 1) nums.push('…');
    if (!nums.includes(p)) nums.push(p);
    last = p;
  }
  return (
    <nav className="live-pagination" data-testid="live-pagination" aria-label="Pagination des chaînes">
      <button
        type="button"
        className="live-page-arrow"
        onClick={() => onPage(page - 1)}
        disabled={page <= 1}
        aria-label="Page précédente"
        data-testid="live-page-prev"
      >
        ‹
      </button>
      {nums.map((n, i) =>
        n === '…' ? (
          <span key={`e${i}`} className="live-page-ellipsis" aria-hidden>…</span>
        ) : (
          <button
            key={n}
            type="button"
            className={`live-page-num ${n === page ? 'on' : ''}`}
            onClick={() => onPage(n)}
            aria-current={n === page ? 'page' : undefined}
            aria-label={`Page ${n}`}
            data-testid={`live-page-${n}`}
          >
            {n}
          </button>
        )
      )}
      <button
        type="button"
        className="live-page-arrow"
        onClick={() => onPage(page + 1)}
        disabled={page >= totalPages}
        aria-label="Page suivante"
        data-testid="live-page-next"
      >
        ›
      </button>
      <span className="live-page-label" data-testid="live-page-label">
        Page {page} sur {totalPages} · {total} chaînes
      </span>
    </nav>
  );
}
