import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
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
  mode: ExpiryMode | undefined;
  expiresAt: string | undefined;
  /** Seul l'hôte peut changer la durée. */
  canConfigure: boolean;
  onChanged?: (mode: ExpiryMode, expiresAt: string) => void;
}

/**
 * Compte à rebours en direct de la salle + réglage de la durée.
 *
 * Tic à la seconde sous l'heure, à la minute au-delà : pas de timer inutile
 * qui tourne à 1 Hz pendant 7 jours. Quand la salle n'expire pas, la pastille
 * affiche simplement l'icône « infini ».
 */
export default function RoomTimer({ roomId, mode, expiresAt, canConfigure, onChanged }: RoomTimerProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const boxRef = useRef<HTMLDivElement>(null);

  const left = useMemo(() => {
    void now; // relance le calcul à chaque tic
    return msRemaining(mode, expiresAt);
  }, [mode, expiresAt, now]);

  useEffect(() => {
    if (left === null) return;
    const every = left > 3600_000 ? 30_000 : 1000;
    const id = window.setInterval(() => setNow(Date.now()), every);
    return () => window.clearInterval(id);
  }, [left]);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  const expired = left !== null && left <= 0;
  const urgent = left !== null && left > 0 && left < 5 * 60_000;

  const apply = async (minutes: number | null) => {
    if (busy) return;
    setBusy(true);
    const ok = await setRoomExpiry(roomId, minutes);
    setBusy(false);
    if (!ok) {
      toast.error('Durée non modifiée');
      return;
    }
    setOpen(false);
    const nextMode: ExpiryMode = minutes === null ? 'indefinite' : 'timed';
    const nextAt = new Date(Date.now() + (minutes ?? 52_560_000) * 60_000).toISOString();
    onChanged?.(nextMode, nextAt);
    toast.success(minutes === null ? 'La salle ne ferme plus automatiquement' : `Salle active pendant ${EXPIRY_PRESETS.find((p) => p.minutes === minutes)?.label || `${minutes} min`}`);
  };

  return (
    <div className="wp-timer-wrap" ref={boxRef}>
      <button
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
        {left === null ? <NfInfinity size={13} /> : <NfTimer size={13} />}
        <span>{formatCountdown(left)}</span>
      </button>

      {open && canConfigure && (
        <div className="wp-timer-menu" role="dialog" aria-label="Durée de la salle">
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
                {p.minutes === null ? <NfInfinity size={13} /> : null}
                {p.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
