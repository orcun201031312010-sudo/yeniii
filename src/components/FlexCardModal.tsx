import React, { useMemo, useState } from 'react';
import {
  Award,
  Check,
  Download,
  Eye,
  EyeOff,
  ShieldCheck,
  Sparkles,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import { ClipperDNA } from '../../shared/types';
import { maskLeaderboardHandle } from '../../shared/engine';
import { ClipfyLogo } from './BrandMark';
import { AnimatedNumber, TiltSpotlightCard } from './MotionPrimitives';
import { playShieldVerified } from '../utils/studioSound';

export interface FlexCardModalProps {
  isOpen: boolean;
  onClose: () => void;
  handle: string;
  initialShowPublicHandle?: boolean;
  clipperDna?: ClipperDNA | null;
  verifiedEarningsUsd: number;
  totalViews: number;
  clipCount: number;
  weeklyRank?: number | null;
  streakDays?: number;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawClipfyMarkOnCanvas(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  ctx.save();
  // Container tile
  drawRoundedRect(ctx, x, y, size, size, size * 0.25);
  ctx.fillStyle = '#111113';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#27272A';
  ctx.stroke();

  // Inner 9:16 vertical frame
  const scale = size / 32;
  ctx.translate(x, y);
  ctx.scale(scale, scale);

  drawRoundedRect(ctx, 8, 3, 16, 26, 3.6);
  ctx.fillStyle = '#1C1C20';
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = '#3F3F46';
  ctx.stroke();

  // Diagonal precision cut slit
  ctx.beginPath();
  ctx.moveTo(5.5, 22.6);
  ctx.lineTo(26.5, 9.4);
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#09090B';
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(5.5, 22.6);
  ctx.lineTo(26.5, 9.4);
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.5)';
  ctx.stroke();

  // Cut Emerald playhead prism
  ctx.beginPath();
  ctx.moveTo(13.2, 11.4);
  ctx.lineTo(21.4, 16);
  ctx.lineTo(13.2, 20.6);
  ctx.closePath();
  ctx.fillStyle = '#10B981';
  ctx.fill();

  ctx.restore();
}

export function FlexCardModal({
  isOpen,
  onClose,
  handle,
  initialShowPublicHandle = true,
  clipperDna,
  verifiedEarningsUsd,
  totalViews,
  clipCount,
  weeklyRank,
  streakDays = 0,
}: FlexCardModalProps) {
  const [showPublicHandle, setShowPublicHandle] = useState<boolean>(initialShowPublicHandle);
  const [downloading, setDownloading] = useState(false);
  const [downloaded, setDownloaded] = useState(false);

  const cleanHandle = useMemo(() => {
    const base = (handle || 'clipper').trim().replace(/^@+/, '') || 'clipper';
    return showPublicHandle ? `@${base}` : maskLeaderboardHandle(base);
  }, [handle, showPublicHandle]);

  const primaryNiche = useMemo(() => {
    const pillar = clipperDna?.primaryPillars?.[0]?.trim();
    if (pillar) return pillar;
    return 'Short-Form Specialist';
  }, [clipperDna]);

  const formattedRank = weeklyRank && weeklyRank > 0 ? `#${weeklyRank.toLocaleString('en-US')}` : 'Active';
  const safeEarnings = Number.isFinite(verifiedEarningsUsd) ? Math.max(0, verifiedEarningsUsd) : 0;
  const safeViews = Number.isFinite(totalViews) ? Math.max(0, Math.round(totalViews)) : 0;
  const safeClips = Number.isFinite(clipCount) ? Math.max(0, Math.round(clipCount)) : 0;
  const safeStreak = Number.isFinite(streakDays) ? Math.max(0, Math.round(streakDays)) : 0;

  if (!isOpen) return null;

  const handleDownloadPng = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const width = 1200;
      const height = 675;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Base studio obsidian background
      ctx.fillStyle = '#09090B';
      ctx.fillRect(0, 0, width, height);

      // Subtle architectural hairline grid
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
      ctx.lineWidth = 1;
      for (let gx = 48; gx < width; gx += 48) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, height);
        ctx.stroke();
      }
      for (let gy = 48; gy < height; gy += 48) {
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(width, gy);
        ctx.stroke();
      }

      // Ambient Cut Emerald radial spotlight
      const glow = ctx.createRadialGradient(260, 120, 20, 260, 120, 560);
      glow.addColorStop(0, 'rgba(16, 185, 129, 0.22)');
      glow.addColorStop(0.55, 'rgba(16, 185, 129, 0.05)');
      glow.addColorStop(1, 'rgba(9, 9, 11, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, height);

      // Outer studio card frame
      const cardX = 52;
      const cardY = 48;
      const cardW = width - 104;
      const cardH = height - 96;
      drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 24);
      ctx.fillStyle = '#111113';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#27272A';
      ctx.stroke();

      // Top highlight accent hairline
      const accentGrad = ctx.createLinearGradient(cardX + 40, cardY, cardX + cardW - 40, cardY);
      accentGrad.addColorStop(0, 'rgba(16, 185, 129, 0)');
      accentGrad.addColorStop(0.5, 'rgba(52, 211, 153, 0.7)');
      accentGrad.addColorStop(1, 'rgba(16, 185, 129, 0)');
      ctx.strokeStyle = accentGrad;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cardX + 40, cardY + 1);
      ctx.lineTo(cardX + cardW - 40, cardY + 1);
      ctx.stroke();

      // Header: Brand mark + Clipfy + Verified Studio Record pill
      drawClipfyMarkOnCanvas(ctx, cardX + 44, cardY + 40, 48);
      ctx.fillStyle = '#F4F4F5';
      ctx.font = '700 28px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText('Clipfy', cardX + 108, cardY + 66);
      ctx.fillStyle = '#A1A1AA';
      ctx.font = '500 14px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText('Content Rewards Studio', cardX + 108, cardY + 87);

      // Verified pill right
      const pillText = 'VERIFIED STUDIO RECORD';
      ctx.font = '700 13px "JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
      const pillTextW = ctx.measureText(pillText).width;
      const pillW = pillTextW + 44;
      const pillX = cardX + cardW - 44 - pillW;
      const pillY = cardY + 46;
      drawRoundedRect(ctx, pillX, pillY, pillW, 34, 8);
      ctx.fillStyle = 'rgba(16, 185, 129, 0.12)';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.45)';
      ctx.stroke();

      ctx.fillStyle = '#34D399';
      ctx.beginPath();
      ctx.arc(pillX + 18, pillY + 17, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillText(pillText, pillX + 30, pillY + 21.5);

      // Creator handle + DNA badge + Rank badge
      const identityY = cardY + 158;
      ctx.fillStyle = '#FAFAFA';
      ctx.font = '700 44px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText(cleanHandle, cardX + 44, identityY);

      // Niche badge below handle
      const nicheLabel = `CLIPPER DNA: ${primaryNiche.toUpperCase()}`;
      ctx.font = '600 14px "JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
      const nicheW = Math.min(ctx.measureText(nicheLabel).width + 28, 480);
      drawRoundedRect(ctx, cardX + 44, identityY + 20, nicheW, 32, 8);
      ctx.fillStyle = '#18181B';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#3F3F46';
      ctx.stroke();
      ctx.fillStyle = '#E4E4E7';
      ctx.fillText(nicheLabel, cardX + 58, identityY + 41);

      if (safeStreak > 0) {
        const streakLabel = `${safeStreak.toLocaleString('en-US')}D STREAK`;
        const streakW = ctx.measureText(streakLabel).width + 28;
        const sx = cardX + 44 + nicheW + 12;
        drawRoundedRect(ctx, sx, identityY + 20, streakW, 32, 8);
        ctx.fillStyle = 'rgba(245, 158, 11, 0.12)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.4)';
        ctx.stroke();
        ctx.fillStyle = '#FCD34D';
        ctx.fillText(streakLabel, sx + 14, identityY + 41);
      }

      // Rank card top-right of identity row
      const rankBoxW = 196;
      const rankBoxH = 86;
      const rankBoxX = cardX + cardW - 44 - rankBoxW;
      const rankBoxY = identityY - 34;
      drawRoundedRect(ctx, rankBoxX, rankBoxY, rankBoxW, rankBoxH, 14);
      ctx.fillStyle = '#09090B';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#27272A';
      ctx.stroke();
      ctx.fillStyle = '#A1A1AA';
      ctx.font = '600 12px "JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
      ctx.fillText('WEEKLY RANK', rankBoxX + 20, rankBoxY + 28);
      ctx.fillStyle = '#34D399';
      ctx.font = '700 32px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText(formattedRank, rankBoxX + 20, rankBoxY + 66);

      // 3 Stat Tiles Row
      const tilesY = cardY + 252;
      const tileGap = 20;
      const tileW = (cardW - 88 - tileGap * 2) / 3;
      const tileH = 192;

      const stats = [
        {
          label: 'VERIFIED EARNINGS',
          value: `$${safeEarnings.toLocaleString('en-US', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}`,
          sub: 'Content Rewards tracked payout',
          accent: '#34D399',
          border: 'rgba(16, 185, 129, 0.35)',
        },
        {
          label: 'TOTAL VIEWS',
          value: safeViews.toLocaleString('en-US'),
          sub: 'Verified short-form reach',
          accent: '#F4F4F5',
          border: '#27272A',
        },
        {
          label: 'TRACKED CLIPS',
          value: safeClips.toLocaleString('en-US'),
          sub: 'Published & audited assets',
          accent: '#F4F4F5',
          border: '#27272A',
        },
      ];

      stats.forEach((stat, idx) => {
        const tx = cardX + 44 + idx * (tileW + tileGap);
        drawRoundedRect(ctx, tx, tilesY, tileW, tileH, 16);
        ctx.fillStyle = '#09090B';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = stat.border;
        ctx.stroke();

        ctx.fillStyle = '#A1A1AA';
        ctx.font = '600 13px "JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
        ctx.fillText(stat.label, tx + 24, tilesY + 42);

        ctx.fillStyle = stat.accent;
        ctx.font = '700 44px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.fillText(stat.value, tx + 24, tilesY + 112);

        ctx.fillStyle = '#71717A';
        ctx.font = '500 14px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.fillText(stat.sub, tx + 24, tilesY + 156);
      });

      // Footer strip
      const footerY = cardY + cardH - 36;
      ctx.strokeStyle = '#27272A';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cardX + 44, footerY - 30);
      ctx.lineTo(cardX + cardW - 44, footerY - 30);
      ctx.stroke();

      ctx.fillStyle = '#A1A1AA';
      ctx.font = '600 14px "JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
      ctx.fillText('Verified via clipfy.app', cardX + 44, footerY);

      const dateStr = new Date().toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
      const rightLabel = `ISSUED ${dateStr.toUpperCase()}`;
      const rightW = ctx.measureText(rightLabel).width;
      ctx.fillStyle = '#71717A';
      ctx.fillText(rightLabel, cardX + cardW - 44 - rightW, footerY);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((result) => resolve(result), 'image/png')
      );
      if (!blob) return;

      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = `clipfy-verified-${(handle || 'clipper').replace(/[^a-zA-Z0-9_-]/g, '') || 'card'}.png`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(objectUrl);

      playShieldVerified();
      setDownloaded(true);
      window.setTimeout(() => setDownloaded(false), 2600);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Verified Studio Flex Card"
    >
      <div className="w-full max-w-2xl bg-[#111113] border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Award className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">Verified Studio Flex Card</h2>
              <p className="text-xs text-zinc-400">
                Export a crisp PNG record of your Content Rewards earnings and ranking.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Flex Card modal"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/70 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Interactive 3D Card Preview */}
        <div className="p-5 sm:p-6 bg-[#09090B]">
          <TiltSpotlightCard
            tone="emerald"
            maxTiltDeg={4}
            className="rounded-2xl bg-[#111113] border border-zinc-800 p-5 sm:p-6 shadow-2xl overflow-hidden"
          >
            {/* Subtle top hairline shimmer */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-emerald-400/60 to-transparent"
            />

            {/* Top card strip */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
              <ClipfyLogo size="sm" showTagline showStoryPopover={false} />
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-[11px] font-code font-semibold text-emerald-300 tracking-wide">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                VERIFIED STUDIO RECORD
              </div>
            </div>

            {/* Identity + Rank Row */}
            <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
              <div className="space-y-2.5">
                <div className="text-2xl sm:text-3xl font-bold tracking-tight text-zinc-100">
                  {cleanHandle}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-zinc-900 border border-zinc-800 text-[11px] font-code text-zinc-200">
                    <Sparkles className="w-3 h-3 text-emerald-400" />
                    DNA: {primaryNiche}
                  </span>
                  {safeStreak > 0 && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-500/10 border border-amber-500/30 text-[11px] font-code text-amber-300">
                      <Zap className="w-3 h-3 text-amber-400" />
                      {safeStreak.toLocaleString('en-US')}d Streak
                    </span>
                  )}
                </div>
              </div>

              <div className="rounded-xl bg-[#09090B] border border-zinc-800 px-3.5 py-2.5 min-w-[118px]">
                <div className="text-[10px] font-code uppercase tracking-wider text-zinc-500 flex items-center gap-1">
                  <Trophy className="w-3 h-3 text-amber-400" />
                  Weekly Rank
                </div>
                <div className="text-xl font-bold text-emerald-400 font-code mt-0.5">
                  {formattedRank}
                </div>
              </div>
            </div>

            {/* 3 KPI Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">
              <div className="rounded-xl bg-[#09090B] border border-emerald-500/30 p-3.5">
                <div className="text-[10px] font-code uppercase tracking-wider text-zinc-400">
                  Verified Earnings
                </div>
                <div className="text-2xl font-bold text-emerald-400 mt-1 font-code">
                  <AnimatedNumber
                    value={safeEarnings}
                    prefix="$"
                    minimumFractionDigits={2}
                    maximumFractionDigits={2}
                  />
                </div>
                <div className="text-[11px] text-zinc-500 mt-1">Tracked payout pool</div>
              </div>

              <div className="rounded-xl bg-[#09090B] border border-zinc-800 p-3.5">
                <div className="text-[10px] font-code uppercase tracking-wider text-zinc-400">
                  Total Views
                </div>
                <div className="text-2xl font-bold text-zinc-100 mt-1 font-code">
                  <AnimatedNumber value={safeViews} />
                </div>
                <div className="text-[11px] text-zinc-500 mt-1">Short-form reach</div>
              </div>

              <div className="rounded-xl bg-[#09090B] border border-zinc-800 p-3.5">
                <div className="text-[10px] font-code uppercase tracking-wider text-zinc-400">
                  Tracked Clips
                </div>
                <div className="text-2xl font-bold text-zinc-100 mt-1 font-code">
                  <AnimatedNumber value={safeClips} />
                </div>
                <div className="text-[11px] text-zinc-500 mt-1">Audited submissions</div>
              </div>
            </div>

            {/* Footer Stamp */}
            <div className="pt-3 border-t border-zinc-800/80 flex items-center justify-between gap-2 text-[11px] font-code text-zinc-500">
              <span className="text-zinc-400">Verified via clipfy.app</span>
              <span>
                {new Date().toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                })}
              </span>
            </div>
          </TiltSpotlightCard>
        </div>

        {/* Footer Action Bar */}
        <div className="px-5 py-4 border-t border-zinc-800 bg-[#111113] flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setShowPublicHandle((prev) => !prev)}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-[#09090B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-300 transition-colors cursor-pointer"
          >
            {showPublicHandle ? (
              <>
                <Eye className="w-3.5 h-3.5 text-emerald-400" />
                <span>Handle Visible ({cleanHandle})</span>
              </>
            ) : (
              <>
                <EyeOff className="w-3.5 h-3.5 text-amber-400" />
                <span>Masked Mode ({cleanHandle})</span>
              </>
            )}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg border border-zinc-800 text-xs font-medium text-zinc-300 hover:bg-zinc-800/70 transition-colors cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              onClick={handleDownloadPng}
              disabled={downloading}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-zinc-950 text-xs font-semibold transition-colors cursor-pointer"
            >
              {downloaded ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>PNG Downloaded</span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" />
                  <span>{downloading ? 'Rendering PNG...' : 'Download PNG'}</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
