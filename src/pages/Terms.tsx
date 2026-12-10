import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import { TERMS_VERSION } from '@/lib/terms';
import '@/styles/profiles.css';

export { TERMS_VERSION };

const SECTIONS: Array<{ title: string; body: string[] }> = [
  {
    title: '1. Objet',
    body: [
      "Netfly est une application de lecture multimédia (site web, application Windows et Android). Elle permet d'organiser un catalogue, de gérer des profils, de lire des flux et de regarder du contenu à plusieurs (Watch Party).",
      "En créant un compte ou en utilisant Netfly, tu acceptes les présentes conditions. Si tu ne les acceptes pas, n'utilise pas le service.",
    ],
  },
  {
    title: '2. Netfly n\'héberge aucun contenu vidéo',
    body: [
      "Netfly ne stocke, ne téléverse et ne diffuse aucun film, épisode ou programme sur ses propres serveurs. Les flux lus proviennent de services tiers indépendants de Netfly.",
      "Les métadonnées affichées (titres, affiches, résumés, classifications) proviennent de bases publiques comme IMDb et TMDB.",
    ],
  },
  {
    title: '3. Extensions et dépôts tiers',
    body: [
      "L'application native permet d'activer des dépôts d'extensions maintenus par des tiers. Netfly ne les crée pas, ne les contrôle pas et ne garantit ni leur disponibilité, ni leur légalité, ni leur sécurité.",
      "Tu choisis seul les dépôts que tu actives ou ajoutes. Tu es responsable de vérifier que leur usage est autorisé dans ton pays, et de n'accéder qu'à du contenu que tu as le droit de regarder.",
      "Netfly peut désactiver par défaut ou retirer de la liste intégrée tout dépôt signalé comme illicite.",
    ],
  },
  {
    title: '4. Usage autorisé',
    body: [
      "Tu t'engages à ne pas utiliser Netfly pour porter atteinte aux droits d'auteur ou aux droits voisins, ni pour diffuser publiquement du contenu protégé, y compris via une Watch Party.",
      "Sont aussi interdits : contourner les protections du service, automatiser des requêtes abusives, partager ton compte de manière commerciale, et publier dans le chat des contenus illicites, haineux, violents ou à caractère sexuel impliquant des mineurs.",
    ],
  },
  {
    title: '5. Compte, profils et sécurité',
    body: [
      "Un compte peut contenir jusqu'à 5 profils. Le titulaire du compte est responsable de l'usage fait par chaque profil, y compris les profils Enfant.",
      "La double authentification (code TOTP) est obligatoire. Garde ton mot de passe, ton application d'authentification et ton PIN parent confidentiels.",
      "Le contrôle parental s'appuie sur les classifications publiques des titres. Il réduit l'exposition à du contenu inadapté mais ne garantit pas un filtrage parfait. La surveillance d'un adulte reste nécessaire.",
    ],
  },
  {
    title: '6. Données personnelles',
    body: [
      "Données conservées : pseudonyme, empreinte du mot de passe (bcrypt), secret de double authentification, appareils connectés, profils et leurs réglages, historique de lecture, liste « Continuer à regarder » et dépôts d'extensions choisis.",
      "Finalité : faire fonctionner ton compte et synchroniser tes profils entre tes appareils. Aucune donnée n'est vendue ni utilisée à des fins publicitaires.",
      "La sauvegarde Google Drive est facultative. Elle utilise uniquement le dossier caché de l'application (drive.appdata), et ton contenu y est chiffré en AES-256-GCM avant envoi.",
      "Tu peux demander l'accès, la rectification ou la suppression de tes données, conformément au RGPD. La suppression d'un compte efface définitivement ses profils, appareils, sessions, historique et dépôts.",
    ],
  },
  {
    title: '7. Watch Party',
    body: [
      "Une salle est accessible à toute personne disposant de son code. N'y partage pas de données personnelles.",
      "Les messages, réactions et stickers d'une salle sont conservés jusqu'à son expiration, puis supprimés.",
    ],
  },
  {
    title: '8. Disponibilité et responsabilité',
    body: [
      "Netfly est fourni tel quel, sans garantie de disponibilité continue. Les sources tierces peuvent disparaître ou changer à tout moment.",
      "Dans les limites autorisées par la loi, Netfly n'est pas responsable du contenu des sources tierces ni de l'usage qui en est fait par l'utilisateur.",
    ],
  },
  {
    title: '9. Signalement',
    body: [
      "Un titulaire de droits qui estime qu'un dépôt intégré par défaut porte atteinte à ses droits peut le signaler. Le dépôt sera examiné et retiré de la liste intégrée si le signalement est fondé.",
    ],
  },
  {
    title: '10. Modifications',
    body: [
      "Ces conditions peuvent évoluer. En cas de changement important, une nouvelle acceptation te sera demandée avant d'utiliser les extensions.",
    ],
  },
];

export default function Terms() {
  return (
    <>
      <Navbar />
      <div className="set-page">
        <Link to="/" className="pf-btn mb-5 inline-flex">
          <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
          Retour
        </Link>
        <h1 className="mb-1 text-2xl font-semibold">Conditions d'utilisation</h1>
        <p className="mb-8 text-[13px] text-white/45">Version du {TERMS_VERSION.split('-').reverse().join('/')}</p>
        {SECTIONS.map((s) => (
          <section key={s.title} className="set-sec">
            <h2>{s.title}</h2>
            <div className="set-card space-y-3 py-4 text-[14px] leading-relaxed text-white/75">
              {s.body.map((p, i) => <p key={i}>{p}</p>)}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
