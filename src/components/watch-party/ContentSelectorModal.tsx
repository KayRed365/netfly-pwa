import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, Search, Film, Tv, Radio, Upload, Loader2, ChevronLeft, ChevronDown, Globe, Play} from 'lucide-react';
import { toast } from 'sonner';
import ImdbIcon from '@/components/ui/imdb-icon';
import ChannelCard, { CountryFlag } from '@/components/ui/channel-card';
import { type Channel } from '@/lib/api';
import { loadChannels, flattenChannels, countryOf } from '@/lib/channels';
import { extractedSources, type ExtractedSource } from '@/lib/extractors';
import {
  getSources,
  getTitle,
  getTrending,
  posterFor,
  resolvePlayUrl,
  searchTitles,
  type TitleCard,
  type TitleDetails,
} from '@/lib/catalog';
import { getEpisodeSources, getSeasonAvailable } from '@/lib/catalog-episodes';
import { getSeason, type Episode } from '@/lib/catalog';
import { resolveLiveMediaUrl } from '@/lib/api-live';
import CustomMediaTab from './CustomMediaTab';
import '@/styles/live.css';

interface SelectedContent {
  title: string;
  mediaUrl: string;
  mediaType: 'movie' | 'series' | 'live';
  coverUrl: string;
  streamingOptions?: Array<{ url: string; player: string; version: string }>;
  rawFile?: File;
}

interface ContentSelectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectContent: (content: SelectedContent) => void;
}

type Tab = 'movie' | 'series' | 'live' | 'custom';

const TABS: { id: Tab; label: string; icon: typeof Film }[] = [
  { id: 'movie', label: 'Films', icon: Film },
  { id: 'series', label: 'Séries', icon: Tv },
  { id: 'live', label: 'Live', icon: Radio },
  { id: 'custom', label: 'Mon fichier', icon: Upload },
];

const PAGE = 60;

/**
 * Sélecteur de contenu de la Watch Party.
 *
 * Catalogue IMDb (aucun résultat French-Stream), chaînes live servies par le
 * cache navigateur partagé avec la page Live (5 h) et affichées avec EXACTEMENT
 * les mêmes composants que la page Live TV (ChannelCard, pastilles pays,
 * puces de catégories). Flux extraits mis en premier : un flux direct est le
 * seul que la salle sache synchroniser.
 */
