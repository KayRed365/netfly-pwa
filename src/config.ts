/**
 * Configuration CENTRALE du front (PWA).
 * Le navigateur ne parle JAMAIS directement à l'API distante et ne contient AUCUNE clé :
 * il appelle `/api/...` (même origine), et la fonction Netlify `netlify/functions/api.mts`
 * relaie vers l'API en ajoutant la clé secrète côté serveur.
 *
 * Pour changer l'adresse de l'API : modifier UNE variable d'environnement Netlify -> API_UPSTREAM (voir .env.example).
 */
export const API_BASE_URL: string = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/+$/, '') || '/api';
