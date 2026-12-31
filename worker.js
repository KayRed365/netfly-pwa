const DYNAMIC_EXACT = new Set([
  "/health", "/ready", "/probe", "/extract", "/plugin-search", "/plugin-load",
  "/plugin-links", "/audio-extract", "/audio-status", "/stremio-streams",
  "/imdb-suggest"
]);
const DYNAMIC_PREFIXES = ["/api/", "/audio-stream/", "/download/android/"];

function isPublicHttpsUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" &&
      /^[a-z0-9][a-z0-9.-]*\\.[a-z]{2,}$/i.test(u.hostname) &&
      !/^(localhost|127\\.|10\\.|192\\.168\\.|172\\.(1[6-9]|2\\d|3[01])\\.|169\\.254\\.)/i.test(u.hostname);
  } catch {
    return false;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    // Never relay HLS manifests or media segments through Render or Workers.
    // The player must use the original source URL or an authorized R2 object.
    if (path === "/vstream" || path === "/vstream.m3u8") {
      return Response.json(
        { error: "media_proxy_disabled", message: "Use the original source or an authorized R2 object." },
        { status: 410, headers: { "Cache-Control": "no-store" } }
      );
    }

    // Channel logos: redirect to their original HTTPS origin. Image bytes never
    // pass through Render, Vercel, Supabase, or this Worker.
    if (path === "/api/v2/live/logo") {
      const target = url.searchParams.get("u") || "";
      if (!isPublicHttpsUrl(target)) return new Response("Invalid logo URL", { status: 400 });
      return Response.redirect(target, 302);
    }

    // Profile avatars are objects already stored in R2. Redirect to R2's public
    // object endpoint rather than relaying bytes through the application server.
    if (path === "/pfp" || path.startsWith("/pfp/")) {
      const subPath = path.slice("/pfp".length) || "/catalog.json";
      if (!/^\\/(?:catalog\\.json|icons\\/[0-9a-fA-F][0-9a-fA-F-]{7,71}\\.(?:png|webp|jpg|jpeg))$/.test(subPath)) {
        return new Response("Not found", { status: 404 });
      }
      return Response.redirect(env.PFP_BASE.replace(/\\/+$/, "") + subPath, 302);
    }

    // Public R2 media is served directly by its R2 public domain. This path is
    // only a canonical redirect; the Worker never downloads or relays objects.
    if (path.startsWith("/media/")) {
      const key = path.slice("/media/".length);
      if (!key || key.includes("..")) return new Response("Invalid media key", { status: 400 });
      return Response.redirect(env.MEDIA_BASE.replace(/\\/+$/, "") + "/" + key + url.search, 302);
    }

    const dynamic = DYNAMIC_EXACT.has(path) || DYNAMIC_PREFIXES.some((prefix) => path.startsWith(prefix));
    if (dynamic) {
      if (!env.BFF_ORIGIN) return new Response("BFF_ORIGIN is not configured", { status: 503 });
      const upstream = new URL(path + url.search, env.BFF_ORIGIN);
      const headers = new Headers(request.headers);
      headers.set("X-Forwarded-Host", url.host);
      headers.set("X-Forwarded-Proto", "https");
      return fetch(new Request(upstream, { method: request.method, headers, body: request.body, redirect: "manual" }));
    }

    return env.ASSETS.fetch(request);
  }
};
