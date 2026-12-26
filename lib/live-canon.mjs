/**
 * Bloc 3 + 4.4 (mission 24/12) — canonisation des chaînes Live.
 * Module partagé BFF (server.mjs) et tests (vitest) — JS pur, zéro dépendance.
 *
 * La déduplication regroupe les flux identiques/variantes en UNE entité
 * logique : clé = id EPG apparié (confiance maximale) sinon nom normalisé où
 * les suffixes techniques sont retirés (qualité, lettre de serveur, pays).
 * Les flux doublons deviennent `sources[]`, comme les sources d'un film VOD.
 */

/** Retire les suffixes techniques de fin et les préfixes numériques. */
export function nlCanonName(name) {
  let s = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  s = s.replace(/^\s*\d{1,4}\s*[.)\-–]\s*/, ''); // « 13. BFM TV » / « 1158. L'Equipe » → préfixe retiré
  const tokens = s.split(/[^a-z0-9+]+/).filter(Boolean);
  const TECH = new Set([
    'fhd', 'fullhd', 'hd', 'sd', 'uhd', '4k', 'hevc', 'h265', 'backup', 'bk',
    'alt', 'mirror', 'multi', 'hq', 'gp', 'mq', 'ca', 'be', 'ch', 'fr', 'us',
    'uk', 'gb', 'sn', 'cm', 'ci', 'ma', 'dz', 'tn', 'pt', 'es', 'it', 'de',
    'nl', 'mx', 'ar', 'tr', 'br', 'jp', 'kr', 'in', 'sa', 'ae', 'ng', 'gh',
    'ke', 'eg', 'za', 'au', 'nz', 'v1', 'v2', 'v3',
    'b', 'c', 'd', 'e', 'f', 'g', 'h', 's',
  ]);
  while (tokens.length > 1 && TECH.has(tokens[tokens.length - 1])) tokens.pop();
  return tokens.join('');
}

/** Clé canonique : EPG d'abord (mêmes programmes à l'écran), sinon nom. */
export function nlCanonKey(c) {
  if (c && c.epgId) return `epg:${c.epgId}`;
  const n = nlCanonName(c && c.name);
  return n ? `name:${n}` : `raw:${(c && (c.slug || c.newsid || c.name)) || ''}`;
}

/** « TF1 FHD » → FHD · « beIN 1 UHD » → UHD · sinon ''. */
export function nlQualityOf(text) {
  const t = String(text || '').toLowerCase();
  if (/uhd|2160|4k/.test(t)) return 'UHD';
  if (/fhd|fullhd|1080/.test(t)) return 'FHD';
  if (/hd|720/.test(t)) return 'HD';
  if (/sd|480|540/.test(t)) return 'SD';
  return '';
}

/** Lettre de serveur en SUFFIXE de slug (« france-2-hd-b » → B).
 *  Uniquement en fin de slug : « 44_44__la_cha_ne_l__quipe » ne doit PAS
 *  être labellisé « Serveur L » (la lettre était prise au milieu). */
export function nlServerLetter(slugOrName) {
  const m = /[-_]\s*([a-z])$/i.exec(String(slugOrName || ''));
  return m ? m[1].toUpperCase() : '';
}

const NL_COUNTRY_BY_NAME = {
  france: 'FR', belgique: 'BE', belgium: 'BE', canada: 'CA', 'united states': 'US',
  usa: 'US', senegal: 'SN', cameroun: 'CM', cameroon: 'CM',
  "cote d'ivoire": 'CI', 'ivory coast': 'CI', mali: 'ML', maroc: 'MA', morocco: 'MA',
  algerie: 'DZ', algeria: 'DZ', tunisie: 'TN', tunisia: 'TN', gabon: 'GA', congo: 'CG',
  bresil: 'BR', brazil: 'BR', portugal: 'PT', espagne: 'ES', spain: 'ES',
  italie: 'IT', italy: 'IT', allemagne: 'DE', germany: 'DE', 'royaume-uni': 'UK',
  'united kingdom': 'UK', 'pays-bas': 'NL', netherlands: 'NL', suisse: 'CH',
  switzerland: 'CH', turquie: 'TR', turkey: 'TR', argentine: 'AR', argentina: 'AR',
  mexique: 'MX', mexico: 'MX', japon: 'JP', japan: 'JP', inde: 'IN', india: 'IN',
  'arabie saoudite': 'SA', 'saudi arabia': 'SA', emirats: 'AE', 'united arab emirates': 'AE',
  afrique: 'AF', africa: 'AF', russe: 'RU', russia: 'RU',
};
const NL_COUNTRY_BY_SUFFIX = {
  fr: 'FR', be: 'BE', ca: 'CA', us: 'US', uk: 'UK', gb: 'UK', sn: 'SN', cm: 'CM',
  ci: 'CI', ml: 'ML', ma: 'MA', dz: 'DZ', tn: 'TN', ga: 'GA', cg: 'CG', br: 'BR',
  pt: 'PT', es: 'ES', it: 'IT', de: 'DE', nl: 'NL', ch: 'CH', tr: 'TR', ar: 'AR',
  mx: 'MX', jp: 'JP', in: 'IN', sa: 'SA', ae: 'AE', ru: 'RU', af: 'AF',
};

