import { useEffect, useState } from 'react';
import { Delete, X } from 'lucide-react';

/**
 * Saisie d'un PIN a 4 chiffres : pave tactile + clavier physique.
 * Le code est valide des le 4e chiffre ; en cas d'erreur les points vibrent.
 */
export default function PinPad({
  title,
  subtitle,
  error,
  busy,
  onSubmit,
  onCancel,
}: {
  title: string;
  subtitle?: string;
  error?: string;
  busy?: boolean;
  onSubmit: (pin: string) => void;
  onCancel?: () => void;
}) {
  const [pin, setPin] = useState('');

  // Un nouveau message d'erreur efface la saisie.
  useEffect(() => {
    if (error) setPin('');
  }, [error]);

  useEffect(() => {
    if (pin.length === 4 && !busy) {
      const t = setTimeout(() => onSubmit(pin), 90);
      return () => clearTimeout(t);
    }
  }, [pin, busy, onSubmit]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (busy) return;
      if (/^[0-9]$/.test(e.key)) setPin((p) => (p.length < 4 ? p + e.key : p));
      else if (e.key === 'Backspace') setPin((p) => p.slice(0, -1));
      else if (e.key === 'Escape' && onCancel) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);

  const push = (d: string) => !busy && setPin((p) => (p.length < 4 ? p + d : p));

  return (
    <div>
      <p className="pf-title">{title}</p>
      {subtitle && <p className="pf-sub">{subtitle}</p>}

      <div className="pin-dots">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={`pin-dot ${i < pin.length ? 'on' : ''} ${error ? 'err' : ''}`} />
        ))}
      </div>

      <div className="pin-pad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
          <button key={d} type="button" className="pin-key" onClick={() => push(d)} disabled={busy}>
            {d}
          </button>
        ))}
        <button type="button" className="pin-key ghost" onClick={onCancel} disabled={!onCancel || busy} aria-label="Annuler">
          <X className="mx-auto h-4 w-4" strokeWidth={1.75} />
        </button>
        <button type="button" className="pin-key" onClick={() => push('0')} disabled={busy}>
          0
        </button>
        <button
          type="button"
          className="pin-key ghost"
          onClick={() => setPin((p) => p.slice(0, -1))}
          disabled={busy || !pin}
          aria-label="Effacer"
        >
          <Delete className="mx-auto h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>

      <p className="pin-err">{error || ''}</p>
    </div>
  );
}
