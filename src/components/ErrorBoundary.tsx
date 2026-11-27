import React, { Component, ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    errorMessage: '',
  };

  public static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected error occurred.',
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('NablaMD ErrorBoundary caught error:', error, errorInfo);
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  public render() {
    if (this.state.hasError) {
      let friendly = this.state.errorMessage;
      try {
        const parsed = JSON.parse(this.state.errorMessage);
        if (parsed && parsed.error) {
          friendly = `Sync error (${parsed.operationType || 'operation'}): ${parsed.error}`;
        }
      } catch {
        // Keep raw message if not JSON
      }

      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-[#FAFAFA] dark:bg-[#0E0F12] text-[#171717] dark:text-[#EDEDEC]">
          <div className="max-w-md w-full rounded-2xl border border-[#E5E5E2] dark:border-[#262932] bg-white dark:bg-[#16181D] p-6 space-y-4">
            <h1 className="text-lg font-semibold tracking-tight">Something interrupted NablaMD</h1>
            <p className="text-sm text-[#525252] dark:text-[#A1A1AA] leading-relaxed break-words">
              {friendly}
            </p>
            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={this.handleReset}
                className="min-h-[44px] px-4 py-2 rounded-xl text-sm font-medium bg-[#171717] dark:bg-[#EDEDEC] text-white dark:text-[#0E0F12] hover:opacity-90 transition-opacity"
              >
                Recover Workspace
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="min-h-[44px] px-4 py-2 rounded-xl text-sm font-medium border border-[#E5E5E2] dark:border-[#262932] hover:bg-[#F2F2F0] dark:hover:bg-[#1E2129] transition-colors"
              >
                Reload Page
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
