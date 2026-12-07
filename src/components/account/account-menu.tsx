import { useEffect, useRef, useState } from 'react';
import { LogIn, LogOut, ImageIcon, Loader2 } from 'lucide-react';
import { useAccount } from '@/hooks/use-account';
import { avatarUrlOf } from '@/lib/pfp-catalog';
import AuthDialog from './auth-dialog';
import PfpPicker from './pfp-picker';
import '@/styles/account.css';

/**
 * Bouton de compte de la navbar.
 *
 * - Invite : pastille "Connexion" qui ouvre la fenetre connexion/inscription.
 * - Connecte : avatar + petit menu (changer de photo, se deconnecter).
 *
 * Le menu se ferme au clic exterieur et a la touche Echap.
 */
export default function AccountMenu() {
  const { user, loading, isGuest, logout } = useAccount();
  const [authOpen, setAuthOpen] = useState(false);
  const [pfpOpen, setPfpOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  // Ouverture de la fenetre de connexion depuis n'importe ou (GuestGate).
  useEffect(() => {
    const open = () => setAuthOpen(true);
    window.addEventListener('netfly:open-auth', open);
    return () => window.removeEventListener('netfly:open-auth', open);
  }, []);

  if (loading) {
    return (
      <span className="glass-icon !h-10 !w-10" aria-hidden="true">
        <Loader2 className="h-4 w-4 animate-spin opacity-60" />
      </span>
    );
  }

  return (
    <>
      {isGuest ? (
        <button
          type="button"
          className="acc-login-pill"
          onClick={() => setAuthOpen(true)}
          aria-label="Se connecter"
        >
          <LogIn className="h-3.5 w-3.5" strokeWidth={2} />
          <span className="hidden sm:inline">Connexion</span>
        </button>
      ) : (
        <div className="acc-menu-wrap" ref={ref}>
          <button
            type="button"
            className="acc-avatar-btn"
            onClick={() => setMenuOpen((v) => !v)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="Mon compte"
          >
            <img
              src={avatarUrlOf(user?.avatar, user?.username || 'netfly')}
              alt=""
              referrerPolicy="no-referrer"
            />
          </button>
          {menuOpen && (
            <div className="acc-menu" role="menu">
              <div className="acc-menu-head">
                <img
                  src={avatarUrlOf(user?.avatar, user?.username || 'netfly')}
                  alt=""
                  referrerPolicy="no-referrer"
                />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{user?.username}</p>
                  {user?.avatar?.name && (
                    <p className="truncate text-[11px] text-white/45">{user.avatar.name}</p>
                  )}
                </div>
              </div>
              <button
                type="button"
                role="menuitem"
                className="acc-menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  setPfpOpen(true);
                }}
              >
                <ImageIcon className="h-4 w-4" strokeWidth={1.75} />
                Changer de photo
              </button>
              <button
                type="button"
                role="menuitem"
                className="acc-menu-item danger"
                onClick={async () => {
                  setMenuOpen(false);
                  await logout();
                }}
              >
                <LogOut className="h-4 w-4" strokeWidth={1.75} />
                Se déconnecter
              </button>
            </div>
          )}
        </div>
      )}

      <AuthDialog open={authOpen} onOpenChange={setAuthOpen} />
      {!isGuest && <PfpPicker open={pfpOpen} onOpenChange={setPfpOpen} />}
    </>
  );
}
