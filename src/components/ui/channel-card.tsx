import { useState } from 'react';
import * as Flags from 'country-flag-icons/react/3x2';
import type { Channel } from '@/lib/api';

interface ChannelCardProps {
  channel: Channel;
  onClick: (channel: Channel) => void;
}

// Drapeau pays (comme flag()/NETFLY_FLAGS sur le Netfly Player) : lookup
// dynamique par code ISO sur le set SVG de country-flag-icons.
function CountryFlag({ code }: { code?: string | null }) {
  if (!code) return null;
  const Flag = (Flags as Record<string, React.ComponentType<{ className?: string; title?: string }>>)[
    code.toUpperCase()
  ];
  if (!Flag) return null;
  return <Flag title={code} className="h-3 w-4 shrink-0 rounded-[2px] object-cover" />;
}

export default function ChannelCard({ channel, onClick }: ChannelCardProps) {
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageError, setImageError] = useState(false);

  return (
    <button
      onClick={() => onClick(channel)}
      className="channel-card group w-full"
    >
      {/* Logo */}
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
      </div>

      {/* Statut live — pastille verte qui brille, comme .dot.alive sur le Netfly Player */}
      <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
        <span className="channel-live-dot" />
        <span>Live</span>
      </div>

      {/* Info */}
      <h4 className="line-clamp-2 text-sm font-semibold">{channel.name}</h4>
      <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
        <CountryFlag code={channel.country_code} />
        <span className="truncate">{channel.category}</span>
      </div>
    </button>
  );
}
