import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Gauge,
  Layers,
  Loader2,
  Lock,
  ScanSearch,
  Sparkles,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import type { Campaign, CandidateVideo, WinnerXRayResult } from '../../shared/types';
import { computeVideoViewsPerDay } from '../../shared/engine';

interface WinnerXRayModalProps {
  open: boolean;
  video: CandidateVideo | null;
  campaign: Campaign | null;
  loading: boolean;
  error: string | null;
  quotaExceeded?: boolean;
  result: WinnerXRayResult | null;
  isPro: boolean;
  remainingDailyScans: number | null;
  onClose: () => void;
  onSendToHookStudio: (result: WinnerXRayResult, video: CandidateVideo | null) => void;
  onOpenUpgrade: () => void;
}

export function WinnerXRayModal({
  open,
  video,
  campaign,
  loading,
  error,
  quotaExceeded = false,
  result,
  isPro,
  remainingDailyScans,
  onClose,
  onSendToHookStudio,
  onOpenUpgrade,
}: WinnerXRayModalProps) {
  const [copiedScript, setCopiedScript] = useState(false);

  useEffect(() => {
    setCopiedScript(false);
  }, [video?.id, result?.clipUrl, open]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open || !video) return null;

  const viewsPerDay = computeVideoViewsPerDay(video);
  const activeTags =
    campaign?.adminOverrideHashtags && campaign.adminOverrideHashtags.length > 0
      ? campaign.adminOverrideHashtags
      : campaign?.rules?.mandatoryHashtags || [];

  const formattedScriptText = result
    ? [
        `0:00-0:03 Opening Hook:\n${result.clonedBlueprint.openingHook}`,
        `0:03-0:18 Core Angle:\n${result.clonedBlueprint.coreAngle}`,
        `0:18-End Loop / CTA:\n${result.clonedBlueprint.loopCta}`,
        ...(activeTags.length > 0 ? [`Campaign Hashtags: ${activeTags.join(' ')}`] : []),
      ].join('\n\n')
    : '';

  function handleCopyClonedScript() {
    if (!formattedScriptText) return;
    navigator.clipboard?.writeText(formattedScriptText).catch(() => {});
    setCopiedScript(true);
    window.setTimeout(() => setCopiedScript(false), 1800);
  }

  const score = result?.replicabilityScore ?? 0;
  const scoreColor =
    score >= 80
      ? 'text-emerald-400'
      : score >= 60
      ? 'text-indigo-400'
      : 'text-amber-400';
  const scoreBarColor =
    score >= 80
      ? 'bg-emerald-400'
      : score >= 60
      ? 'bg-indigo-400'
      : 'bg-amber-400';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="winner-xray-title"
      onClick={onClose}
      className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-sm"
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl h-full bg-[#111113] border-l border-zinc-800 flex flex-col overflow-hidden shadow-2xl animate-studio-enter"
      >
        {/* Top Studio Bar */}
        <header className="px-5 py-4 border-b border-zinc-800 bg-[#09090B] flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-400">
                <ScanSearch className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                <span>Winner X-Ray</span>
              </span>
              <span className="text-zinc-600">&middot;</span>
              <span className="text-xs font-mono-num text-zinc-400">
                {isPro
                  ? 'Unlimited (Pro)'
                  : `${remainingDailyScans ?? 2}/2 daily scans left`}
              </span>
              {result?.transcriptUsed && (
                <>
                  <span className="text-zinc-600">&middot;</span>
                  <span className="text-[11px] font-medium text-emerald-400">
                    Transcript + Metadata
                  </span>
                </>
              )}
            </div>
            <h2
              id="winner-xray-title"
              className="text-sm sm:text-base font-semibold text-zinc-100 leading-snug line-clamp-2"
            >
              {result?.clipTitle || video.caption || video.authorHandle}
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-num text-zinc-400">
              <span>{video.platform}</span>
              <span className="text-zinc-600">&middot;</span>
              <span>{video.authorHandle || '@creator'}</span>
              <span className="text-zinc-600">&middot;</span>
              <span className="text-emerald-400">
                {Number(video.views || 0).toLocaleString('en-US')} views
              </span>
              <span className="text-zinc-600">&middot;</span>
              <span className="text-amber-400">
                {Number(viewsPerDay).toLocaleString('en-US')} views/day
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Winner X-Ray drawer"
            className="w-8 h-8 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-zinc-400 hover:text-zinc-100 inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors"
          >
            <X className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </header>

        {/* Scrollable Analysis Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {loading ? (
            <div className="space-y-4">
              <div className="rounded-lg bg-[#09090B] border border-zinc-800 p-5 flex items-center gap-3">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-400 shrink-0" strokeWidth={1.75} />
                <div className="space-y-0.5">
                  <div className="text-xs font-medium text-zinc-100">
                    Reverse-engineering viral mechanics...
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    Analyzing first 3 seconds, retention pacing, and building campaign-compliant script template.
                  </div>
                </div>
              </div>
              <div className="h-24 rounded-lg bg-[#09090B] border border-zinc-800/80 animate-pulse" />
              <div className="h-32 rounded-lg bg-[#09090B] border border-zinc-800/80 animate-pulse" />
              <div className="h-44 rounded-lg bg-[#09090B] border border-zinc-800/80 animate-pulse" />
            </div>
          ) : error ? (
            <div className="rounded-lg bg-[#09090B] border border-zinc-800 p-5 space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-[#18181B] border border-zinc-800 flex items-center justify-center shrink-0 text-amber-400">
                  {quotaExceeded ? (
                    <Lock className="w-4 h-4" strokeWidth={1.75} />
                  ) : (
                    <Zap className="w-4 h-4 text-rose-400" strokeWidth={1.75} />
                  )}
                </div>
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-zinc-100">
                    {quotaExceeded
                      ? 'Free Daily X-Ray Limit Reached'
                      : 'Unable to Reverse-Engineer Clip'}
                  </div>
                  <p className="text-xs text-zinc-400 leading-relaxed">{error}</p>
                </div>
              </div>

              {quotaExceeded && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenUpgrade();
                  }}
                  className="w-full h-10 px-4 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>Upgrade to Pro for Unlimited X-Ray Scans</span>
                </button>
              )}
            </div>
          ) : result ? (
            <>
              {/* Replicability Score */}
              <section className="rounded-lg bg-[#09090B] border border-zinc-800 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs font-medium text-zinc-300">
                    <Gauge className="w-4 h-4 text-indigo-400" strokeWidth={1.75} />
                    <span>Solo Editor Replicability Score</span>
                  </div>
                  <div className="flex items-baseline gap-1 font-mono-num">
                    <span className={`text-lg font-semibold ${scoreColor}`}>
                      {score}
                    </span>
                    <span className="text-xs text-zinc-500">/100</span>
                  </div>
                </div>
                <div className="w-full h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    style={{ width: `${Math.max(4, Math.min(100, score))}%` }}
                    className={`h-full rounded-full transition-all duration-500 ${scoreBarColor}`}
                  />
                </div>
                <p className="text-[11px] text-zinc-500">
                  {score >= 80
                    ? 'High replicability — standard b-roll, captions, and pacing a solo editor can recreate quickly.'
                    : score >= 60
                    ? 'Moderate replicability — requires tight beat cutting and strong opening framing.'
                    : 'Complex execution — relies on custom reaction timing or harder-to-source footage.'}
                </p>
              </section>

              {/* Hook Anatomy */}
              <section className="rounded-lg bg-[#09090B] border border-zinc-800 p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-zinc-300">
                  <Zap className="w-4 h-4 text-amber-400" strokeWidth={1.75} />
                  <span>Hook Anatomy (First 3 Seconds)</span>
                </div>
                <p className="text-xs sm:text-sm text-zinc-200 leading-relaxed">
                  {result.hookAnatomy}
                </p>
              </section>

              {/* Retention Mechanics */}
              <section className="rounded-lg bg-[#09090B] border border-zinc-800 p-4 space-y-3">
                <div className="flex items-center gap-2 text-xs font-medium text-zinc-300">
                  <Layers className="w-4 h-4 text-emerald-400" strokeWidth={1.75} />
                  <span>Retention Mechanics</span>
                </div>
                <ul className="space-y-2">
                  {result.retentionMechanics.map((mechanic, idx) => (
                    <li
                      key={`${idx}-${mechanic.slice(0, 12)}`}
                      className="flex items-start gap-2.5 text-xs sm:text-sm text-zinc-200 leading-relaxed"
                    >
                      <span className="w-5 h-5 rounded bg-[#18181B] border border-zinc-800 text-[11px] font-mono-num text-zinc-400 flex items-center justify-center shrink-0 mt-0.5">
                        {idx + 1}
                      </span>
                      <span>{mechanic}</span>
                    </li>
                  ))}
                </ul>
              </section>

              {/* Cloned Script Blueprint */}
              <section className="rounded-lg bg-[#09090B] border border-zinc-800 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-zinc-300">
                    <Sparkles className="w-4 h-4 text-indigo-400" strokeWidth={1.75} />
                    <span>Cloned Script Blueprint</span>
                  </div>
                  {campaign?.title && (
                    <span className="text-[11px] text-zinc-500 truncate max-w-[200px]">
                      Adapted for {campaign.title}
                    </span>
                  )}
                </div>

                <div className="divide-y divide-zinc-800/80 rounded-lg border border-zinc-800 bg-[#111113]">
                  <div className="p-3.5 space-y-1">
                    <div className="text-[11px] font-mono-num font-medium text-indigo-400">
                      0:00–0:03 &middot; Opening Hook
                    </div>
                    <p className="text-xs sm:text-sm text-zinc-100 leading-relaxed">
                      {result.clonedBlueprint.openingHook}
                    </p>
                  </div>
                  <div className="p-3.5 space-y-1">
                    <div className="text-[11px] font-mono-num font-medium text-emerald-400">
                      0:03–0:18 &middot; Core Angle
                    </div>
                    <p className="text-xs sm:text-sm text-zinc-100 leading-relaxed">
                      {result.clonedBlueprint.coreAngle}
                    </p>
                  </div>
                  <div className="p-3.5 space-y-1">
                    <div className="text-[11px] font-mono-num font-medium text-amber-400">
                      0:18–End &middot; Loop / CTA
                    </div>
                    <p className="text-xs sm:text-sm text-zinc-100 leading-relaxed">
                      {result.clonedBlueprint.loopCta}
                    </p>
                  </div>
                </div>
              </section>

              <div className="flex items-center justify-between text-[11px] text-zinc-500 px-0.5">
                <span className="font-code">Model: {result.modelUsed}</span>
                <a
                  href={video.videoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-200 transition-colors"
                >
                  <span>Source Clip</span>
                  <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
                </a>
              </div>
            </>
          ) : null}
        </div>

        {/* Sticky Studio Actions Footer */}
        <footer className="px-5 py-4 border-t border-zinc-800 bg-[#09090B] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <button
            type="button"
            disabled={!result || loading}
            onClick={handleCopyClonedScript}
            className={`h-10 px-4 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-40 ${
              copiedScript
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                : 'bg-[#18181B] border-zinc-700 hover:border-zinc-500 text-zinc-100'
            }`}
          >
            {copiedScript ? (
              <>
                <Check className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>Copied Script</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                <span>Copy Cloned Script</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={!result || loading}
            onClick={() => {
              if (result) {
                onSendToHookStudio(result, video);
              }
            }}
            className="h-10 px-4 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 disabled:opacity-40 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <Wand2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Send to AI Hook Studio</span>
          </button>
        </footer>
      </aside>
    </div>
  );
}
