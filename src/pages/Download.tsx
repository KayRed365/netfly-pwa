import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Check, Download as DownloadIcon, Share } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';

/**
 * Page /download : les trois facons d'installer Netfly.
 * L'appareil de l'utilisateur est detecte et place en premier, avec l'etiquette
 * "Pour toi". Icones SVG dessinees aux couleurs du theme (or Netfly).
 */

const APK_URL = (import.meta.env.VITE_APK_URL as string | undefined) || '';
const EXE_URL = (import.meta.env.VITE_EXE_URL as string | undefined) || '';

type Platform = 'apple' | 'windows' | 'android';

function detect(): Platform {
  const ua = navigator.userAgent || '';
  const touchMac = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1; // iPad moderne
  if (/iPhone|iPad|iPod/i.test(ua) || touchMac || /Mac OS X/i.test(ua)) return 'apple';
  if (/Android/i.test(ua)) return 'android';
  return 'windows';
}

function AppleMark({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M16.37 12.78c.02 2.5 2.19 3.33 2.21 3.34-.02.06-.35 1.2-1.15 2.37-.69 1.02-1.41 2.03-2.55 2.05-1.11.02-1.47-.66-2.75-.66-1.28 0-1.68.64-2.73.68-1.09.04-1.93-1.1-2.63-2.11-1.43-2.07-2.53-5.85-1.06-8.4.73-1.27 2.04-2.07 3.46-2.09 1.08-.02 2.09.72 2.75.72.66 0 1.89-.89 3.19-.76.54.02 2.07.22 3.05 1.65-.08.05-1.82 1.07-1.79 3.21zM14.3 4.9c.58-.71.98-1.7.87-2.69-.84.04-1.86.56-2.47 1.27-.54.62-1.01 1.63-.88 2.6.94.07 1.9-.47 2.48-1.18z" />
    </svg>
  );
}

function WindowsMark({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M3 5.5l7.1-.97v6.86H3V5.5zm8.3-1.13L21 3v8.39h-9.7V4.37zM3 12.61h7.1v6.86L3 18.5v-5.89zm8.3 0H21V21l-9.7-1.37v-7.02z" />
    </svg>
  );
}

function AndroidMark({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M6.8 9.3h10.4v7.9c0 .6-.5 1.1-1.1 1.1h-.9v2.4c0 .7-.6 1.3-1.3 1.3s-1.3-.6-1.3-1.3v-2.4h-1.2v2.4c0 .7-.6 1.3-1.3 1.3s-1.3-.6-1.3-1.3v-2.4h-.9c-.6 0-1.1-.5-1.1-1.1V9.3zM4.3 9.3c.7 0 1.3.6 1.3 1.3v4.6c0 .7-.6 1.3-1.3 1.3S3 15.9 3 15.2v-4.6c0-.7.6-1.3 1.3-1.3zm15.4 0c.7 0 1.3.6 1.3 1.3v4.6c0 .7-.6 1.3-1.3 1.3s-1.3-.6-1.3-1.3v-4.6c0-.7.6-1.3 1.3-1.3zM15.5 3.3l1-1.6a.3.3 0 10-.5-.3l-1 1.7a6.6 6.6 0 00-4 0l-1-1.7a.3.3 0 10-.5.3l1 1.6A5.3 5.3 0 006.8 8h10.4a5.3 5.3 0 00-1.7-4.7zM9.8 5.9a.6.6 0 110-1.2.6.6 0 010 1.2zm4.4 0a.6.6 0 110-1.2.6.6 0 010 1.2z" />
    </svg>
  );
}

interface Card {
  id: Platform;
  name: string;
  sub: string;
  perks: string[];
  icon: (p: { className?: string }) => JSX.Element;
  url: string;
  cta: string;
  steps?: string[];
}

