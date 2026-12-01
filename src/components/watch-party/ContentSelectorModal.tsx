import { useEffect, useMemo, useState } from 'react';
import { X, Search, Film, Tv, Radio, Upload, Loader2, ChevronLeft } from 'lucide-react';
import { toast } from 'sonner';
import ImdbIcon from '@/components/ui/imdb-icon';
import { getLiveChannels, type Channel } from '@/lib/api';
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

interface ContentSelectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectContent: (content: {
    title: string;
    mediaUrl: string;
    mediaType: 'movie' | 'series' | 'live';
    coverUrl: string;
    streamingOptions?: Array<{ url: string; player: string; version: string }>;
    rawFile?: File;
  }) => void;
}

type Tab = 'movie' | 'series' | 'live' | 'custom';

const TABS: { id: Tab; label: string; icon: typeof Film }[] = [
  { id: 'movie', label: 'Films', icon: Film },
  { id: 'series', label: 'Series', icon: Tv },
  { id: 'live', label: 'Live', icon: Radio },
  { id: 'custom', label: 'Mon fichier', icon: Upload },
];

/**
 * Selecteur de contenu de la Watch Party.
 * Catalogue IMDb (comme l'accueil), plus aucun French-Stream ici.
 *
 * Correctif : les chaines live ne s'affichaient jamais. L'API renvoie
 * { total, categories, all_channels } et le code lisait data.channels /
 * data.items, donc une liste systematiquement vide.
 */
