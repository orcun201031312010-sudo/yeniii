import React from 'react';

interface CelebrationBurstProps {
  active: boolean;
  className?: string;
}

const STUDIO_SPARKS = [
  { tx: '-18px', ty: '-18px', color: '#E4E4E7' },
  { tx: '18px', ty: '-18px', color: '#818CF8' },
  { tx: '-10px', ty: '-22px', color: '#34D399' },
  { tx: '10px', ty: '-22px', color: '#E4E4E7' },
];

export function CelebrationBurst({ active, className = '' }: CelebrationBurstProps) {
  if (!active) return null;

  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-30 ${className}`}
    >
      {STUDIO_SPARKS.map((piece, idx) => (
        <span
          key={idx}
          style={
            {
              backgroundColor: piece.color,
              '--tx': piece.tx,
              '--ty': piece.ty,
            } as React.CSSProperties
          }
          className="absolute left-0 top-0 block w-1 h-1 rounded-full animate-confetti-piece"
        />
      ))}
    </span>
  );
}
