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
if (!isSubsTest) preloadChannels();