export default function Download() {
  const mine = useMemo(detect, []);

  const cards: Card[] = [
    {
      id: 'apple',
      name: 'iPhone, iPad et Mac',
      sub: 'Application web, installee depuis Safari',
      perks: ['Aucune installation depuis un store', 'Icone sur l&apos;ecran d&apos;accueil', 'Plein ecran immersif'],
      icon: AppleMark,
      url: '',
      cta: 'Installer depuis Safari',
      steps: ['Ouvrez Netfly dans Safari', 'Touchez le bouton Partager', 'Choisissez "Sur l\u2019ecran d\u2019accueil"'],
    },
    {
      id: 'windows',
      name: 'Windows',
      sub: 'Application de bureau (.exe)',
      perks: ['Jusqu&apos;a la 4K', 'Plus de sources disponibles', 'Vrai plein ecran'],
      icon: WindowsMark,
      url: EXE_URL,
      cta: 'Telecharger pour Windows',
    },
    {
      id: 'android',
      name: 'Android et Android TV',
      sub: 'Application mobile et TV (.apk)',
      perks: ['Jusqu&apos;a la 4K', 'Pistes VF et sous-titres', 'Compatible TV et box'],
      icon: AndroidMark,
      url: APK_URL,
      cta: 'Telecharger l&apos;APK',
    },
  ];

  const ordered = [...cards].sort((a, b) => (a.id === mine ? -1 : b.id === mine ? 1 : 0));

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <Link to="/" className="back-fab glass-icon" aria-label="Retour">
        <ArrowLeft className="h-5 w-5" strokeWidth={1.9} />
      </Link>

      <div className="page-x pad-safe-top pb-24 pt-10">
        <div className="mx-auto max-w-3xl text-center">
          <span className="glass-icon mx-auto mb-5 !h-16 !w-16">
            <DownloadIcon className="h-7 w-7 text-[var(--gold-bright)]" strokeWidth={1.6} />
          </span>
          <h1 className="hero-title animate-fade-in-up">
            Netfly, <span className="text-gold-gradient">partout.</span>
          </h1>
          <p className="mx-auto mt-3 max-w-lg text-[var(--fs-body)] text-white/65 animate-fade-in-up stagger-1">
            Choisissez votre appareil. L&apos;experience reste la meme, en plus grand.
          </p>
        </div>

        <div className="mx-auto mt-10 grid max-w-5xl gap-4 md:grid-cols-3">
          {ordered.map((card, i) => {
            const Icon = card.icon;
            const forYou = card.id === mine;
            return (
              <div
                key={card.id}
                className={`dl-card ${forYou ? 'mine' : ''} animate-fade-in-up stagger-${Math.min(i + 1, 3)}`}
              >
                {forYou && <span className="dl-foryou">Pour toi</span>}

                <span className="dl-ico">
                  <Icon className="h-7 w-7" />
                </span>

                <h2 className="mt-4 text-[var(--fs-row)] font-semibold">{card.name}</h2>
                <p className="mt-1 text-[var(--fs-meta)] text-white/55">{card.sub}</p>

                <ul className="dl-perks">
                  {card.perks.map((p) => (
                    <li key={p}>
                      <Check className="h-3.5 w-3.5 text-[var(--gold-bright)]" />
                      <span dangerouslySetInnerHTML={{ __html: p }} />
                    </li>
                  ))}
                </ul>

                {card.steps ? (
                  <ol className="dl-steps">
                    {card.steps.map((s, n) => (
                      <li key={s}>
                        <span className="dl-step-n">{n + 1}</span>
                        <span>{s}</span>
                        {n === 1 && <Share className="ml-1 inline h-3.5 w-3.5 text-white/50" />}
                      </li>
                    ))}
                  </ol>
                ) : card.url ? (
                  <a href={card.url} className="glass-button-primary mt-5 w-full justify-center" target="_blank" rel="noopener noreferrer">
                    <DownloadIcon className="h-4 w-4" />
                    <span dangerouslySetInnerHTML={{ __html: card.cta }} />
                  </a>
                ) : (
                  <span className="glass-button mt-5 w-full justify-center opacity-60" aria-disabled="true">
                    Bientot disponible
                  </span>
                )}
              </div>
            );
          })}
        </div>

        <p className="mx-auto mt-8 max-w-xl text-center text-[11px] text-white/40">
          Qualite maximale selon les titres disponibles. Les applications Windows et Android sont en cours de preparation.
        </p>
      </div>
    </div>
  );
}
