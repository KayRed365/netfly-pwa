/**
 * Helpers des tests E2E RÉELS — zéro mock.
 *
 * Tout passe par la vraie prod (Railway) et le vrai Supabase :
 *  - la config Supabase (URL + clé publique) est extraite du bundle JS servi
 *    par Railway : ce sont exactement les valeurs que la PWA utilise en prod ;
 *  - les comptes sont de VRAIS comptes jetables créés via les RPC
 *    `account_signup` / `account_confirm_totp` / `profile_upsert` ;
 *  - le catalogue est le vrai catalogue (API v2 via BFF /api/*).
 *
 * Règle absolue : si la prod ou un amont est indisponible, le test se marque
 * `test.skip()` avec une justification explicite — jamais remplacé par un mock.
 */

import crypto from 'node:crypto';
import { test, type Frame, type Page } from '@playwright/test';

export const PWA_URL = (process.env.PWA_BASE_URL || 'https://netfly-pwa-temp-production.up.railway.app').replace(/\/+$/, '');

const USERNAME_PREFIX = 'ci_real_';

function rnd(n: number): string {
  return Array.from(crypto.randomBytes(n)).map((b) => (b % 36).toString(36)).join('').padEnd(n, '0').slice(0, n);
}

/** La prod est-elle réellement jouable aujourd'hui ? Sinon -> skip justifié. */
export async function prodStatus(): Promise<{ ok: boolean; justification: string }> {
  try {
    const r = await fetch(`${PWA_URL}/health`, { signal: AbortSignal.timeout(20_000) });
    if (!r.ok) return { ok: false, justification: `prod /health répond HTTP ${r.status}` };
    const j = (await r.json().catch(() => ({}))) as { bff?: boolean; extract?: boolean };
    if (j.bff === false) return { ok: false, justification: 'prod déployée sans BFF (API_UPSTREAM manquant côté Railway)' };
    return { ok: true, justification: '' };
  } catch (e) {
    return { ok: false, justification: `prod injoignable (${PWA_URL}) : ${String(e)}` };
  }
}

/** Extrait { supabaseUrl, anonKey } du bundle servi par Railway (valeurs de prod).
 * PWA_CONFIG_URL permet de lire la config dans un AUTRE bundle que PWA_BASE_URL
 * (rig local : la PWA est servie en local mais la config Supabase reste celle
 * de prod — mêmes vrais comptes). */
