import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { acceptTerms, termsAccepted } from '@/lib/terms';
import '@/styles/profiles.css';

/**
 * Bloque l'accès aux extensions tant que la version courante des conditions
 * n'a pas été acceptée. Les extensions sont des dépôts tiers : l'utilisateur
 * doit avoir lu la section 3 avant d'en activer un.
 */
export default function TermsGate({ children }: { children: ReactNode }) {
  const [ok, setOk] = useState(termsAccepted());
  const [checked, setChecked] = useState(false);
  if (ok) return <>{children}</>;
  return (
    <div className="set-page">
      <div className="set-card mx-auto max-w-xl space-y-4 py-6">
        <p className="flex items-center gap-2 text-lg font-semibold">
          <ShieldCheck className="h-5 w-5 text-[var(--gold-bright)]" strokeWidth={1.75} />
          Avant d'activer des extensions
        </p>
        <p className="text-[14px] leading-relaxed text-white/70">
          Les extensions viennent de dépôts tiers que Netfly ne contrôle pas. Tu choisis seul ceux que
          tu actives, et tu dois t'assurer que leur usage est autorisé dans ton pays.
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
            <Link to="/terms" className="text-[var(--gold-bright)] underline">
              conditions d'utilisation
            </Link>
            .
          </span>
        </label>
        <button
          type="button"
          className="pf-btn primary w-full justify-center"
          disabled={!checked}
          onClick={() => {
            acceptTerms();
            setOk(true);
          }}
        >
          Continuer
        </button>
      </div>
    </div>
  );
}
