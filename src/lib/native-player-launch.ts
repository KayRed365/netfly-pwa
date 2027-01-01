/**
 * QA 2026-12 (crashs APK en lecture) : dans l'APK, les flux directs ne passent
 * PLUS par l'iframe du Player web chargée dans la WebView — hls.js + DRM + la
 * couche relais dans une WebView saturée étaient un des deux vecteurs de crash
 * (l'autre, la purge odex concurrente du moteur dex, est corrigée côté
 * netfly-native). Dès qu'un flux direct .m3u8/.mp4 est disponible sur Android
 * natif, l'activité ExoPlayer plein écran prend le relais
 * (`plugin:netflyplayer|play`) : décodage matériel, sortie audio dédiée, zero
 * WebView. Si la commande native est indisponible ou refuse, l'appelant garde
 * son repli historique (pont iframe).
 *
 * Desktop (EXE) : pas de changement — l'iframe reste le chemin par défaut, la
 * commande `play` n'existe qu'en APK.
 */

type TauriWindow = Window & {
  __TAURI__?: {
    core?: { invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> };
  };
  __TAURI_INTERNALS__?: unknown;
};

function tauri(): TauriWindow['__TAURI__'] | null {
  if (typeof window === 'undefined') return null;
  const t = (window as TauriWindow).__TAURI__;
  return t?.core?.invoke ? t : null;
}

/** Vrai uniquement dans l'APK (WebView Android shell Tauri). */
export function isAndroidShell(): boolean {
  if (typeof navigator === 'undefined') return false;
  return Boolean(tauri()) && /Android/i.test(navigator.userAgent || '');
}

/**
 * Ouvre la lecture dans ExoPlayer natif. Résout `true` si l'activité est
 * démarrée, `false` dans tout autre cas (desktop, pont absent, refus) —
 * l'appelant continue alors son chemin normal sans bruit.
 */
/**
 * Lance un torrent dans le lecteur adapté au shell natif :
 * - Android : ExoPlayer intégré (Media3).
 * - Windows : mpv embarqué dans l'installateur EXE.
 *
 * Le booléen indique uniquement que la commande native a accepté le lancement.
 * Il ne constitue PAS une preuve de première image ni de lecture effective.
 */
export async function launchNativePlayer(opts: {
  url: string;
  title?: string;
  subtitleUrl?: string;
  audioUrl?: string;
  audioDelayMs?: number;
}): Promise<boolean> {
  const t = tauri();
  if (!t?.core?.invoke) return false;
  try {
    if (isAndroidShell()) {
      const res = await t.core.invoke<{ started?: boolean }>('plugin:netflyplayer|play', {
        url: opts.url,
        title: opts.title ?? null,
        subtitleUrl: opts.subtitleUrl ?? null,
        audioUrl: opts.audioUrl ?? null,
        audioDelayMs: opts.audioDelayMs ?? 0,
      });
      return Boolean(res && res.started !== false);
    }

    // Le shell Windows ne sait pas décoder les torrents MKV dans WebView2.
    // mpv lit directement le serveur HTTP loopback du moteur librqbit.
    await t.core.invoke<void>('mpv_play', {
      url: opts.url,
      audioUrl: opts.audioUrl ?? null,
      title: opts.title ?? null,
    });
    return true;
  } catch (error) {
    console.warn(
      isAndroidShell()
        ? '[native-player] lancement ExoPlayer refusé'
        : '[native-player] lancement mpv refusé',
      error,
    );
    return false;
  }
}
