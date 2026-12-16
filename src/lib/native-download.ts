/**
 * PHASE 7.1 (QA 2026-12) — LIENS DE TÉLÉCHARGEMENT DES APPLICATIONS NATIVES.
 *
 * Point unique partagé par la popup de promo (AppPromo) et le bandeau du
 * lecteur (PlayerBridge : sources « client-power » — torrents/magnets — qui
 * exigent l'application native). Alias R2 stable pour l'APK Android/TV ;
 * release GitHub publique pour l'EXE Windows.
 */

export const APK_URL =
  (import.meta.env.VITE_APK_URL as string | undefined) ||
  'https://pub-4f3b6cf109a84c4792dc21f663beede4.r2.dev/android/netfly-latest-arm64.apk';

export const EXE_URL =
  (import.meta.env.VITE_EXE_URL as string | undefined) ||
  'https://github.com/KayRed365/netfly-native/releases/download/native-latest/Netfly-latest-x64-setup.exe';
