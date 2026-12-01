import { useMemo } from 'react';
import PlayerBridge from '@/components/player/PlayerBridge';
import type { Channel } from '@/lib/api';

/**
 * Live TV : lecture via le Netfly Player séparé (mode embed=player, kind=live).
 * Le Player affiche la pastille DIRECT et gère hls.js, la reprise et les erreurs.
 */
interface Props {
  channel: Channel;
  onClose: () => void;
  onWatchParty?: () => void;
}

export default function LivePlayer({ channel, onClose, onWatchParty }: Props) {
  const sources = useMemo(() => {
    const raw = (channel.player_url || channel.url || '').trim();
    return raw ? [{ url: raw, label: channel.name }] : [];
  }, [channel.player_url, channel.url, channel.name]);

  return (
    <PlayerBridge
      sources={sources}
      title={channel.name}
      sub={channel.category || 'Direct'}
      kind="live"
      onClose={onClose}
      onWatchParty={onWatchParty}
    />
  );
}
