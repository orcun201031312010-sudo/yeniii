import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  FolderKanban,
  Receipt,
  ShieldCheck,
} from 'lucide-react';
import type { PublicUser } from '../../shared/types';
import {
  buildStudioReferralUrl,
  maskLeaderboardHandle,
} from '../../shared/engine';
import {
  ClipperReceiptPreview,
  computeClipperLevel,
  exportClipperReceiptPng,
  resolveCleanRefCode,
} from './FlexCardModal';
import { playSliceTick } from '../utils/soundFx';

interface WorkspaceFlexViewProps {
  user: PublicUser;
  verifiedEarningsUsd: number;
  totalViews: number;
  clipCount: number;
  weeklyRank?: number | null;
  shieldPassRate?: number | null;
  onOpenMyClips: () => void;
}

export function WorkspaceFlexView({
  user,
  verifiedEarningsUsd,
  totalViews,
  clipCount,
  weeklyRank,
  shieldPassRate = null,
  onOpenMyClips,
}: WorkspaceFlexViewProps) {
  const baseHandle =
    user.handle?.trim() ||
    user.name?.trim() ||
    user.email.split('@')[0] ||
    'clipper';

  const [showPublicHandle, setShowPublicHandle] = useState<boolean>(
    user.showOnLeaderboard ?? true
  );
  const [downloading, setDownloading] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [copiedCaption, setCopiedCaption] = useState(false);

  const cleanHandle = useMemo(() => {
    const clean = baseHandle.replace(/^@+/, '') || 'clipper';
    return showPublicHandle ? `@${clean}` : maskLeaderboardHandle(clean);
  }, [baseHandle, showPublicHandle]);

  const primaryNiche = useMemo(() => {
    const pillar = user.clipperDna?.primaryPillars?.[0]?.trim();
    return pillar || 'Short-Form Creator';
  }, [user.clipperDna]);

  const safeEarnings = Number.isFinite(verifiedEarningsUsd)
    ? Math.max(0, verifiedEarningsUsd)
    : 0;
  const safeViews = Number.isFinite(totalViews)
    ? Math.max(0, Math.round(totalViews))
    : 0;
  const safeClips = Number.isFinite(clipCount)
    ? Math.max(0, Math.round(clipCount))
    : 0;
  const safeStreak = Math.max(0, Math.round(user.streakDays ?? 0));
  const safePassRate =
    typeof shieldPassRate === 'number' && Number.isFinite(shieldPassRate)
      ? Math.max(0, Math.min(100, Number(shieldPassRate.toFixed(1))))
      : null;

  const computedLevel = useMemo(
    () => computeClipperLevel(safeViews, safeEarnings),
    [safeViews, safeEarnings]
  );

  const cleanRefCode = useMemo(
    () => resolveCleanRefCode(baseHandle, user.referralCode),
    [baseHandle, user.referralCode]
  );

  const formattedRank =
    weeklyRank && weeklyRank > 0
      ? `#${weeklyRank.toLocaleString('en-US')}`
      : `Level ${computedLevel}`;

  const handleCopyFlexCaption = async () => {
    const earningsFormatted = safeEarnings.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    const shieldSummary =
      safePassRate !== null
        ? `${safePassRate.toFixed(1)}% Rejection Shield Pass Rate`
        : 'No clips audited yet';
    const { displayUrl } = buildStudioReferralUrl(cleanRefCode, baseHandle);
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
        handle: baseHandle,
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
    <section
      aria-label="Clipper Receipt and Flex Card Showcase"
      className="animate-in fade-in slide-in-from-bottom-2 duration-300 space-y-6"
    >
      {/* Header */}
      <div className="rounded-xl bg-[#111113] border border-zinc-800 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="w-10 h-10 rounded-lg bg-[#09090B] border border-zinc-800 flex items-center justify-center text-emerald-400 shrink-0">
            <Receipt className="w-5 h-5" strokeWidth={1.75} />
          </div>
          <div className="space-y-1 min-w-0">
            <h1 className="text-lg sm:text-xl font-semibold text-zinc-100 tracking-tight">
              Clipper Receipt &amp; Flex Card
            </h1>
            <p className="text-xs text-zinc-400">
              Interactive 3D metallic studio receipt reflecting your live tracked earnings, views, and Rejection Shield pass rate.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenMyClips}
          className="h-9 px-3.5 rounded-lg bg-[#09090B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
        >
          <FolderKanban className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
          <span>Update Clips in My Clips</span>
        </button>
      </div>

      {/* 2-Column Studio Showcase */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Interactive 3D Metallic Tilt Card */}
        <div className="lg:col-span-7">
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

        {/* Right: Export & Privacy Mask Controls */}
        <div className="lg:col-span-5 rounded-2xl bg-[#111113] border border-zinc-800 p-5 sm:p-6 space-y-5">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-zinc-100">
              Export &amp; Privacy Controls
            </h2>
            <p className="text-xs text-zinc-400">
              Render a crisp 1080 x 1350 portrait PNG receipt or copy your verified caption for Discord and X.
            </p>
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => void handleDownloadPng()}
              disabled={downloading}
              className="w-full h-10 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-zinc-950 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {downloaded ? (
                <>
                  <Check className="w-4 h-4" strokeWidth={2} />
                  <span>PNG Receipt Downloaded</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" strokeWidth={2} />
                  <span>
                    {downloading ? 'Rendering 1080 x 1350 PNG...' : 'Download PNG Receipt'}
                  </span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => void handleCopyFlexCaption()}
              className="w-full h-10 px-4 rounded-lg bg-[#09090B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-100 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {copiedCaption ? (
                <>
                  <Check className="w-4 h-4 text-emerald-400" strokeWidth={2} />
                  <span className="text-emerald-400">Flex Caption Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 text-zinc-400" strokeWidth={1.75} />
                  <span>Copy Flex Caption</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                playSliceTick();
                setShowPublicHandle((prev) => !prev);
              }}
              className="w-full h-10 px-4 rounded-lg bg-[#09090B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-300 inline-flex items-center justify-between gap-2 transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                {showPublicHandle ? (
                  <Eye className="w-4 h-4 text-emerald-400" strokeWidth={1.75} />
                ) : (
                  <EyeOff className="w-4 h-4 text-amber-400" strokeWidth={1.75} />
                )}
                <span>Handle Privacy Mask</span>
              </span>
              <span className="font-mono-num text-[11px] text-zinc-400">
                {showPublicHandle ? `Visible (${cleanHandle})` : `Masked (${cleanHandle})`}
              </span>
            </button>
          </div>

          <div className="pt-4 border-t border-zinc-800/80 divide-y divide-zinc-800/70 text-xs">
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-zinc-400">Export Resolution</span>
              <span className="font-mono-num text-zinc-200">1080 x 1350 PNG</span>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-zinc-400">Clipper Level</span>
              <span className="font-mono-num text-emerald-400">Level {computedLevel}</span>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-zinc-400">Referral QR Code</span>
              <span className="font-code text-zinc-200">?ref={cleanRefCode}</span>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-zinc-400">Compliance Shield</span>
              <span
                className={`inline-flex items-center gap-1 font-mono-num ${
                  safePassRate !== null ? 'text-emerald-400' : 'text-zinc-400'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.8} />
                {safePassRate !== null ? `${safePassRate.toFixed(1)}% Pass` : 'No clips audited yet'}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
