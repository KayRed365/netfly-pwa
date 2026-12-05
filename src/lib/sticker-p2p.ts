import { createFileTransferManager, type FileTransferManager } from '@thebkht/rtc-file-transfer';
import { supabaseSignaling } from '@thebkht/rtc-file-transfer/adapters';
import { supabase } from '@/integrations/supabase/client';
import { fetchPack, getStickerFromCache, normaliseName, type RemoteSticker } from '@/lib/stickers-api';
import { hasAllBlobs, readBlob, writeBlob } from '@/lib/sticker-blobs';

/**
 * Partage pair-à-pair des packs de stickers dans une salle Watch Party.
 *
 * Signalisation : le canal Supabase Realtime de la salle, via l'adaptateur
 * supabaseSignaling (événement `rtc-file-transfer`). Un second événement
 * `sticker-need` annonce qu'un participant cherche un pack.
 *
 * Un pair qui a le pack ENTIER dans son cache Blob l'offre sous forme d'un
 * seul fichier `<pack>.nfpack` :
 *   [u32 BE longueur du manifeste][manifeste JSON][octets des fichiers…]
 * Le transfert (backpressure, découpage SCTP, SHA-256 par MiB, reprise) est
 * entièrement géré par @thebkht/rtc-file-transfer.
 */

const EXT = '.nfpack';
const PEER_WAIT_MS = 4000;

interface Manifest { name: string; items: (RemoteSticker & { size: number })[] }

type Session = {
  roomId: string;
  manager: FileTransferManager;
  channel: ReturnType<typeof supabase.channel>;
  detach: () => void;
  offered: Set<string>;
  waiting: Map<string, (items: RemoteSticker[] | null) => void>;
};

let session: Session | null = null;

async function buildBundle(name: string): Promise<File | null> {
  const items = await getStickerFromCache(name);
  if (!items?.length || !(await hasAllBlobs(items.map((i) => i.url)))) return null;
  const blobs: Blob[] = [];
  const man: Manifest = { name, items: [] };
  for (const it of items) {
    const b = await readBlob(it.url);
    if (!b) return null;
    blobs.push(b);
    man.items.push({ ...it, size: b.size });
  }
  const head = new TextEncoder().encode(JSON.stringify(man));
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, head.byteLength);
  return new File([len, head, ...blobs], name + EXT, { type: 'application/octet-stream' });
}

async function unpackBundle(blob: Blob): Promise<Manifest | null> {
  try {
    const buf = new Uint8Array(await blob.arrayBuffer());
    const hlen = new DataView(buf.buffer).getUint32(0);
    if (hlen <= 0 || hlen > 1_000_000) return null;
    const man = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + hlen))) as Manifest;
    let off = 4 + hlen;
    for (const it of man.items) {
      // Ne jamais faire confiance à un pair : URL Cloudinary attendue, tailles bornées.
      if (!/^https:\/\/res\.cloudinary\.com\//.test(it.url) || it.size < 0 || off + it.size > buf.length) return null;
      await writeBlob(it.url, new Blob([buf.subarray(off, off + it.size)]));
      off += it.size;
    }
    return man;
  } catch {
    return null;
  }
}

async function offerIfHeld(name: string) {
  const s = session;
  if (!s || s.offered.has(name)) return;
  const file = await buildBundle(name);
  if (!file || session !== s) return;
  s.offered.add(name);
  s.manager.offerFiles([file], { digest: true });
}

export function startStickerP2P(roomId: string, peerId: string): () => void {
  if (session?.roomId === roomId) return stopStickerP2P;
  stopStickerP2P();
  if (typeof RTCPeerConnection === 'undefined') return () => {};

  const channel = supabase.channel(`stickers-p2p-${roomId}`, { config: { broadcast: { self: false } } });
  const signaling = supabaseSignaling(channel as never, peerId);
  const waiting = new Map<string, (items: RemoteSticker[] | null) => void>();

  const manager = createFileTransferManager({
    peerId,
    sendSignal: signaling.sendSignal,
    onItemsChange: () => {},
    limits: { maxMemoryBytes: 60 * 1024 * 1024 },
    onNotice: (n) => {
      const pack = n.item.name?.endsWith(EXT) ? n.item.name.slice(0, -EXT.length) : null;
      if (!pack) return;
      if (n.type === 'incoming-offer' && n.item.direction === 'incoming' && waiting.has(pack)) {
        manager.request(n.item.id);
      } else if (n.type === 'received' && n.item.blob) {
        void unpackBundle(n.item.blob).then((man) => {
          const done = waiting.get(pack);
          if (man && done) { waiting.delete(pack); done(man.items); }
        });
      }
    },
  });

  channel.on('broadcast', { event: 'sticker-need' }, ({ payload }) => {
    const name = normaliseName(String((payload as { pack?: string })?.pack || ''));
    if (name) void offerIfHeld(name);
  });

  let detach = () => {};
  channel.subscribe((status) => {
    if (status === 'SUBSCRIBED' && session?.channel === channel) detach = signaling.connect(manager);
  });

  session = { roomId, manager, channel, detach: () => detach(), offered: new Set(), waiting };
  return stopStickerP2P;
}

export function stopStickerP2P() {
  const s = session;
  if (!s) return;
  session = null;
  s.waiting.forEach((done) => done(null));
  s.detach();
  s.manager.dispose();
  void supabase.removeChannel(s.channel);
}

/** Demande un pack aux pairs de la salle. null si personne ne l'a dans le délai. */
export function requestPackFromPeers(nameInput: string, waitMs = PEER_WAIT_MS): Promise<RemoteSticker[] | null> {
  const s = session;
  const name = normaliseName(nameInput);
  if (!s || !name) return Promise.resolve(null);
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => { if (s.waiting.get(name) === finish) s.waiting.delete(name); resolve(null); }, waitMs);
    const finish = (items: RemoteSticker[] | null) => { window.clearTimeout(timer); resolve(items); };
    s.waiting.set(name, finish);
    void s.channel.send({ type: 'broadcast', event: 'sticker-need', payload: { pack: name } });
  });
}

/** Cache local -> pairs de la salle -> API Render/Cloudinary. */
export async function getPackPreferPeers(name: string, force = false): Promise<{ items: RemoteSticker[]; via: 'cache' | 'p2p' | 'api' }> {
  if (!force) {
    const cached = await getStickerFromCache(name);
    if (cached?.length) { void offerIfHeld(normaliseName(name)); return { items: cached, via: 'cache' }; }
  }
  const peer = await requestPackFromPeers(name);
  if (peer?.length) return { items: peer, via: 'p2p' };
  return { items: await fetchPack(name, 20000, force), via: 'api' };
}
