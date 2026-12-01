import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, Search, Film, Tv, Radio, Upload, Loader2, ChevronLeft, Globe } from 'lucide-react';
import { toast } from 'sonner';
import ImdbIcon from '@/components/ui/imdb-icon';
import { CountryFlag } from '@/components/ui/channel-card';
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
import CustomMediaTab from './CustomMediaTab';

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

/**
 * Sélecteur de contenu de la Watch Party.
 *
 * Catalogue IMDb (aucun résultat French-Stream), chaînes live servies par le
 * cache navigateur partagé avec la page Live (5 h), et flux extraits mis en
 * premier : un flux direct est le seul que la salle sache synchroniser.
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
  const [available, setAvailable] = useState<number[]>([]);
  const [loadingSeason, setLoadingSeason] = useState(false);

  // Live
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loadingLive, setLoadingLive] = useState(false);
  const [liveLoaded, setLiveLoaded] = useState(false);
  const [country, setCountry] = useState<string | null>(null);
  const [liveQuery, setLiveQuery] = useState('');
  const [liveLimit, setLiveLimit] = useState(60);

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

  const countries = useMemo(() => {
    const map = new Map<string, number>();
    channels.forEach((c) => {
      const code = countryOf(c);
      if (code) map.set(code, (map.get(code) || 0) + 1);
    });
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [channels]);

  const visibleChannels = useMemo(() => {
    const q = liveQuery.trim().toLowerCase();
    return channels.filter((c) => {
      if (country && countryOf(c) !== country) return false;
      if (q && !(c.name || '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [channels, country, liveQuery]);

  useEffect(() => setLiveLimit(60), [country, liveQuery]);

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
    } finally {
      setLoadingSeason(false);
    }
  }

  async function pickEpisode(n: number) {
    if (!series) return;
    setResolving(`ep-${n}`);
    try {
      const sources = await getEpisodeSources(series.id, season, n, {
        title: series.title,
        original_title: series.original_title,
        year: series.year,
      });
      const options: Array<{ url: string; player: string; version: string }> = [];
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

  function pickChannel(c: Channel) {
    const url = c.player_url || c.url;
    if (!url) {
      toast.error('Cette chaîne ne fournit pas de flux.');
      return;
    }
    onSelectContent({
      title: c.name,
      mediaUrl: url,
      mediaType: 'live',
      coverUrl: c.logo || '',
      streamingOptions: [{ url, player: 'Direct', version: 'Live' }],
    });
  }

  if (!isOpen) return null;

  const catalogTab = tab === 'movie' || tab === 'series';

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

              {tab === 'live' && countries.length > 0 && (
                <div className="flag-bar">
                  <button className={`flag-chip ${country === null ? 'on' : ''}`} onClick={() => setCountry(null)}>
                    <Globe className="h-3.5 w-3.5" /> Tous
                  </button>
                  {countries.slice(0, 40).map(([code, n]) => (
                    <button
                      key={code}
                      className={`flag-chip ${country === code ? 'on' : ''}`}
                      onClick={() => setCountry(country === code ? null : code)}
                      title={`${code} · ${n} chaînes`}
                    >
                      <CountryFlag code={code} size="sm" />
                      <span>{n}</span>
                    </button>
                  ))}
                </div>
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
                <div className="wp-ep-grid">
                  {available.map((n) => (
                    <button key={n} className="wp-ep" onClick={() => void pickEpisode(n)} disabled={resolving === `ep-${n}`}>
                      {resolving === `ep-${n}` ? <Loader2 className="h-4 w-4 animate-spin" /> : `Épisode ${n}`}
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : tab === 'custom' ? (
            <CustomMediaTab onSelect={(c) => onSelectContent(c as SelectedContent)} />
          ) : tab === 'live' ? (
            <>
              {visibleChannels.length > 0 ? (
                <>
                  <div className="wp-ch-grid">
                    {visibleChannels.slice(0, liveLimit).map((c, i) => {
                      const code = countryOf(c);
                      return (
                        <button key={`${c.name}-${i}`} className="wp-ch" onClick={() => pickChannel(c)}>
                          <span className="wp-ch-logo">
                            {c.logo ? <img src={c.logo} alt="" loading="lazy" decoding="async" /> : <Radio className="h-5 w-5 text-white/35" />}
                            {code && <CountryFlag code={code} size="sm" className="wp-ch-flag" />}
                          </span>
                          <span className="wp-ch-name">{c.name}</span>
                        </button>
                      );
                    })}
                  </div>

                  {visibleChannels.length > liveLimit && (
                    <div className="wp-more">
                      <button className="glass-button" onClick={() => setLiveLimit((v) => v + 60)}>
                        Afficher plus ({visibleChannels.length - liveLimit})
                      </button>
                      <button className="glass-button" onClick={() => setLiveLimit(visibleChannels.length)}>
                        Tout afficher
                      </button>
                    </div>
                  )}
                  {liveLimit > 60 && (
                    <div className="wp-more">
                      <button className="glass-button" onClick={() => setLiveLimit(60)}>Réduire</button>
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
