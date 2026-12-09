import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { acceptTerms, termsAccepted } from '@/lib/terms';
import '@/styles/profiles.css';

const READABLE_PATHS = new Set(['/terms', '/conditions']);

function GateCard({ onAccept }: { onAccept: () => void }) {
  const [checked, setChecked] = useState(false);
  return (
    <div className="set-card mx-auto max-w-xl space-y-4 py-6">
      <p className="flex items-center gap-2 text-lg font-semibold">
        <ShieldCheck className="h-5 w-5 text-[var(--gold-bright)]" strokeWidth={1.75} />
        Bienvenue sur Netfly
      </p>
      <p className="text-[14px] leading-relaxed text-white/70">
        Avant d'utiliser Netfly, lis et accepte les conditions d'utilisation. Netfly n'héberge aucun
        contenu vidéo. Les sources tierces que tu actives restent sous ta responsabilité, et tu dois
        t'assurer que leur usage est autorisé dans ton pays.
      </p>
      <label className="flex cursor-pointer items-start gap-3 text-[14px] text-white/80">
        <input
          type="checkbox"
          className="mt-1 h-4 w-4 accent-[var(--gold-bright)]"
          checked={checked}
          onChange={(e) => setChecked(e.target.checked)}
        />
        <span>
          J'ai lu et j'accepte les{' '}
          <Link to="/terms" className="text-[var(--gold-bright)] underline">conditions d'utilisation</Link>.
        </span>
      </label>
      <button
        type="button"
        className="pf-btn primary w-full justify-center"
        disabled={!checked}
        onClick={() => { acceptTerms(); onAccept(); }}
      >
        Accepter et continuer
      </button>
    </div>
  );
}

/**
 * Deux modes :
 * - sans enfants : barrière globale en plein écran, montée une fois dans App ;
 * - avec enfants : ancien mode encapsulé, conservé pour compatibilité.
 */
export default function TermsGate({ children }: { children?: ReactNode }) {
  const [ok, setOk] = useState(termsAccepted());
  const location = useLocation();
  const readable = READABLE_PATHS.has(location.pathname);
  const blocking = !ok && !readable && !children;

  useEffect(() => {
    if (!blocking) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [blocking]);

  if (children) {
    if (ok) return <>{children}</>;
    return <div className="set-page"><GateCard onAccept={() => setOk(true)} /></div>;
  }

  if (!blocking) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Conditions d'utilisation"
      className="fixed inset-0 z-[9999] grid place-items-center overflow-y-auto bg-[rgba(8,7,6,.97)] px-4 py-8 backdrop-blur-md"
    >
      <GateCard onAccept={() => setOk(true)} />
    </div>
  );
}
