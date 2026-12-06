import React, { useMemo, useState } from 'react';
import {
  Award,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  Receipt,
  ShieldCheck,
  Trophy,
  X,
} from 'lucide-react';
import { ClipperDNA } from '../../shared/types';
import {
  buildStudioReferralUrl,
  maskLeaderboardHandle,
  resolveStudioReferralCode,
} from '../../shared/engine';
import { ClipfyLogo, SliceMascot3D } from './BrandMark';
import { AnimatedNumber, TiltSpotlightCard } from './MotionPrimitives';
import { playShieldLock, playSliceTick } from '../utils/soundFx';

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
  referralCode?: string;
  shieldPassRate?: number | null;
  clipperLevel?: number;
}

function buildQrMatrix(seedText: string, size = 15): boolean[][] {
  const matrix: boolean[][] = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => false)
  );

  const placeFinder = (ox: number, oy: number) => {
    for (let dy = 0; dy < 5; dy++) {
      for (let dx = 0; dx < 5; dx++) {
        const isBorder = dx === 0 || dx === 4 || dy === 0 || dy === 4;
        const isCenter = dx === 2 && dy === 2;
        matrix[oy + dy][ox + dx] = isBorder || isCenter;
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(size - 5, 0);
  placeFinder(0, size - 5);

  let hash = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const inTopLeft = x < 6 && y < 6;
      const inTopRight = x >= size - 6 && y < 6;
      const inBottomLeft = x < 6 && y >= size - 6;
      if (inTopLeft || inTopRight || inBottomLeft) continue;

      hash ^= (x * 31 + y * 17 + 7) & 0xff;
      hash = Math.imul(hash, 16777619);
      matrix[y][x] = (Math.abs(hash) % 10) < 5;
    }
  }

  return matrix;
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

function drawClipfyMarkOnCanvas(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number
) {
  ctx.save();
  drawRoundedRect(ctx, x, y, size, size, size * 0.25);
  ctx.fillStyle = '#111113';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#27272A';
  ctx.stroke();

  const scale = size / 32;
  ctx.translate(x, y);
  ctx.scale(scale, scale);

  drawRoundedRect(ctx, 8, 3, 16, 26, 3.6);
  ctx.fillStyle = '#1C1C20';
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = '#3F3F46';
  ctx.stroke();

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

  ctx.beginPath();
  ctx.moveTo(13.2, 11.4);
  ctx.lineTo(21.4, 16);
  ctx.lineTo(13.2, 20.6);
  ctx.closePath();
  ctx.fillStyle = '#10B981';
  ctx.fill();

  ctx.restore();
}

export function computeClipperLevel(
  safeViews: number,
  safeEarnings: number,
  clipperLevel?: number
): number {
  if (typeof clipperLevel === 'number' && clipperLevel > 0) {
    return Math.round(clipperLevel);
  }
  return Math.max(
    1,
    Math.min(99, Math.floor(safeViews / 25000 + safeEarnings / 100) + 1)
  );
}

export function resolveCleanRefCode(handle: string, referralCode?: string): string {
  return resolveStudioReferralCode(referralCode, handle);
}

export interface ExportClipperReceiptParams {
  handle: string;
  cleanHandle: string;
  primaryNiche: string;
  safeEarnings: number;
  safeViews: number;
  safeClips: number;
  safeStreak: number;
  safePassRate: number | null;
  computedLevel: number;
  formattedRank: string;
  cleanRefCode: string;
}

export async function exportClipperReceiptPng(
  params: ExportClipperReceiptParams
): Promise<boolean> {
  const {
    handle,
    cleanHandle,
    primaryNiche,
    safeEarnings,
    safeViews,
    safeClips,
    safeStreak,
    safePassRate,
    computedLevel,
    formattedRank,
    cleanRefCode,
  } = params;

  const { url: referralFullUrl, displayUrl: referralDisplayUrl } =
    buildStudioReferralUrl(cleanRefCode, handle);
  const qrMatrix = buildQrMatrix(referralFullUrl);

  // Portrait 1080 x 1350 Studio Receipt PNG export
  const width = 1080;
  const height = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  // Obsidian backdrop
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, width, height);

  // Subtle architectural grid lines
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
  ctx.lineWidth = 1;
  for (let gx = 54; gx < width; gx += 54) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, height);
    ctx.stroke();
  }
  for (let gy = 54; gy < height; gy += 54) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(width, gy);
    ctx.stroke();
  }

  // Metallic Emerald top radial spotlight
  const topGlow = ctx.createRadialGradient(540, 220, 40, 540, 260, 640);
  topGlow.addColorStop(0, 'rgba(16, 185, 129, 0.24)');
  topGlow.addColorStop(0.55, 'rgba(16, 185, 129, 0.06)');
  topGlow.addColorStop(1, 'rgba(9, 9, 11, 0)');
  ctx.fillStyle = topGlow;
  ctx.fillRect(0, 0, width, height);

  // Metallic Receipt Body
  const cardX = 72;
  const cardY = 64;
  const cardW = width - 144;
  const cardH = height - 128;

  const metalGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
  metalGrad.addColorStop(0, '#18181D');
  metalGrad.addColorStop(0.45, '#111114');
  metalGrad.addColorStop(1, '#0C0C0F');

  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 32);
  ctx.fillStyle = metalGrad;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#27272A';
  ctx.stroke();

  // Top Metallic Emerald Sheen Hairline
  const sheenGrad = ctx.createLinearGradient(cardX + 60, cardY, cardX + cardW - 60, cardY);
  sheenGrad.addColorStop(0, 'rgba(16, 185, 129, 0)');
  sheenGrad.addColorStop(0.5, 'rgba(52, 211, 153, 0.85)');
  sheenGrad.addColorStop(1, 'rgba(16, 185, 129, 0)');
  ctx.strokeStyle = sheenGrad;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(cardX + 60, cardY + 2);
  ctx.lineTo(cardX + cardW - 60, cardY + 2);
  ctx.stroke();

  // Header Brand + Receipt Stamp
  drawClipfyMarkOnCanvas(ctx, cardX + 52, cardY + 52, 56);
  ctx.fillStyle = '#FAFAFA';
  ctx.font = '700 32px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText('Clipfy', cardX + 124, cardY + 80);
  ctx.fillStyle = '#A1A1AA';
  ctx.font = '500 16px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText('Content Rewards Studio Receipt', cardX + 124, cardY + 105);

  const stampLabel = 'VERIFIED RECEIPT';
  ctx.font = '700 15px "JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
  const stampW = ctx.measureText(stampLabel).width + 44;
  const stampX = cardX + cardW - 52 - stampW;
  const stampY = cardY + 60;
  drawRoundedRect(ctx, stampX, stampY, stampW, 40, 10);
  ctx.fillStyle = 'rgba(16, 185, 129, 0.14)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(16, 185, 129, 0.5)';
  ctx.stroke();
  ctx.fillStyle = '#34D399';
  ctx.fillText(stampLabel, stampX + 22, stampY + 25);

  // Perforated Divider #1
  const perfY1 = cardY + 150;
  ctx.save();
  ctx.setLineDash([8, 8]);
  ctx.strokeStyle = '#27272A';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cardX + 24, perfY1);
  ctx.lineTo(cardX + cardW - 24, perfY1);
  ctx.stroke();
  ctx.restore();

  // Side notches at perforation
  ctx.fillStyle = '#09090B';
  ctx.beginPath();
  ctx.arc(cardX, perfY1, 14, 0, Math.PI * 2);
  ctx.arc(cardX + cardW, perfY1, 14, 0, Math.PI * 2);
  ctx.fill();

  // Creator Handle + Level Pill + Niche
  const idY = cardY + 230;
  ctx.fillStyle = '#A1A1AA';
  ctx.font = '600 15px "JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
  ctx.fillText('CREATOR HANDLE', cardX + 52, idY - 34);

  ctx.fillStyle = '#FAFAFA';
  ctx.font = '700 54px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText(cleanHandle, cardX + 52, idY + 22);

  // Level Badge Right
  const lvlLabel = `LEVEL ${computedLevel} CLIPPER`;
  ctx.font = '700 16px "JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
  const lvlW = ctx.measureText(lvlLabel).width + 44;
  const lvlX = cardX + cardW - 52 - lvlW;
  const lvlY = idY - 20;
  drawRoundedRect(ctx, lvlX, lvlY, lvlW, 48, 12);
  ctx.fillStyle = '#18181B';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(16, 185, 129, 0.45)';
  ctx.stroke();
  ctx.fillStyle = '#34D399';
  ctx.fillText(lvlLabel, lvlX + 22, lvlY + 30);

  // Niche & Streak subtitle
  ctx.fillStyle = '#A1A1AA';
  ctx.font = '500 18px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  const metaSub =
    safeStreak > 0
      ? `${primaryNiche}  ·  ${safeStreak.toLocaleString('en-US')}-Day Studio Streak`
      : `${primaryNiche}  ·  Content Rewards Active`;
  ctx.fillText(metaSub, cardX + 52, idY + 66);

  // Hero Earnings Panel
  const heroBoxY = idY + 114;
  const heroBoxW = cardW - 104;
  const heroBoxH = 216;
  drawRoundedRect(ctx, cardX + 52, heroBoxY, heroBoxW, heroBoxH, 22);
  ctx.fillStyle = '#09090B';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(16, 185, 129, 0.35)';
  ctx.stroke();

  ctx.fillStyle = '#A1A1AA';
  ctx.font = '600 16px "JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
  ctx.fillText('VERIFIED & PIPELINE EARNINGS', cardX + 86, heroBoxY + 52);

  const formattedEarnings = `$${safeEarnings.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  ctx.fillStyle = '#34D399';
  ctx.font = '700 84px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText(formattedEarnings, cardX + 86, heroBoxY + 148);

  ctx.fillStyle = '#71717A';
  ctx.font = '500 17px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText(
    `${safeClips.toLocaleString('en-US')} audited clips tracked across short-form campaigns`,
    cardX + 86,
    heroBoxY + 188
  );

  // 3 Receipt Metric Tiles
  const rowY = heroBoxY + heroBoxH + 28;
  const gap = 20;
  const tileW = (heroBoxW - gap * 2) / 3;
  const tileH = 176;

  const receiptTiles = [
    {
      label: 'TRACKED VIEWS',
      value: safeViews.toLocaleString('en-US'),
      sub: 'Verified reach',
      color: '#FAFAFA',
    },
    {
      label: 'SHIELD PASS RATE',
      value: safePassRate !== null ? `${safePassRate.toFixed(1)}%` : 'N/A',
      sub: safePassRate !== null ? 'Compliance score' : 'No clips audited yet',
      color: safePassRate !== null ? '#34D399' : '#A1A1AA',
    },
    {
      label: 'STUDIO STANDING',
      value: formattedRank,
      sub: `${safeClips.toLocaleString('en-US')} clips logged`,
      color: '#FAFAFA',
    },
  ];

  receiptTiles.forEach((tile, idx) => {
    const tx = cardX + 52 + idx * (tileW + gap);
    drawRoundedRect(ctx, tx, rowY, tileW, tileH, 18);
    ctx.fillStyle = '#09090B';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#27272A';
    ctx.stroke();

    ctx.fillStyle = '#A1A1AA';
    ctx.font = '600 13px "JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(tile.label, tx + 24, rowY + 42);

    ctx.fillStyle = tile.color;
    ctx.font = '700 40px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(tile.value, tx + 24, rowY + 106);

    ctx.fillStyle = '#71717A';
    ctx.font = '500 15px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(tile.sub, tx + 24, rowY + 144);
  });

  // Perforated Divider #2 above QR Receipt Footer
  const perfY2 = rowY + tileH + 46;
  ctx.save();
  ctx.setLineDash([8, 8]);
  ctx.strokeStyle = '#27272A';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cardX + 24, perfY2);
  ctx.lineTo(cardX + cardW - 24, perfY2);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = '#09090B';
  ctx.beginPath();
  ctx.arc(cardX, perfY2, 14, 0, Math.PI * 2);
  ctx.arc(cardX + cardW, perfY2, 14, 0, Math.PI * 2);
  ctx.fill();

  // QR Matrix + Referral Footer Block
  const qrBoxY = perfY2 + 44;
  const qrSizePx = 180;
  const qrX = cardX + 52;
  drawRoundedRect(ctx, qrX, qrBoxY, qrSizePx + 24, qrSizePx + 24, 16);
  ctx.fillStyle = '#FAFAFA';
  ctx.fill();

  const cellPx = qrSizePx / qrMatrix.length;
  ctx.fillStyle = '#09090B';
  qrMatrix.forEach((row, ry) => {
    row.forEach((filled, rx) => {
      if (!filled) return;
      ctx.fillRect(
        qrX + 12 + rx * cellPx,
        qrBoxY + 12 + ry * cellPx,
        Math.ceil(cellPx),
        Math.ceil(cellPx)
      );
    });
  });

  const refTextX = qrX + qrSizePx + 58;
  ctx.fillStyle = '#A1A1AA';
  ctx.font = '600 15px "JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
  ctx.fillText('VERIFIED STUDIO REFERRAL PASS', refTextX, qrBoxY + 42);

  ctx.fillStyle = '#FAFAFA';
  ctx.font = '700 30px "JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(referralDisplayUrl, refTextX, qrBoxY + 92);

  ctx.fillStyle = '#34D399';
  ctx.font = '600 18px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText(`Invite Code: ?ref=${cleanRefCode}`, refTextX, qrBoxY + 134);

  const dateStr = new Date().toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  ctx.fillStyle = '#71717A';
  ctx.font = '500 15px "JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(
    `ISSUED ${dateStr.toUpperCase()} · NON-TRANSFERABLE STUDIO RECORD`,
    refTextX,
    qrBoxY + 184
  );

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((result) => resolve(result), 'image/png')
  );
  if (!blob) return false;

  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = `clipfy-receipt-${(handle || 'clipper').replace(/[^a-zA-Z0-9_-]/g, '') || 'card'}.png`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(objectUrl);

  playShieldLock();
  return true;
}

export interface ClipperReceiptPreviewProps {
  cleanHandle: string;
  primaryNiche: string;
  safeEarnings: number;
  safeViews: number;
  safeClips: number;
  safeStreak: number;
  safePassRate: number | null;
  computedLevel: number;
  weeklyRank?: number | null;
  cleanRefCode: string;
}

export function ClipperReceiptPreview({
  cleanHandle,
  primaryNiche,
  safeEarnings,
  safeViews,
  safeClips,
  safeStreak,
  safePassRate,
  computedLevel,
  weeklyRank,
  cleanRefCode,
}: ClipperReceiptPreviewProps) {
  const qrMatrix = useMemo(
    () => buildQrMatrix(`https://clipfy.app/?ref=${cleanRefCode}`),
    [cleanRefCode]
  );

  return (
    <TiltSpotlightCard
      tone="emerald"
      maxTiltDeg={7}
      className="rounded-2xl bg-gradient-to-b from-[#17171C] via-[#111113] to-[#0B0B0E] border border-zinc-800 hover:border-emerald-500/35 p-5 sm:p-6 shadow-2xl overflow-hidden"
    >
      {/* Dynamic cursor-reactive metallic & holographic glare */}
      <div aria-hidden="true" className="flex-holo-prism z-20" />
      <div aria-hidden="true" className="flex-holo-glare z-20" />
      {/* Metallic top highlight hairline */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-emerald-400/80 to-transparent"
      />

      {/* Header Strip: ClipfyLogo + SLICE Badge */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-dashed border-zinc-800">
        <div className="flex items-center gap-3">
          <ClipfyLogo size="sm" showTagline showStoryPopover={false} />
          <div className="hidden sm:flex items-center -my-2 scale-[0.65] origin-left">
            <SliceMascot3D
              size="sm"
              mood="verified"
              hideSpeechBubble={true}
              interactive={false}
            />
          </div>
        </div>

        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-[11px] font-code font-semibold text-emerald-300 tracking-wide">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.8} />
          <span>VERIFIED RECEIPT</span>
        </div>
      </div>

      {/* Identity + Level Badge */}
      <div className="flex flex-wrap items-start justify-between gap-4 py-5">
        <div className="space-y-1.5 min-w-0">
          <div className="text-[10px] font-code uppercase tracking-wider text-zinc-500">
            Creator Handle
          </div>
          <div className="text-2xl sm:text-3xl font-bold tracking-tight text-zinc-100 truncate">
            {cleanHandle}
          </div>
          <div className="text-xs text-zinc-400 font-mono-num">
            {primaryNiche}
            {safeStreak > 0 ? ` · ${safeStreak.toLocaleString('en-US')}d Streak` : ''}
          </div>
        </div>

        <div className="rounded-xl bg-[#09090B]/90 border border-emerald-500/30 px-3.5 py-2.5 min-w-[132px]">
          <div className="text-[10px] font-code uppercase tracking-wider text-zinc-400 flex items-center gap-1">
            <Award className="w-3 h-3 text-emerald-400" strokeWidth={1.8} />
            <span>Clipper Level</span>
          </div>
          <div className="text-lg font-bold text-emerald-400 font-mono-num mt-0.5 flex items-center gap-2">
            <span>Level {computedLevel}</span>
            {weeklyRank && weeklyRank > 0 && (
              <span className="inline-flex items-center gap-1 text-xs text-amber-300">
                <Trophy className="w-3 h-3" strokeWidth={1.8} />
                #{weeklyRank.toLocaleString('en-US')}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Receipt Metrics Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pb-5">
        <div className="rounded-xl bg-[#09090B]/95 border border-emerald-500/30 p-3.5">
          <div className="text-[10px] font-code uppercase tracking-wider text-zinc-400">
            Verified &amp; Pipeline
          </div>
          <div className="text-2xl font-bold text-emerald-400 mt-1 font-mono-num">
            <AnimatedNumber
              value={safeEarnings}
              prefix="$"
              minimumFractionDigits={2}
              maximumFractionDigits={2}
            />
          </div>
          <div className="text-[11px] text-zinc-500 mt-1">
            Tracked earnings
          </div>
        </div>

        <div className="rounded-xl bg-[#09090B]/95 border border-zinc-800 p-3.5">
          <div className="text-[10px] font-code uppercase tracking-wider text-zinc-400">
            Tracked Views
          </div>
          <div className="text-2xl font-bold text-zinc-100 mt-1 font-mono-num">
            <AnimatedNumber value={safeViews} />
          </div>
          <div className="text-[11px] text-zinc-500 mt-1">
            {safeClips.toLocaleString('en-US')} clips audited
          </div>
        </div>

        <div className="rounded-xl bg-[#09090B]/95 border border-zinc-800 p-3.5">
          <div className="text-[10px] font-code uppercase tracking-wider text-zinc-400">
            Rejection Shield
          </div>
          {safePassRate !== null ? (
            <>
              <div className="text-2xl font-bold text-emerald-400 mt-1 font-mono-num">
                <AnimatedNumber
                  value={safePassRate}
                  minimumFractionDigits={1}
                  maximumFractionDigits={1}
                  suffix="%"
                />
              </div>
              <div className="text-[11px] text-zinc-500 mt-1">
                Pre-submit pass rate
              </div>
            </>
          ) : (
            <>
              <div className="text-sm font-semibold text-zinc-300 mt-2">
                No clips audited yet
              </div>
              <div className="text-[11px] text-zinc-500 mt-1">
                Log clips to calculate pass rate
              </div>
            </>
          )}
        </div>
      </div>

      {/* Perforated Tear Line + Vector QR & Referral Code */}
      <div className="pt-4 border-t border-dashed border-zinc-800 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="p-1.5 rounded-lg bg-zinc-100 shrink-0" aria-hidden="true">
            <svg
              width="52"
              height="52"
              viewBox={`0 0 ${qrMatrix.length} ${qrMatrix.length}`}
              shapeRendering="crispEdges"
            >
              {qrMatrix.map((row, ry) =>
                row.map((cell, rx) =>
                  cell ? (
                    <rect
                      key={`${rx}-${ry}`}
                      x={rx}
                      y={ry}
                      width={1}
                      height={1}
                      fill="#09090B"
                    />
                  ) : null
                )
              )}
            </svg>
          </div>

          <div className="space-y-0.5">
            <div className="text-[10px] font-code uppercase tracking-wider text-zinc-500">
              Verified Studio Pass
            </div>
            <div className="text-xs font-code font-semibold text-zinc-100">
              clipfy.app/?ref={cleanRefCode}
            </div>
            <div className="text-[11px] text-emerald-400 font-mono-num">
              Referral Code: ?ref={cleanRefCode}
            </div>
          </div>
        </div>

        <div className="text-right text-[11px] font-code text-zinc-500">
          <div>ISSUED</div>
          <div className="text-zinc-300">
            {new Date().toLocaleDateString('en-US', {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            })}
          </div>
        </div>
      </div>
    </TiltSpotlightCard>
  );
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
  referralCode,
  shieldPassRate = null,
  clipperLevel,
}: FlexCardModalProps) {
  const [showPublicHandle, setShowPublicHandle] = useState<boolean>(
    initialShowPublicHandle
  );
  const [downloading, setDownloading] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [copiedCaption, setCopiedCaption] = useState(false);

  const cleanHandle = useMemo(() => {
    const base = (handle || 'clipper').trim().replace(/^@+/, '') || 'clipper';
    return showPublicHandle ? `@${base}` : maskLeaderboardHandle(base);
  }, [handle, showPublicHandle]);

  const primaryNiche = useMemo(() => {
    const pillar = clipperDna?.primaryPillars?.[0]?.trim();
    return pillar || 'Short-Form Creator';
  }, [clipperDna]);

  const safeEarnings = Number.isFinite(verifiedEarningsUsd)
    ? Math.max(0, verifiedEarningsUsd)
    : 0;
  const safeViews = Number.isFinite(totalViews)
    ? Math.max(0, Math.round(totalViews))
    : 0;
  const safeClips = Number.isFinite(clipCount)
    ? Math.max(0, Math.round(clipCount))
    : 0;
  const safeStreak = Number.isFinite(streakDays)
    ? Math.max(0, Math.round(streakDays))
    : 0;
  const safePassRate =
    typeof shieldPassRate === 'number' && Number.isFinite(shieldPassRate)
      ? Math.max(0, Math.min(100, Number(shieldPassRate.toFixed(1))))
      : null;

  const computedLevel = useMemo(
    () => computeClipperLevel(safeViews, safeEarnings, clipperLevel),
    [clipperLevel, safeViews, safeEarnings]
  );

  const cleanRefCode = useMemo(
    () => resolveCleanRefCode(handle, referralCode),
    [referralCode, handle]
  );

  const formattedRank =
    weeklyRank && weeklyRank > 0
      ? `#${weeklyRank.toLocaleString('en-US')}`
      : `Level ${computedLevel}`;

  if (!isOpen) return null;

  const handleCopyFlexCaption = async () => {
    const earningsFormatted = safeEarnings.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    const shieldSummary =
      safePassRate !== null
        ? `${safePassRate.toFixed(1)}% Rejection Shield Pass Rate`
        : 'No clips audited yet';
    const { displayUrl } = buildStudioReferralUrl(cleanRefCode, handle);
    const caption = `${cleanHandle} | Level ${computedLevel} Clipper | $${earningsFormatted} Verified & Pipeline Earnings | ${safeViews.toLocaleString('en-US')} Views | ${shieldSummary} — ${displayUrl}`;

    try {
      await navigator.clipboard.writeText(caption);
      playSliceTick();
      setCopiedCaption(true);
      window.setTimeout(() => setCopiedCaption(false), 2400);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleDownloadPng = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const ok = await exportClipperReceiptPng({
        handle,
        cleanHandle,
        primaryNiche,
        safeEarnings,
        safeViews,
        safeClips,
        safeStreak,
        safePassRate,
        computedLevel,
        formattedRank,
        cleanRefCode,
      });
      if (ok) {
        setDownloaded(true);
        window.setTimeout(() => setDownloaded(false), 2600);
      }
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="3D Metallic Clipper Receipt and Flex Card"
    >
      <div className="w-full max-w-2xl bg-[#111113] border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden my-auto">
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Receipt className="w-4 h-4" strokeWidth={1.75} />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                Clipper Receipt / Flex Card
              </h2>
              <p className="text-xs text-zinc-400">
                Export a 1080 x 1350 metallic studio receipt PNG ready for Discord or X.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Flex Card modal"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/70 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Interactive 3D Metallic Studio Receipt Preview */}
        <div className="p-5 sm:p-6 bg-[#09090B]">
          <ClipperReceiptPreview
            cleanHandle={cleanHandle}
            primaryNiche={primaryNiche}
            safeEarnings={safeEarnings}
            safeViews={safeViews}
            safeClips={safeClips}
            safeStreak={safeStreak}
            safePassRate={safePassRate}
            computedLevel={computedLevel}
            weeklyRank={weeklyRank}
            cleanRefCode={cleanRefCode}
          />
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
                <Eye className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                <span>Handle Visible ({cleanHandle})</span>
              </>
            ) : (
              <>
                <EyeOff className="w-3.5 h-3.5 text-amber-400" strokeWidth={1.75} />
                <span>Masked Mode ({cleanHandle})</span>
              </>
            )}
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyFlexCaption()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-200 transition-colors cursor-pointer"
            >
              {copiedCaption ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" strokeWidth={2} />
                  <span className="text-emerald-400">Copied Caption</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                  <span>Copy Flex Caption</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => void handleDownloadPng()}
              disabled={downloading}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-zinc-950 text-xs font-semibold transition-colors cursor-pointer"
            >
              {downloaded ? (
                <>
                  <Check className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>Receipt Downloaded</span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>
                    {downloading ? 'Rendering PNG...' : 'Download PNG Receipt'}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
