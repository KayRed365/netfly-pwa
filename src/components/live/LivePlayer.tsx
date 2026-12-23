import { useEffect, useMemo, useRef, useState } from 'react';
import { Star } from 'lucide-react';
import PlayerBridge from '@/components/player/PlayerBridge';
import { type Channel } from '@/lib/api';
import { resolveLiveStream, type LiveNowNext } from '@/lib/api-live';
import { toggleLiveFav, isLiveFav } from '@/lib/live-favs';
import { formatHours } from '@/lib/api-live';

/**
 * Live TV : lecture via le Netfly Player séparé (mode embed=player, kind=live).
 * Le Player affiche la pastille DIRECT et gère hls.js, la reprise et les erreurs.
 *
 * Phase 3 (1.4) : le pop-up s'ouvre DIRECTEMENT au clic (aucune page de
 * détails). Pour les chaînes Northlive (source=northlive), l'URL du flux est
 * résolue à la demande par le BFF (/api/v2/live/stream/<slug>) — jetons court
 * durée côté serveur uniquement. Échec → état propre, jamais d'écran noir.
 */
interface Props {
  channel: (Channel & { slug?: string; source?: 'paratv' | 'northlive'; epgId?: string | null });
  epg?: LiveNowNext | null;
  onClose: () => void;
  onWatchParty?: () => void;
}

interface BridgeSource { url: string; label: string }

export default function LivePlayer({ channel, epg, onClose, onWatchParty }: Props) {
  const [sources, setSources] = useState<BridgeSource[] | null>(null);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [fav, setFav] = useState(() => isLiveFav(String(channel.slug || channel.newsid || channel.name)));
  const requestedSlug = useRef<string | null>(null);

  // Chaînes directes (ParaTV) : player_url immédiat. Northlive : résolution
  // à la demande (1 seule fois par slug, le BFF garde un cache 90 s).
  useEffect(() => {
    const src = (channel.player_url || channel.url || '').trim();
    if (channel.source !== 'northlive') {
      setSources(src ? [{ url: src, label: channel.name }] : []);
      setResolveError(src ? null : 'Chaîne sans flux disponible');
      return;
    }
    const slug = String(channel.slug || '').replace(/^nl-/, '');
    if (!slug || requestedSlug.current === slug) return;
    requestedSlug.current = slug;
    setSources(null);
    setResolveError(null);
    let alive = true;
    resolveLiveStream(slug).then((v) => {
      if (!alive) return;
      if (v.ok && v.url) setSources([{ url: v.url, label: channel.name }]);
      else setResolveError(v.reason || v.error || 'Flux momentanément indisponible');
    });
    return () => { alive = false; };
  }, [channel.player_url, channel.url, channel.name, channel.slug, channel.source]);

  const now = epg?.now || null;
  const next = epg?.next || null;
  const epgLine = useMemo(() => {
    if (!now) return channel.category || 'Direct';
    const h = formatHours(now.start, now.stop);
    return h ? `${channel.name} · ${now.title} · ${h}` : `${channel.name} · ${now.title}`;
  }, [now, channel.name, channel.category]);

  return (
    <div className="live-player-wrap" data-testid="live-popup">
      <PlayerBridge
        sources={sources || []}
        loading={sources === null && !resolveError}
        title={now?.title || channel.name}
        sub={epgLine}
        description={now?.desc ? now.desc.slice(0, 220) : undefined}
        kind="live"
        onClose={onClose}
        onWatchParty={onWatchParty}
      />
      {sources === null && !resolveError && null}
      {resolveError && (
        <div className="live-player-error" role="alert" data-testid="live-popup-error">
          <p>Chaîne momentanément indisponible</p>
          <p className="live-player-error-reason">{resolveError}</p>
          <button type="button" className="glass-button" onClick={onClose}>Fermer</button>
        </div>
      )}
      <button
        type="button"
        className={`live-fav live-fav-floating ${fav ? 'on' : ''}`}
        onClick={() => setFav(toggleLiveFav(channel as never))}
        aria-pressed={fav}
        aria-label={fav ? 'Retirer des favoris' : 'Ajouter aux favoris'}
        title={fav ? 'Retirer des favoris' : 'Ajouter aux favoris'}
      >
        <Star className="h-4 w-4" strokeWidth={1.9} fill={fav ? 'currentColor' : 'none'} />
      </button>
      {next?.title && (
        <p className="live-player-next" data-testid="live-popup-next">
          À suivre · {next.title} ({formatHours(next.start, next.stop)})
        </p>
      )}
    </div>
  );
}
