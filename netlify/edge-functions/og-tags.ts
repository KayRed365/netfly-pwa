import type { Context } from "https://edge.netlify.com";

const API_BASE = "https://netfly-api.onrender.com";
const API_KEY = "netfly$404#581919";
const SITE_URL = "https://netflystreaming517.netlify.app";

const BOT_AGENTS = [
  "whatsapp", "telegrambot", "twitterbot", "facebookexternalhit",
  "linkedinbot", "slackbot", "discordbot", "googlebot", "bingbot"
];

function isBot(userAgent: string): boolean {
  const ua = userAgent.toLowerCase();
  return BOT_AGENTS.some(bot => ua.includes(bot));
}

function buildHtml(title: string, description: string, image: string, url: string): string {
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
  const pathname = url.pathname;

  try {
    if (pathname === "/movie") {
      const movieUrl = url.searchParams.get("url");
      if (!movieUrl) return context.next();

      const res = await fetch(`${API_BASE}/movies/details?url=${encodeURIComponent(movieUrl)}`, {
        headers: { "X-API-Key": API_KEY }
      });
      if (!res.ok) return context.next();

      const data = await res.json();
      const title = `${data.title} - Netfly Streaming`;
      const description = `🎬 Regardez ${data.title} sur Netfly, la plateforme de streaming premium.`;
      const image = data.cover || `${SITE_URL}/favicon.png`;

      return new Response(buildHtml(title, description, image, request.url), {
        headers: { "content-type": "text/html;charset=UTF-8" }
      });
    }

    if (pathname === "/series") {
      const name = url.searchParams.get("name");
      if (!name) return context.next();

      const cleanName = name.replace(/\s*-\s*Saison\s*\d+/i, "").trim();
      // resolve=0 : réponse rapide, sans résoudre les liens des épisodes
      const res = await fetch(`${API_BASE}/series/details?q=${encodeURIComponent(cleanName)}&max_seasons=1&resolve=0`, {
        headers: { "X-API-Key": API_KEY }
      });
      if (!res.ok) return context.next();

      const data = await res.json();
      const season = data.seasons?.[0];
      const title = `${data.series_name} - Netfly Streaming`;
      const description = `🎬 Regardez ${data.series_name} sur Netfly, la plateforme de streaming premium.`;
      const image = season?.cover || `${SITE_URL}/favicon.png`;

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
