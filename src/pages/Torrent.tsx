import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Magnet, Download as DownloadIcon, Play, Trash2, Loader2, ClipboardPaste, HardDrive, Captions, Pause, X, Film } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import PlayerBridge from '@/components/player/PlayerBridge';
import { toast } from 'sonner';
import { APK_URL } from '@/lib/native-download';
import { isNativeShell } from '@/lib/native-shell';
import { isDirectStream } from '@/lib/native-sources';
import { isTorrentUrl, resolveTorrentStream, prepareTorrentPlay } from '@/lib/native-torrent';
import {
  listMyTorrents,
  saveMyTorrent,
  removeMyTorrent,
  parseMagnet,
  lookupTorrentMeta,
  describeTech,
  type MyTorrent,
} from '@/lib/my-torrents';
import {
  downloadsList, downloadsDelete, downloadsDeleteDetailed, downloadStart, downloadStatus, playOffline,
  torrentStatus, torrentPause, torrentResume, torrentFiles, torrentStreamUrl,
  downloadPause, downloadResume,
  type DownloadEntry, type DownloadStatus, type TorrentStatus, type TorrentFileInfo,
} from '@/lib/downloads-store';
// P0-1 Fix 1.2 (5.11) : les étapes de téléchargement vont au journal in-app.
import { logDiag } from '@/lib/telemetry';
import { CountryFlag } from '@/components/ui/channel-card';
// P5.9 B-7 : parseur extrait en module PUR (src/lib/torrent-parse.ts) pour
// être testé unitairement — même comportement, mêmes jetons.
import { parseStremioTitle, isFrAudioToken } from '@/lib/torrent-parse';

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

/** P56 (P1-1) — les addons Stremio empilent dans `title` plusieurs LIGNES :
 *  nom, « 👤 912 », « 💾 26.28 GB », « 💻 ThePirateBay GB / IT / CH » (pays).
 *  P5.9 B-7 : le parseur vit désormais dans src/lib/torrent-parse.ts
 *  (module pur, testé unitairement) — importé plus haut. */


/** P1-6 (Phase 5.5) : bouton « Coller » RÉEL — navigator.clipboard.readText,
 *  avec repli clavier (focus du champ) si la WebView Android refuse.
 *  P5.10 B-6 — Android WebView : navigator.clipboard.readText() est bloqué
 *  SILENCIEUSEMENT (aucun popup OS — « il n'y a toujours aucun pop-up »).
 *  Deux niveaux :
 *    1. pont Java window.NetflyBridge.readClipboard() — injecté dans la
 *       WebView par le shell APK (MainActivity.kt, patché par
 *       scripts/android_gradle_patch.py côté netfly-native : override
 *       onWebViewCreate + addJavascriptInterface, ClipboardManager direct,
 *       sans permission runtime ni popup) ;
 *    2. API web standard (navigateur, WebView2 EXE).
 *  En cas d'échec total : message discret (appui long → Coller), JAMAIS
 *  « presse-papiers bloqué ». */
