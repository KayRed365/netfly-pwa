import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Magnet, Download as DownloadIcon, Play, Trash2, Loader2, ClipboardPaste, HardDrive, Captions } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import PlayerBridge from '@/components/player/PlayerBridge';
import { toast } from 'sonner';
import { APK_URL } from '@/lib/native-download';
import { isNativeShell } from '@/lib/native-shell';
import { isDirectStream } from '@/lib/native-sources';
import { isTorrentUrl, resolveTorrentStream } from '@/lib/native-torrent';
import {
  listMyTorrents,
  saveMyTorrent,
  removeMyTorrent,
  parseMagnet,
  lookupTorrentMeta,
  describeTech,
  type MyTorrent,
} from '@/lib/my-torrents';
import { downloadsList, downloadsDelete, downloadStart, downloadStatus, playOffline, type DownloadEntry, type DownloadStatus } from '@/lib/downloads-store';
import { CountryFlag } from '@/components/ui/channel-card';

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
 *  Le tout était affiché en texte brut sur UNE ligne qui débordait de la carte
 *  (capture PWA « spiderman » : pays hors cadre, boutons inatteignables).
 *  Ce parseur sépare : nom propre, taille, tracker, codes pays.
 *
 *  P57 P1-1 (26/12) — LES INFOS PERDUES SONT RESTAURÉES : le fix 5.6 ne
 *  lisait QUE les pays de la ligne tracker. Les langues audio (VF, VFF, VFQ,
 *  VOSTFR, TRUEFRENCH, MULTI, DUAL, DUBBED…), les sous-titres (SUBFRENCH,
 *  SUBFR, SUB, MULTI SUB) et les drapeaux de langues sont de nouveau extraits
 *  du nom du torrent — d'un coup d'œil, l'utilisateur sait si le torrent est
 *  doublé FR, sous-titré, et de quels pays il vient. */
export interface TorrentDisplay {
  name: string;
  seeders?: number;
  size?: string;
  tracker?: string;
  countries: string[];
  /** P57 P1-1 : langues AUDIO détectées (VF, VFF, VFQ, VOSTFR, MULTI…) —
   *  ordre de priorité : première occurrence du nom d'abord. */
  audio: string[];
  /** P57 P1-1 : sous-titres détectés (SUBFRENCH, SUBFR, SUB, MULTI SUB). */
  subs: string[];
  /** P57 P1-1 : codes pays dérivés des langues détectées (VF → FR,
   *  VO/ENG → GB) — drapeaux affichés à côté de ceux du tracker. */
  langCountries: string[];
}

/** Jetons AUDIO reconnus → code de drapeau. Le premier match du nom gagne la
 *  priorité d'affichage ; « MULTI » implique FR + EN (doublage + VO). */
const AUDIO_TOKENS: Array<[RegExp, string, string | null]> = [
  [/\bVOSTFR\b/i, 'VOSTFR', 'FR'],
  [/\bTRUEFRENCH\b/i, 'TRUEFRENCH', 'FR'],
  [/\bVFF\b/i, 'VFF', 'FR'],
  [/\bVFQ\b/i, 'VFQ', 'FR'],
  [/\bVFI\b/i, 'VFI', 'FR'],
  [/\bFRENCH\b/i, 'FRENCH', 'FR'],
  [/\bFRAN[CG]AIS\b/i, 'FRENCH', 'FR'],
  [/\bMULTI\b/i, 'MULTI', 'FR'],
  [/\bDUAL(?:\s*AUDIO)?\b/i, 'DUAL', 'GB'],
  [/\bDUBBED?\b/i, 'DUB', 'GB'],
  [/\bENGLISH\b/i, 'ENG', 'GB'],
  [/\bENG\b/i, 'ENG', 'GB'],
  [/\bVOST(?:\b|ANG)/i, 'VOST', 'GB'],
  [/\bVO\b/i, 'VO', 'GB'],
];

