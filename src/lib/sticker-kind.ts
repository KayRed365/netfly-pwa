/**
 * Decides how a sticker URL should be rendered, from its original extension.
 * A blob: URL has no extension, so the decision must be made on the source URL
 * before caching, which is why this lives in its own module and is unit-tested.
 *
 *  - 'tgs'   -> animated Telegram sticker (gzipped Lottie JSON)
 *  - 'video' -> .webm, played muted in a loop
 *  - 'image' -> .webp / .png / anything else, plain <img>
 */
export type StickerKind = 'tgs' | 'video' | 'image';

export function stickerKind(src: string): StickerKind {
  if (/\.tgs(\?|$)/i.test(src)) return 'tgs';
  if (/\.webm(\?|$)/i.test(src)) return 'video';
  return 'image';
}