/** Pays : code amont 2 lettres, nom amont (« France »), sinon suffixe slug. */
export function nlCountryOf(name, slug, provided) {
  const p = String(provided || '').trim();
  if (/^[A-Za-z]{2}$/.test(p)) return p.toUpperCase();
  const byName = NL_COUNTRY_BY_NAME[p.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')];
  if (byName) return byName;
  const m = /[-_](fr|be|ca|us|uk|gb|sn|cm|ci|ml|ma|dz|tn|ga|cg|br|pt|es|it|de|nl|ch|tr|ar|mx|jp|in|sa|ae|ru|af)(?:$|[._-])/.exec(String(slug || '').toLowerCase());
  if (m) return (NL_COUNTRY_BY_SUFFIX[m[1]] || m[1].toUpperCase());
  return null;
}

/** Catégories normalisées Netfly — mots-clés du nom + catégorie amont. */
export function nlCategoryOf(name, upstreamCat) {
  const t = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const up = String(upstreamCat || '').toLowerCase();
  if (/adult|xxx|porn|18\+|sexy|playboy|hustler|venus|penthouse/.test(t) || /adult|xxx|porn/.test(up)) return ['Adulte', 'adult'];
  // Disney+ est du CINÉMA/Séries (SVOD) — avant la règle « disney » jeunesse.
  if (/\b(disney\+|disney plus)\b/.test(t)) return ['Cinéma', 'cinema'];
  if (/\b(tf1|france ?[2345]|m6|w9|tmc|tfx|6ter|nt1|c8|hd1|cherie|rmc story|btv|tv8|gulli)\b/.test(t) || /generaliste/.test(up)) return ['Généralistes', 'generalistes'];
  if (/\b(bfm|cnews|lci|france info|info|news|journal|meteo|i24|bbc news|cnn|al jazeera|euronews|ln24)\b/.test(t) || /info|news/.test(up)) return ['Info', 'info'];
  if (/\b(bein|rmc sport|eurosport|l'equipe|sport|ufc|mma|foot|football|tennis|nba|nfl|rugby|cyclisme|poker|equipe|arena|dazn|pfl)\b/.test(t) || /sport/.test(up)) return ['Sport', 'sport'];
  if (/\b(canal\+? ?cinema|cine|cinema|ocs|paramount|action|horror|polar|comedy|epices|festival)\b/.test(t) || /cinema|movie/.test(up)) return ['Cinéma', 'cinema'];
  if (/\b(serie|series|13eme|serieclub|tv breizh|warner)\b/.test(t) || /serie/.test(up)) return ['Séries', 'series'];
  // Canal+ Family : chaîne FAMILLE/jeunesse (Bloc C — « CANAL FAMILY HD » ne
  // doit plus tomber en « Direct »).
  if (/\b(disney|gulli|cartoon|nickelodeon|nick|boomerang|teletoon|piwi|canal j|canal\+? ?family|family|jeunesse|kids|enfants|junior|baby|toon|mini)\b/.test(t) || /kids|jeunesse|enfant|cartoon/.test(up)) return ['Jeunesse', 'kids'];
  if (/\b(ushuaia|planete|discovery|national ?geo|histoire|science|voyage|animaux|document|rmc decouverte|crime|investigation|enquete)\b/.test(t) || /doc/.test(up)) return ['Documentaires', 'documentaires'];
  if (/\b(mtv|mcm|trace|mezzo|nrj hits|m6 music|music|musique|clubbing|radio|hit|melody|nova|fip)\b/.test(t) || /music/.test(up)) return ['Musique', 'musique'];
  if (/\b(region|alsace|aquitaine|bretagne|corse|normandie|provence|lyon|marseille|idf|tebeo|tv7|tlt|vendee)\b/.test(t) || /region|local/.test(up)) return ['Régions', 'regions'];
  if (/divert|entertain|humour|reality|talent|culture|societe|cuisine|food|automoto|motor/.test(t) || /divert/.test(up)) return ['Divertissement', 'divertissement'];
  if (/\b(monde|world|africa|afrique|amerique|asia|europe|international)\b/.test(t)) return ['Monde', 'monde'];
  // Bloc C — set fermé : plus de catégorie « Direct » ni d' entrée hors set.
  return ['Généralistes', 'generalistes'];
}

/*
 * Bloc C (mission Phase 3.3) — libellés de catégories du set FERMÉ Netfly.
 * Les catégories amont ParaTV (« Cuisine & auto », « Docs & enquêtes »,
 * « Direct », « Films », « Radio »…) sont ramenées sur le set fermé pour que
 * les chips de filtre soient lisibles et sans doublon sémantique. Le
 * `category_id` amont n'est PAS touché (non-régression mode Enfant : le
 * filtrage kids/anime dépend de category_id, jamais du libellé).
 */
const RAW_CAT_TO_LABEL = [
  [/(enfants?|kids|jeunesse|cartoon|anim[ée])/i, 'Jeunesse'],
  [/(info|news|actualit[ée])/i, 'Info'],
  [/(cin[ée]ma|films?|movie)/i, 'Cinéma'],
  [/(s[ée]ries)/i, 'Séries'],
  [/sport/i, 'Sport'],
  [/(documentaires?|docs?|enqu[êe]tes?)/i, 'Documentaires'],
  [/(musique|music|radio|ambiance)/i, 'Musique'],
  [/(r[ée]gions?|local)/i, 'Régions'],
  [/(monde|world|international)/i, 'Monde'],
  [/(adulte?|xxx|porn|18\+)/i, 'Adulte'],
  [/(divertissement|fun|life|cuisine|entertainment)/i, 'Divertissement'],
  [/(g[ée]n[ée]ralistes?|g[ée]n[ée]ral|direct|autres?|other|live|principales?)/i, 'Généralistes'],
];

/** Libellé du set fermé pour une catégorie amont (repli : règles du nom). */
export function liveCategoryLabel(rawCat, name) {
  const raw = String(rawCat || '').trim();
  if (raw) {
    for (const [re, label] of RAW_CAT_TO_LABEL) {
      if (re.test(raw)) return label;
    }
  }
  // Catégorie amont inconnue/vide : les mots-clés du nom décident (set fermé).
  return nlCategoryOf(name, raw)[0];
}

/*
 * Phase 5.2 (P1-4) — tokens DISTINCTIFS d'équipes (anti faux-positif récap/
 * événement). Constat réel (incident post-5.1) : « Lokomotiv Yaroslavl vs
 * CSKA Moscou » (KHL) matchait la vidéo « Lokomotiv Moscou vs CSKA Moscou »
 * (football) car le token retenu était le PLUS LONG de chaque équipe —
 * « lokomotiv » (9) sortait avant « yaroslavl » (9) et le faux passait.
 *
 * Règle (briefing : « position 2 = équipe away / la plus distinctive ») :
 *   · les équipes sont séparées par « vs », « vs. », « / », « contre », « - » ;
 *   · dans un nom d'équipe à 2+ tokens, le DERNIER token (ville/qualificatif :
 *     « Yaroslavl », « Madrid », « City ») est le PLUS DISTINCTIF — poids 2 ;
 *   · les autres tokens du même nom (nom du club) comptent poids 1 ;
 *   · une équipe est « présente » dans un titre si son score ≥ 2 (soit le
 *     token de ville, soit 2 tokens du nom) — un token seul du club ne suffit
 *     plus à valider un match ;
 *   · tolérance de langue : préfixe commun ≥ 5 lettres (« moscou » ≈ « moscow »,
 *     « bayern » ≈ « bayer »... non — ≥ 5 et l'un préfixe de l'autre) ;
 *   · équipes à un seul token : présence simple (comportement historique).
 */
const TEAM_SPLIT_RE = /\s+(?:vs\.?|contre|-)\s+|\s*\/\s*/i;

export function teamNamesOf(title) {
  const t = String(title || '');
  if (!t) return [];
  const parts = t.split(TEAM_SPLIT_RE).map((p) => p.trim()).filter((p) => p.length >= 3);
  return parts.length >= 2 ? [parts[0], parts[parts.length - 1]] : [];
}

function teamTokens(team) {
  return String(team || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
}

function commonPrefixLen(a, b) {
  let i = 0;
  const n = Math.min(a.length, b.length);
  while (i < n && a[i] === b[i]) i++;
  return i;
}

function tokenPresentIn(token, titleTokens) {
  if (titleTokens.has(token)) return true;
  // Tolérance de langue : préfixe commun ≥ 5 lettres (« moscou » ≈ « moscow »,
  // « bayern » ≈ « bavaria » non — 3 lettres communes seulement).
  for (const t of titleTokens) {
    if (Math.min(token.length, t.length) >= 5 && commonPrefixLen(token, t) >= 5) return true;
  }
  return false;
}

/** Score de présence d'une équipe dans un titre (0 = absente, ≥ 2 = présente). */
export function teamTitleScore(team, titleTokens) {
  const toks = teamTokens(team);
  if (!toks.length || !(titleTokens instanceof Set) || !titleTokens.size) return 0;
  if (toks.length === 1) return tokenPresentIn(toks[0], titleTokens) ? 2 : 0;
  let score = 0;
  for (let i = 0; i < toks.length; i++) {
    if (tokenPresentIn(toks[i], titleTokens)) score += (i === toks.length - 1) ? 2 : 1;
  }
  return score;
}

/** Les DEUX équipes d'un événement sont-elles identifiables dans le titre ? */
export function teamsMatchTitle(title, teams) {
  const tt = new Set(
    String(title || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .split(/[^a-z0-9]+/).filter(Boolean)
  );
  if (!tt.size) return false;
  const list = (teams || []).filter(Boolean);
  if (list.length >= 2) return list.every((t) => teamTitleScore(t, tt) >= 2);
  // équipes non déclarées : découpe du titre de l'événement.
  const fromTitle = teamNamesOf(title);
  if (fromTitle.length < 2) return false;
  return fromTitle.every((t) => teamTitleScore(t, tt) >= 2);
}
