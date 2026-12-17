import { test, expect } from '@playwright/test';

/**
 * PHASE 1.2 (QA réelle 2026-12-17) — OTA Android : le manifest R2 doit
 * toujours pointer vers un APK qui répond HTTP 200.
 *
 * Preuve du bug : le manifest servi par R2 (`pub-…r2.dev/latest-android.json`)
 * restait sur 0.1.247 alors que la release GitHub `native-latest` était passée
 * à 0.1.256 — et `android/netfly_0.1.256_arm64.apk` répondait 404. L'OTA
 * Android ne proposait donc jamais la dernière version.
 *
 * Ce test échoue (pas skip) si :
 *  - le manifest R2 ou GitHub est injoignable (hors échec réseau global) ;
 *  - le manifest R2 est EN RETARD sur le manifest GitHub (version <) ;
 *  - l'APK référencé ne répond pas HTTP 200 (404 / 403 / timeout) ;
 *  - le sha256 du manifest ne correspond pas au fichier réellement téléchargé.
 *
 * ZÉRO MOCK : vraies URLs R2 et GitHub publiques.
 */

const R2_MANIFEST = 'https://pub-4f3b6cf109a84c4792dc21f663beede4.r2.dev/latest-android.json';
const GH_MANIFEST =
  'https://github.com/KayRed365/netfly-native/releases/download/native-latest/latest-android.json';

interface OtaManifest {
  version: string;
  pub_date?: string;
  sha256?: string;
  url?: string;
  variants?: Array<{ abi?: string; url?: string; sha256?: string }>;
}

function compareVersion(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

async function fetchManifest(request: import('@playwright/test').APIRequestContext, url: string, label: string) {
  const r = await request.get(url, { timeout: 30_000 });
  expect(r.status(), `${label} doit répondre 200 (reçu ${r.status()})`).toBe(200);
  const j = (await r.json()) as OtaManifest;
  expect(j.version, `${label} : version absente`).toBeTruthy();
  expect(j.url || j.variants?.[0]?.url, `${label} : url APK absente`).toBeTruthy();
  return j;
}

async function apkOk(request: import('@playwright/test').APIRequestContext, url: string, label: string) {
  // GET avec Range : évite de télécharger 19 Mo, prouve que l'objet EXISTE
  // (un 404 R2 renvoie une page HTML de 27 Ko, pas un flux partiel).
  const r = await request.get(url, { timeout: 60_000, headers: { Range: 'bytes=0-1023' } });
  expect(
    [200, 206].includes(r.status()),
    `APK ${label} doit répondre 200/206 (reçu ${r.status()}) — OTA Android cassé`
  ).toBe(true);
}

test('OTA Android : manifest R2 à jour, APK 200, sha256 cohérent', async ({ request }) => {
  const gh = await fetchManifest(request, GH_MANIFEST, 'manifest GitHub native-latest');
  const r2 = await fetchManifest(request, R2_MANIFEST, 'manifest R2 latest-android.json');

  // Le manifest R2 ne doit jamais être EN RETARD sur la release GitHub :
  // c'est exactement le bug observé (R2=0.1.247 vs GitHub=0.1.256).
  expect(
    compareVersion(r2.version, gh.version),
    `manifest R2 en retard sur la release GitHub (R2=${r2.version} < GH=${gh.version}) — OTA Android ne propose jamais la dernière version`
  ).toBeGreaterThanOrEqual(0);

  const apkUrl = r2.url || r2.variants?.[0]?.url || '';
  expect(apkUrl, 'manifest R2 sans url APK').toBeTruthy();
  await apkOk(request, apkUrl, 'versionné R2');
  await apkOk(request, apkUrl.replace(/netfly_[\w.]+_arm64\.apk$/, 'netfly-latest-arm64.apk'), 'alias latest R2');

  // Intégrité : le sha256 du manifest doit correspondre au fichier réel.
  if (r2.sha256) {
    expect(r2.sha256, 'sha256 du manifest R2 : format hex 64 attendu').toMatch(/^[a-f0-9]{64}$/);
    const full = await request.get(apkUrl, { timeout: 120_000 });
    expect(full.status(), `téléchargement complet de l'APK (reçu ${full.status()})`).toBe(200);
    const bytes = await full.body();
    const { createHash } = await import('node:crypto');
    const digest = createHash('sha256').update(bytes).digest('hex');
    expect(
      digest,
      `sha256 réel (${digest}) ≠ manifest (${r2.sha256}) — APK R2 corrompu ou périmé`
    ).toBe(r2.sha256);
  }
});
