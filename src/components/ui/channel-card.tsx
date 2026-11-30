import { useState } from 'react';
import * as Flags from 'country-flag-icons/react/3x2';
import type { Channel } from '@/lib/api';

interface ChannelCardProps {
  channel: Channel;
  onClick: (channel: Channel) => void;
}

// Drapeau pays (comme flag()/NETFLY_FLAGS sur le Netfly Player) : lookup
// dynamique par code ISO sur le set SVG de country-flag-icons.
export function CountryFlag({
  code,
  size = 'sm',
  className = '',
}: {
  code?: string | null;
  size?: 'sm' | 'md';
  className?: string;
}) {
  if (!code) return null;
  const Flag = (Flags as Record<string, React.ComponentType<{ className?: string; title?: string }>>)[
    code.toUpperCase()
  ];
  if (!Flag) return null;
  // Tailles/rayons exacts du Netfly Player : .fg.s (24x16, radius 4px) et .fg (52x36, radius 9px)
  const dims = size === 'sm' ? 'h-4 w-6 rounded-[4px]' : 'h-9 w-[52px] rounded-[9px]';
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden border border-white/10 bg-[#1a1a1a] ${dims} ${className}`}
    >
      <Flag title={code} className="h-full w-full object-cover" />
    </span>
  );
}

export default function ChannelCard({ channel, onClick }: ChannelCardProps) {
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageError, setImageError] = useState(false);

  return (
    <button
      onClick={() => onClick(channel)}
      className="channel-card group w-full"
    >
      {/* Logo + drapeau en badge dans le coin, comme .lc .fg.s sur le Player */}
      <div className="relative mb-3 h-20 w-20 overflow-hidden rounded-2xl bg-glass-hover p-2">
        {!imageLoaded && !imageError && (
          <div className="skeleton absolute inset-0" />
        )}
        <img
          src={imageError || !channel.logo ? '/placeholder.svg' : channel.logo}
          alt={channel.name}
          loading="lazy"
          className={`h-full w-full object-contain transition-transform duration-300 group-hover:scale-110 ${
            imageLoaded ? 'opacity-100' : 'opacity-0'
          }`}
          onLoad={() => setImageLoaded(true)}
          onError={() => setImageError(true)}
        />
        {channel.country_code && (
          <div className="absolute right-1 top-1">
            <CountryFlag code={channel.country_code} size="sm" />
          </div>
        )}
      </div>

      {/* Statut live — pastille verte qui brille, comme .dot.alive sur le Netfly Player */}
      <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
        <span className="channel-live-dot" />
        <span>Live</span>
      </div>

      {/* Info */}
      <h4 className="line-clamp-2 text-sm font-semibold">{channel.name}</h4>
      <p className="mt-1 truncate text-xs text-muted-foreground">{channel.category}</p>
    </button>
  );
}
