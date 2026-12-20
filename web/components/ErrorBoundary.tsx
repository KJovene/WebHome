import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  /** Injected in tests; defaults to a full page reload. */
  onReload?: () => void;
}

/** Last-resort net: a render crash shows a message instead of a black page. */
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[render]', error, info.componentStack);
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    const reload = this.props.onReload ?? (() => window.location.reload());
    return (
      <main className="boot">
        <div className="boot-card" role="alert">
          <p>L'affichage a planté. Recharge la page ; si ça recommence, regarde la console du navigateur.</p>
          <button type="button" className="btn-primary" onClick={reload}>Recharger la page</button>
        </div>
      </main>
    );
  }
}
