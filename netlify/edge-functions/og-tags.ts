import type { Context } from "https://edge.netlify.com";

// Mêmes variables d'environnement Netlify que la fonction /api (API_UPSTREAM, API_KEY) : un seul endroit à modifier.
const API_BASE = () => (Netlify.env.get("API_UPSTREAM") || "").replace(/\/+$/, "");
const API_KEY = () => Netlify.env.get("API_KEY") || "";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
const safeImg = (u: unknown, fallback: string) => (typeof u === "string" && /^https:\/\//.test(u) ? u : fallback);

const BOT_AGENTS = [
  "whatsapp", "telegrambot", "twitterbot", "facebookexternalhit",
  "linkedinbot", "slackbot", "discordbot", "googlebot", "bingbot"
];

function isBot(userAgent: string): boolean {
  const ua = userAgent.toLowerCase();
  return BOT_AGENTS.some(bot => ua.includes(bot));
}

function buildHtml(t: string, d: string, i: string, u: string): string {
  const title = esc(t), description = esc(d), image = esc(i), url = esc(u);
  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <title>${title}</title>
  <meta name="description" content="${description}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Netfly Streaming" />
  <meta property="og:title" content="${title}" />
  <meta property="og:description" content="${description}" />
  <meta property="og:image" content="${image}" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:url" content="${url}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${title}" />
  <meta name="twitter:description" content="${description}" />
  <meta name="twitter:image" content="${image}" />
</head>
<body></body>
</html>`;
}

export default async function handler(request: Request, context: Context) {
  const userAgent = request.headers.get("user-agent") || "";

  if (!isBot(userAgent)) {
    return context.next();
  }

  const url = new URL(request.url);
  const SITE_URL = url.origin;
  if (!API_BASE() || !API_KEY()) return context.next();
  const pathname = url.pathname;

  try {
    if (pathname === "/movie") {
      const movieUrl = url.searchParams.get("url");
      if (!movieUrl) return context.next();

      const res = await fetch(`${API_BASE()}/movies/details?url=${encodeURIComponent(movieUrl)}`, {
        headers: { "X-API-Key": API_KEY() }
      });
      if (!res.ok) return context.next();

      const data = await res.json();
      const title = `${data.title} - Netfly Streaming`;
      const description = `🎬 Regardez ${data.title} sur Netfly, la plateforme de streaming premium.`;
      const image = safeImg(data.cover, `${SITE_URL}/favicon.png`);

      return new Response(buildHtml(title, description, image, request.url), {
        headers: { "content-type": "text/html;charset=UTF-8" }
      });
    }

    if (pathname === "/series") {
      const name = url.searchParams.get("name");
      if (!name) return context.next();

      const cleanName = name.replace(/\s*-\s*Saison\s*\d+/i, "").trim();
      // resolve=0 : réponse rapide, sans résoudre les liens des épisodes
      const res = await fetch(`${API_BASE()}/series/details?q=${encodeURIComponent(cleanName)}&max_seasons=1&resolve=0`, {
        headers: { "X-API-Key": API_KEY() }
      });
      if (!res.ok) return context.next();

      const data = await res.json();
      const season = data.seasons?.[0];
      const title = `${data.series_name} - Netfly Streaming`;
      const description = `🎬 Regardez ${data.series_name} sur Netfly, la plateforme de streaming premium.`;
      const image = safeImg(season?.cover, `${SITE_URL}/favicon.png`);

      return new Response(buildHtml(title, description, image, request.url), {
        headers: { "content-type": "text/html;charset=UTF-8" }
      });
    }
  } catch {
    return context.next();
  }

  return context.next();
}

export const config = {
  path: ["/movie", "/series"]
};
