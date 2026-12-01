import { useId } from 'react';

/**
 * Flamme Netfly, dessinee pour le theme : degrade or clair -> or -> rouge
 * braise, coeur lumineux, et un leger vacillement anime (desactive si
 * l'utilisateur prefere reduire les animations).
 *
 * Utilisee sur les mots-cles « ultra chauds ».
 */
export default function FlameIcon({
  className = 'h-4 w-4',
  animated = true,
}: {
  className?: string;
  animated?: boolean;
}) {
  const id = useId().replace(/:/g, '');
  return (
    <svg
      viewBox="0 0 24 24"
      className={`${className} ${animated ? 'nf-flame' : ''}`}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={`fo-${id}`} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor="#e5231f" />
          <stop offset="45%" stopColor="#d2ae6d" />
          <stop offset="100%" stopColor="#f0d28f" />
        </linearGradient>
        <radialGradient id={`fi-${id}`} cx="50%" cy="72%" r="50%">
          <stop offset="0%" stopColor="#fff6dc" />
          <stop offset="60%" stopColor="#f0d28f" />
          <stop offset="100%" stopColor="#d2ae6d" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path
        fill={`url(#fo-${id})`}
        d="M12.2 1.6c.5 2.9-.6 4.6-2 6.3C8.6 9.8 6.6 11.9 6.6 15.1c0 3.6 2.6 6.4 5.6 6.4s5.7-2.6 5.7-6.3c0-2.2-.9-3.9-1.9-5.1-.2 1.4-.9 2.5-2.1 3 .5-3.9-.4-8.6-1.7-11.5Z"
      />
      <path
        fill={`url(#fi-${id})`}
        d="M12.1 12.1c.2 1.4-.4 2.2-1.1 3-.6.7-1.2 1.4-1.2 2.6 0 1.6 1.1 2.7 2.4 2.7s2.4-1.1 2.4-2.7c0-1.8-1.1-3.4-2.5-5.6Z"
      />
    </svg>
  );
}
