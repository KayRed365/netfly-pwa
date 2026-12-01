import { useState } from 'react';
import { X, Shield, Crown, UserMinus, AlertTriangle, Eye } from 'lucide-react';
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
    <div className="wp-perm-overlay top" onClick={onCancel}>
      <div className="wp-perm-sheet sm" onClick={(e) => e.stopPropagation()}>
        <span className="wp-perm-ico danger mx-auto mb-4 !h-14 !w-14">
          <AlertTriangle className="h-6 w-6" />
        </span>
        <h3 className="mb-2 text-lg font-semibold">{title}</h3>
        <p className="mb-6 text-sm text-white/60">{message}</p>
        <div className="flex gap-3">
          <button onClick={onCancel} className="wp-btn-ghost">Annuler</button>
          <button onClick={onConfirm} className="wp-btn-danger">{confirmText}</button>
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
      <div className="wp-perm-overlay" onClick={onClose}>
        <div className="wp-perm-sheet" onClick={(e) => e.stopPropagation()}>
          <div className="wp-perm-head">
            <div className="flex items-center gap-3">
              <span className="wp-perm-ico">
                <Shield className="h-5 w-5" />
              </span>
              <div>
                <h3 className="font-semibold">{participant.participant_name}</h3>
                <span className="text-xs text-white/55">Gérer les permissions</span>
              </div>
            </div>
            <button onClick={onClose} className="glass-icon !h-9 !w-9" aria-label="Fermer">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-4 p-4">
            <div>
              <label className="mb-2 block text-sm font-medium text-white/80">Rôle</label>
              <div className="grid grid-cols-2 gap-2">
                <button onClick={() => setRole('admin')} className={`wp-perm-choice ${role === 'admin' ? 'on' : ''}`}>
                  <Crown className="h-4 w-4" /> Admin
                </button>
                <button onClick={() => setRole('viewer')} className={`wp-perm-choice ${role === 'viewer' ? 'on' : ''}`}>
                  <Eye className="h-4 w-4" /> Spectateur
                </button>
              </div>
            </div>

            {role === 'admin' && (
              <div className="space-y-2">
                <label className="block text-sm font-medium text-white/80">Permissions</label>
                {PERMS.map(({ key, label }) => (
                  <div
                    key={key}
                    role="switch"
                    aria-checked={!!permissions[key]}
                    tabIndex={0}
                    className={`wp-perm-row ${permissions[key] ? 'on' : ''}`}
                    onClick={() => togglePermission(key)}
                    onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && togglePermission(key)}
                  >
                    <span>{label}</span>
                    <span className="wp-switch" />
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="wp-perm-foot">
            <button onClick={() => setShowKickConfirm(true)} disabled={isLoading} className="wp-btn-danger">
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
