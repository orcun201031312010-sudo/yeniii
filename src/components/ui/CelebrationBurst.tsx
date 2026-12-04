import React from 'react';

interface CelebrationBurstProps {
  active: boolean;
  className?: string;
}

const CONFETTI_PIECES = [
  { tx: '-34px', ty: '-36px', rot: '-120deg', color: '#22D3EE', size: 'w-2 h-2 rounded-full' },
  { tx: '36px', ty: '-34px', rot: '140deg', color: '#34D399', size: 'w-2.5 h-1.5 rounded-sm' },
  { tx: '-20px', ty: '-44px', rot: '95deg', color: '#FBBF24', size: 'w-2 h-2 rounded-sm' },
  { tx: '22px', ty: '-42px', rot: '-145deg', color: '#A78BFA', size: 'w-2 h-2 rounded-full' },
  { tx: '0px', ty: '-48px', rot: '180deg', color: '#F97316', size: 'w-2 h-1.5 rounded-sm' },
  { tx: '-42px', ty: '-16px', rot: '-90deg', color: '#34D399', size: 'w-1.5 h-2.5 rounded-full' },
  { tx: '42px', ty: '-18px', rot: '110deg', color: '#22D3EE', size: 'w-2 h-2 rounded-sm' },
  { tx: '-14px', ty: '-26px', rot: '60deg', color: '#A78BFA', size: 'w-1.5 h-1.5 rounded-full' },
];

export function CelebrationBurst({ active, className = '' }: CelebrationBurstProps) {
  if (!active) return null;

  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-30 ${className}`}
    >
      {CONFETTI_PIECES.map((piece, idx) => (
        <span
          key={idx}
          style={
            {
              backgroundColor: piece.color,
              '--tx': piece.tx,
              '--ty': piece.ty,
              '--rot': piece.rot,
            } as React.CSSProperties
          }
          className={`absolute left-0 top-0 block animate-confetti-piece ${piece.size}`}
        />
      ))}
    </span>
  );
}
