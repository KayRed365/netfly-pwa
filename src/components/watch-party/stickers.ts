/**
 * Stickers animés de la Watch Party.
 *
 * L'ancien sélecteur appelait une fonction "telegram-stickers" hébergée dans
 * l'ancienne base Supabase, qui a été supprimée : la fonction n'existe plus.
 * En attendant de la redéployer, on utilise les emojis animés Noto de Google,
 * servis directement par leur CDN (aucun octet ne passe par nos serveurs).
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

/** Id stocké en base : "noto:<code>". Les anciens ids Telegram restent lisibles s'ils sont des URL. */
export function stickerSrc(stickerId?: string | null): string | null {
  if (!stickerId) return null;
  if (stickerId.startsWith('noto:')) return stickerUrl(stickerId.slice(5));
  if (/^https?:\/\//.test(stickerId)) return stickerId;
  return null;
}
