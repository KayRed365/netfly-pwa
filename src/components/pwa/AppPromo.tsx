import { useEffect, useState } from 'react';
import { Languages, Library, Maximize2, MonitorDown, Smartphone, Sparkles, X } from 'lucide-react';
import { isInstalledApp } from '@/lib/pwa';
import '@/styles/player-bridge.css';

/**
 * Popup affichée à chaque chargement de la PWA (tant que l'utilisateur n'a pas
 * coché « Ne plus afficher »). Présente les applications Netfly (Android / Windows).
 * Jamais affichée dans l'app native.
 */
const KEY = 'nf_app_promo_off';
const APK_URL = (import.meta.env.VITE_APK_URL as string | undefined) || '';
const EXE_URL = (import.meta.env.VITE_EXE_URL as string | undefined) || '';

function isNativeShell() {
  const ua = navigator.userAgent;
  return /NetflyApp/i.test(ua) || document.referrer.startsWith('android-app://') || !!(window as unknown as { __TAURI__?: unknown }).__TAURI__;
}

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
    let off = false;
    try { off = localStorage.getItem(KEY) === '1'; } catch { /* ignore */ }
    if (off || isNativeShell()) return;
    const t = window.setTimeout(() => setOpen(true), isInstalledApp() ? 1200 : 1800);
    return () => window.clearTimeout(t);
  }, []);

  const close = () => {
    if (never) { try { localStorage.setItem(KEY, '1'); } catch { /* ignore */ } }
    setOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;

  return (
    <div className="ap-backdrop" onClick={close}>
      <div className="ap-card glass" onClick={(e) => e.stopPropagation()} role="dialog" aria-labelledby="ap-title">
        <button className="glass-icon ap-close" onClick={close} aria-label="Fermer"><X className="h-4 w-4" /></button>
        <span className="ap-badge">APPLICATION NETFLY</span>
        <h2 id="ap-title" className="ap-title">Netfly, <span className="ap-gold">version cinéma</span>.</h2>
        <p className="ap-sub">L’application pour Android et Windows, pensée pour le grand écran.</p>
        <ul className="ap-perks">
          {PERKS.map(({ icon: Icon, title, text }) => (
            <li key={title}>
              <span className="ap-ico"><Icon className="h-4 w-4" strokeWidth={1.8} /></span>
              <span><b>{title}</b><small>{text}</small></span>
            </li>
          ))}
        </ul>
        <div className="ap-actions">
          {APK_URL
            ? <a className="glass-button-primary" href={APK_URL}><Smartphone className="h-4 w-4" />Android</a>
            : <span className="glass-button opacity-60 justify-center"><Smartphone className="h-4 w-4" />Android · bientôt</span>}
          {EXE_URL
            ? <a className="glass-button-primary" href={EXE_URL}><MonitorDown className="h-4 w-4" />Windows</a>
            : <span className="glass-button opacity-60 justify-center"><MonitorDown className="h-4 w-4" />Windows · bientôt</span>}
        </div>
        <label className="ap-check">
          <input type="checkbox" checked={never} onChange={(e) => setNever(e.target.checked)} />
          Ne plus afficher
        </label>
        <p className="ap-foot">Qualité maximale selon les titres disponibles.</p>
      </div>
    </div>
  );
}
