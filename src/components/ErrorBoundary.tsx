import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, errorMessage: error.message || 'Unexpected application error.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="relative min-h-screen bg-[#09090B] text-zinc-100 flex items-center justify-center p-4 overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[440px] studio-spotlight"
          />
          <div className="relative max-w-md w-full bg-[#111113] border border-white/[0.08] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_24px_64px_rgba(0,0,0,0.7)] rounded-xl p-6 sm:p-8 space-y-5 text-center animate-studio-enter">
            <div className="w-11 h-11 rounded-lg bg-amber-500/10 border border-amber-500/20 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-5 h-5 text-amber-400" strokeWidth={1.75} />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-semibold tracking-tight text-zinc-100">
                Workspace interrupted
              </h1>
              <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                Clipfy encountered an unexpected error. Reload to restore your workspace session.
              </p>
            </div>
            {this.state.errorMessage && (
              <p className="text-xs font-code text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-lg p-3 break-words text-left">
                {this.state.errorMessage}
              </p>
            )}
            <div>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="w-full h-10 px-4 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white font-medium text-sm flex items-center justify-center gap-2 cursor-pointer shadow-sm transition-colors"
              >
                <RefreshCw className="w-4 h-4" strokeWidth={1.75} />
                <span>Reload Workspace</span>
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
