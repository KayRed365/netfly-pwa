import { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Loader2, ShieldCheck, Copy, Check } from 'lucide-react';
import { signup, login, verifyTotp, confirmTotp, humanError, type AuthResult } from '@/lib/account';
import { setAccount } from '@/hooks/use-account';
import '@/styles/account.css';

type Mode = 'login' | 'signup' | 'totp' | 'enrol';

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

export default function AuthDialog({ open, onOpenChange }: Props) {
  const [mode, setMode] = useState<Mode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [secret, setSecret] = useState('');
  const [otpauth, setOtpauth] = useState('');
  const [pendingUser, setPendingUser] = useState<AuthResult extends infer R ? never : never>(null as never);
  const [copied, setCopied] = useState(false);

  function reset() {
    setPassword('');
    setCode('');
    setError('');
    setBusy(false);
    setCopied(false);
  }

  function closeVerified(user: { username: string; avatar: Record<string, unknown> }) {
    setAccount(user as never);
    onOpenChange(false);
    setMode('login');
    setSecret('');
    setOtpauth('');
    reset();
  }

  function handle(res: AuthResult) {
    setBusy(false);
    if (res.ok) {
      if (res.enrolmentPending || res.totpSecret) {
        setSecret(res.totpSecret || '');
        setOtpauth(res.otpauth || '');
        setPendingUser(res.user as never);
        setMode('enrol');
        return;
      }
      closeVerified(res.user as never);
      return;
    }
    if ('totpRequired' in res) {
      setMode('totp');
      setError('');
      return;
    }
    setError(humanError(res.error));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    if (mode === 'signup') handle(await signup(username.trim(), password));
    else if (mode === 'totp') handle(await verifyTotp(username.trim(), password, code));
    else handle(await login(username.trim(), password));
  }

  async function confirmFirstCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await confirmTotp(code);
    setBusy(false);
    if (res.ok) {
      closeVerified(res.user as never);
      return;
    }
    setError('error' in res ? humanError(res.error) : humanError('code_invalide'));
  }

  const qr = otpauth
    ? `https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(otpauth)}`
    : '';

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        // On ne ferme pas l'enrolement avant validation du premier code : sinon
        // le compte existerait sans que l'utilisateur ait confirmé le QR.
        if (!v && mode === 'enrol') return;
        onOpenChange(v);
        if (!v) {
          setMode('login');
          reset();
        }
      }}
    >
      <DialogContent className="acc-dialog">
        <DialogHeader>
          <DialogTitle className="text-center text-lg">
            {mode === 'signup' && 'Créer un compte Netfly'}
            {mode === 'login' && 'Se connecter'}
            {mode === 'totp' && 'Vérification en deux étapes'}
            {mode === 'enrol' && 'Active ta double authentification'}
          </DialogTitle>
        </DialogHeader>

        {mode === 'enrol' ? (
          <form onSubmit={confirmFirstCode} className="acc-enrol">
            <span className="glass-icon mx-auto !h-14 !w-14">
              <ShieldCheck className="h-6 w-6 text-[var(--gold-bright)]" strokeWidth={1.6} />
            </span>
            <p className="mt-4 text-center text-sm text-white/70">
              Scanne ce QR dans Google Authenticator, Authy ou équivalent, puis saisis le code à 6 chiffres.
              Le compte ne sera utilisable qu'après cette validation.
            </p>
            {qr && <img src={qr} alt="QR code TOTP Netfly" className="acc-qr" width={180} height={180} />}
            <div className="acc-secret">
              <code>{secret}</code>
              <button
                type="button"
                className="acc-copy"
                onClick={() => {
                  navigator.clipboard?.writeText(secret).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1600);
                  });
                }}
                aria-label="Copier le secret"
              >
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              </button>
            </div>
            <label className="acc-label mt-4" htmlFor="acc-enrol-code">Code de l'application</label>
            <input
              id="acc-enrol-code"
              className="acc-input acc-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="000000"
              maxLength={6}
              required
              autoFocus
            />
            {error && <p className="acc-error">{error}</p>}
            <button type="submit" className="glass-button-primary mt-5 w-full justify-center" disabled={busy || code.length !== 6}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Valider et entrer dans Netfly
            </button>
            <p className="mt-2 text-center text-[11px] text-white/40">
              Ce secret ne sera plus jamais affiché après validation.
            </p>
          </form>
        ) : (
          <form onSubmit={submit} className="acc-form">
            {mode !== 'totp' && (
              <>
                <label className="acc-label" htmlFor="acc-user">Pseudo</label>
                <input
                  id="acc-user"
                  className="acc-input"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  placeholder="ton_pseudo"
                  maxLength={24}
                  required
                />
                <label className="acc-label" htmlFor="acc-pass">Mot de passe</label>
                <input
                  id="acc-pass"
                  className="acc-input"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  placeholder="8 caractères minimum"
                  required
                />
              </>
            )}

            {mode === 'totp' && (
              <>
                <p className="mb-3 text-center text-sm text-white/65">
                  Nouvel appareil détecté. Saisis le code à 6 chiffres de ton application d'authentification.
                </p>
                <input
                  className="acc-input acc-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="000000"
                  maxLength={6}
                  required
                  autoFocus
                />
              </>
            )}

            {error && <p className="acc-error">{error}</p>}

            <button type="submit" className="glass-button-primary mt-4 w-full justify-center" disabled={busy}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {mode === 'signup' ? 'Créer mon compte' : mode === 'totp' ? 'Vérifier' : 'Se connecter'}
            </button>

            {mode !== 'totp' && (
              <button
                type="button"
                className="acc-switch"
                onClick={() => {
                  setMode(mode === 'signup' ? 'login' : 'signup');
                  setError('');
                }}
              >
                {mode === 'signup' ? "J'ai déjà un compte" : 'Pas encore de compte ? En créer un'}
              </button>
            )}
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
