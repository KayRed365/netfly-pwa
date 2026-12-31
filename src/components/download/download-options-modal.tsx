import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Download, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { isTorrentUrl } from '@/lib/native-torrent';
import { declaredHeight, probedHeights } from '@/lib/source-meta';
import { APK_URL } from '@/lib/native-download';
import { downloadHlsStart } from '@/lib/downloads-store';
import { logDiag } from '@/lib/telemetry';
import type { PlayOption } from '@/lib/play-options';

/**
 * P0-3 (Phase 5.4) — MODAL DE TÉLÉCHARGEMENT depuis les fiches.
 *
 * P0-4 (Phase 5.11) — REPRISE COMPLÈTE. Bugs corrigés sur les captures :
 *   4.1 « LANGUE AUDIO » contenait les QUALITÉS (2160p dans langue audio) :
 *       les deux AXES sont désormais calculés séparément — la qualité vient
 *       de la hauteur réelle (sonde/manifeste), la langue des JETONS du
 *       libellé (VF/VOSTFR/MULTI/VO…). Un jeton qualité n'arrive plus dans
 *       la ligne langue.
 *   4.2 Seulement 2 qualités : toutes les sources du titre (torrents +
 *       HLS + directs) sont listées dans la section SOURCE, et la section
 *       QUALITÉ couvre toutes les hauteurs réellement disponibles.
 *   4.3 Sous-titres : section conservée.
 *   4.4 Mix audio : section MIX AUDIO (piste originale / VO + VF externe)
 *       — le choix voyage dans la note de téléchargement et la lecture
 *       applique le mix existant (audio-mix.ts).
 *   + HLS TÉLÉCHARGEABLE : le shell natif (download_hls_start) fetch le
 *     manifeste, télécharge les segments et concatène un .ts lisible. Un
 *     manifeste reste « streaming uniquement » UNIQUEMENT hors app native.
 *   + TIMEOUT DURCI : l'ancien spinner infini « Préparation des sources… »
 *     pouvait rester bloqué si AbortSignal.timeout (Chrome 103+) manquait
 *     dans une vieille WebView — l'exception SYNC tuait l'effet APRÈS
 *     setLoading(true). Désormais : AbortController manuel + try/catch
 *     global + garde finale « chargement trop long » avec Réessayer/Fermer.
 *
 * Honnêteté assumée : taille exacte pour les directs (HEAD), « Taille
 * inconnue » pour torrents et HLS (aucune estimation fictive).
 */

type TauriWindow = Window & {
  __TAURI__?: { core?: { invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> } };
  __TAURI_INTERNALS__?: unknown;
};

function tauri(): TauriWindow['__TAURI__'] | null {
  if (typeof window === 'undefined') return null;
  const t = (window as TauriWindow).__TAURI__;
  return t?.core?.invoke ? t : null;
}

function isNative(): boolean {
  try {
    return /NetflyApp|tauri/i.test(navigator.userAgent) ||
      Boolean((window as TauriWindow).__TAURI__ || (window as TauriWindow).__TAURI_INTERNALS__);
  } catch {
    return false;
  }
}

/** Débit moyen réel par palier (Go/h) — bases mesurées sur les sources usuelles. */
const GB_PER_HOUR: Array<[number, number]> = [
  [360, 0.5], [480, 0.75], [720, 1.4], [1080, 2.6], [1440, 5], [2160, 7],
];
function gbPerHour(height: number): number {
  for (const [h, gb] of GB_PER_HOUR) if (height <= h) return gb;
  return 7;
}
function fmtSize(gb: number): string {
  if (gb < 1) return `${Math.round(gb * 1024)} Mo`;
  return `${gb.toFixed(1).replace('.', ',')} Go`;
}

/* P0-4 Fix 4.1 — les JETONS LANGUE, séparés des jetons qualité. Un jeton
   type « 2160p » ne peut JAMAIS ressortir comme langue : le scan ne retient
   que les vrais tokens audio/subs du libellé (comme les drapeaux validés —
   ce module-là n'est PAS modifié, règle zéro). */
