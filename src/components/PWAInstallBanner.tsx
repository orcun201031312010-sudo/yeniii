import React, { useEffect, useState } from 'react';
import { Download, Smartphone, X, Zap } from 'lucide-react';

export const PWAInstallBanner: React.FC = () => {
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [showBanner, setShowBanner] = useState(false);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
      setShowBanner(true);
    };

    window.addEventListener('beforeinstallprompt', handler);

    // Also check if mobile on iOS/Android without standalone
    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as any).standalone;

    if (isMobile && !isStandalone && sessionStorage.getItem('clipfy_pwa_dismissed') !== 'true') {
      setShowBanner(true);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handler);
    };
  }, []);

  const handleInstall = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setShowBanner(false);
      }
      setDeferredPrompt(null);
    } else {
      alert(
        'To install Clipfy on your phone: Tap the browser share or menu button (3 dots / share icon) and select "Add to Home Screen".'
      );
    }
  };

  const handleDismiss = () => {
    setShowBanner(false);
    sessionStorage.setItem('clipfy_pwa_dismissed', 'true');
  };

  if (!showBanner) return null;

  return (
    <div className="fixed bottom-4 left-4 right-4 z-40 mx-auto max-w-lg rounded-2xl border border-cyan-500/30 bg-[#0B1020]/95 p-4 shadow-2xl shadow-cyan-500/20 backdrop-blur-xl animate-bounce-subtle md:hidden">
      <div className="flex items-center justify-between gap-3">
        <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-cyan-500/20 border border-cyan-500/30 text-cyan-400">
          <Smartphone className="h-5 w-5" />
        </div>
        <div className="flex-1">
          <h4 className="text-xs font-bold text-white">
            Install Clipfy Mobile App ⚡
          </h4>
          <p className="text-[11px] text-slate-300">
            Get instant access to campaign briefs & Top 5 clips right from your home screen.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleInstall}
            className="rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-3 py-2 text-xs font-bold text-slate-950 shadow-md shadow-cyan-500/20 transition hover:scale-105"
          >
            Install
          </button>
          <button
            onClick={handleDismiss}
            className="rounded-full bg-white/5 p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
