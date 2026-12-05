/**
 * Icônes SVG Netfly.
 *
 * Remplacent les emojis utilisés jusqu'ici pour les actions et les messages
 * système (▶ ⏸ ⏩ 🎬 🤝 🔒…). Tracées à la main sur une grille 24×24,
 * stroke 1.8, `currentColor` : elles héritent de la couleur du texte et
 * suivent donc la charte (or #d2ae6d / #f0d28f sur fond #070707).
 */

export interface NfIconProps {
  size?: number;
  className?: string;
  strokeWidth?: number;
}

function base(size: number, className?: string) {
  return {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    xmlns: 'http://www.w3.org/2000/svg',
    className,
    'aria-hidden': true as const,
    focusable: 'false' as const,
  };
}

/** Lecture : triangle plein, coins légèrement arrondis. */
export function NfPlay({ size = 16, className, strokeWidth = 1.8 }: NfIconProps) {
  return (
    <svg {...base(size, className)}>
      <path
        d="M8.4 5.6a1 1 0 0 1 1.52-.85l7.1 4.4a1 1 0 0 1 0 1.7l-7.1 4.4a1 1 0 0 1-1.52-.85V5.6Z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinejoin="round"
        transform="translate(0 2)"
      />
    </svg>
  );
}

/** Pause : deux barres verticales arrondies. */
export function NfPause({ size = 16, className }: NfIconProps) {
  return (
    <svg {...base(size, className)}>
      <rect x="7" y="5" width="3.4" height="14" rx="1.6" fill="currentColor" />
      <rect x="13.6" y="5" width="3.4" height="14" rx="1.6" fill="currentColor" />
    </svg>
  );
}

/** Avance : double chevron vers la droite. */
export function NfForward({ size = 16, className, strokeWidth = 1.8 }: NfIconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M4 6.5 10.5 12 4 17.5" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 6.5 18.5 12 12 17.5" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Recul : double chevron vers la gauche. */
export function NfRewind({ size = 16, className, strokeWidth = 1.8 }: NfIconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M20 6.5 13.5 12 20 17.5" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 6.5 5.5 12 12 17.5" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Clap de cinéma : changement de contenu. */
export function NfClap({ size = 16, className, strokeWidth = 1.8 }: NfIconProps) {
  return (
    <svg {...base(size, className)}>
      <rect x="3" y="9.5" width="18" height="10.5" rx="2.2" stroke="currentColor" strokeWidth={strokeWidth} />
      <path d="M3.4 9.5 5.6 4.6l17 1.6-1 3.3" stroke="currentColor" strokeWidth={strokeWidth} strokeLinejoin="round" />
      <path d="m9.4 5.1-1.6 4.3M14.6 5.6l-1.6 4" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" />
    </svg>
  );
}

/** Contrôle partagé : deux arcs qui se rejoignent. */
export function NfShared({ size = 16, className, strokeWidth = 1.8 }: NfIconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M9 7.5a3.5 3.5 0 1 0-3.4 4.4" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" />
      <path d="M15 16.5a3.5 3.5 0 1 0 3.4-4.4" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" />
      <path d="M8.2 15.6 15.8 8.4" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" />
    </svg>
  );
}

/** Verrou fermé : contrôle réservé à l'hôte. */
export function NfLock({ size = 16, className, strokeWidth = 1.8 }: NfIconProps) {
  return (
    <svg {...base(size, className)}>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2.4" stroke="currentColor" strokeWidth={strokeWidth} />
      <path d="M8.3 10.5V7.8a3.7 3.7 0 0 1 7.4 0v2.7" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" />
      <circle cx="12" cy="15.2" r="1.4" fill="currentColor" />
    </svg>
  );
}

/** Minuteur : expiration de salle. */
export function NfTimer({ size = 16, className, strokeWidth = 1.8 }: NfIconProps) {
  return (
    <svg {...base(size, className)}>
      <circle cx="12" cy="13" r="8" stroke="currentColor" strokeWidth={strokeWidth} />
      <path d="M12 8.8V13l2.8 1.9" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M9.4 2.6h5.2" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" />
    </svg>
  );
}

/** Infini : salle sans expiration. Deux boucles symétriques croisées au centre (12,12). */
export function NfInfinity({ size = 16, className, strokeWidth = 1.8 }: NfIconProps) {
  return (
    <svg {...base(size, className)}>
      <path
        d="M12 12c-1.7-2.3-3.3-3.7-5.2-3.7a3.7 3.7 0 0 0 0 7.4c1.9 0 3.5-1.4 5.2-3.7Zm0 0c1.7 2.3 3.3 3.7 5.2 3.7a3.7 3.7 0 0 0 0-7.4c-1.9 0-3.5 1.4-5.2 3.7Z"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Passer le générique : chevron + barre. */
export function NfSkip({ size = 16, className, strokeWidth = 1.8 }: NfIconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M5 6.4 13 12l-8 5.6V6.4Z" fill="currentColor" stroke="currentColor" strokeWidth={strokeWidth} strokeLinejoin="round" />
      <path d="M17.8 6v12" stroke="currentColor" strokeWidth={strokeWidth + 0.4} strokeLinecap="round" />
    </svg>
  );
}

/** Prochain épisode : flèche + liste. */
export function NfNextEpisode({ size = 16, className, strokeWidth = 1.8 }: NfIconProps) {
  return (
    <svg {...base(size, className)}>
      <rect x="3" y="5.5" width="11" height="13" rx="2.2" stroke="currentColor" strokeWidth={strokeWidth} />
      <path d="M17 9.2 20.6 12 17 14.8" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M7.4 9.6 10.6 12l-3.2 2.4V9.6Z" fill="currentColor" />
    </svg>
  );
}

/** Re-synchroniser : flèches circulaires. */
export function NfResync({ size = 16, className, strokeWidth = 1.8 }: NfIconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M20 12a8 8 0 1 1-2.6-5.9" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" />
      <path d="M20.4 3.6v4.2h-4.2" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Mapping nom → composant, pour rendre un message système à partir d'une clé. */
export const NF_ICONS = {
  play: NfPlay,
  pause: NfPause,
  forward: NfForward,
  rewind: NfRewind,
  clap: NfClap,
  shared: NfShared,
  lock: NfLock,
  timer: NfTimer,
  infinity: NfInfinity,
  skip: NfSkip,
  next: NfNextEpisode,
  resync: NfResync,
} as const;

export type NfIconName = keyof typeof NF_ICONS;

/** Rend l'icône correspondant à une clé, ou rien si la clé est inconnue. */
export function NfIcon({ name, size = 14, className }: { name: string; size?: number; className?: string }) {
  const Cmp = NF_ICONS[name as NfIconName];
  if (!Cmp) return null;
  return <Cmp size={size} className={className} />;
}
