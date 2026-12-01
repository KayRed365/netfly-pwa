import { useEffect, useState } from 'react';
import { X, Loader2, Play } from 'lucide-react';
import { toast } from 'sonner';
import { getTitle, posterFor, resolvePlayUrl, searchTitles, type TitleDetails } from '@/lib/catalog';
import { getEpisodeSources, getSeasonAvailable } from '@/lib/catalog-episodes';

interface EpisodeSelectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  seriesTitle: string;
  isHost?: boolean;
  onSelectEpisode: (episode: {
    title: string;
    mediaUrl: string;
    coverUrl: string;
    streamingOptions: Array<{ url: string; player: string; version: string }>;
  }) => void;
}

/**
 * Sélecteur d'épisodes à l'intérieur d'une salle.
 * La série est retrouvée dans le catalogue IMDb à partir de son titre, puis les
 * épisodes disponibles sont demandés au serveur. Plus aucune recherche
 * French-Stream côté navigateur.
 */
export default function EpisodeSelectorModal({
  isOpen,
  onClose,
  seriesTitle,
  isHost = false,
  onSelectEpisode,
}: EpisodeSelectorModalProps) {
  const [details, setDetails] = useState<TitleDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [season, setSeason] = useState<number | null>(null);
  const [available, setAvailable] = useState<number[]>([]);
  const [loadingSeason, setLoadingSeason] = useState(false);
  const [resolving, setResolving] = useState<number | null>(null);

  useEffect(() => {
    if (!isOpen || !seriesTitle) return;
    let cancelled = false;
    const clean = seriesTitle
      .replace(/\s*[—-]\s*S\d+\s*E\d+.*$/i, '')
      .replace(/\s*-\s*Saison\s*\d+.*$/i, '')
      .trim();
    setLoading(true);
    setDetails(null);
    searchTitles(clean)
      .then((res) => {
        const hit = (res.items || []).find((i) => i.kind === 'series') || (res.items || [])[0];
        if (!hit) throw new Error('introuvable');
        return getTitle(hit.id);
      })
      .then((d) => {
        if (cancelled) return;
        setDetails(d);
        setSeason(d.seasons?.[0] ?? 1);
      })
      .catch(() => !cancelled && setDetails(null))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [isOpen, seriesTitle]);

  useEffect(() => {
    if (!details || season === null) return;
    let cancelled = false;
    setLoadingSeason(true);
    setAvailable([]);
    getSeasonAvailable(details.id, season, {
      title: details.title,
      original_title: details.original_title,
      year: details.year,
    })
      .then((list) => !cancelled && setAvailable(list))
      .finally(() => !cancelled && setLoadingSeason(false));
    return () => {
      cancelled = true;
    };
  }, [details, season]);

  async function pick(ep: number) {
    if (!details || season === null || !isHost) return;
    setResolving(ep);
    try {
      const sources = await getEpisodeSources(details.id, season, ep, {
        title: details.title,
        original_title: details.original_title,
        year: details.year,
      });
      const resolved = await Promise.allSettled(sources.map((s) => resolvePlayUrl(s.id)));
      const options = resolved
        .map((r, i) =>
          r.status === 'fulfilled'
            ? { url: r.value.url, player: sources[i].hoster || 'Lecteur', version: sources[i].lang || 'VF' }
            : null
        )
        .filter((o): o is { url: string; player: string; version: string } => !!o)
        .filter((o) => !o.player.toLowerCase().includes('premium'));
      if (!options.length) {
        toast.error('Aucune source ne répond pour cet épisode.');
        return;
      }
      onSelectEpisode({
        title: `${details.title} — S${season}E${ep}`,
        mediaUrl: options[0].url,
        coverUrl: posterFor(details.poster, 'card'),
        streamingOptions: options,
      });
      onClose();
    } catch {
      toast.error('Lecture indisponible pour le moment.');
    } finally {
      setResolving(null);
    }
  }

  if (!isOpen) return null;

  return (
    <div className="wp-modal" onClick={onClose}>
      <div className="wp-sheet !max-w-2xl flex max-h-[84vh] flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 border-b border-white/[.07] px-5 py-4">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[.14em] text-[var(--gold-bright)]">Épisodes</p>
            <h2 className="truncate text-[18px] font-semibold">{details?.title || seriesTitle}</h2>
          </div>
          <button onClick={onClose} className="glass-icon !h-10 !w-10" aria-label="Fermer">
            <X className="h-5 w-5" strokeWidth={1.75} />
          </button>
        </div>

        {!isHost && (
          <p className="border-b border-white/[.07] bg-[rgba(210,174,109,.08)] px-5 py-2 text-[12px] text-[var(--gold-bright)]">
            Seul l'hôte peut changer l'épisode. Tu peux consulter la liste.
          </p>
        )}

        <div className="flex-1 overflow-y-auto px-5 pb-6 pt-4">
          {loading ? (
            <div className="flex justify-center py-14">
              <Loader2 className="h-7 w-7 animate-spin text-[var(--gold-bright)]" />
            </div>
          ) : !details ? (
            <p className="py-12 text-center text-sm text-white/50">Série introuvable dans le catalogue.</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                {(details.seasons || [1]).map((n) => (
                  <button key={n} onClick={() => setSeason(n)} className={`filter-button ${season === n ? 'active' : ''}`}>
                    Saison {n}
                  </button>
                ))}
              </div>
              {loadingSeason ? (
                <div className="flex justify-center py-10">
                  <Loader2 className="h-6 w-6 animate-spin text-[var(--gold-bright)]" />
                </div>
              ) : available.length === 0 ? (
                <p className="py-10 text-center text-sm text-white/50">Aucun épisode disponible pour cette saison.</p>
              ) : (
                <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-2">
                  {available.map((n) => (
                    <button
                      key={n}
                      onClick={() => pick(n)}
                      disabled={!isHost || resolving !== null}
                      className="glass-button !justify-center !py-2.5 !text-sm disabled:opacity-50"
                    >
                      {resolving === n ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5" strokeWidth={2} /> Ép. {n}
                        </>
                      )}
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
