import React from 'react';

export function SkeletonCards({ count = 3 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="rounded-xl bg-[#111113] border border-white/[0.08] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)] p-5 space-y-4 overflow-hidden relative"
        >
          <div className="h-4 w-2/3 rounded-md bg-zinc-800/80 animate-pulse" />
          <div className="h-3 w-full rounded-md bg-zinc-800/50 animate-pulse" />
          <div className="h-3 w-4/5 rounded-md bg-zinc-800/50 animate-pulse" />
          <div className="grid grid-cols-3 gap-2 pt-3 border-t border-zinc-800/80">
            <div className="h-6 rounded-md bg-zinc-800/50 animate-pulse" />
            <div className="h-6 rounded-md bg-zinc-800/50 animate-pulse" />
            <div className="h-6 rounded-md bg-zinc-800/50 animate-pulse" />
          </div>
          <div className="h-9 w-full rounded-lg bg-zinc-800/80 animate-pulse" />
        </div>
      ))}
    </div>
  );
}
