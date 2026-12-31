#!/usr/bin/env python3
"""
Northlive TLS sidecar — mission Phase 3.2 (Bloc 4.1 / Bloc 5).

Pourquoi ce sidecar existe : les nœuds média Northlive
(node*.northlive.lol/api/tv_proxy.php) refusent les empreintes TLS non
navigateur (testé réel 24/12 : Node fetch/undici → 403, urllib Python → 403,
agent Node à ciphers « chrome-like » → socket reset) alors que curl_cffi avec
impersonate="chrome124" obtient le 200 #EXTM3U (sonde réelle scripts/
northlive_probe3.py). Le BFF Node (server.mjs) délègue donc les requêtes MÉDIA
Northlive à ce sidecar local, qui les rejoue avec l'empreinte Chrome 124.

Sécurité :
  - écoute UNIQUEMENT sur 127.0.0.1 (jamais exposé) ;
  - GET uniquement ;
  - la clé api Northlive ne passe JAMAIS ici : le sidecar ne fait que
    relayer des URL média déjà construites par server.mjs ;
  - pas de dépendance au-delà de curl_cffi (pip install curl_cffi).
"""
import base64
import json
import os
import sys
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

try:
    from curl_cffi import requests as creq
except ImportError:
    print("[nl-sidecar] curl_cffi absent — pip install curl_cffi", flush=True)
    sys.exit(1)

PORT = int(os.environ.get("NL_SIDECAR_PORT", "9467"))
# P56 (P0-2/P1-5) — LIMITEUR DE CONCURRENCE TLS : chaque handshake curl_cffi
# chrome124 coûte du CPU ; sans limite, les tempêtes de sondes (catalogue
# + hot-events + résolutions) saturaient le container Railway et affamaient
# le process Node (event loop muette 46-50 s → watchdog kill → cycle de
# redémarrages mesuré le 26/12). 8 poignées de main simultanées max.
UP_SEM = threading.BoundedSemaphore(int(os.environ.get("NL_SIDECAR_MAX_CONC", "8")))
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36")
# Referer exigé par le CDN Northlive pour les flux (Bloc 4.1 / Bloc 5.2).
DEFAULT_REF = "https://northlive.lol/"

_tls = threading.local()


def session():
    """Session curl_cffi chrome124 par thread (pool implicite, keep-alive)."""
    s = getattr(_tls, "s", None)
    if s is None:
        s = creq.Session(impersonate="chrome124")
        s.headers.update({
            "User-Agent": UA,
            "Accept-Language": "fr-FR,fr;q=0.9,en;q=0.8",
        })
        _tls.s = s
    return s


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "nl-sidecar/1.0"

    def log_message(self, fmt, *args):  # logs courts, une ligne
        sys.stdout.write("[nl-sidecar] %s\n" % (fmt % args))
        sys.stdout.flush()

    # ---- utilitaires ----
    def _send_json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(body)

    # ---- routes ----
    def do_HEAD(self):
        # Health/keepalive probes are metadata-only.
        self.send_response(200)
        self.send_header("Content-Length", "0")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        q = urllib.parse.parse_qs(parsed.query)

        if parsed.path in ("/health", "/"):
            s = session()
            return self._send_json(200, {"ok": True, "impersonate": "chrome124",
                                         "curl_cffi": creq.__version__ if hasattr(creq, "__version__") else "ok"})

        if parsed.path != "/get":
            return self._send_json(404, {"ok": False, "error": "route inconnue"})

        raw = (q.get("url") or [""])[0]
        # Accepte base64url (recommandé) ou url encodée classique.
        url = raw
        try:
            pad = "=" * (-len(raw) % 4)
            decoded = base64.urlsafe_b64decode(raw + pad).decode("utf8")
            if decoded.startswith("http://") or decoded.startswith("https://"):
                url = decoded
        except Exception:
            pass
        if not (url.startswith("https://") or url.startswith("http://")):
            return self._send_json(400, {"ok": False, "error": "url invalide"})

        ref = (q.get("ref") or [DEFAULT_REF])[0]
        # Le Referer est restreint à un host propre (jamais interne).
        ref_host = urllib.parse.urlsplit(ref if "://" in ref else "https://" + ref).hostname or "northlive.lol"
        referer = f"https://{ref_host}/"
        # Le sidecar n'est plus un relais média : aucun Range, segment ou
        # binaire ne transite par Render. Seuls les manifests HLS texte sont
        # lus pour vérifier la disponibilité d'une source.
        path = urllib.parse.urlsplit(url).path.lower()
        if path.endswith((".ts", ".m4s", ".mp4", ".mp3", ".aac", ".m4a",
                          ".key", ".jpg", ".jpeg", ".png", ".webp", ".vtt",
                          ".mpd")):
            return self._send_json(410, {"ok": False, "error": "media_proxy_disabled"})
        headers = {
            "Referer": referer,
            "Origin": referer.rstrip("/"),
            "Accept": "application/vnd.apple.mpegurl, application/x-mpegURL, text/plain;q=0.9, */*;q=0.1",
        }

        up = session()
        try:
            with UP_SEM:
                r = up.get(url, headers=headers, timeout=(10, 15), stream=True,
                           allow_redirects=True)
        except Exception as e:
            return self._send_json(200, {"ok": False, "error": "upstream_fail",
                                         "reason": str(e)[:200]})

        try:
            if r.status_code >= 400:
                head = b""
                try:
                    head = next(r.iter_content(chunk_size=64), b"")
                except Exception:
                    pass
                return self._send_json(200, {"ok": False, "error": "upstream_http",
                                             "status": r.status_code,
                                             "body_head": head.decode("utf8", "ignore")})
            ctype = (r.headers.get("content-type") or "").lower()
            iterator = r.iter_content(chunk_size=64 * 1024)
            if not any(x in ctype for x in (
                "mpegurl", "m3u", "text/plain", "text/html", "application/json"
            )):
                # Certains nœuds annoncent le manifeste comme octet-stream :
                # on n'autorise ce cas que si le début du corps est #EXTM3U.
                first = next(iterator, b"")
                if b"#EXTM3U" not in first[:512]:
                    return self._send_json(410, {"ok": False, "error": "media_proxy_disabled"})
                chunks = [first]
            else:
                chunks = []
            total = sum(len(x) for x in chunks)
            for chunk in iterator:
                if not chunk:
                    continue
                total += len(chunk)
                if total > 2 * 1024 * 1024:
                    return self._send_json(413, {"ok": False, "error": "manifest_too_large"})
                chunks.append(chunk)
            body = b"".join(chunks)
            if b"#EXTM3U" not in body[:512]:
                return self._send_json(415, {"ok": False, "error": "manifest_required"})
            self.send_response(r.status_code)
            self.send_header("Content-Type", "application/vnd.apple.mpegurl")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
        finally:
            try:
                r.close()
            except Exception:
                pass


def main():
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    srv.daemon_threads = True
    print(f"[nl-sidecar] écoute 127.0.0.1:{PORT} · impersonate=chrome124", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
