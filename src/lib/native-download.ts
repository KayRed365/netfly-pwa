/**
 * PHASE 7.1 (QA 2026-12) — LIENS DE TÉLÉCHARGEMENT DES APPLICATIONS NATIVES.
 *
 * Point unique partagé par la popup de promo (AppPromo) et le bandeau du
 * lecteur (PlayerBridge : sources « client-power » — torrents/magnets — qui
 * exigent l'application native). Route BFF même-origine pour l'APK
 * Android/TV (Phase 5.1 P0-4) ; release GitHub publique pour l'EXE Windows.
 */

export const APK_URL =
  (import.meta.env.VITE_APK_URL as string | undefined) ||
  // Phase 5.1 (P0-4) : l'URL R2 directe servait l'APK SANS
  // Content-Disposition (impossible à poser sur r2.dev) → sur tablette le
  // navigateur ouvrait un onglet puis le refermait sans télécharger. La
  // route BFF /download/android/<fichier> streame R2 avec
  // Content-Disposition: attachment (même origine → attribut download honoré).
  '/download/android/netfly-latest-arm64.apk';

export const EXE_URL =
  (import.meta.env.VITE_EXE_URL as string | undefined) ||
  'https://github.com/KayRed365/netfly-native/releases/download/native-latest/Netfly-latest-x64-setup.exe';
