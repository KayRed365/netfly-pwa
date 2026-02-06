import { useState } from 'react';
import { X, Shield, Crown, UserMinus, AlertTriangle } from 'lucide-react';
import { 
  RoomParticipant, 
  ParticipantPermissions,
  updateParticipantRole,
  kickParticipant,
} from '@/lib/watch-party';
import { toast } from 'sonner';

interface PermissionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  participant: RoomParticipant;
  roomId: string;
  isCurrentUserHost: boolean;
}

// Custom confirm dialog component (in-app style)
function ConfirmDialog({
  isOpen,
  title,
  message,
  confirmText,
  onConfirm,
  onCancel,
  isDanger,
}: {
  isOpen: boolean;
  title: string;
  message: string;
  confirmText: string;
  onConfirm: () => void;
  onCancel: () => void;
  isDanger?: boolean;
}) {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.85)' }}
      onClick={onCancel}
    >
      <div
        className="w-full max-w-sm rounded-2xl p-6 animate-scale-in text-center"
        style={{
          background: 'linear-gradient(180deg, rgba(38,38,40,0.98) 0%, rgba(22,22,24,0.99) 100%)',
          backdropFilter: 'blur(25px)',
          border: '1px solid rgba(255,255,255,0.1)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full ${
          isDanger ? 'bg-red-500/20' : 'bg-primary/20'
        }`}>
          <AlertTriangle className={`h-7 w-7 ${isDanger ? 'text-red-400' : 'text-primary'}`} />
        </div>
        <h3 className="mb-2 text-lg font-bold">{title}</h3>
        <p className="mb-6 text-sm text-muted-foreground">{message}</p>
        <div className="flex gap-3">
          <button
            onClick={onCancel}
            className="flex-1 py-3 rounded-xl bg-glass-hover font-medium hover:bg-white/10 transition-colors"
          >
            Annuler
          </button>
          <button
            onClick={onConfirm}
            className={`flex-1 py-3 rounded-xl font-medium transition-colors ${
              isDanger
                ? 'bg-red-500/20 text-red-400 hover:bg-red-500/30'
                : 'bg-primary text-primary-foreground hover:bg-primary/90'
            }`}
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}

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
    setPermissions((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  return (
    <>
      <div 
        className="fixed inset-0 z-[9999] flex items-center justify-center p-4"
        style={{ background: 'rgba(0,0,0,0.8)' }}
        onClick={onClose}
      >
        <div 
          className="w-full max-w-md rounded-2xl overflow-hidden animate-scale-in"
          style={{
            background: 'linear-gradient(180deg, rgba(28,28,30,0.95) 0%, rgba(18,18,20,0.98) 100%)',
            backdropFilter: 'blur(25px)',
            border: '1px solid rgba(255,255,255,0.1)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between p-4 border-b border-white/10">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/20">
                <Shield className="h-5 w-5 text-primary" />
              </div>
              <div>
                <h3 className="font-semibold">{participant.participant_name}</h3>
                <span className="text-xs text-muted-foreground">
                  Gérer les permissions
                </span>
              </div>
            </div>
            <button 
              onClick={onClose}
              className="p-2 rounded-full hover:bg-glass-hover transition-colors"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Content */}
          <div className="p-4 space-y-4">
            {/* Role Selection */}
            <div>
              <label className="text-sm font-medium mb-2 block">Rôle</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => setRole('admin')}
                  className={`p-3 rounded-xl flex items-center justify-center gap-2 transition-all ${
                    role === 'admin'
                      ? 'bg-primary/20 border-2 border-primary text-primary'
                      : 'bg-glass-hover border border-white/10 hover:border-white/20'
                  }`}
                >
                  <Crown className="h-4 w-4" />
                  Admin
                </button>
                <button
                  onClick={() => setRole('viewer')}
                  className={`p-3 rounded-xl flex items-center justify-center gap-2 transition-all ${
                    role === 'viewer'
                      ? 'bg-primary/20 border-2 border-primary text-primary'
                      : 'bg-glass-hover border border-white/10 hover:border-white/20'
                  }`}
                >
                  Spectateur
                </button>
              </div>
            </div>

            {/* Permissions */}
            {role === 'admin' && (
              <div className="space-y-3">
                <label className="text-sm font-medium">Permissions Admin</label>
                
                <div 
                  className={`p-3 rounded-xl flex items-center justify-between cursor-pointer transition-all ${
                    permissions.canControl ? 'bg-primary/10 border border-primary/30' : 'bg-glass-hover border border-white/10'
                  }`}
                  onClick={() => togglePermission('canControl')}
                >
                  <span className="text-sm">Contrôler le lecteur</span>
                  <div className={`w-10 h-6 rounded-full transition-all flex items-center ${
                    permissions.canControl ? 'bg-primary justify-end' : 'bg-white/20 justify-start'
                  }`}>
                    <div className="w-5 h-5 rounded-full bg-white m-0.5" />
                  </div>
                </div>

                <div 
                  className={`p-3 rounded-xl flex items-center justify-between cursor-pointer transition-all ${
                    permissions.canKick ? 'bg-primary/10 border border-primary/30' : 'bg-glass-hover border border-white/10'
                  }`}
                  onClick={() => togglePermission('canKick')}
                >
                  <span className="text-sm">Expulser des membres</span>
                  <div className={`w-10 h-6 rounded-full transition-all flex items-center ${
                    permissions.canKick ? 'bg-primary justify-end' : 'bg-white/20 justify-start'
                  }`}>
                    <div className="w-5 h-5 rounded-full bg-white m-0.5" />
                  </div>
                </div>

                <div 
                  className={`p-3 rounded-xl flex items-center justify-between cursor-pointer transition-all ${
                    permissions.canChangeMedia ? 'bg-primary/10 border border-primary/30' : 'bg-glass-hover border border-white/10'
                  }`}
                  onClick={() => togglePermission('canChangeMedia')}
                >
                  <span className="text-sm">Changer le contenu</span>
                  <div className={`w-10 h-6 rounded-full transition-all flex items-center ${
                    permissions.canChangeMedia ? 'bg-primary justify-end' : 'bg-white/20 justify-start'
                  }`}>
                    <div className="w-5 h-5 rounded-full bg-white m-0.5" />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="p-4 border-t border-white/10 flex gap-2">
            <button
              onClick={() => setShowKickConfirm(true)}
              disabled={isLoading}
              className="flex-1 py-3 rounded-xl bg-red-500/20 text-red-400 font-medium flex items-center justify-center gap-2 hover:bg-red-500/30 transition-colors disabled:opacity-50"
            >
              <UserMinus className="h-4 w-4" />
              Expulser
            </button>
            <button
              onClick={handleSave}
              disabled={isLoading}
              className="flex-1 py-3 rounded-xl bg-primary text-primary-foreground font-medium hover:bg-primary/90 transition-colors disabled:opacity-50"
            >
              {isLoading ? 'Sauvegarde...' : 'Sauvegarder'}
            </button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        isOpen={showKickConfirm}
        title="Expulser le participant ?"
        message={`Êtes-vous sûr de vouloir expulser ${participant.participant_name} de la room ?`}
        confirmText="Expulser"
        onConfirm={handleKick}
        onCancel={() => setShowKickConfirm(false)}
        isDanger
      />
    </>
  );
}
