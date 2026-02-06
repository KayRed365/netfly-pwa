import { useState, useEffect } from 'react';
import { Heart, Trash2 } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import MediaCard from '@/components/ui/media-card';
import { getFavorites, toggleFavorite, type FavoriteItem } from '@/lib/api';

export default function Favorites() {
  const [favorites, setFavorites] = useState<FavoriteItem[]>([]);

  useEffect(() => {
    setFavorites(getFavorites());
  }, []);

  const handleRemove = (item: FavoriteItem) => {
    toggleFavorite({
      type: item.type,
      url: item.url,
      title: item.title,
      cover: item.cover,
    });
    setFavorites(getFavorites());
  };

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      <div className="container mx-auto px-4 pt-24 pb-16 md:px-8">
        {/* Header */}
        <div className="mb-8">
          <h1 className="mb-2 text-3xl font-bold md:text-4xl">Ma Liste</h1>
          <p className="text-muted-foreground">
            {favorites.length} &eacute;l&eacute;ment{favorites.length !== 1 ? 's' : ''} dans votre liste
          </p>
        </div>

        {/* Content */}
        {favorites.length > 0 ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {favorites.map((item, index) => (
              <div
                key={item.url}
                className="animate-fade-in-up group relative"
                style={{ animationDelay: `${index * 0.05}s` }}
              >
                <MediaCard
                  type={item.type}
                  title={item.title}
                  url={item.url}
                  cover={item.cover}
                />
                <button
                  onClick={() => handleRemove(item)}
                  className="absolute right-2 top-2 z-10 rounded-full bg-destructive p-2 text-destructive-foreground opacity-0 transition-opacity group-hover:opacity-100"
                  title="Retirer de ma liste"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="py-20 text-center">
            <Heart className="mx-auto mb-4 h-16 w-16 text-muted-foreground" />
            <p className="text-lg text-muted-foreground">Votre liste est vide</p>
            <p className="mt-2 text-sm text-muted-foreground">
              Ajoutez des films et s&eacute;ries &agrave; votre liste pour les retrouver ici
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
