import type { Config, Context } from "@netlify/functions";

/**
 * Relais sécurisé vers l'API : le navigateur appelle /api/<chemin>, la clé reste ici (variable d'environnement).
 *   API_UPSTREAM  adresse de l'API (SEUL endroit à changer si elle déménage)
 *   API_KEY       clé secrète (jamais exposée au navigateur)
 * Uniquement des réponses JSON : aucun flux vidéo ne passe par ici.
 */
const ALLOWED = [
  /^\/search\/(movies|series)$/,
  /^\/movies\/(top|details)$/,
  /^\/series\/(top|details|episode)$/,
  /^\/live\/channels$/,
];

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export default async (req: Request, _context: Context) => {
  if (req.method !== "GET" && req.method !== "HEAD") return json(405, { success: false, error: "méthode interdite" });

  const upstream = (Netlify.env.get("API_UPSTREAM") || "").replace(/\/+$/, "");
  const key = Netlify.env.get("API_KEY") || "";
  if (!upstream || !key) return json(503, { success: false, error: "API non configurée (API_UPSTREAM / API_KEY)" });

  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api/, "");
  if (!ALLOWED.some((r) => r.test(path))) return json(404, { success: false, error: "introuvable" });

  const target = new URL(upstream + path);
  for (const [k, v] of url.searchParams) if (k !== "key" && v.length <= 500) target.searchParams.set(k, v);

  try {
    const r = await fetch(target, { headers: { "X-API-Key": key }, signal: AbortSignal.timeout(25000) });
    return new Response(r.body, {
      status: r.status,
      headers: { "content-type": r.headers.get("content-type") || "application/json", "cache-control": "public, max-age=30" },
    });
  } catch {
    return json(502, { success: false, error: "Upstream indisponible" });
  }
};

export const config: Config = { path: "/api/*", method: ["GET", "HEAD"] };
