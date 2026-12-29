/**
 * Lot 1.1 L1.2 — sélection MANUELLE d'un fichier torrent.
 *
 * Affichée quand le moteur renvoie `ambiguous` (plusieurs fichiers
 * correspondent au S/E demandé) ou `not_found` (aucun fichier dont le
 * titre correspond au titre demandé — L1.3 : jamais de fallback silencieux).
 * L'utilisateur choisit un index : le contrôleur re-prépare avec ce
 * `fileIndex` (validé strictement côté moteur : bornes + vidéo + non annexe).
 */

import { X, Film } from 'lucide-react';
import type { TorrentCandidate } from '@/lib/native-torrent';

export type PickerOutcome =
  | { status: 'ambiguous'; candidates: TorrentCandidate[]; message: string }
  | { status: 'not_found'; candidates: TorrentCandidate[]; message: string };

interface Props {
  outcome: PickerOutcome;
  label: string;
  busy: boolean;
  onPick: (fileIndex: number) => void;
  onCancel: () => void;
}

function fmtSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '?';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} Go`;
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} Mo`;
}

function shortName(name: string): string {
  const parts = name.split(/[\\/]/);
  return parts[parts.length - 1] || name;
}

export default function TorrentFilePicker({ outcome, label, busy, onPick, onCancel }: Props) {
  const title =
    outcome.status === 'ambiguous'
      ? 'Plusieurs fichiers correspondent — choisissez l\u2019épisode'
      : 'Aucun fichier ne correspond exactement au titre demandé';
  return (
    <>
      <div
        className="pb-veil"
        aria-hidden="true"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      />
      <div
        className="pb-srcmenu glass"
        role="dialog"
        aria-modal="true"
        aria-label="Sélection du fichier torrent"
        data-testid="torrent-file-picker"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <h4>{title}</h4>
        <p className="pb-audio-hint" data-testid="torrent-picker-message">
          {outcome.message}
        </p>
        <div className="pb-srccount">
          Torrent « {label} » — {outcome.candidates.length} fichier(s) vidéo :
        </div>
        {outcome.candidates.length === 0 ? (
          <p className="pb-audio-hint" data-testid="torrent-picker-empty">
            Aucun fichier vidéo lisible dans ce torrent.
          </p>
        ) : (
          <div style={{ maxHeight: 260, overflowY: 'auto', marginTop: 6 }}>
            {outcome.candidates.map((c) => (
              <button
                key={c.index}
                type="button"
                role="menuitem"
                className="pb-audio-row"
                data-testid={`torrent-file-${c.index}`}
                disabled={busy}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onPick(c.index)}
              >
                <span>
                  {shortName(c.name)}
                  <small>
                    {c.name.includes('/') || c.name.includes('\\') ? `${c.name} · ` : ''}
                    {fmtSize(c.size_bytes)}
                  </small>
                </span>
                {busy ? <Film className="h-4 w-4 animate-pulse" strokeWidth={1.75} /> : <Film className="h-4 w-4" strokeWidth={1.75} />}
              </button>
            ))}
          </div>
        )}
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 10, flexWrap: 'wrap' }}>
          <button type="button" className="glass-button" data-testid="torrent-picker-cancel" disabled={busy} onClick={onCancel}>
            <X className="h-4 w-4" strokeWidth={1.75} /> Annuler
          </button>
        </div>
      </div>
    </>
  );
}
