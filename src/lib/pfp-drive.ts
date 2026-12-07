/**
 * Synchro du Catalogue PFP : R2 -> Google Drive (appDataFolder) -> IndexedDB.
 *
 * 1. Une fois par jour : GET `${PFP_BASE}/manifest.json` ({ version, zip }).
 * 2. Si la version locale est à jour : rien.
 * 3. Sinon : si Drive est connecté et contient `netfly-pfp-<v>.zip`, on le lit
 *    depuis Drive ; sinon on télécharge l'archive R2 (une seule requête) et on
 *    la copie dans appDataFolder.
 * 4. L'archive est dézippée (format ZIP « stored » ou deflate via
 *    DecompressionStream) et chaque `<uuid>.png` part dans IndexedDB.
 *
 * Portée Drive : `drive.appdata` (dossier caché). Le jeton vient de
 * drive-backup.ts (connectDrive), aucune nouvelle autorisation.
 */

import { PFP_BASE } from './pfp-catalog';
import { getMeta, putIcon, setMeta } from './pfp-store';
import { connectDrive, driveToken } from './drive-backup';

interface Manifest { version: number; zip?: string; count?: number }
const DAY = 24 * 3600 * 1000;

export async function checkPfpUpdate(opts: { useDrive?: boolean } = {}): Promise<'up-to-date' | 'updated' | 'no-archive' | 'error'> {
  const last = (await getMeta<number>('lastCheck')) || 0;
  const local = (await getMeta<number>('version')) || 0;
  if (Date.now() - last < DAY && local > 0) return 'up-to-date';
  try {
    const r = await fetch(`${PFP_BASE}/manifest.json`, { cache: 'no-cache' });
    await setMeta('lastCheck', Date.now());
    if (!r.ok) return 'error';
    const m = (await r.json()) as Manifest;
    if (!m.zip || !m.version) return 'no-archive';
    if (m.version <= local) return 'up-to-date';

    const name = `netfly-pfp-${m.version}.zip`;
    let buf: ArrayBuffer | null = null;
    if (opts.useDrive && (await connectDrive())) buf = await driveRead(name);
    if (!buf) {
      const z = await fetch(`${PFP_BASE}/${m.zip.replace(/^\//, '')}`);
      if (!z.ok) return 'error';
      buf = await z.arrayBuffer();
      if (opts.useDrive) await driveWrite(name, buf).catch(() => undefined);
    }
    await importZip(buf);
    await setMeta('version', m.version);
    return 'updated';
  } catch {
    return 'error';
  }
}

/* ---------- Drive appDataFolder ---------- */

async function driveFind(name: string): Promise<string | null> {
  const t = driveToken();
  if (!t) return null;
  const q = encodeURIComponent(`name='${name}'`);
  const r = await fetch(`https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&fields=files(id)&q=${q}`, {
    headers: { Authorization: `Bearer ${t}` },
  });
  if (!r.ok) return null;
  return ((await r.json()) as { files?: { id: string }[] }).files?.[0]?.id || null;
}

async function driveRead(name: string): Promise<ArrayBuffer | null> {
  const id = await driveFind(name);
  const t = driveToken();
  if (!id || !t) return null;
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`, { headers: { Authorization: `Bearer ${t}` } });
  return r.ok ? r.arrayBuffer() : null;
}

async function driveWrite(name: string, buf: ArrayBuffer): Promise<void> {
  const t = driveToken();
  if (!t) return;
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify({ name, parents: ['appDataFolder'] })], { type: 'application/json' }));
  form.append('file', new Blob([buf], { type: 'application/zip' }));
  await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
    method: 'POST',
    headers: { Authorization: `Bearer ${t}` },
    body: form,
  });
}

/* ---------- Lecture ZIP minimale (sans dépendance) ---------- */

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw' as CompressionFormat);
  const out = await new Response(new Blob([data]).stream().pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(out);
}

export async function importZip(buf: ArrayBuffer): Promise<number> {
  const b = new Uint8Array(buf);
  const v = new DataView(buf);
  // Fin du répertoire central
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('zip invalide');
  const entries = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  let n = 0;
  for (let e = 0; e < entries; e++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true);
    const csize = v.getUint32(p + 20, true);
    const nlen = v.getUint16(p + 28, true);
    const xlen = v.getUint16(p + 30, true);
    const clen = v.getUint16(p + 32, true);
    const lho = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    const mm = /([0-9a-f-]{36})\.(png|webp|jpe?g|svg)$/i.exec(name);
    if (!mm) continue;
    const lnl = v.getUint16(lho + 26, true);
    const lxl = v.getUint16(lho + 28, true);
    const raw = b.subarray(lho + 30 + lnl + lxl, lho + 30 + lnl + lxl + csize);
    const data = method === 0 ? raw : method === 8 ? await inflateRaw(raw) : null;
    if (!data) continue;
    const ext = mm[2].toLowerCase();
    const type = ext === 'svg' ? 'image/svg+xml' : ext === 'webp' ? 'image/webp' : ext.startsWith('jp') ? 'image/jpeg' : 'image/png';
    await putIcon(mm[1].toLowerCase(), new Blob([data], { type }));
    n++;
  }
  return n;
}
