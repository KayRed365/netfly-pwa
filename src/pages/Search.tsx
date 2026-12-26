import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search as SearchIcon, X, Clock, Film, Tv, Layers, Magnet, Loader2 } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import TitleCard from '@/components/ui/title-card';
import FlameIcon from '@/components/ui/flame-icon';
import { MediaCardSkeleton } from '@/components/ui/custom-skeleton';
import PlayerBridge from '@/components/player/PlayerBridge';
import { isTorrentUrl } from '@/lib/native-torrent';
import { lookupTorrentMeta, parseMagnet, type TorrentMeta } from '@/lib/my-torrents';
import { clearSearchHistory } from '@/lib/api';
import { searchTitles, getTitle, type TitleCard as Card } from '@/lib/catalog';
import { getSuggestions } from '@/lib/catalog-extra';
import { addRecentTitle, clearRecentTitles, getRecentTitles, removeRecentTitle } from '@/lib/recent-titles';

type TabType = 'all' | 'movie' | 'series';

const TABS: { id: TabType; label: string; icon: typeof Film }[] = [
  { id: 'all', label: 'Tout', icon: Layers },
  { id: 'movie', label: 'Films', icon: Film },
  { id: 'series', label: 'Séries', icon: Tv },
];

/** Les 4 premiers titres du classement sont les plus chauds : flamme dorée. */
const ULTRA_HOT = 4;

/**
 * Recherche unifiée : une carte par œuvre, jamais une par site scrapé.
 * La recherche reste instantanée à la frappe, mais le texte tapé n'est plus enregistré :
 * seules les cartes réellement cliquées rejoignent les « Recherches récentes ».
 */
