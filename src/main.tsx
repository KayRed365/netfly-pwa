import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";
import "@/lib/security"; // Initialize security defenses

createRoot(document.getElementById("root")!).render(<App />);
