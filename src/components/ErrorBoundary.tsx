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
    return { hasError: true, errorMessage: error.message || 'Unexpected application glitch.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="relative min-h-screen bg-[#0B1020] text-[#FAFAFA] flex items-center justify-center p-4 overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[480px] clipfy-ambient-glow"
          />
          <div className="relative max-w-md w-full bg-[#131B31] border-2 border-white/15 rounded-3xl p-6 sm:p-8 space-y-5 text-center shadow-[0_25px_80px_rgba(0,0,0,0.8)] animate-pop">
            <div className="w-16 h-16 rounded-2xl bg-amber-500/15 border-2 border-amber-500/40 flex items-center justify-center mx-auto text-2xl">
              ⚡
            </div>
            <div className="space-y-2">
              <h1 className="font-display text-xl sm:text-2xl font-extrabold text-[#FAFAFA]">
                Oops! Something glitched 🔄
              </h1>
              <p className="text-xs sm:text-sm text-[#CBD5E1] leading-relaxed">
                Clipfy encountered an unexpected hiccup. Reload to restore your workspace and campaign session.
              </p>
            </div>
            {this.state.errorMessage && (
              <p className="text-[11px] font-mono-num text-[#FDA4AF] bg-[#F43F5E]/10 border border-[#F43F5E]/25 rounded-xl p-2.5 break-words text-left">
                {this.state.errorMessage}
              </p>
            )}
            <div>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="w-full min-h-[46px] px-6 py-2.5 rounded-2xl btn-3d-cyan text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer shadow-lg"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Reload Clipfy 🔄</span>
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
