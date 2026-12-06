import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  Eye,
  EyeOff,
  Heart,
  MessageCircle,
  Music2,
  Share2,
  Smartphone,
} from 'lucide-react';

export type SafeZonePlatform = 'TikTok' | 'YouTube Shorts' | 'Instagram Reels';

export interface VerticalSafeZonePreviewProps {
  platform?: SafeZonePlatform;
  onPlatformChange?: (platform: SafeZonePlatform) => void;
  hookText?: string;
  captionText?: string;
  hashtags?: string[];
  mentions?: string[];
  creatorHandle?: string;
  title?: string;
}

const PLATFORM_TABS: { id: SafeZonePlatform; label: string }[] = [
  { id: 'TikTok', label: 'TikTok HUD' },
  { id: 'YouTube Shorts', label: 'Shorts HUD' },
  { id: 'Instagram Reels', label: 'Reels HUD' },
];

function formatNumberCompact(val: string): string {
  return val;
}

export function VerticalSafeZonePreview({
  platform,
  onPlatformChange,
  hookText = '',
  captionText = '',
  hashtags = [],
  mentions = [],
  creatorHandle = '@clipper_studio',
  title = '9:16 Safe-Zone & Hook Previewer',
}: VerticalSafeZonePreviewProps) {
  const [internalPlatform, setInternalPlatform] = useState<SafeZonePlatform>('TikTok');
  const [showDangerZones, setShowDangerZones] = useState<boolean>(true);

  const activePlatform = platform ?? internalPlatform;

  const handleSelectPlatform = (next: SafeZonePlatform) => {
    setInternalPlatform(next);
    onPlatformChange?.(next);
  };

  const resolvedHook = useMemo(() => {
    const cleaned = hookText.trim();
    if (cleaned) return cleaned;
    return 'Select a hook or enter a 3-second opening line to verify center safe-zone framing.';
  }, [hookText]);

  const resolvedCaption = useMemo(() => {
    const trimmed = captionText.trim();
    if (trimmed) return trimmed;
    const tokens = [...mentions, ...hashtags].filter(Boolean);
    if (tokens.length > 0) {
      return `${tokens.join(' ')} — Required campaign tags positioned above the bottom audio strip.`;
    }
    return 'Draft your post caption + required @mentions and #hashtags to inspect bottom HUD overlap.';
  }, [captionText, hashtags, mentions]);

  const cleanHandle = useMemo(() => {
    const raw = (creatorHandle || 'clipper_studio').trim();
    return raw.startsWith('@') ? raw : `@${raw}`;
  }, [creatorHandle]);

  const hudStats = useMemo(() => {
    if (activePlatform === 'YouTube Shorts') {
      return { likes: '48K', comments: '612', share: 'Share', audio: 'Original Sound - Shorts Studio' };
    }
    if (activePlatform === 'Instagram Reels') {
      return { likes: '31.4K', comments: '428', share: 'Send', audio: 'Original audio - Reels Cut' };
    }
    return { likes: '84.2K', comments: '1,140', share: '912', audio: 'Original sound - Studio Cut' };
  }, [activePlatform]);

  return (
    <div className="bg-[#111113] border border-zinc-800 rounded-xl p-4 space-y-3.5">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
            <Smartphone className="w-3.5 h-3.5" />
          </div>
          <div>
            <h4 className="text-xs font-semibold text-zinc-100">{title}</h4>
            <p className="text-[11px] text-zinc-400">
              Preview 3-second hook legibility inside {activePlatform} UI overlays.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowDangerZones((prev) => !prev)}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
            showDangerZones
              ? 'bg-rose-500/10 border-rose-500/35 text-rose-300'
              : 'bg-[#09090B] border-zinc-800 text-zinc-400 hover:text-zinc-200'
          }`}
        >
          {showDangerZones ? (
            <>
              <Eye className="w-3 h-3 text-rose-400" />
              <span>UI Danger Zones: On</span>
            </>
          ) : (
            <>
              <EyeOff className="w-3 h-3 text-zinc-400" />
              <span>UI Danger Zones: Off</span>
            </>
          )}
        </button>
      </div>

      {/* 3-Platform HUD Switch */}
      <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-[#09090B] border border-zinc-800">
        {PLATFORM_TABS.map((tab) => {
          const active = activePlatform === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleSelectPlatform(tab.id)}
              className={`px-2 py-1.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-zinc-800 text-zinc-100 border border-zinc-700'
                  : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* 9:16 Vertical Canvas Mockup with 3D Perspective Tilt & AI Compliance Scanline */}
      <div className="flex flex-col items-center">
        <div
          onMouseMove={(e) => {
            if (
              typeof window !== 'undefined' &&
              window.matchMedia &&
              window.matchMedia('(prefers-reduced-motion: reduce)').matches
            ) {
              return;
            }
            const el = e.currentTarget;
            const rect = el.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) return;
            const px = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            const py = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
            const ry = (px - 0.5) * 12;
            const rx = (0.5 - py) * 12;
            el.dataset.tilting = 'true';
            el.style.setProperty('--rx', `${rx.toFixed(2)}deg`);
            el.style.setProperty('--ry', `${ry.toFixed(2)}deg`);
            el.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
            el.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
            el.style.setProperty('--spot-opacity', '1');
          }}
          onMouseLeave={(e) => {
            const el = e.currentTarget;
            delete el.dataset.tilting;
            el.style.setProperty('--rx', '0deg');
            el.style.setProperty('--ry', '0deg');
            el.style.setProperty('--spot-opacity', '0');
          }}
          className="tilt-spotlight-card relative w-full max-w-[238px] aspect-[9/16] rounded-[24px] bg-[#09090B] border-2 border-zinc-700/80 hover:border-emerald-500/45 shadow-2xl overflow-hidden select-none"
          aria-label={`${activePlatform} 9:16 safe-zone frame`}
        >
          <div aria-hidden="true" className="tilt-spotlight-glow z-30" />
          {/* Animated AI Compliance Scanline */}
          <div
            aria-hidden="true"
            className="studio-scanline-sweep pointer-events-none absolute inset-x-0 h-8 z-30 bg-gradient-to-b from-transparent via-emerald-400/20 to-transparent"
          >
            <div className="absolute inset-x-3 top-1/2 h-px bg-gradient-to-r from-transparent via-emerald-400/85 to-transparent shadow-[0_0_10px_rgba(16,185,129,0.9)]" />
          </div>
          {/* Ambient vertical canvas gradient */}
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-[radial-gradient(circle_at_50%_38%,rgba(16,185,129,0.16),rgba(9,9,11,0.96)_72%)]"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 opacity-20"
            style={{
              backgroundImage:
                'linear-gradient(to right, rgba(255,255,255,0.05) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.05) 1px, transparent 1px)',
              backgroundSize: '24px 24px',
            }}
          />

          {/* Top Native HUD */}
          <div className="relative z-10 px-3.5 pt-3 pb-2 flex items-center justify-between text-[10px] font-semibold text-zinc-200/90">
            {activePlatform === 'TikTok' && (
              <>
                <span className="text-zinc-500 font-code">LIVE</span>
                <div className="flex items-center gap-2">
                  <span className="text-zinc-400">Following</span>
                  <span className="text-zinc-100 border-b border-zinc-100 pb-0.5">For You</span>
                </div>
                <span className="text-zinc-400 font-code">Search</span>
              </>
            )}
            {activePlatform === 'YouTube Shorts' && (
              <>
                <span className="text-zinc-100 tracking-tight">Shorts</span>
                <span className="text-[9px] font-code text-zinc-400">HD 9:16</span>
              </>
            )}
            {activePlatform === 'Instagram Reels' && (
              <>
                <span className="text-zinc-100 tracking-tight">Reels</span>
                <span className="text-[9px] font-code text-zinc-400">9:16</span>
              </>
            )}
          </div>

          {/* Danger Zone Overlays */}
          {showDangerZones && (
            <>
              {/* Top Nav Unsafe Margin */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-0 inset-x-0 h-[12%] bg-rose-500/12 border-b border-dashed border-rose-400/50 z-20 flex items-end justify-center pb-1"
              >
                <span className="text-[9px] font-code uppercase tracking-wider text-rose-300/90">
                  Top Nav Margin
                </span>
              </div>

              {/* Right Action Stack Unsafe Margin */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute right-1.5 bottom-[20%] w-[20%] h-[42%] bg-rose-500/12 border border-dashed border-rose-400/50 rounded-lg z-20 flex items-start justify-center pt-1"
              >
                <span className="text-[8px] font-code uppercase tracking-tight text-rose-300 text-center leading-tight px-0.5">
                  Right UI
                </span>
              </div>

              {/* Bottom Caption & Audio Unsafe Margin */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute bottom-0 inset-x-0 h-[27%] bg-amber-500/10 border-t border-dashed border-amber-400/50 z-20 flex items-start justify-end px-2.5 pt-1"
              >
                <span className="text-[8px] font-code uppercase tracking-wider text-amber-300/90">
                  Bottom Caption Strip
                </span>
              </div>
            </>
          )}

          {/* Center Safe Zone + 3s Hook Overlay */}
          <div className="relative z-10 px-4 pt-10 pb-24 h-[calc(100%-34px)] flex items-center justify-center">
            <div
              className={`w-[86%] mr-6 rounded-xl px-3 py-3 text-center transition-all ${
                showDangerZones
                  ? 'border border-dashed border-emerald-400/55 bg-emerald-500/[0.06]'
                  : 'border border-transparent'
              }`}
            >
              {showDangerZones && (
                <div className="text-[8px] font-code uppercase tracking-widest text-emerald-400 mb-1.5">
                  Safe Hook Zone (0s - 3s)
                </div>
              )}
              <p
                className={`text-[12px] leading-snug font-bold tracking-tight drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)] ${
                  hookText.trim() ? 'text-white' : 'text-zinc-400 font-medium text-[11px]'
                }`}
              >
                {resolvedHook}
              </p>
            </div>
          </div>

          {/* Right Platform Action Column */}
          <div className="absolute right-2.5 bottom-[21%] z-10 flex flex-col items-center gap-3 text-zinc-100">
            <div className="w-7 h-7 rounded-full bg-zinc-800 border border-zinc-600 flex items-center justify-center text-[9px] font-bold text-emerald-300">
              CF
            </div>
            <div className="flex flex-col items-center gap-0.5">
              <Heart className="w-4 h-4 text-zinc-100" />
              <span className="text-[9px] font-code text-zinc-200">
                {formatNumberCompact(hudStats.likes)}
              </span>
            </div>
            <div className="flex flex-col items-center gap-0.5">
              <MessageCircle className="w-4 h-4 text-zinc-100" />
              <span className="text-[9px] font-code text-zinc-200">{hudStats.comments}</span>
            </div>
            {activePlatform !== 'YouTube Shorts' && (
              <div className="flex flex-col items-center gap-0.5">
                <Bookmark className="w-4 h-4 text-zinc-100" />
                <span className="text-[9px] font-code text-zinc-200">Save</span>
              </div>
            )}
            <div className="flex flex-col items-center gap-0.5">
              <Share2 className="w-4 h-4 text-zinc-100" />
              <span className="text-[9px] font-code text-zinc-200">{hudStats.share}</span>
            </div>
          </div>

          {/* Bottom Caption & Audio Overlay */}
          <div className="absolute bottom-2.5 left-3 right-12 z-10 space-y-1 text-left">
            <div className="text-[10px] font-semibold text-zinc-100 truncate">{cleanHandle}</div>
            <p className="text-[10px] leading-snug text-zinc-200/95 line-clamp-3">
              {resolvedCaption}
            </p>
            <div className="flex items-center gap-1 text-[9px] text-zinc-400 pt-0.5 truncate">
              <Music2 className="w-2.5 h-2.5 shrink-0 text-emerald-400" />
              <span className="truncate">{hudStats.audio}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Legend */}
      <div className="pt-1 flex flex-wrap items-center justify-center gap-3 text-[10px] font-code text-zinc-400">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-sm bg-emerald-400/70" />
          Safe Hook Zone
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-sm bg-rose-400/70" />
          UI Button Obstruction
        </span>
        <span className="inline-flex items-center gap-1.5">
          <AlertTriangle className="w-3 h-3 text-amber-400" />
          Caption Overlap Margin
        </span>
      </div>
    </div>
  );
}
