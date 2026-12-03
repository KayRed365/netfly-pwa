import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';

interface OverlayLine {
  id: string;
  name: string;
  text: string;
  system: boolean;
  gone: boolean;
}

const LIFETIME_MS = 8000;
const MAX_LINES = 6;

function describe(row: { message_type: string; content: string | null; caption?: string | null }): string {
  if (row.message_type === 'sticker') return '[sticker]';
  if (row.message_type === 'image') return row.caption ? `[image] ${row.caption}` : '[image]';
  return row.content || '';
}

/**
 * Chat en surimpression sur le lecteur (mode « Twitch »).
 * N'écoute que les nouveaux messages : rien n'est rechargé à l'ouverture,
 * chaque ligne s'efface après 8 s, au plus 6 lignes affichées.
 */
export default function OverlayChat({ roomId }: { roomId: string }) {
  const [lines, setLines] = useState<OverlayLine[]>([]);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    const ch = supabase
      .channel(`overlay-${roomId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'watch_room_messages', filter: `room_id=eq.${roomId}` },
        ({ new: row }) => {
          const r = row as { id: string; participant_name: string; message_type: string; content: string | null; caption?: string | null };
          const line: OverlayLine = { id: r.id, name: r.participant_name, text: describe(r), system: r.message_type === 'system', gone: false };
          if (!line.text) return;
          setLines((prev) => [...prev.filter((l) => l.id !== line.id), line].slice(-MAX_LINES));
          timers.current.push(
            window.setTimeout(() => setLines((prev) => prev.map((l) => (l.id === line.id ? { ...l, gone: true } : l))), LIFETIME_MS),
            window.setTimeout(() => setLines((prev) => prev.filter((l) => l.id !== line.id)), LIFETIME_MS + 500),
          );
        }
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
      timers.current.forEach((t) => window.clearTimeout(t));
      timers.current = [];
    };
  }, [roomId]);

  if (!lines.length) return null;
  return (
    <ul className="wp-overlay-chat" aria-live="polite">
      {lines.map((l) => (
        <li key={l.id} className={`${l.system ? 'sys' : ''} ${l.gone ? 'gone' : ''}`}>
          {l.system ? l.text : <><b>{l.name}</b> : {l.text}</>}
        </li>
      ))}
    </ul>
  );
}
