import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Check, Download as DownloadIcon, Share } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import '@/styles/download.css';

/**
 * Page /download : les trois façons d'installer Netfly.
 * L'appareil de l'utilisateur est détecté et placé en premier, avec l'étiquette
 * « Pour toi ». Icônes SVG dessinées aux couleurs du thème (or Netfly).
 */

/**
 * QA 2026-12 : fini les « Bientôt disponible ». Les builds réels existent :
 * - APK Android/Android TV : route BFF même-origine (Phase 5.1 P0-4) qui
 *   streame l'alias R2 avec Content-Disposition: attachment — le
 *   téléchargement démarre vraiment sur tablette (l'URL r2.dev directe
 *   ouvrait un onglet puis le refermait sans rien télécharger) ;
 * - Windows : alias stable de la GitHub Release publique `native-latest`
 *   (setup NSIS ré-upchargé à chaque build avec le même nom).
 * Les variables d'environnement restent acceptées pour surcharger.
 */
const APK_URL = (import.meta.env.VITE_APK_URL as string | undefined) ||
  '/download/android/netfly-latest-arm64.apk';
const EXE_URL = (import.meta.env.VITE_EXE_URL as string | undefined) ||
  'https://github.com/KayRed365/netfly-native/releases/download/native-latest/Netfly-latest-x64-setup.exe';

type Platform = 'apple' | 'windows' | 'android';

function detect(): Platform {
  const ua = navigator.userAgent || '';
  const touch = navigator.maxTouchPoints > 0;
  // Phase 5.1 (P0-5) — le layout/l'offre ne dépendent plus du User-Agent seul :
  // les CAPACITÉS tactiles priment. Tablette Android en « mode bureau » : l'UA
  // perd « Android » (UA X11/Linux de Chrome desktop) mais garde maxTouchPoints.
  const touchMac = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1; // iPad récent
  const touchLinux = touch && /X11|Linux/.test(ua) && !/Windows|Macintosh|CrOS/.test(ua);
  if (/Android/i.test(ua) || touchLinux) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua) || touchMac || /Mac OS X/i.test(ua)) return 'apple';
  return 'windows';
}

function AppleMark({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M16.37 12.78c.02 2.5 2.19 3.33 2.21 3.34-.02.06-.35 1.2-1.15 2.37-.69 1.02-1.41 2.03-2.55 2.05-1.11.02-1.47-.66-2.75-.66-1.28 0-1.68.64-2.73.68-1.09.04-1.930-1.1-2.63-2.11-1.43-2.07-2.53-5.85-1.06-8.4.73-1.27 2.04-2.07 3.46-2.09 1.08-.02 2.09.72 2.75.72.66 0 1.89-.89 3.19-.76.54.02 2.07.22 3.050 1.65-.08.05-1.82 1.07-1.79 3.21zM14.3 4.9c.58-.71.98-1.7.87-2.69-.84.04-1.86.56-2.47 1.27-.54.62-1.01 1.63-.88 2.6.94.07 1.9-.47 2.48-1.18z" />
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

const CARDS: Card[] = [
  {
    id: 'apple',
    name: 'iPhone, iPad et Mac',
    sub: 'Application web, installée depuis Safari',
    perks: ['Aucun store nécessaire', "Icône sur l’écran d’accueil", 'Plein écran immersif'],
    icon: AppleMark,
    url: '',
    cta: 'Installer depuis Safari',
    steps: ['Ouvrez Netfly dans Safari', 'Touchez le bouton Partager', 'Choisissez « Sur l’écran d’accueil »'],
  },
  {
    id: 'windows',
    name: 'Windows',
    sub: 'Application de bureau (.exe)',
    perks: ['Jusqu’à la 4K', 'Plus de titres disponibles', 'Vrai plein écran'],
    icon: WindowsMark,
    url: EXE_URL,
    cta: 'Télécharger pour Windows',
  },
  {
    id: 'android',
    name: 'Android et Android TV',
    sub: 'Application mobile et TV (.apk)',
    perks: ['Jusqu’à la 4K', 'VF, VOSTFR et sous-titres', 'Compatible TV et box'],
    icon: AndroidMark,
    url: APK_URL,
    cta: 'Télécharger l’APK',
  },
];

export default function Download() {
  const mine = useMemo(detect, []);
  const ordered = useMemo(
    () => [...CARDS].sort((a, b) => (a.id === mine ? -1 : b.id === mine ? 1 : 0)),
    [mine]
  );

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
            Choisissez votre appareil. La même expérience, en plus grand.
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
                      <span>{p}</span>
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
                  /* Phase 5.1 (P0-4) — l'APK (même origine) : pas de
                     target=_blank (c'est l'onglet qui s'ouvrait puis se
                     refermait sans télécharger) + attribut download ; l'EXE
                     GitHub reste un lien externe classique. */
                  <a
                    href={card.url}
                    className="glass-button-primary mt-5 w-full justify-center"
                    {...(card.id === 'windows'
                      ? { target: '_blank', rel: 'noopener noreferrer' }
                      : { download: true })}
                  >
                    <DownloadIcon className="h-4 w-4" />
                    <span>{card.cta}</span>
                  </a>
                ) : null}
              </div>
            );
          })}
        </div>

        <p className="mx-auto mt-8 max-w-xl text-center text-[11px] text-white/40">
          Qualité maximale selon les titres disponibles. L'APK Android (téléphone, TV et box)
          est distribué via notre CDN R2 ; l'installeur Windows via la release GitHub publique.
        </p>
      </div>
    </div>
  );
}
