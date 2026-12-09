import { useEffect, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import {
  checkNativeUpdate,
  installNativeUpdate,
  onNativeUpdateProgress,
  type NativeUpdate,
} from '@/lib/native-ota';
import '@/styles/profiles.css';

/**
 * Popup de mise à jour native. Invisible dans un navigateur classique.
 *
 * Sur Windows, le Rust installe le .msi signé et redémarre l'app.
 * Sur Android, le Rust ouvre l'APK : l'installateur système prend le relais.
 */
export default function NativeUpdatePrompt() {
  const [update, setUpdate] = useState<NativeUpdate | null>(null);
  const [checking, setChecking] = useState(true);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    onNativeUpdateProgress((p) => setProgress(p)).then((fn) => {
      unlisten = fn;
    }).catch(() => undefined);
    const timer = window.setTimeout(() => {
      checkNativeUpdate()
        .then((u) => {
          if (!cancelled) setUpdate(u);
        })
        .catch((e) => {
          if (!cancelled) setError(String(e));
        })
        .finally(() => {
          if (!cancelled) setChecking(false);
        });
    }, 1800);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      unlisten?.();
    };
  }, []);

  if (checking || !update) return null;

  const percent = progress === null ? 'Préparation…' : `${progress}%`;
  const title = update.kind === 'android'
    ? 'Nouvelle version Android disponible'
    : 'Une nouvelle version de Netfly est disponible';

  return (
    <div className="fixed inset-x-0 bottom-4 z-[80] mx-auto w-[min(92vw,460px)] px-2" role="dialog" aria-live="polite">
      <div className="set-card border border-[rgba(231,200,123,.32)] bg-[rgba(12,13,16,.96)] p-4 shadow-[0_18px_70px_rgba(0,0,0,.55)] backdrop-blur-xl">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl border border-[rgba(231,200,123,.32)] bg-[rgba(231,200,123,.1)] text-[var(--gold-bright)]">
            {installing ? <RefreshCw className="h-5 w-5 animate-spin" /> : <Download className="h-5 w-5" />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold text-white">{title}</p>
            <p className="mt-1 text-[13px] leading-relaxed text-white/65">
              Version installée : {update.currentVersion}. Nouvelle version : {update.version}.
              {update.kind === 'android'
                ? " Android ouvrira son installateur système pour remplacer l'APK."
                : " L'installation se fait automatiquement, puis l'application redémarre."}
            </p>
            {update.notes && <p className="mt-2 text-[12px] text-white/45 line-clamp-2">{update.notes}</p>}
            {installing && (
              <div className="mt-3">
                <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-[var(--gold-bright)] transition-all"
                    style={{ width: progress === null ? '30%' : `${Math.max(2, progress)}%` }}
                  />
                </div>
                <p className="mt-1 text-[12px] text-white/55">Téléchargement : {percent}</p>
              </div>
            )}
            {error && <p className="mt-2 text-[12px] text-red-300">{error}</p>}
          </div>
        </div>
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            className="pf-btn primary flex-1 justify-center"
            disabled={installing}
            onClick={async () => {
              setInstalling(true);
              setError(null);
              try {
                await installNativeUpdate(update);
              } catch (e) {
                setError(String(e));
                setInstalling(false);
              }
            }}
          >
            {installing ? 'Installation…' : 'Mettre à jour maintenant'}
          </button>
          {!installing && (
            <button type="button" className="pf-btn" onClick={() => setUpdate(null)}>
              Plus tard
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
