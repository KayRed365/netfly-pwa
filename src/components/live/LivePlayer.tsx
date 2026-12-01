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

export default function LivePlayer({ channel, onClose, onWatchParty }: Props) {
  const c = channel as Channel & {
    url?: string;
    stream_url?: string;
    streamUrl?: string;
    logo?: string;
    category?: string;
    group?: string;
    country_code?: string;
    country?: string;
    backup_urls?: string[];
  };

  const sources = useMemo<PlayerSource[]>(() => {
    const main = c.url || c.stream_url || c.streamUrl || '';
    const list: PlayerSource[] = [];
    if (main) list.push({ url: main, label: c.name || 'Direct', kind: 'auto' });
    for (const alt of c.backup_urls || []) {
      if (alt && alt !== main) list.push({ url: alt, label: `${c.name || 'Direct'} · secours`, kind: 'auto' });
    }
    return list;
  }, [c.url, c.stream_url, c.streamUrl, c.name, c.backup_urls]);

  const code = (c.country_code || c.country || '').toString().slice(0, 2).toUpperCase();

  return (
    <NetflyPlayer
      live
      title={c.name || 'Chaîne'}
      subtitle={c.category || c.group}
      logo={c.logo}
      badge={code ? <CountryFlag code={code} size="sm" /> : undefined}
      sources={sources}
      onClose={onClose}
      onWatchParty={onWatchParty}
    />
  );
}
