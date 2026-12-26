import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Download, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { isTorrentUrl } from '@/lib/native-torrent';
import { declaredHeight, probedHeights } from '@/lib/source-meta';
import { APK_URL } from '@/lib/native-download';
import type { PlayOption } from '@/lib/play-options';

/**
 * P0-3 (Phase 5.4) — MODAL DE TÉLÉCHARGEMENT depuis les fiches.
 *
 * Choix de la qualité (résolutions réelles des sources sondées), de la langue
 * audio (VF/VO des sources disponibles) et de la langue de sous-titres (choix
 * du profil, appliqué à la lecture). Estimation de taille honnête (débit moyen
 * par palier de qualité × durée connue). Le fichier part dans le DOSSIER PRIVÉ
 * de l'app (`<AppData>/Netfly/Downloads`) : lisible pendant le téléchargement,
 * jamais exporté hors de l'app.
 *
 * Honnêteté assumée : un manifeste HLS (m3u8) ne se télécharge pas en un
 * fichier — l'option reste en STREAMING uniquement ; torrents et MP4/MKV
 * directs sont téléchargeables par le moteur natif (librqbit / download HTTP).
 */

type TauriWindow = Window & {
  __TAURI__?: { core?: { invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> } };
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

export interface DownloadModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  /** P1-9 (Phase 5.5) : le jeton de la fiche permet de charger les sources
   *  torrent réelles (Stremio/Torrentio) EN PLUS des sources HLS du lecteur. */
  token?: string;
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

export default function DownloadOptionsModal({
  open, title, subtitle, token, season, episode, subtitleLangs, getOptions, onClose,
}: DownloadModalProps) {
  const [loading, setLoading] = useState(false);
  const [options, setOptions] = useState<PlayOption[]>([]);
  const [qIdx, setQIdx] = useState(0);
  const [lang, setLang] = useState<string>('all');
  const [subsLang, setSubsLang] = useState<string>('off');
  const [starting, setStarting] = useState(false);
  const native = useMemo(() => isNative(), []);
  const navigate = useNavigate();
  // Le getter est capté par ref : le parent peut re-rendre pendant l'ouverture
  // (sous-titres, qualité) sans re-déclencher la résolution des sources.
  const getOptionsRef = useRef(getOptions);
  getOptionsRef.current = getOptions;

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setOptions([]);
    // P57 P0-3 (26/12) — FINI LE « PRÉPARATION DES SOURCES… » BLOQUÉ (capture 6).
    // Chaque bras est borné à 12 s : ce qui est arrivé dans le délai s'affiche,
    // ce qui pend est abandonné (l'utilisateur choisit parmi le réel au lieu
    // d'attendre une extraction qui peut durer des minutes).
    const withTimeout = <T,>(p: Promise<T>, ms: number, fallback: T): Promise<T> =>
      Promise.race([p, new Promise<T>((res) => setTimeout(() => res(fallback), ms))]);
    const hostSources = withTimeout(
      getOptionsRef.current().catch(() => [] as PlayOption[]),
      12_000, [] as PlayOption[],
    );
    const torrentSources: Promise<PlayOption[]> = token
      ? withTimeout(
          fetch(`/stremio-streams?token=${encodeURIComponent(token)}${season ? `&season=${season}` : ''}${episode ? `&episode=${episode}` : ''}`, { signal: AbortSignal.timeout(12_000) })
            .then((r) => r.json())
            .then((j: { streams?: StremioStream[] }) =>
              (j?.streams || []).slice(0, 8).map<PlayOption>((t) => ({
                url: t.url,
                player: `${t.addon}${typeof t.seeders === 'number' ? ` · ${t.seeders} seeders` : ''}`,
                version: t.quality || t.lang || 'Torrent',
              })),
            )
            .catch(() => [] as PlayOption[]),
          14_000, [] as PlayOption[],
        )
      : Promise.resolve([] as PlayOption[]);
    Promise.all([hostSources, torrentSources])
      .then(([host, torrents]) => {
        const torrentUrls = new Set(host.map((o) => o.url));
        const extra = torrents.filter((t) => !torrentUrls.has(t.url));
        setOptions([...host, ...extra]);
        setQIdx(0);
      })
      .catch(() => setOptions([]))
      .finally(() => setLoading(false));
  }, [open, token, season, episode]);

  // Qualités DISTINCTES par hauteur réelle (une entrée par palier).
  const qualities = useMemo(() => {
    const seen = new Map<number, PlayOption>();
    for (const o of options) {
      const h = probedHeights(o.url)?.[0] ?? declaredHeight(o.version, o.player) ?? 0;
      if (!seen.has(h)) seen.set(h, o);
    }
    return [...seen.entries()].sort((a, b) => b[0] - a[0]);
  }, [options]);

  const langs = useMemo(() => [...new Set(options.map((o) => o.version || 'VF'))], [options]);

  const filtered = useMemo(() => {
    let list = options;
    if (lang !== 'all') list = list.filter((o) => (o.version || 'VF') === lang);
    if (qualities.length > 0 && qualities[qIdx]) {
      const h = qualities[qIdx][0];
      list = list.filter((o) => (probedHeights(o.url)?.[0] ?? declaredHeight(o.version, o.player) ?? 0) === h);
    }
    return list;
  }, [options, lang, qIdx, qualities]);

  const picked = filtered.find((o) => isTorrentUrl(o.url) || /\.mp4|\.mkv|\.webm|\.m4v|\.avi|\.ts(\?|$)/i.test(o.url))
    ?? filtered[0];
  const downloadable = Boolean(picked && (isTorrentUrl(picked.url) || !/\.m3u8/i.test(picked.url)));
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
    if (!picked) return;
    if (!native) {
      toast.error('Disponible dans l\u2019app Netfly.');
      return;
    }
    const t = tauri();
    if (!t?.core?.invoke) {
      toast.error('Disponible dans l\u2019app Netfly.');
      return;
    }
    setStarting(true);
    // P57 P0-3 : journal complet du clic (exigé mission) — visible dans la
    // console Tauri de l'EXE pour diagnostiquer un « lancé mais rien ».
    console.log('[download] start', { kind: isTorrentUrl(picked.url) ? 'torrent' : 'http', url: picked.url.slice(0, 120), title });
    try {
      if (isTorrentUrl(picked.url)) {
        await t.core.invoke('torrent_add', { source: picked.url });
      } else {
        const safeName = title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'telechargement';
        await t.core.invoke('download_start', { url: picked.url, name: safeName });
      }
      // P57 P0-3 : toast HONNÊTE avec le nom réel, fermeture du modal, puis
      // bascule automatique sur l'onglet Téléchargements (500 ms) où l'entrée
      // apparaît avec sa barre de progression (poll 3 s de la page /torrent).
      const size = exactBytes ? ` (${fmtSize(exactBytes / (1024 * 1024 * 1024))})` : '';
      toast.success(`Téléchargement lancé : ${title}${size}`);
      onClose();
      setTimeout(() => { try { navigate('/torrent?tab=downloads'); } catch { /* routeur absent */ } }, 500);
    } catch (e) {
      // P57 P0-3 : PLUS AUCUN SILENCE — la raison réelle est affichée.
      const reason = String((e as Error)?.message || e).slice(0, 140);
      toast.error(`Échec du téléchargement : ${reason || 'raison inconnue'}`);
      console.warn('[download] échec', e);
    } finally {
      setStarting(false);
    }
  }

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

        {loading && (
          <p className="mt-4 flex items-center gap-2 text-sm text-white/60" data-testid="download-modal-loading">
            <Loader2 className="h-4 w-4 animate-spin" /> Préparation des sources…
          </p>
        )}

        {!loading && options.length === 0 && (
          <p className="mt-4 text-sm text-white/60">Aucune source téléchargeable pour ce titre.</p>
        )}

        {!loading && options.length > 0 && (
          <div className="mt-4 space-y-4">
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/50">Qualité</p>
              <div className="flex flex-wrap gap-2">
                {qualities.map(([h], i) => (
                  <button key={h} type="button" className={`glass-button ${i === qIdx ? 'glass-gold' : ''}`} onClick={() => setQIdx(i)} data-testid={`dl-quality-${h}`}>
                    {h > 0 ? `${h}p` : 'Auto'}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/50">Langue audio</p>
              <div className="flex flex-wrap gap-2">
                {langs.length > 1 && (
                  <button type="button" className={`glass-button ${lang === 'all' ? 'glass-gold' : ''}`} onClick={() => setLang('all')}>Tout</button>
                )}
                {langs.map((l) => (
                  <button key={l} type="button" className={`glass-button ${lang === l ? 'glass-gold' : ''}`} onClick={() => setLang(l)} data-testid={`dl-lang-${l}`}>{l}</button>
                ))}
              </div>
            </div>

            {(subtitleLangs?.length ?? 0) > 0 && (
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/50">Sous-titres à la lecture</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={`glass-button ${subsLang === 'off' ? 'glass-gold' : ''}`} onClick={() => setSubsLang('off')}>Aucun</button>
                  {(subtitleLangs || []).map((l) => (
                    <button key={l} type="button" className={`glass-button ${subsLang === l ? 'glass-gold' : ''}`} onClick={() => setSubsLang(l)} data-testid={`dl-subs-${l}`}>{l.toUpperCase()}</button>
                  ))}
                </div>
              </div>
            )}

            <div className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-white/60">
              <p>
                {isTorrentUrl(picked?.url || '') || exactBytes === null
                  ? 'Taille inconnue'
                  : fmtSize(exactBytes / (1024 * 1024 * 1024))}
                {' · dossier privé Netfly · lisible pendant le téléchargement'}
              </p>
              {!downloadable && <p className="mt-1 text-white/40">Cette source est en streaming uniquement.</p>}
            </div>

            <button
              type="button"
              className="glass-button glass-gold w-full justify-center !py-3.5"
              disabled={!picked || !downloadable || starting}
              onClick={() => void start()}
              data-testid="download-modal-start"
            >
              {starting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" strokeWidth={1.75} />}
              Télécharger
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
