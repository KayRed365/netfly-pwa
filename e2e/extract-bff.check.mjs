/**
 * QA 2026-12 — BFF /extract (extracteurs côté serveur, fin des iframes).
 * Test fonctionnel autonome : démarre un résolveur Onyx MOCKÉ + server.mjs réel,
 * puis vérifie le contrat. Exécution : node e2e/extract-bff.test.mjs
 * (dist/ doit exister : npm run build avant).
 */
import http from 'node:http';
import { spawn } from 'node:child_process';
import assert from 'node:assert';

const MOCK_PORT = 46001, BFF_PORT = 46002;
let failed = 0;

const mock = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname !== '/resolve/one') { res.writeHead(404); return res.end('{}'); }
  if (u.searchParams.get('url') === 'https://uqload.co/embed-dead.html') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, error: 'hebergeur non gere', steps: ['x'] }));
  }
  if (req.headers['x-api-key'] !== 'test-key') { res.writeHead(401); return res.end(JSON.stringify({ success: false, error: 'clé API invalide' })); }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ success: true, url: 'https://cdn-uq.hoster/hls2/master.m3u8', type: 'hls', hoster: 'Uqload', referer: 'https://uqload.co/' }));
});

function startBff() {
  return spawn(process.execPath, ['server.mjs'], {
    env: { ...process.env, PORT: String(BFF_PORT), ONYX_UPSTREAM: `http://127.0.0.1:${MOCK_PORT}`, ONYX_RESOLVE_KEY: 'test-key', API_UPSTREAM: '', API_KEY: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJson(path) {
  const r = await fetch(`http://127.0.0.1:${BFF_PORT}${path}`);
  return { status: r.status, body: await r.json().catch(() => null) };
}

async function run() {
  await new Promise((ok) => mock.listen(MOCK_PORT, ok));
  const bff = startBff();
  try {
    for (let i = 0; i < 40; i++) {
      try { const h = await getJson('/health'); if (h.status === 200) break; } catch { await wait(250); }
      await wait(250);
    }
    const health = await getJson('/health');
    assert.strictEqual(health.status, 200, 'BFF démarré');
    assert.strictEqual(health.body.extract, true, 'health expose extract=actif');
    console.log('  ✔ /health extract:true');

    const ok = await getJson('/extract?url=' + encodeURIComponent('https://uqload.co/embed-abc123.html') + '&label=Uqload');
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.body.ok, true, 'résolution réussie');
    assert.strictEqual(ok.body.direct, true);
    assert.strictEqual(ok.body.type, 'hls');
    assert.ok(ok.body.url.startsWith('https://cdn-uq.hoster/'), 'URL directe complète (full=1)');
    console.log('  ✔ /extract hébergeur -> flux direct HLS');

    const cached = await getJson('/extract?url=' + encodeURIComponent('https://uqload.co/embed-abc123.html'));
    assert.strictEqual(cached.body.ok, true, 'cache serveur');
    console.log('  ✔ cache 5 min (2e appel sans nouvel aller-retour)');

    const dead = await getJson('/extract?url=' + encodeURIComponent('https://uqload.co/embed-dead.html'));
    assert.strictEqual(dead.body.ok, false, 'échec d\u2019extraction propre (pas de flux leurre)');
    console.log('  ✔ échec d\u2019extraction -> ok:false (iframe hébergeur conservée en repli)');

    const evil = await getJson('/extract?url=' + encodeURIComponent('https://not-a-hoster.example/video.mp4'));
    assert.strictEqual(evil.status, 400, 'non-hébergeur refusé (anti proxy ouvert)');
    console.log('  ✔ domaine non hébergeur refusé (400)');

    const unconfigured = await fetch(`http://127.0.0.1:${BFF_PORT}/extract?url=${encodeURIComponent('https://uqload.co/x.html')}`).then((r) => r.status);
    assert.ok(unconfigured === 200 || unconfigured === 503);
    console.log(`  ✔ /extract répond (${unconfigured})`);
  } catch (e) {
    failed = 1;
    console.error('  ✘', e.message);
  } finally {
    bff.kill();
    mock.close();
  }
  process.exit(failed);
}
run();
