import { useState, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Search, Home, Clapperboard, Radio, Heart, Users, Download } from 'lucide-react';
import logoImage from '@/assets/logo.png';
import PWAInstallButton from '@/components/pwa/PWAInstallButton';
import AccountMenu from '@/components/account/account-menu';
import NativeWindowControls from '@/components/layout/native-window-controls';
import { isNativeShell } from '@/lib/native-shell';
import '@/styles/download.css';
import '@/styles/account-menu.css';
import '@/styles/native-window.css';

export default function Navbar() {
  const location = useLocation();
  const [scrolled, setScrolled] = useState(false);
  // Calculé une seule fois au montage : ne change pas pendant la session.
  const native = isNativeShell();

  useEffect(() => {
    // Hystérésis : on passe en "scrolled" à 28px et on revient à 8px, pour que
    // la navbar ne clignote pas pendant un scroll hésitant.
    let state = false;
    const onScroll = () => {
      const y = window.scrollY;
      if (!state && y > 28) { state = true; setScrolled(true); }
      else if (state && y < 8) { state = false; setScrolled(false); }
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const links = [
    { to: '/', label: 'Accueil', icon: Home },
    { to: '/browse', label: 'Explorer', icon: Clapperboard },
    { to: '/live', label: 'Live TV', icon: Radio, live: true },
    { to: '/watch-party', label: 'Watch Party', short: 'Party', icon: Users, badge: true },
    { to: '/favorites', label: 'Ma Liste', icon: Heart },
    // Features A/B (mission Phase 2) + P0-2 (Phase 5.4) : la section représente
    // TOUS les téléchargements — icône flèche, label « Téléchargements » ; le
    // mot « Torrent » disparaît de la nav (il reste dans l'onglet secondaire).
    { to: '/torrent', label: 'Téléchargements', short: 'Downloads', icon: Download },
  ];

  const isActive = (path: string) =>
    path === '/' ? location.pathname === '/' : location.pathname.startsWith(path);

  return (
    <>
      <div className="titlebar-drag" aria-hidden="true" />
      {/* EXE sans bordure : réduire / agrandir / fermer. Ne rend rien ailleurs. */}
      <NativeWindowControls />

      <nav className={`nav-top ${scrolled ? 'scrolled' : ''}`}>
        <div className="nav-inner">
          <Link to="/" className="flex shrink-0 items-center gap-2.5">
            <img src={logoImage} alt="" className="h-8 w-8 object-contain" />
            <span className="text-lg font-semibold tracking-tight">Netfly</span>
          </Link>

          {/* nav-links-top : masquée sur tablette tactile (P0-5) — la rangée
              débordait à ~800 px (« Installe… » tronqué) au profit de la
              bottom-nav éprouvée, pilotée par pointer:coarse en CSS. */}
          <div className="nav-links-top hidden items-center gap-1 md:flex">
            {links.map((link) => (
              <Link
                key={link.to}
                to={link.to}
                className={`nav-link ${link.live ? 'live' : ''} ${isActive(link.to) ? 'active' : ''}`}
              >
                <link.icon className="h-4 w-4" strokeWidth={1.75} />
                {link.label}
                {link.badge && (
                  <span className="absolute right-2 top-1 flex h-1.5 w-1.5">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-75" />
                    <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-primary" />
                  </span>
                )}
              </Link>
            ))}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <PWAInstallButton />
            {/* Pastille "Application" cachée dans le shell natif : on y est déjà. */}
            {!native && (
              <Link
                to="/download"
                className={`nav-app-pill ${isActive('/download') ? 'active' : ''}`}
                aria-label="Télécharger l'application"
                title="Télécharger l'application"
              >
                <Download className="h-3.5 w-3.5" strokeWidth={2} />
                <span className="hidden sm:inline">Application</span>
              </Link>
            )}
            <Link to="/search" className="glass-icon !h-10 !w-10" aria-label="Rechercher">
              <Search className="h-[18px] w-[18px]" strokeWidth={1.75} />
            </Link>
            <AccountMenu />
          </div>
        </div>
      </nav>

      <nav className="bottom-nav">
        {links.map((link) => (
          <Link
            key={link.to}
            to={link.to}
            className={`bottom-nav-item ${link.live ? 'live' : ''} ${isActive(link.to) ? 'active' : ''}`}
          >
            {link.badge && (
              <span className="bn-badge">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
              </span>
            )}
            <link.icon className="h-[18px] w-[18px]" strokeWidth={1.75} />
            <span>{link.short ?? link.label}</span>
          </Link>
        ))}
      </nav>
    </>
  );
}
