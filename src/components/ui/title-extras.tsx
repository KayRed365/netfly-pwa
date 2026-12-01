import { useState } from 'react';
import { Award, Quote, Sparkles, Clapperboard, Coins, ChevronDown } from 'lucide-react';
import TitleCard from '@/components/ui/title-card';
import type { TitleExtra } from '@/lib/catalog-extra';

/**
 * Ligne de distinctions sous le titre de la fiche : classement Top 250,
 * recompenses, Metascore. Rien n'est affiche si IMDb ne renvoie rien.
 */
export function TitleHonors({ extra }: { extra: TitleExtra | null }) {
  if (!extra) return null;
  const { ranking, awards, metascore } = extra;
  if (!ranking && !awards && !metascore) return null;

  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5 animate-fade-in">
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
          <b>{metascore}</b> Metascore
        </span>
      )}
    </div>
  );
}

/** Accroche officielle du film, en italique sous le titre. */
export function TitleTagline({ extra }: { extra: TitleExtra | null }) {
  const line = extra?.taglines?.[0];
  if (!line) return null;
  return <p className="tagline animate-fade-in">« {line} »</p>;
}

/** Sections du bas de fiche : similaires, anecdotes, repliques, infos. */
export function TitleExtrasSections({ extra }: { extra: TitleExtra | null }) {
  const [triviaOpen, setTriviaOpen] = useState(false);
  if (!extra) return null;

  const trivia = extra.trivia || [];
  const quotes = extra.quotes || [];
  const box = extra.box_office;
  const specs = extra.specs;
  const visibleTrivia = triviaOpen ? trivia : trivia.slice(0, 2);

  const facts: { label: string; value: string }[] = [];
  if (specs?.countries?.length) facts.push({ label: 'Pays', value: specs.countries.join(', ') });
  if (specs?.languages?.length) facts.push({ label: 'Langues', value: specs.languages.join(', ') });
  if (specs?.locations?.length) facts.push({ label: 'Tournage', value: specs.locations.join(' · ') });
  if (specs?.companies?.length) facts.push({ label: 'Production', value: specs.companies.join(', ') });

  return (
    <>
      {extra.similar && extra.similar.length > 0 && (
        <section className="section">
          <div className="row-head">
            <h2 className="row-title">Vous aimerez aussi</h2>
          </div>
          <div className="row">
            {extra.similar.map((item) => (
              <TitleCard key={item.id} item={item} />
            ))}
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
                {quote.character && <figcaption>— {quote.character}</figcaption>}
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

      {(facts.length > 0 || box) && (
        <section className="section">
          <div className="row-head">
            <h2 className="row-title">En coulisses</h2>
          </div>
          <div className="page-x grid gap-3 md:grid-cols-2">
            {facts.length > 0 && (
              <dl className="facts-panel">
                {facts.map((fact) => (
                  <div key={fact.label} className="fact-row">
                    <dt>{fact.label}</dt>
                    <dd>{fact.value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {box && (box.budget || box.worldwide || box.opening) && (
              <div className="facts-panel">
                <p className="mb-3 inline-flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[.12em] text-[var(--gold-solid)]">
                  <Coins className="h-4 w-4" strokeWidth={1.75} /> Box-office
                </p>
                <div className="grid grid-cols-3 gap-3">
                  {box.budget && <BoxStat label="Budget" value={box.budget} />}
                  {box.opening && <BoxStat label="1er week-end" value={box.opening} />}
                  {box.worldwide && <BoxStat label="Monde" value={box.worldwide} />}
                </div>
              </div>
            )}
          </div>
        </section>
      )}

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

function BoxStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className="truncate text-[15px] font-semibold text-white">{value}</p>
    </div>
  );
}
