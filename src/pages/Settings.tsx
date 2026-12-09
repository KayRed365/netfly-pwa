import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, ArrowLeft, Check, ChevronRight, FileText, Loader2, Puzzle, ShieldCheck, Trash2 } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import { useAccount } from '@/hooks/use-account';
import { useProfile, setActiveProfile } from '@/hooks/use-profile';
import {
  DEFAULT_SETTINGS,
  saveSettings,
  setParentPin,
  listTitleLocks,
  setTitleLock,
  settingsOf,
  profileError,
  type ProfileSettings,
} from '@/lib/profiles';
import { avatarUrlOf } from '@/lib/pfp-catalog';
import '@/styles/profiles.css';

function Row({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="pf-row">
      <div className="pf-row-text">
        <p>{title}</p>
        {hint && <span>{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" className={`pf-switch ${on ? 'on' : ''}`} aria-pressed={on} aria-label={label} onClick={() => onChange(!on)} />
  );
}

/** Parametres avances, enregistres par profil (RPC profile_save_settings). */
export default function Settings() {
  const { user, isGuest, loading } = useAccount();
  const { active } = useProfile();
  const [s, setS] = useState<Required<ProfileSettings>>(DEFAULT_SETTINGS);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pwd, setPwd] = useState('');
  const [pin, setPin] = useState('');
  const [pinMsg, setPinMsg] = useState('');
  const [locks, setLocks] = useState<{ key: string; name: string }[]>([]);
  const [unlockPin, setUnlockPin] = useState('');

  useEffect(() => {
    setS(settingsOf(active));
  }, [active?.id]);

  useEffect(() => {
    listTitleLocks().then((r) => r.ok && setLocks(r.data));
  }, []);

  // Enregistrement differe : on n'ecrit qu'apres 600 ms sans changement.
  useEffect(() => {
    if (!active) return;
    const t = setTimeout(async () => {
      const r = await saveSettings(active.id, s);
      if (r.ok) {
        setActiveProfile({ ...active, settings: s });
        setSaved(true);
        setTimeout(() => setSaved(false), 1600);
      }
    }, 600);
    return () => clearTimeout(t);
  }, [s]);

  if (loading) return null;
  if (isGuest) {
    return (
      <>
        <Navbar />
        <div className="set-page text-center">
          <p className="pf-title">Paramètres</p>
          <p className="pf-sub">Connecte-toi pour accéder aux paramètres de ton profil.</p>
        </div>
      </>
    );
  }

  const set = <K extends keyof ProfileSettings>(k: K, v: Required<ProfileSettings>[K]) => setS({ ...s, [k]: v });

  const savePin = async () => {
    setBusy(true);
    setPinMsg('');
    const r = await setParentPin(pwd, pin);
    setBusy(false);
    setPwd('');
    setPin('');
    setPinMsg(r.ok ? (r.data ? 'PIN parent enregistré.' : 'PIN parent supprimé.') : profileError(r.error));
  };

  return (
    <>
      <Navbar />
      <div className="set-page">
        <Link to="/" className="pf-btn mb-5 inline-flex">
          <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
          Retour
        </Link>

        <div className="set-head">
          <img src={avatarUrlOf(active?.avatar || user?.avatar, active?.name || user?.username || 'netfly')} alt="" referrerPolicy="no-referrer" />
          <div>
            <p className="text-xl font-semibold">{active?.name || user?.username}</p>
            <p className="text-[13px] text-white/45">
              {active?.is_kid ? `Profil Enfant · ${active.max_age} ans et moins` : 'Profil standard'}
              {saved && <span className="set-saved"> · enregistré</span>}
            </p>
          </div>
        </div>

        <section className="set-sec">
          <h2>Sources</h2>
          <div className="set-card">
            <Link to="/extensions" className="pf-row !no-underline">
              <div className="pf-row-text">
                <p className="flex items-center gap-2">
                  <Puzzle className="h-4 w-4 text-[var(--gold-bright)]" strokeWidth={1.75} />
                  Extensions
                </p>
                <span>Dépôts de sources, téléchargés automatiquement et liés à ce profil</span>
              </div>
              <ChevronRight className="h-4 w-4 text-white/35" strokeWidth={1.75} />
            </Link>
            <Link to="/native-status" className="pf-row !no-underline">
              <div className="pf-row-text">
                <p className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-[var(--gold-bright)]" strokeWidth={1.75} />
                  État de l'application native
                </p>
                <span>Version installée, mise à jour disponible et sources prêtes</span>
              </div>
              <ChevronRight className="h-4 w-4 text-white/35" strokeWidth={1.75} />
            </Link>
          </div>
        </section>

        <section className="set-sec">
          <h2>Lecture</h2>
          <div className="set-card">
            <Row title="Lecture automatique de l'épisode suivant">
              <Toggle on={s.autoplayNext} onChange={(v) => set('autoplayNext', v)} label="Lecture automatique" />
            </Row>
            <Row title="Passer l'intro automatiquement" hint="Saute le générique dès qu'il est détecté">
              <Toggle on={s.autoSkipIntro} onChange={(v) => set('autoSkipIntro', v)} label="Passer l'intro" />
            </Row>
            <Row title="Passer l'outro automatiquement">
              <Toggle on={s.autoSkipOutro} onChange={(v) => set('autoSkipOutro', v)} label="Passer l'outro" />
            </Row>
            <Row title="Qualité par défaut">
              <select className="pf-select !h-10 !w-40" value={s.defaultQuality} onChange={(e) => set('defaultQuality', e.target.value as 'auto')}>
                <option value="auto">Auto</option>
                <option value="1080">1080p</option>
                <option value="720">720p</option>
                <option value="480">480p</option>
              </select>
            </Row>
            <Row title="Économiseur de données" hint="Limite la qualité en mobile">
              <Toggle on={s.dataSaver} onChange={(v) => set('dataSaver', v)} label="Économiseur" />
            </Row>
          </div>
        </section>

        <section className="set-sec">
          <h2>Audio et sous-titres</h2>
          <div className="set-card">
            <Row title="Langue audio préférée">
              <select className="pf-select !h-10 !w-40" value={s.audioLang} onChange={(e) => set('audioLang', e.target.value as 'vf')}>
                <option value="vf">VF</option>
                <option value="vostfr">VOSTFR</option>
                <option value="vo">VO</option>
              </select>
            </Row>
            <Row title="Sous-titres par défaut">
              <select className="pf-select !h-10 !w-40" value={s.subLang} onChange={(e) => set('subLang', e.target.value as 'off')}>
                <option value="off">Désactivés</option>
                <option value="fr">Français</option>
                <option value="en">Anglais</option>
              </select>
            </Row>
            <Row title={`Taille du texte · ${s.subSize}%`}>
              <input className="set-range" type="range" min={60} max={200} step={5} value={s.subSize} onChange={(e) => set('subSize', Number(e.target.value))} />
            </Row>
            <Row title={`Opacité du fond · ${s.subBg}%`}>
              <input className="set-range" type="range" min={0} max={100} step={5} value={s.subBg} onChange={(e) => set('subBg', Number(e.target.value))} />
            </Row>
            <Row title="Couleur du texte">
              <input type="color" value={s.subColor} onChange={(e) => set('subColor', e.target.value)} className="h-9 w-14 cursor-pointer rounded-lg border border-white/10 bg-transparent" aria-label="Couleur des sous-titres" />
            </Row>
            <Row title="Police">
              <select className="pf-select !h-10 !w-40" value={s.subFont} onChange={(e) => set('subFont', e.target.value)}>
                <option value="Inter">Inter</option>
                <option value="Arial">Arial</option>
                <option value="Georgia">Georgia</option>
                <option value="Verdana">Verdana</option>
                <option value="monospace">Monospace</option>
              </select>
            </Row>
          </div>
        </section>

        <section className="set-sec">
          <h2>Téléchargements</h2>
          <div className="set-card">
            <Row title="Qualité de téléchargement">
              <select className="pf-select !h-10 !w-40" value={s.downloadQuality} onChange={(e) => set('downloadQuality', e.target.value as 'standard')}>
                <option value="standard">Standard</option>
                <option value="high">Haute</option>
              </select>
            </Row>
            <Row title="Télécharger uniquement en Wi-Fi">
              <Toggle on={s.wifiOnly} onChange={(v) => set('wifiOnly', v)} label="Wi-Fi uniquement" />
            </Row>
          </div>
        </section>

        <section className="set-sec">
          <h2>Confidentialité</h2>
          <div className="set-card">
            <Row title="Enregistrer l'historique de lecture" hint="Sert à la reprise de lecture">
              <Toggle on={s.saveHistory} onChange={(v) => set('saveHistory', v)} label="Historique" />
            </Row>
            <Row title="Afficher mon profil en Watch Party">
              <Toggle on={s.showInParty} onChange={(v) => set('showInParty', v)} label="Visibilité Watch Party" />
            </Row>
            <Row title="Statistiques d'usage anonymes">
              <Toggle on={s.analytics} onChange={(v) => set('analytics', v)} label="Statistiques" />
            </Row>
            <Link to="/terms" className="pf-row !no-underline">
              <div className="pf-row-text">
                <p className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-[var(--gold-bright)]" strokeWidth={1.75} />
                  Conditions d'utilisation
                </p>
                <span>Contenu tiers, extensions, données personnelles</span>
              </div>
              <ChevronRight className="h-4 w-4 text-white/35" strokeWidth={1.75} />
            </Link>
          </div>
        </section>

        <section className="set-sec">
          <h2>Contrôle parental</h2>
          <div className="set-card py-4">
            <p className="mb-3 text-[13px] text-white/50">
              Le PIN parent protège la création et la modification des profils, ainsi que le verrouillage des titres.
              Il demande le mot de passe du compte pour être changé.
            </p>
            <div className="grid gap-3 sm:grid-cols-[1fr_140px_auto]">
              <input className="pf-input" type="password" placeholder="Mot de passe du compte" value={pwd} onChange={(e) => setPwd(e.target.value)} autoComplete="current-password" />
              <input className="pf-input" inputMode="numeric" maxLength={4} placeholder="PIN (4 chiffres)" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} />
              <button type="button" className="pf-btn primary justify-center" onClick={savePin} disabled={busy || !pwd}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" strokeWidth={1.75} />}
                {pin ? 'Enregistrer' : 'Supprimer'}
              </button>
            </div>
            {pinMsg && <p className="mt-2 text-[13px] text-white/70">{pinMsg}</p>}
          </div>
        </section>

        <section className="set-sec">
          <h2>Titres verrouillés</h2>
          <div className="set-card py-4">
            {locks.length === 0 ? (
              <p className="text-[13px] text-white/45">Aucun titre verrouillé. Utilise le bouton cadenas sur une fiche.</p>
            ) : (
              <>
                <div className="mb-3 grid gap-2">
                  {locks.map((l) => (
                    <div key={l.key} className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.03] px-3 py-2">
                      <span className="truncate text-sm">{l.name || l.key}</span>
                      <button
                        type="button"
                        className="pf-btn danger !px-3 !py-1.5"
                        onClick={async () => {
                          if (unlockPin.length !== 4) return;
                          const r = await setTitleLock(l.key, l.name, false, unlockPin);
                          if (r.ok) setLocks((v) => v.filter((x) => x.key !== l.key));
                        }}
                        disabled={unlockPin.length !== 4}
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                      </button>
                    </div>
                  ))}
                </div>
                <input className="pf-input !h-10 max-w-[180px]" inputMode="numeric" maxLength={4} placeholder="PIN parent" value={unlockPin} onChange={(e) => setUnlockPin(e.target.value.replace(/\D/g, '').slice(0, 4))} />
              </>
            )}
          </div>
        </section>

        {saved && (
          <p className="mt-8 flex items-center justify-center gap-2 text-[13px] text-[#7fd1a0]">
            <Check className="h-4 w-4" strokeWidth={2} />
            Paramètres enregistrés
          </p>
        )}
      </div>
    </>
  );
}