async function pasteClipboard(): Promise<string | null> {
  try {
    const bridge = (window as unknown as { NetflyBridge?: { readClipboard?: () => string | null } }).NetflyBridge;
    if (bridge?.readClipboard) {
      const t = bridge.readClipboard();
      if (t && t.trim()) return t.trim();
    }
  } catch { /* pont absent (navigateur / EXE) : repli web */ }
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
 * P56 (Phase 5.6) — retours captures réelles 26/12 :
 *  · P0-1 : « Regarder » ouvre le LECTEUR NETFLY (Sources/Qualité/PiP), pas
 *    un <video> nu — le flux loopback du moteur est désormais classé « direct »
 *    (native-sources-pure.ts) ; un flux http direct d'un addon (débrid) est
 *    joué TEL QUEL, même en navigateur ;
 *  · P1-1 : drapeaux pays (CountryFlag, les mêmes que Live TV), titre
 *    tronqué 2 lignes, boutons TOUJOURS visibles (grille 1fr auto) ;
 *  · P1-2 : la carte ENTIÈRE est cliquable (pas seulement les boutons) ;
 *  · P1-3 : progression RÉELLE (download_status : octets / Content-Length),
 *    barre indéterminée honnête pour les torrents (taille inconnue) — la
 *    fausse barre figée à 38 % est supprimée ;
 *  · P1-7 : recherche labellisée « Rechercher un torrent » + sections
 *    « Résultats de recherche » / « Mes téléchargements » séparées.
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
  const magnetState = useState('');
  const magnet = magnetState[0];
  const setMagnet = magnetState[1];
  const magnetSourceState = useState<'paste' | 'manual'>('manual');
  const magnetSource = magnetSourceState[0];
  const setMagnetSource = magnetSourceState[1];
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
  // P56 (P1-3) — progression réelle (download_status) par nom de fichier.
  const [dlStatuses, setDlStatuses] = useState<Record<string, DownloadStatus>>({});
  // P56 (P1-3) — détection « en cours » pour les TORRENTS (taille inconnue) :
  // le fichier grandit entre deux polls → en cours ; stable → terminé.
  const [dlGrowing, setDlGrowing] = useState<Record<string, boolean>>({});
  const lastSizes = useRef<Map<string, number>>(new Map());
  // P0-2 (5.11) — statut torrent RÉEL (%, vitesse, ETA) par id du registre.
  const [dlTorrentStatuses, setDlTorrentStatuses] = useState<Record<string, TorrentStatus>>({});
  // P0-2 Fix 2.3 (5.11) — popup de détail au clic sur une carte + drill-down
  // série : la fiche complète et la liste des fichiers/épisodes du torrent.
  const [dlDetail, setDlDetail] = useState<DownloadEntry | null>(null);
  const [dlFiles, setDlFiles] = useState<TorrentFileInfo[] | null>(null);
  const [dlFilesBusy, setDlFilesBusy] = useState(false);

  const refreshDownloads = useCallback(async () => {
    const list = await downloadsList();
    setDownloads(list);
    // P56 (P1-3) : statut HTTP réel pour chaque entrée (octets / total) et
    // détection de croissance pour les fichiers torrent (hors registre HTTP).
    const growing: Record<string, boolean> = {};
    if (list?.length) {
      const entries = await Promise.all(list.map(async (d) => [d.name, await downloadStatus(d.name)] as const));
      const map: Record<string, DownloadStatus> = {};
      for (const [name, st] of entries) if (st) map[name] = st;
      for (const d of list) {
        if (map[d.name]) continue; // statut HTTP fiable : pas d'heuristique
        const prev = lastSizes.current.get(d.name);
        growing[d.name] = prev === undefined ? d.size_bytes > 0 : d.size_bytes > prev;
        lastSizes.current.set(d.name, d.size_bytes);
      }
      setDlStatuses(map);
    } else {
      setDlStatuses({});
      lastSizes.current.clear();
    }
    setDlGrowing(growing);
    // P0-2 (5.11) : progression RÉELLE des torrents (librqbit stats) — la
    // barre indéterminée éternelle devient un vrai % + vitesse + ETA.
    const tmap: Record<string, TorrentStatus> = {};
    if (list?.length) {
      const torrentEntries = list.filter((d) => d.is_torrent && d.path.startsWith('torrent:'));
      const tResults = await Promise.all(
        torrentEntries.map(async (d) => {
          const id = d.path.slice('torrent:'.length);
          return [id, await torrentStatus(id)] as const;
        }),
      );
      for (const [id, st] of tResults) if (st) tmap[id] = st;
    }
    setDlTorrentStatuses(tmap);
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

  /** P56 (P0-1/P1-2) — « Regarder » : UNE entrée pour tout.
   *  · flux direct http(s) (débrid d'un addon, stream loopback déjà résolu)
   *    → lecteur Netfly ICI, y compris en navigateur ;
   *  · magnet + shell natif → moteur torrent → flux loopback → lecteur Netfly ;
   *  · magnet + navigateur → message explicite (JAMAIS un clic mort). */
  async function watchFromUrl(url: string, label: string) {
    setError('');
    if (!isTorrentUrl(url)) {
      if (isDirectStream(url)) {
        setPlaying({ url, title: label });
        return;
      }
      setError('Ce flux ne peut pas être lu dans le lecteur intégré.');
      toast.error('Ce flux ne peut pas être lu dans le lecteur intégré.');
      return;
    }
    if (!native) {
      const msg = 'Le streaming torrent tourne dans l\u2019app Netfly (moteur intégré). Installe-la pour regarder ce torrent — en navigateur, cherche le même titre dans le catalogue.';
      setError(msg);
      toast.error('Le streaming torrent nécessite l\u2019app Netfly.');
      return;
    }
    setWatchBusy(url);
    // Lot 1.1 L1.1 — une LECTURE ne crée JAMAIS un téléchargement permanent :
    // torrent_prepare (session PLAY, cache temporaire) et non torrent_add.
    const outcome = await prepareTorrentPlay(url, { title: label || 'Torrent' });
    setWatchBusy('');
    if (outcome && outcome.status === 'ready') {
      try {
        sessionStorage.setItem('netfly_native_stream', outcome.stream_url);
        sessionStorage.setItem('netfly_native_stream_title', label || 'Torrent');
        window.dispatchEvent(new CustomEvent('netfly:torrent-ready', { detail: { streamUrl: outcome.stream_url, title: label } }));
      } catch { /* ignore */ }
      setPlaying({ url: outcome.stream_url, title: label || 'Torrent' });
      return;
    }
    if (outcome && (outcome.status === 'ambiguous' || outcome.status === 'not_found')) {
      // Lot 1.1 L1.2/L1.3 — jamais un choix silencieux du premier fichier :
      // les candidats du moteur sont exposés honnêtement.
      const names = outcome.candidates.map((c) => `• ${c.name}`).join('\n');
      setError(`${outcome.message}${names ? `\n\nFichiers vidéo disponibles :\n${names}` : ''}`);
      toast.error('Torrent ambigu — sélectionnez le fichier depuis le lecteur du titre.');
      return;
    }
    if (outcome && outcome.status === 'conflict') {
      // Lot 1.1 L1.1 — collision PLAY/DOWNLOAD explicite (type + propriétaire).
      setError(outcome.message);
      toast.warning(outcome.message.slice(0, 140));
      return;
    }
    const msg = outcome && outcome.status === 'error' ? outcome.message : 'moteur indisponible';
    // P0-4 : PLUS JAMAIS d'échec silencieux (pare-feu, lien mort, moteur busy).
    setError(`Torrent indisponible (${msg.slice(0, 120)}). Si Windows a demandé d\u2019autoriser Netfly dans le pare-feu, accepte « Réseaux privés » puis réessaie.`);
    toast.error('Torrent indisponible pour le moment. Réessaie dans un instant.');
  }

  const watch = (t: MyTorrent) => watchFromUrl(t.magnet, t.title || t.rawName || 'Torrent');

  /** P56 (P1-3) — « Télécharger » : moteur natif (torrent) OU download_start
   *  (flux direct http) → entrée IMMÉDIATE dans Téléchargements + toast. */
  async function downloadFromUrl(url: string, label: string) {
    setError('');
    if (!isTorrentUrl(url)) {
      if (!native) {
        const msg = 'Les téléchargements sont écrits par l\u2019app Netfly (dossier privé). Installe-la pour télécharger.';
        setError(msg);
        toast.error('Télécharger nécessite l\u2019app Netfly.');
        return;
      }
      if (!isDirectStream(url)) {
        setError('Ce flux ne peut pas être téléchargé (manifeste HLS = lecture en streaming).');
        toast.error('Ce flux reste en streaming (HLS non téléchargeable).');
        return;
      }
      setDlBusy(url);
      console.log(`[download] start {kind:"http", title:"${label}"}`);
      const st = await downloadStart(url, label || 'telechargement');
      setDlBusy('');
      if (!st) {
        setError('Téléchargement impossible pour le moment. Réessaie dans un instant.');
        toast.error('Téléchargement impossible pour le moment.');
        return;
      }
      setDlStatuses((m) => ({ ...m, [st.name]: st }));
      await refreshDownloads();
      setTab('downloads');
      toast.success(`Téléchargement lancé : ${st.name}`);
      return;
    }
    if (!native) {
      const msg = 'Le téléchargement torrent tourne dans l\u2019app Netfly (moteur intégré). Installe-la pour télécharger.';
      setError(msg);
      toast.error('Le téléchargement torrent nécessite l\u2019app Netfly.');
      return;
    }
    setDlBusy(url);
    try {
      console.log(`[download] start {kind:"torrent", title:"${label}"}`);
      const got = await resolveTorrentStream(url, label);
      if (!got) {
        setError('Le moteur torrent n\u2019a pas pu ajouter ce magnet (lien mort ou moteur occupé). Réessaie dans un instant.');
        toast.error('Téléchargement impossible — le moteur n\u2019a pas accepté ce magnet.');
        return;
      }
      // P5.10 B-2 : la liste est relue IMMÉDIATEMENT (pas d'attente du poll
      // 3 s) — le registre my-torrents.json du shell fait apparaître l'entrée
      // même si aucun octet n'est encore écrit sur le disque.
      await refreshDownloads();
      setTab('downloads');
      toast.success(`Téléchargement lancé : ${got.name || label}`);
    } finally {
      setDlBusy('');
    }
  }

  const download = (t: MyTorrent) => downloadFromUrl(t.magnet, t.title || t.rawName || 'Torrent');

  // P0-2 Fix 2.3 (5.11) : ouverture du popup de détail — pour une entrée
  // TORRENT on charge la liste des fichiers (drill-down série/épisodes).
  const openDetail = useCallback(async (d: DownloadEntry) => {
    setDlDetail(d);
    setDlFiles(null);
    if (!d.is_torrent || !d.path.startsWith('torrent:')) return;
    setDlFilesBusy(true);
    const files = await torrentFiles(d.path.slice('torrent:'.length));
    setDlFilesBusy(false);
    if (files && files.length) setDlFiles(files);
    logDiag('downloads', 'détail ouvert', { name: d.name, files: files?.length ?? null });
  }, []);

  /** Lecture d'un fichier précis d'un torrent (épisode du drill-down). */
  const playTorrentFile = useCallback(async (id: string, file: TorrentFileInfo | null) => {
    const url = await torrentStreamUrl(id, file ? file.index : 0);
    if (!url) {
      toast.error('Flux indisponible — le moteur torrent ne tourne plus pour ce torrent. Ré-ajoute le magnet.');
      return;
    }
    setPlaying({ url, title: file ? file.name : 'Torrent' });
  }, []);

  // P0-2 Fix 2.2 (5.11) : cover/titre/synopsis des entrées — la reconnaissance
  // (« Mes Torrents ») a déjà fait le travail pour les magnets collés ; on
  // matche le registre shell par magnet pour récupérer poster + synopsis.
  const metaByMagnet = useMemo(() => {
    const m: Record<string, MyTorrent> = {};
    for (const t of items) if (t.magnet) m[t.magnet] = t;
    return m;
  }, [items]);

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

        {/* P1-7 : la recherche est CLAIREMENT labellisée — un titre lance la
            recherche de torrents (Stremio), un magnet est ajouté à Mes Torrents. */}
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <input
            className="glass h-[52px] w-full rounded-full px-5 text-[var(--fs-body)] outline-none placeholder:text-white/35 focus:border-[rgba(210,174,109,.45)]"
            placeholder="Rechercher un torrent (par nom ou IMDb) ou coller un magnet"
            value={magnet}
            onChange={(e) => setMagnet(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void add();
            }}
            data-testid="downloads-input"
            aria-label="Rechercher un torrent (par nom ou IMDb) ou coller un magnet"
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
              setError('Impossible de lire le presse-papiers automatiquement — appui long dans le champ → Coller.');
            })()}
            disabled={busy}
            data-testid="downloads-paste-magnet"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ClipboardPaste className="h-4 w-4" strokeWidth={1.75} />}
            Coller un magnet
          </button>
        </div>
        <p className="mt-1.5 text-xs text-white/40">Un titre lance la recherche de torrents · un lien magnet:?xt=… est ajouté à « Mes Torrents ».</p>
        {error && <p className="mt-2 text-sm text-[var(--kids-coral,#ff8f7a)]" role="alert">{error}</p>}

        {/* P1-20 (Phase 5.5) + P56 — résultats de recherche, carte ENTIÈRE
            cliquable, drapeaux, boutons toujours visibles. */}
        {torrentSearching && (
          <p className="mt-4 flex items-center gap-2 text-sm text-white/60" data-testid="torrent-searching">
            <Loader2 className="h-4 w-4 animate-spin" /> Recherche de torrents…
          </p>
        )}
        {torrentResults && torrentResults.length > 0 && (
          <div className="mt-4 grid gap-2" data-testid="torrent-results">
            {/* P1-7 : section distincte de « Mes téléchargements ». */}
            <p className="text-xs uppercase tracking-wide text-white/50">Résultats de recherche — {torrentResults.length} torrent{torrentResults.length > 1 ? 's' : ''}</p>
            {torrentResults.map((t, i) => {
              const disp = parseStremioTitle(t.title);
              const direct = isDirectStream(t.url) && !isTorrentUrl(t.url);
              return (
                <div
                  key={`${t.infoHash}-${i}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => void watchFromUrl(t.url, disp.name)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void watchFromUrl(t.url, disp.name); } }}
                  className="glass grid min-w-0 cursor-pointer grid-cols-[1fr_auto] items-center gap-2 overflow-hidden rounded-2xl p-3"
                  data-testid="torrent-result-row"
                >
                  <div className="min-w-0">
                    <p className="line-clamp-2 break-all text-[13px] font-semibold" title={disp.name}>{disp.name}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-white/55">
                      <span className="glass-gold rounded-full px-2 py-0.5">{t.quality || '—'}</span>
                      {disp.size && <span>Taille {disp.size}</span>}
                      {typeof disp.seeders === 'number' && <span>{disp.seeders} seeders</span>}
                      <span>{t.addon}{disp.tracker ? ` · ${disp.tracker}` : ''}</span>
                      {/* P57 P1-1 : TOUS les drapeaux en un coup d'œil — pays du
                          tracker (GB / IT / CH…) PUIS langues déduites (VF → FR,
                          VO → GB). Tooltip = nom complet du torrent. */}
                      {/* P5.9 B-7 : chaque drapeau est ciblable par le test
                          E2E (data-testid="flag", un par code). */}
                      {(disp.countries.length > 0 || disp.langCountries.length > 0) && (
                        <span className="inline-flex items-center gap-1" title={`${disp.countries.concat(disp.langCountries).join(', ')}`}>
                          {disp.countries.slice(0, 5).map((c) => <span key={`c-${c}`} data-testid="flag"><CountryFlag code={c} size="sm" /></span>)}
                          {disp.langCountries.slice(0, 3).map((c) => <span key={`l-${c}`} data-testid="flag"><CountryFlag code={c} size="sm" /></span>)}
                        </span>
                      )}
                      {/* P57 P1-1 : langues AUDIO (VF, VOSTFR, MULTI, DUAL…) —
                          badge-fr pour les jetons doublage FR, badge-audio sinon
                          (P5.9 B-7). */}
                      {disp.audio.length > 0 && (
                        <span className="inline-flex flex-wrap items-center gap-1" title={`Audio : ${disp.audio.join(', ')}`}>
                          {disp.audio.slice(0, 3).map((a) => (
                            <span key={a} data-testid={isFrAudioToken(a) ? 'badge-fr' : 'badge-audio'} className="rounded-full border border-white/15 bg-white/10 px-2 py-0.5 font-semibold text-white/80">{a}</span>
                          ))}
                        </span>
                      )}
                      {/* P57 P1-1 : sous-titres détectés (badge explicite). */}
                      {disp.subs.length > 0 && (
                        <span data-testid="badge-sub" className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/10 px-2 py-0.5 text-white/70" title={`Sous-titres : ${disp.subs.join(', ')}`}>
                          <Captions className="h-3.5 w-3.5" strokeWidth={1.75} />
                          {disp.subs.includes('SUB-FR') ? 'Sous-titres FR' : disp.subs[0]}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-2" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="glass-button glass-gold"
                      disabled={watchBusy === t.url}
                      onClick={() => void watchFromUrl(t.url, disp.name)}
                      data-testid={`torrent-result-watch-${i}`}
                      title={direct ? 'Regarder (flux direct)' : 'Regarder avec le moteur torrent de l\u2019app'}
                    >
                      {watchBusy === t.url ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" strokeWidth={1.75} />} Regarder
                    </button>
                    <button
                      type="button"
                      className="glass-button"
                      disabled={dlBusy === t.url}
                      onClick={() => void downloadFromUrl(t.url, disp.name)}
                      data-testid={`torrent-result-dl-${i}`}
                      title={direct ? 'Télécharger (flux direct)' : 'Télécharger avec le moteur torrent de l\u2019app'}
                    >
                      {dlBusy === t.url ? <Loader2 className="h-4 w-4 animate-spin" /> : <DownloadIcon className="h-4 w-4" strokeWidth={1.75} />} Télécharger
                    </button>
                  </div>
                </div>
              );
            })}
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
            {/* P1-7 : la section « Mes téléchargements » est distincte des
                résultats de recherche au-dessus. */}
            <p className="text-xs uppercase tracking-wide text-white/50">Mes téléchargements</p>
            <p className="sr-only" data-tick={dlTick} />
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
            {downloads?.map((d) => {
              // P0-2 (5.11) — VRAIES CARTES COMPLÈTES (capture 4/7 : juste une
              // barre + Supprimer). Chaque carte porte : cover + titre + méta
              // (% réel · vitesse · ETA), description (2 lignes), boutons
              // Lire / Pause / Reprendre / Supprimer. Clic sur la carte (pas
              // sur un bouton) → popup de détail + drill-down fichiers.
              const isTorrentEntry = Boolean((d as { is_torrent?: boolean }).is_torrent);
              const torrentId = isTorrentEntry ? d.path.slice('torrent:'.length) : '';
              const ts = isTorrentEntry ? dlTorrentStatuses[torrentId] : undefined;
              const st = dlStatuses[d.name];
              const meta = d.magnet ? metaByMagnet[d.magnet] : undefined;
              const displayTitle = (meta?.title || d.name.replace(/^\[Torrent\]\s*/, '')).trim();
              const poster = meta?.poster;
              const inProgress = ts ? !ts.paused && !ts.finished : st ? !st.done : isTorrentEntry || Boolean(dlGrowing[d.name]);
              const pct = ts && ts.total_bytes > 0
                ? Math.min(100, Math.round(ts.progress_pct))
                : st && st.totalBytes > 0
                  ? Math.min(100, Math.round((100 * st.downloadedBytes) / st.totalBytes))
                  : null;
              const speedMo = ts ? ts.download_speed_bps / (1024 * 1024) : 0;
              const eta = ts?.eta_seconds ?? null;
              const etaLabel = eta === null || eta <= 0
                ? null
                : eta >= 3600
                  ? `${Math.floor(eta / 3600)} h ${String(Math.round((eta % 3600) / 60)).padStart(2, '0')}`
                  : eta >= 60
                    ? `${Math.round(eta / 60)} min`
                    : `${eta} s`;
              const statusLine = ts
                ? ts.paused
                  ? `En pause — ${pct ?? 0} %`
                  : ts.finished
                    ? `Terminé — ${fmtSize(ts.total_bytes || d.size_bytes)}`
                    : pct !== null
                      ? `${pct} % — ${fmtSize(ts.downloaded_bytes)} / ${fmtSize(ts.total_bytes)}${speedMo > 0.05 ? ` · ${speedMo.toFixed(1).replace('.', ',')} Mo/s` : ''}${etaLabel ? ` · ETA ${etaLabel}` : ''}`
                      : 'En cours — moteur torrent (métadonnées…) — lisible pendant l\u2019avancement'
                : st
                  ? st.paused
                    ? pct !== null
                      ? `En pause — ${pct} %`
                      : `En pause — ${fmtSize(st.downloadedBytes)}`
                    : st.error
                      ? `Échec — ${st.error}`
                      : pct !== null
                        ? `${pct} % — ${fmtSize(st.downloadedBytes)} / ${fmtSize(st.totalBytes)}`
                        : inProgress
                          ? `En cours — ${fmtSize(d.size_bytes)} écrits`
                          : fmtSize(d.size_bytes)
                  : inProgress
                    ? `En cours — ${fmtSize(d.size_bytes)} écrits`
                    : fmtSize(d.size_bytes);
              return (
                <div
                  key={d.path}
                  className="glass rounded-2xl p-4"
                  data-testid="download-row"
                  role="button"
                  tabIndex={0}
                  aria-label={`Détail de ${displayTitle}`}
                  onClick={() => void openDetail(d)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void openDetail(d); }}
                >
                  <div className="flex items-center gap-3">
                    {poster ? (
                      <img src={poster} alt="" className="h-[64px] w-[44px] shrink-0 rounded-md object-cover" loading="lazy" />
                    ) : (
                      <DownloadIcon className="h-5 w-5 shrink-0 text-white/60" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{displayTitle}</p>
                      <p className="truncate text-xs text-white/50">{statusLine}</p>
                      <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-white/10" data-testid="download-progress">
                        {pct !== null ? (
                          <div className="h-full rounded-full bg-[var(--gold-solid,#d2ae6d)]" style={{ width: `${pct}%` }} />
                        ) : (
                          inProgress && <div className="dl-progress-ind h-full rounded-full bg-[var(--gold-solid,#d2ae6d)]" />
                        )}
                      </div>
                      {meta?.synopsis && (
                        <p
                          className="mt-1 text-[12px] text-white/45"
                          style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
                        >
                          {meta.synopsis}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2" onClick={(e) => e.stopPropagation()}>
                    {/* P1-4 : lisible PENDANT le téléchargement (Range 206 sur
                        le partiel). Torrent = fichier 0 ; HTTP = fichier disque. */}
                    {!isTorrentEntry && (
                      <button type="button" className="glass-button glass-gold" onClick={() => void playOffline(d.path)} data-testid="download-play">
                        <Play className="h-4 w-4" strokeWidth={1.75} /> Lire
                      </button>
                    )}
                    {isTorrentEntry && (
                      <button type="button" className="glass-button glass-gold" onClick={() => void playTorrentFile(torrentId, null)} data-testid="download-play">
                        <Play className="h-4 w-4" strokeWidth={1.75} /> Lire
                      </button>
                    )}
                    {isTorrentEntry && ts && !ts.paused && !ts.finished && (
                      <button type="button" className="glass-button" disabled={dlBusy === d.path} onClick={async () => {
                        setDlBusy(d.path);
                        const ok = await torrentPause(torrentId);
                        setDlBusy('');
                        if (ok) { toast.success('Téléchargement en pause'); await refreshDownloads(); }
                        else toast.error('Pause impossible — le moteur torrent ne tourne plus pour ce torrent.');
                      }} data-testid="download-pause">
                        <Pause className="h-4 w-4" strokeWidth={1.75} /> Pause
                      </button>
                    )}
                    {isTorrentEntry && ts?.paused && (
                      <button type="button" className="glass-button" disabled={dlBusy === d.path} onClick={async () => {
                        setDlBusy(d.path);
                        const ok = await torrentResume(torrentId);
                        setDlBusy('');
                        if (ok) { toast.success('Reprise du téléchargement'); await refreshDownloads(); }
                        else toast.error('Reprise impossible — ré-ajoute le magnet dans « Mes Torrents ».');
                      }} data-testid="download-resume">
                        <Play className="h-4 w-4" strokeWidth={1.75} /> Reprendre
                      </button>
                    )}
                    {/* P5.12 — pause/reprise RÉELLE des téléchargements HTTP/HLS
                        (fichier partiel conservé ; reprise Range / par segments). */}
                    {!isTorrentEntry && st && !st.done && !st.paused && (
                      <button type="button" className="glass-button" disabled={dlBusy === d.path} onClick={async () => {
                        setDlBusy(d.path);
                        const ok = await downloadPause(d.name);
                        setDlBusy('');
                        if (ok) { toast.success('Téléchargement en pause'); await refreshDownloads(); }
                        else toast.error('Pause impossible — ce téléchargement n\'est plus actif.');
                      }} data-testid="download-pause-http">
                        <Pause className="h-4 w-4" strokeWidth={1.75} /> Pause
                      </button>
                    )}
                    {!isTorrentEntry && st?.paused && (
                      <button type="button" className="glass-button" disabled={dlBusy === d.path} onClick={async () => {
                        setDlBusy(d.path);
                        const resumed = await downloadResume(d.name);
                        setDlBusy('');
                        if (resumed) { toast.success('Reprise du téléchargement'); await refreshDownloads(); }
                        else toast.error('Reprise impossible — réessaie depuis la source du titre.');
                      }} data-testid="download-resume-http">
                        <Play className="h-4 w-4" strokeWidth={1.75} /> Reprendre
                      </button>
                    )}
                    <button type="button" className="glass-button" aria-label={`Supprimer ${d.name}`} onClick={async () => {
                      setDlBusy(d.path);
                      // P5.10 B-2 : une entrée TORRENT (path « torrent:<id> »)
                      // retire l'entrée du registre shell, pas un fichier disque.
                      // Lot 1.1 L1.5 : si l'arrêt du torrent échoue, le moteur
                      // CONSERVE l'entrée et renvoie une erreur exploitable —
                      // l'entrée reste VISIBLE dans la liste (jamais masquée).
                      const res = await downloadsDeleteDetailed(isTorrentEntry ? d.path : d.name);
                      if (res && !res.ok) {
                        toast.error(res.error || 'Suppression impossible — le torrent est encore actif. Réessaie dans un instant.');
                      } else if (res === null) {
                        toast.error('Suppression impossible : application native requise.');
                      }
                      await refreshDownloads();
                      setDlBusy('');
                    }} data-testid="download-delete">
                      {dlBusy === d.path ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" strokeWidth={1.75} />}
                      Supprimer
                    </button>
                  </div>
                </div>
              );
            })}
            {/* P56 (P1-3) : le dossier réel est rappelé — l'utilisateur sait où
                regardé les fichiers même hors de l'app. */}
            {native && downloads !== null && (
              <p className="flex items-center gap-1.5 text-[11px] text-white/35">
                <HardDrive className="h-3.5 w-3.5" /> Dossier privé de l'app (AppData/Netfly/Downloads) — invisible de la galerie.
              </p>
            )}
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
      {/* P0-2 Fix 2.3/2.4 (5.11) — popup de détail au clic sur une carte :
          description complète + état/progression + DRILL-DOWN SÉRIE (liste
          des fichiers/épisodes téléchargés, chacun lisible via le moteur). */}
      {dlDetail && (
        <div className="fixed inset-0 z-[200] grid place-items-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-label="Détail du téléchargement" data-testid="download-detail" onClick={() => setDlDetail(null)}>
          <div className="glass w-full max-w-lg rounded-2xl p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-lg font-semibold">{dlDetail.name.replace(/^\[Torrent\]\s*/, '')}</h3>
              <button type="button" className="glass-button glass-round !h-9 !w-9 !p-0" aria-label="Fermer" onClick={() => setDlDetail(null)} data-testid="download-detail-close">
                <X className="h-4 w-4" />
              </button>
            </div>
            {(() => {
              const isTorrentEntry = Boolean(dlDetail.is_torrent);
              const torrentId = isTorrentEntry ? dlDetail.path.slice('torrent:'.length) : '';
              const ts = isTorrentEntry ? dlTorrentStatuses[torrentId] : undefined;
              const meta = dlDetail.magnet ? metaByMagnet[dlDetail.magnet] : undefined;
              const pct = ts && ts.total_bytes > 0 ? Math.min(100, Math.round(ts.progress_pct)) : null;
              return (
                <>
                  <div className="mt-3 flex gap-4">
                    {meta?.poster && <img src={meta.poster} alt="" className="h-[96px] w-[66px] rounded-lg object-cover" loading="lazy" />}
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] text-white/60">
                        {ts
                          ? ts.paused
                            ? `En pause — ${pct ?? 0} %`
                            : ts.finished
                              ? 'Terminé'
                              : pct !== null
                                ? `${pct} % · ${(ts.download_speed_bps / (1024 * 1024)).toFixed(1).replace('.', ',')} Mo/s`
                                : 'En cours — moteur torrent'
                          : dlDetail.status === 'paused'
                            ? 'En pause (moteur relancé à la prochaine session)'
                            : 'Fichier local'}
                        {' · '}{fmtSize(dlDetail.size_bytes || (ts?.total_bytes ?? 0))}
                      </p>
                      {meta?.tech && <p className="mt-1 text-[12px] text-white/45">{meta.tech}</p>}
                      {meta?.synopsis && <p className="mt-2 text-[13px] text-white/60">{meta.synopsis}</p>}
                    </div>
                  </div>
                  {isTorrentEntry && (
                    <div className="mt-4">
                      <p className="text-xs font-semibold uppercase tracking-wide text-white/50">Fichiers du torrent</p>
                      {dlFilesBusy && <p className="mt-2 flex items-center gap-2 text-sm text-white/60"><Loader2 className="h-4 w-4 animate-spin" /> Lecture des fichiers…</p>}
                      {!dlFilesBusy && dlFiles && dlFiles.length === 0 && (
                        <p className="mt-2 text-sm text-white/50">Métadonnées pas encore prêtes — les fichiers apparaissent quand les peers répondent.</p>
                      )}
                      {!dlFilesBusy && dlFiles && dlFiles.length > 0 && (
                        <div className="mt-2 max-h-64 space-y-1 overflow-auto">
                          {dlFiles.map((f) => (
                            <div key={f.index} className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2">
                              <span className="min-w-0 flex-1 truncate text-[13px]" title={f.name}>
                                <Film className="mr-1.5 inline h-3.5 w-3.5 text-white/40" />{f.name.split(/[\\/]/).pop() || f.name}
                              </span>
                              <span className="shrink-0 text-[11px] text-white/40">{fmtSize(f.size_bytes)}</span>
                              <button type="button" className="glass-button glass-gold shrink-0 !py-1.5" onClick={() => void playTorrentFile(torrentId, f)} data-testid="episode-play">
                                <Play className="h-3.5 w-3.5" strokeWidth={1.8} /> Lire
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
}
