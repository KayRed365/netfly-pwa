import { supabase } from '@/integrations/supabase/client';
import { fetchPack, getStickerFromCache, normaliseName, type RemoteSticker } from '@/lib/stickers-api';
import { hasAllBlobs, readBlob, writeBlob } from '@/lib/sticker-blobs';

/**
 * Partage pair-à-pair des packs de stickers dans une salle Watch Party.
 *
 * @thebkht/rtc-file-transfer est chargé depuis le CDN à l'exécution, pour la
 * même raison que tlottie : `npm ci` refuserait un package.json dont le
 * lockfile n'a pas été régénéré, et ce module n'est utile qu'en salle.
 *
 * Signalisation : le canal Supabase Realtime de la salle, via l'adaptateur
 * supabaseSignaling fourni par la bibliothèque (événement `rtc-file-transfer`).
 * Un second événement `sticker-need` annonce qu'un participant cherche un pack.
 *
 * Un pair qui a le pack ENTIER dans son cache Blob l'offre sous forme d'un
 * seul fichier `<pack>.nfpack` :
 *   [u32 BE longueur du manifeste][manifeste JSON][octets des fichiers…]
 * Backpressure, découpage à la taille SCTP négociée, détection de blocage et
 * SHA-256 par MiB sont gérés par la bibliothèque.
 */

const RTC_VERSION = '1.3.0';
const RTC_BASE = `https://esm.sh/@thebkht/rtc-file-transfer@${RTC_VERSION}`;
const EXT = '.nfpack';
const PEER_WAIT_MS = 4000;

interface Manifest { name: string; items: (RemoteSticker & { size: number })[] }

interface TransferItem {
  id: string;
  name?: string;
  direction: 'incoming' | 'outgoing';
  blob?: Blob;
}
interface Notice { type: 'incoming-offer' | 'received' | 'failed'; item: TransferItem }
interface Manager {
  offerFiles: (files: File[], options?: { digest?: boolean }) => unknown;
  request: (id: string) => unknown;
  handleSignal: (peerId: string, signal: unknown) => unknown;
  announce: () => unknown;
  dispose: () => unknown;
}
interface RtcModule {
  createFileTransferManager: (options: Record<string, unknown>) => Manager;
}
interface AdaptersModule {
  supabaseSignaling: (channel: unknown, peerId: string) => {
    sendSignal: (payload: unknown, to?: string) => boolean;
    connect: (manager: Pick<Manager, 'handleSignal' | 'announce'>) => () => void;
  };
}

type Session = {
  roomId: string;
  manager: Manager | null;
  channel: ReturnType<typeof supabase.channel>;
  detach: () => void;
  offered: Set<string>;
  waiting: Map<string, (items: RemoteSticker[] | null) => void>;
  dead: boolean;
};

let session: Session | null = null;

/* ---------- Emballage / déballage ---------- */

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
    if (buf.length < 8) return null;
    const hlen = new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getUint32(0);
    if (hlen <= 0 || hlen > 1_000_000 || 4 + hlen > buf.length) return null;
    const man = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + hlen))) as Manifest;
    if (!Array.isArray(man?.items)) return null;
    let off = 4 + hlen;
    for (const it of man.items) {
      // Ne jamais faire confiance à un pair : URL Cloudinary attendue, tailles bornées.
      if (!/^https:\/\/res\.cloudinary\.com\//.test(it.url)) return null;
      if (!(it.size >= 0) || off + it.size > buf.length) return null;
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
  if (!s || s.dead || !s.manager || s.offered.has(name)) return;
  const file = await buildBundle(name);
  if (!file || session !== s || s.dead || !s.manager) return;
  s.offered.add(name);
  try { s.manager.offerFiles([file], { digest: true }); } catch { /* pair indisponible */ }
}

/* ---------- Cycle de vie ---------- */

export function startStickerP2P(roomId: string, peerId: string): () => void {
  if (session?.roomId === roomId) return stopStickerP2P;
  stopStickerP2P();
  if (typeof RTCPeerConnection === 'undefined') return () => {};

  const channel = supabase.channel(`stickers-p2p-${roomId}`, { config: { broadcast: { self: false } } });
  const waiting = new Map<string, (items: RemoteSticker[] | null) => void>();
  const s: Session = { roomId, manager: null, channel, detach: () => {}, offered: new Set(), waiting, dead: false };
  session = s;

  channel.on('broadcast', { event: 'sticker-need' }, ({ payload }) => {
    const name = normaliseName(String((payload as { pack?: string })?.pack || ''));
    if (name) void offerIfHeld(name);
  });

  void (async () => {
    try {
      const [core, adapters] = await Promise.all([
        import(/* @vite-ignore */ RTC_BASE) as Promise<RtcModule>,
        import(/* @vite-ignore */ `${RTC_BASE}/adapters`) as Promise<AdaptersModule>,
      ]);
      if (s.dead) return;
      const signaling = adapters.supabaseSignaling(channel, peerId);
      const manager = core.createFileTransferManager({
        peerId,
        sendSignal: signaling.sendSignal,
        onItemsChange: () => {},
        limits: { maxMemoryBytes: 60 * 1024 * 1024 },
        onNotice: (n: Notice) => {
          const file = n.item?.name || '';
          const pack = file.endsWith(EXT) ? file.slice(0, -EXT.length) : '';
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
      if (s.dead) { manager.dispose(); return; }
      s.manager = manager;
      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED' && session === s && !s.dead) {
          const off = signaling.connect(manager);
          s.detach = off;
        }
      });
    } catch {
      // CDN injoignable ou WebRTC refusé : on reste sur l'API, sans P2P.
      s.manager = null;
    }
  })();

  return stopStickerP2P;
}

export function stopStickerP2P() {
  const s = session;
  if (!s) return;
  session = null;
  s.dead = true;
  s.waiting.forEach((done) => done(null));
  s.waiting.clear();
  try { s.detach(); } catch { /* déjà détaché */ }
  try { s.manager?.dispose(); } catch { /* déjà libéré */ }
  void supabase.removeChannel(s.channel);
}

/** Demande un pack aux pairs de la salle. null si personne ne l'a dans le délai. */
export function requestPackFromPeers(nameInput: string, waitMs = PEER_WAIT_MS): Promise<RemoteSticker[] | null> {
  const s = session;
  const name = normaliseName(nameInput);
  if (!s || s.dead || !name) return Promise.resolve(null);
  return new Promise((resolve) => {
    const finish = (items: RemoteSticker[] | null) => { window.clearTimeout(timer); resolve(items); };
    const timer = window.setTimeout(() => {
      if (s.waiting.get(name) === finish) s.waiting.delete(name);
      resolve(null);
    }, waitMs);
    s.waiting.set(name, finish);
    void s.channel.send({ type: 'broadcast', event: 'sticker-need', payload: { pack: name } });
  });
}

/** Cache local -> pairs de la salle -> API Render/Cloudinary. */
export async function getPackPreferPeers(
  name: string,
  force = false
): Promise<{ items: RemoteSticker[]; via: 'cache' | 'p2p' | 'api' }> {
  if (!force) {
    const cached = await getStickerFromCache(name);
    if (cached?.length) {
      void offerIfHeld(normaliseName(name));
      return { items: cached, via: 'cache' };
    }
  }
  const peer = await requestPackFromPeers(name);
  if (peer?.length) return { items: peer, via: 'p2p' };
  return { items: await fetchPack(name, 20000, force), via: 'api' };
}
