import { useId } from 'react';

/**
 * Flamme Netfly : SVG maison, dégradé or du Player.
 * Chaque instance a son propre identifiant de dégradé : avec un id fixe répété
 * 5 fois sur la page, le navigateur pouvait perdre le dégradé lors d'un nouveau
 * rendu, d'où le clignotement de luminosité sur les pilules les plus chaudes.
 */
export default function FlameIcon({ className = '' }: { className?: string }) {
  const gid = `nf-flame-${useId().replace(/:/g, '')}`;
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gid} x1="0" y1="1" x2="1" y2="0">
          <stop offset="0%" stopColor="#8f6b2a" />
          <stop offset="45%" stopColor="#f0d28f" />
          <stop offset="70%" stopColor="#b98c3e" />
          <stop offset="100%" stopColor="#e6c47e" />
        </linearGradient>
      </defs>
      <path
        fill={`url(#${gid})`}
        d="M13.1 1.8c.3 2.5-.5 4.3-2 5.9-1.4 1.5-2.4 2.7-2.4 4.3 0 .7.2 1.3.5 1.8-1-.4-1.7-1.2-2.1-2.3-1.3 1.4-2.1 3.1-2.1 5 0 3.9 3.2 7 7 7s7-3.1 7-7c0-3.2-1.2-5.6-2.9-7.6-1.6-2-2.8-4.3-3-7.1Z"
        opacity=".95"
      />
      <path
        fill="#070707"
        opacity=".35"
        d="M12 13.1c.9 1 1.4 1.9 1.4 2.9a2.5 2.5 0 0 1-5 0c0-1 .5-1.9 1.4-2.9.5-.6.9-1.2 1.1-1.9.2.7.6 1.3 1.1 1.9Z"
      />
    </svg>
  );
}
