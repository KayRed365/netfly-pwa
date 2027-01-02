import { useState, useEffect, type CSSProperties, type MouseEvent } from 'react';
import {
  Award, Quote, Sparkles, Clapperboard, ChevronDown,
  Tv, CalendarClock, Trophy, BarChart3, Radio,
} from 'lucide-react';
import TitleCard from '@/components/ui/title-card';
import type { LightboxSource } from '@/components/ui/lightbox';
import { certificationsOf, type TitleCard as CatalogTitleCard } from '@/lib/catalog';
import { filterForKids } from '@/lib/kids-filter';
import { normalizeSimilar, type TitleExtra, type SeriesInfo } from '@/lib/catalog-extra';

const GOLD_TEXT: CSSProperties = {
  background: 'linear-gradient(135deg,#8f6b2a,#f0d28f 45%,#b98c3e 70%,#e6c47e)',
  WebkitBackgroundClip: 'text',
  backgroundClip: 'text',
  color: 'transparent',
};

/**
 * Ligne de distinctions sous le titre de la fiche : classement Top 250,
 * recompenses, Metascore, statut de la serie. Rien n'est affiche si vide.
 */
export function TitleHonors({ extra }: { extra: TitleExtra | null }) {
  if (!extra) return null;
  const { ranking, awards, series } = extra;
  const metascore = typeof extra.metascore === 'number' ? extra.metascore : extra.critics?.metascore;
  const metaAvg = typeof extra.metascore === 'number' ? !!extra.metascore_is_average : !!extra.critics?.metascore_is_average;
  const hasSeriesPill = !!(series && (series.status || series.network));
  if (!ranking && !awards && typeof metascore !== 'number' && !hasSeriesPill) return null;

  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5 animate-fade-in">
      {series?.status && (
        <span className={`honor-pill ${series.running ? 'honor-gold' : ''}`}>
          <Radio className="h-3.5 w-3.5" strokeWidth={1.8} />
          {series.running ? 'En cours' : 'Terminée'}
          {series.premiered && ` · ${yearOf(series.premiered)}${series.ended ? `–${yearOf(series.ended)}` : ''}`}
        </span>
      )}
      {series?.network && (
        <span className="honor-pill">
          <Tv className="h-3.5 w-3.5" strokeWidth={1.8} />
          {series.network}
        </span>
      )}
      {ranking && (
        <span className="honor-pill honor-gold">
          <Sparkles className="h-3.5 w-3.5" strokeWidth={1.8} />
          N° {ranking.rank} du Top 250 IMDb
        </span>
      )}
      {awards && awards.highlight && awards.wins > 0 && (
        <span className="honor-pill honor-gold">
          <Award className="h-3.5 w-3.5" strokeWidth={1.8} />
          {awards.wins} {awards.highlight}
        </span>
      )}
      {awards && (awards.wins > 0 || awards.nominations > 0) && !awards.highlight && (
        <span className="honor-pill">
          <Award className="h-3.5 w-3.5" strokeWidth={1.8} />
          {awards.wins} prix · {awards.nominations} nominations
        </span>
      )}
      {awards && awards.highlight && awards.nominations > 0 && (
        <span className="honor-pill">{awards.nominations} nominations</span>
      )}
      {typeof metascore === 'number' && (
        <span className={`honor-pill metascore ${metascore >= 61 ? 'good' : metascore >= 40 ? 'mixed' : 'bad'}`}>
          <b>{metascore}</b> Metascore{metaAvg ? ' (moy.)' : ''}
        </span>
      )}
    </div>
  );
}

/** Accroche officielle, en italique sous le titre. */
export function TitleTagline({ extra }: { extra: TitleExtra | null }) {
  const line = extra?.taglines?.[0];
  if (!line) return null;
  return <p className="tagline animate-fade-in">« {line} »</p>;
}

type OpenImage = (items: LightboxSource[], index: number, event: MouseEvent<HTMLElement>) => void;

/**
 * Sections du bas de fiche, communes aux films et aux series :
 * createurs, repliques, anecdotes, coulisses, similaires, mots-cles.
 * Le box-office et le panneau serie sont rendus plus haut (blocs de parite).
 */
