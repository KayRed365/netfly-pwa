/**
 * Stickers animés de la Watch Party.
 *
 * Deux sources complémentaires :
 *  1. Packs Noto (Google) servis par le CDN gstatic : instantanés, toujours
 *     disponibles, aucun octet ne passe par nos serveurs. Ils servent de
 *     secours et de contenu par défaut.
 *  2. Packs Telegram via telegram-sticker-api.onrender.com (voir
 *     src/lib/stickers-api.ts), chargés à la demande quand l'utilisateur ouvre
 *     l'onglet du pack. Si le service dort ou échoue, les packs Noto restent.
 *
 * Un sticker est identifié en base par `sticker_id` :
 *   - "noto:<code>"  → emoji animé Noto
 *   - une URL http(s) → sticker Telegram (Cloudinary), webp ou webm
 * stickerSrc() résout l'id en URL affichable par <StickerImage>.
 */
export interface StickerPackDef {
  id: string;
  label: string;
  codes: string[];
}

export const STICKER_PACKS: StickerPackDef[] = [
  {
    id: 'react',
    label: 'Réactions',
    codes: ['1f602', '1f923', '1f62d', '1f631', '1f633', '1f914', '1f644', '1f60d', '1f970', '1f618', '1f621', '1f92f', '1f480', '1f47b', '1f60e', '1f973'],
  },
  {
    id: 'cine',
    label: 'Ciné',
    codes: ['1f37f', '1f525', '1f4af', '1f44f', '1f64c', '1f440', '2764_fe0f', '1f494', '1f389', '1f4a5', '1f62e_200d_1f4a8', '1f92e', '1f634', '1f971', '1f480', '1f47d'],
  },
];

export function stickerUrl(code: string): string {
  return `https://fonts.gstatic.com/s/e/notoemoji/latest/${code}/512.webp`;
}

/** Résout un sticker_id stocké en base vers une URL affichable, ou null. */
export function stickerSrc(stickerId?: string | null): string | null {
  if (!stickerId) return null;
  if (stickerId.startsWith('noto:')) return stickerUrl(stickerId.slice(5));
  if (/^https?:\/\//.test(stickerId)) return stickerId;
  return null;
}