const SUB_TOKENS: Array<[RegExp, string]> = [
  [/\bSUB\s?FRENCH\b/i, 'SUB-FR'],
  [/\bSUBFRENCH\b/i, 'SUB-FR'],
  [/\bSUB\s?FR\b/i, 'SUB-FR'],
  [/\bMULTI\s*SUBS?\b/i, 'MULTI SUB'],
  [/\bSUBS?\b/i, 'SUB'],
  [/\bSOUS[-\s]?TITR[ÉE]S?\b/i, 'SUB'],
];

export function parseStremioTitle(raw: string): TorrentDisplay {
  const lines = String(raw || '').split('\n').map((s) => s.trim()).filter(Boolean);
  const name = (lines[0] || 'Torrent').replace(/\s+/g, ' ').trim() || 'Torrent';
  let seeders: number | undefined;
  let size: string | undefined;
  let tracker: string | undefined;
  const countries: string[] = [];
  for (const line of lines.slice(1)) {
    if (seeders === undefined) {
      const sm = /\uD83D\uDC64\s*([\d\s\u202f]+)\s*(?:seeders?)?/i.exec(line) || /([\d\s\u202f]+)\s*seeders?/i.exec(line);
      if (sm) seeders = Number(sm[1].replace(/[\s\u202f]/g, '')) || undefined;
    }
    if (!size) {
      const zm = /\uD83D\uDCBE\s*([\d.]+\s*[KMGT]B)/i.exec(line) || /\b(\d[\d.]+\s*[KMGT]B)\b/i.exec(line);
      if (zm) size = zm[1].toUpperCase();
    }
    const cm = /(?:\uD83D\uDCBB|\u2699\uFE0F?|\uD83D\uDD27)\s*(.+)$/.exec(line) || /^\s*(ThePirateBay|TorrentGalaxy|1337x|YTS|RARBG|KickassTorrents|Torrentio)\b(.*)$/.exec(line);
    if (cm && !tracker) {
      // Les codes pays partagent la ligne du tracker (« 💻 ThePirateBay GB / IT »)
      // — on découpe la LIGNE ENTIÈRE, pas seulement le premier groupe.
      const parts = line.split(/[\s/|]+/).map((p) => p.trim()).filter(Boolean);
      const codes = parts.filter((p) => /^[A-Z]{2}$/.test(p));
      tracker = parts.find((p) => !/^[A-Z]{2}$/.test(p) && !/^(?:\uD83D\uDCBB|\u2699|\uD83D\uDD27)$/.test(p));
      countries.push(...codes);
    }
  }
  // P57 P1-1 : langues audio + sous-titres, lues sur le NOM (et les lignes
  // méta — certains addons les répètent). Première occurrence = prioritaire.
  const haystack = `${name} ${lines.slice(1).join(' ')}`;
  const audio: Array<{ token: string; flag: string | null }> = [];
  for (const [re, token, flag] of AUDIO_TOKENS) {
    if (re.test(haystack) && !audio.some((a) => a.token === token)) audio.push({ token, flag });
  }
  const subs: string[] = [];
  for (const [re, token] of SUB_TOKENS) {
    if (re.test(haystack) && !subs.includes(token)) subs.push(token);
  }
  // Drapeaux dérivés des langues : VF/VFF/VOSTFR/MULTI → FR, VO/ENG → GB.
  const langCountries = audio.map((a) => a.flag).filter((f): f is string => !!f);
  return {
    name,
    seeders,
    size,
    tracker,
    countries: [...new Set(countries)],
    audio: audio.map((a) => a.token),
    subs,
    langCountries: [...new Set(langCountries)],
  };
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
  // P56 (P1-3) — progression réelle (download_status) par nom de fichier.
  const [dlStatuses, setDlStatuses] = useState<Record<string, DownloadStatus>>({});
  // P56 (P1-3) — détection « en cours » pour les TORRENTS (taille inconnue) :
  // le fichier grandit entre deux polls → en cours ; stable → terminé.
  const [dlGrowing, setDlGrowing] = useState<Record<string, boolean>>({});
  const lastSizes = useRef<Map<string, number>>(new Map());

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
    const got = await resolveTorrentStream(url, label);
    setWatchBusy('');
    if (got) {
      try {
        sessionStorage.setItem('netfly_native_stream', got.streamUrl);
        sessionStorage.setItem('netfly_native_stream_title', label || 'Torrent');
        window.dispatchEvent(new CustomEvent('netfly:torrent-ready', { detail: { streamUrl: got.streamUrl, title: label } }));
      } catch { /* ignore */ }
      setPlaying({ url: got.streamUrl, title: label || 'Torrent' });
      return;
    }
    // P0-4 : PLUS JAMAIS d'échec silencieux (pare-feu, lien mort, moteur busy).
    setError('Torrent indisponible pour le moment. Si Windows a demandé d\u2019autoriser Netfly dans le pare-feu, accepte « Réseaux privés » puis réessaie.');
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
      const got = await resolveTorrentStream(url, label);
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

  const download = (t: MyTorrent) => downloadFromUrl(t.magnet, t.title || t.rawName || 'Torrent');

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
              setError('Le presse-papiers est bloqué ici — colle le lien manuellement dans le champ (appui long → Coller).');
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
                      {(disp.countries.length > 0 || disp.langCountries.length > 0) && (
                        <span className="inline-flex items-center gap-1" title={`${disp.countries.concat(disp.langCountries).join(', ')}`}>
                          {disp.countries.slice(0, 5).map((c) => <CountryFlag key={`c-${c}`} code={c} size="sm" />)}
                          {disp.langCountries.slice(0, 3).map((c) => <CountryFlag key={`l-${c}`} code={c} size="sm" />)}
                        </span>
                      )}
                      {/* P57 P1-1 : langues AUDIO (VF, VOSTFR, MULTI, DUAL…) —
                          la réponse à « où sont passées les infos ? ». */}
                      {disp.audio.length > 0 && (
                        <span className="inline-flex flex-wrap items-center gap-1" title={`Audio : ${disp.audio.join(', ')}`}>
                          {disp.audio.slice(0, 3).map((a) => (
                            <span key={a} className="rounded-full border border-white/15 bg-white/10 px-2 py-0.5 font-semibold text-white/80">{a}</span>
                          ))}
                        </span>
                      )}
                      {/* P57 P1-1 : sous-titres détectés (badge explicite). */}
                      {disp.subs.length > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/10 px-2 py-0.5 text-white/70" title={`Sous-titres : ${disp.subs.join(', ')}`}>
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
              // P56 (P1-3) — progression RÉELLE :
              //  · statut HTTP connu → % exact (octets écrits / total) ;
              //  · sinon (torrent) → « en cours » tant que la taille grandit
              //    entre deux polls, taille seule sinon (honnête, sans faux %).
              const st = dlStatuses[d.name];
              const inProgress = st ? !st.done : Boolean(dlGrowing[d.name]);
              const pct = st && st.totalBytes > 0 ? Math.min(100, Math.round((100 * st.downloadedBytes) / st.totalBytes)) : null;
              return (
                <div key={d.path} className="glass flex items-center gap-3 rounded-2xl p-4" data-testid="download-row">
                  <DownloadIcon className="h-5 w-5 shrink-0 text-white/60" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{d.name}</p>
                    <p className="text-xs text-white/50">
                      {pct !== null
                        ? `${pct} % — ${fmtSize(st!.downloadedBytes)} / ${fmtSize(st!.totalBytes)}`
                        : inProgress
                          ? `En cours — ${fmtSize(d.size_bytes)} écrits`
                          : fmtSize(d.size_bytes)}
                    </p>
                    {/* P56 (P1-3) : barre réelle quand le total est connu,
                        indéterminée (balayage) sinon — jamais de faux %. */}
                    <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-white/10">
                      {pct !== null ? (
                        <div className="h-full rounded-full bg-[var(--gold-solid,#d2ae6d)]" style={{ width: `${pct}%` }} />
                      ) : (
                        inProgress && <div className="dl-progress-ind h-full rounded-full bg-[var(--gold-solid,#d2ae6d)]" />
                      )}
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
    </div>
  );
}