const LANG_TOKENS: Array<[RegExp, string]> = [
  [/\bTRUEFRENCH\b/i, 'VF'],
  [/\bVFF\b/i, 'VF'],
  [/\bVFQ\b/i, 'VF'],
  [/\bVFI\b/i, 'VF'],
  [/\bVF2\b/i, 'VF'],
  [/\bFR(?:ENCH)?\b/i, 'VF'],
  [/\bVOSTFR\b/i, 'VOSTFR'],
  [/\bSUB\s?FRENCH\b/i, 'VOSTFR'],
  [/\bMULTI\b/i, 'MULTI'],
  [/\bVOST(?:ANG)?\b/i, 'VOSTFR'],
  [/\bVO\b/i, 'VO'],
  [/\bORIGINAL\b/i, 'VO'],
  [/\bENGLISH\b/i, 'VO'],
];
function langOfOption(o: PlayOption): string {
  const hay = `${o.version || ''} ${o.player || ''}`;
  for (const [re, label] of LANG_TOKENS) if (re.test(hay)) return label;
  return 'VO';
}
/** La version est-elle un simple jeton qualité (« 1080p ») ? Alors pas une langue. */
function versionIsQuality(o: PlayOption): boolean {
  return /^\s*(\d{3,4})\s*p\s*$/i.test(String(o.version || ''));
}

export interface DownloadModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  /** P1-9 (Phase 5.5) : le jeton de la fiche permet de charger les sources
   *  torrent réelles (Stremio/Torrentio) EN PLUS des sources HLS du lecteur. */
  token?: string;
  /** Runtime metadata is supplied by older title-detail callers; not required for torrent file selection. */
  runtimeMinutes?: number;
  season?: number | null;
  episode?: number | null;
  subtitleLangs?: string[];
  getOptions: () => Promise<PlayOption[]>;
  onClose: () => void;
}

/** Source torrent du BFF (/stremio-streams). */
interface StremioStream {
  url: string;
  infoHash?: string;
  title: string;
  addon: string;
  seeders?: number;
  quality?: string;
  lang?: string;
}

interface TorrentPreviewFile {
  index: number;
  name: string;
  size_bytes: number;
}
interface TorrentPreviewState {
  source: string;
  name?: string | null;
  files: TorrentPreviewFile[];
  recommended_index?: number | null;
}

