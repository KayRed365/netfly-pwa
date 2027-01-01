import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

/**
 * Phase 3.3 (Bloc A) — ABSOLUTISATION obligatoire de l'URL résolue.
 * Le lecteur Netfly vit sur une AUTRE origine (iframe netfly-player-*). Une
 * URL relative « /vstream?url=… » y est résolue contre L'ORIGINE DU PLAYER :
 * le player n'a pas de route /vstream (il répond sa page HTML 200) → hls.js
 * reçoit du HTML au lieu d'un manifeste → AUCUNE source Northlive ne jouait
 * côté navigateur (les sources ParaTV, URL absolues réécrites par
 * buildPlayerUrl avec l'origine PWA, jouaient — d'où « L'Équipe et Gulli
 * marchent, rien d'autre »). Tout flux résolu est donc reconstruit ici contre
 * l'origine de la PWA avant d'entrer dans le PlayerBridge.
 */
function absolutizeStreamUrl(u: string): string {
  if (!u) return u;
  try { return new URL(u, window.location.origin).toString(); } catch { return u; }
}

/**
 * Phase 3.3 (Bloc A, complément) — l'URL RÉSOLUE doit être le FLUX AMONT
 * absolu, PAS notre proxy : le PlayerBridge déballe les wrappers /vstream
 * (`stripRelay`, affichage de l'hébergeur réel) puis sonde l'URL nue. Si on
 * passe le proxy tel quel : (a) il est déballé puis joué DIRECTEMENT par le
 * navigateur → 403 Northlive (empreinte TLS) ; (b) la sonde BFF /probe sur
 * l'URL nue marque la source « morte » (403 sans empreinte) → saut
 * prévol → carte d'échec sans iframe. On livre donc l'URL amont absolue ;
 * `buildPlayerUrl` la re-proxyfies en /vstream (m3u8 OU hôte northlive) au
 * moment de créer l'iframe — le chemin éprouvé des sources ParaTV.
 */