export default function ContentSelectorModal({ isOpen, onClose, onSelectContent }: ContentSelectorModalProps) {
  const [tab, setTab] = useState<Tab>('movie');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<TitleCard[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [category, setCategory] = useState('all');
  const [loading, setLoading] = useState(false);
  const [resolving, setResolving] = useState<string | null>(null);
  const [picked, setPicked] = useState<TitleDetails | null>(null);
  const [season, setSeason] = useState<number | null>(null);
  const [available, setAvailable] = useState<number[]>([]);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setPicked(null);
    setSeason(null);
  }, [isOpen, tab]);

  useEffect(() => {
    if (!isOpen || tab === 'custom' || tab === 'live' || picked) return;
    let cancelled = false;
    setLoading(true);
    const term = query.trim();
    const run =
      term.length >= 2
        ? searchTitles(term).then((d) => (d.items || []).filter((i) => i.kind === tab))
        : getTrending(tab, 24).then((d) => d.items || []);
    const id = setTimeout(() => {
      run
        .then((list) => !cancelled && setItems(list))
        .catch(() => !cancelled && setItems([]))
        .finally(() => !cancelled && setLoading(false));
    }, term ? 400 : 0);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [isOpen, tab, query, picked]);

  useEffect(() => {
    if (!isOpen || tab !== 'live' || channels.length > 0) return;
    let cancelled = false;
    setLoading(true);
    getLiveChannels()
      .then((data: any) => {
        if (cancelled) return;
        const list: Channel[] = Array.isArray(data)
          ? data
          : data?.all_channels ||
            (data?.categories ? Object.values(data.categories).flat() : []) ||
            [];
        setChannels(list as Channel[]);
      })
      .catch(() => !cancelled && setChannels([]))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [isOpen, tab, channels.length]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    channels.forEach((c) => c.category && set.add(c.category));
    return ['all', ...Array.from(set).sort()];
  }, [channels]);

  const visibleChannels = useMemo(() => {
    const term = query.trim().toLowerCase();
    return channels
      .filter((c) => category === 'all' || c.category === category)
      .filter((c) => !term || (c.name || '').toLowerCase().includes(term))
      .slice(0, 120);
  }, [channels, category, query]);

  async function pickMovie(card: TitleCard) {
    setResolving(card.id);
    try {
      const data = await getSources(card.id);
      const playable = (data.sources || []).filter((s) => !!s.id);
      if (playable.length === 0) {
        toast.error('Aucune source disponible pour ce titre.');
        return;
      }
      const resolved = await Promise.allSettled(playable.map((s) => resolvePlayUrl(s.id as string)));
      const options = resolved
        .map((r, i) =>
          r.status === 'fulfilled'
            ? { url: r.value.url, player: playable[i].hoster || 'Lecteur', version: playable[i].lang || 'VF' }
            : null
        )
        .filter((o): o is { url: string; player: string; version: string } => !!o)
        .filter((o) => !o.player.toLowerCase().includes('premium'));
      if (options.length === 0) {
        toast.error('Aucune source ne repond pour le moment.');
        return;
      }
      onSelectContent({
        title: card.title,
        mediaUrl: options[0].url,
        mediaType: 'movie',
        coverUrl: posterFor(card.poster, 'card'),
        streamingOptions: options,
      });
    } catch {
      toast.error('Lecture indisponible pour le moment.');
    } finally {
      setResolving(null);
    }
  }

  async function pickSeries(card: TitleCard) {
    setResolving(card.id);
    try {
      const details = await getTitle(card.id);
      setPicked(details);
      const first = details.seasons?.[0] ?? 1;
      setSeason(first);
    } catch {
      toast.error('Fiche indisponible pour le moment.');
    } finally {
      setResolving(null);
    }
  }

  useEffect(() => {
    if (!picked || season === null) return;
    let cancelled = false;
    setAvailable([]);
    getSeasonAvailable(picked.id, season, {
      title: picked.title,
      original_title: picked.original_title,
      year: picked.year,
    })
      .then((list) => !cancelled && setAvailable(list))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [picked, season]);

  async function pickEpisode(episode: number) {
    if (!picked || season === null) return;
    setResolving(`ep-${episode}`);
    try {
      const sources = await getEpisodeSources(picked.id, season, episode, {
        title: picked.title,
        original_title: picked.original_title,
        year: picked.year,
      });
      if (sources.length === 0) {
        toast.error('Aucune source pour cet episode.');
        return;
      }
      const resolved = await Promise.allSettled(sources.map((s) => resolvePlayUrl(s.id)));
      const options = resolved
        .map((r, i) =>
          r.status === 'fulfilled'
            ? { url: r.value.url, player: sources[i].hoster || 'Lecteur', version: sources[i].lang || 'VF' }
            : null
        )
        .filter((o): o is { url: string; player: string; version: string } => !!o)
        .filter((o) => !o.player.toLowerCase().includes('premium'));
      if (options.length === 0) {
        toast.error('Aucune source ne repond pour cet episode.');
        return;
      }
      onSelectContent({
        title: `${picked.title} — S${season}E${episode}`,
        mediaUrl: options[0].url,
        mediaType: 'series',
        coverUrl: posterFor(picked.poster, 'card'),
        streamingOptions: options,
      });
    } catch {
      toast.error('Lecture indisponible pour le moment.');
    } finally {
      setResolving(null);
    }
  }

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-3 backdrop-blur-md animate-fade-in">
      <div className="glass relative flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-[22px] animate-scale-in">
        <div className="flex items-center justify-between gap-3 px-5 pt-5 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            {picked && (
              <button onClick={() => setPicked(null)} className="glass-icon !h-9 !w-9" aria-label="Retour">
                <ChevronLeft className="h-4 w-4" strokeWidth={1.9} />
              </button>
            )}
            <h2 className="truncate text-[clamp(17px,.6vw+13px,22px)] font-semibold">
              {picked ? picked.title : 'Choisir un contenu'}
            </h2>
          </div>
          <button onClick={onClose} className="glass-icon" aria-label="Fermer">
            <X className="h-5 w-5" strokeWidth={1.75} />
          </button>
        </div>

        {!picked && (
          <>
            <div className="mt-4 flex justify-center px-5 sm:px-6">
              <div className="glass inline-flex flex-wrap justify-center gap-1 rounded-full p-1">
                {TABS.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setTab(t.id)}
                    className={`filter-button !border-0 !bg-transparent ${tab === t.id ? 'active' : ''}`}
                  >
                    <t.icon className="h-4 w-4" strokeWidth={1.75} />
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {tab !== 'custom' && (
              <div className="mt-4 px-5 sm:px-6">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-white/40"
                    strokeWidth={1.75}
                  />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={tab === 'live' ? 'Rechercher une chaine...' : 'Rechercher un titre...'}
                    aria-label="Rechercher"
                    className="glass h-11 w-full rounded-full pl-11 pr-4 text-[var(--fs-body)] outline-none placeholder:text-white/35 focus:border-[rgba(210,174,109,.45)]"
                  />
                </div>
              </div>
            )}

            {tab === 'live' && categories.length > 1 && (
              <div className="mt-3 flex gap-2 overflow-x-auto px-5 pb-1 sm:px-6" style={{ scrollbarWidth: 'none' }}>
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
          </>
        )}

        <div className="mt-4 min-h-[220px] flex-1 overflow-y-auto px-5 pb-6 sm:px-6">
          {picked ? (
            <>
              <div className="flex flex-wrap gap-2">
                {(picked.seasons || [1]).map((n) => (
                  <button
                    key={n}
                    onClick={() => setSeason(n)}
                    className={`filter-button ${season === n ? 'active' : ''}`}
                  >
                    Saison {n}
                  </button>
                ))}
              </div>

              {available.length === 0 ? (
                <p className="py-10 text-center text-[var(--fs-body)] text-muted-foreground">
                  Aucun episode disponible chez nos sources pour cette saison.
                </p>
              ) : (
                <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-2">
                  {available.map((n) => (
                    <button
                      key={n}
                      onClick={() => pickEpisode(n)}
                      disabled={resolving === `ep-${n}`}
                      className="glass-button !justify-center !py-2.5 !text-sm disabled:opacity-60"
                    >
                      {resolving === `ep-${n}` ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <>Ep. {n}</>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : tab === 'custom' ? (
            <CustomMediaTab onSelect={onSelectContent} />
          ) : loading ? (
            <div className="flex justify-center py-14">
              <Loader2 className="h-7 w-7 animate-spin text-[var(--gold-bright)]" />
            </div>
          ) : tab === 'live' ? (
            visibleChannels.length === 0 ? (
              <p className="py-10 text-center text-[var(--fs-body)] text-muted-foreground">
                Aucune chaine trouvee.
              </p>
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-3">
                {visibleChannels.map((channel) => (
                  <button
                    key={channel.newsid || channel.name}
                    onClick={() =>
                      onSelectContent({
                        title: channel.name,
                        mediaUrl: channel.player_url,
                        mediaType: 'live',
                        coverUrl: channel.logo || '',
                        streamingOptions: [
                          { url: channel.player_url, player: 'Live', version: channel.category || 'Direct' },
                        ],
                      })
                    }
                    className="group rounded-[14px] border border-white/[.08] bg-[#121212] p-2.5 text-center transition-transform duration-300 hover:scale-[1.04] hover:border-[rgba(210,174,109,.45)]"
                  >
                    <div className="relative mx-auto flex aspect-square w-full items-center justify-center overflow-hidden rounded-[10px] bg-black/30">
                      {channel.logo ? (
                        <img
                          src={channel.logo}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          className="max-h-[64%] max-w-[72%] object-contain"
                          onError={(e) => ((e.currentTarget as HTMLImageElement).style.display = 'none')}
                        />
                      ) : (
                        <Radio className="h-5 w-5 text-white/35" strokeWidth={1.6} />
                      )}
                      <span className="channel-live-dot absolute right-1.5 top-1.5" />
                    </div>
                    <p className="mt-2 line-clamp-1 text-[11px] font-medium">{channel.name}</p>
                  </button>
                ))}
              </div>
            )
          ) : items.length === 0 ? (
            <p className="py-10 text-center text-[var(--fs-body)] text-muted-foreground">Aucun resultat.</p>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-3">
              {items.map((card) => (
                <button
                  key={card.id}
                  onClick={() => (tab === 'series' ? pickSeries(card) : pickMovie(card))}
                  disabled={resolving === card.id}
                  className="group text-left disabled:opacity-60"
                >
                  <div className="relative aspect-[2/3] overflow-hidden rounded-[var(--radius-poster)] bg-[#121212] transition-transform duration-300 group-hover:scale-[1.04]">
                    <img
                      src={posterFor(card.poster, 'card')}
                      alt={card.title}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover"
                    />
                    {typeof card.rating === 'number' && card.rating > 0 && (
                      <span className="card-rating">
                        <ImdbIcon className="h-2.5 w-2.5" />
                        {card.rating.toFixed(1)}
                      </span>
                    )}
                    {resolving === card.id && (
                      <span className="absolute inset-0 flex items-center justify-center bg-black/60">
                        <Loader2 className="h-6 w-6 animate-spin text-[var(--gold-bright)]" />
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 line-clamp-1 text-[12px] font-medium">{card.title}</p>
                  {card.year && <p className="text-[10px] text-muted-foreground">{card.year}</p>}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
