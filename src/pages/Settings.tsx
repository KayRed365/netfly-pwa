import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Captions, Check, ChevronRight, Copy, FileText, Loader2, Puzzle, ShieldCheck, SlidersHorizontal, Trash2, HardDrive, Terminal } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import DriveCard from '@/components/account/drive-card';
import { SettingsCard } from '@/components/settings/settings-ui';
import { Row, Toggle } from '@/pages/settings-shared';
import { useAccount } from '@/hooks/use-account';
import { useProfileSettings } from '@/hooks/use-profile-settings';
import { setParentPin, listTitleLocks, setTitleLock, profileError } from '@/lib/profiles';
import { avatarUrlOf } from '@/lib/pfp-catalog';
import { appCacheUsage, purgeAppCache, type CacheUsage } from '@/lib/app-cache';
// P0-1 Fix 1.2 (Phase 5.11) — journal de diagnostic SANS ADB : l'utilisateur
// copie les 200 dernières lignes ([torrent], [download], [jvm], erreurs) et
// les colle dans le rapport de test. Exigé par la mission 5.11.
import { copyRecentLogs, recentLogs } from '@/lib/telemetry';
import { toast } from 'sonner';
import '@/styles/profiles.css';

/**
 * PHASE 2.1 (QA 2026-12-17) — hub « Paramètres » en cartes (DA Netflix) :
 * chaque domaine a sa page dédiée (Lecture, Sous-titres) au lieu de réglages
 * empilés. Toutes les pages partagent le MÊME state (profile_settings
 * Supabase) via useProfileSettings — identique à ce que lit le lecteur.
 */
