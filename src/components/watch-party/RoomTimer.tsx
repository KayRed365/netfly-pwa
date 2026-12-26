import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { recoverHostSecret } from '@/lib/watch-party';
import { NfTimer, NfInfinity } from '@/components/ui/netfly-icons';
import {
  EXPIRY_PRESETS,
  formatCountdown,
  msRemaining,
  setRoomExpiry,
  type ExpiryMode,
} from '@/lib/watch-party-expiry';
import '@/styles/watch-party-timer.css';

interface RoomTimerProps {
  roomId: string;
  /** P0-4 : le code permet de récupérer le secret d'hôte si ce navigateur
   *  l'a perdu (cache nettoyé, changement de profil, onglet restauré). */
  roomCode?: string;
  mode: ExpiryMode | undefined;
  expiresAt: string | undefined;
  /** Seul l'hôte peut changer la durée. */
  canConfigure: boolean;
  onChanged?: (mode: ExpiryMode, expiresAt: string) => void;
}

interface MenuPos {
  top: number;
  left: number;
  up: boolean;
}

const GAP = 8;
const MARGIN = 12;

/**
 * Compte à rebours en direct de la salle + réglage de la durée.
 *
 * Le menu est rendu dans un PORTAIL (document.body) en position fixe. Avant,
 * il était ancré dans l'en-tête : une règle CSS globale le repassait en
 * `position: relative`, ce qui le faisait entrer dans le flux (la barre
 * sautait) et le laissait sous l'iframe du lecteur (clics fantômes).
 */
export default function RoomTimer({ roomId, roomCode, mode: modeProp, expiresAt: expiresProp, canConfigure, onChanged }: RoomTimerProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<MenuPos | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // P57 P0-4 (26/12) — MISE À JOUR OPTIMISTE. Le 4e signalement (« toujours
  // gris après sélection puis plus rien ») : le label ne changeait QU'APRÈS
  // le RPC (qui pende ou échoue en silence = aucun retour visible).
  // Désormais : clic « 30 minutes » → label = 30 min IMMÉDIATEMENT ; le RPC
  // vérifie ensuite — échec/timeout → revert + toast rouge explicite.
  const [override, setOverride] = useState<{ mode: ExpiryMode; expiresAt: string } | null>(null);
  // Les props du parent (post-RPC ou post-sync) priment : on lève l'optimiste
  // dès qu'elles confirment (ou changent).
  useEffect(() => {
    if (!override) return;
    if (modeProp === override.mode && expiresProp === override.expiresAt) setOverride(null);
  }, [modeProp, expiresProp, override]);
  const mode = override?.mode ?? modeProp;
  const expiresAt = override?.expiresAt ?? expiresProp;

  const left = useMemo(() => {
    void now;
    return msRemaining(mode, expiresAt);
  }, [mode, expiresAt, now]);

  useEffect(() => {
    if (left === null) return;
    const every = left > 3600_000 ? 30_000 : 1000;
    const id = window.setInterval(() => setNow(Date.now()), every);
    return () => window.clearInterval(id);
  }, [left]);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const place = () => {
      const b = btnRef.current?.getBoundingClientRect();
      if (!b) return;
      const menuW = menuRef.current?.offsetWidth || Math.min(304, window.innerWidth - 2 * MARGIN);
      const menuH = menuRef.current?.offsetHeight || 260;
      const below = window.innerHeight - b.bottom;
      const above = b.top;
      const up = below < menuH + GAP + MARGIN && above > below;
      const top = up
        ? Math.max(MARGIN, b.top - GAP - menuH)
        : Math.min(window.innerHeight - menuH - MARGIN, b.bottom + GAP);
      const leftPx = Math.min(Math.max(MARGIN, b.right - menuW), window.innerWidth - menuW - MARGIN);
      setPos({ top, left: leftPx, up });
    };
    place();
    const raf = requestAnimationFrame(place);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (btnRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const blur = () => setOpen(false);
    document.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', esc);
    window.addEventListener('blur', blur);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', esc);
      window.removeEventListener('blur', blur);
    };
  }, [open]);

  const expired = left !== null && left <= 0;
  const urgent = left !== null && left > 0 && left < 5 * 60_000;

  const apply = async (minutes: number | null) => {
    if (busy) return;
    setBusy(true);
    // P57 P0-4 : OPTIMISTE d'abord — le label change TOUT DE SUITE (fini le
    // « gris puis plus rien »). Revert si le RPC échoue ou dépasse 12 s.
    const nextMode: ExpiryMode = minutes === null ? 'indefinite' : 'timed';
    const nextAt = new Date(Date.now() + (minutes ?? 52_560_000) * 60_000).toISOString();
    const prev = { mode, expiresAt };
    if (canConfigure) setOverride({ mode: nextMode, expiresAt: nextAt });
    let ok = await setRoomExpiry(roomId, minutes);
    if (!ok && roomCode) {
      const recovered = await recoverHostSecret(roomCode);
      if (recovered) ok = await setRoomExpiry(roomId, minutes);
    }
    setBusy(false);
    if (!ok) {
      setOverride(null); // revert : le label redevient l'ancienne durée
      console.warn(`[wp_set_expiry] échec final — revert vers ${prev.mode}/${prev.expiresAt}`);
      toast.error('Impossible de changer la durée — vérifie ta connexion puis réessaie.');
      return;
    }
    setOpen(false);
    onChanged?.(nextMode, nextAt);
    toast.success(
      minutes === null
        ? 'La salle ne ferme plus automatiquement'
        : `Salle active pendant ${EXPIRY_PRESETS.find((p) => p.minutes === minutes)?.label || `${minutes} min`}`,
    );
  };

  const menu =
    open && canConfigure
      ? createPortal(
          <div
            ref={menuRef}
            className={`wp-timer-menu wp-timer-portal ${pos?.up ? 'up' : ''}`}
            role="dialog"
            aria-label="Durée de la salle"
            style={{
              position: 'fixed',
              top: pos?.top ?? -9999,
              left: pos?.left ?? -9999,
              right: 'auto',
              bottom: 'auto',
              visibility: pos ? 'visible' : 'hidden',
            }}
          >
            <h4>Durée de la salle</h4>
            <p className="wp-timer-hint">
              Passé ce délai, plus personne ne peut rejoindre. « Indéfiniment » garde la salle ouverte
              jusqu'à ce que tu la supprimes.
            </p>
            <div className="wp-timer-grid">
              {EXPIRY_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  disabled={busy}
                  className={`wp-timer-opt ${p.minutes === null ? 'inf' : ''}`}
                  onClick={() => void apply(p.minutes)}
                >
                  {p.minutes === null ? <NfInfinity size={15} /> : null}
                  {p.label}
                </button>
              ))}
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <div className="wp-timer-wrap">
      <button
        ref={btnRef}
        type="button"
        className={`wp-timer ${expired ? 'expired' : ''} ${urgent ? 'urgent' : ''} ${canConfigure ? 'can' : ''}`}
        onClick={() => canConfigure && setOpen((v) => !v)}
        aria-expanded={canConfigure ? open : undefined}
        title={
          expired
            ? 'Cette salle est expirée'
            : left === null
              ? "Cette salle reste ouverte jusqu'à sa suppression"
              : 'Temps restant avant expiration'
        }
      >
        {left === null ? <NfInfinity size={14} /> : <NfTimer size={13} />}
        <span>{formatCountdown(left)}</span>
      </button>
      {menu}
    </div>
  );
}
