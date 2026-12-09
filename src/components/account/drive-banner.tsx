import { useEffect, useState } from 'react';
import { Cloud, X, Loader2 } from 'lucide-react';
import { useAccount } from '@/hooks/use-account';
import { connectDrive, driveAvailable, driveToken } from '@/lib/drive-backup';
import { shouldShowDriveBanner } from '@/lib/gate';

const KEY = 'netfly.drive.banner.dismissed';

function readDismissed(): number | null {
  try {
    const v = Number(localStorage.getItem(KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

/**
 * Bannière « Connectez votre Google Drive ».
 *
 * Drive (dossier caché appDataFolder) garde l'archive d'icônes et les
 * sauvegardes chiffrées ; IndexedDB sert de cache hors ligne. La bannière
 * n'apparaît que si la clé Google est présente dans le build, que l'utilisateur
 * est connecté, que Drive n'est pas déjà relié, et qu'il ne l'a pas refusée
 * depuis moins de 7 jours.
 */
export default function DriveBanner() {
  const { user } = useAccount();
  const [connected, setConnected] = useState(Boolean(driveToken()));
  const [dismissedAt, setDismissedAt] = useState<number | null>(readDismissed);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setConnected(Boolean(driveToken()));
  }, [user?.username]);

  const show = shouldShowDriveBanner({
    driveConfigured: driveAvailable(),
    loggedIn: Boolean(user),
    connected,
    dismissedAt,
    now: Date.now(),
  });
  if (!show) return null;

  const dismiss = () => {
    const now = Date.now();
    try { localStorage.setItem(KEY, String(now)); } catch { /* mode privé */ }
    setDismissedAt(now);
  };

  const connect = async () => {
    setBusy(true);
    setError('');
    const ok = await connectDrive();
    setBusy(false);
    if (!ok) {
      setError('Connexion refusée ou fenêtre Google bloquée.');
      return;
    }
    setConnected(true);
    try {
      const { checkPfpUpdate } = await import('@/lib/pfp-drive');
      void checkPfpUpdate({ useDrive: true });
    } catch { /* la synchro reprendra à l'ouverture du sélecteur */ }
  };

  return (
    <div
      data-testid="drive-banner"
      className="fixed inset-x-3 bottom-20 z-[90] mx-auto flex max-w-xl items-center gap-3 rounded-2xl border border-white/10 bg-[#121212]/95 px-4 py-3 shadow-2xl backdrop-blur md:bottom-6"
      role="region"
      aria-label="Connexion Google Drive"
    >
      <Cloud className="h-5 w-5 shrink-0 text-[var(--gold-bright)]" strokeWidth={1.75} />
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-semibold">Connectez votre Google Drive</p>
        <p className="text-[12.5px] text-white/60">
          {error || 'Vos icônes et sauvegardes restent dans un dossier privé de votre Drive.'}
        </p>
      </div>
      <button
        type="button"
        onClick={connect}
        disabled={busy}
        className="shrink-0 rounded-full bg-[var(--gold-bright)] px-4 py-1.5 text-[13px] font-semibold text-black disabled:opacity-60"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Connecter'}
      </button>
      <button type="button" onClick={dismiss} aria-label="Plus tard" className="shrink-0 text-white/50 hover:text-white">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
