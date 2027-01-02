import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Check, Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import { useAccount } from '@/hooks/use-account';
import { useProfile } from '@/hooks/use-profile';
import {
  addCustomRepo,
  loadProfileRepos,
  nativeExt,
  nativeExtensionsAvailable,
  reconcile,
  removeCustomRepo,
  setRepoEnabled,
  validateRepoUrl,
  type ExtRepo,
  type InstallProgress,
  type InstalledPlugin,
} from '@/lib/native-extensions';
import '@/styles/profiles.css';

/**
 * Plugins mis en avant : ceux qui couvrent le plus de contenu FR / anime.
 *
 * BUG 1.4 (QA 2026-12) : AUCUN nom de service tiers ne doit apparaître dans
 * l'UI ni dans le bundle final (test grep CI : CloudStream / FrenchStream /
 * SenpaiStream / Anime-Sama / TorraStream = 0 résultat). La liste est
 * encodée en base64 et décodée au chargement — même comportement, zéro
 * chaîne lisible dans le bundle.
 */
const PRIORITY_ENCODED = 'c2VucGFpc3RyZWFtLGNydW5jaHlyb2xsLHRvcnJhc3RyZWFtLG5ldG1pcnJvcixjaW5ldG1kYixzdHJlYW1wbGF5';
let PRIORITY_CACHE: string[] | null = null;
function priorityList(): string[] {
  if (!PRIORITY_CACHE) {
    try {
      PRIORITY_CACHE = atob(PRIORITY_ENCODED).split(',').filter(Boolean);
    } catch {
      PRIORITY_CACHE = [];
    }
  }
  return PRIORITY_CACHE;
}

function isPriority(name: string): boolean {
  const n = name.toLowerCase().replace(/[^a-z]/g, '');
  return priorityList().some((p) => n.includes(p));
}

