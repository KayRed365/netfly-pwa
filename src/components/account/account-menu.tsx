import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogIn, LogOut, ImageIcon, Loader2, Users, Settings, Lock } from 'lucide-react';
import { useAccount } from '@/hooks/use-account';
import { setActiveProfile, useProfile } from '@/hooks/use-profile';
import { saveProfile, profileError } from '@/lib/profiles';
import { avatarUrlOf, NEUTRAL_PFP } from '@/lib/pfp-catalog';
import type { AccountAvatar } from '@/lib/account';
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
 * QA 2026-12 (fuite de photo) : quand un profil est actif, son avatar est LA
 * SEULE source affichée — jamais l'avatar du COMPTE. Avant, un profil Enfant
 * sans photo héritait de l'avatar du compte (la photo du profil principal) :
 * « Qui regarde ? » montrait l'Enfant sans photo, puis à l'intérieur la photo
 * de Papa apparaissait. Chaque profil reste donc visuellement lui-même, et
 * l'avatar du compte ne sert qu'en l'absence de profil actif.
 */
export function shownAvatarOf(
  active: { avatar?: { id?: string; url?: string } | null } | null | undefined,
  userAvatar?: { id?: string; url?: string } | null,
): { id?: string; url?: string } | undefined {
  if (active) return hasRealAvatar(active.avatar) ? (active.avatar as AccountAvatar) : undefined;
  return hasRealAvatar(userAvatar) ? (userAvatar as AccountAvatar) : undefined;
}

/** Un avatar « vide » ({} après la création d'un compte) ne masque rien. */
export function hasRealAvatar(a?: { id?: string; url?: string } | null): boolean {
  return !!(a && (a.id || a.url));
}

/** Bouton compte de la navbar : connexion, avatar, profil, PFP, paramètres. */
export default function AccountMenu() {
  const { user, loading, isGuest, logout, updateAvatar: updateAccountAvatar } = useAccount();
  const { active } = useProfile();
  const navigate = useNavigate();
  const [authOpen, setAuthOpen] = useState(false);
  const [pfpOpen, setPfpOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [savingPfp, setSavingPfp] = useState(false);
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

  const shownAvatar = shownAvatarOf(active, user?.avatar);
  const shownName = active?.name || user?.username || 'netfly';

  /**
   * QA 2026-12 (photo principale jamais rafraîchie) : « Changer la photo »
   * agit sur le PROFIL ACTIF quand il existe — persisté côté Supabase via
   * profile_upsert ET répercuté immédiatement dans le state partagé
   * (setActiveProfile, même id : aucun rechargement) — la navbar et le menu
   * reflètent la nouvelle photo instantanément. Sans profil actif (guest
   * authentifié en écran « Qui regarde ? »), on retombe sur l'avatar du compte.
   */
  const changeProfilePhoto = async (avatar: AccountAvatar): Promise<boolean> => {
    if (!active) return user ? (await updateAccountAvatar(avatar)) : false;
    setSavingPfp(true);
    const r = await saveProfile({ id: active.id, name: active.name, avatar, isKid: active.is_kid, maxAge: active.max_age });
    setSavingPfp(false);
    if (!r.ok) {
      console.warn('[account] changement de photo refusé :', profileError(r.error));
      return false;
    }
    const fresh = r.data;
    setActiveProfile({ ...active, avatar: fresh.avatar, settings: fresh.settings ?? active.settings });
    return true;
  };

  const photoLabel = active ? 'Changer la photo du profil' : 'Changer la photo du compte';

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
              {/* BUG 2 (QA réelle 2026-12) : « Changer de profil » depuis un profil
                  protégé ne doit JAMAIS demander de code — le PIN protège l'ENTRÉE
                  du profil, pas sa sortie. Le retour au sélecteur est libre, et le
                  bouton « Verrouiller le profil » rend ce verrouillage explicite :
                  quitter le profil sans changer d'identité ; toute réentrée exigera
                  à nouveau le code (profil stocké en sessionStorage uniquement). */}
              {active && (
                <button type="button" role="menuitem" className="acc-menu-item" data-testid="lock-profile-btn" onClick={() => { setMenuOpen(false); setActiveProfile(null); }}>
                  <Lock className="h-4 w-4" strokeWidth={1.75} /> Verrouiller le profil
                </button>
              )}
              <button type="button" role="menuitem" className="acc-menu-item" onClick={() => { setMenuOpen(false); setPfpOpen(true); }}>
                <ImageIcon className="h-4 w-4" strokeWidth={1.75} /> {photoLabel}{savingPfp && <Loader2 className="h-3.5 w-3.5 animate-spin text-white/60" />}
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
      {!isGuest && (
        <PfpPicker
          open={pfpOpen}
          onOpenChange={setPfpOpen}
          currentId={active ? (active.avatar?.id ?? (active.avatar?.url?.startsWith('data:') ? 'custom' : undefined)) : user?.avatar?.id}
          onPick={async (avatar) => {
            const ok = await changeProfilePhoto(avatar);
            if (!ok) throw new Error('save-failed');
          }}
        />
      )}
    </>
  );
}
