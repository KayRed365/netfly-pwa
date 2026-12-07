/**
 * Barriere invite.
 *
 * Le mode invite permet de naviguer et de regarder. Il n'ouvre PAS la Watch
 * Party, les telechargements ni la synchronisation multi-appareils : ces
 * fonctions ont besoin d'une identite stable.
 *
 * Si l'utilisateur n'est pas connecte, on affiche un panneau sobre avec un
 * bouton qui ouvre la fenetre de connexion, au lieu d'un ecran vide.
 */

import { useState, type ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { useAccount } from '@/hooks/use-account';
import AuthDialog from './auth-dialog';

interface Props {
  feature: string;
  description?: string;
  children: ReactNode;
}

export default function GuestGate({ feature, description, children }: Props) {
  const { user, loading } = useAccount();
  const [open, setOpen] = useState(false);

  if (loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-[var(--gold-bright)]" />
      </div>
    );
  }

  if (user) return <>{children}</>;

  return (
    <>
      <div className="mx-auto my-10 max-w-md px-4 text-center">
        <span className="glass-icon mx-auto mb-5 !h-16 !w-16">
          <Lock className="h-7 w-7 text-[var(--gold-bright)]" strokeWidth={1.6} />
        </span>
        <h2 className="text-xl font-semibold">{feature} nécessite un compte</h2>
        <p className="mt-2 text-sm text-white/60">
          {description ||
            'En mode invité tu peux naviguer et regarder. Crée un compte pour débloquer cette fonction.'}
        </p>
        <button type="button" className="glass-button-primary mx-auto mt-6" onClick={() => setOpen(true)}>
          Créer un compte ou se connecter
        </button>
        <p className="mt-3 text-[11px] text-white/40">
          Pseudo et mot de passe uniquement. Aucune adresse e-mail demandée.
        </p>
      </div>
      <AuthDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
