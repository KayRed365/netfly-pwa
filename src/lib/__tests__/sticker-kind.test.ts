import { describe, it, expect } from 'vitest';
import { stickerKind } from '@/lib/sticker-kind';

describe('stickerKind', () => {
  it('routes .tgs to the animated renderer', () => {
    expect(stickerKind('https://cdn/x/AnimatedEmojies/1.tgs')).toBe('tgs');
    expect(stickerKind('pack/sticker.tgs?v=2')).toBe('tgs');
  });

  it('routes .webm to video', () => {
    expect(stickerKind('https://cdn/x/pack/3.webm')).toBe('video');
    expect(stickerKind('a.webm?token=abc')).toBe('video');
  });

  it('routes .webp and everything else to image', () => {
    expect(stickerKind('https://cdn/x/pack/2.webp')).toBe('image');
    expect(stickerKind('https://cdn/x/pack/2.png')).toBe('image');
    expect(stickerKind('https://cdn/x/pack/no-extension')).toBe('image');
  });

  it('is case-insensitive', () => {
    expect(stickerKind('X/STICKER.TGS')).toBe('tgs');
    expect(stickerKind('X/CLIP.WEBM')).toBe('video');
  });
});
