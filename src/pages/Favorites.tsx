import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Heart, X } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import { getFavorites, toggleFavorite, type FavoriteItem } from '@/lib/api';

/** Un favori ajoute depuis la nouvelle fiche est deja /t/nf_... ; les anciens
 *  favoris gardent l'ancienne route pour ne rien casser. */
function hrefFor(item: FavoriteItem) {
  if (item.url.startsWith('/')) return item.url;
  const route = item.type === 'series' ? '/series' : '/movie';
  return `${route}?url=${encodeURIComponent(item.url)}`;
}

export default function Favorites() {
  const [favorites, setFavorites] = useState<FavoriteItem[]>([]);

  useEffect(() => {
    setFavorites(getFavorites());
  }, []);

  const remove = (item: FavoriteItem) => {
    toggleFavorite({ type: item.type, url: item.url, title: item.title, cover: item.cover });
    setFavorites(getFavorites());
  };

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      <div className="pad-safe-top pb-16">
        <div className="page-x pt-6">
          <h1 className="hero-title !text-[clamp(26px,1.6vw+16px,44px)]">Ma liste</h1>
          <p className="mt-1 text-[var(--fs-meta)] text-muted-foreground">
            {favorites.length} titre{favorites.length !== 1 ? 's' : ''}
          </p>
        </div>

        {favorites.length > 0 ? (
          <div className="grid-fluid mt-7">
            {favorites.map((item, index) => (
              <div
                key={item.url}
                className="media-card group relative animate-fade-in-up"
                style={{ animationDelay: `${(index % 12) * 0.04}s` }}
              >
                <Link to={hrefFor(item)} className="block">
                  <div className="media-card-image-wrapper">
                    <img
                      src={item.cover || '/placeholder.svg'}
                      alt={item.title}
                      loading="lazy"
                      decoding="async"
                      className="media-card-image"
                      onError={(e) => ((e.currentTarget as HTMLImageElement).src = '/placeholder.svg')}
                    />
                    <span className="glass-badge absolute bottom-2 left-2 !text-[10px]">
                      {item.type === 'series' ? 'Série' : 'Film'}
                    </span>
                  </div>
                  <div className="media-card-info">
                    <h3 className="media-card-title">{item.title}</h3>
                  </div>
                </Link>
                <button
                  onClick={() => remove(item)}
                  className="glass-icon absolute right-2 top-2 !h-8 !w-8 opacity-0 transition-opacity duration-300 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                  aria-label={`Retirer ${item.title} de ma liste`}
                >
                  <X className="h-4 w-4" strokeWidth={1.9} />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="page-x flex flex-col items-center py-24 text-center">
            <span className="glass-icon mb-5 !h-16 !w-16">
              <Heart className="h-7 w-7 text-[var(--gold-bright)]" strokeWidth={1.6} />
            </span>
            <h2 className="row-title">Votre liste est vide</h2>
            <p className="mt-2 max-w-sm text-[var(--fs-body)] text-muted-foreground">
              Ajoutez des films et des séries avec le bouton « Ma liste » sur leur fiche.
            </p>
            <Link to="/browse" className="glass-button-primary mt-6" style={{ padding: '11px 24px' }}>
              Explorer le catalogue
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
