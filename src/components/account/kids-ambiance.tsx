import { useEffect } from 'react';
import { useProfile } from '@/hooks/use-profile';
import '@/styles/kids.css';

/**
 * Pose <html data-kids> quand le profil actif est un profil Enfant. C'est ce
 * marqueur qui declenche toute l'ambiance pastel de kids.css. Aucun rendu
 * visible : composant monte une fois dans App.
 */
export default function KidsAmbiance() {
  const { isKid } = useProfile();
  useEffect(() => {
    const root = document.documentElement;
    if (isKid) root.setAttribute('data-kids', '1');
    else root.removeAttribute('data-kids');
    return () => root.removeAttribute('data-kids');
  }, [isKid]);
  return null;
}
