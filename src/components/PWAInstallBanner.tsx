import React, { useEffect, useState } from 'react';
import { Smartphone, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const PWAInstallBanner: React.FC = () => {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showBanner, setShowBanner] = useState(false);
  const [showManualTip, setShowManualTip] = useState(false);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      setShowBanner(true);
    };

    window.addEventListener('beforeinstallprompt', handler);

    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as { standalone?: boolean }).standalone === true;

    if (isMobile && !isStandalone && sessionStorage.getItem('clipfy_pwa_dismissed') !== 'true') {
      setShowBanner(true);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handler);
    };
  }, []);

  const handleInstall = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setShowBanner(false);
      }
      setDeferredPrompt(null);
    } else {
      setShowManualTip((prev) => !prev);
    }
  };

  const handleDismiss = () => {
    setShowBanner(false);
    sessionStorage.setItem('clipfy_pwa_dismissed', 'true');
  };

  if (!showBanner) return null;

  return (
    <div className="fixed bottom-4 left-4 right-4 z-40 mx-auto max-w-lg rounded-xl border border-white/[0.08] bg-[#111113]/95 p-3.5 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_16px_48px_rgba(0,0,0,0.85)] backdrop-blur-xl animate-studio-enter md:hidden">
      <div className="flex items-center justify-between gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-zinc-900 border border-white/[0.08] text-indigo-400">
          <Smartphone className="h-4 w-4" strokeWidth={1.75} />
        </div>
        <div className="flex-1 min-w-0">
          <h4 className="text-xs font-semibold text-zinc-100 tracking-tight">
            Install Clipfy Mobile App
          </h4>
          <p className="text-[11px] text-zinc-400 truncate">
            Access campaign briefs and Top 5 clips from your home screen.
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleInstall}
            className="h-8 rounded-lg bg-zinc-100 hover:bg-white px-3 text-xs font-medium text-zinc-950 shadow-sm transition-colors cursor-pointer"
          >
            Install
          </button>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss install banner"
            className="w-8 h-8 flex items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800/80 hover:text-zinc-100 transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>
      </div>
      {showManualTip && (
        <div className="mt-2.5 rounded-lg bg-[#09090B] border border-zinc-800 px-3 py-2 text-[11px] text-zinc-400">
          Tap your browser&apos;s <strong className="text-zinc-200 font-medium">Share</strong> or{' '}
          <strong className="text-zinc-200 font-medium">Menu</strong> button and choose{' '}
          <strong className="text-zinc-200 font-medium">Add to Home Screen</strong>.
        </div>
      )}
    </div>
  );
};
