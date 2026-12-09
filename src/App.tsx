import { lazy, Suspense } from 'react';
import { Toaster } from '@/components/ui/toaster';
import { Toaster as Sonner } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { useRegisterSW } from 'virtual:pwa-register/react';
import Index from './pages/Index';
import Browse from './pages/Browse';
import Search from './pages/Search';
import NotFound from './pages/NotFound';
import AppPromo from './components/pwa/AppPromo';
import NativeUpdatePrompt from './components/pwa/NativeUpdatePrompt';
import GuestGate from './components/account/guest-gate';
import ProfileGate from './components/account/profile-gate';
import AuthGate from './components/account/auth-gate';
import DriveBanner from './components/account/drive-banner';
import KidsAmbiance from './components/account/kids-ambiance';
import TermsGate from './components/legal/TermsGate';

// Les écrans qui embarquent le Player, la Watch Party, les scans, les
// réglages, les extensions ou les téléchargements sont exclus du bundle initial.
const TitleDetail = lazy(() => import('./pages/TitleDetail'));
const MovieDetail = lazy(() => import('./pages/MovieDetail'));
const SeriesDetail = lazy(() => import('./pages/SeriesDetail'));
const LiveTV = lazy(() => import('./pages/LiveTV'));
const Favorites = lazy(() => import('./pages/Favorites'));
const WatchParty = lazy(() => import('./pages/WatchParty'));
const Download = lazy(() => import('./pages/Download'));
const Settings = lazy(() => import('./pages/Settings'));
const Extensions = lazy(() => import('./pages/Extensions'));
const NativeStatus = lazy(() => import('./pages/NativeStatus'));
const Terms = lazy(() => import('./pages/Terms'));
const TitleScans = lazy(() => import('./components/ui/title-scans'));
const TitleParentalGuard = lazy(() => import('./components/account/title-parental-guard'));

/**
 * Banc d'essai des tests de bout en bout. Le drapeau est lu à la compilation :
 * dans le build de production il vaut faux, donc Rollup supprime la route ET
 * le module Harness du bundle. Les utilisateurs ne peuvent pas y accéder.
 */
const E2E = import.meta.env.VITE_E2E === '1';
const Harness = E2E ? lazy(() => import('./pages/Harness')) : null;

const queryClient = new QueryClient();

function RouteFallback() {
  return (
    <div className="min-h-screen bg-background grid place-items-center" role="status" aria-live="polite">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-[var(--gold-bright)]" />
      <span className="sr-only">Chargement</span>
    </div>
  );
}

const App = () => {
  useRegisterSW({
    onRegistered() { console.log('SW Registered'); },
    onRegisterError(error) { console.error('SW registration error', error); },
  });

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <AppPromo />
        <NativeUpdatePrompt />
        <BrowserRouter>
          <KidsAmbiance />
          {/* Le sélecteur de profil se rend en overlay, indépendamment du gate. */}
          <ProfileGate />
          <DriveBanner />
          {/*
           * AuthGate ne monte le routeur qu'une fois la session confirmée et un
           * profil choisi. Avant ce point : écran logo (loading) ou rien (pick),
           * donc ni navbar, ni catalogue, ni recherche ne clignotent.
           */}
          <AuthGate>
            <Suspense fallback={<RouteFallback />}>
              <Routes>
                <Route path="/" element={<Index />} />
                <Route path="/browse" element={<Browse />} />
                <Route path="/search" element={<Search />} />
                <Route path="/terms" element={<Terms />} />
                <Route path="/conditions" element={<Terms />} />
                {Harness ? <Route path="/__harness" element={<Harness />} /> : null}
                <Route
                  path="/t/:token"
                  element={
                    <>
                      <TitleDetail />
                      <div className="bg-background pb-16"><TitleScans /></div>
                      <TitleParentalGuard />
                    </>
                  }
                />
                <Route path="/movie" element={<MovieDetail />} />
                <Route path="/series" element={<SeriesDetail />} />
                <Route path="/live" element={<LiveTV />} />
                <Route path="/favorites" element={<Favorites />} />
                <Route path="/settings" element={<GuestGate feature="Les paramètres"><Settings /></GuestGate>} />
                <Route path="/extensions" element={<GuestGate feature="Les extensions"><TermsGate><Extensions /></TermsGate></GuestGate>} />
                <Route path="/native-status" element={<GuestGate feature="Le diagnostic natif"><NativeStatus /></GuestGate>} />
                <Route path="/watch-party" element={<GuestGate feature="La Watch Party"><WatchParty /></GuestGate>} />
                <Route path="/watch-party/:code" element={<GuestGate feature="La Watch Party"><WatchParty /></GuestGate>} />
                <Route path="/download" element={<GuestGate feature="Les téléchargements"><Download /></GuestGate>} />
                <Route path="*" element={<NotFound />} />
              </Routes>
            </Suspense>
          </AuthGate>
        </BrowserRouter>
      </TooltipProvider>
    </QueryClientProvider>
  );
};

export default App;