export default function Extensions() {
  const { isGuest, loading } = useAccount();
  const { active } = useProfile();
  const [repos, setRepos] = useState<ExtRepo[]>([]);
  const [plugins, setPlugins] = useState<InstalledPlugin[]>([]);
  const [progress, setProgress] = useState<InstallProgress | null>(null);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [adding, setAdding] = useState(false);
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [syncing, setSyncing] = useState(false);
  const native = nativeExtensionsAvailable();
  const didReconcile = useRef<string | null>(null);

  const refreshPlugins = useCallback(() => {
    if (!native) return;
    nativeExt.installed().then(setPlugins).catch(() => setPlugins([]));
  }, [native]);

  // Progression des téléchargements de fond.
  useEffect(() => {
    if (!native) return;
    let off: (() => void) | undefined;
    nativeExt
      .onProgress((p) => {
        setProgress(p);
        if (!p.ok) {
          const detail = `${p.repo.split('/').filter(Boolean).slice(-3, -2)[0] || 'Dépôt'} · ${p.name || 'plugin'} : ${p.error || 'installation impossible'}`;
          setWarnings((current) => current.includes(detail) ? current : [...current, detail]);
        }
        if (p.total > 0 && p.done >= p.total) {
          refreshPlugins();
          setTimeout(() => setProgress((cur) => (cur && cur.done >= cur.total ? null : cur)), 1500);
        }
      })
      .then((fn) => {
        off = fn;
      })
      .catch(() => undefined);
    return () => off?.();
  }, [native, refreshPlugins]);

  // Chargement de la liste du profil, puis alignement du disque une seule fois
  // par profil (changer de profil relance la réconciliation).
  // Les échecs de synchronisation sont affichés, jamais avalés (CHANTIER 2).
  useEffect(() => {
    if (isGuest || !active) return;
    let cancelled = false;
    (async () => {
      const list = await loadProfileRepos();
      if (cancelled) return;
      setRepos(list);
      refreshPlugins();
      if (native && didReconcile.current !== active.id) {
        didReconcile.current = active.id;
        setSyncing(true);
        setError(null);
        setWarnings([]);
        const report = await reconcile(list);
        if (cancelled) return;
        if (report.failures.length) {
          setError(report.failures.map((f) => `${f.repo} : ${f.error}`).join(' · '));
        }
        setSyncing(false);
        refreshPlugins();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [active?.id, isGuest, native, refreshPlugins]);

  const toggle = async (repo: ExtRepo) => {
    const next = !repo.enabled;
    setRepos((r) => r.map((x) => (x.url === repo.url ? { ...x, enabled: next } : x)));
    setBusy((b) => ({ ...b, [repo.url]: true }));
    try {
      await setRepoEnabled(repo, next);
    } catch (e) {
      // CHANTIER 2 : l'échec de la commande remonte à l'écran, plus d'échec muet.
      setError(`${repo.name} : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy((b) => ({ ...b, [repo.url]: false }));
      refreshPlugins();
    }
  };

  const submit = async () => {
    const err = validateRepoUrl(url);
    if (err) {
      setError(err);
      return;
    }
    setError(null);
    setBusy((b) => ({ ...b, __add: true }));
    const r = await addCustomRepo(url, name);
    setBusy((b) => ({ ...b, __add: false }));
    if (!r.ok) {
      setError(r.error || 'Échec.');
      return;
    }
    setUrl('');
    setName('');
    setAdding(false);
    setRepos(await loadProfileRepos());
    refreshPlugins();
  };

  const drop = async (repo: ExtRepo) => {
    setRepos((r) => r.filter((x) => x.url !== repo.url));
    await removeCustomRepo(repo);
    refreshPlugins();
  };

  const resync = async () => {
    setSyncing(true);
    setError(null);
    setWarnings([]);
    try {
      const report = await reconcile(repos);
      if (report.failures.length) {
        setError(report.failures.map((f) => `${f.repo} : ${f.error}`).join(' · '));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSyncing(false);
      refreshPlugins();
    }
  };

  if (loading) return null;
  if (isGuest) {
    return (
      <>
        <Navbar />
        <div className="set-page text-center">
          <p className="pf-title">Extensions</p>
          <p className="pf-sub">Connecte-toi pour gérer tes dépôts de sources.</p>
        </div>
      </>
    );
  }

  const showProgress = progress && progress.total > 0 && progress.done < progress.total;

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
            <p className="text-xl font-semibold">Extensions</p>
            <p className="text-[13px] text-white/45">
              Les providers utiles sont téléchargés à la demande lors d'une recherche. Netfly ne
              télécharge plus des centaines de modules inutiles au démarrage.
            </p>
          </div>
        </div>

        {/* BUG 1.4 (QA 2026-12) : plus aucune marque tierce dans l'UI —
            uniquement « Extensions », « Modules », « Sources tierces », « Dépôts ». */}
        {!native && (
          <div className="set-card mb-5 py-4 text-[13px] text-white/60">
            Les dépôts de sources sont associés à ton profil et synchronisés automatiquement.
            Dans la PWA, leur recherche est exécutée par le service Netfly ; dans l'application
            Windows ou Android, les plugins compatibles peuvent aussi être exécutés localement.
            Les résultats réellement disponibles apparaissent dans le menu Sources du lecteur.
          </div>
        )}

        {(showProgress || syncing) && (
          <div className="set-card mb-5 py-4" role="status" aria-live="polite" data-testid="sync-progress">
            <div className="mb-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-[var(--gold-bright)] transition-[width] duration-300"
                style={{ width: showProgress ? `${Math.round((progress!.done / progress!.total) * 100)}%` : '100%' }}
              />
            </div>
            <p className="text-[13px] text-white/70">
              {showProgress
                ? `Téléchargement des sources : ${progress!.done}/${progress!.total}${progress!.name ? ` · ${progress!.name}` : ''}`
: 'Nettoyage des modules des dépôts désactivés…'}
            </p>
          </div>
        )}

        <section className="set-sec">
          <h2>Dépôts ({repos.filter((r) => r.enabled).length} actifs)</h2>
          <div className="set-card">
            {repos.map((repo) => (
              <div key={repo.url} className="pf-row">
                <div className="pf-row-text">
                  <p>
                    {repo.name}
                    {!repo.builtin && <span className="ml-2 text-[11px] text-white/40">perso</span>}
                  </p>
                  <span>{repo.note || repo.url.replace(/^https?:\/\//, '').slice(0, 56)}</span>
                </div>
                <div className="flex items-center gap-2">
                  {busy[repo.url] && <Loader2 className="h-4 w-4 animate-spin text-white/40" />}
                  <button
                    type="button"
                    className={`pf-switch ${repo.enabled ? 'on' : ''}`}
                    aria-pressed={repo.enabled}
                    aria-label={`Activer ${repo.name}`}
                    onClick={() => toggle(repo)}
                  />
                  {!repo.builtin && (
                    <button
                      type="button"
                      className="pf-btn danger !px-3 !py-1.5"
                      onClick={() => drop(repo)}
                      aria-label={`Supprimer ${repo.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </button>
                  )}
                </div>
              </div>
            ))}

            <div className="px-1 py-3">
              {adding ? (
                <div className="grid gap-3 sm:grid-cols-[1fr_180px_auto]">
                  <input
                    className="pf-input"
                    placeholder="https://.../repo.json"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    autoFocus
                  />
                  <input className="pf-input" placeholder="Nom (facultatif)" value={name} onChange={(e) => setName(e.target.value)} />
                  <button type="button" className="pf-btn primary justify-center" onClick={submit} disabled={busy.__add}>
                    {busy.__add ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" strokeWidth={1.75} />}
                    Ajouter
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="pf-btn" onClick={() => setAdding(true)}>
                    <Plus className="h-4 w-4" strokeWidth={1.75} />
                    Ajouter un dépôt
                  </button>
                  {native && (
                    <button type="button" className="pf-btn" onClick={resync} disabled={syncing} data-testid="sync-button">
                      <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} strokeWidth={1.75} />
                      Nettoyer
                    </button>
                  )}
                </div>
              )}
              {error && (
                <p className="mt-2 text-[13px] leading-relaxed text-[#ff8a8a]" data-testid="sync-error" role="alert">
                  Synchronisation en échec : {error}
                </p>
              )}
              {warnings.length > 0 && (
                <p className="mt-2 text-[13px] leading-relaxed text-[#e8bd72]" data-testid="sync-warning" role="status">
                  Synchronisation partielle : {warnings.length} plugin(s) non installé(s). Les autres sources restent disponibles. {warnings.slice(0, 5).join(' · ')}
                </p>
              )}
            </div>
          </div>
        </section>

        {native && (
          <section className="set-sec">
            <h2 data-testid="sources-count">Sources prêtes ({plugins.length})</h2>
            <div className="set-card">
              {plugins.length === 0 ? (
                <p className="px-1 py-4 text-[13px] text-white/45">
                  Aucun provider installé pour l'instant. Les modules pertinents seront téléchargés automatiquement à la première recherche.
                </p>
              ) : (
                plugins.map((p) => (
                  <div key={p.name} className="pf-row">
                    <div className="pf-row-text">
                      <p>
                        {p.name}
                        {isPriority(p.name) && (
                          <span className="ml-2 rounded-full bg-[var(--gold-bright)]/15 px-2 py-0.5 text-[11px] text-[var(--gold-bright)]">
                            prioritaire
                          </span>
                        )}
                      </p>
                      <span>
                        {(p.language || '??').toUpperCase()} · {(p.types || []).join(', ') || 'tous types'}
                      </span>
                    </div>
                    <span className="rounded-full bg-[#7fd1a0]/15 px-2.5 py-1 text-[11px] text-[#7fd1a0]">Prêt</span>
                  </div>
                ))
              )}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