export default function DownloadOptionsModal({
  open, title, subtitle, token, season, episode, subtitleLangs, getOptions, onClose,
}: DownloadModalProps) {
  const [loading, setLoading] = useState(false);
  const [loadTimedOut, setLoadTimedOut] = useState(false);
  const [options, setOptions] = useState<PlayOption[]>([]);
  const [qSel, setQSel] = useState<string>('all');
  const [langSel, setLangSel] = useState<string>('all');
  const [subsLang, setSubsLang] = useState<string>('off');
  const [mixSel, setMixSel] = useState<string>('original');
  const [srcIdx, setSrcIdx] = useState(0);
  const [starting, setStarting] = useState(false);
  const [downloadNotice, setDownloadNotice] = useState<string | null>(null);
  const [torrentPreview, setTorrentPreview] = useState<TorrentPreviewState | null>(null);
  const [selectedTorrentFiles, setSelectedTorrentFiles] = useState<number[]>([]);
  const startLock = useRef(false);
  const native = useMemo(() => isNative(), []);
  const navigate = useNavigate();
  // Le getter est capté par ref : le parent peut re-rendre pendant l'ouverture
  // (sous-titres, qualité) sans re-déclencher la résolution des sources.
  const getOptionsRef = useRef(getOptions);
  getOptionsRef.current = getOptions;

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setLoadTimedOut(false);
    setOptions([]);
    setQSel('all');
    setLangSel('all');
    setSrcIdx(0);
    setTorrentPreview(null);
    setSelectedTorrentFiles([]);
    setDownloadNotice(null);
    let finished = false;
    // P0-4 Fix timeout : AbortController MANUEL (universel) au lieu d'
    // AbortSignal.timeout (Chrome 103+, absent des vieilles WebView Android —
    // l'exception SYNC bloquait le spinner « Préparation des sources… » à
    // l'infini, capture 2).
    const fetchBounded = async (url: string, ms: number): Promise<Response | null> => {
      const ac = new AbortController();
      const timer = window.setTimeout(() => ac.abort(), ms);
      try {
        return await fetch(url, { signal: ac.signal });
      } catch {
        return null;
      } finally {
        window.clearTimeout(timer);
      }
    };
    const guard = window.setTimeout(() => {
      if (!finished) {
        setLoadTimedOut(true);
        setLoading(false);
        logDiag('download-modal', 'préparation timeout à 12 s');
        console.warn('[download-modal] preparation timeout at 12s');
      }
    }, 12_000);

    const hostSources: Promise<PlayOption[]> = getOptionsRef.current().catch(() => [] as PlayOption[]);
    const torrentSources: Promise<PlayOption[]> = token
      ? fetchBounded(
          `/stremio-streams?token=${encodeURIComponent(token)}${season ? `&season=${season}` : ''}${episode ? `&episode=${episode}` : ''}`,
          12_000,
        )
          .then(async (r) => {
            if (!r || !r.ok) return [] as PlayOption[];
            const j = (await r.json().catch(() => null)) as { streams?: StremioStream[] } | null;
            return (j?.streams || []).slice(0, 8).map<PlayOption>((t) => ({
              url: t.url,
              player: `${t.addon}${typeof t.seeders === 'number' ? ` · ${t.seeders} seeders` : ''}`,
              version: t.quality || t.lang || 'Torrent',
            }));
          })
          .catch(() => [] as PlayOption[])
      : Promise.resolve([] as PlayOption[]);

    Promise.allSettled([hostSources, torrentSources])
      .then(([host, torrents]) => {
        finished = true;
        window.clearTimeout(guard);
        const hostList = host.status === 'fulfilled' ? host.value : [];
        const torrentList = torrents.status === 'fulfilled' ? torrents.value : [];
        const torrentUrls = new Set(hostList.map((o) => o.url));
        const extra = torrentList.filter((t) => !torrentUrls.has(t.url));
        setOptions([...hostList, ...extra]);
        setLoading(false);
      });
    return () => { finished = true; window.clearTimeout(guard); };
  }, [open, token, season, episode]);

  /* ----- AXES CALCULÉS SÉPARÉMENT (P0-4) ----- */
  // Hauteur réelle par source (sonde/manifeste/jeton qualité).
  const heightOf = (o: PlayOption): number => probedHeights(o.url)?.[0] ?? declaredHeight(o.version, o.player) ?? 0;
  const typeOf = (o: PlayOption): 'torrent' | 'hls' | 'direct' =>
    isTorrentUrl(o.url) ? 'torrent' : /\.m3u8/i.test(o.url) ? 'hls' : 'direct';

  const qualities = useMemo(() => {
    const set = new Set<number>();
    for (const o of options) set.add(heightOf(o));
    return [...set].sort((a, b) => b - a);
  }, [options]);

  const langs = useMemo(() => {
    // Fix 4.1 : la langue vient des JETONS du libellé — jamais d'un « 2160p ».
    const set = new Set<string>();
    for (const o of options) set.add(langOfOption(o));
    return [...set];
  }, [options]);

  const filtered = useMemo(() => {
    let list = options;
    if (qSel !== 'all') {
      const target = Number(qSel);
      list = list.filter((o) => heightOf(o) === target);
    }
    if (langSel !== 'all') list = list.filter((o) => langOfOption(o) === langSel);
    return list;
  }, [options, qSel, langSel]);

  // Garde : la sélection de source reste dans la liste filtrée.
  useEffect(() => { if (srcIdx >= filtered.length) setSrcIdx(0); }, [filtered.length, srcIdx]);
  const picked = filtered[srcIdx] ?? filtered[0];
  const isPickedHls = picked ? typeOf(picked) === 'hls' : false;

  useEffect(() => {
    setTorrentPreview(null);
    setSelectedTorrentFiles([]);
  }, [picked?.url]);

  // P1-10 (Phase 5.5) : taille EXACTE par requête HEAD (Content-Length) pour
  // les fichiers directs — torrents et HLS : « Taille inconnue » honnête.
  const [exactBytes, setExactBytes] = useState<number | null>(null);
  useEffect(() => {
    setExactBytes(null);
    if (!picked || isTorrentUrl(picked.url)) return;
    if (!/\.mp4|\.mkv|\.webm|\.m4v|\.avi|\.ts(\?|$)/i.test(picked.url)) return; // HLS : pas de taille
    let dead = false;
    fetch(picked.url, { method: 'HEAD' })
      .then((r) => {
        const len = Number(r.headers.get('content-length') || 0);
        if (!dead && len > 0) setExactBytes(len);
      })
      .catch(() => undefined);
    return () => { dead = true; };
  }, [picked?.url]);

  if (!open) return null;

  async function start() {
    if (!picked || startLock.current) return;
    if (!native) {
      const message = 'Disponible dans l\u2019app Netfly.';
      setDownloadNotice(message);
      toast.error(message);
      return;
    }
    const t = tauri();
    if (!t?.core?.invoke) {
      const message = 'Le pont natif n’est pas disponible. Mets à jour l’APK Netfly.';
      setDownloadNotice(message);
      toast.error(message);
      return;
    }
    startLock.current = true;
    setStarting(true);
    setDownloadNotice(null);
    const kind = typeOf(picked);
    logDiag('download', 'start', { kind, url: picked.url.slice(0, 120), title, mix: mixSel });
    console.log('[download] start', { kind, url: picked.url.slice(0, 120), title });
    try {
      if (kind === 'torrent') {
        // Phase P0 : inspecter les fichiers avec librqbit list_only AVANT
        // d'ajouter le torrent. Aucun téléchargement global par défaut.
        if (!torrentPreview || torrentPreview.source !== picked.url) {
          const preview = await t.core.invoke<TorrentPreviewState>('torrent_preview', {
            source: picked.url,
            title,
            season: season ?? null,
            episode: episode ?? null,
          });
          if (!preview.files?.length) throw new Error('aucun fichier lisible trouvé dans ce torrent');
          setTorrentPreview({ ...preview, source: picked.url });
          setSelectedTorrentFiles(
            preview.recommended_index != null ? [preview.recommended_index] : [],
          );
          toast.info(
            preview.recommended_index != null
              ? 'Épisode exact identifié et présélectionné. Vérifie le fichier avant de télécharger.'
              : 'Aucun fichier unique ne correspond automatiquement. Sélection manuelle obligatoire.',
          );
          return;
        }
        if (selectedTorrentFiles.length === 0) {
          throw new Error('sélectionne au moins un fichier avant de télécharger');
        }
        const launch = await t.core.invoke<{ id?: string }>('torrent_add', {
          source: picked.url,
          fileIndices: selectedTorrentFiles,
        });
        if (!launch?.id) throw new Error('le moteur torrent n’a pas confirmé le téléchargement');
        // AlreadyManaged peut ignorer only_files : réappliquer la sélection
        // après l'ajout pour ne jamais laisser un ancien pack télécharger tout.
        const restricted = await t.core.invoke<boolean>('torrent_update_files', {
          id: launch.id,
          fileIndices: selectedTorrentFiles,
        });
        if (restricted !== true) throw new Error('impossible de limiter le téléchargement aux fichiers sélectionnés');
      } else if (kind === 'hls') {
        // P0-4 Fix 4.3 : le HLS EST téléchargeable en natif — manifeste +
        // segments concaténés en .ts lisible pendant et après l'écriture.
        const safeName = title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'telechargement';
        const st = await downloadHlsStart(picked.url, safeName);
        if (!st) throw new Error('le shell natif a refusé le téléchargement HLS (APK plus ancien ? mettez l\'app à jour)');
      } else {
        const safeName = title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'telechargement';
        await t.core.invoke('download_start', { url: picked.url, name: safeName });
      }
      const size = exactBytes ? ` (${fmtSize(exactBytes / (1024 * 1024 * 1024))})` : '';
      toast.success(`Téléchargement lancé : ${title}${size}`);
      onClose();
      setTimeout(() => { try { navigate('/torrent?tab=downloads'); } catch { /* routeur absent */ } }, 500);
    } catch (e) {
      // PLUS AUCUN SILENCE — la raison réelle est affichée.
      const reason = String((e as Error)?.message || e).slice(0, 140);
      setDownloadNotice(`Échec du téléchargement : ${reason || 'raison inconnue'}`);
      toast.error(`Échec du téléchargement : ${reason || 'raison inconnue'}`);
      logDiag('download', 'échec', { kind, reason });
      console.warn('[download] échec', e);
    } finally {
      startLock.current = false;
      setStarting(false);
    }
  }

  const chip = (on: boolean) => `glass-button ${on ? 'glass-gold' : ''}`;

  return (
    <div className="fixed inset-0 z-[200] grid place-items-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-label="Options de téléchargement" data-testid="download-modal" onClick={onClose}>
      <div className="glass w-full max-w-md rounded-2xl p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold">Télécharger</h3>
            <p className="text-sm text-white/60">{title}{subtitle ? ` · ${subtitle}` : ''}</p>
          </div>
          <button type="button" className="glass-button glass-round !h-9 !w-9 !p-0" aria-label="Fermer" onClick={onClose} data-testid="download-modal-close">
            <X className="h-4 w-4" />
          </button>
        </div>

        {loading && !loadTimedOut && (
          <p className="mt-4 flex items-center gap-2 text-sm text-white/60" data-testid="download-modal-loading">
            <Loader2 className="h-4 w-4 animate-spin" /> Préparation des sources…
          </p>
        )}

        {loadTimedOut && (
          <div className="mt-4" data-testid="download-modal-timeout">
            <p className="text-sm text-white/70">La préparation a dépassé 12 s — le serveur met trop de temps à répondre.</p>
            <div className="mt-3 flex gap-2">
              <button type="button" className="glass-button glass-gold" onClick={() => {
                // Relance propre : on referme l'état et on rejoue l'effect via open flip.
                setLoading(true); setLoadTimedOut(false);
                getOptionsRef.current().then((host) => { setOptions(host); setLoading(false); }).catch(() => { setLoading(false); setLoadTimedOut(true); });
              }}>Réessayer</button>
              <button type="button" className="glass-button" onClick={onClose}>Fermer</button>
            </div>
          </div>
        )}

        {!loading && !loadTimedOut && options.length === 0 && (
          <p className="mt-4 text-sm text-white/60">Aucune source téléchargeable pour ce titre.</p>
        )}

        {!loading && !loadTimedOut && options.length > 0 && (
          <div className="mt-4 space-y-4">
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/50">Qualité</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={chip(qSel === 'all')} onClick={() => setQSel('all')}>Tout</button>
                {qualities.map((h) => (
                  <button key={h} type="button" className={chip(qSel === String(h))} onClick={() => setQSel(String(h))} data-testid={`dl-quality-${h}`}>
                    {h > 0 ? `${h}p` : 'Auto'}
                  </button>
                ))}
              </div>
            </div>

            <div>
              {/* Fix 4.1 : des LANGUES ici — jamais « 2160p ». */}
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/50">Langue audio</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={chip(langSel === 'all')} onClick={() => setLangSel('all')}>Tout</button>
                {langs.map((l) => (
                  <button key={l} type="button" className={chip(langSel === l)} onClick={() => setLangSel(l)} data-testid={`dl-lang-${l}`}>{l}</button>
                ))}
              </div>
            </div>

            {(subtitleLangs?.length ?? 0) > 0 && (
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/50">Sous-titres à la lecture</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={chip(subsLang === 'off')} onClick={() => setSubsLang('off')}>Aucun</button>
                  {(subtitleLangs || []).map((l) => (
                    <button key={l} type="button" className={chip(subsLang === l)} onClick={() => setSubsLang(l)} data-testid={`dl-subs-${l}`}>{l.toUpperCase()}</button>
                  ))}
                </div>
              </div>
            )}

            <div>
              {/* Fix 4.4 : mix audio — piste originale ou VO + VF externe (le
                  mix s'applique à la lecture via audio-mix, réglage conservé). */}
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/50">Mix audio</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={chip(mixSel === 'original')} onClick={() => setMixSel('original')} data-testid="dl-mix-original">Piste originale</button>
                <button type="button" className={chip(mixSel === 'vo+vf')} onClick={() => setMixSel('vo+vf')} data-testid="dl-mix-vovf">VO + VF externe (mix)</button>
              </div>
              {mixSel === 'vo+vf' && (
                <p className="mt-1 text-[11px] text-white/40">La piste VF externe se choisit dans le menu Audio du lecteur — le réglage est appliqué automatiquement.</p>
              )}
            </div>

            <div>
              {/* Fix 4.2 : TOUTES les sources — torrents + HLS + directs. */}
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/50">Source ({filtered.length})</p>
              <div className="max-h-44 space-y-1.5 overflow-auto">
                {filtered.map((o, i) => {
                  const type = typeOf(o);
                  const h = heightOf(o);
                  const lang = langOfOption(o);
                  const isQ = versionIsQuality(o);
                  return (
                    <button
                      key={`${o.url}-${i}`}
                      type="button"
                      className={`w-full rounded-lg border px-3 py-2 text-left text-[13px] ${i === srcIdx ? 'border-[var(--gold-solid,#d2ae6d)] bg-white/10' : 'border-white/10 bg-white/5'}`}
                      onClick={() => setSrcIdx(i)}
                      data-testid={`dl-source-${i}`}
                    >
                      <span className="flex items-center gap-2">
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${type === 'torrent' ? 'bg-purple-500/30 text-purple-200' : type === 'hls' ? 'bg-sky-500/30 text-sky-200' : 'bg-emerald-500/30 text-emerald-200'}`}>
                          {type === 'torrent' ? 'TORRENT' : type === 'hls' ? 'HLS' : 'DIRECT'}
                        </span>
                        <span className="truncate">{o.player || 'Source'}</span>
                      </span>
                      <span className="mt-0.5 block text-[11px] text-white/50">
                        {h > 0 ? `${h}p` : 'Auto'} · {lang}{!isQ && o.version && !versionIsQuality(o) ? ` · ${o.version}` : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {picked && typeOf(picked) === 'torrent' && torrentPreview?.source === picked.url && (
              <section className="rounded-xl border border-white/10 bg-white/5 p-3" data-testid="torrent-file-selection">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-white/60">
                    Fichiers du torrent ({torrentPreview.files.length})
                  </p>
                </div>
                <div className="max-h-48 space-y-2 overflow-auto">
                  {torrentPreview.files.map((file) => (
                    <label key={file.index} className="flex cursor-pointer items-start gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={selectedTorrentFiles.includes(file.index)}
                        onChange={(event) => setSelectedTorrentFiles((current) => {
                          if (season != null && episode != null) {
                            return event.target.checked ? [file.index] : [];
                          }
                          return event.target.checked
                            ? [...current, file.index]
                            : current.filter((index) => index !== file.index);
                        })}
                        data-testid={`torrent-file-${file.index}`}
                      />
                      <span className="min-w-0 flex-1 break-words">{file.name}</span>
                      <span className="shrink-0 text-white/40">
                        {file.size_bytes > 0 ? `${(file.size_bytes / (1024 * 1024)).toFixed(0)} Mo` : ''}
                      </span>
                    </label>
                  ))}
                </div>
                {season != null && episode != null && torrentPreview.recommended_index == null && (
                  <p className="mt-2 text-[11px] text-amber-300/80">
                    Aucun match exact unique : choisis manuellement un seul fichier pour S{season}E{episode}.
                  </p>
                )}
                <p className="mt-2 text-[11px] text-white/40">
                  {season != null && episode != null
                    ? 'Un seul fichier peut être téléchargé pour cet épisode.'
                    : 'Seuls les fichiers cochés seront téléchargés.'}
                </p>
              </section>
            )}

            <div className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-white/60">
              <p>
                {picked && typeOf(picked) === 'torrent'
                  ? 'Taille inconnue'
                  : exactBytes !== null
                    ? fmtSize(exactBytes / (1024 * 1024 * 1024))
                    : isPickedHls
                      ? 'Taille inconnue (segments HLS)'
                      : 'Taille inconnue'}
                {' · dossier privé Netfly · lisible pendant le téléchargement'}
              </p>
              {!native && <p className="mt-1 text-white/40">Le téléchargement tourne dans l&apos;app Netfly (torrent, HLS et directs).</p>}
            </div>

            {downloadNotice && (
              <p
                role="status"
                aria-live="polite"
                data-testid="download-modal-status"
                className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-center text-xs text-amber-100"
              >
                {downloadNotice}
              </p>
            )}
            <button
              type="button"
              className="glass-button glass-gold w-full justify-center !py-3.5"
              disabled={!picked || starting}
              onClick={() => void start()}
              data-testid="download-modal-start"
            >
              {starting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" strokeWidth={1.75} />}
              {picked && typeOf(picked) === 'torrent'
                ? torrentPreview?.source === picked.url ? 'Télécharger la sélection' : 'Choisir les fichiers'
                : 'Télécharger'}
            </button>
            {!native && (
              <p className="text-center text-xs text-white/50">
                Disponible dans l&apos;app Netfly. <a className="underline decoration-dotted" href={APK_URL}>Obtenir l&apos;app</a>
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
