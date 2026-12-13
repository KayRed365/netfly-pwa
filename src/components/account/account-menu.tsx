import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogIn, LogOut, ImageIcon, Loader2, Users, Settings } from 'lucide-react';
import { useAccount } from '@/hooks/use-account';
import { setActiveProfile, useProfile } from '@/hooks/use-profile';
import { avatarUrlOf, NEUTRAL_PFP } from '@/lib/pfp-catalog';
import AuthDialog from './auth-dialog';
import PfpPicker from './pfp-picker';
import '@/styles/account.css';

/**
 * Fallback visuel (ticket PFP Android) : icône par défaut si l'image échoue,
 * sans boucle (onError désactivé après le premier repli).
 */
function avatarFallback(e: SyntheticEvent<HTMLImageElement>) {
  e.currentTarget.onerror = null;
  e.currentTarget.src = NEUTRAL_PFP;
}

/**
 * Un avatar « vide » ({} après la création d'un compte ou d'un profil) ne doit
 * JAMAIS masquer l'autre source : sinon, après « Changer la photo du compte »,
 * la navbar continuait d'afficher l'avatar (vide) du profil actif et la photo
 * semblait ne pas changer (ticket QA « la photo ne change pas instantanément »).
 */
export function hasRealAvatar(a?: { id?: string; url?: string } | null): boolean {
  return !!(a && (a.id || a.url));
}

/** Bouton compte de la navbar : connexion, avatar, profil, PFP, paramètres. */
export default function AccountMenu() {
  const { user, loading, isGuest, logout } = useAccount();
  const { active } = useProfile();
  const navigate = useNavigate();
  const [authOpen, setAuthOpen] = useState(false);
  const [pfpOpen, setPfpOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  useEffect(() => {
    const open = () => setAuthOpen(true);
    window.addEventListener('netfly:open-auth', open);
    return () => window.removeEventListener('netfly:open-auth', open);
  }, []);

  if (loading) {
    return <span className="glass-icon !h-10 !w-10" aria-hidden="true"><Loader2 className="h-4 w-4 animate-spin opacity-60" /></span>;
  }

  const shownAvatar = hasRealAvatar(active?.avatar) ? active?.avatar : hasRealAvatar(user?.avatar) ? user?.avatar : undefined;
  const shownName = active?.name || user?.username || 'netfly';

  return (
    <>
      {isGuest ? (
        <button type="button" className="acc-login-pill" onClick={() => setAuthOpen(true)} aria-label="Se connecter">
          <LogIn className="h-3.5 w-3.5" strokeWidth={2} />
          <span className="hidden sm:inline">Connexion</span>
        </button>
      ) : (
        <div className="acc-menu-wrap" ref={ref}>
          <button type="button" className="acc-avatar-btn" onClick={() => setMenuOpen((v) => !v)} aria-haspopup="menu" aria-expanded={menuOpen} aria-label="Mon profil">
            <img src={avatarUrlOf(shownAvatar, shownName)} onError={avatarFallback} alt="" referrerPolicy="no-referrer" />
          </button>
          {menuOpen && (
            <div className="acc-menu" role="menu">
              <div className="acc-menu-head">
                <img src={avatarUrlOf(shownAvatar, shownName)} onError={avatarFallback} alt="" referrerPolicy="no-referrer" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{shownName}</p>
                  <p className="truncate text-[11px] text-white/45">Compte {user?.username}</p>
                </div>
              </div>
              <button type="button" role="menuitem" className="acc-menu-item" onClick={() => { setMenuOpen(false); setActiveProfile(null); }}>
                <Users className="h-4 w-4" strokeWidth={1.75} /> Changer de profil
              </button>
              <button type="button" role="menuitem" className="acc-menu-item" onClick={() => { setMenuOpen(false); setPfpOpen(true); }}>
                <ImageIcon className="h-4 w-4" strokeWidth={1.75} /> Changer la photo du compte
              </button>
              <button type="button" role="menuitem" className="acc-menu-item" onClick={() => { setMenuOpen(false); navigate('/settings'); }}>
                <Settings className="h-4 w-4" strokeWidth={1.75} /> Paramètres
              </button>
              <button
                type="button"
                role="menuitem"
                className="acc-menu-item danger"
                onClick={async () => { setMenuOpen(false); setActiveProfile(null); await logout(); }}
              >
                <LogOut className="h-4 w-4" strokeWidth={1.75} /> Se déconnecter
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
