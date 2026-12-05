import React, { useState, useEffect } from 'react';
import { Shield, X } from 'lucide-react';
import { trackConsentChoice } from '../utils/telemetry';

export function CookieConsent() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const consent = localStorage.getItem('clipfy_cookie_consent');
    if (!consent) {
      const timer = setTimeout(() => setVisible(true), 800);
      return () => clearTimeout(timer);
    }
  }, []);

  function handleAccept(level: 'all' | 'essential') {
    localStorage.setItem('clipfy_cookie_consent', level);
    trackConsentChoice(level);
    setVisible(false);
  }

  if (!visible) return null;

  return (
    <div className="fixed bottom-4 left-4 z-[9999] max-w-sm rounded-xl bg-[#111113] border border-zinc-700 p-4 shadow-2xl animate-studio-enter space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
          <Shield className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
          <span>Privacy & Cookie Preferences</span>
        </div>
        <button
          type="button"
          onClick={() => handleAccept('essential')}
          className="text-zinc-500 hover:text-zinc-300 transition-colors"
        >
          <X className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>
      </div>
      <p className="text-[11px] text-zinc-400 leading-relaxed">
        Clipfy uses essential cookies for secure session authentication and analytics to optimize your clipper workflow. Read our Privacy Policy for details.
      </p>
      <div className="flex items-center gap-2 pt-1">
        <button
          type="button"
          onClick={() => handleAccept('all')}
          className="flex-1 h-8 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium shadow-sm transition-colors cursor-pointer"
        >
          Accept All
        </button>
        <button
          type="button"
          onClick={() => handleAccept('essential')}
          className="h-8 px-3 rounded-lg bg-[#09090B] border border-zinc-800 hover:border-zinc-700 text-xs text-zinc-300 transition-colors cursor-pointer"
        >
          Essential Only
        </button>
      </div>
    </div>
  );
}
