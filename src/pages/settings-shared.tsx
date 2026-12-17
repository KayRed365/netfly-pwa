/**
 * PHASE 2.1 — briques partagées des pages de réglages (Row, Toggle).
 * Extraites de l'ancien Settings.tsx monolithique.
 */
import type { ReactNode } from 'react';

export function Row({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="pf-row">
      <div className="pf-row-text">
        <p>{title}</p>
        {hint && <span>{hint}</span>}
      </div>
      {children}
    </div>
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      className={`pf-switch ${on ? 'on' : ''}`}
      aria-pressed={on}
      aria-label={label}
      onClick={() => onChange(!on)}
    />
  );
}