export default function Settings() {
  const { user, isGuest, loading } = useAccount();
  const { s, set, saved, active } = useProfileSettings();
  const [busy, setBusy] = useState(false);
  const [pwd, setPwd] = useState('');
  const [pin, setPin] = useState('');
  const [pinMsg, setPinMsg] = useState('');
  const [locks, setLocks] = useState<{ key: string; name: string }[]>([]);
  const [unlockPin, setUnlockPin] = useState('');
  useEffect(() => { listTitleLocks().then((r) => r.ok && setLocks(r.data)); }, []);
  // P57 P1-3 (26/12) — section Stockage : taille réelle du cache + purge
  // manuelle. La limite 500 Mo est gardée automatiquement au boot.
  const [cacheU, setCacheU] = useState<CacheUsage | null>(null);
  const [purging, setPurging] = useState(false);
  useEffect(() => { void appCacheUsage().then(setCacheU); }, []);
  // P0-1 Fix 1.2 (5.11) — section Logs : les 50 dernières lignes affichées,
  // bouton « Copier les logs » (200 dernières) pour le rapport de test.
  const [logLines, setLogLines] = useState<string[]>([]);
  const [logsOpen, setLogsOpen] = useState(false);
  useEffect(() => { if (logsOpen) setLogLines(recentLogs(50)); }, [logsOpen]);

  if (loading) return null;
  if (isGuest) return <><Navbar /><div className="set-page text-center"><p className="pf-title">Paramètres</p><p className="pf-sub">Connecte-toi pour accéder aux paramètres de ton profil.</p></div></>;

  const savePin = async () => {
    setBusy(true); setPinMsg('');
    const r = await setParentPin(pwd, pin);
    setBusy(false); setPwd(''); setPin('');
    setPinMsg(r.ok ? (r.data ? 'PIN parent enregistré.' : 'PIN parent supprimé.') : profileError(r.error));
  };

  return (
    <>
      <Navbar />
      <div className="set-page">
        <div className="set-head">
          <img src={avatarUrlOf(active?.avatar, active?.name || user?.username || 'netfly')} alt="" />
          <div>
            <p className="text-xl font-semibold">{active?.name || user?.username}</p>
            <p className="text-[13px] text-white/45">
              {active?.is_kid ? `Profil Enfant · ${active.max_age} ans et moins` : (active && active.max_age < 18) ? `Profil restreint · ${active.max_age} ans et moins` : 'Profil standard'}
              {saved && <span className="set-saved"> · enregistré</span>}
            </p>
          </div>
        </div>

        <section className="set-sec">
          <h2>Lecture et sous-titres</h2>
          <div className="grid gap-3">
            <SettingsCard to="/settings/lecture" icon={SlidersHorizontal} title="Lecture" desc="Qualité par défaut, vitesse, passer l'intro, enchaînement des épisodes" testid="card-playback" />
            <SettingsCard to="/settings/sous-titres" icon={Captions} title="Sous-titres" desc="Taille, couleur, fond, police, position, décalage — aperçu en direct" testid="card-subtitles" />
          </div>
        </section>

        <section className="set-sec">
          <h2>Sources</h2>
          <div className="set-card">
            <Link to="/extensions" className="pf-row !no-underline">
              <div className="pf-row-text"><p className="flex items-center gap-2"><Puzzle className="h-4 w-4 text-[var(--gold-bright)]" />Extensions</p><span>Dépôts de sources, téléchargés automatiquement et liés à ce profil</span></div>
              <ChevronRight className="h-4 w-4 text-white/35" />
            </Link>
            <Link to="/native-status" className="pf-row !no-underline">
              <div className="pf-row-text"><p className="flex items-center gap-2"><SlidersHorizontal className="h-4 w-4 text-[var(--gold-bright)]" />État de l'application native</p><span>Version installée, mise à jour disponible et sources prêtes</span></div>
              <ChevronRight className="h-4 w-4 text-white/35" />
            </Link>
          </div>
        </section>

        <section className="set-sec">
          <h2>Téléchargements</h2>
          <div className="set-card">
            <Row title="Qualité de téléchargement">
              <div className="set-seg" role="group" aria-label="Qualité de téléchargement" data-testid="download-quality">
                {([['standard', 'Standard'], ['high', 'Haute']] as const).map(([v, l]) => (
                  <button key={v} type="button" className={`set-seg-btn ${s.downloadQuality === v ? 'on' : ''}`} aria-pressed={s.downloadQuality === v} onClick={() => set('downloadQuality', v)}>{l}</button>
                ))}
              </div>
            </Row>
            <Row title="Télécharger uniquement en Wi-Fi">
              <Toggle on={s.wifiOnly} onChange={(v) => set('wifiOnly', v)} label="Wi-Fi uniquement" />
            </Row>
          </div>
        </section>

        <section className="set-sec">
          <h2>Stockage</h2>
          <div className="set-card">
            <Row title="Cache de l'application">
              <span className="text-[13px] text-white/50" data-testid="cache-size">
                {cacheU ? (cacheU.known ? `${cacheU.usageMB >= 1000 ? (cacheU.usageMB / 1024).toFixed(2).replace('.', ',') + ' Go' : cacheU.usageMB.toFixed(0) + ' Mo'}` : 'Taille indisponible') : '…'}
              </span>
            </Row>
            <Row title="Limite automatique">
              <span className="text-[13px] text-white/50">Purge au boot au-delà de 500 Mo</span>
            </Row>
            <div className="px-4 pb-4">
              <button
                type="button"
                className="pf-btn"
                disabled={purging}
                data-testid="cache-purge"
                onClick={async () => {
                  setPurging(true);
                  const n = await purgeAppCache('bouton Paramètres');
                  const after = await appCacheUsage();
                  setCacheU(after);
                  setPurging(false);
                  toast.success(n > 0 ? `Cache vidé (${n} cache${n > 1 ? 's' : ''})` : 'Cache vidé');
                }}
              >
                {purging ? <Loader2 className="h-4 w-4 animate-spin" /> : <HardDrive className="h-4 w-4" />}
                Vider le cache
              </button>
              <p className="mt-2 text-[12px] text-white/40">Tes profils, favoris et torrents ne sont pas touchés. Sur EXE, les 500 Mo maximum sont aussi gardés au démarrage.</p>
            </div>
          </div>
        </section>

        <section className="set-sec">
          <h2>Sauvegarde</h2>
          <div className="set-card"><DriveCard /></div>
        </section>

        <section className="set-sec">
          <h2>Diagnostic</h2>
          <div className="set-card py-4">
            <p className="px-4 text-[13px] text-white/50">
              En cas de problème (torrent qui ne démarre pas, source muette),
              copie les logs et colle-les dans ton rapport — aucune connexion
              ADB ni console développeur nécessaire.
            </p>
            <div className="px-4 pt-3">
              <button
                type="button"
                className="pf-btn primary"
                data-testid="copy-logs"
                onClick={async () => {
                  const ok = await copyRecentLogs(200);
                  toast[ok ? 'success' : 'error'](ok ? 'Logs copiés (200 dernières lignes)' : 'Copie impossible — réessaie depuis un lecteur du rapport');
                }}
              >
                <Copy className="h-4 w-4" />
                Copier les logs
              </button>
              <button type="button" className="pf-btn mt-2" data-testid="toggle-logs" onClick={() => setLogsOpen((v) => !v)}>
                <Terminal className="h-4 w-4" />
                {logsOpen ? 'Masquer les logs' : 'Voir les 50 dernières lignes'}
              </button>
              {logsOpen && (
                <pre data-testid="logs-view" className="mt-3 max-h-64 overflow-auto rounded-xl border border-white/10 bg-black/40 p-3 text-left text-[11px] leading-4 text-white/70" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                  {logLines.length ? logLines.join('\n') : 'Aucun log pour l\'instant.'}
                </pre>
              )}
            </div>
          </div>
        </section>

        <section className="set-sec">
          <h2>Confidentialité</h2>
          <div className="set-card">
            <Row title="Enregistrer l'historique de lecture"><Toggle on={s.saveHistory} onChange={(v) => set('saveHistory', v)} label="Historique" /></Row>
            <Row title="Afficher mon profil en Watch Party"><Toggle on={s.showInParty} onChange={(v) => set('showInParty', v)} label="Visibilité Watch Party" /></Row>
            <Row title="Statistiques d'usage anonymes"><Toggle on={s.analytics} onChange={(v) => set('analytics', v)} label="Statistiques" /></Row>
            <Link to="/terms" className="pf-row !no-underline">
              <div className="pf-row-text"><p className="flex items-center gap-2"><FileText className="h-4 w-4 text-[var(--gold-bright)]" />Conditions d'utilisation</p><span>Contenu tiers, extensions, données personnelles</span></div>
              <ChevronRight className="h-4 w-4 text-white/35" />
            </Link>
          </div>
        </section>

        <section className="set-sec">
          <h2>Contrôle parental</h2>
          <div className="set-card py-4">
            <div className="grid gap-3 sm:grid-cols-[1fr_140px_auto]">
              <input className="pf-input" type="password" placeholder="Mot de passe du compte" value={pwd} onChange={(e) => setPwd(e.target.value)} />
              <input className="pf-input" inputMode="numeric" maxLength={4} placeholder="PIN" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} />
              <button className="pf-btn primary" onClick={savePin} disabled={busy || !pwd}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}{pin ? 'Enregistrer' : 'Supprimer'}</button>
            </div>
            {pinMsg && <p>{pinMsg}</p>}
          </div>
        </section>

        <section className="set-sec">
          <h2>Titres verrouillés</h2>
          <div className="set-card py-4">
            {locks.length === 0 ? (
              <p className="text-[13px] text-white/45">Aucun titre verrouillé.</p>
            ) : (
              <>
                <div className="grid gap-2">
                  {locks.map((l) => (
                    <div key={l.key} className="flex justify-between">
                      <span>{l.name || l.key}</span>
                      <button className="pf-btn danger" onClick={async () => {
                        if (unlockPin.length !== 4) return;
                        const r = await setTitleLock(l.key, l.name, false, unlockPin);
                        if (r.ok) setLocks((v) => v.filter((x) => x.key !== l.key));
                      }}><Trash2 className="h-4 w-4" /></button>
                    </div>
                  ))}
                </div>
                <input className="pf-input mt-3 max-w-[180px]" placeholder="PIN parent" value={unlockPin} onChange={(e) => setUnlockPin(e.target.value.replace(/\D/g, '').slice(0, 4))} />
              </>
            )}
          </div>
        </section>
        {saved && <p className="mt-8 flex justify-center gap-2"><Check className="h-4 w-4" />Paramètres enregistrés</p>}
      </div>
    </>
  );
}
