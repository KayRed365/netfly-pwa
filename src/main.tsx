import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";
import "./styles/legacy.css";
import "./styles/refine.css";
import "./styles/live.css";
import "./styles/watch-party.css";
import "./styles/watch-party-chat.css";
import "./styles/watch-party-picker.css";
import "./styles/watch-party-room.css";
import "./styles/title-parity.css";
import "./styles/search.css";
import "./styles/history-episodes.css";
import "@/lib/security"; // Initialize security defenses
import { armImmersive } from "@/lib/pwa";
import { preloadChannels } from "@/lib/channels";

// App installée : le premier geste passe en plein écran, plus besoin de F11.
armImmersive();

createRoot(document.getElementById("root")!).render(<App />);

// Chaînes live prêtes avant même d'ouvrir Live ou la Watch Party.
preloadChannels();
