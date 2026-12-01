import { useEffect, useState } from 'react';
import { X, Search, Film, Tv, Radio, Upload, Loader2, Check } from 'lucide-react';
import { toast } from 'sonner';
import ImdbIcon from '@/components/ui/imdb-icon';
import { getLiveChannels } from '@/lib/api';
import {
  getSources,
  getTrending,
  posterFor,
  resolvePlayUrl,
  searchTitles,
  type TitleCard,
} from '@/lib/catalog';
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
  { id: 'series', label: 'Séries', icon: Tv },
  { id: 'live', label: 'Live', icon: Radio },
  { id: 'custom', label: 'Mon fichier', icon: Upload },
];

/**
 * Selecteur de contenu de la Watch Party.
 * Le catalogue vient d'IMDb (comme l'accueil), plus de French-Stream ici.
 * Les liens de lecture d'un film sont resolus au clic par l'API.
 */
export default function ContentSelectorModal({ isOpen, onClose, onSelectContent }: ContentSelectorModalProps) {
  const [tab, setTab] = useState<Tab>('movie');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<TitleCard[]>([]);
  const [channels, setChannels] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [resolving, setResolving] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  // Catalogue (tendances ou recherche) pour films et series.
  useEffect(() => {
    if (!isOpen || (tab !== 'movie' && tab !== 'series')) return;
    let cancelled = false;
    setLoading(true);
    const term = query.trim();
    const timer = setTimeout(
      () => {
        const request =
          term.length >= 2
            ? searchTitles(term).then((d) => (d.items || []).filter((i) => i.kind === tab))
            : getTrending(tab, 24).then((d) => d.items || []);
        request
          .then((list) => !cancelled && setItems(list))
          .catch(() => !cancelled && setItems([]))
          .finally(() => !cancelled && setLoading(false));
      },
      term.length >= 2 ? 380 : 0
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, tab, query]);

  // Chaines live (catalogue Live TV existant).
  useEffect(() => {
    if (!isOpen || tab !== 'live' || channels.length) return;
    setLoading(true);
    Promise.resolve(getLiveChannels() as any)
      .then((data: any) => setChannels(Array.isArray(data) ? data : data?.channels || data?.items || []))
      .catch(() => setChannels([]))
      .finally(() => setLoading(false));
  }, [isOpen, tab, channels.length]);

  if (!isOpen) return null;

  async function pickTitle(item: TitleCard) {
    if (item.kind === 'series') {
      toast.info('La Watch Party par épisode arrive avec la lecture des séries.');
      return;
    }
    setResolving(item.id);
    try {
      const data = await getSources(item.id);
      const playable = (data.sources || []).filter((s) => !!s.id);
      const resolved = await Promise.allSettled(playable.map((s) => resolvePlayUrl(s.id as string)));
      const options = resolved
        .map((r, i) =>
          r.status === 'fulfilled'
            ? { url: r.value.url, player: playable[i].hoster || 'Lecteur', version: playable[i].lang || 'VF' }
            : null
        )
        .filter((o): o is { url: string; player: string; version: string } => !!o)
        .filter((o) => !o.player.toLowerCase().includes('premium'));
      if (!options.length) {
        toast.error('Aucune source disponible pour ce titre pour le moment.');
        return;
      }
      onSelectContent({
        title: item.title,
        mediaUrl: options[0].url,
        mediaType: 'movie',
        coverUrl: posterFor(item.poster, 'card'),
        streamingOptions: options,
      });
    } catch {
      toast.error('Impossible de récupérer les sources.');
    } finally {
      setResolving(null);
    }
  }

  function pickChannel(c: any) {
    const url = c.url || c.stream_url || c.streamUrl;
    if (!url) return toast.error('Flux indisponible');
    onSelectContent({
      title: c.name || 'Live',
      mediaUrl: url,
      mediaType: 'live',
      coverUrl: c.logo || c.image || '',
      streamingOptions: [{ url, player: 'Live', version: c.quality || 'HD' }],
    });
  }

  const liveVisible = channels
    .filter((c) => !query.trim() || String(c.name || '').toLowerCase().includes(query.trim().toLowerCase()))
    .slice(0, 120);

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70 backdrop-blur-md animate-fade-in sm:items-center sm:p-6"
      onClick={onClose}
    >
      <div
        className="glass flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-t-[22px] sm:h-[82vh] sm:rounded-[22px] animate-scale-in"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Choisir un contenu"
      >
        <div className="flex items-center justify-between gap-3 px-5 pt-5">
          <h2 className="row-title">Choisir un contenu</h2>
          <button onClick={onClose} className="glass-icon" aria-label="Fermer">
            <X className="h-5 w-5" strokeWidth={1.75} />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2 px-5 pt-4">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => {
                setTab(t.id);
                setQuery('');
              }}
              className={`filter-button ${tab === t.id ? 'active' : ''}`}
            >
              <t.icon className="h-4 w-4" strokeWidth={1.75} />
              {t.label}
            </button>
          ))}
        </div>

        {tab !== 'custom' && (
          <div className="px-5 pt-4">
            <div className="search-input mx-auto max-w-2xl">
              <Search className="h-5 w-5 shrink-0 text-muted-foreground" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={tab === 'live' ? 'Rechercher une chaîne…' : 'Rechercher un titre…'}
                aria-label="Rechercher"
              />
            </div>
          </div>
        )}

        <div className="mt-4 flex-1 overflow-y-auto px-5 pb-6">
          {tab === 'custom' ? (
            <CustomMediaTab onSelect={(c) => onSelectContent(c)} />
          ) : loading ? (
            <div className="flex h-40 items-center justify-center">
              <Loader2 className="h-7 w-7 animate-spin text-primary" />
            </div>
          ) : tab === 'live' ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-3">
              {liveVisible.map((c, i) => (
                <button
                  key={`${c.id || c.name}-${i}`}
                  onClick={() => pickChannel(c)}
                  className="group flex flex-col items-center gap-2 rounded-[14px] border border-white/10 bg-[#121212] p-3 transition-all duration-300 hover:border-[rgba(229,35,31,.5)] hover:bg-[#181818]"
                >
                  <div className="flex h-12 w-full items-center justify-center">
                    {c.logo ? (
                      <img src={c.logo} alt="" loading="lazy" className="max-h-10 max-w-[80%] object-contain" />
                    ) : (
                      <Radio className="h-6 w-6 text-white/40" />
                    )}
                  </div>
                  <span className="line-clamp-1 text-[11px] font-medium text-white/80">{c.name}</span>
                </button>
              ))}
            </div>
          ) : items.length ? (
            <>
              {tab === 'series' && (
                <p className="mb-3 text-center text-[11px] text-muted-foreground">
                  Les séries seront jouables en Watch Party dès que la lecture par épisode sera branchée.
                </p>
              )}
              <div className="grid grid-cols-[repeat(auto-fill,minmax(118px,1fr))] gap-3">
                {items.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => pickTitle(item)}
                    disabled={!!resolving}
                    className={`media-card text-left ${item.kind === 'series' ? 'opacity-60' : ''}`}
                  >
                    <div className="media-card-image-wrapper">
                      <img
                        src={posterFor(item.poster, 'card')}
                        alt={item.title}
                        loading="lazy"
                        decoding="async"
                        className="media-card-image"
                      />
                      {typeof item.rating === 'number' && item.rating > 0 && (
                        <span className="card-rating">
                          <ImdbIcon className="h-2.5 w-2.5" />
                          {item.rating.toFixed(1)}
                        </span>
                      )}
                      {resolving === item.id && (
                        <div className="absolute inset-0 flex items-center justify-center bg-black/60">
                          <Loader2 className="h-6 w-6 animate-spin text-[var(--gold-bright)]" />
                        </div>
                      )}
                    </div>
                    <div className="media-card-info">
                      <h3 className="media-card-title">{item.title}</h3>
                      {item.year && <p className="text-[10px] text-muted-foreground">{item.year}</p>}
                    </div>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <p className="py-16 text-center text-muted-foreground">Aucun résultat.</p>
          )}
        </div>

        {resolving && (
          <div className="flex items-center justify-center gap-2 border-t border-white/10 py-3 text-[12px] text-muted-foreground">
            <Check className="h-4 w-4 text-[var(--gold-bright)]" />
            Recherche des sources…
          </div>
        )}
      </div>
    </div>
  );
}
