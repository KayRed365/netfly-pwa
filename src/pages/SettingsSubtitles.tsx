import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Captions, Pause, Play } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import { SliderRow, OptionChips } from '@/components/settings/settings-ui';
import { useProfileSettings } from '@/hooks/use-profile-settings';

/**
 * PHASE 2.1 (QA 2026-12-17) — page « Paramètres → Sous-titres ».
 *
 * Taille, couleur, opacité du fond, police, position X/Y et décalage, avec un
 * APERÇU EN TEMPS RÉEL : un mini-player (scène animée + barre de contrôle +
 * répliques qui défilent) dont les sous-titres sont rendus avec les réglages
 * COURANTS pendant qu'on les règle — même maths que le lecteur réel
 * (ssize/clamp 50-200, couleur, fond rgba, position, police).
 *
 * Les réglages sont lus/écrits dans profile_settings Supabase — le MÊME state
 * que le lecteur (useProfileSettings ↔ buildPlayerUrl ↔ persistSubPrefs).
 */

const DEMO_LINES = [
  '— Je ne savais pas que tu venais ce soir.',
  '— Le bateau part à l\'aube. Sois prêt.',
  '— Personne ne doit savoir ce qu\'on a vu ici.',
  '— Regarde-moi et répète après moi.',
];

const FONTS = [
  { v: 'Inter', label: 'Inter' },
  { v: 'Outfit', label: 'Outfit' },
  { v: 'Georgia', label: 'Georgia' },
  { v: 'Arial', label: 'Arial' },
];

const COLORS = ['#ffffff', '#ffe14d', '#7fe3ff', '#9dffb0', '#ffb3d9', '#ff9c5a'];

