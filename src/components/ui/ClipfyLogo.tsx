import React from 'react';

interface ClipfyLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showTagline?: boolean;
}

export function ClipfyLogo({ size = 'md', showTagline = false }: ClipfyLogoProps) {
  const iconSizes = {
    sm: 'w-7 h-7 rounded-xl',
    md: 'w-9 h-9 rounded-2xl',
    lg: 'w-12 h-12 rounded-2xl',
  };

  const textSizes = {
    sm: 'text-base',
    md: 'text-xl',
    lg: 'text-2xl sm:text-3xl',
  };

  return (
    <div className="inline-flex items-center gap-2.5 group select-none">
      {/* Brand Icon Mark: Cyan/Emerald Clapperboard + Golden Lightning Bolt */}
      <div
        className={`${iconSizes[size]} bg-gradient-to-br from-[#22D3EE] via-[#06B6D4] to-[#10B981] p-0.5 shadow-[0_6px_20px_rgba(34,211,238,0.35)] group-hover:scale-105 transition-transform duration-200 flex items-center justify-center shrink-0`}
      >
        <div className="w-full h-full bg-[#080D1A] rounded-[inherit] flex items-center justify-center relative overflow-hidden">
          {/* Subtle background glow */}
          <div className="absolute inset-0 bg-gradient-to-tr from-[#22D3EE]/20 to-[#34D399]/20" />
          <svg
            className="w-5 h-5 text-[#22D3EE] relative z-10 drop-shadow-[0_0_8px_rgba(34,211,238,0.6)]"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" fill="currentColor" fillOpacity="0.2" />
            <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
          </svg>
        </div>
      </div>

      <div className="flex flex-col">
        <span
          className={`font-display ${textSizes[size]} font-extrabold tracking-tight text-[#FAFAFA] flex items-center gap-1.5`}
        >
          <span>Clipfy</span>
          <span className="text-[10px] font-mono-num font-bold px-2 py-0.5 rounded-full bg-[#22D3EE]/15 border border-[#22D3EE]/30 text-[#22D3EE] uppercase tracking-wider">
            OS 2.5
          </span>
        </span>
        {showTagline && (
          <span className="text-[11px] font-medium text-[#A1A1AA] tracking-wide">
            Clip Smarter. Earn Faster. ⚡
          </span>
        )}
      </div>
    </div>
  );
}
