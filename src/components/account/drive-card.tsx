import { useState } from 'react';
import { Cloud, CloudOff, Loader2, Check, RefreshCw } from 'lucide-react';
import { connectDrive, disconnectDrive, driveAvailable, driveToken, uploadBackup, downloadBackup, type BackupPayload } from '@/lib/drive-backup';
import { readScopedJson, writeScopedJson, SCOPED } from '@/lib/profile-storage';

/**
 * Carte « Google Drive » des paramètres.
 *
 * - Sans VITE_GOOGLE_CLIENT_ID dans le build, on le dit clairement au lieu
 *   d'afficher un bouton mort.
 * - Connexion avec la seule portée drive.appdata (dossier caché, invisible
 *   dans le Drive de l'utilisateur).
 * - Après connexion : synchronisation de l'archive d'icônes, puis sauvegarde
 *   / restauration chiffrée (AES-256-GCM, phrase secrète locale).
 */
export default function DriveCard() {
  const available = driveAvailable();
  const [connected, setConnected] = useState(Boolean(driveToken()));
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [pass, setPass] = useState('');

  const connect = async () => {
    setBusy('connect');
    setMsg('');
    const ok = await connectDrive();
    setConnected(ok);
    if (!ok) {
      setBusy(null);
      setMsg('Connexion refusée ou fenêtre Google fermée.');
      return;
    }
    try {
      const m = await import('@/lib/pfp-drive');
      const r = await (m as unknown as { syncPfpArchive?: () => Promise<unknown> }).syncPfpArchive?.();
      setMsg(r ? 'Connecté. Icônes de profil synchronisées dans ton Drive.' : 'Connecté à Google Drive.');
    } catch {
      setMsg('Connecté à Google Drive.');
    }
    setBusy(null);
  };

  const save = async () => {
    if (pass.length < 6) { setMsg('Phrase secrète : 6 caractères minimum.'); return; }
    setBusy('save');
    const payload: BackupPayload = {
      v: 1,
      savedAt: Date.now(),
      favorites: readScopedJson<string[]>(SCOPED.favorites, []),
    };
    const ok = await uploadBackup(payload, pass);
    setBusy(null);
    setMsg(ok ? 'Sauvegarde chiffrée envoyée sur ton Drive.' : 'Échec de la sauvegarde.');
  };

  const restore = async () => {
    if (pass.length < 6) { setMsg('Phrase secrète : 6 caractères minimum.'); return; }
    setBusy('restore');
    const data = await downloadBackup(pass);
    setBusy(null);
    if (!data) { setMsg('Aucune sauvegarde trouvée, ou phrase secrète incorrecte.'); return; }
    if (data.favorites) writeScopedJson(SCOPED.favorites, data.favorites);
    setMsg(`Sauvegarde du ${new Date(data.savedAt).toLocaleString()} restaurée.`);
  };

  if (!available) {
    return (
      <div className="pf-row">
        <div className="pf-row-text">
          <p className="flex items-center gap-2"><CloudOff className="h-4 w-4 text-white/40" strokeWidth={1.75} />Google Drive</p>
          <span>Non configuré sur ce déploiement : la clé Google n'est pas présente dans le build.</span>
        </div>
      </div>
    );
  }

  return (
    <div className="px-1 py-3">
      <div className="pf-row !px-0">
        <div className="pf-row-text">
          <p className="flex items-center gap-2"><Cloud className="h-4 w-4 text-[var(--gold-bright)]" strokeWidth={1.75} />Google Drive</p>
          <span>{connected ? 'Connecté · dossier privé de l\'application' : 'Sauvegarde chiffrée et icônes de profil hors-ligne'}</span>
        </div>
        {connected ? (
          <button type="button" className="pf-btn" onClick={() => { disconnectDrive(); setConnected(false); setMsg(''); }}>Déconnecter</button>
        ) : (
          <button type="button" className="pf-btn primary" onClick={connect} disabled={busy === 'connect'}>
            {busy === 'connect' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Cloud className="h-4 w-4" strokeWidth={1.75} />}
            Se connecter
          </button>
        )}
      </div>

      {connected && (
        <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
          <input className="pf-input" type="password" placeholder="Phrase secrète de sauvegarde" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="new-password" />
          <button type="button" className="pf-btn justify-center" onClick={save} disabled={!!busy}>
            {busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" strokeWidth={1.75} />}Sauvegarder
          </button>
          <button type="button" className="pf-btn justify-center" onClick={restore} disabled={!!busy}>
            {busy === 'restore' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" strokeWidth={1.75} />}Restaurer
          </button>
        </div>
      )}
      {msg && <p className="mt-2 text-[13px] text-white/70">{msg}</p>}
    </div>
  );
}
