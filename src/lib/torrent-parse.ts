/**
 * P57 P1-1 (26/12) — parseur de titres Stremio/torrent, extrait de
 * src/pages/Torrent.tsx en module PUR pour être testé unitairement (P5.9 B-7).
 *
 * Les addons Stremio empilent dans `title` plusieurs LIGNES :
 * nom, « 👤 912 », « 💾 26.28 GB », « 💻 ThePirateBay GB / IT / CH » (pays).
 * Le tout était affiché en texte brut sur UNE ligne qui débordait de la carte
 * (capture PWA « spiderman » : pays hors cadre, boutons inatteignables).
 * Ce parseur sépare : nom propre, taille, tracker, codes pays.
 *
 * Les langues audio (VF, VFF, VFQ, VOSTFR, TRUEFRENCH, MULTI, DUAL, DUBBED…),
 * les sous-titres (SUBFRENCH, SUBFR, SUB, MULTI SUB) et les drapeaux de
 * langues sont extraits du nom du torrent — d'un coup d'œil, l'utilisateur
 * sait si le torrent est doublé FR, sous-titré, et de quels pays il vient.
 */

export interface TorrentDisplay {
  name: string;
  seeders?: number;
  size?: string;
  tracker?: string;
  countries: string[];
  /** Langues AUDIO détectées (VF, VFF, VFQ, VOSTFR, MULTI…) —
   *  ordre de priorité : première occurrence du nom d'abord. */
  audio: string[];
  /** Sous-titres détectés (SUBFRENCH, SUBFR, SUB, MULTI SUB). */
  subs: string[];
  /** Codes pays dérivés des langues détectées (VF → FR, VO/ENG → GB) —
   *  drapeaux affichés à côté de ceux du tracker. */
  langCountries: string[];
}

/** Jetons AUDIO reconnus → code de drapeau. Le premier match du nom gagne la
 *  priorité d'affichage ; « MULTI » implique FR + EN (doublage + VO). */
const AUDIO_TOKENS: Array<[RegExp, string, string | null]> = [
  [/\bVOSTFR\b/i, 'VOSTFR', 'FR'],
  [/\bTRUEFRENCH\b/i, 'TRUEFRENCH', 'FR'],
  [/\bVFF\b/i, 'VFF', 'FR'],
  [/\bVFQ\b/i, 'VFQ', 'FR'],
  [/\bVFI\b/i, 'VFI', 'FR'],
  // P5.9 B-7 (trouvé par le test unitaire) : le jeton VF SIMPLE n'était pas
  // reconnu — « Titre.S01E01.720p.VF » ne donnait aucun badge audio.
  [/\bVF\b/i, 'VF', 'FR'],
  [/\bFRENCH\b/i, 'FRENCH', 'FR'],
  [/\bFRAN[CG]AIS\b/i, 'FRENCH', 'FR'],
  [/\bMULTI\b/i, 'MULTI', 'FR'],
  [/\bDUAL(?:\s*AUDIO)?\b/i, 'DUAL', 'GB'],
  [/\bDUBBED?\b/i, 'DUB', 'GB'],
  [/\bENGLISH\b/i, 'ENG', 'GB'],
  [/\bENG\b/i, 'ENG', 'GB'],
  // P5.10 B-3 — langues AUDIO européennes absentes du parseur 5.9 : le
  // torrent réel « Spider-Man…2160p.iT.WEB-DL… » (capture utilisateur) ne
  // montrait AUCUN drapeau langue — seul 🇬🇧 (tracker) restait. Le jeton
  // « iT » (convention scène italienne) est CASSE-SENSIBLE pour ne jamais
  // matcher le film « It » ou le mot anglais ; ITALIAN/ITALIANO sont
  // insensibles à la casse (sans ambiguïté).
  [/\biT\b/, 'IT', 'IT'],
  [/\bITALIAN(?:O)?\b/i, 'IT', 'IT'],
  [/\bGERMAN\b/i, 'DE', 'DE'],
  [/\bDEUTSCH\b/i, 'DE', 'DE'],
  [/\bSPANISH\b/i, 'ES', 'ES'],
  [/\bESPA\u00d1OL\b/i, 'ES', 'ES'],
  [/\bPORTUGUESE\b/i, 'PT', 'PT'],
  [/\bPORTUGU\u00caS\b/i, 'PT', 'PT'],
  [/\bRUSSIAN\b/i, 'RU', 'RU'],
  [/\bRUS\b/i, 'RU', 'RU'],
  [/\bVOST(?:\b|ANG)/i, 'VOST', 'GB'],
  [/\bVO\b/i, 'VO', 'GB'],
];

