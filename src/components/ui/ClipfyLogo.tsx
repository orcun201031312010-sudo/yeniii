import React from 'react';

interface ClipfyLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showTagline?: boolean;
}

export function ClipfyLogo({ size = 'md', showTagline = false }: ClipfyLogoProps) {
  const iconSizes = {
    sm: 'w-6 h-6 rounded-md',
    md: 'w-7 h-7 rounded-lg',
    lg: 'w-9 h-9 rounded-lg',
  };

  const svgSizes = {
    sm: 'w-3.5 h-3.5',
    md: 'w-4 h-4',
    lg: 'w-5 h-5',
  };

  const textSizes = {
    sm: 'text-sm',
    md: 'text-base',
    lg: 'text-xl',
  };

  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <div
        className={`${iconSizes[size]} bg-[#18181B] border border-white/15 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.1)] flex items-center justify-center shrink-0`}
      >
        <svg
          className={`${svgSizes[size]} text-zinc-100`}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M5 5h14v14H5z" strokeOpacity="0.35" />
          <path d="M9 9l6 3-6 3V9z" fill="currentColor" stroke="none" />
        </svg>
      </div>

      <div className="flex flex-col leading-none">
        <span
          className={`${textSizes[size]} font-semibold tracking-tight text-zinc-100 whitespace-nowrap`}
        >
          Clipfy
        </span>
        {showTagline && (
          <span className="text-[11px] font-normal text-zinc-400 mt-0.5">
            Creator Intelligence for Content Rewards
          </span>
        )}
      </div>
    </div>
  );
}
