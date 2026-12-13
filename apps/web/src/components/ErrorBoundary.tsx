import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  resetKey?: string | null;
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
  prevResetKey: string | null | undefined;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: null,
      prevResetKey: props.resetKey,
    };
  }

  static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage:
        error instanceof Error && error.message
          ? error.message
          : 'Something went wrong while loading this page.',
    };
  }

  static getDerivedStateFromProps(
    nextProps: ErrorBoundaryProps,
    prevState: ErrorBoundaryState,
  ): ErrorBoundaryState | null {
    if (nextProps.resetKey !== prevState.prevResetKey) {
      return {
        hasError: false,
        errorMessage: null,
        prevResetKey: nextProps.resetKey,
      };
    }
    return null;
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('ErrorBoundary caught an error:', error, info);
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorMessage: null });
  };

  override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="max-w-[640px] w-full mx-auto px-4 sm:px-6 py-10">
        <section
          role="alert"
          className="panel p-6 space-y-4"
        >
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-[8px] bg-[var(--status-danger-bg)] border border-[var(--status-danger-border)] text-[var(--status-danger-fg)] flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-[16px] font-semibold text-[var(--text)] leading-snug">
                Something went wrong
              </h2>
              <p className="text-[13px] text-[var(--text-secondary)] mt-1 leading-relaxed">
                We couldn't load this page right now. Your group expenses and balances are safe—try again or switch to another group.
              </p>
            </div>
          </div>

          <div className="pt-1 flex items-center gap-2">
            <button
              type="button"
              onClick={this.handleReset}
              className="btn btn-primary"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Try again</span>
            </button>
          </div>
        </section>
      </div>
    );
  }
}
