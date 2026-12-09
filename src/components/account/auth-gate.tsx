import type { ReactNode } from 'react';
import logoImage from '@/assets/logo.png';
import { useAccount } from '@/hooks/use-account';
import { useProfile } from '@/hooks/use-profile';
import { gateState } from '@/lib/gate';

/**
 * Barrière d'entrée sans clignotement.
 *
 * Tant que la session n'est pas confirmée : écran logo seul. Si un compte est
 * connecté sans profil choisi : rien de l'application n'est monté, seul le
 * sélecteur de profil (rendu par ProfileGate, en overlay) est visible. Ainsi
 * la navbar, le catalogue et la recherche n'apparaissent jamais une fraction
 * de seconde avant le choix du profil.
 */
export default function AuthGate({ children }: { children: ReactNode }) {
  const { user, loading } = useAccount();
  const { active } = useProfile();
  const state = gateState({ accountLoading: loading, hasUser: Boolean(user), hasActiveProfile: Boolean(active) });

  if (state === 'loading') {
    return (
      <div
        data-testid="auth-splash"
        className="fixed inset-0 z-[110] grid place-items-center bg-[#050505]"
        role="status"
        aria-live="polite"
      >
        <div className="flex flex-col items-center gap-5">
          <img src={logoImage} alt="Netfly" className="h-16 w-16 animate-pulse object-contain" />
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-white/15 border-t-[var(--gold-bright)]" />
          <span className="sr-only">Chargement de ta session</span>
        </div>
      </div>
    );
  }

  if (state === 'pick') return <div data-testid="auth-pick" />;

  return <div data-testid="app-root">{children}</div>;
}
