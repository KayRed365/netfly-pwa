import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";
import "./styles/legacy.css";
import "./styles/refine.css";
import "./styles/live.css";
import "./styles/watch-party.css";
import "./styles/watch-party-room.css";
import "@/lib/security"; // Initialize security defenses
import { armImmersive } from "@/lib/pwa";

// App installée : le premier geste passe en plein écran, plus besoin de F11.
armImmersive();

createRoot(document.getElementById("root")!).render(<App />);
