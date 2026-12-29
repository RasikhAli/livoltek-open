import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(err: Error): State {
    return { hasError: true, message: err.message || 'Unexpected rendering error' };
  }

  componentDidCatch(err: Error, info: ErrorInfo): void {
    console.error('Livoltek Open UI ErrorBoundary:', err, info.componentStack);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="app-shell" style={{ display: 'grid', placeItems: 'center', minHeight: '100vh', padding: 24 }}>
        <div className="panel" style={{ maxWidth: 440, textAlign: 'center' }}>
          <AlertTriangle size={28} color="var(--state-warn)" style={{ marginBottom: 12 }} />
          <h1 className="panel__title" style={{ justifyContent: 'center', marginBottom: 6 }}>
            Dashboard hit an unexpected error
          </h1>
          <p className="panel__sub" style={{ marginBottom: 16 }}>
            {this.state.message}
          </p>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => window.location.reload()}
          >
            <RotateCcw size={15} />
            Reload Dashboard
          </button>
        </div>
      </div>
    );
  }
}
