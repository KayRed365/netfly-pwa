import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Download as DownloadIcon, Trash2, Loader2, HardDrive } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import { nativeExt, nativeExtensionsAvailable, type InstalledPlugin } from '@/lib/native-extensions';
import '@/styles/profiles.css';

/**
 * Hors-ligne (/downloads) : contenus prêts à être lus sans connexion.
 *
 * Ici, « hors-ligne » couvre deux choses :
 * - les modules de sources préparés sur l'appareil, qui permettent la
 *   résolution hors-ligne de catalogues déjà vus ;
 * - les titres que l'application a stockés dans son espace privé.
 *
 * Les titres vidéo passent par le shell natif (stockage sandboxé, invisible
 * de la galerie système). En navigateur classique, le canal natif n'est pas
 * disponible : on affiche un message explicite au lieu d'un onglet vide.
 */

type NativeTitle = {
  id: string;
  title: string;
  cover?: string;
  sizeMb?: number;
  savedAt?: string;
};

type WindowWithTauri = Window & {
  __TAURI__?: {
    core?: { invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> };
  };
};

async function fetchNativeTitles(): Promise<NativeTitle[]> {
  if (typeof window === 'undefined') return [];
  const invoke = (window as WindowWithTauri).__TAURI__?.core?.invoke;
  if (!invoke) return [];
  try {
    const list = await invoke<NativeTitle[]>('offline_list');
    return Array.isArray(list) ? list : [];
  } catch {
    // La commande n'existe pas encore dans ce build : on reste honnête.
    return [];
  }
}

async function removeNativeTitle(id: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const invoke = (window as WindowWithTauri).__TAURI__?.core?.invoke;
  if (!invoke) return false;
  try {
    await invoke('offline_remove', { id });
    return true;
  } catch {
    return false;
  }
}

export default function Offline() {
  const native = nativeExtensionsAvailable();
  const [modules, setModules] = useState<InstalledPlugin[]>([]);
  const [titles, setTitles] = useState<NativeTitle[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const [mods, items] = await Promise.all([
        native ? nativeExt.installed().catch(() => []) : Promise.resolve([] as InstalledPlugin[]),
        fetchNativeTitles(),
      ]);
      if (cancelled) return;
      setModules(mods);
      setTitles(items);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [native]);

  const totalSize = useMemo(() => titles.reduce((n, t) => n + (t.sizeMb || 0), 0), [titles]);

  const drop = async (id: string) => {
    setBusy(id);
    const ok = await removeNativeTitle(id);
    if (ok) setTitles((rows) => rows.filter((t) => t.id !== id));
    setBusy(null);
  };

  return (
    <>
      <Navbar />
      <div className="set-page">
        <Link to="/settings" className="pf-btn mb-5 inline-flex">
          <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
          Retour
        </Link>

        <div className="set-head">
          <div>
            <p className="text-xl font-semibold">Hors-ligne</p>
            <p className="text-[13px] text-white/45">
              Titres et modules prêts à être lus sans connexion. Les fichiers sont conservés dans
              l'espace privé de l'application : ils n'apparaissent jamais dans la galerie système.
            </p>
          </div>
          <div className="hidden items-center gap-2 text-right sm:flex">
            <HardDrive className="h-4 w-4 text-white/40" strokeWidth={1.75} />
            <p className="text-[12px] text-white/50">
              {titles.length} titre{titles.length > 1 ? 's' : ''}
              {totalSize > 0 && ` · ${Math.round(totalSize)} Mo`}
            </p>
          </div>
        </div>

        {!native && (
          <div className="set-card mb-5 py-4 text-[13px] text-white/60">
            Le téléchargement de titres pour la lecture hors-ligne est disponible dans l'application
            Netfly. Ici, tu retrouves tes modules synchronisés avec ton profil ; les titres
            téléchargés dans l'application y apparaîtront aussi.
          </div>
        )}

        <section className="set-sec">
          <h2>Titres hors-ligne ({titles.length})</h2>
          <div className="set-card">
            {loading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="h-5 w-5 animate-spin text-white/40" />
              </div>
            ) : titles.length === 0 ? (
              <p className="px-1 py-4 text-[13px] text-white/45">
                {native
                  ? 'Rien pour l\'instant. Touche l\'icône « Télécharger » sur une fiche pour conserver un titre.'
                  : 'Ouvre l\'application Netfly pour télécharger des titres hors-ligne.'}
              </p>
            ) : (
              titles.map((t) => (
                <div key={t.id} className="pf-row">
                  <div className="flex items-center gap-3">
                    {t.cover ? (
                      <img src={t.cover} alt="" className="h-12 w-8 rounded-sm object-cover" loading="lazy" />
                    ) : (
                      <span className="grid h-12 w-8 place-items-center rounded-sm bg-white/5">
                        <DownloadIcon className="h-3.5 w-3.5 text-white/40" />
                      </span>
                    )}
                    <div className="pf-row-text">
                      <p>{t.title}</p>
                      <span>
                        {t.sizeMb ? `${Math.round(t.sizeMb)} Mo` : 'Taille inconnue'}
                        {t.savedAt && ` · ${new Date(t.savedAt).toLocaleDateString()}`}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="pf-btn danger !px-3 !py-1.5"
                    onClick={() => drop(t.id)}
                    disabled={busy === t.id}
                    aria-label={`Supprimer ${t.title}`}
                  >
                    {busy === t.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />}
                  </button>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="set-sec">
          <h2>Modules préparés ({modules.length})</h2>
          <div className="set-card">
            {modules.length === 0 ? (
              <p className="px-1 py-4 text-[13px] text-white/45">
                Aucun module préparé. Va dans{' '}
                <Link to="/extensions" className="text-[var(--gold-bright)] underline">Extensions</Link>{' '}
                pour en activer.
              </p>
            ) : (
              modules.map((p) => (
                <div key={p.name} className="pf-row">
                  <div className="pf-row-text">
                    <p>{p.name}</p>
                    <span>{(p.language || '??').toUpperCase()} · {(p.types || []).join(', ') || 'tous types'}</span>
                  </div>
                  <span className="rounded-full bg-[#7fd1a0]/15 px-2.5 py-1 text-[11px] text-[#7fd1a0]">Prêt</span>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </>
  );
}
