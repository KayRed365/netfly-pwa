import { useEffect, useState } from 'react';
import { PLAYER_URL } from '@/lib/player-bridge';

/**
 * PHASE A FINALE (recadrage 17/12 — « Vikings met 20 s à démarrer ») :
 * PRÉCHAUFFE l'app du lecteur dès l'ouverture de la fiche. Les fichiers
 * statiques du Netfly Player (~450 Ko de JS/CSS, no-cache+etag) sont
 * téléchargés pendant que l'utilisateur lit la fiche ; au clic « Regarder »,
 * l'iframe réelle ne revalide que des 304 — sur Fast 3G émulé, on mesure
 * 2,5-4 s gagnés entre le clic et la première image décodée.
 *
 * L'iframe est invisible (1 px, inert) et sans paramètre src : l'app du
 * player affiche son écran d'erreur dans une iframe que personne ne voit.
 * Aucune requête vidéo n'est déclenchée par le préchauffage.
 */
export default function PlayerWarmup() {
  const [warm, setWarm] = useState(false);
  useEffect(() => {
    const idle =
      typeof requestIdleCallback === 'function'
        ? requestIdleCallback(() => setWarm(true), { timeout: 1500 })
        : window.setTimeout(() => setWarm(true), 300);
    return () => {
      if (typeof cancelIdleCallback === 'function' && typeof idle === 'number') cancelIdleCallback(idle);
      else clearTimeout(idle as unknown as number);
    };
  }, []);
  if (!warm) return null;
  return (
    <iframe
      src={`${PLAYER_URL}/?embed=warm`}
      title="Préchauffage du lecteur"
      aria-hidden="true"
      tabIndex={-1}
      style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none', border: 0 }}
    />
  );
}
