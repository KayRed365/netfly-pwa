/**
 * Messages système du chat Watch Party.
 *
 * Les messages étaient stockés avec un emoji en tête (▶ / ⏸ / ⏩ / 🎬…).
 * On encode maintenant l'icône sous la forme `[[icon:nom]]` : l'icône SVG
 * Netfly est rendue côté chat, et les anciens messages à emoji restent lisibles
 * grâce à `parseSystemMessage` qui les convertit à la volée.
 */

const TAG_RE = /^\[\[icon:([a-z]+)\]\]\s*/;

/** Anciens emojis déjà en base → icône équivalente. */
const LEGACY: Array<[RegExp, string]> = [
  [/^▶️?\s*/, 'play'],
  [/^⏸️?\s*/, 'pause'],
  [/^⏩️?\s*/, 'forward'],
  [/^⏪️?\s*/, 'rewind'],
  [/^🎬\s*/, 'clap'],
  [/^🤝\s*/, 'shared'],
  [/^🔒\s*/, 'lock'],
  [/^⏳\s*/, 'timer'],
  [/^♾️?\s*/, 'infinity'],
];

/** Construit le contenu à stocker : `[[icon:play]] Kay a repris la lecture`. */
export function systemMessage(icon: string, text: string): string {
  return `[[icon:${icon}]] ${text}`;
}

/** Sépare l'icône du texte, en gérant aussi les anciens messages à emoji. */
export function parseSystemMessage(content: string | null): { icon: string | null; text: string } {
  const raw = (content || '').trim();
  const tagged = raw.match(TAG_RE);
  if (tagged) return { icon: tagged[1], text: raw.replace(TAG_RE, '').trim() };
  for (const [re, icon] of LEGACY) {
    if (re.test(raw)) return { icon, text: raw.replace(re, '').trim() };
  }
  return { icon: null, text: raw };
}
