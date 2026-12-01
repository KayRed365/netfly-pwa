import { useMemo } from 'react';
import NetflyPlayer, { type PlayerSource } from '@/components/player/NetflyPlayer';
import { CountryFlag } from '@/components/ui/channel-card';
import type { Channel } from '@/lib/api';

/**
 * Live TV : simple adaptateur vers le Netfly Player (mode direct).
 * Toute la logique de lecture (hls.js, reprise sur coupure, diagnostic,
 * raccourcis, plein ecran) vit dans NetflyPlayer : un seul lecteur partout.
 */

interface Props {
  channel: Channel;
  onClose: () => void;
  onWatchParty?: () => void;
}

type LooseChannel = Channel & {
  player_url?: string;
  url?: string;
  stream_url?: string;
  logo?: string;
  category?: string;
  country_code?: string;
  backup_urls?: string[];
};

export function channelSources(channel: Channel): PlayerSource[] {
  const c = channel as LooseChannel;
  const main = c.player_url || c.stream_url || c.url || '';
  const list: PlayerSource[] = [];
  if (main) list.push({ url: main, label: c.name || 'Direct', kind: 'auto' });
  for (const alt of c.backup_urls || []) {
    if (alt && alt !== main) list.push({ url: alt, label: `${c.name || 'Direct'} · secours`, kind: 'auto' });
  }
  return list;
}

export default function LivePlayer({ channel, onClose, onWatchParty }: Props) {
  const c = channel as LooseChannel;
  const sources = useMemo(() => channelSources(channel), [channel]);
  const code = (c.country_code || '').toString().slice(0, 2).toUpperCase();

  return (
    <NetflyPlayer
      live
      title={c.name || 'Chaîne'}
      subtitle={c.category}
      logo={c.logo}
      badge={code ? <CountryFlag code={code} size="sm" /> : undefined}
      sources={sources}
      onClose={onClose}
      onWatchParty={onWatchParty}
    />
  );
}