export default function ContentSelectorModal({ isOpen, onClose, onSelectContent }: ContentSelectorModalProps) {
  const [tab, setTab] = useState<Tab>('movie');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<TitleCard[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [resolving, setResolving] = useState<string | null>(null);

  // Séries : sélection saison puis épisode
  const [series, setSeries] = useState<TitleDetails | null>(null);
  const [season, setSeason] = useState(1);
  const [epDetails, setEpDetails] = useState<Episode[]>([]);
  const [preview, setPreview] = useState<Episode | null>(null);
  const [available, setAvailable] = useState<number[]>([]);
  const [loadingSeason, setLoadingSeason] = useState(false);

  // Live
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loadingLive, setLoadingLive] = useState(false);
  const [liveLoaded, setLiveLoaded] = useState(false);
  const [country, setCountry] = useState<string>('all');
  const [category, setCategory] = useState<string>('all');
  const [flagsOpen, setFlagsOpen] = useState(false);
  const [liveQuery, setLiveQuery] = useState('');
  const [liveLimit, setLiveLimit] = useState(PAGE);

  const liveStarted = useRef(false);

  /* ---------------- Catalogue films / séries ---------------- */

  const loadCatalog = useCallback(async (kind: 'movie' | 'series', q: string) => {
    setLoadingItems(true);
    try {
      const data = q.trim().length >= 2
        ? await searchTitles(q.trim(), kind)
        : await getTrending(kind, 24);
      setItems(data.items || []);
    } catch {
      setItems([]);
      toast.error('Catalogue indisponible pour le moment.');
    } finally {
      setLoadingItems(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen || (tab !== 'movie' && tab !== 'series')) return;
    const t = window.setTimeout(() => void loadCatalog(tab, query), query ? 350 : 0);
    return () => window.clearTimeout(t);
  }, [isOpen, tab, query, loadCatalog]);

  /* ---------------- Chaînes live ----------------
     Un seul chargement par ouverture. Aucune dépendance à `channels` :
     c'est ce qui annulait l'effet en cours et laissait le spinner tourner. */

  useEffect(() => {
    if (!isOpen) {
      liveStarted.current = false;
      return;
    }
    if (tab !== 'live' || liveStarted.current) return;
    liveStarted.current = true;

    let alive = true;
    setLoadingLive(true);
    loadChannels((fresh) => {
      if (alive) setChannels(flattenChannels(fresh));
    })
      .then(({ data }) => {
        if (alive) setChannels(flattenChannels(data));
      })
      .catch(() => {
        if (alive) toast.error('Chaînes indisponibles pour le moment.');
      })
      .finally(() => {
        // Toujours, même si l'effet a été relancé entre-temps.
        setLoadingLive(false);
        setLiveLoaded(true);
      });

    return () => {
      alive = false;
    };
  }, [isOpen, tab]);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    channels.forEach((c) => {
      const key = (c.category || 'Autres').trim();
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    return ['all', ...Array.from(counts.keys()).sort((a, b) => a.localeCompare(b, 'fr'))];
  }, [channels]);

  // Pays présents, triés par nombre de chaînes (même logique que la page Live)
  const countries = useMemo(() => {
    const map = new Map<string, number>();
    channels.forEach((c) => {
      if (category !== 'all' && (c.category || 'Autres').trim() !== category) return;
      const code = countryOf(c);
      if (code) map.set(code, (map.get(code) || 0) + 1);
    });
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [channels, category]);

  const visibleChannels = useMemo(() => {
    const q = liveQuery.trim().toLowerCase();
    return channels.filter((c) => {
      if (category !== 'all' && (c.category || 'Autres').trim() !== category) return false;
      if (country !== 'all' && countryOf(c) !== country) return false;
      if (q && !(c.name || '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [channels, country, category, liveQuery]);

  useEffect(() => setLiveLimit(PAGE), [country, category, liveQuery]);

  /* ---------------- Sélection ---------------- */

  /** Flux extraits d'abord (lisibles et synchronisables), pages d'hébergeur ensuite. */
  async function buildOptions(title: string, year: number | undefined, token: string, kind: 'movie' | 'series') {
    const options: Array<{ url: string; player: string; version: string }> = [];

    let extracted: ExtractedSource[] = [];
    try {
      extracted = await extractedSources({ title, year, kind });
    } catch {
      extracted = [];
    }
    extracted.forEach((s) => options.push({ url: s.url, player: s.hoster, version: s.lang || '' }));

    if (kind === 'movie') {
      try {
        const data = await getSources(token);
        for (const s of (data.sources || []).slice(0, 6)) {
          if (!s.id) continue;
          try {
            const play = await resolvePlayUrl(s.id);
            if (play?.url) options.push({ url: play.url, player: s.hoster || s.provider, version: s.lang || '' });
          } catch {
            /* source morte : on passe */
          }
        }
      } catch {
        /* pas de source classique */
      }
    }
    return options;
  }

  async function pickMovie(card: TitleCard) {
    setResolving(card.id);
    try {
      const options = await buildOptions(card.title, card.year, card.id, 'movie');
      if (!options.length) {
        toast.error('Aucune source lisible pour ce titre.');
        return;
      }
      onSelectContent({
        title: card.title,
        mediaUrl: options[0].url,
        mediaType: 'movie',
        coverUrl: posterFor(card.poster, 'card'),
        streamingOptions: options,
      });
    } finally {
      setResolving(null);
    }
  }

  async function openSeries(card: TitleCard) {
    setResolving(card.id);
    try {
      const details = await getTitle(card.id);
      setSeries(details);
      const first = details.seasons?.[0] || 1;
      setSeason(first);
      void loadSeason(details, first);
    } catch {
      toast.error('Fiche indisponible.');
    } finally {
      setResolving(null);
    }
  }

  async function loadSeason(details: TitleDetails, n: number) {
    setLoadingSeason(true);
    try {
      const eps = await getSeasonAvailable(details.id, n, {
        title: details.title,
        original_title: details.original_title,
        year: details.year,
      });
      setAvailable(eps);
      setEpDetails([]);
      setPreview(null);
      // P1-3 (Phase 5.5) : les cartes d'épisodes portent les VRAIES infos de
      // la fiche (titre, note, durée, synopsis, vignette) — comme la page détail.
      getSeason(details.id, n)
        .then((d) => setEpDetails(d.episodes || []))
        .catch(() => setEpDetails([]));
    } finally {
      setLoadingSeason(false);
    }
  }

  async function pickEpisode(n: number) {
    if (!series) return;
    setResolving(`ep-${n}`);
    try {
      const options: Array<{ url: string; player: string; version: string }> = [];
      try {
        const ext = await extractedSources({ title: series.title, year: series.year, kind: 'series', season, episode: n });
        ext.forEach((s) => options.push({ url: s.url, player: s.hoster, version: s.lang || '' }));
      } catch {
        /* pas de flux extrait */
      }
      const sources = await getEpisodeSources(series.id, season, n, {
        title: series.title,
        original_title: series.original_title,
        year: series.year,
      });
      for (const s of sources.slice(0, 6)) {
        try {
          const play = await resolvePlayUrl(s.id);
          if (play?.url) options.push({ url: play.url, player: s.hoster, version: s.lang || '' });
        } catch {
          /* source morte */
        }
      }
      if (!options.length) {
        toast.error('Aucune source pour cet épisode.');
        return;
      }
      onSelectContent({
        title: `${series.title} · S${season}E${n}`,
        mediaUrl: options[0].url,
        mediaType: 'series',
        coverUrl: posterFor(series.poster, 'card'),
        streamingOptions: options,
      });
    } finally {
      setResolving(null);
    }
  }

  // Phase 5.2 (P1-3) — chaîne live : `player_url` n'est plus exposé par le BFF
  // (Phase 5.1 — clé Northlive jamais en clair). Résolution via /v2/live/stream
  // au moment du choix ; les canaux plugin (URL directe) passent sans résolution.
  async function pickChannel(c: Channel) {
    setResolving('chan');
    try {
      const url = await resolveLiveMediaUrl(c);
      if (!url) {
        toast.error('Flux de la chaîne indisponible — réessaie dans quelques secondes.');
        return;
      }
      onSelectContent({
        title: c.name,
        mediaUrl: url,
        mediaType: 'live',
        coverUrl: c.logo || '',
        streamingOptions: [{ url, player: 'Direct', version: 'Live' }],
      });
    } finally {
      setResolving(null);
    }
  }

  if (!isOpen) return null;

  return (
    <div className="wp-modal" role="dialog" aria-modal="true" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="wp-sheet wp-sheet-lg glass" onClick={(e) => e.stopPropagation()}>
        {/* En-tête figé : les cartes ne peuvent plus passer par-dessus */}
        <header className="wp-pick-head">
          <div className="flex items-center gap-2">
            {series ? (
              <button className="glass-icon !h-9 !w-9" onClick={() => setSeries(null)} aria-label="Retour">
                <ChevronLeft className="h-4 w-4" />
              </button>
            ) : null}
            <h2 className="flex-1 truncate text-[15px] font-semibold">
              {series ? series.title : 'Choisir un contenu'}
            </h2>
            <button className="glass-icon !h-9 !w-9" onClick={onClose} aria-label="Fermer">
              <X className="h-4 w-4" />
            </button>
          </div>

          {!series && (
            <>
              <div className="wp-tabs">
                {TABS.map(({ id, label, icon: Icon }) => (
                  <button key={id} className={`filter-button ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>
                    <Icon className="h-3.5 w-3.5" /> {label}
                  </button>
                ))}
              </div>

              {tab !== 'custom' && (
                <label className="wp-search">
                  <Search className="h-4 w-4 text-white/40" />
                  <input
                    value={tab === 'live' ? liveQuery : query}
                    onChange={(e) => (tab === 'live' ? setLiveQuery(e.target.value) : setQuery(e.target.value))}
                    placeholder={tab === 'live' ? 'Rechercher une chaîne…' : 'Rechercher un titre…'}
                    aria-label="Rechercher"
                  />
                </label>
              )}
            </>
          )}
        </header>

        <div className="wp-pick-body">
          {/* ---------- Série : saisons puis épisodes ---------- */}
          {series ? (
            <>
              <div className="wp-tabs">
                {(series.seasons?.length ? series.seasons : [1]).map((n) => (
                  <button
                    key={n}
                    className={`filter-button ${season === n ? 'active' : ''}`}
                    onClick={() => {
                      setSeason(n);
                      void loadSeason(series, n);
                    }}
                  >
                    Saison {n}
                  </button>
                ))}
              </div>

              {loadingSeason ? (
                <p className="wp-empty"><Loader2 className="h-4 w-4 animate-spin" /> Recherche des épisodes…</p>
              ) : available.length === 0 ? (
                <p className="wp-empty">Aucun épisode disponible pour cette saison.</p>
              ) : (
                <>
                <div className="wp-ep-grid">
                  {available.map((n) => {
                    const ep = epDetails.find((e) => e.episode === n);
                    return (
                      <button
                        key={n}
                        className={`wp-ep-card ${preview?.episode === n ? 'sel' : ''}`}
                        onClick={() => setPreview(ep || ({ episode: n } as Episode))}
                        disabled={resolving === `ep-${n}`}
                        data-testid={`wp-ep-card-${n}`}
                      >
                        {ep?.still && <img src={ep.still} alt="" loading="lazy" />}
                        <span className="wp-ep-t">
                          <strong>Épisode {n}</strong>
                          {ep?.title ? <em>{ep.title}</em> : null}
                          {typeof ep?.rating === 'number' ? <small>★ {ep.rating}</small> : null}
                          {ep?.runtime ? <small>{ep.runtime} min</small> : null}
                        </span>
                        {ep?.synopsis ? <span className="wp-ep-s">{ep.synopsis}</span> : null}
                        {resolving === `ep-${n}` && <Loader2 className="h-4 w-4 animate-spin" />}
                      </button>
                    );
                  })}
                </div>
                {preview && (
                  <div className="wp-ep-preview glass" role="dialog" aria-label={`Épisode ${preview.episode}`}>
                    <button className="glass-icon" aria-label="Fermer" onClick={() => setPreview(null)}><X className="h-4 w-4" /></button>
                    {preview.still && <img src={preview.still} alt="" loading="lazy" />}
                    <div className="min-w-0">
                      <p className="font-semibold">Épisode {preview.episode}{preview.title ? ` · ${preview.title}` : ''}</p>
                      <p className="text-[11px] text-white/55">{[preview.rating != null ? `★ ${preview.rating}` : null, preview.runtime ? `${preview.runtime} min` : null, preview.air_date].filter(Boolean).join(' · ')}</p>
                      <p className="mt-1 text-[var(--fs-meta)] text-white/70">{preview.synopsis || 'Synopsis indisponible.'}</p>
                      <button
                        className="glass-button glass-gold mt-3"
                        disabled={resolving === `ep-${preview.episode}`}
                        onClick={() => void pickEpisode(preview.episode)}
                        data-testid="wp-ep-play"
                      >
                        {resolving === `ep-${preview.episode}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />} Regarder cet épisode
                      </button>
                    </div>
                  </div>
                )}
                </>
              )}
            </>
          ) : tab === 'custom' ? (
            <CustomMediaTab onSelect={(c) => onSelectContent(c as SelectedContent)} />
          ) : tab === 'live' ? (
            <>
              {/* Même barre de pays que la page Live TV */}
              {countries.length > 0 && (
                <section className="glass mb-3 rounded-[18px] p-2.5">
                  <div className="mb-1.5 flex items-center justify-between px-1.5">
                    <span className="flex items-center gap-1.5 text-[var(--fs-meta)] text-muted-foreground">
                      <Globe className="h-3.5 w-3.5" strokeWidth={1.8} />
                      Trier par pays
                    </span>
                    {countries.length > 8 && (
                      <button
                        onClick={() => setFlagsOpen((v) => !v)}
                        className="flex items-center gap-1 rounded-full border border-white/10 bg-white/[.04] px-2.5 py-1 text-[11px] text-white/70 transition-colors hover:text-white"
                      >
                        {flagsOpen ? 'Réduire' : `Tout afficher (${countries.length})`}
                        <ChevronDown className={`h-3 w-3 transition-transform duration-300 ${flagsOpen ? 'rotate-180' : ''}`} />
                      </button>
                    )}
                  </div>
                  <div className={`flag-bar ${flagsOpen ? 'open' : ''}`}>
                    <button
                      onClick={() => setCountry('all')}
                      className={`flag-pill ${country === 'all' ? 'on' : ''}`}
                      aria-pressed={country === 'all'}
                    >
                      <span className="flag-pill-globe"><Globe className="h-4 w-4" strokeWidth={1.8} /></span>
                      <span className="flag-pill-label">Tous</span>
                    </button>
                    {countries.map(([code, n]) => (
                      <button
                        key={code}
                        onClick={() => setCountry((c) => (c === code ? 'all' : code))}
                        className={`flag-pill ${country === code ? 'on' : ''}`}
                        aria-pressed={country === code}
                        title={`${code} · ${n} chaînes`}
                      >
                        <CountryFlag code={code} size="md" />
                        <span className="flag-pill-label">{code} · {n}</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* Mêmes puces de catégories */}
              {categories.length > 1 && (
                <div className="mb-4 flex gap-2 overflow-x-auto pb-1" style={{ scrollbarWidth: 'none' }}>
                  {categories.map((c) => (
                    <button
                      key={c}
                      onClick={() => setCategory(c)}
                      className={`filter-button !flex-none ${category === c ? 'active' : ''}`}
                    >
                      {c === 'all' ? 'Toutes' : c}
                    </button>
                  ))}
                </div>
              )}

              {visibleChannels.length > 0 ? (
                <>
                  <div className="grid-channels">
                    {visibleChannels.slice(0, liveLimit).map((c, i) => (
                      <ChannelCard
                        key={c.newsid || `${c.name}-${c.player_url}-${i}`}
                        channel={c}
                        onClick={(ch) => void pickChannel(ch)}
                      />
                    ))}
                  </div>

                  {visibleChannels.length > liveLimit && (
                    <div className="wp-more">
                      <button className="glass-button" onClick={() => setLiveLimit((v) => v + PAGE)}>
                        Afficher plus ({visibleChannels.length - liveLimit})
                      </button>
                      <button className="glass-button" onClick={() => setLiveLimit(visibleChannels.length)}>
                        Tout afficher
                      </button>
                    </div>
                  )}
                  {liveLimit > PAGE && (
                    <div className="wp-more">
                      <button className="glass-button" onClick={() => setLiveLimit(PAGE)}>Réduire</button>
                    </div>
                  )}
                </>
              ) : loadingLive && !liveLoaded ? (
                <p className="wp-empty"><Loader2 className="h-4 w-4 animate-spin" /> Chargement des chaînes…</p>
              ) : (
                <p className="wp-empty">
                  {channels.length === 0 ? 'Aucune chaîne disponible.' : 'Aucune chaîne ne correspond à ce filtre.'}
                </p>
              )}
            </>
          ) : (
            <>
              {loadingItems && items.length === 0 ? (
                <p className="wp-empty"><Loader2 className="h-4 w-4 animate-spin" /> Chargement…</p>
              ) : items.length === 0 ? (
                <p className="wp-empty">Aucun résultat.</p>
              ) : (
                <div className="wp-pick-grid">
                  {items.map((card) => (
                    <button
                      key={card.id}
                      className="wp-pick"
                      onClick={() => (tab === 'series' ? void openSeries(card) : void pickMovie(card))}
                      disabled={resolving === card.id}
                    >
                      <span className="wp-pick-img">
                        <img src={posterFor(card.poster, 'card')} alt="" loading="lazy" decoding="async" />
                        {resolving === card.id && (
                          <span className="wp-pick-load"><Loader2 className="h-5 w-5 animate-spin" /></span>
                        )}
                      </span>
                      <span className="wp-pick-title">{card.title}</span>
                      <span className="wp-pick-meta">
                        {card.year ? <span>{card.year}</span> : null}
                        {typeof card.rating === 'number' && card.rating > 0 && (
                          <span className="inline-flex items-center gap-1">
                            <ImdbIcon className="h-3 w-auto" /> {card.rating.toFixed(1)}
                          </span>
                        )}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
