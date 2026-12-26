import { lazy, Suspense, useEffect } from 'react';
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
import PipHost from './components/player/PipHost';
import ErrorBoundary from './components/ErrorBoundary';
import TermsGate from './components/legal/TermsGate';
import { bootstrapNativePlugins } from './lib/native-bootstrap';
import { installNativeFullscreen } from './lib/native-fullscreen';
import { completeDriveRedirect } from './lib/drive-backup';
import { purgeCacheIfLarge } from './lib/app-cache';
import { preloadAvatarsAtBoot } from './lib/pfp-catalog';
const TitleDetail=lazy(()=>import('./pages/TitleDetail')); const MovieDetail=lazy(()=>import('./pages/MovieDetail')); const SeriesDetail=lazy(()=>import('./pages/SeriesDetail')); const LiveTV=lazy(()=>import('./pages/LiveTV')); const LiveDetail=lazy(()=>import('./pages/LiveDetail')); const Favorites=lazy(()=>import('./pages/Favorites')); const WatchParty=lazy(()=>import('./pages/WatchParty')); const Download=lazy(()=>import('./pages/Download')); const Torrent=lazy(()=>import('./pages/Torrent')); const Settings=lazy(()=>import('./pages/Settings')); const SettingsPlayback=lazy(()=>import('./pages/SettingsPlayback')); const SettingsSubtitles=lazy(()=>import('./pages/SettingsSubtitles')); const Extensions=lazy(()=>import('./pages/Extensions')); const NativeStatus=lazy(()=>import('./pages/NativeStatus')); const Terms=lazy(()=>import('./pages/Terms')); const TitleScans=lazy(()=>import('./components/ui/title-scans')); const TitleParentalGuard=lazy(()=>import('./components/account/title-parental-guard'));
const E2E=import.meta.env.VITE_E2E==='1'; const Harness=E2E?lazy(()=>import('./pages/Harness')):null; const queryClient=new QueryClient();
function RouteFallback(){return <div className="min-h-screen bg-background grid place-items-center" role="status"><div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-[var(--gold-bright)]"/><span className="sr-only">Chargement</span></div>}
const App=()=>{useRegisterSW({onRegistered(){console.log('SW Registered');},onRegisterError(error){console.error('SW registration error',error);}});
// Retour OAuth Google (mobile) puis téléchargement des plugins dans l'EXE/APK.
// Les deux sont sans effet dans un navigateur classique sans retour OAuth.
useEffect(()=>{completeDriveRedirect();void bootstrapNativePlugins();installNativeFullscreen();
// P57 P1-3 (26/12) : garde disque AU BOOT — si le cache dépasse 500 Mo
// (Cache Storage + stockage WebView), purge automatique. Le « 6 Go dans
// AppData » ne doit plus jamais revenir. Différé 6 s : jamais au détriment
// du premier rendu.
const t=window.setTimeout(()=>{void purgeCacheIfLarge();},6000);
// P57 P1-4 : préchargement des avatars (actif + 12 du catalogue) — « Qui
// regarde » est prêt après une purge de cache, sans navigation préalable.
const tPfp=window.setTimeout(()=>{preloadAvatarsAtBoot();},2500);
// Ticket test Android #5 : tout changement de profil vide aussi le cache
// React Query (fiches, listes) en plus des caches localStorage vidés par
// flushCaches() — aucune donnée d'un profil ne fuite vers l'autre.
const onProfileChanged=()=>{queryClient.clear();};
window.addEventListener('netfly:profile-changed',onProfileChanged);
return()=>{window.removeEventListener('netfly:profile-changed',onProfileChanged);window.clearTimeout(t);window.clearTimeout(tPfp);};},[]);
return <QueryClientProvider client={queryClient}><TooltipProvider><Toaster/><Sonner/><AppPromo/><NativeUpdatePrompt/>{/* CHANTIER 1 : hôte PiP GLOBAL — hors routeur, la navigation SPA ne démonte jamais la vignette */}<PipHost/><BrowserRouter><KidsAmbiance/><ProfileGate/><DriveBanner/><TermsGate/><AuthGate>{/* Phase 3.5 (Blocs 2/3) — ErrorBoundary GLOBAL : une erreur de rendu d'une page (donnée d'événement inattendue, source externe malformée) ne démonte plus l'arbre entier (page blanche réelle du 24/12) — carte propre + Réessayer. */}<ErrorBoundary label="app"><Suspense fallback={<RouteFallback/>}><Routes><Route path="/" element={<Index/>}/><Route path="/browse" element={<Browse/>}/><Route path="/search" element={<Search/>}/><Route path="/terms" element={<Terms/>}/><Route path="/conditions" element={<Terms/>}/>{Harness?<Route path="/__harness" element={<Harness/>}/>:null}<Route path="/t/:token" element={<><TitleDetail/><div className="bg-background pb-16"><TitleScans/></div><TitleParentalGuard/></>}/><Route path="/movie" element={<MovieDetail/>}/><Route path="/series" element={<SeriesDetail/>}/><Route path="/live" element={<LiveTV/>}/><Route path="/live/:slug" element={<LiveDetail/>}/><Route path="/favorites" element={<Favorites/>}/><Route path="/settings" element={<GuestGate feature="Les paramètres"><Settings/></GuestGate>}/><Route path="/settings/lecture" element={<GuestGate feature="Les paramètres"><SettingsPlayback/></GuestGate>}/><Route path="/settings/sous-titres" element={<GuestGate feature="Les paramètres"><SettingsSubtitles/></GuestGate>}/><Route path="/extensions" element={<GuestGate feature="Les extensions"><Extensions/></GuestGate>}/><Route path="/native-status" element={<GuestGate feature="Le diagnostic natif"><NativeStatus/></GuestGate>}/><Route path="/watch-party" element={<GuestGate feature="La Watch Party"><WatchParty/></GuestGate>}/><Route path="/watch-party/:code" element={<GuestGate feature="La Watch Party"><WatchParty/></GuestGate>}/><Route path="/download" element={<GuestGate feature="Les téléchargements"><Download/></GuestGate>}/><Route path="/torrent" element={<Torrent/>}/><Route path="*" element={<NotFound/>}/></Routes></Suspense></ErrorBoundary></AuthGate></BrowserRouter></TooltipProvider></QueryClientProvider>}; export default App;
