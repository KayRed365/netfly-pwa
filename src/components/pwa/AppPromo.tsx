import { useEffect, useState } from 'react';
import { Languages, Library, Maximize2, MonitorDown, Smartphone, Sparkles, X } from 'lucide-react';
import { isInstalledApp } from '@/lib/pwa';
import { isNativeShell } from '@/lib/native-shell';
import '@/styles/player-bridge.css';

/**
 * Popup affichée à chaque chargement de la PWA (tant que l'utilisateur n'a pas
 * coché « Ne plus afficher »). Présente les applications Netfly (Android / Windows).
 * Jamais affichée dans l'app native : on y est déjà, proposer de la télécharger
 * n'a aucun sens. La détection vit dans @/lib/native-shell (plusieurs indices,
 * dont le protocole tauri:// et l'hôte tauri.localhost, parce que le user-agent
 * d'une WebView Tauri sous Windows ne contient aucun marqueur).
 *
 * data-no-immersive : un clic dans la popup ne déclenche PAS le plein écran
 * automatique de l'app installée (c'est ce qui la faisait disparaître).
 */
const KEY = 'nf_app_promo_off';
const APK_URL = (import.meta.env.VITE_APK_URL as string | undefined) ||
  // QA 2026-12 : liens réels — plus de « bientôt ». Alias stable R2 pour
  // l'APK Android/TV, release GitHub publique pour Windows.
  'https://pub-4f3b6cf109a84c4792dc21f663beede4.r2.dev/android/netfly-latest-arm64.apk';
const EXE_URL = (import.meta.env.VITE_EXE_URL as string | undefined) ||
  'https://github.com/KayRed365/netfly-native/releases/download/native-latest/Netfly-latest-x64-setup.exe';

const PERKS = [
  { icon: Sparkles, title: "Jusqu'à la 4K", text: 'Une image nette et lumineuse, en Full HD comme en Ultra HD.' },
  { icon: Library, title: 'Plus de titres', text: 'Un choix de sources plus large, directement dans l’app.' },
  { icon: Maximize2, title: 'Vraiment plein écran', text: 'Une expérience immersive, sans barre ni raccourci clavier.' },
  { icon: Languages, title: 'Votre langue', text: 'VF, VOSTFR et sous-titres, réglés en un geste.' },
];

export default function AppPromo() {
  const [open, setOpen] = useState(false);
  const [never, setNever] = useState(false);

  useEffect(() => {
    if (isNativeShell()) return;
    let off = false;
    try { off = localStorage.getItem(KEY) === '1'; } catch { /* stockage indisponible */ }
    if (off) return;
    const t = window.setTimeout(() => setOpen(true), 1200);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, never]);

  function close() {
    if (never) { try { localStorage.setItem(KEY, '1'); } catch { /* ignore */ } }
    setOpen(false);
  }

  if (!open) return null;
  const installed = isInstalledApp();

  return (
    <div
      className="ap-backdrop"
      data-no-immersive
      role="dialog"
      aria-modal="true"
      aria-labelledby="ap-title"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}
    >
      <div className="ap-card glass" data-no-immersive onClick={(e) => e.stopPropagation()}>
        <button type="button" className="glass-button !p-2 ap-close" aria-label="Fermer" onClick={close}>
          <X className="h-4 w-4" />
        </button>

        <span className="ap-badge">APPLICATION NETFLY</span>
        <h2 id="ap-title" className="ap-title">Netfly, <span className="ap-gold">version cinéma.</span></h2>
        <p className="ap-sub">L’application pour Android et Windows, pensée pour le grand écran.</p>

        <ul className="ap-perks">
          {PERKS.map(({ icon: Icon, title, text }) => (
            <li key={title}>
              <span className="ap-ico"><Icon className="h-4 w-4" /></span>
              <span><b>{title}</b><small>{text}</small></span>
            </li>
          ))}
        </ul>

        <div className="ap-actions">
          {APK_URL ? (
            <a className="glass-button glass-gold" href={APK_URL} target="_blank" rel="noopener noreferrer"><Smartphone className="h-4 w-4 mr-2" />Android</a>
          ) : (
            <span className="glass-button opacity-60 justify-center" aria-disabled="true"><Smartphone className="h-4 w-4 mr-2" />Android · bientôt</span>
          )}
          {EXE_URL ? (
            <a className="glass-button glass-gold" href={EXE_URL} target="_blank" rel="noopener noreferrer"><MonitorDown className="h-4 w-4 mr-2" />Windows</a>
          ) : (
            <span className="glass-button opacity-60 justify-center" aria-disabled="true"><MonitorDown className="h-4 w-4 mr-2" />Windows · bientôt</span>
          )}
        </div>

        <label className="ap-check">
          <input type="checkbox" checked={never} onChange={(e) => setNever(e.target.checked)} />
          Ne plus afficher ce message
        </label>
        <p className="ap-foot">{installed ? 'Vous utilisez déjà Netfly en application web. ' : ''}Qualité maximale selon les titres disponibles.</p>
      </div>
    </div>
  );
}
