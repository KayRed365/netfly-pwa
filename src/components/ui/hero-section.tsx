import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Play, Info, Star, Clock, Volume2, VolumeX, Heart } from 'lucide-react';
import type { Movie } from '@/lib/api';

interface HeroSectionProps {
  movie: Movie | null;
  isLoading?: boolean;
}

export default function HeroSection({ movie, isLoading }: HeroSectionProps) {
  const [imageLoaded, setImageLoaded] = useState(false);
  const [isMuted, setIsMuted] = useState(true);

  useEffect(() => {
    setImageLoaded(false);
  }, [movie?.cover]);

  if (isLoading || !movie) {
    return (
      <section className="hero-section">
        <div className="skeleton absolute inset-0" />
        <div className="hero-gradient" />
        <div className="hero-content min-h-[60vh] animate-pulse">
          <div className="mb-4 h-8 w-48 rounded-lg bg-muted" />
          <div className="mb-4 h-12 w-96 rounded-lg bg-muted" />
          <div className="mb-6 h-24 w-full max-w-xl rounded-lg bg-muted" />
          <div className="flex gap-4">
            <div className="h-12 w-32 rounded-xl bg-muted" />
            <div className="h-12 w-32 rounded-xl bg-muted" />
          </div>
        </div>
      </section>
    );
  }

  const detailUrl = `/movie?url=${encodeURIComponent(movie.url)}`;

  return (
    <section className="hero-section">
      {/* Backdrop */}
      <div className="hero-backdrop">
        {!imageLoaded && <div className="skeleton absolute inset-0" />}
        <img
          src={movie.cover}
          alt={movie.title}
          className={`transition-opacity duration-700 ${imageLoaded ? 'opacity-100' : 'opacity-0'}`}
          onLoad={() => setImageLoaded(true)}
        />
      </div>

      {/* Gradient Overlay */}
      <div className="hero-gradient" />

      {/* Content */}
      <div className="hero-content min-h-[70vh] pt-32">
        {/* Quality Badge */}
        {movie.quality && (
          <span className="glass-badge mb-4 inline-block animate-fade-in-up">
            {movie.quality}
          </span>
        )}

        {/* Title */}
        <h1 className="mb-4 text-4xl font-bold leading-tight tracking-tight md:text-6xl animate-fade-in-up stagger-1">
          {movie.title}
        </h1>

        {/* Meta Info */}
        <div className="mb-4 flex flex-wrap items-center gap-3 text-sm animate-fade-in-up stagger-2">
          {movie.rating && movie.rating > 0 && (
            <span className="glass-badge flex items-center gap-1.5">
              <Star className="h-3.5 w-3.5 fill-primary text-primary" />
              {movie.rating.toFixed(1)}
            </span>
          )}
          {movie.vote_count && movie.vote_count > 0 && (
            <span className="glass-badge">{movie.vote_count.toLocaleString()} votes</span>
          )}
          {movie.likes && movie.likes > 0 && (
            <span className="glass-badge flex items-center gap-1.5">
              <Heart className="h-3.5 w-3.5 fill-primary text-primary" />
              {movie.likes.toLocaleString()}
            </span>
          )}
        </div>

        {/* Description */}
        {movie.description && (
          <p className="mb-8 line-clamp-3 max-w-xl text-lg text-muted-foreground animate-fade-in-up stagger-3">
            {movie.description.slice(0, 180)}...
          </p>
        )}

        {/* Actions */}
        <div className="flex flex-wrap gap-4 animate-fade-in-up stagger-4">
          <Link
            to={detailUrl}
            state={{ initialData: movie }}
            className="glass-button-primary !px-8 !py-4 text-lg"
          >
            <Play className="h-5 w-5 fill-current" />
            Regarder
          </Link>
          <Link
            to={detailUrl}
            state={{ initialData: movie }}
            className="glass-button !px-8 !py-4 text-lg"
          >
            <Info className="h-5 w-5" />
            Plus d'infos
          </Link>
        </div>
      </div>

      {/* Audio Control (decorative) */}
      <button
        onClick={() => setIsMuted(!isMuted)}
        className="glass-button !rounded-full !p-3 absolute bottom-8 right-8"
      >
        {isMuted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
      </button>
    </section>
  );
}
