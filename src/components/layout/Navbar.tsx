import { useState, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Search, Home, Clapperboard, Radio, Heart, Users } from 'lucide-react';
import logoImage from '@/assets/logo.png';
import PWAInstallButton from '@/components/pwa/PWAInstallButton';

export default function Navbar() {
  const location = useLocation();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const links = [
    { to: '/', label: 'Accueil', icon: Home },
    { to: '/browse', label: 'Explorer', icon: Clapperboard },
    { to: '/live', label: 'Live TV', icon: Radio },
    { to: '/watch-party', label: 'Watch Party', short: 'Party', icon: Users, badge: true },
    { to: '/favorites', label: 'Ma Liste', icon: Heart },
  ];

  const isActive = (path: string) =>
    path === '/' ? location.pathname === '/' : location.pathname.startsWith(path);

  return (
    <>
      {/* Zone draggable quand l'app tourne en window-controls-overlay */}
      <div className="titlebar-drag" aria-hidden="true" />

      <nav className={`nav-top ${scrolled ? 'scrolled' : 'at-top'}`}>
        <div className="nav-inner">
          <Link to="/" className="flex shrink-0 items-center gap-2.5">
            <img src={logoImage} alt="" className="h-9 w-9 object-contain" />
            <span className="text-lg font-semibold tracking-tight">Netfly</span>
          </Link>

          <div className="hidden items-center gap-1 md:flex">
            {links.map((link) => (
              <Link
                key={link.to}
                to={link.to}
                className={`nav-link ${isActive(link.to) ? 'active' : ''}`}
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
            <Link to="/search" className="glass-icon" aria-label="Rechercher">
              <Search className="h-[18px] w-[18px]" strokeWidth={1.75} />
            </Link>
          </div>
        </div>
      </nav>

      {/* Barre d'onglets mobile : schéma des apps natives, libère le haut. */}
      <nav className="bottom-nav">
        {links.map((link) => (
          <Link
            key={link.to}
            to={link.to}
            className={`bottom-nav-item ${isActive(link.to) ? 'active' : ''}`}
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
