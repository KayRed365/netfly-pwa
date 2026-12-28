import { createRoot } from "react-dom/client";
import { lazy, Suspense } from "react";
import App from "./App.tsx";
import "./index.css";
import "./styles/legacy.css";
import "./styles/refine.css";
import "./styles/live.css";
import "./styles/watch-party.css";
import "./styles/watch-party-chat.css";
import "./styles/watch-party-picker.css";
import "./styles/watch-party-room.css";
import "./styles/watch-party-timer.css";
import "./styles/watch-party-fields.css";
import "./styles/watch-party-create.css";
import "./styles/title-parity.css";
import "./styles/search.css";
import "./styles/history-episodes.css";
import "@/lib/security";
import { armImmersive } from "@/lib/pwa";
import { preloadChannels } from "@/lib/channels";
// P0-1 Fix 1.2 (Phase 5.11) — journal de diagnostic in-app : capte console +
// erreurs globales AVANT tout autre import (le buffer doit voir les logs de boot).
import { installTelemetry } from "@/lib/telemetry";

installTelemetry();

// P0-4 (Phase 5.3) — « page blanche durable » : un déploiement change les
// noms de chunks ; un SW/vieux onglet qui garde l'index en cache charge un
// import() d'un chunk 404 → écran mort qui SE RÉPÈTE au re-entry. Garde-fou :
// sur une erreur de chargement de chunk, on vide le cache catalogue local
// (état potentiellement corrompu) et on force UN SEUL rechargement complet
// (garde anti-boucle en sessionStorage). Au reload, le SW autoUpdate sert le
// nouveau bundle.
window.addEventListener('error', (e) => {
  const m = String((e as ErrorEvent).message || '');
  if (/Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported/i.test(m)) hardReloadOnChunkFailure();
}, { capture: true });
window.addEventListener('unhandledrejection', (e) => {
  const m = String((e as PromiseRejectionEvent).reason?.message || e.reason || '');
  if (/Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported|dynamically imported module/i.test(m)) hardReloadOnChunkFailure();
});

function hardReloadOnChunkFailure() {
  try {
    if (sessionStorage.getItem('nf_chunk_reload') === '1') return;
    sessionStorage.setItem('nf_chunk_reload', '1');
    localStorage.removeItem('netfly_v2_cache_v1');
  } catch { /* stockage indisponible */ }
  window.location.reload();
}

// Écran de validation technique, hors du routeur et chargé à la demande.
const SubsTest = lazy(() => import("./pages/SubsTest"));
const isSubsTest = window.location.pathname === "/dev/subs-test";

armImmersive();
createRoot(document.getElementById("root")!).render(
  isSubsTest ? (
    <Suspense fallback={null}>
      <SubsTest />
    </Suspense>
  ) : (
    <App />
  )
);
// P0-3 (Phase 5.3) : le préchargement chaînes (2,5 Mo) partait AU BOOT —
// il concurrençait le premier rendu de la page d'accueil (contributif au
// « premier chargement +1 min »). Décalé après le TTI : TTI ou 5 s max.
if (!isSubsTest) {
  const idle = (cb: () => void) =>
    typeof requestIdleCallback === 'function' ? requestIdleCallback(cb, { timeout: 5000 }) : setTimeout(cb, 5000);
  idle(() => { void preloadChannels(); });
}
