import React, { useEffect, useId, useRef, useState } from 'react';

export interface ClipfyLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showTagline?: boolean;
  showStoryPopover?: boolean;
  className?: string;
}

export function ClipfyLogo({
  size = 'md',
  showTagline = false,
  showStoryPopover = true,
  className = '',
}: ClipfyLogoProps) {
  const uid = useId().replace(/:/g, '');
  const emeraldGradId = `clipfy-emerald-${uid}`;
  const frameGradId = `clipfy-frame-${uid}`;
  const slitMaskId = `clipfy-slit-mask-${uid}`;
  const glowId = `clipfy-glow-${uid}`;

  const containerSizes = {
    sm: 'w-7 h-7 rounded-lg',
    md: 'w-8 h-8 rounded-lg',
    lg: 'w-10 h-10 rounded-xl',
  };

  const svgSizes = {
    sm: 'w-5 h-5',
    md: 'w-6 h-6',
    lg: 'w-7 h-7',
  };

  const textSizes = {
    sm: 'text-sm',
    md: 'text-base',
    lg: 'text-xl',
  };

  return (
    <div className={`relative inline-flex items-center gap-2.5 select-none group/brand ${className}`}>
      <div
        className={`${containerSizes[size]} relative bg-[#111113] border border-zinc-800 group-hover/brand:border-emerald-500/45 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)] flex items-center justify-center shrink-0 transition-colors`}
      >
        <svg
          className={svgSizes[size]}
          viewBox="0 0 32 32"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={frameGradId} x1="8" y1="3" x2="24" y2="29" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#27272A" />
              <stop offset="100%" stopColor="#18181B" />
            </linearGradient>
            <linearGradient id={emeraldGradId} x1="12" y1="10" x2="22" y2="22" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#34D399" />
              <stop offset="100%" stopColor="#10B981" />
            </linearGradient>
            <filter id={glowId} x="-35%" y="-35%" width="170%" height="170%">
              <feDropShadow dx="0" dy="0" stdDeviation="1.4" floodColor="#10B981" floodOpacity="0.6" />
            </filter>
            <mask id={slitMaskId}>
              <rect x="0" y="0" width="32" height="32" fill="#FFFFFF" />
              {/* Razor-sharp diagonal editing cut slit */}
              <path
                d="M4.5 23.2 L27.5 8.8"
                stroke="#000000"
                strokeWidth="2.8"
                strokeLinecap="round"
              />
            </mask>
          </defs>

          {/* Layer 1: Rounded 9:16 Vertical Short-Form Frame */}
          <g mask={`url(#${slitMaskId})`}>
            <rect
              x="7.5"
              y="2.5"
              width="17"
              height="27"
              rx="4"
              fill={`url(#${frameGradId})`}
              stroke="#3F3F46"
              strokeWidth="1.5"
            />
            <rect
              x="9.5"
              y="4.5"
              width="13"
              height="23"
              rx="2.4"
              stroke="#27272A"
              strokeWidth="0.75"
            />
          </g>

          {/* Layer 2: Precision Cut Slit Accent Edge */}
          <path
            d="M5.5 22.6 L26.5 9.4"
            stroke="#34D399"
            strokeOpacity="0.45"
            strokeWidth="0.9"
            strokeLinecap="round"
          />

          {/* Layer 3: Illuminated Cut Emerald Playhead Prism */}
          <path
            d="M13.2 11.4 L21.4 16 L13.2 20.6 Z"
            fill={`url(#${emeraldGradId})`}
            filter={`url(#${glowId})`}
          />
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

      {showStoryPopover && (
        <div
          role="tooltip"
          className="pointer-events-none opacity-0 translate-y-1 group-hover/brand:opacity-100 group-hover/brand:translate-y-0 transition-all duration-150 absolute left-0 top-full mt-2.5 w-64 bg-[#111113] border border-zinc-800 rounded-xl p-3 shadow-2xl z-50 hidden sm:block text-left"
        >
          <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-zinc-800/80">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-200">
              Clipfy Mark Anatomy
            </span>
            <span className="font-code text-[10px] text-emerald-400">9:16 Studio</span>
          </div>
          <div className="space-y-2 text-[11px] leading-snug">
            <div className="flex items-start gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-zinc-500 mt-1.5 shrink-0" />
              <div>
                <span className="font-medium text-zinc-200">9:16 Vertical Frame</span>
                <span className="text-zinc-400"> — Native TikTok, Shorts &amp; Reels canvas</span>
              </div>
            </div>
            <div className="flex items-start gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400/70 mt-1.5 shrink-0" />
              <div>
                <span className="font-medium text-zinc-200">Precision Cut Slit</span>
                <span className="text-zinc-400"> — Clean timestamp &amp; hook extraction</span>
              </div>
            </div>
            <div className="flex items-start gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 mt-1.5 shrink-0" />
              <div>
                <span className="font-medium text-zinc-200">Cut Emerald Playhead</span>
                <span className="text-zinc-400"> — Viral velocity &amp; payout compliance</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export type SliceMascotMood =
  | 'idle'
  | 'scanning'
  | 'verified'
  | 'alert'
  | 'thinking'
  | 'celebrating';

export interface SliceMascot3DProps {
  mood?: SliceMascotMood;
  size?: 'sm' | 'md' | 'lg';
  speechText?: string;
  hideSpeechBubble?: boolean;
  interactive?: boolean;
  className?: string;
}

const SLICE_SIZE_MAP = {
  sm: {
    pod: 'w-11 h-11 rounded-xl',
    visor: 'w-8 h-5 rounded-md',
    orbit: 'w-14 h-14',
    eyeW: 'w-1.5',
    eyeH: 'h-2.5',
    eyeGap: 'gap-2',
  },
  md: {
    pod: 'w-14 h-14 rounded-2xl',
    visor: 'w-10 h-6 rounded-lg',
    orbit: 'w-[72px] h-[72px]',
    eyeW: 'w-1.5',
    eyeH: 'h-3',
    eyeGap: 'gap-2.5',
  },
  lg: {
    pod: 'w-16 h-16 rounded-2xl',
    visor: 'w-12 h-7 rounded-lg',
    orbit: 'w-[84px] h-[84px]',
    eyeW: 'w-2',
    eyeH: 'h-3.5',
    eyeGap: 'gap-3',
  },
};

export function SliceMascot3D({
  mood = 'idle',
  size = 'md',
  speechText,
  hideSpeechBubble = false,
  interactive = true,
  className = '',
}: SliceMascot3DProps) {
  const podRef = useRef<HTMLDivElement>(null);
  const eyeGroupRef = useRef<HTMLDivElement>(null);
  const [pulseAck, setPulseAck] = useState(false);

  const dims = SLICE_SIZE_MAP[size];

  useEffect(() => {
    if (!interactive || typeof window === 'undefined') return;
    const reduced =
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    let rafId = 0;
    let latestX = window.innerWidth / 2;
    let latestY = window.innerHeight / 2;

    const applyTracking = () => {
      rafId = 0;
      const pod = podRef.current;
      const eyes = eyeGroupRef.current;
      if (!pod || !eyes) return;

      const rect = pod.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;

      const dx = latestX - cx;
      const dy = latestY - cy;
      const normX = Math.max(-1, Math.min(1, dx / 360));
      const normY = Math.max(-1, Math.min(1, dy / 280));

      const tiltY = normX * 11;
      const tiltX = -normY * 9;
      const eyeX = normX * 3.2;
      const eyeY = normY * 2.1;

      pod.style.setProperty('--slice-rx', `${tiltX.toFixed(2)}deg`);
      pod.style.setProperty('--slice-ry', `${tiltY.toFixed(2)}deg`);
      eyes.style.setProperty('--eye-x', `${eyeX.toFixed(2)}px`);
      eyes.style.setProperty('--eye-y', `${eyeY.toFixed(2)}px`);
    };

    const handleMouseMove = (e: MouseEvent) => {
      latestX = e.clientX;
      latestY = e.clientY;
      if (!rafId) {
        rafId = window.requestAnimationFrame(applyTracking);
      }
    };

    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [interactive]);

  const handleTriggerPulse = () => {
    setPulseAck(true);
    window.setTimeout(() => setPulseAck(false), 650);
  };

  const isScanning = mood === 'scanning';
  const isVerified = mood === 'verified';
  const isAlert = mood === 'alert';
  const isThinking = mood === 'thinking';
  const isCelebrating = mood === 'celebrating';

  const statusLabel = isScanning
    ? 'SLICE Scanning'
    : isVerified
    ? 'SLICE Verified'
    : isAlert
    ? 'SLICE Alert'
    : isThinking
    ? 'SLICE Thinking'
    : isCelebrating
    ? 'SLICE Celebrating'
    : 'SLICE';

  const auraColor = isCelebrating
    ? 'bg-amber-500/25'
    : isAlert
    ? 'bg-rose-500/20'
    : isThinking
    ? 'bg-indigo-500/20'
    : 'bg-emerald-500/20';

  const ringBorder = isCelebrating
    ? 'border-amber-400/70'
    : isAlert
    ? 'border-rose-400/70'
    : isScanning
    ? 'border-emerald-400/75'
    : 'border-emerald-400/35';

  const podBorder = isCelebrating || isVerified || pulseAck
    ? 'border-emerald-400/60 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.16),0_10px_24px_rgba(16,185,129,0.25)]'
    : isAlert
    ? 'border-rose-500/60 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.16),0_10px_24px_rgba(244,63,94,0.25)]'
    : isThinking
    ? 'border-indigo-500/60 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.16),0_10px_24px_rgba(99,102,241,0.25)]'
    : 'border-zinc-700/80 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.12),0_10px_24px_rgba(0,0,0,0.65)]';

  const eyeColorClass = isAlert
    ? 'bg-gradient-to-b from-[#F43F5E] to-[#E11D48] shadow-[0_0_8px_rgba(244,63,94,0.85)]'
    : isCelebrating
    ? 'bg-gradient-to-b from-[#FCD34D] to-[#F59E0B] shadow-[0_0_8px_rgba(245,158,11,0.85)]'
    : isThinking
    ? 'bg-gradient-to-b from-[#818CF8] to-[#6366F1] shadow-[0_0_8px_rgba(99,102,241,0.85)]'
    : 'bg-gradient-to-b from-[#34D399] to-[#10B981] shadow-[0_0_8px_rgba(52,211,153,0.85)]';

  return (
    <div className={`inline-flex items-center gap-3 select-none ${className}`}>
      <div
        role="button"
        tabIndex={0}
        onClick={handleTriggerPulse}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleTriggerPulse();
          }
        }}
        aria-label={`${statusLabel} studio companion`}
        className="slice-mascot-stage relative inline-flex items-center justify-center p-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-400 rounded-2xl"
      >
        {/* Ambient Aura */}
        {(isVerified || isCelebrating || isAlert || isThinking) && (
          <span
            aria-hidden="true"
            className={`slice-verified-aura pointer-events-none absolute inset-0 rounded-full blur-md ${auraColor}`}
          />
        )}

        {/* Orbiting Playhead Ring */}
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute ${dims.orbit} rounded-full border ${ringBorder} ${
            isScanning ? 'slice-orbit-ring--fast' : 'slice-orbit-ring'
          }`}
        >
          <span
            className={`absolute -top-1 left-1/2 -translate-x-1/2 w-2 h-2 rounded-full ${
              isCelebrating
                ? 'bg-amber-400 shadow-[0_0_8px_rgba(245,158,11,0.95)]'
                : isAlert
                ? 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.95)]'
                : 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.95)]'
            }`}
          />
        </span>

        <div className="slice-mascot-float relative flex flex-col items-center">
          {/* Top Cinema Clapper / Antenna Fin */}
          <div
            aria-hidden="true"
            className="w-4 h-1.5 rounded-t-md bg-zinc-800 border-x border-t border-zinc-700 flex items-center justify-center mb-[-1px]"
          >
            <span
              className={`w-1.5 h-1 rounded-full ${
                isScanning || isThinking
                  ? 'bg-emerald-300 animate-pulse'
                  : isAlert
                  ? 'bg-rose-400 animate-pulse'
                  : 'bg-emerald-400'
              }`}
            />
          </div>

          {/* 3D Glassmorphic Obsidian Cinema-Blade Pod */}
          <div
            ref={podRef}
            className={`slice-mascot-pod relative ${dims.pod} bg-gradient-to-b from-[#18181B] via-[#111113] to-[#09090B] border ${podBorder} flex items-center justify-center overflow-hidden`}
          >
            {/* Subtle Diagonal Blade Specular Highlight */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -top-3 -left-3 w-12 h-2 rotate-[-32deg] bg-white/[0.06]"
            />

            {/* Dark Recessed Visor Screen */}
            <div
              className={`${dims.visor} relative bg-[#050507] border border-zinc-800/90 flex items-center justify-center overflow-hidden ${
                isScanning
                  ? 'slice-visor-scanning'
                  : 'shadow-[inset_0_1px_6px_rgba(0,0,0,0.9)]'
              }`}
            >
              {/* Cursor-Tracking Cut Emerald Eyes */}
              <div
                ref={eyeGroupRef}
                className={`slice-eye-track flex items-center justify-center ${dims.eyeGap}`}
              >
                {isVerified || isCelebrating ? (
                  <>
                    <svg
                      viewBox="0 0 12 8"
                      className={`w-2.5 h-2 drop-shadow-[0_0_6px_rgba(52,211,153,0.9)] ${
                        isCelebrating ? 'text-amber-400' : 'text-emerald-400'
                      }`}
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d="M1.5 6.2 Q6 1.5 10.5 6.2"
                        stroke="currentColor"
                        strokeWidth="2.1"
                        strokeLinecap="round"
                      />
                    </svg>
                    <svg
                      viewBox="0 0 12 8"
                      className={`w-2.5 h-2 drop-shadow-[0_0_6px_rgba(52,211,153,0.9)] ${
                        isCelebrating ? 'text-amber-400' : 'text-emerald-400'
                      }`}
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d="M1.5 6.2 Q6 1.5 10.5 6.2"
                        stroke="currentColor"
                        strokeWidth="2.1"
                        strokeLinecap="round"
                      />
                    </svg>
                  </>
                ) : (
                  <>
                    <span
                      className={`slice-eye-blink ${dims.eyeW} ${dims.eyeH} rounded-full ${eyeColorClass} transition-all ${
                        isScanning ? 'scale-y-75' : ''
                      }`}
                    />
                    <span
                      className={`slice-eye-blink ${dims.eyeW} ${dims.eyeH} rounded-full ${eyeColorClass} transition-all ${
                        isScanning ? 'scale-y-75' : ''
                      }`}
                    />
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {!hideSpeechBubble && speechText && (
        <div className="relative rounded-xl bg-[#111113] border border-zinc-800 px-3 py-2 text-xs text-zinc-200 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)] max-w-xs text-left">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-400 mb-0.5">
            <span
              className={`w-1.5 h-1.5 rounded-full bg-emerald-400 ${
                isScanning ? 'animate-ping' : ''
              }`}
            />
            <span>{statusLabel}</span>
          </div>
          <p className="text-[11px] sm:text-xs text-zinc-300 leading-snug">
            {speechText}
          </p>
        </div>
      )}
    </div>
  );
}
