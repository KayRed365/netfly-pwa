import type { ReactNode, CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import {
  Users, Trophy, Star, MessageSquareQuote,
  Gauge, Music2, ShieldAlert, Film, Clapperboard, CalendarDays, Clock,
} from 'lucide-react';
import type { TitleExtra } from '@/lib/catalog-extra';

const nf = new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 });

function fmtDate(value?: string) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
}

function tone(score: number) {
  return score >= 61 ? 'critic-good' : score >= 40 ? 'critic-mixed' : 'critic-bad';
}

function ring(value: number): CSSProperties {
  return { ['--v' as string]: value } as CSSProperties;
}

/** Classifications d'age, France en premier. */
export function TitleCertificates({ extra }: { extra: TitleExtra | null }) {
  const list = extra?.certificates || [];
  if (!list.length) return null;
  return (
    <div className="cert-row mt-3 animate-fade-in">
      {list.slice(0, 4).map((c) => (
        <span key={c.country} className="cert">
          {c.rating}
          <small>{c.country}</small>
        </span>
      ))}
    </div>
  );
}

/**
 * Bloc "chiffres" commun aux deux fiches. Film : box-office + rentabilite.
 * Serie : succes & audience (au meme endroit, meme mise en page).
 */
export function TitleNumbers({ extra, kind }: { extra: TitleExtra | null; kind: 'movie' | 'series' }) {
  if (!extra) return null;
  const s = extra.success || {};
  const box = kind === 'movie' ? extra.box_office : undefined;
  const ratio = extra.glance?.profit_ratio;

  const success: { label: string; value: string; trend?: ReactNode }[] = [];
  if (s.votes) success.push({ label: 'Votes IMDb', value: nf.format(s.votes) });
  if (s.popularity_rank) {
    const t = s.popularity_trend;
    success.push({
      label: 'Popularité IMDb',
      value: `N° ${s.popularity_rank}`,
      trend: t && t.difference ? (
        <em className={t.direction === 'up' ? 'trend-up' : 'trend-down'}>
          {t.direction === 'up' ? '▲' : '▼'} {t.difference}
        </em>
      ) : undefined,
    });
  }
  if (s.top250) success.push({ label: kind === 'movie' ? 'Top 250 films' : 'Top 250 séries', value: `N° ${s.top250}` });
  if (s.awards && (s.awards.wins || s.awards.nominations)) {
    success.push({
      label: s.awards.highlight || 'Distinctions',
      value: `${s.awards.wins} prix · ${s.awards.nominations} nom.`,
    });
  }
  if (s.reviews) success.push({ label: 'Avis du public', value: nf.format(s.reviews) });
  if (kind === 'series' && s.renewal) success.push({ label: 'Statut', value: 'En diffusion' });

  const hasBox = !!(box && (box.budget || box.opening || box.worldwide));
  if (!hasBox && !success.length) return null;

  return (
    <section className="section">
      <div className="row-head">
        <h2 className="row-title">{kind === 'movie' ? 'Les chiffres du film' : 'Succès & audience'}</h2>
      </div>
      <div className="page-x grid gap-3 md:grid-cols-2">
        {hasBox && (
          <div className="facts-panel">
            <p className="panel-label"><Film className="h-4 w-4" strokeWidth={1.75} /> Box-office</p>
            <div className="stat-grid">
              {box!.budget && <div className="stat"><small>Budget</small><b>{box!.budget}</b></div>}
              {box!.opening && <div className="stat"><small>1er week-end</small><b>{box!.opening}</b></div>}
              {box!.worldwide && <div className="stat"><small>Monde</small><b>{box!.worldwide}</b></div>}
            </div>
            {typeof ratio === 'number' && ratio > 0 && (
              <div className="mt-4">
                <div className="flex items-baseline justify-between text-[12px] text-[#9a9a9a]">
                  <span>Rentabilité</span>
                  <span className="font-semibold text-[#f0d28f]">× {ratio.toLocaleString('fr-FR')}</span>
                </div>
                <div className="profit-bar"><i style={{ width: `${Math.min(100, (ratio / 10) * 100)}%` }} /></div>
              </div>
            )}
          </div>
        )}
        {success.length > 0 && (
          <div className="facts-panel">
            <p className="panel-label"><Trophy className="h-4 w-4" strokeWidth={1.75} /> {kind === 'movie' ? 'Succès' : 'Audience'}</p>
            <div className="stat-grid">
              {success.map((item) => (
                <div key={item.label} className="stat">
                  <small>{item.label}</small>
                  <b>{item.value}{item.trend}</b>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

/** Critiques : Metascore et Rotten Tomatoes, par saison pour une serie. */
export function TitleCritics({ extra, kind }: { extra: TitleExtra | null; kind: 'movie' | 'series' }) {
  if (!extra) return null;
  const c = extra.critics || {};
  const meta = typeof extra.metascore === 'number' ? extra.metascore : c.metascore;
  const metaAvg = typeof extra.metascore === 'number' ? !!extra.metascore_is_average : !!c.metascore_is_average;
  const tomato = c.tomatometer;
  const review = extra.audience_review;
  const seasons = (c.seasons || []).filter((s) => s.metascore || s.tomatometer);
  if (typeof meta !== 'number' && typeof tomato !== 'number' && !review) return null;

  return (
    <section className="section">
      <div className="row-head">
        <h2 className="row-title inline-flex items-center gap-2">
          <Gauge className="h-[1em] w-[1em] text-[var(--gold-solid)]" strokeWidth={1.75} />
          Critiques
        </h2>
      </div>
      <div className="page-x grid gap-3 md:grid-cols-2">
        {(typeof meta === 'number' || typeof tomato === 'number') && (
          <div className="facts-panel">
            <div className="flex flex-wrap gap-6">
              {typeof meta === 'number' && (
                <div className="critic">
                  <div className={`critic-ring ${tone(meta)}`} style={ring(meta)}><span>{meta}</span></div>
                  <p>Metascore<small>{metaAvg ? 'moyenne des saisons' : 'presse spécialisée'}</small></p>
                </div>
              )}
              {typeof tomato === 'number' && (
                <div className="critic">
                  <div className={`critic-ring ${tone(tomato)}`} style={ring(tomato)}><span>{tomato}%</span></div>
                  <p>Rotten Tomatoes<small>{c.tomatometer_is_average ? 'moyenne des saisons' : 'critiques positives'}</small></p>
                </div>
              )}
            </div>
            {kind === 'series' && seasons.length > 1 && (
              <div className="season-critics">
                {seasons.map((s) => (
                  <span key={s.season}>S{s.season}<b>{s.metascore ?? `${s.tomatometer}%`}</b></span>
                ))}
              </div>
            )}
          </div>
        )}
        {review && (
          <figure className="review-card">
            <p className="panel-label"><MessageSquareQuote className="h-4 w-4" strokeWidth={1.75} /> L’avis le plus utile</p>
            <blockquote>« {review.text} »</blockquote>
            <footer>
              {typeof review.rating === 'number' && (
                <>
                  <Star className="mr-1 inline h-3.5 w-3.5 text-[#f0d28f]" fill="currentColor" />
                  <b>{review.rating}/10</b> ·{' '}
                </>
              )}
              Spectateur IMDb
            </footer>
          </figure>
        )}
      </div>
    </section>
  );
}

/** Pendant film du panneau "La serie en un coup d'oeil". */
export function MovieGlancePanel({ extra }: { extra: TitleExtra | null }) {
  const g = extra?.glance;
  if (!g) return null;
  const prev = g.franchise?.previous;
  const next = g.franchise?.next;
  const hasDates = g.release_fr || g.release_world || g.runtime;
  if (!hasDates && !prev && !next) return null;

  return (
    <section className="section">
      <div className="row-head">
        <h2 className="row-title">Le film en un coup d’œil</h2>
      </div>
      <div className="page-x grid gap-3 md:grid-cols-2">
        {hasDates && (
          <div className="facts-panel">
            <p className="panel-label"><CalendarDays className="h-4 w-4" strokeWidth={1.75} /> Sortie</p>
            <div className="stat-grid">
              {g.release_fr && <div className="stat"><small>En France</small><b>{fmtDate(g.release_fr)}</b></div>}
              {g.release_world && <div className="stat"><small>Première mondiale</small><b>{fmtDate(g.release_world)}</b></div>}
              {g.runtime && (
                <div className="stat">
                  <small><Clock className="mr-1 inline h-3 w-3" />Durée</small>
                  <b>{Math.floor(g.runtime / 60)} h {String(g.runtime % 60).padStart(2, '0')}</b>
                </div>
              )}
            </div>
          </div>
        )}
        {(prev || next) && (
          <div className="facts-panel">
            <p className="panel-label"><Clapperboard className="h-4 w-4" strokeWidth={1.75} /> Saga</p>
            <div className="franchise">
              {prev && (
                <Link to={`/t/${prev.id}`}><small>Film précédent</small><b>{prev.title}{prev.year ? ` (${prev.year})` : ''}</b></Link>
              )}
              {next && (
                <Link to={`/t/${next.id}`}><small>Film suivant</small><b>{next.title}{next.year ? ` (${next.year})` : ''}</b></Link>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

/** Guide parental, bande originale et faux raccords, communs aux deux fiches. */
export function TitleMoreFacts({ extra }: { extra: TitleExtra | null }) {
  if (!extra) return null;
  const pg = (extra.parents_guide || []).filter((p) => p.level >= 0);
  const ost = extra.soundtrack || [];
  const goofs = extra.goofs || [];
  if (!pg.length && !ost.length && !goofs.length) return null;

  return (
    <section className="section">
      <div className="row-head">
        <h2 className="row-title">Bon à savoir</h2>
      </div>
      <div className="page-x grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {pg.length > 0 && (
          <div className="facts-panel">
            <p className="panel-label"><ShieldAlert className="h-4 w-4" strokeWidth={1.75} /> Guide parental</p>
            {pg.map((p) => (
              <div key={p.label} className="pg-row">
                <span>{p.label}</span>
                <div className={`pg-dots l${p.level}`}>
                  {[1, 2, 3].map((n) => <i key={n} className={n <= p.level ? 'on' : ''} />)}
                </div>
              </div>
            ))}
          </div>
        )}
        {ost.length > 0 && (
          <div className="facts-panel">
            <p className="panel-label"><Music2 className="h-4 w-4" strokeWidth={1.75} /> Bande originale</p>
            <ul className="ost">{ost.map((t) => <li key={t}>{t}</li>)}</ul>
          </div>
        )}
        {goofs.length > 0 && (
          <div className="facts-panel">
            <p className="panel-label"><Users className="h-4 w-4" strokeWidth={1.75} /> Faux raccords</p>
            <ul className="goof-list">{goofs.map((g, i) => <li key={i}>{g}</li>)}</ul>
          </div>
        )}
      </div>
    </section>
  );
}
