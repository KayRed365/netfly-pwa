import { Download, Share, X } from 'lucide-react';
import { usePWA } from '@/lib/pwa';

/**
 * Règles d'affichage :
 *  - app lancée depuis son icône, quel que soit le mode  -> jamais affiché
 *  - navigateur + invite disponible                      -> bouton Installer
 *  - navigateur + déjà installée sur l'appareil          -> rien
 *  - Safari iOS, jamais installée                        -> aide ponctuelle
 */
export default function PWAInstallButton() {
  const { installed, canPrompt, installedElsewhere, showIOSHint, dismissIOSHint, promptInstall } = usePWA();

  // Lancée depuis l'icône : l'invite n'a plus aucun sens.
  if (installed) return null;

  if (canPrompt) {
    return (
      <button
        onClick={() => { void promptInstall(); }}
        className="glass-button-primary text-[13px]"
        style={{ padding: '8px 14px' }}
        title="Installer Netfly"
      >
        <Download className="h-4 w-4" />
        <span className="hidden sm:inline">Installer</span>
      </button>
    );
  }

  // iPhone : Safari n'expose aucune invite, on explique le geste une seule fois.
  if (showIOSHint) {
    return (
      <button
        onClick={dismissIOSHint}
        className="glass-button text-[12px]"
        style={{ padding: '7px 12px' }}
        title="Partager puis « Sur l'écran d'accueil »"
      >
        <Share className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Ajouter à l'écran d'accueil</span>
        <X className="h-3 w-3 opacity-60" />
      </button>
    );
  }

  // Déjà installée ailleurs, ou navigateur sans invite : on n'encombre pas.
  if (installedElsewhere) return null;

  return null;
}
