import { useState } from 'react';
import * as Flags from 'country-flag-icons/react/3x2';
import type { Channel } from '@/lib/api';

interface ChannelCardProps {
  channel: Channel;
  onClick: (channel: Channel) => void;
}

/** Drapeau aux dimensions exactes du Player : sm 24x16 r4, md 52x36 r9. */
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
  const dims = size === 'sm' ? 'h-4 w-6 rounded-[4px]' : 'h-9 w-[52px] rounded-[9px]';
  return (
    <span
      className={`inline-flex shrink-0 overflow-hidden ring-1 ring-black/40 ${dims} ${className}`}
      style={{ boxShadow: '0 2px 6px rgba(0,0,0,.45)' }}
    >
      <Flag title={code} className="h-full w-full" />
    </span>
  );
}

/**
 * Carte chaîne : carrée, logo centré, drapeau en coin (.lc .fg.s du Player),
 * pastille verte « direct » (.dot.alive), nom sur une ligne.
 */
export default function ChannelCard({ channel, onClick }: ChannelCardProps) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  return (
    <button type="button" onClick={() => onClick(channel)} className="block w-full text-left">
      <div className="channel-card">
        {channel.country_code && (
          <span className="absolute left-2 top-2">
            <CountryFlag code={channel.country_code} size="sm" />
          </span>
        )}
        <span className="absolute right-2.5 top-2.5">
          <span className="channel-live-dot" />
        </span>

        <div className="relative flex h-[58%] w-[58%] items-center justify-center">
          {!loaded && !failed && <div className="skeleton absolute inset-0" />}
          <img
            src={failed || !channel.logo ? '/placeholder.svg' : channel.logo}
            alt=""
            loading="lazy"
            decoding="async"
            className={`h-full w-full object-contain transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'}`}
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
          />
        </div>
      </div>
      <div className="media-card-info">
        <h4 className="media-card-title">{channel.name}</h4>
        {channel.category && <p className="media-card-meta">{channel.category}</p>}
      </div>
    </button>
  );
}
