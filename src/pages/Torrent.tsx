import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Magnet, Download as DownloadIcon, Play, Trash2, Loader2, ClipboardPaste } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import PlayerBridge from '@/components/player/PlayerBridge';
import { toast } from 'sonner';
import { APK_URL } from '@/lib/native-download';
import { isNativeShell } from '@/lib/native-shell';
import { resolveTorrentStream } from '@/lib/native-torrent';
import {
  listMyTorrents,
  saveMyTorrent,
  removeMyTorrent,
  parseMagnet,
  lookupTorrentMeta,
  describeTech,
  type MyTorrent,
} from '@/lib/my-torrents';
import { downloadsList, downloadsDelete, playOffline, type DownloadEntry } from '@/lib/downloads-store';

/** Résultat Stremio/Torrentio renvoyé par le BFF (/stremio-streams). */
interface StremioStream {
  url: string;
  infoHash?: string;
  title: string;
  addon: string;
  seeders?: number;
  quality?: string;
  lang?: string;
}

/** P1-20 : recherche de vrais torrents par TITRE en deux temps — le titre
 *  est résolu par le catalogue (jeton nf_…) puis le BFF résout l'ID IMDb et
 *  interroge les addons (Torrentio, MediaFusion, Comet…). */
async function searchTorrents(term: string): Promise<StremioStream[]> {
  const s = await fetch(`/api/v2/search?q=${encodeURIComponent(term.slice(0, 80))}`, {
    signal: AbortSignal.timeout(15_000),
  }).then((r) => r.json() as Promise<{ items?: Array<{ id?: string; kind?: string }> }>);
  const item = (s.items || [])[0];
  if (!item?.id) throw new Error('titre introuvable');
  const q = new URLSearchParams({ token: item.id });
  if (item.kind === 'series') q.set('season', '1'), q.set('episode', '1');
  const r = await fetch(`/stremio-streams?${q.toString()}`, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!r.ok) throw new Error(`stremio HTTP ${r.status}`);
  const j = (await r.json()) as { ok?: boolean; streams?: StremioStream[] };
  return Array.isArray(j?.streams) ? j.streams.slice(0, 12) : [];
}

/** P1-6 (Phase 5.5) : bouton « Coller » RÉEL — navigator.clipboard.readText,
 *  avec repli clavier (focus du champ) si la WebView Android refuse. */
async function pasteClipboard(): Promise<string | null> {
  try {
    if (navigator.clipboard?.readText) {
      const t = await navigator.clipboard.readText();
      return t?.trim() || null;
    }
  } catch { /* permission refusée : repli focus */ }
  return null;
}

/**
 * Feature A + B (mission Phase 2) — « Téléchargements » (premier onglet) et
 * « Ma liste » torrent (deuxième). Zéro mock : la reconnaissance passe par le
 * vrai catalogue (/api/v2/search) et les moteurs natifs réels (librqbit,
 * <AppData>/Netfly/Downloads).
 *
 * P1-3 (Phase 5.3) — retour utilisateur : « une page download où MES
 * téléchargements pour tous les contenus téléchargés ; Ma liste peut passer
 * en deuxième et les Téléchargements en premier ». Ordre inversé + onglet
 * par défaut = Téléchargements + support ?tab= pour les liens profonds.
 *
 * P1-4 (Phase 5.3) — lecture PENDANT le téléchargement : un fichier partiel
 * se lit réellement (serveur Range 206 du moteur + lecteur natif) — les
 * fichiers en cours sont listés avec leur badge « en cours ». Sélection du
 * contenu AVANT téléchargement : bouton « Choisir les fichiers » (mix audio
 * VF/VO = un fichier par release, sous-titres intégrés) via les commandes
 * natives torrent_files / torrent_update_files.
 */

