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
import NotFound from "./pages/NotFound";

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
        <BrowserRouter>
          <div className="fixed top-20 right-4 z-[100] pointer-events-none hidden md:block">
            <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 border border-primary/20 backdrop-blur-md">
              <div className="h-1.5 w-1.5 rounded-full bg-primary animate-pulse" />
              <span className="text-[9px] font-bold tracking-widest uppercase text-primary/80">Beta Mode</span>
            </div>
          </div>

          <Routes>
            <Route path="/" element={<Index />} />
            <Route path="/browse" element={<Browse />} />
            <Route path="/search" element={<Search />} />
            {/* Fiche canonique : jeton Netfly opaque, aucune source externe visible */}
            <Route path="/t/:token" element={<TitleDetail />} />
            {/* Anciennes routes : conservées le temps que les liens enregistrés
                côté utilisateur (favoris, reprise de lecture) disparaissent. */}
            <Route path="/movie" element={<MovieDetail />} />
            <Route path="/series" element={<SeriesDetail />} />
            <Route path="/live" element={<LiveTV />} />
            <Route path="/favorites" element={<Favorites />} />
            <Route path="/watch-party" element={<WatchParty />} />
            <Route path="/watch-party/:code" element={<WatchParty />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </BrowserRouter>
      </TooltipProvider>
    </QueryClientProvider>
  );
};

export default App;
