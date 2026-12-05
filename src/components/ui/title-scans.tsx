import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import ScansSection from '@/components/ui/scans-section';
import { getTitle } from '@/lib/catalog';

/**
 * Section Scans d'une fiche /t/:token. Lit le jeton dans l'URL et le titre via getTitle
 * (même appel que la fiche, servi par le cache du navigateur). Ne rend rien hors d'une
 * fiche, ni quand aucun scan n'existe pour ce titre.
 */
export default function TitleScans() {
  const { token = '' } = useParams();
  const [names, setNames] = useState<{ title: string; original?: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setNames(null);
    if (!token) return;
    getTitle(token)
      .then((d) => !cancelled && d?.title && setNames({ title: d.title, original: d.original_title }))
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [token]);

  if (!names) return null;
  return <ScansSection title={names.title} originalTitle={names.original} />;
}