export async function extractSupabaseConfig(): Promise<{ supabaseUrl: string; anonKey: string }> {
  const src = process.env.PWA_CONFIG_URL || PWA_URL;
  const html = await (await fetch(src, { redirect: 'follow' })).text();
  const scripts = [...html.matchAll(/src="([^"]+\.js)"/g)].map((m) => m[1]);
  if (!scripts.length) throw new Error(`aucun script trouvé dans ${PWA_URL}`);
  let supabaseUrl: string | null = null;
  let anonKey: string | null = null;
  for (const s of scripts) {
    const url = s.startsWith('http') ? s : new URL(s, src).toString();
    let js = '';
    try {
      js = await (await fetch(url)).text();
    } catch {
      continue;
    }
    // « invalid.supabase.co » = fallback du client quand la config manque :
    // jamais accepté.
    supabaseUrl ||= js.match(/https:\/\/(?!invalid)[a-z0-9-]+\.supabase\.co/)?.[0] || null;
    const key = js.match(/["'](sb_publishable_[A-Za-z0-9_-]{20,}|eyJhbGciOi[A-Za-z0-9_-]{80,}?\.[A-Za-z0-9_-]{20,}?\.[A-Za-z0-9_-]{20,}?)["']/);
    if (key && !anonKey) anonKey = key[1];
    if (supabaseUrl && anonKey) break;
  }
  if (!supabaseUrl || !anonKey) throw new Error(`config Supabase introuvable dans le bundle (url=${supabaseUrl}, key=${anonKey ? 'ok' : 'absente'})`);
  return { supabaseUrl, anonKey };
}

export async function rpc(config: { supabaseUrl: string; anonKey: string }, fn: string, args: Record<string, unknown>): Promise<any> {
  const r = await fetch(`${config.supabaseUrl}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: {
      apikey: config.anonKey,
      Authorization: `Bearer ${config.anonKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`rpc ${fn} -> HTTP ${r.status} : ${text.slice(0, 400)}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/* --------------------------- TOTP (RFC 6238) --------------------------- */

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Decode(secret: string): Buffer {
  const clean = secret.toUpperCase().replace(/=+$/, '').replace(/\s+/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const c of clean) {
    const idx = B32.indexOf(c);
    if (idx < 0) continue;
    value = ((value << 5) | idx) >>> 0;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
    // On ne garde que les bits encore « vivants » : sans ce masque, la valeur
    // déborde du 32 bits de JS dès 7 caractères et le TOTP devient invalide.
    value &= (1 << bits) - 1;
  }
  return Buffer.from(out);
}

export function totpCode(secret: string, at = Date.now()): string {
  const counter = Math.floor(at / 30000);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const code = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(code % 1_000_000).padStart(6, '0');
}

/* ------------------------ Compte E2E réel jetable ------------------------ */

export interface RealProfile {
  id: string;
  name: string;
  avatar: Record<string, unknown>;
  is_kid: boolean;
  max_age: number;
  has_pin: boolean;
  settings: Record<string, unknown>;
  position: number;
}

export interface RealAccount {
  config: { supabaseUrl: string; anonKey: string };
  username: string;
  password: string;
  token: string;
  profile: RealProfile;
}

export async function createRealAccount(): Promise<RealAccount> {
  const config = await extractSupabaseConfig();
  const username = `${USERNAME_PREFIX}${rnd(8)}`;
  const password = `CiReal-${rnd(12)}!`;
  const deviceId = `ci-device-${rnd(10)}`;

  const signup = await rpc(config, 'account_signup', { p_username: username, p_password: password, p_device_id: deviceId });
  if (signup?.ok !== true || !signup.token || !signup.totp_secret) {
    throw new Error(`account_signup inattendu : ${JSON.stringify(signup).slice(0, 300)}`);
  }
  const confirm = await rpc(config, 'account_confirm_totp', { p_token: signup.token, p_code: totpCode(signup.totp_secret) });
  if (confirm?.ok !== true) {
    throw new Error(`account_confirm_totp refusé : ${JSON.stringify(confirm).slice(0, 300)}`);
  }

  const profileName = `CI ${rnd(4).toUpperCase()}`;
  const upsert = await rpc(config, 'profile_upsert', {
    p_token: signup.token,
    p_profile_id: null,
    p_name: profileName,
    p_avatar: null,
    p_is_kid: false,
    p_max_age: 18,
    p_pin: null,
    p_clear_pin: false,
    p_parent_pin: null,
  });
  if (upsert?.ok !== true || !upsert.profile) {
    throw new Error(`profile_upsert inattendu : ${JSON.stringify(upsert).slice(0, 300)}`);
  }
  return { config, username, password, token: signup.token, profile: upsert.profile as RealProfile };
}

/** Crée un profil supplémentaire (Enfant, 16-, avec ou sans photo) sur le compte réel. */
export async function createRealProfile(
  account: RealAccount,
  opts: { name?: string; isKid?: boolean; maxAge?: number; avatar?: Record<string, unknown> | null } = {},
): Promise<RealProfile> {
  const upsert = await rpc(account.config, 'profile_upsert', {
    p_token: account.token,
    p_profile_id: null,
    p_name: opts.name ?? `CI ${rnd(4).toUpperCase()}`,
    p_avatar: opts.avatar ?? null,
    p_is_kid: opts.isKid ?? false,
    p_max_age: opts.maxAge ?? 18,
    p_pin: null,
    p_clear_pin: false,
    p_parent_pin: null,
  });
  if (upsert?.ok !== true || !upsert.profile) {
    throw new Error(`profile_upsert (profil supplémentaire) inattendu : ${JSON.stringify(upsert).slice(0, 300)}`);
  }
  return upsert.profile as RealProfile;
}

/* --------------------------- Recherche réelle --------------------------- */

/** Le VRAI catalogue : recherche via le BFF de prod (aucune donnée inventée). */
export async function realSearch(query: string): Promise<Array<Record<string, any>>> {
  const r = await fetch(`${PWA_URL}/api/v2/search?q=${encodeURIComponent(query)}`, { signal: AbortSignal.timeout(25_000) });
  if (!r.ok) throw new Error(`recherche catalogue HTTP ${r.status}`);
  const j = (await r.json()) as { items?: Array<Record<string, any>> };
  return j.items || [];
}

/* ------------------------- Session sur la PWA ------------------------- */

/**
 * Installe une session RÉELLE dans le navigateur : le jeton vient d'un vrai
 * compte Supabase (il sera validé par l'appel réel `account_session` au
 * chargement). Le profil actif optionnel reproduit le choix « Qui regarde ? ».
 */
export async function installRealSession(page: Page, token: string, profile?: RealProfile | null): Promise<void> {
  await page.addInitScript(
    ([t, p]) => {
      try {
        localStorage.setItem('netfly.terms.accepted', '2026-12-09');
        localStorage.setItem('netfly.account.token', t as string);
        localStorage.setItem('nf_app_promo_off', '1');
        // FIX PHASE 4.1 (CI 49714753210) : l'init script se réexécute à CHAQUE
        // navigation, y compris au `page.reload()` du test. Réécrire le profil
        // actif détruisait les réglages persistés par l'app (Milieu, couleur…)
        // avant le boot : le test de persistance observait un retour au défaut.
        // Un vrai F5 utilisateur ne réinstalle pas sa session : on pose le
        // profil SEULEMENT s'il n'existe pas encore dans le stockage.
        if (p && !localStorage.getItem('netfly.profile.active')) {
          localStorage.setItem('netfly.profile.active', JSON.stringify(p));
        }
      } catch {
        /* stockage indisponible */
      }
    },
    [token, profile ? JSON.parse(JSON.stringify(profile)) : null] as [string, RealProfile | null],
  );
}

/* --------------- Sélection de l'iframe RÉELLE du lecteur (PlayerWarmup) --------------- */

/**
 * PHASE A FINALE (recadrage 17/12) : la fiche (TitleDetail/SeriesDetail) monte
 * une iframe de PRÉCHAUFFAGE invisible (PlayerWarmup, src `?embed=warm`) dont
 * l'URL matche /netfly-player/ AUSSI bien que l'iframe réelle.
 * `page.frames().find(/netfly-player/)` renvoyait donc le préchauffage —
 * 1 px, sans <video>, top-bar compressée — et tous les specs joueur lisaient
 * une géométrie/vidéo fantôme : cause racine unique des 4 échecs du run
 * 49949561259 (et 49948560459), verts avant PlayerWarmup (run 49918174316) :
 * faststart « readyState < 2 », subtitles ×2, BUG 7 « Qualité à 940px ».
 * Le prédicat EXCLUT `?embed=warm` ; `waitForRealPlayerFrame` attend la frame
 * réelle. Prédicat compatible prod (URL netfly-player) ET rig local
 * (`?embed=player`).
 */
export function isRealPlayerFrame(f: { url(): string }): boolean {
  const url = f.url();
  if (/[?&]embed=warm(&|$)/.test(url)) return false;
  if (url.includes('netfly-player')) return true;
  try {
    return new URL(url).searchParams.get('embed') === 'player';
  } catch {
    return false;
  }
}

export async function waitForRealPlayerFrame(page: Page, timeoutMs = 90_000): Promise<Frame> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const frame = page.frames().find(isRealPlayerFrame);
    if (frame) return frame;
    if (Date.now() > deadline) throw new Error('iframe réelle du player jamais créée (préchauffage écarté)');
    await page.waitForTimeout(100);
  }
}

/* ------------------- Preuve HTTP d'un hébergeur (PHASE 2.5/2.4) ------------------- */

/**
 * Preuve HTTP RÉELLE : le domaine hébergeur répond-il aujourd'hui ?
 * Utilisée par les specs de seuil (2.4 Black Clover, 2.5 Cowboy Bebop) pour
 * motiver un SKIP (hébergeur HS = échec amont) ou autoriser un FAIL (bug PWA).
 * Retourne le statut du premier miroir qui répond, 0 si aucun.
 */
export async function hosterHttpProof(hoster: string): Promise<{ status: number; url: string }> {
  const probes: Record<string, string[]> = {
    uqload: ['https://uqload.co/', 'https://uqload.io/', 'https://uqembed.com/'],
    ansembed: ['https://ansembed.com/', 'https://ansembed.net/'],
    voembed: ['https://voembed.com/', 'https://voeunblk.com/'],
    voe: ['https://voeunblk.com/', 'https://voe-unblk.com/'],
    vidzy: ['https://vidzy.org/', 'https://vidmoly.me/'],
    vidmoly: ['https://vidmoly.me/', 'https://vidmoly.biz/'],
    multiup: ['https://1.multiup.us/', 'https://multiup.io/'],
    trakx: ['https://trakx.lol/'],
    dood: ['https://dood.watch/', 'https://dsvplay.com/'],
    moviez: ['https://api.moviez.ac/'],
  };
  const key = Object.keys(probes).find((k) => hoster.toLowerCase().includes(k)) || '';
  const urls = key ? probes[key] : [`https://${hoster.toLowerCase().replace(/[^a-z0-9.-]/g, '')}/`];
  for (const u of urls) {
    try {
      const r = await fetch(u, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(15_000),
        headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36' },
      });
      if (r.status > 0) return { status: r.status, url: u };
    } catch { /* domaine injoignable : miroir suivant */ }
  }
  return { status: 0, url: urls[0] };
}

/* --------- Preuve HTTP du résolveur d'épisode (run schedule 16/12) --------- */

/**
 * Preuve HTTP RÉELLE de l'état du résolveur pour un épisode précis, via les
 * MÊMES endpoints BFF que la PWA (zéro mock) :
 *  1. GET /api/v2/title/:token/episode/:s/:e/sources — combien de jetons le
 *     catalogue expose aujourd'hui ;
 *  2. GET /api/v2/play/:premierJeton — le résolveur renvoie-t-il un lien ?
 *
 * Interprétation (règle mission « SKIP MOTIVÉ avec preuve curl/HTTP ») :
 *  - sources 0 OU play != 200  -> l'AMONT est indisponible aujourd'hui :
 *    le test peut SKIPPER avec cette preuve (échec amont, pas un bug PWA) ;
 *  - sources > 0 ET play == 200 -> l'amont est SAIN : si la PWA n'affiche
 *    aucune source, c'est un VRAI bug PWA -> le test doit rester rouge.
 */
export async function episodeSourcesProof(
  token: string,
  opts: { season: number; episode: number; title: string; original?: string | null; year?: number | null },
): Promise<{ sourcesCount: number; playStatus: number; provider: string; hasUrl: boolean; detail: string }> {
  const q = new URLSearchParams({ title: opts.title, lang: 'fr' });
  if (opts.original) q.set('original', opts.original);
  if (opts.year) q.set('year', String(opts.year));
  const out = { sourcesCount: 0, playStatus: 0, provider: '', hasUrl: false, detail: '' };
  try {
    const r = await fetch(
      `${PWA_URL}/api/v2/title/${encodeURIComponent(token)}/episode/${opts.season}/${opts.episode}/sources?${q}`,
      { signal: AbortSignal.timeout(60_000) },
    );
    if (!r.ok) {
      out.detail = `endpoint sources HTTP ${r.status}`;
      return out;
    }
    const j = (await r.json()) as { sources?: Array<{ id?: string; hoster?: string }> };
    const srcs = j.sources || [];
    out.sourcesCount = srcs.length;
    const first = srcs.find((s) => !!s.id);
    if (!first?.id) {
      out.detail = '0 jeton de source exposé par le catalogue';
      return out;
    }
    try {
      const p = await fetch(`${PWA_URL}/api/v2/play/${encodeURIComponent(first.id)}`, {
        signal: AbortSignal.timeout(60_000),
      });
      out.playStatus = p.status;
      const pj = (await p.json().catch(() => ({}))) as { url?: string; provider?: string };
      out.provider = pj.provider || '';
      out.hasUrl = Boolean(pj.url);
      out.detail = `sources=${out.sourcesCount}, /v2/play -> HTTP ${p.status} (${out.provider || 'sans provider'}), url=${out.hasUrl ? 'oui' : 'non'}`;
    } catch (e) {
      out.playStatus = -1;
      out.detail = `sources=${out.sourcesCount}, /v2/play injoignable : ${String(e).slice(0, 120)}`;
    }
  } catch (e) {
    out.detail = `endpoint sources injoignable : ${String(e).slice(0, 120)}`;
  }
  return out;
}

/** Attaque le plus tôt des deux : bouton source visible (true) ou carte d'échec (false). */
export async function raceSourceButtonOrFailCard(
  page: Page,
  timeoutMs = 90_000,
): Promise<boolean | null> {
  const srcBtn = page.locator('.pb-srcbtn').first();
  const failCard = page.locator('.pb-fail');
  return Promise.race([
    srcBtn.waitFor({ state: 'visible', timeout: timeoutMs }).then(() => true),
    failCard.waitFor({ state: 'visible', timeout: timeoutMs }).then(() => false),
  ]).catch(() => null);
}

/**
 * Garde standard des specs « player réel » (runs schedule 16/12) : si le
 * player n'affiche AUCUNE source (carte « Bientôt disponible » / aucun bouton),
 * la preuve HTTP des MÊMES endpoints BFF décide :
 *   amont HS    -> SKIP MOTIVÉ (échec amont, jamais un échec faux de la PWA) ;
 *   amont sain  -> pas de skip : le test continue et restera rouge si la PWA
 *                  n'affiche rien (vrai bug PWA).
 *
 * MISSION 2026-12-18 : le catalogue BFF (/api/v2/...) n'est PAS la seule source
 * du lecteur — le « bras rapide » Onyx (catalog search + sources) alimente le
 * menu directement (Black Clover : 13 sources réelles affichées alors que le
 * catalogue BFF expose 0 jeton). Le skip ne se déclenche donc que si LES DEUX
 * voies sont mortes, preuve HTTP à l'appui.
 */
export async function skipIfUpstreamDead(
  page: Page,
  titleId: string,
  opts: { season: number; episode: number; title: string; original?: string | null; year?: number | null },
  timeoutMs = 120_000,
): Promise<void> {
  const raced = await raceSourceButtonOrFailCard(page, timeoutMs);
  if (raced === false || raced === null) {
    const proof = await episodeSourcesProof(titleId, opts);
    console.log('[e2e] preuve HTTP du résolveur :', proof.detail);
    const fast = await fastArmSources(opts);
    console.log('[e2e] preuve HTTP du bras rapide Onyx :', fast.detail);
    // CHANTIER 4 (QA 2026-12-18) : le lecteur est auditable dès qu'UNE voie
    // expose au moins 2 sources. Skip MOTIVÉ seulement si les deux sont mortes.
    const upstreamDead = (proof.sourcesCount < 2 || proof.playStatus !== 200 || !proof.hasUrl) && !fast.ok;
    test.skip(
      upstreamDead,
      `audit impossible aujourd'hui : aucune source jouable ni côté catalogue (preuve : ${proof.detail}) ni côté bras rapide Onyx (preuve : ${fast.detail}) — échec amont, pas un bug PWA`,
    );
  }
}

/**
 * Sources exposées par le « bras rapide » du lecteur : Onyx /api/catalog/search
 * puis /api/catalog/sources (le chemin exact utilisé par src/lib/extractors.ts).
 * C'est cette voie qui alimente le menu quand le catalogue BFF est sec.
 */
export async function fastArmSources(
  opts: { season: number; episode: number; title: string; original?: string | null; year?: number | null },
): Promise<{ ok: boolean; count: number; detail: string }> {
  const PLAYER_URL = 'https://netfly-player-production.up.railway.app';
  const variants = [opts.title, ...(opts.original ? [opts.original] : [])];
  const norm = (x: string) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  try {
    for (const q of variants) {
      // Comme src/lib/extractors.ts (extractedSources) : le lecteur interroge
      // le groupe VOD (frembed...) ET le groupe anime (Anime-Sama, VoirAnime).
      // Sans group=anime, Black Clover ne renvoie que le film Frembed (mort) —
      // les 12 sources réelles viennent du groupe anime.
      for (const group of [undefined, 'anime']) {
        const sq = new URLSearchParams({ q });
        if (group) sq.set('group', group);
        const s = await fetch(`${PLAYER_URL}/api/catalog/search?${sq}`, { signal: AbortSignal.timeout(20_000) });
        if (!s.ok) continue;
        const sj = (await s.json().catch(() => null)) as { entries?: Array<{ title?: string; refs?: unknown[] }> } | null;
        const entries = sj?.entries || [];
        const wanted = norm(opts.title);
        const pick =
          entries.find((e) => norm(String(e.title || '')) === wanted && Array.isArray(e.refs) && e.refs.length) ||
          entries.find((e) => Array.isArray(e.refs) && e.refs.length);
        if (!pick?.refs?.length) continue;
        const params = new URLSearchParams({ refs: JSON.stringify(pick.refs), sa: String(opts.season || 1), epi: String(opts.episode || 1) });
        const r = await fetch(`${PLAYER_URL}/api/catalog/sources?${params}`, { signal: AbortSignal.timeout(40_000) });
        if (!r.ok) continue;
        const rj = (await r.json().catch(() => null)) as { sources?: Array<{ url?: string; success?: boolean }> } | null;
        const list = (rj?.sources || []).filter((x) => x?.url && x?.success !== false);
        if (list.length >= 2) {
          return { ok: true, count: list.length, detail: `${list.length} source(s) Onyx pour « ${pick.title} »${group ? ` [${group}]` : ''}` };
        }
        // 0 ou 1 source : on continue — le groupe suivant (anime) peut faire
        // mieux, et 1 source seule n'est pas auditable (menu masqué sous 2).
      }
    }
    return { ok: false, count: 0, detail: 'aucune entrée Onyx avec sources (groupes vod + anime)' };
  } catch (e) {
    return { ok: false, count: 0, detail: `bras rapide injoignable : ${String(e).slice(0, 100)}` };
  }
}

/**
 * MISSION 2026-12-18 : choix du titre auditable. Les specs historiques
 * épinglées sur « Vikings » sautaient à chaque extinction amont (Frembed mort,
 * French-Stream 403) — or le lecteur est audit sur N'IMPORTE QUEL titre dont
 * les sources sont réellement exposées (Black Clover : 13 sources aujourd'hui).
 * La liste suit l'ordre historique : Vikings d'abord (non-régression), puis
 * les titres connus jouables aujourd'hui, preuve Onyx à l'appui.
 */
export async function realPlayableTitle(candidates: Array<string>): Promise<{
  titleId: string;
  title: string;
  detail: string;
} | null> {
  for (const wanted of candidates) {
    try {
      const items = await realSearch(wanted);
      const norm = (x: string) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const needle = norm(wanted);
      const exact =
        items.find((i) => norm(i.title) === needle && i.kind === 'series') ||
        items.find((i) => norm(i.title) === needle) ||
        items.find((i) => norm(i.title).startsWith(needle) && i.kind === 'series');
      const titleId = String(exact?.id || '');
      if (!titleId) continue;
      const fast = await fastArmSources({ season: 1, episode: 1, title: String(exact.title) });
      if (fast.ok) {
        return { titleId, title: String(exact.title), detail: fast.detail };
      }
    } catch {
      /* candidat suivant */
    }
  }
  return null;
}