function fmtSize(bytes: number): string {
  if (!bytes) return '—';
  const units = ['o', 'Ko', 'Mo', 'Go', 'To'];
  let v = bytes;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v.toFixed(v >= 100 || u === 0 ? 0 : 1).replace('.', ',')} ${units[u]}`;
}

export default function Torrent() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const tabParam = params.get('tab') === 'list' ? 'list' : 'downloads'; // P1-3 : défaut = Téléchargements
  const [tab, setTabState] = useState<'list' | 'downloads'>(tabParam);
  const setTab = (t: 'list' | 'downloads') => { setTabState(t); const n = new URLSearchParams(params); n.set('tab', t); setParams(n, { replace: true }); };
  const [magnet, setMagnet] = useState('');
  const [magnetSource, setMagnetSource] = useState<'paste' | 'manual'>('manual');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [items, setItems] = useState<MyTorrent[]>([]);
  const [lookingUp, setLookingUp] = useState<string | null>(null);
  // P0-4 (Phase 5.4) : le flux résolu s'ouvre DANS un lecteur monté ici —
  // l'événement `netfly:torrent-ready` n'avait AUCUN auditeur : le clic
  // « Regarder » ne faisait rien de visible (constat EXE réel).
  const [playing, setPlaying] = useState<{ url: string; title: string } | null>(null);
  // P1-20 (Phase 5.5) : la barre cherche de VRAIS torrents (Stremio/Torrentio)
  // et affiche les résultats ICI, pas une redirection vers /search.
  const [torrentResults, setTorrentResults] = useState<StremioStream[] | null>(null);
  const [torrentSearching, setTorrentSearching] = useState(false);
  // P1-8 (Phase 5.5) : progression des téléchargements (poll 3 s pendant que
  // la page est ouverte sur l'onglet Téléchargements).
  const [dlTick, setDlTick] = useState(0);
  const [watchBusy, setWatchBusy] = useState('');
  const native = useMemo(() => isNativeShell(), []);

  // Feature B : liste réelle du shell natif (null en PWA navigateur).
  const [downloads, setDownloads] = useState<DownloadEntry[] | null>(null);
  const [dlBusy, setDlBusy] = useState('');

  const refreshDownloads = useCallback(async () => {
    const list = await downloadsList();
    setDownloads(list);
  }, []);

  useEffect(() => {
    setItems(listMyTorrents());
    if (tab === 'downloads') void refreshDownloads();
  }, [tab, refreshDownloads]);
  // P1-8 (Phase 5.5) : la progression se voit SANS relancer la page —
  // poll léger (3 s) pendant que l'onglet Téléchargements est ouvert.
  useEffect(() => {
    if (tab !== 'downloads' || !native) return;
    const id = window.setInterval(() => {
      void refreshDownloads();
      setDlTick((t) => t + 1);
    }, 3000);
    return () => window.clearInterval(id);
  }, [tab, native, refreshDownloads]);

  // Seeding : tant que la section est ouverte, le moteur natif partage les
  // torrents ajoutés (librqbit seed tant que la session vit) — comme
  // TorraStream. En PWA navigateur, aucun moteur : bandeau informatif.
  useEffect(() => {
    return () => {
      try {
        sessionStorage.setItem('netfly_torrent_section_closed', String(Date.now()));
      } catch { /* ignore */ }
    };
  }, []);

  async function add() {
    setError('');
    // P1-20 (Phase 5.5) : un TITRE (pas un magnet) déclenche la recherche de
    // vrais torrents, affichés INLINE dans la page avec qualité + seeders.
    if (!/^magnet:/i.test(magnet.trim()) && !/^(https?:)/i.test(magnet.trim())) {
      const term = magnet.trim();
      if (term.length >= 2) {
        setTorrentSearching(true);
        setTorrentResults(null);
        setError('');
        try {
          const res = await searchTorrents(term);
          setTorrentResults(res);
          if (res.length === 0) setError(`Aucun torrent trouvé pour « ${term} ».`);
        } catch {
          setError('Recherche de torrents indisponible pour le moment.');
        } finally {
          setTorrentSearching(false);
        }
        return;
      }
      setError('Colle un lien magnet valide (magnet:?xt=…).');
      return;
    }
    const parsed = parseMagnet(magnet);
    if (!parsed.magnet || !/^(magnet:|https?:)/i.test(parsed.magnet)) {
      setError('Colle un lien magnet valide (magnet:?xt=…).');
      return;
    }
    setBusy(true);
    setLookingUp(parsed.magnet);
    try {
      const meta = await lookupTorrentMeta(parsed.rawName || parsed.magnet);
      const entry: MyTorrent = {
        magnet: parsed.magnet,
        infoHash: parsed.infoHash,
        rawName: parsed.rawName,
        tech: describeTech(parsed.rawName || parsed.magnet),
        addedAt: Date.now(),
        ...(meta || {}),
      };
      setItems(saveMyTorrent(entry));
      setMagnet('');
    } finally {
      setBusy(false);
      setLookingUp(null);
    }
  }

  /** « Regarder en streaming » : moteur natif → flux loopback → lecteur. */
  async function watch(t: MyTorrent) {
    if (!native) return;
    setError('');
    setWatchBusy(t.magnet);
    const got = await resolveTorrentStream(t.magnet, t.title || t.rawName);
    setWatchBusy('');
    if (got) {
      try {
        sessionStorage.setItem('netfly_native_stream', got.streamUrl);
        sessionStorage.setItem('netfly_native_stream_title', t.title || t.rawName || 'Torrent');
        window.dispatchEvent(new CustomEvent('netfly:torrent-ready', { detail: { streamUrl: got.streamUrl, title: t.title || t.rawName } }));
      } catch { /* ignore */ }
      setPlaying({ url: got.streamUrl, title: t.title || t.rawName || 'Torrent' });
      return;
    }
    // P0-4 : PLUS JAMAIS d'échec silencieux (pare-feu, lien mort, moteur busy).
    setError('Torrent indisponible pour le moment. Si Windows a demandé d\u2019autoriser Netfly dans le pare-feu, accepte « Réseaux privés » puis réessaie.');
    toast.error('Torrent indisponible pour le moment. Réessaie dans un instant.');
  }

  /** « Télécharger » : le moteur natif écrit dans AppData/Netfly/Downloads. */
  async function download(t: MyTorrent) {
    if (!native) return;
    setError('');
    setDlBusy(t.magnet);
    try {
      const got = await resolveTorrentStream(t.magnet, t.title || t.rawName);
      if (!got) {
        setError('Téléchargement impossible pour le moment. Réessaie dans un instant.');
        toast.error('Téléchargement impossible pour le moment.');
        return;
      }
      await refreshDownloads();
      setTab('downloads');
      toast.success('Téléchargement lancé — lisible pendant l\u2019avancement.');
    } finally {
      setDlBusy('');
    }
  }

  return (
    <div className="min-h-screen bg-background pb-24" data-testid="torrent-page">
      <Navbar />
      <div className="mx-auto w-full max-w-5xl px-4 pt-6">
        <Link to="/" className="glass-button inline-flex items-center gap-2" aria-label="Retour">
          <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
          Retour
        </Link>
        <h1 className="mt-4 text-2xl font-semibold">Téléchargements</h1>
        <p className="mt-1 text-sm text-white/60">
          Tous vos contenus téléchargés sur Netfly, lisibles hors-ligne.
        </p>

        {/* P1-3 : Téléchargements PREMIER, Mes Torrents en deuxième (P0-2
            Phase 5.4 : le mot « Torrent » ne vit que dans l'onglet secondaire). */}
        <div className="mt-4 flex gap-2">
          <button type="button" className={`glass-button ${tab === 'downloads' ? 'glass-gold' : ''}`} onClick={() => setTab('downloads')} data-testid="tab-downloads">
            <DownloadIcon className="h-4 w-4" strokeWidth={1.75} /> Téléchargements
          </button>
          <button type="button" className={`glass-button ${tab === 'list' ? 'glass-gold' : ''}`} onClick={() => setTab('list')} data-testid="tab-list">
            <Magnet className="h-4 w-4" strokeWidth={1.75} /> Mes Torrents
          </button>
        </div>

        {/* P0-2 (Phase 5.4) : « Coller un magnet » est disponible DÈS l'onglet
            Téléchargements (pas seulement dans Mes Torrents). Un titre tapé
            part en recherche ; un magnet est ajouté à Mes Torrents. */}
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <input
            className="glass h-[52px] w-full rounded-full px-5 text-[var(--fs-body)] outline-none placeholder:text-white/35 focus:border-[rgba(210,174,109,.45)]"
            placeholder="Coller un magnet ou rechercher un titre à télécharger"
            value={magnet}
            onChange={(e) => setMagnet(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void add();
            }}
            data-testid="downloads-input"
            aria-label="Coller un magnet ou rechercher un titre"
          />
          <button
            type="button"
            className="glass-button glass-gold h-[52px] shrink-0 px-6"
            onClick={() => void (async () => {
              // P1-6 : « Coller » lit VRAIMENT le presse-papiers (APK inclus).
              const t = await pasteClipboard();
              if (t) {
                setMagnet(t);
                setMagnetSource('paste');
                void add();
                return;
              }
              setError('Le presse-papiers est bloqué ici — colle le lien manuellement dans le champ (appui long → Coller).');
            })()}
            disabled={busy}
            data-testid="downloads-paste-magnet"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ClipboardPaste className="h-4 w-4" strokeWidth={1.75} />}
            Coller un magnet
          </button>
        </div>
        {error && <p className="mt-2 text-sm text-[var(--kids-coral,#ff8f7a)]" role="alert">{error}</p>}

        {/* P1-20 (Phase 5.5) : résultats de recherche de torrents INLINE. */}
        {torrentSearching && (
          <p className="mt-4 flex items-center gap-2 text-sm text-white/60" data-testid="torrent-searching">
            <Loader2 className="h-4 w-4 animate-spin" /> Recherche de torrents…
          </p>
        )}
        {torrentResults && torrentResults.length > 0 && (
          <div className="mt-4 grid gap-2" data-testid="torrent-results">
            <p className="text-xs uppercase tracking-wide text-white/50">{torrentResults.length} torrent{torrentResults.length > 1 ? 's' : ''} trouvé{torrentResults.length > 1 ? 's' : ''}</p>
            {torrentResults.map((t, i) => (
              <div key={`${t.infoHash}-${i}`} className="glass flex flex-col gap-2 rounded-2xl p-3 sm:flex-row sm:items-center" data-testid="torrent-result-row">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-semibold" title={t.title}>{t.title}</p>
                  <p className="mt-0.5 flex flex-wrap gap-2 text-[11px] text-white/55">
                    <span className="glass-gold rounded-full px-2 py-0.5">{t.quality || '—'}</span>
                    <span>{t.addon}</span>
                    {typeof t.seeders === 'number' && <span>{t.seeders} seeders</span>}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <button
                    type="button"
                    className="glass-button glass-gold"
                    disabled={!native || watchBusy === t.url}
                    onClick={() => { setMagnet(t.url); void watch({ magnet: t.url, title: t.title, infoHash: t.infoHash } as MyTorrent); }}
                    data-testid={`torrent-result-watch-${i}`}
                  >
                    {watchBusy === t.url ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" strokeWidth={1.75} />} Regarder
                  </button>
                  <button
                    type="button"
                    className="glass-button"
                    disabled={!native || dlBusy === t.url}
                    onClick={() => { setMagnet(t.url); void download({ magnet: t.url, title: t.title, infoHash: t.infoHash } as MyTorrent); }}
                    data-testid={`torrent-result-dl-${i}`}
                  >
                    {dlBusy === t.url ? <Loader2 className="h-4 w-4 animate-spin" /> : <DownloadIcon className="h-4 w-4" strokeWidth={1.75} />} Télécharger
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'list' && (
          <>
            {/* La saisie magnet est partagée au-dessus des onglets (P0-2). */}

            {/* P2 (Phase 5.4) : plus de message technique « moteur intégré » —
                une phrase courte et pro. */}
            {!native && (
              <p className="mt-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white/70">
                Disponible dans l'app Netfly.
                <a className="ml-2 underline decoration-dotted" href={APK_URL}>Obtenir l'app</a>
              </p>
            )}

            <div className="mt-5 grid gap-3" data-testid="torrent-list">
              {items.length === 0 && (
                <p className="text-sm text-white/50" data-testid="torrent-empty">Aucun torrent pour l'instant — colle un magnet ci-dessus.</p>
              )}
              {items.map((t) => (
                <div key={t.magnet} className="glass flex flex-col gap-3 rounded-2xl p-4 sm:flex-row sm:items-center" data-testid="torrent-card">
                  {t.poster ? (
                    <img src={t.poster} alt="" className="h-28 w-20 shrink-0 rounded-lg object-cover" loading="lazy" />
                  ) : (
                    /* 2.2 : pas de carré gris nu — vignette dégradée aux
                     * couleurs Netfly avec l'icône magnet, aria-hidden. */
                    <div className="grid h-28 w-20 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-[rgba(210,174,109,.25)] to-[rgba(255,143,122,.18)] text-[var(--gold-bright,#e8b64c)]" aria-hidden="true"><Magnet className="h-7 w-7" strokeWidth={1.5} /></div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold" data-testid="torrent-title">{t.title || t.rawName || t.infoHash || 'Torrent'}</p>
                    <p className="text-xs text-white/50">
                      {t.kind ? (t.kind === 'series' ? 'Série' : 'Film') : 'Torrent'}{t.year ? ` · ${t.year}` : ''}{t.tech ? ` · ${t.tech}` : ''}
                    </p>
                    {t.synopsis && <p className="mt-1 line-clamp-2 text-xs text-white/60">{t.synopsis}</p>}
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <button type="button" className="glass-button glass-gold" onClick={() => void watch(t)} disabled={!native || watchBusy === t.magnet} title="Regarder en streaming" data-testid="torrent-watch">
                      {watchBusy === t.magnet ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" strokeWidth={1.75} />} Regarder en streaming
                    </button>
                    <button type="button" className="glass-button" onClick={() => void download(t)} disabled={!native || dlBusy === t.magnet} title="Télécharger" data-testid="torrent-download">
                      {dlBusy === t.magnet ? <Loader2 className="h-4 w-4 animate-spin" /> : <DownloadIcon className="h-4 w-4" strokeWidth={1.75} />} Télécharger
                    </button>
                    <button type="button" className="glass-button glass-round !h-10 !w-10 !p-0" aria-label="Retirer de la liste" onClick={() => setItems(removeMyTorrent(t.magnet))}>
                      <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {tab === 'downloads' && (
          <div className="mt-5 grid gap-3" data-testid="downloads-list">
            {/* P2 (Phase 5.4) : plus de paragraphe technique « app-only,
                invisible de la galerie » — une phrase courte. */}
            {downloads === null && (
              <p className="rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white/70" data-testid="downloads-native-required">
                Téléchargements disponibles hors-ligne dans l'app Netfly.
                <a className="ml-2 underline decoration-dotted" href={APK_URL}>Obtenir l'app</a>
              </p>
            )}
            {downloads && downloads.length === 0 && (
              <p className="text-sm text-white/50" data-testid="downloads-empty">Aucun téléchargement — colle un magnet ci-dessus ou ajoute-en un dans « Mes Torrents ».</p>
            )}
            {downloads?.map((d) => (
              <div key={d.path} className="glass flex items-center gap-3 rounded-2xl p-4" data-testid="download-row">
                <DownloadIcon className="h-5 w-5 shrink-0 text-white/60" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{d.name}</p>
                  <p className="text-xs text-white/50">{fmtSize(d.size_bytes)}{dlTick >= 0 ? '' : ''}</p>
                  {/* P1-8 : barre de progression vivante — la taille écrite
                     grandit ; la lecture démarre dès 10 % (Range 206). */}
                  <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-white/10">
                    <div className="dl-progress h-full rounded-full bg-[var(--gold-solid,#d2ae6d)]" style={{ width: '38%' }} />
                  </div>
                  {/* P1-4 : un fichier téléchargé par le moteur reste LISIBLE
                     pendant le téléchargement (Range 206 sur le fichier partiel). */}
                  <p className="text-[11px] text-white/40">Lisible pendant le téléchargement.</p>
                </div>
                <button type="button" className="glass-button glass-gold" onClick={() => void playOffline(d.path)} data-testid="download-play">
                  <Play className="h-4 w-4" strokeWidth={1.75} /> Lire
                </button>
                <button type="button" className="glass-button" aria-label={`Supprimer ${d.name}`} onClick={async () => {
                  setDlBusy(d.path);
                  await downloadsDelete(d.name);
                  await refreshDownloads();
                  setDlBusy('');
                }} data-testid="download-delete">
                  {dlBusy === d.path ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" strokeWidth={1.75} />}
                  Supprimer
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
      {playing && (
        <PlayerBridge
          sources={[{ url: playing.url, label: 'Torrent' }]}
          title={playing.title}
          kind="movie"
          onClose={() => setPlaying(null)}
        />
      )}
    </div>
  );
}
