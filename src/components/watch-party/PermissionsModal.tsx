import { useState } from 'react';
import { X, Shield, Crown, Eye, UserMinus, AlertTriangle } from 'lucide-react';
import {
  RoomParticipant,
  ParticipantPermissions,
  updateParticipantRole,
  kickParticipant,
} from '@/lib/watch-party';
import { toast } from 'sonner';
import '@/styles/watch-party-room-v2.css';

interface PermissionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  participant: RoomParticipant;
  roomId: string;
  isCurrentUserHost: boolean;
}

function ConfirmDialog({
  isOpen,
  title,
  message,
  confirmText,
  onConfirm,
  onCancel,
}: {
  isOpen: boolean;
  title: string;
  message: string;
  confirmText: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!isOpen) return null;

  return (
    <div className="wp-modal !z-[10000]" role="alertdialog" aria-modal="true" onClick={onCancel}>
      <div className="wp-sheet glass text-center" onClick={(e) => e.stopPropagation()}>
        <span className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-[rgba(229,35,31,0.14)]">
          <AlertTriangle className="h-7 w-7 text-[#ff6b68]" />
        </span>
        <h3 className="mb-2 text-lg font-semibold">{title}</h3>
        <p className="mb-6 text-sm text-white/60">{message}</p>
        <div className="flex gap-3">
          <button onClick={onCancel} className="glass-button flex-1 justify-center">
            Annuler
          </button>
          <button onClick={onConfirm} className="wp-danger flex-1">
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}

const PERMS: { key: keyof ParticipantPermissions; label: string }[] = [
  { key: 'canControl', label: 'Contrôler la lecture' },
  { key: 'canKick', label: 'Expulser des membres' },
  { key: 'canChangeMedia', label: 'Changer le contenu' },
];

export default function PermissionsModal({
  isOpen,
  onClose,
  participant,
  roomId,
  isCurrentUserHost,
}: PermissionsModalProps) {
  const [permissions, setPermissions] = useState<ParticipantPermissions>(participant.permissions);
  const [role, setRole] = useState<'admin' | 'viewer'>(
    participant.role === 'host' ? 'admin' : participant.role
  );
  const [isLoading, setIsLoading] = useState(false);
  const [showKickConfirm, setShowKickConfirm] = useState(false);

  if (!isOpen) return null;

  const handleSave = async () => {
    if (!isCurrentUserHost) return;
    setIsLoading(true);
    const success = await updateParticipantRole(roomId, participant.participant_id, role, permissions);
    setIsLoading(false);
    if (success) {
      toast.success('Permissions mises à jour');
      onClose();
    } else {
      toast.error('Erreur lors de la mise à jour');
    }
  };

  const handleKick = async () => {
    if (!isCurrentUserHost) return;
    setIsLoading(true);
    const success = await kickParticipant(roomId, participant.participant_id);
    setIsLoading(false);
    setShowKickConfirm(false);
    if (success) {
      toast.success(`${participant.participant_name} a été expulsé`);
      onClose();
    } else {
      toast.error("Erreur lors de l'expulsion");
    }
  };

  const togglePermission = (key: keyof ParticipantPermissions) => {
    setPermissions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <>
      <div className="wp-modal" role="dialog" aria-modal="true" onClick={onClose}>
        <div className="wp-sheet glass" onClick={(e) => e.stopPropagation()}>
          <div className="mb-5 flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[rgba(210,174,109,0.14)]">
                <Shield className="h-5 w-5 text-[#f0d28f]" />
              </span>
              <div className="min-w-0">
                <h3 className="truncate font-semibold">{participant.participant_name}</h3>
                <span className="text-xs text-white/55">Gérer les permissions</span>
              </div>
            </div>
            <button onClick={onClose} className="glass-icon !h-9 !w-9" aria-label="Fermer">
              <X className="h-4 w-4" />
            </button>
          </div>

          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-white/45">Rôle</p>
          <div className="mb-5 grid grid-cols-2 gap-2">
            <button onClick={() => setRole('admin')} className={`wp-role ${role === 'admin' ? 'on' : ''}`}>
              <Crown className="h-4 w-4" /> Admin
            </button>
            <button onClick={() => setRole('viewer')} className={`wp-role ${role === 'viewer' ? 'on' : ''}`}>
              <Eye className="h-4 w-4" /> Spectateur
            </button>
          </div>

          {role === 'admin' && (
            <>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-white/45">Permissions</p>
              <div className="mb-5 flex flex-col gap-2">
                {PERMS.map(({ key, label }) => (
                  <button
                    key={key}
                    onClick={() => togglePermission(key)}
                    className={`wp-perm-row ${permissions[key] ? 'on' : ''}`}
                    role="switch"
                    aria-checked={!!permissions[key]}
                  >
                    <span>{label}</span>
                    <span className="wp-switch" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </>
          )}

          <div className="flex gap-2">
            <button onClick={() => setShowKickConfirm(true)} disabled={isLoading} className="wp-danger flex-1">
              <UserMinus className="h-4 w-4" /> Expulser
            </button>
            <button
              onClick={handleSave}
              disabled={isLoading}
              className="glass-button-primary flex-1 justify-center disabled:opacity-50"
            >
              {isLoading ? 'Enregistrement…' : 'Enregistrer'}
            </button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        isOpen={showKickConfirm}
        title="Expulser ce participant ?"
        message={`${participant.participant_name} sera retiré de la salle.`}
        confirmText="Expulser"
        onConfirm={handleKick}
        onCancel={() => setShowKickConfirm(false)}
      />
    </>
  );
}