export function TitleExtrasSections({ extra, onOpenImage }: { extra: TitleExtra | null; onOpenImage?: OpenImage }) {
  const [triviaOpen, setTriviaOpen] = useState(false);
  if (!extra) return null;

  const trivia = extra.trivia || [];
  const quotes = extra.quotes || [];
  const specs = extra.specs;
  const creators = extra.creators || [];
  const creatorGallery: LightboxSource[] = creators
    .filter((p) => !!p.photo)
    .map((p) => ({ src: p.photo as string, caption: p.role ? `${p.name} · ${p.role}` : p.name }));
  const similar = normalizeSimilar(extra.similar);
  const visibleTrivia = triviaOpen ? trivia : trivia.slice(0, 2);

  const facts: { label: string; value: string }[] = [];
  if (specs?.countries?.length) facts.push({ label: 'Pays', value: specs.countries.join(', ') });
  if (specs?.languages?.length) facts.push({ label: 'Langues', value: specs.languages.join(', ') });
  if (specs?.locations?.length) facts.push({ label: 'Tournage', value: specs.locations.join(' · ') });
  if (specs?.companies?.length) facts.push({ label: 'Production', value: specs.companies.join(', ') });

  return (
    <>
      {creators.length > 0 && (
        <section className="section">
          <div className="row-head">
            <h2 className="row-title">Création</h2>
          </div>
          <div className="row py-2" style={{ ['--n' as string]: 'auto' }}>
            {creators.map((person) => {
              const photoIndex = person.photo ? creatorGallery.findIndex((p) => p.src === person.photo) : -1;
              return (
                <div key={person.name + person.role} className="!flex-[0_0_clamp(76px,7vw,108px)] text-center">
                  <button
                    type="button"
                    disabled={!person.photo || !onOpenImage}
                    onClick={(e) => person.photo && onOpenImage && onOpenImage(creatorGallery, photoIndex, e)}
                    className="mx-auto mb-2 block aspect-square w-full overflow-hidden rounded-full border border-white/10 bg-[#121212] transition-transform duration-300 hover:scale-105 hover:border-[rgba(210,174,109,.5)]"
                    aria-label={person.photo ? `Agrandir la photo de ${person.name}` : person.name}
                  >
                    {person.photo ? (
                      <img src={person.photo} alt="" loading="lazy" className="h-full w-full object-cover" />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center text-lg font-semibold text-[var(--gold-solid)]">
                        {person.name.slice(0, 1)}
                      </span>
                    )}
                  </button>
                  <p className="line-clamp-1 text-[11px] font-semibold">{person.name}</p>
                  {person.role && <p className="line-clamp-1 text-[10px] text-muted-foreground">{person.role}</p>}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {quotes.length > 0 && (
        <section className="section">
          <div className="row-head">
            <h2 className="row-title inline-flex items-center gap-2">
              <Quote className="h-[1em] w-[1em] text-[var(--gold-solid)]" strokeWidth={1.75} />
              Répliques cultes
            </h2>
          </div>
          <div className="row row-quotes py-1">
            {quotes.map((quote, index) => (
              <figure key={index} className="quote-card">
                <blockquote>{quote.text}</blockquote>
                {(quote.character || quote.episode) && (
                  <figcaption>
                    {quote.character ? `— ${quote.character}` : ''}
                    {quote.episode && <span className="quote-ep">{quote.episode}</span>}
                  </figcaption>
                )}
              </figure>
            ))}
          </div>
        </section>
      )}

      {trivia.length > 0 && (
        <section className="section">
          <div className="row-head">
            <h2 className="row-title inline-flex items-center gap-2">
              <Clapperboard className="h-[1em] w-[1em] text-[var(--gold-solid)]" strokeWidth={1.75} />
              Le saviez-vous ?
            </h2>
          </div>
          <div className="page-x">
            <ul className="trivia-list">
              {visibleTrivia.map((fact, index) => (
                <li key={index} className="trivia-item" style={{ animationDelay: `${index * 60}ms` }}>
                  {fact}
                </li>
              ))}
            </ul>
            {trivia.length > 2 && (
              <button onClick={() => setTriviaOpen((v) => !v)} className="glass-button mt-3 !py-2 !text-sm">
                <ChevronDown
                  className={`h-4 w-4 transition-transform duration-300 ${triviaOpen ? 'rotate-180' : ''}`}
                  strokeWidth={1.75}
                />
                {triviaOpen ? 'Moins d’anecdotes' : `${trivia.length - 2} anecdotes de plus`}
              </button>
            )}
          </div>
        </section>
      )}

      {facts.length > 0 && (
        <section className="section">
          <div className="row-head">
            <h2 className="row-title">En coulisses</h2>
          </div>
          <div className="page-x">
            <dl className="facts-panel">
              {facts.map((fact) => (
                <div key={fact.label} className="fact-row">
                  <dt>{fact.label}</dt>
                  <dd>{fact.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      )}

      <SimilarRow similar={similar} />

      {extra.keywords && extra.keywords.length > 0 && (
        <section className="section">
          <div className="page-x flex flex-wrap gap-1.5">
            {extra.keywords.map((word) => (
              <span key={word} className="keyword-chip">#{word}</span>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

/**
 * Rangée « Vous aimerez aussi ». Mission P1 (QA 2026-12-18) : sur un profil
 * restreint, la rangée est jugée par la MEME règle que la fiche (kidTitleAge,
 * verdict lu sur les certifications réelles — cache 1 h) : avant, des cartes
 * comme Toy Story 5 ou Phineas and Ferb s'affichaient puis affichaient
 * « Contenu masqué » au clic (clics fantômes). Profil non restreint : les
 * similaires passent inchangés (filterForKids ne filtre qu'un profil restreint).
 */
function SimilarRow({ similar }: { similar: CatalogTitleCard[] }) {
  const [shown, setShown] = useState<CatalogTitleCard[] | null>(null);
  const key = similar.map((s) => s.id).join('|');
  useEffect(() => {
    let cancelled = false;
    setShown(null);
    filterForKids(similar, certificationsOf)
      .then((v) => !cancelled && setShown(v))
      .catch(() => !cancelled && setShown(similar)); // verdict indisponible : comportement historique
    return () => {
      cancelled = true;
    };
  }, [key]);
  if (shown === null || shown.length === 0) return null;
  return (
    <section className="section">
      <div className="row-head">
        <h2 className="row-title">Vous aimerez aussi</h2>
      </div>
      <div className="row py-3">
        {shown.map((item) => (
          <TitleCard key={item.id} item={item} />
        ))}
      </div>
    </section>
  );
}

/**
 * Panneau propre aux series, au meme endroit que « Le film en un coup d'oeil » :
 * diffusion, episode le mieux note, prochain episode, note par saison.
 */
export function SeriesPanel({ series }: { series?: SeriesInfo | null }) {
  if (!series) return null;
  const top = series.top_episode;
  const next = series.next_episode;
  const seasons = (series.season_ratings || []).filter((s) => s.rating > 0);
  const best = seasons.reduce((m, s) => Math.max(m, s.rating), 0);
  const hasStats = series.episodes_total || series.premiered;
  if (!top && !next && seasons.length === 0 && !hasStats) return null;

  return (
    <section className="section">
      <div className="row-head">
        <h2 className="row-title">La série en un coup d’œil</h2>
      </div>
      <div className="page-x grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {hasStats && (
          <div className="facts-panel">
            <p className="panel-label"><Tv className="h-4 w-4" strokeWidth={1.75} /> Diffusion</p>
            <div className="grid grid-cols-2 gap-3">
              {series.network && <BoxStat label="Chaîne" value={series.network} />}
              {series.status && <BoxStat label="Statut" value={series.running ? 'En cours' : 'Terminée'} />}
              {series.premiered && <BoxStat label="Première" value={formatDate(series.premiered)} />}
              {series.ended && <BoxStat label="Fin" value={formatDate(series.ended)} />}
              {typeof series.episodes_total === 'number' && (
                <BoxStat
                  label="Épisodes"
                  value={
                    series.episodes_aired && series.episodes_aired < series.episodes_total
                      ? `${series.episodes_aired} / ${series.episodes_total} diffusés`
                      : `${series.episodes_total}`
                  }
                />
              )}
            </div>
          </div>
        )}

        {top && (
          <div className="facts-panel relative overflow-hidden">
            {top.still && (
              <img
                src={top.still}
                alt=""
                loading="lazy"
                className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-25"
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#121212] via-[#121212]/70 to-transparent" />
            <div className="relative">
              <p className="panel-label"><Trophy className="h-4 w-4" strokeWidth={1.75} /> Épisode le mieux noté</p>
              <p className="text-[13px] text-muted-foreground">
                S{top.season} · É{top.episode}
              </p>
              <p className="mt-0.5 line-clamp-2 text-[16px] font-semibold text-white">{top.title}</p>
              {typeof top.rating === 'number' && (
                <p className="mt-2 text-[22px] font-bold" style={GOLD_TEXT}>{top.rating.toFixed(1)}</p>
              )}
            </div>
          </div>
        )}

        {next && (
          <div className="facts-panel">
            <p className="panel-label"><CalendarClock className="h-4 w-4" strokeWidth={1.75} /> Prochain épisode</p>
            <p className="text-[13px] text-muted-foreground">
              S{next.season} · É{next.episode}
              {next.airdate && ` · ${formatDate(next.airdate)}`}
            </p>
            <p className="mt-0.5 line-clamp-1 text-[16px] font-semibold text-white">{next.title}</p>
            {next.overview && <p className="mt-1.5 line-clamp-3 text-[13px] text-white/70">{next.overview}</p>}
          </div>
        )}

        {seasons.length > 1 && (
          <div className="facts-panel md:col-span-2 xl:col-span-3">
            <p className="panel-label"><BarChart3 className="h-4 w-4" strokeWidth={1.75} /> Note par saison</p>
            <div className="flex h-[120px] items-end gap-2">
              {seasons.map((s) => (
                <div key={s.season} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                  <span className="text-[12px] font-semibold text-white">{s.rating.toFixed(1)}</span>
                  <div
                    className="w-full max-w-[44px] rounded-t-md transition-all duration-500"
                    style={{
                      height: `${Math.max(12, ((s.rating - 5) / 5) * 80)}px`,
                      background:
                        s.rating === best
                          ? 'linear-gradient(180deg,#f0d28f,#b98c3e)'
                          : 'rgba(255,255,255,.14)',
                    }}
                  />
                  <span className="text-[11px] text-muted-foreground">S{s.season}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function BoxStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className="truncate text-[15px] font-semibold text-white">{value}</p>
    </div>
  );
}

function yearOf(date: string): string {
  return date.slice(0, 4);
}

function formatDate(date: string): string {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
}
