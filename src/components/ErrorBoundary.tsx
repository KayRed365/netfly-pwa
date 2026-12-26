import { Component, type ErrorInfo, type ReactNode } from 'react';

/**
 * Phase 3.5 (Blocs 2/3) — ERRORBOUNDARY Netfly.
 *
 * Panne réelle du 24/12 (Bloc 2 DAZN + Bloc 3 « À la une ») : une erreur JS
 * non gérée (donnée d'événement inattendue, lien `undefined`, champ absent
 * d'une source externe) démontait l'ARREACT entier → page blanche, plus rien
 * ne chargeait, l'utilisateur devait revenir en arrière. Un boundary React
 * interrompt ce mécanisme : l'arbre fautif est remplacé par une carte propre
 * (« Une erreur est survenue » + Réessayer + Accueil), le RESTE de l'app
 * continue de vivre.
 *
 * `label` : contexte affiché en console pour le diagnostic E2E (ex. « lecteur »).
 */
interface Props {
  children: ReactNode;
  label?: string;
  /** Compact : carte minimale pour un sous-arbre (lecteur) sans casser la page. */
  compact?: boolean;
  onClose?: () => void;
}

interface State {
  error: Error | null;
  count: number;
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, count: 0 };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Diagnostic : la cause réelle reste en console (preuve E2E), l'écran
    // utilisateur reste propre (zéro trace technique à l'écran).
    console.error(`[ErrorBoundary${this.props.label ? `:${this.props.label}` : ''}]`, error, info.componentStack || '');
    // P56 (P2-1) — les crashes deviennent VISIBLES côté serveur : rapport
    // fire-and-forget au BFF (/api/v2/crash-report), log Railway + compteur
    // /health. Aucun blocage : échec réseau ignoré silencieusement.
    try {
      const body = JSON.stringify({
        label: this.props.label || 'app',
        message: String(error?.message || error).slice(0, 200),
        stack: String(error?.stack || '').slice(0, 1000),
        component: String(info.componentStack || '').slice(0, 500),
        href: location.href,
        ua: navigator.userAgent,
      });
      fetch('/api/v2/crash-report', { method: 'POST', body, keepalive: true }).catch(() => undefined);
    } catch { /* jamais bloquer l'UI pour un rapport */ }
  }

  reset = () => {
    this.setState((s) => ({ error: null, count: s.count + 1 }));
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.compact) {
      return (
        <div className="live-player-error" role="alert" data-testid="error-boundary-compact">
          <p>Ce module n'a pas pu s'afficher correctement.</p>
          <p className="live-player-error-reason">L'erreur a été contenue — le reste de la page continue.</p>
          <button type="button" className="glass-button glass-gold" onClick={this.reset} data-testid="error-boundary-retry">Réessayer</button>
          {this.props.onClose && (
            <button type="button" className="glass-button" onClick={this.props.onClose}>Fermer</button>
          )}
        </div>
      );
    }
    return (
      <div className="min-h-screen bg-background">
        <div className="page-x flex min-h-screen flex-col items-center justify-center text-center" data-testid="error-boundary">
          <h1 className="text-[var(--fs-title)] font-bold">Une erreur est survenue</h1>
          <p className="mt-2 max-w-md text-[var(--fs-body)] text-muted-foreground">
            Ce contenu n'a pas pu s'afficher pour le moment. Le problème a été
            enregistré — réessaie, ou reviens à l'accueil.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            <button type="button" className="glass-button-primary" style={{ padding: '11px 24px' }} onClick={this.reset} data-testid="error-boundary-retry">
              Réessayer
            </button>
            <a href="/" className="glass-button" style={{ padding: '11px 20px' }}>Accueil</a>
          </div>
        </div>
      </div>
    );
  }
}
