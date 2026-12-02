import { useMemo } from 'react';
import PlayerBridge from '@/components/player/PlayerBridge';
import { updateWatchProgress } from '@/lib/api';

/**
 * Ancienne modale de lecture : conservée uniquement comme passerelle pour ne
 * pas casser les appels existants. Toute lecture passe désormais par le
 * Netfly Player séparé (PlayerBridge, iframe embed=player).
 */
interface StreamOption {
  url: string;
  player: string;
  version: string;
}

interface PlayerModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  streamingOptions: StreamOption[];
  initialPlayer?: number;
  trailerUrl?: string;
  trackingKey?: string;
  initialTimeSeconds?: number;
  durationSeconds?: number;
  onWatchParty?: () => void;
  /** Affichés à côté du lecteur en mode fenêtre. */
  description?: string;
  poster?: string;
  sub?: string;
  live?: boolean;
}

function normalize(url?: string): string {
  const t = (url ?? '').trim();
  if (!t) return '';
  const u = /^https?:\/\//i.test(t) ? t : `https://${t}`;
  try { const x = new URL(u); return x.protocol === 'http:' || x.protocol === 'https:' ? u : ''; } catch { return ''; }
}

export function filterPremiumPlayers(options: StreamOption[]): StreamOption[] {
  return options.filter((o) => !o.player.toLowerCase().includes('premium') && !!normalize(o.url));
}

export default function PlayerModal({ isOpen, onClose, title, streamingOptions, initialPlayer = 0, trailerUrl, trackingKey, initialTimeSeconds, onWatchParty, description, poster, sub, live }: PlayerModalProps) {
  const sources = useMemo(() => {
    const list = streamingOptions
      .map((o) => ({ url: normalize(o.url), label: [o.player, o.version].filter(Boolean).join(' · '), lang: o.version }))
      .filter((s) => !!s.url);
    // La source choisie par l'utilisateur passe en premier, les autres servent de repli.
    if (initialPlayer > 0 && initialPlayer < list.length) list.unshift(...list.splice(initialPlayer, 1));
    if (!list.length && trailerUrl) list.push({ url: normalize(trailerUrl), label: 'Bande-annonce', lang: '' });
    return list;
  }, [streamingOptions, initialPlayer, trailerUrl]);

  if (!isOpen) return null;
  return (
    <PlayerBridge
      sources={sources}
      title={title}
      sub={sub}
      description={description}
      poster={poster}
      kind={live ? 'live' : sources.length && sources[0].label === 'Bande-annonce' ? 'trailer' : 'movie'}
      startAt={Number(initialTimeSeconds) || 0}
      onClose={onClose}
      onWatchParty={onWatchParty}
      onProgress={(t, d) => { if (trackingKey && d && d > 0) updateWatchProgress(trackingKey, t, d); }}
    />
  );
}
