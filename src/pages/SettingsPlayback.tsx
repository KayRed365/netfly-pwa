import { Link } from 'react-router-dom';
import { ArrowLeft, SlidersHorizontal } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import { OptionChips } from '@/components/settings/settings-ui';
import { Row, Toggle } from '@/pages/settings-shared';
import { useProfileSettings } from '@/hooks/use-profile-settings';

/**
 * PHASE 2.1 (QA 2026-12-17) — page « Paramètres → Lecture » : qualité par
 * défaut, vitesse, « Passer l'intro » (auto / manuel / jamais) et options
 * de confort. Même state que le lecteur (profile_settings Supabase) — le
 * lecteur consomme q/autoskip/noskip/autonext au démarrage via buildPlayerUrl.
 */

const QUALITIES = [
  { v: 'auto', label: 'Auto' },
  { v: '1080', label: '1080p' },
  { v: '720', label: '720p' },
  { v: '480', label: '480p' },
] as const;

const RATES = [
  { v: 0.75, label: '0,75×' },
  { v: 1, label: '1×' },
  { v: 1.25, label: '1,25×' },
  { v: 1.5, label: '1,5×' },
];

const SKIP_MODES = [
  { v: 'auto', label: 'Automatique' },
  { v: 'manual', label: 'Manuel' },
  { v: 'never', label: 'Jamais' },
] as const;

export default function SettingsPlayback() {
  const { s, set, saved } = useProfileSettings();
  return (
    <>
      <Navbar />
      <div className="set-page">
        <Link to="/settings" className="pf-btn mb-5 inline-flex"><ArrowLeft className="h-4 w-4" />Retour</Link>
        <div className="set-head mb-2">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--gold-bright)]/15">
            <SlidersHorizontal className="h-5 w-5 text-[var(--gold-bright)]" strokeWidth={1.75} />
          </span>
          <div>
            <p className="text-xl font-semibold">Lecture</p>
            <p className="text-[13px] text-white/45">
              Qualité, vitesse et intros{saved && <span className="set-saved"> · enregistré</span>}
            </p>
          </div>
        </div>

        <div className="set-sec">
          <h2>Qualité et vitesse</h2>
          <div className="set-card">
            <div className="pf-row !block">
              <p className="mb-2">Qualité par défaut</p>
              <OptionChips value={s.defaultQuality} options={QUALITIES as unknown as Array<{ v: 'auto' | '1080' | '720' | '480'; label: string }>} onChange={(v) => set('defaultQuality', v)} ariaLabel="Qualité par défaut" testid="default-quality" />
            </div>
            <div className="pf-row !block">
              <p className="mb-2">Vitesse de lecture par défaut</p>
              <OptionChips value={s.playbackRate ?? 1} options={RATES} onChange={(v) => set('playbackRate', v)} ariaLabel="Vitesse de lecture" testid="playback-rate" />
            </div>
            <Row title="Économiseur de données" hint="Limite le débit des flux au profit de la stabilité">
              <Toggle on={s.dataSaver} onChange={(v) => set('dataSaver', v)} label="Économiseur" />
            </Row>
          </div>
        </div>

        <div className="set-sec">
          <h2>Intros et enchaînement</h2>
          <div className="set-card">
            <div className="pf-row !block">
              <p className="mb-2">Passer l'intro</p>
              <OptionChips value={s.skipIntroMode} options={SKIP_MODES as unknown as Array<{ v: 'auto' | 'manual' | 'never'; label: string }>} onChange={(v) => set('skipIntroMode', v)} ariaLabel="Passer l'intro" testid="skip-intro" />
              <p className="mt-2 text-[12px] text-white/35">
                Automatique : l'intro est zappée dès le segment connu · Manuel : le bouton « Passer l'intro » reste à l'écran · Jamais.
              </p>
            </div>
            <Row title="Passer l'outro automatiquement">
              <Toggle on={s.autoSkipOutro} onChange={(v) => set('autoSkipOutro', v)} label="Passer l'outro" />
            </Row>
            <Row title="Lecture automatique de l'épisode suivant">
              <Toggle on={s.autoplayNext} onChange={(v) => set('autoplayNext', v)} label="Lecture automatique" />
            </Row>
          </div>
        </div>

        <div className="set-sec">
          <h2>Audio</h2>
          <div className="set-card">
            <div className="pf-row !block">
              <p className="mb-2">Langue audio préférée</p>
              <OptionChips
                value={s.audioLang}
                options={[{ v: 'vf', label: 'VF' }, { v: 'vostfr', label: 'VOSTFR' }, { v: 'vo', label: 'VO' }]}
                onChange={(v) => set('audioLang', v)}
                ariaLabel="Langue audio préférée"
                testid="audio-lang"
              />
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
