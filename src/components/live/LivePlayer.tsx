import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, ListVideo, Star } from 'lucide-react';
import PlayerBridge from '@/components/player/PlayerBridge';
import { type Channel } from '@/lib/api';
import {
  resolveLiveStream, formatHours,
  type LiveChannelSource, type LiveNowNext, type LiveStreamResolve,
} from '@/lib/api-live';
import { toggleLiveFav, isLiveFav } from '@/lib/live-favs';

/**
 * Live TV : lecture via le Netfly Player séparé (mode embed=player, kind=live).
 *
 * Phase 3.2 (mission 24/12 — Bloc 3 + Bloc 5) :
 *  - TOUTES les chaînes passent par la résolution BFF /api/v2/live/stream/<slug> :
 *    le serveur sonde les sources de la chaîne logique (placeholders [OFFLINE]
 *    ParaTV écartés, variantes Northlive essayées avec empreinte navigateur via
 *    le sidecar TLS) et renvoie la PREMIÈRE source saine. Le « Aucune source
 *    ne répond » au premier flux mort n'existe plus côté lecteur.
 *  - Sélecteur de SOURCES (comme les fiches VOD) : les flux dédoublonnés du
 *    catalogue apparaissent comme « Serveur B · HD », « Source 2 », etc. Changer
 *    de source re-résout côté BFF (?src=<slug>) et relance proprement la lecture.
 *  - Échec total (toutes sources mortes) → état propre Fermer/Réessayer, jamais
 *    d'écran noir ni de spinner bloquant.
 */
interface Props {
  channel: (Channel & { slug?: string; source?: 'paratv' | 'northlive'; epgId?: string | null; sources?: LiveChannelSource[] });
  epg?: LiveNowNext | null;
  onClose: () => void;
  onWatchParty?: () => void;
  /** Source demandée explicitement (section Sources de la fiche). */
  initialSrc?: string;
}

interface BridgeSource { url: string; label: string }

export default function LivePlayer({ channel, epg, onClose, onWatchParty, initialSrc }: Props) {
  const [sources, setSources] = useState<BridgeSource[] | null>(null);
  const [activeSrc, setActiveSrc] = useState<string>('');
  const [switching, setSwitching] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [resolveInfo, setResolveInfo] = useState<LiveStreamResolve | null>(null);
  const [fav, setFav] = useState(() => isLiveFav(String(channel.slug || channel.newsid || channel.name)));
  const requestedRef = useRef<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const slug = String(channel.slug || channel.newsid || '').trim();

  // Résolution BFF (une seule fois par slug+src) — le serveur fait le
  // fallback multi-sources AVANT de répondre : ce qui arrive ici est jouable.
  useEffect(() => {
    if (!slug || requestedRef.current === `${slug}::${initialSrc || ''}`) return;
    requestedRef.current = `${slug}::${initialSrc || ''}`;
    setSources(null);
    setResolveError(null);
    setResolveInfo(null);
    setActiveSrc(initialSrc || '');
    let alive = true;
    resolveLiveStream(slug, { src: initialSrc }).then((v) => {
      if (!alive) return;
      setResolveInfo(v);
      if (v.ok && v.url) {
        const label = (initialSrc ? channel.sources?.find((s) => s.slug === initialSrc)?.label : undefined)
          || (v.active_source as LiveChannelSource | undefined)?.label
          || channel.name;
        setSources([{ url: v.url, label }]);
        setNonce((n) => n + 1);
      } else {
        setResolveError(v.reason || v.error || 'Flux momentanément indisponible');
      }
    });
    return () => { alive = false; };
  }, [slug, initialSrc, channel.name, channel.sources]);

  // Changement de source (sélecteur) : re-résolution ciblée ?src=<slug>.
  const pickSource = (s: LiveChannelSource) => {
    setMenuOpen(false);
    if (s.slug === activeSrc) return;
    setSwitching(true);
    resolveLiveStream(slug, { src: s.slug }).then((v) => {
      setSwitching(false);
      if (v.ok && v.url) {
        setActiveSrc(s.slug);
        setSources([{ url: v.url, label: s.label || s.slug }]);
        setNonce((n) => n + 1);
        setResolveError(null);
      } else {
        setResolveError(v.reason || 'Source momentanément indisponible');
      }
    });
  };

  const now = epg?.now || null;
  const next = epg?.next || null;
  const epgLine = useMemo(() => {
    if (!now) return channel.category || 'Direct';
    const h = formatHours(now.start, now.stop);
    return h ? `${channel.name} · ${now.title} · ${h}` : `${channel.name} · ${now.title}`;
  }, [now, channel.name, channel.category]);

  const sourceList = channel.sources || [];

  return (
    <div className="live-player-wrap" data-testid="live-popup">
      {/* key=nonce : relance propre du lecteur à chaque changement de source. */}
      <PlayerBridge
        key={nonce}
        sources={sources || []}
        loading={sources === null && !resolveError}
        title={now?.title || channel.name}
        sub={epgLine}
        description={now?.desc ? now.desc.slice(0, 220) : undefined}
        kind="live"
        onClose={onClose}
        onWatchParty={onWatchParty}
      />
      {/* Bloc 3 — sélecteur de sources (comme les sources VOD du lecteur). */}
      {sourceList.length > 1 && (
        <div className="live-src-picker" data-testid="live-source-picker">
          <button
            type="button"
            className="live-src-btn"
            onClick={() => setMenuOpen((v) => !v)}
            aria-expanded={menuOpen}
            aria-label={`Choisir la source (${sourceList.length} disponibles)`}
            data-testid="live-source-toggle"
          >
            <ListVideo className="h-4 w-4" strokeWidth={1.8} />
            Sources · {sourceList.length}
            {switching && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          </button>
          {menuOpen && (
            <div className="live-src-menu glass" role="menu" aria-label="Sources de la chaîne">
              {sourceList.map((s) => (
                <button
                  key={s.slug}
                  type="button"
                  role="menuitem"
                  className={`pb-audio-row ${s.slug === activeSrc ? 'on' : ''}`}
                  onClick={() => pickSource(s)}
                  data-testid={`live-source-item-${s.slug}`}
                >
                  <span>{s.label || s.slug}</span>
                  <small>{s.slug === activeSrc ? 'active' : (s.source === 'northlive' ? 'Northlive' : 'Direct')}</small>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {switching && <div className="pb-veil" aria-hidden />}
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
