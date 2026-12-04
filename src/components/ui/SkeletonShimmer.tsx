import React from 'react';

export function SkeletonCards({ count = 3 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="rounded-xl bg-[#121216]/80 border border-white/10 p-5 space-y-4 overflow-hidden relative"
        >
          <div className="h-4 w-2/3 rounded bg-white/10 animate-pulse" />
          <div className="h-3 w-full rounded bg-white/5 animate-pulse" />
          <div className="h-3 w-4/5 rounded bg-white/5 animate-pulse" />
          <div className="grid grid-cols-3 gap-2 pt-3 border-t border-white/5">
            <div className="h-6 rounded bg-white/5 animate-pulse" />
            <div className="h-6 rounded bg-white/5 animate-pulse" />
            <div className="h-6 rounded bg-white/5 animate-pulse" />
          </div>
          <div className="h-9 w-full rounded-lg bg-white/10 animate-pulse" />
        </div>
      ))}
    </div>
  );
}
