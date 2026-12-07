import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { useRegisterSW } from 'virtual:pwa-register/react';
import Index from "./pages/Index";
import Browse from "./pages/Browse";
import Search from "./pages/Search";
import TitleDetail from "./pages/TitleDetail";
import MovieDetail from "./pages/MovieDetail";
import SeriesDetail from "./pages/SeriesDetail";
import LiveTV from "./pages/LiveTV";
import Favorites from "./pages/Favorites";
import WatchParty from "./pages/WatchParty";
import Download from "./pages/Download";
import NotFound from "./pages/NotFound";
import AppPromo from "./components/pwa/AppPromo";
import TitleScans from "./components/ui/title-scans";
import GuestGate from "./components/account/guest-gate";

const queryClient = new QueryClient();

const App = () => {
  useRegisterSW({
    onRegistered() {
      console.log('SW Registered');
    },
    onRegisterError(error) {
      console.error('SW registration error', error);
    },
  });

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <AppPromo />
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<Index />} />
            <Route path="/browse" element={<Browse />} />
            <Route path="/search" element={<Search />} />
            {/* Fiche canonique : jeton Netfly opaque, aucune source externe visible.
                La section Scans (animes Anime-Sama) se place sous la fiche et ne s'affiche
                que si le titre a réellement des scans. */}
            <Route
              path="/t/:token"
              element={
                <>
                  <TitleDetail />
                  <div className="bg-background pb-16"><TitleScans /></div>
                </>
              }
            />
            {/* Anciennes routes : conservées le temps que les liens enregistrés
                côté utilisateur (favoris, reprise de lecture) disparaissent. */}
            <Route path="/movie" element={<MovieDetail />} />
            <Route path="/series" element={<SeriesDetail />} />
            <Route path="/live" element={<LiveTV />} />
            <Route path="/favorites" element={<Favorites />} />
            {/* Watch Party et Téléchargements : réservés aux comptes (mode invité bloqué). */}
            <Route
              path="/watch-party"
              element={<GuestGate feature="La Watch Party"><WatchParty /></GuestGate>}
            />
            <Route
              path="/watch-party/:code"
              element={<GuestGate feature="La Watch Party"><WatchParty /></GuestGate>}
            />
            <Route
              path="/download"
              element={<GuestGate feature="Les téléchargements"><Download /></GuestGate>}
            />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </BrowserRouter>
      </TooltipProvider>
    </QueryClientProvider>
  );
};

export default App;