function upstreamUrlFromResolve(u: string): string {
  if (!u) return u;
  try {
    const abs = new URL(u, window.location.origin);
    const inner = abs.searchParams.get('url');
    if (abs.pathname === '/vstream' && inner && /^https?:\/\//i.test(inner)) return inner;
    return abs.toString();
  } catch { return u; }
}

export default function LivePlayer({ channel, epg, onClose, onWatchParty, initialSrc }: Props) {
  const [sources, setSources] = useState<BridgeSource[] | null>(null);
  const [activeSrc, setActiveSrc] = useState<string>('');
  const [switching, setSwitching] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  // Phase 3.5 (Bloc 0) — message honnête pendant le réveil d'un service plan
  // Free (réveil réel mesuré 4-60 s) : au lieu d'un échec final sec, on annonce
  // la reprise automatique et on la FAIT (une fois, 6 s).
  const [waking, setWaking] = useState(false);
  const [resolveInfo, setResolveInfo] = useState<LiveStreamResolve | null>(null);
  const [fav, setFav] = useState(() => isLiveFav(String(channel.slug || channel.newsid || channel.name)));
  const requestedRef = useRef<string | null>(null);
  const lastResolvedUrlRef = useRef<string>('');
  const [nonce, setNonce] = useState(0);
  // Bloc E — « Réessayer » : incrémente pour relancer la résolution BFF
  // (requestedRef est remis à zéro, l'ancienne erreur est effacée).
  const [retryTick, setRetryTick] = useState(0);
  // Phase 4 (Bloc 3, 8.3) — ANNULATION : la résolution d'une source remplacée
  // (autre source cliquée, chaîne changée, fermeture) est abortée — plus de
  // fetch fantôme ni de réponse appliquée en retard sur un autre flux.
  const resolveAbortRef = useRef<AbortController | null>(null);
  // Phase 4 (Bloc 3, 8.3) — ÉTAT INTERMÉDIAIRE : entre le voile initial et la
  // carte d'échec, une résolution > 4 s affiche un état explicite (« le serveur
  // teste les sources ») — plus de chargeur muet de 25 s.
  const [slow, setSlow] = useState(false);

  const slug = String(channel.slug || channel.newsid || '').trim();

  // Résolution BFF (une seule fois par slug+src+tick) — le serveur fait le
  // fallback multi-sources AVANT de répondre : ce qui arrive ici est jouable.
  useEffect(() => {
    const key = `${slug}::${initialSrc || ''}::${retryTick}`;
    if (!slug || requestedRef.current === key) return;
    requestedRef.current = key;
    resolveAbortRef.current?.abort();
    const ac = new AbortController();
    resolveAbortRef.current = ac;
    const slowTimer = window.setTimeout(() => { if (!ac.signal.aborted) setSlow(true); }, 4000);
    setSources(null);
    setResolveError(null);
    setResolveInfo(null);
    setActiveSrc(initialSrc || '');
    let alive = true;
    resolveLiveStream(slug, { src: initialSrc, signal: ac.signal }).then((v) => {
      window.clearTimeout(slowTimer);
      if (!alive || ac.signal.aborted) { setSlow(false); return; }
      setSlow(false);
      setResolveInfo(v);
      if (v.ok && v.url) {
        // Une reconnexion qui reçoit exactement la même URL ne compte pas comme
        // un jeton frais : ne pas remonter le lecteur avec l'ancienne URL.
        if (retryTick > 0 && v.url === lastResolvedUrlRef.current) {
          const reason = 'Le résolveur a renvoyé la même URL signée';
          setResolveError(reason);
          console.warn(`[live] URL inchangée — tentative fraîche ${retryTick}/3 refusée`);
          if (navigator.onLine && retryTick < 3) {
            setWaking(true);
            window.setTimeout(() => {
              if (!alive) return;
              setWaking(false);
              setResolveError(null);
              requestedRef.current = null;
              setRetryTick((t) => Math.min(3, t + 1));
            }, 1500);
          }
          return;
        }
        // Ne jamais journaliser le jeton signé : seulement l'hôte et le fait
        // que l'URL reçue diffère réellement de la précédente.
        let host = 'unknown';
        try { host = new URL(v.url).host; } catch { /* URL invalide gérée par le lecteur */ }
        if (retryTick > 0) {
          console.info(`[live] reconnexion ${retryTick}/3 — nouvelle résolution BFF`, {
            freshUrl: v.url !== lastResolvedUrlRef.current,
            host,
          });
        } else {
          console.info('[live] résolution initiale reçue', { host });
        }
        lastResolvedUrlRef.current = v.url;
        // Une URL obtenue clôt la séquence de résolution ; le prochain incident
        // repartira à 1/3 au lieu de cumuler les tentatives de la session.
        if (retryTick > 0) {
          requestedRef.current = `${slug}::${initialSrc || ''}::0`;
          setRetryTick(0);
        }
        const label = (initialSrc ? channel.sources?.find((s) => s.slug === initialSrc)?.label : undefined)
          || (v.active_source as LiveChannelSource | undefined)?.label
          || channel.name;
        setSources([{ url: upstreamUrlFromResolve(absolutizeStreamUrl(v.url)), label }]);
        setNonce((n) => n + 1);
        setWaking(false);
      } else {
        setResolveError(v.reason || v.error || 'Flux momentanément indisponible');
        // Phase 3.5 (Bloc 0) — une erreur réseau (cold start d'un service) est
        // recouverte par UNE reprise automatique annoncée : « Réveil du service
        // en cours… ». Les échecs métier (toutes sources mortes) restent des
        // échecs honnêtes avec bouton Réessayer.
        const netish = !v.reason || /réveil|indisponib|timeout|réseau|network|401|403|unauthoriz|forbidden|expired|token|502|503|504|abort/i.test(String(v.reason || v.error || ''));
        if (netish && navigator.onLine && retryTick < 3) {
          setWaking(true);
          window.setTimeout(() => {
            if (!alive) return;
            setWaking(false);
            setResolveError(null);
            requestedRef.current = null;
            console.warn(`[live] résolution fraîche échouée — nouvelle tentative ${retryTick + 1}/3`);
            setRetryTick((t) => Math.min(3, t + 1));
          }, 1500);
        }
      }
    });
    return () => { alive = false; window.clearTimeout(slowTimer); ac.abort(); setSlow(false); };
  }, [slug, initialSrc, channel.name, channel.sources, retryTick]);

  // Bloc E — bouton « Réessayer » : nouvelle résolution propre.
  const retry = useCallback(() => {
    requestedRef.current = null;
    setSources(null);
    setResolveError(null);
    console.warn('[live] demande de résolution fraîche du flux', { slug });
    setRetryTick((t) => t >= 3 ? 0 : t + 1);
  }, [slug]);

  // Changement de source (sélecteur) : re-résolution ciblée ?src=<slug>.
  // Phase 4 (Bloc 3, 8.3) — la résolution précédente encore en vol est ABORTÉE
  // (clics rapides sur plusieurs sources : seule la dernière compte).
  const pickSource = (s: LiveChannelSource) => {
    setMenuOpen(false);
    if (s.slug === activeSrc) return;
    resolveAbortRef.current?.abort();
    const ac = new AbortController();
    resolveAbortRef.current = ac;
    const slowTimer = window.setTimeout(() => { if (!ac.signal.aborted) setSlow(true); }, 4000);
    setSwitching(true);
    setResolveError(null);
    resolveLiveStream(slug, { src: s.slug, signal: ac.signal }).then((v) => {
      window.clearTimeout(slowTimer);
      setSlow(false);
      if (ac.signal.aborted) return;
      setSwitching(false);
      if (v.ok && v.url) {
        setActiveSrc(s.slug);
        setSources([{ url: upstreamUrlFromResolve(absolutizeStreamUrl(v.url)), label: s.label || s.slug }]);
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
        onRetry={retry}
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
      {resolveError && !waking && (
        <div className="live-player-error" role="alert" data-testid="live-popup-error">
          <p>Aucune source ne répond pour le moment</p>
          <p className="live-player-error-reason">{resolveError}</p>
          <button type="button" className="glass-button glass-gold" onClick={retry} data-testid="live-popup-retry">Réessayer</button>
          <button type="button" className="glass-button" onClick={onClose}>Fermer</button>
        </div>
      )}
      {waking && (
        <div className="live-player-error" role="status" data-testid="live-popup-waking">
          <p>Réveil du service en cours…</p>
          <p className="live-player-error-reason">Un serveur Netfly démarre après une pause — nouvelle tentative automatique dans quelques secondes.</p>
        </div>
      )}
      {slow && !resolveError && !waking && (
        <div className="live-player-error" role="status" data-testid="live-popup-slow">
          <p>Le serveur teste les sources de la chaîne…</p>
          <p className="live-player-error-reason">Les sources mortes sont écartées automatiquement — cela peut prendre quelques secondes de plus.</p>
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
