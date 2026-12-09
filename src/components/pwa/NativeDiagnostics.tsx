import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, RefreshCw, XCircle } from 'lucide-react';
import { checkNativeUpdate, nativeOtaAvailable, type NativeUpdate } from '@/lib/native-ota';
import { nativeExt, nativeExtensionsAvailable } from '@/lib/native-extensions';

interface State {
  checking: boolean;
  update: NativeUpdate | null;
  installed: number | null;
  error: string | null;
}

/** Diagnostic lisible de la liaison Railway <-> Tauri. */
export default function NativeDiagnostics() {
  const [state, setState] = useState<State>({ checking: false, update: null, installed: null, error: null });
  const native = nativeOtaAvailable();

  const run = async () => {
    if (!native) return;
    setState((s) => ({ ...s, checking: true, error: null }));
    try {
      const [update, plugins] = await Promise.all([
        checkNativeUpdate(),
        nativeExtensionsAvailable() ? nativeExt.installed().catch(() => []) : Promise.resolve([]),
      ]);
      setState({ checking: false, update, installed: plugins.length, error: null });
    } catch (error) {
      setState((s) => ({ ...s, checking: false, error: String(error) }));
    }
  };

  useEffect(() => { void run(); }, [native]);

  return (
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
        <button type="button" className="pf-btn !px-3 !py-1.5" onClick={run} disabled={state.checking} aria-label="Revérifier la version native">
          {state.checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
        </button>
      )}
    </div>
  );
}
