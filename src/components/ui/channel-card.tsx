import { useState } from 'react';
import type { Channel } from '@/lib/api';

interface ChannelCardProps {
  channel: Channel;
  onClick: (channel: Channel) => void;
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
      <div className="relative mb-4 h-20 w-20 overflow-hidden rounded-2xl bg-glass-hover p-2">
        {!imageLoaded && !imageError && (
          <div className="skeleton absolute inset-0" />
        )}
        <img
          src={imageError ? '/placeholder.svg' : channel.logo}
          alt={channel.name}
          className={`h-full w-full object-contain transition-transform duration-300 group-hover:scale-110 ${
            imageLoaded ? 'opacity-100' : 'opacity-0'
          }`}
          onLoad={() => setImageLoaded(true)}
          onError={() => setImageError(true)}
        />
      </div>

      {/* Live Badge */}
      <div className="live-badge mb-3">
        <span className="live-dot" />
        <span>LIVE</span>
      </div>

      {/* Info */}
      <h4 className="line-clamp-2 text-sm font-semibold">{channel.name}</h4>
      <p className="mt-1 text-xs text-muted-foreground">{channel.category}</p>
    </button>
  );
}
