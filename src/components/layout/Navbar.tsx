import { useState, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Search, Tv, Radio, Heart, Menu, X, Users } from 'lucide-react';
import logoImage from '@/assets/logo.png';
import PWAInstallButton from '@/components/pwa/PWAInstallButton';

export default function Navbar() {
  const location = useLocation();
  const [isScrolled, setIsScrolled] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 50);
    };
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const navLinks = [
    { to: '/', label: 'Accueil', icon: null },
    { to: '/browse', label: 'Explorer', icon: Tv },
    { to: '/live', label: 'Live TV', icon: Radio },
    { to: '/watch-party', label: 'Watch Party', icon: Users, badge: 'WIP' },
    { to: '/favorites', label: 'Ma Liste', icon: Heart },
  ];

  const isActive = (path: string) => location.pathname === path || location.pathname.startsWith(path + '/');

  return (
    <nav
      className={`fixed left-0 right-0 top-0 z-50 transition-all duration-500 ${isScrolled
        ? 'bg-background/80 backdrop-blur-xl border-b border-glass-border'
        : 'bg-gradient-to-b from-background/80 to-transparent'
        }`}
    >
      <div className="container mx-auto flex items-center justify-between px-4 py-4 md:px-8">
        {/* Logo */}
        <Link to="/" className="flex items-center gap-3">
          <img
            src={logoImage}
            alt="Netfly"
            className="h-10 w-10 object-contain"
          />
          <span className="text-xl font-bold tracking-tight bg-gradient-to-r from-white to-primary bg-clip-text text-transparent">Netfly</span>
        </Link>

        {/* Desktop Navigation */}
        <div className="hidden items-center gap-1 md:flex">
          {navLinks.map((link) => (
            <Link
              key={link.to}
              to={link.to}
              className={`nav-link flex items-center gap-2 group relative ${isActive(link.to) ? 'active' : ''}`}
            >
              {link.icon && <link.icon className="h-4 w-4" />}
              {link.label}
              {link.badge && (
                <span className="absolute -top-1 -right-1 flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-primary"></span>
                </span>
              )}
            </Link>
          ))}
        </div>

        {/* Search & Actions */}
        <div className="flex items-center gap-3">
          <PWAInstallButton />
          <Link
            to="/search"
            className="glass-button !rounded-full !p-3 hover:bg-primary hover:text-primary-foreground"
          >
            <Search className="h-5 w-5" />
          </Link>

          {/* Mobile Menu Button */}
          <button
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            className="glass-button !rounded-full !p-3 md:hidden"
          >
            {isMobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Menu */}
      {isMobileMenuOpen && (
        <div className="absolute left-0 right-0 top-full border-b border-glass-border bg-background/95 backdrop-blur-xl md:hidden animate-fade-in">
          <div className="container mx-auto px-4 py-4">
            {navLinks.map((link) => (
              <Link
                key={link.to}
                to={link.to}
                onClick={() => setIsMobileMenuOpen(false)}
                className={`flex items-center gap-3 rounded-xl px-4 py-3 transition-colors ${isActive(link.to)
                  ? 'bg-primary/10 text-primary'
                  : 'text-muted-foreground hover:bg-glass-hover hover:text-foreground'
                  }`}
              >
                <div className="flex items-center gap-3">
                  {link.icon && <link.icon className="h-5 w-5" />}
                  {link.label}
                </div>
                {link.badge && (
                  <span className="bg-primary/20 text-primary text-[10px] px-1.5 py-0.5 rounded-full font-bold">
                    {link.badge}
                  </span>
                )}
              </Link>
            ))}
          </div>
        </div>
      )}
    </nav>
  );
}
