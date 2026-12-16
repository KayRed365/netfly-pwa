import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, RefreshCw, XCircle } from 'lucide-react';
import { checkNativeUpdate, nativeOtaAvailable, type NativeUpdate } from '@/lib/native-ota';
import { nativeExt, nativeExtensionsAvailable, nativeInvoke } from '@/lib/native-extensions';

interface State {
  checking: boolean;
  update: NativeUpdate | null;
  installed: number | null;
  error: string | null;
}

interface JvmState {
  ok: boolean;
  message: string;
}

/**
 * Diagnostic lisible de la liaison Railway <-> Tauri.
 * CHANTIER 2 : le pont JVM est sondé explicitement. Sur Android il est
 * désactivé proprement et affiche son message d'erreur clair (les plugins
 * .cs3 restent téléchargés ; leur exécution reste une build Windows).
 */
export default function NativeDiagnostics() {
  const [state, setState] = useState<State>({ checking: false, update: null, installed: null, error: null });
  const [jvm, setJvm] = useState<JvmState | null>(null);
  const native = nativeOtaAvailable();
  const extensionsOk = nativeExtensionsAvailable();

  const run = async () => {
    if (!native) return;
    setState((s) => ({ ...s, checking: true, error: null }));
    try {
      // Plus de `.catch(() => [])` : un échec de commande s'affiche ici.
      const [update, plugins] = await Promise.all([
        checkNativeUpdate(),
        extensionsOk ? nativeExt.installed() : Promise.resolve([]),
      ]);
      setState({ checking: false, update, installed: plugins.length, error: null });
    } catch (error) {
      setState((s) => ({
        ...s,
        checking: false,
        error: error instanceof Error ? error.message : String(error),
      }));
    }
  };

  useEffect(() => { void run(); }, [native, extensionsOk]);

  // Sonde du pont JVM : santé sur desktop, désactivation claire sur Android.
  useEffect(() => {
    if (!extensionsOk) return;
    let alive = true;
    nativeInvoke<{ ok?: boolean; error?: { message?: string } }>('jvm_bridge_health')
      .then((r) => {
        if (!alive) return;
        setJvm(r?.ok === true
          ? { ok: true, message: 'Pont JVM opérationnel (plugins .cs3 exécutables).' }
          : { ok: false, message: r?.error?.message || 'Pont JVM : réponse inattendue.' });
      })
      .catch((e: unknown) => {
        if (!alive) return;
        setJvm({ ok: false, message: e instanceof Error ? e.message : String(e) });
      });
    return () => { alive = false; };
  }, [extensionsOk]);

  return (
    <>
      <div className="pf-row">
        <div className="pf-row-text">
          <p className="flex items-center gap-2">
            {native ? <CheckCircle2 className="h-4 w-4 text-[#7fd1a0]" /> : <XCircle className="h-4 w-4 text-white/35" />}
            Application native
          </p>
          <span>
            {!native
              ? 'Navigateur web : OTA et plugins locaux indisponibles.'
              : state.error
                ? `Diagnostic impossible : ${state.error}`
                : state.checking
                  ? 'Vérification de la version et des extensions…'
                  : state.update
                    ? `Version ${state.update.currentVersion} · mise à jour ${state.update.version} disponible · ${state.installed ?? 0} source(s) prête(s)`
                    : `Application à jour · ${state.installed ?? 0} source(s) prête(s)`}
          </span>
        </div>
        {native && (
          <button type="button" className="pf-btn !px-3 !py-1.5" onClick={() => void run()} aria-label="Relancer le diagnostic">
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        )}
      </div>
      {jvm && (
        <div className="pf-row" data-testid="jvm-status">
          <div className="pf-row-text">
            <p className="flex items-center gap-2">
              {jvm.ok ? <CheckCircle2 className="h-4 w-4 text-[#7fd1a0]" /> : <XCircle className="h-4 w-4 text-white/35" />}
              Pont JVM (CloudStream)
            </p>
            <span>{jvm.message}</span>
          </div>
        </div>
      )}
    </>
  );
}