export default function SettingsSubtitles() {
  const { s, set, saved } = useProfileSettings();
  const [line, setLine] = useState(0);
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setLine((n) => (n + 1) % DEMO_LINES.length), 2600);
    return () => clearInterval(t);
  }, [playing]);

  const size = Math.max(50, Math.min(200, s.subSize || 100));
  const previewFont = Math.round(14 * (size / 100));
  const x = Math.max(0, Math.min(100, s.subPosX ?? 50));
  const y = Math.max(0, Math.min(60, s.subPosY ?? 0));

  return (
    <>
      <Navbar />
      <div className="set-page">
        <Link to="/settings" className="pf-btn mb-5 inline-flex"><ArrowLeft className="h-4 w-4" />Retour</Link>
        <div className="set-head mb-2">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--gold-bright)]/15">
            <Captions className="h-5 w-5 text-[var(--gold-bright)]" strokeWidth={1.75} />
          </span>
          <div>
            <p className="text-xl font-semibold">Sous-titres</p>
            <p className="text-[13px] text-white/45">
              S'appliquent au lecteur dès la prochaine lecture{saved && <span className="set-saved"> · enregistré</span>}
            </p>
          </div>
        </div>

        {/* APERÇU EN TEMPS RÉEL — mini-player dont les sous-titres suivent les réglages courants */}
        <div className="set-sec">
          <h2>Aperçu en direct</h2>
          <div
            className="set-card !p-0 !overflow-hidden"
            data-testid="subtitle-preview-live"
            style={{ position: 'relative', aspectRatio: '16 / 9' }}
          >
            {/* scène animée */}
            <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(160deg,#182030,#0a0a0c 70%)' }} />
            <div className="preview-scene-glow" style={{ position: 'absolute', inset: 0, background: 'radial-gradient(90% 70% at 30% 30%, rgba(90,130,200,.35), transparent 60%)' }} />
            <div className="preview-scene-drift" style={{ position: 'absolute', top: '18%', left: '12%', width: 90, height: 90, borderRadius: '50%', background: 'rgba(255,255,255,.06)' }} />
            {/* barre de contrôle factice */}
            <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', background: 'linear-gradient(transparent, rgba(0,0,0,.65))' }}>
              <button type="button" aria-label={playing ? 'Pause de l\'aperçu' : 'Lire l\'aperçu'} data-testid="preview-toggle" onClick={() => setPlaying((p) => !p)} className="!bg-transparent !border-0 !p-0 cursor-pointer">
                {playing ? <Pause className="h-4 w-4 text-white/80" /> : <Play className="h-4 w-4 text-white/80" />}
              </button>
              <span style={{ flex: 1, height: 3, borderRadius: 2, background: 'rgba(255,255,255,.25)', position: 'relative', overflow: 'hidden' }}>
                <span className="preview-progress" style={{ position: 'absolute', inset: 0, background: 'var(--gold-bright,#e8b64c)' }} />
              </span>
            </div>
            {/* sous-titre rendu avec les réglages courants */}
            <p
              key={`${line}-${s.subFont}-${size}`}
              data-testid="preview-subtitle"
              style={{
                position: 'absolute',
                left: `${x}%`,
                bottom: `${8 + y * 1.2}%`,
                transform: 'translateX(-50%)',
                maxWidth: '80%',
                textAlign: 'center',
                margin: 0,
                padding: '3px 10px',
                borderRadius: 6,
                color: s.subColor,
                fontSize: `${previewFont}px`,
                fontFamily: `${s.subFont}, sans-serif`,
                background: (s.subBg ?? 0) > 0 ? `rgba(0,0,0,${(s.subBg ?? 0) / 100})` : 'transparent',
                textShadow: '0 1px 2px rgba(0,0,0,.8)',
                animation: 'previewSubIn .35s ease',
              }}
            >
              {DEMO_LINES[line]}
            </p>
            <span style={{ position: 'absolute', top: 8, right: 10, fontSize: 10, color: 'rgba(255,255,255,.45)' }}>
              Aperçu en direct · {playing ? 'lecture' : 'en pause'}
            </span>
          </div>
        </div>

        {/* RÉGLAGES */}
        <div className="set-sec">
          <h2>Texte</h2>
          <div className="set-card">
            <SliderRow title="Taille du texte" min={50} max={200} step={5} value={size} unit="%" testid="sub-size" onChange={(v) => set('subSize', v)} />
            <div className="pf-row !block">
              <p className="mb-2">Couleur du texte</p>
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Couleur des sous-titres" data-testid="sub-colors">
                {COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`Couleur ${c}`}
                    aria-pressed={s.subColor === c}
                    onClick={() => set('subColor', c)}
                    className={`h-8 w-8 rounded-full border-2 transition-transform ${s.subColor === c ? 'border-[var(--gold-bright)] scale-110' : 'border-white/20'}`}
                    style={{ background: c }}
                  />
                ))}
                <input
                  type="color"
                  className="set-color !h-8 !w-8 !p-0"
                  aria-label="Couleur personnalisée"
                  value={s.subColor}
                  onChange={(e) => set('subColor', e.target.value)}
                />
              </div>
            </div>
            <SliderRow title="Opacité du fond" min={0} max={100} step={5} value={s.subBg ?? 0} unit="%" testid="sub-bg" onChange={(v) => set('subBg', v)} />
            <div className="pf-row !block">
              <p className="mb-2">Police</p>
              <OptionChips value={s.subFont} options={FONTS} onChange={(v) => set('subFont', v)} ariaLabel="Police des sous-titres" testid="sub-font" />
            </div>
          </div>
        </div>

        <div className="set-sec">
          <h2>Position et synchronisation</h2>
          <div className="set-card">
            <SliderRow title="Position horizontale" min={0} max={100} step={5} value={x} unit="%" testid="sub-posx" onChange={(v) => set('subPosX', v)} />
            <SliderRow title="Position verticale (0 = bas)" min={0} max={60} step={5} value={y} unit="%" testid="sub-posy" onChange={(v) => set('subPosY', v)} />
            <SliderRow title="Décalage de synchronisation" min={-10} max={10} step={0.5} value={s.subOffset ?? 1.5} unit=" s" testid="sub-offset" onChange={(v) => set('subOffset', v)} />
            <div className="pf-row !block">
              <p className="mb-2">Langue préférée</p>
              <OptionChips
                value={s.subLang}
                options={[{ v: 'off', label: 'Désactivés' }, { v: 'fr', label: 'Français' }, { v: 'en', label: 'Anglais' }]}
                onChange={(v) => set('subLang', v)}
                ariaLabel="Sous-titres par défaut"
                testid="sub-lang"
              />
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
