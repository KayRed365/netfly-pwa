/**
 * P0-1 Fix 1.2 (Phase 5.11) — journal de diagnostic IN-APP.
 *
 * L'utilisateur ne peut pas brancher ADB ni lancer PowerShell sur son APK :
 * la mission exige un bouton « Copier les logs » dans Paramètres qui rend les
 * 50-200 dernières lignes [torrent]/[download]/[jvm] accessibles SANS ADB.
 *
 * Conception :
 *   · ring buffer mémoire (300 lignes max) + persistance localStorage
 *     (`netfly_diag_logs_v1`) — survit à un reload de la PWA ;
 *   · `installTelemetry()` s'accroche à console.log/warn/error, window.onerror
 *     et unhandledrejection : TOUT le journaling existant ([torrent], [play-fail],
 *     [download], [jvm], [plugin-sources]…) est capturé sans toucher un seul
 *     appel existant ;
 *   · `logDiag(scope, message, extra)` pour les points précis de la mission ;
 *   · `copyRecentLogs()` via navigator.clipboard avec repli textarea (WebView
 *     Android bloque parfois clipboard.writeText — le repli évite l'échec muet).
 */

const MAX_LINES = 300;
const KEY = 'netfly_diag_logs_v1';
const SAFETY_LIMIT = 120_000; // ~120 Ko max en localStorage

let installed = false;
let buffer: string[] = [];

function load(): string[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr) ? (arr as string[]).slice(-MAX_LINES) : [];
  } catch {
    return [];
  }
}

function persist() {
  try {
    let out = buffer;
    let serialized = JSON.stringify(out);
    if (serialized.length > SAFETY_LIMIT) {
      out = out.slice(-150);
      serialized = JSON.stringify(out);
    }
    localStorage.setItem(KEY, serialized);
  } catch { /* quota : le buffer mémoire reste utilisable */ }
}

function stamp(): string {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

/** Ajoute une ligne formatée dans le ring buffer (mémoire + localStorage). */
export function pushDiagLine(line: string) {
  buffer.push(line);
  if (buffer.length > MAX_LINES) buffer = buffer.slice(-MAX_LINES);
  persist();
}

/** Point d'entrée métier : logDiag('torrent', 'invoke torrent_add → ok', {infoHash}) */
export function logDiag(scope: string, message: string, extra?: Record<string, unknown>) {
  const tail = extra && Object.keys(extra).length ? ` ${JSON.stringify(extra).slice(0, 300)}` : '';
  pushDiagLine(`[${stamp()}] [${scope}] ${message}${tail}`);
}

/** Les N dernières lignes (défaut : 200). */
export function recentLogs(n = 200): string[] {
  return buffer.slice(-n);
}

/** Texte prêt à coller dans un rapport / un message support. */
export function recentLogsText(n = 200): string {
  const head = `Netfly logs (${new Date().toISOString()}) — UA: ${navigator.userAgent?.slice(0, 120) || 'n/a'}`;
  return [head, ...recentLogs(n)].join('\n');
}

/** « Copier les logs » : clipboard web, repli textarea pour la WebView Android. */
export async function copyRecentLogs(n = 200): Promise<boolean> {
  const text = recentLogsText(n);
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch { /* repli ci-dessous */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/**
 * À appeler UNE fois au boot (main.tsx), AVANT tout import qui log :
 * capte console + erreurs globales dans le ring buffer.
 */
export function installTelemetry() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  buffer = load();
  const fmt = (args: unknown[]): string =>
    args.map((a) => {
      if (typeof a === 'string') return a;
      try { return JSON.stringify(a)?.slice(0, 300) ?? String(a); } catch { return String(a); }
    }).join(' ').slice(0, 600);

  const wrap = (level: string, original: (...args: unknown[]) => void) =>
    function patched(this: unknown, ...args: unknown[]) {
      try { pushDiagLine(`[${stamp()}] [${level}] ${fmt(args)}`); } catch { /* jamais casser la console */ }
      original.apply(this, args);
    };
  // Les méthodes console sont parfois strictes sur `this` — on ne remplace que
  // ce qui existe, avec un patch tolérant.
  try {
    const c = console as unknown as Record<string, (...args: unknown[]) => void>;
    for (const level of ['log', 'info', 'warn', 'error'] as const) {
      if (typeof c[level] === 'function') c[level] = wrap(level, c[level]);
    }
  } catch { /* environnement sans console mutable */ }

  window.addEventListener('error', (e) => {
    pushDiagLine(`[${stamp()}] [window.onerror] ${e.message} @ ${e.filename || '?'}:${e.lineno || 0}`);
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r = (e as PromiseRejectionEvent).reason;
    pushDiagLine(`[${stamp()}] [unhandledrejection] ${String(r && (r as Error).message ? (r as Error).message : r).slice(0, 400)}`);
  });
  // Panneaux spécifiques de la mission : le pont JVM mort (EXE) est poussé
  // par le shell Tauri (événement jvm-bridge-dead) — trace locale immédiate.
  window.addEventListener('jvm-bridge-dead', (e) => {
    const d = (e as CustomEvent<{ reason?: string; path?: string }>).detail || {};
    pushDiagLine(`[${stamp()}] [jvm] ÉCHEC DÉFINITIF — ${d.reason || 'raison inconnue'} (jar: ${d.path || '?'})`);
  });
  pushDiagLine(`[diag] session ouverte — UA ${navigator.userAgent?.slice(0, 90) || 'n/a'}`);
}
