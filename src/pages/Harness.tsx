/**
 * Banc d'essai pour les tests de bout en bout.
 *
 * Le menu de durée et la liste de stickers ne sont atteignables que depuis une
 * salle Watch Party vivante (code, hôte, websocket). Impossible à piloter en CI
 * sans backend : ils n'étaient donc jamais couverts, et les régressions
 * « menu gris » / « clics fantômes » ne se voyaient qu'à l'écran.
 *
 * Cette page monte les deux composants isolément, avec des données figées.
 * Elle n'est atteignable que si VITE_E2E=1 (voir App.tsx) : elle n'existe pas
 * dans le build de production servi aux utilisateurs.
 */
import RoomTimer from '@/components/watch-party/RoomTimer';
import StickerImage from '@/components/watch-party/StickerImage';

// 1x1 transparent WEBP, en data: -> aucun réseau pendant les tests.
const WEBP =
  'data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==';
// URL .tgs factice : on vérifie le CHEMIN de rendu (animé), pas le décodage.
const TGS = 'https://example.invalid/pack/sticker.tgs';

export default function Harness() {
  const inThirtyMinutes = new Date(Date.now() + 30 * 60_000).toISOString();
  return (
    <div style={{ padding: 24, minHeight: '100vh', background: '#070707', color: '#fff' }}>
      <h1 data-testid="harness-title">Banc d'essai</h1>

      <section style={{ marginTop: 24 }} data-testid="harness-timer">
        <h2>Timer</h2>
        <RoomTimer
          roomId="e2e-room"
          mode="timed"
          expiresAt={inThirtyMinutes}
          canConfigure
        />
      </section>

      {/* Simule l'iframe du lecteur : le menu doit passer AU-DESSUS. */}
      <div
        data-testid="fake-player"
        style={{
          position: 'fixed', inset: 0, zIndex: 50,
          background: 'rgba(0,0,0,.25)', pointerEvents: 'none',
        }}
      />

      <section style={{ marginTop: 24, position: 'relative', zIndex: 60 }} data-testid="harness-stickers">
        <h2>Stickers</h2>
        <div style={{ display: 'flex', gap: 12 }}>
          <span data-testid="sticker-tgs"><StickerImage src={TGS} size={64} alt="sticker anime" /></span>
          <span data-testid="sticker-webp"><StickerImage src={WEBP} size={64} alt="sticker image" /></span>
        </div>
      </section>
    </div>
  );
}