export default function Search() {
  // P0-2 (Phase 5.4) : ?q= préremplit la recherche — le magnet tapé dans la
  // page Téléchargements et les liens profonds atterrissent dans la barre.
  const [params] = useSearchParams();
  const [query, setQuery] = useState(params.get('q') || '');
  const [results, setResults] = useState<Card[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<TabType>('all');
  const [recent, setRecent] = useState<Card[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [hot, setHot] = useState<string[]>([]);
  const [torrentOpen, setTorrentOpen] = useState(false);
  // P2-11 (mission Phase 2) : confirmation avec cover — « Ce torrent
  // contient 'X (année)' — Regarder ? ». Reconnaissance via le VRAI
  // catalogue (/api/v2/search), jamais un nom deviné seul.
  const [torrentMeta, setTorrentMeta] = useState<TorrentMeta | null>(null);
  const [torrentLookingUp, setTorrentLookingUp] = useState(false);

  // CHANTIER 15 : un magnet / .torrent collé dans la recherche est reconnu
  // automatiquement — une carte dédiée propose de lancer le stream natif
  // (librqbit côté EXE, moteur Rust embarqué côté APK ; sur PWA pure le
  // lecteur affiche « App native requise » avec le lien APK).

  useEffect(() => {
    setRecent(getRecentTitles());
    // Ancien historique de frappes partielles (« VI », « VIKI »…) : purgé une fois pour toutes.
    clearSearchHistory();
    getSuggestions()
      .then(setHot)
      .catch(() => setHot([]));
  }, []);

  const run = useCallback(async (value: string) => {
    const term = value.trim();
    if (term.length < 2) {
      setResults([]);
      setHasSearched(false);
      return;
    }
    setIsLoading(true);
    setHasSearched(true);
    try {
      // P0-2 (Phase 5.4) — recherche par ID IMDb : « tt1375666 » résout la
      // fiche directement (l'API accepte l'ID brut) au lieu de 0 résultats.
      if (/^tt\d{5,12}$/i.test(term)) {
        const d = await getTitle(term.toLowerCase()).catch(() => null);
        setResults(d ? [d as unknown as Card] : []);
        return;
      }
      const data = await searchTitles(term);
      setResults(data.items || []);
    } catch {
      setResults([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const id = setTimeout(() => void run(query), 420);
    return () => clearTimeout(id);
  }, [query, run]);

  // ?q= change sans remontage (lien profond depuis la page Téléchargements).
  useEffect(() => {
    const q = params.get('q') || '';
    setQuery((cur) => (cur === q ? cur : q));
  }, [params]);

  const remember = useCallback((item: Card) => setRecent(addRecentTitle(item)), []);

  const magnetQuery = isTorrentUrl(query.trim()) ? query.trim() : '';
  const openTorrent = useCallback(() => {
    setTorrentOpen(false);
    setTorrentMeta(null);
    setTorrentLookingUp(true);
    const parsed = parseMagnet(magnetQuery);
    void lookupTorrentMeta(parsed.rawName || parsed.magnet)
      .then((meta) => setTorrentMeta(meta))
      .finally(() => setTorrentLookingUp(false));
  }, [magnetQuery]);

  const visible = results.filter((item) => activeTab === 'all' || item.kind === activeTab);
  const counts = {
    all: results.length,
    movie: results.filter((i) => i.kind === 'movie').length,
    series: results.filter((i) => i.kind === 'series').length,
  };

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      <div className="pad-safe-top pb-24">
        <div className="page-x pt-6">
          <div className="relative mx-auto max-w-2xl">
            <SearchIcon
              className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-white/40"
              strokeWidth={1.75}
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Rechercher un film, une série… ou coller un lien magnet"
              autoFocus
              className="glass h-[52px] w-full rounded-full pl-12 pr-11 text-[var(--fs-body)] outline-none placeholder:text-white/35 focus:border-[rgba(210,174,109,.45)]"
            />
            {query && (
              <button
                onClick={() => setQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-white/50 transition-colors hover:text-white"
                aria-label="Effacer"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            )}
          </div>
        </div>

        {magnetQuery && (
          <div className="page-x mt-6">
            <button
              type="button"
              data-testid="torrent-card"
              onClick={openTorrent}
              className="glass flex w-full items-center gap-4 rounded-2xl p-4 text-left transition-colors hover:border-[rgba(210,174,109,.45)]"
            >
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl" style={{ background: 'rgba(139,92,246,.18)' }}>
                <Magnet className="h-6 w-6 text-purple-400" strokeWidth={1.75} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium" style={{ color: 'var(--gold-bright,#e8b64c)' }}>Torrent détecté</span>
                <span className="block truncate text-[var(--fs-meta)] text-muted-foreground" data-testid="torrent-name">{magnetQuery.slice(0, 80)}</span>
              </span>
              <span className="pb-badge pb-badge-torrent shrink-0">Torrent · stream natif</span>
            </button>
          </div>
        )}

        {!hasSearched && (
          <>
            {hot.length > 0 && (
              <section className="section">
                <div className="row-head !items-center">
                  <h2 className="row-title inline-flex items-center gap-2">
                    <FlameIcon className="h-[1.05em] w-[1.05em]" />
                    Les plus chauds
                  </h2>
                </div>
                <div className="page-x flex flex-wrap gap-2">
                  {hot.slice(0, ULTRA_HOT).map((word) => (
                    <button key={word} onClick={() => setQuery(word)} className="hot-pill ultra">
                      <FlameIcon className="h-3.5 w-3.5" />
                      {word}
                    </button>
                  ))}
                </div>

                {hot.length > ULTRA_HOT && (
                  <div className="page-x mt-3 flex flex-wrap gap-2">
                    {hot.slice(ULTRA_HOT).map((word) => (
                      <button key={word} onClick={() => setQuery(word)} className="hot-pill">
                        {word}
                      </button>
                    ))}
                  </div>
                )}
              </section>
            )}

            {recent.length > 0 && (
              <section className="section">
                <div className="row-head !items-center">
                  <h2 className="row-title inline-flex items-center gap-2">
                    <Clock className="h-[1em] w-[1em] text-white/50" strokeWidth={1.75} />
                    Recherches récentes
                  </h2>
                  <button
                    onClick={() => {
                      clearRecentTitles();
                      setRecent([]);
                    }}
                    className="text-[var(--fs-meta)] text-muted-foreground transition-colors hover:text-white"
                  >
                    Effacer
                  </button>
                </div>
                <div className="grid-fluid">
                  {recent.map((item) => (
                    /* P1-13 (Phase 5.5) : un X par carte — suppression
                       INDIVIDUELLE, le bouton « Effacer » reste pour le tout. */
                    <div key={item.id} className="relative">
                      <TitleCard item={item} onSelect={remember} />
                      <button
                        type="button"
                        aria-label={`Retirer ${item.title} de l'historique`}
                        title="Retirer de l'historique"
                        className="glass-icon !absolute right-1.5 top-1.5 z-10 !h-7 !w-7 rounded-full"
                        onClick={() => setRecent(removeRecentTitle(item.id))}
                        data-testid={`recent-remove-${item.id.slice(0, 10)}`}
                      >
                        <X className="h-3.5 w-3.5" strokeWidth={2} />
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        {hasSearched && (
          <>
            <div className="page-x mt-6 flex justify-center">
              <div className="glass inline-flex gap-1 rounded-full p-1">
                {TABS.map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`filter-button !border-0 !bg-transparent ${activeTab === tab.id ? 'active' : ''}`}
                  >
                    <tab.icon className="h-4 w-4" strokeWidth={1.75} />
                    {tab.label}
                    {!isLoading && <span className="ml-1 text-white/40">{counts[tab.id]}</span>}
                  </button>
                ))}
              </div>
            </div>

            <section className="section">
              {isLoading ? (
                <div className="grid-fluid">
                  {Array.from({ length: 12 }).map((_, i) => (
                    <MediaCardSkeleton key={i} />
                  ))}
                </div>
              ) : visible.length > 0 ? (
                <div className="grid-fluid">
                  {visible.map((item) => (
                    <TitleCard key={item.id} item={item} onSelect={remember} />
                  ))}
                </div>
              /* 2.1 (mission 20/12) : une requête magnet n'est PAS une
               * recherche de catalogue — jamais de « Aucun résultat pour
               * magnet:?xt=… », seule la carte « Torrent détecté » parle. */
              ) : !magnetQuery ? (
                <p className="page-x py-10 text-center text-muted-foreground">Aucun résultat pour « {query} ».</p>
              ) : null}
            </section>
          </>
        )}
        <div className="st-confirm-wrap">
        {torrentLookingUp && (
          <div className="pb-srcmenu glass" role="status" data-testid="torrent-lookup">
            <Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> Reconnaissance du titre…
          </div>
        )}
        {!torrentLookingUp && torrentMeta && (
          <div className="pb-srcmenu glass" role="dialog" aria-modal="true" aria-label="Confirmation du torrent" data-testid="torrent-confirm">
            <h4 className="mb-2">Ce torrent contient « {torrentMeta.title}{torrentMeta.year ? ` (${torrentMeta.year})` : ''} »</h4>
            <div className="flex gap-3">
              {torrentMeta.poster
                ? <img src={torrentMeta.poster} alt="" className="h-36 w-24 shrink-0 rounded-lg object-cover" />
                : <div className="grid h-36 w-24 shrink-0 place-items-center rounded-lg bg-white/5 text-white/30"><Magnet className="h-6 w-6" /></div>}
              <div className="min-w-0 text-sm text-white/70">
                <p className="text-xs text-white/50">{torrentMeta.kind === 'series' ? 'Série' : 'Film'}{torrentMeta.year ? ` · ${torrentMeta.year}` : ''}{torrentMeta.tech ? ` · ${torrentMeta.tech}` : ''}</p>
                <p className="mt-1 line-clamp-4">{torrentMeta.synopsis || 'Fiche reconnue dans le catalogue Netfly.'}</p>
                {torrentMeta.cast && torrentMeta.cast.length > 0 && <p className="mt-1 text-xs text-white/50">Avec {torrentMeta.cast.join(', ')}</p>}
              </div>
            </div>
            <div className="mt-3 flex gap-2">
              <button type="button" className="glass-button glass-gold" data-testid="torrent-confirm-watch"
                onClick={() => { setTorrentMeta(null); setTorrentOpen(true); }}>
                Regarder
              </button>
              <button type="button" className="glass-button" data-testid="torrent-confirm-cancel" onClick={() => setTorrentMeta(null)}>
                Annuler
              </button>
            </div>
          </div>
        )}
        </div>
        {torrentOpen && (
          <PlayerBridge
            sources={[{ url: magnetQuery, label: 'Torrent', lang: '' }]}
            title={torrentMeta?.title || 'Torrent'}
            kind="movie"
            onClose={() => setTorrentOpen(false)}
          />
        )}
      </div>
    </div>
  );
}