const SUB_TOKENS: Array<[RegExp, string]> = [
  [/\bSUB\s?FRENCH\b/i, 'SUB-FR'],
  [/\bSUBFRENCH\b/i, 'SUB-FR'],
  [/\bSUB\s?FR\b/i, 'SUB-FR'],
  [/\bMULTI\s*SUBS?\b/i, 'MULTI SUB'],
  [/\bSUBS?\b/i, 'SUB'],
  [/\bSOUS[-\s]?TITR[ÉE]S?\b/i, 'SUB'],
];

/** Jetons considérés « doublage/audio FR » pour le badge dédié (P5.9 B-7). */
export function isFrAudioToken(token: string): boolean {
  return /^(VOSTFR|TRUEFRENCH|VFF|VFQ|VFI|VF|FRENCH|MULTI)$/.test(token.toUpperCase());
}

export function parseStremioTitle(raw: string): TorrentDisplay {
  const lines = String(raw || '').split('\n').map((s) => s.trim()).filter(Boolean);
  const name = (lines[0] || 'Torrent').replace(/\s+/g, ' ').trim() || 'Torrent';
  let seeders: number | undefined;
  let size: string | undefined;
  let tracker: string | undefined;
  const countries: string[] = [];
  for (const line of lines.slice(1)) {
    if (seeders === undefined) {
      const sm = /\uD83D\uDC64\s*([\d\s\u202f]+)\s*(?:seeders?)?/i.exec(line) || /([\d\s\u202f]+)\s*seeders?/i.exec(line);
      if (sm) seeders = Number(sm[1].replace(/[\s\u202f]/g, '')) || undefined;
    }
    if (!size) {
      const zm = /\uD83D\uDCBE\s*([\d.]+\s*[KMGT]B)/i.exec(line) || /\b(\d[\d.]+\s*[KMGT]B)\b/i.exec(line);
      if (zm) size = zm[1].toUpperCase();
    }
    const cm = /(?:\uD83D\uDCBB|\u2699\uFE0F?|\uD83D\uDD27)\s*(.+)$/.exec(line) || /^\s*(ThePirateBay|TorrentGalaxy|1337x|YTS|RARBG|KickassTorrents|Torrentio)\b(.*)$/.exec(line);
    if (cm && !tracker) {
      // Les codes pays partagent la ligne du tracker (« 💻 ThePirateBay GB / IT »)
      // — on découpe la LIGNE ENTIÈRE, pas seulement le premier groupe.
      const parts = line.split(/[\s/|]+/).map((p) => p.trim()).filter(Boolean);
      const codes = parts.filter((p) => /^[A-Z]{2}$/.test(p));
      tracker = parts.find((p) => !/^[A-Z]{2}$/.test(p) && !/^(?:\uD83D\uDCBB|\u2699|\uD83D\uDD27)$/.test(p));
      countries.push(...codes);
    }
  }
  // Langues audio + sous-titres, lues sur le NOM (et les lignes méta —
  // certains addons les répètent). Première occurrence = prioritaire.
  const haystack = `${name} ${lines.slice(1).join(' ')}`;
  const audio: Array<{ token: string; flag: string | null }> = [];
  for (const [re, token, flag] of AUDIO_TOKENS) {
    if (re.test(haystack) && !audio.some((a) => a.token === token)) audio.push({ token, flag });
  }
  const subs: string[] = [];
  for (const [re, token] of SUB_TOKENS) {
    if (re.test(haystack) && !subs.includes(token)) subs.push(token);
  }
  // Drapeaux dérivés des langues : VF/VFF/VOSTFR/MULTI → FR, VO/ENG → GB,
  // iT/ITALIAN → IT, GERMAN → DE… (P5.10 B-3). MULTI implique FR + EN :
  // le drapeau GB est ajouté même si aucun jeton ENG explicite n'existe.
  const langCountries = [
    ...audio.map((a) => a.flag).filter((f): f is string => !!f),
    ...(audio.some((a) => a.token === 'MULTI') ? ['GB'] : []),
  ];
  return {
    name,
    seeders,
    size,
    tracker,
    countries: [...new Set(countries)],
    audio: audio.map((a) => a.token),
    subs,
    langCountries: [...new Set(langCountries)],
  };
}
