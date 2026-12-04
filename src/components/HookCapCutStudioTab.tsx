import React, { useEffect, useState } from 'react';
import {
  Check,
  Clapperboard,
  Copy,
  Loader2,
  Sparkles,
  Wand2,
} from 'lucide-react';
import type {
  Campaign,
  HookAndBlueprintStudioResult,
} from '../../shared/types';
import { api } from '../lib/api';
import { CelebrationBurst } from './ui/CelebrationBurst';
import { useToast } from './ui/ToastStack';

interface HookCapCutStudioTabProps {
  campaign: Campaign | null;
  initialFocusVideoUrl?: string | null;
}

export function HookCapCutStudioTab({
  campaign,
  initialFocusVideoUrl,
}: HookCapCutStudioTabProps) {
  const { pushToast } = useToast();
  const [focusVideoUrl, setFocusVideoUrl] = useState<string>('');
  const [customAngle, setCustomAngle] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [studioByCampaign, setStudioByCampaign] = useState<
    Record<string, HookAndBlueprintStudioResult>
  >({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (initialFocusVideoUrl) {
      setFocusVideoUrl(initialFocusVideoUrl);
    } else if (campaign) {
      const firstVideo = (campaign.topVideos || campaign.videos || [])[0];
      setFocusVideoUrl(firstVideo?.videoUrl || '');
    } else {
      setFocusVideoUrl('');
    }
    setError(null);
  }, [campaign?.id, initialFocusVideoUrl]);

  if (!campaign) {
    return (
      <section className="rounded-3xl bg-[#131B31] border-2 border-white/15 p-8 sm:p-12 text-center space-y-3 shadow-[0_14px_40px_rgba(0,0,0,0.35)] animate-pop">
        <div className="w-12 h-12 rounded-2xl bg-[#A78BFA]/15 border-2 border-[#A78BFA]/35 flex items-center justify-center mx-auto">
          <Wand2 className="w-6 h-6 text-[#A78BFA]" />
        </div>
        <h2 className="font-display text-lg sm:text-xl font-extrabold text-[#FAFAFA]">
          AI Hook &amp; CapCut Blueprint Studio 🪄
        </h2>
        <p className="text-xs sm:text-sm text-[#A1A1AA] max-w-md mx-auto">
          Analyze a campaign URL first to generate 5 scroll-stopping 3-second hooks and 3 full 30–45s CapCut editing timelines.
        </p>
      </section>
    );
  }

  const topVideos = (
    Array.isArray(campaign.topVideos) && campaign.topVideos.length > 0
      ? campaign.topVideos
      : campaign.videos || []
  ).slice(0, 5);

  const studio = studioByCampaign[campaign.id] || null;

  function copyText(key: string, text: string) {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  }

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    if (!campaign) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.generateHookStudio(campaign.id, {
        customAngle: customAngle.trim() || undefined,
        focusVideoUrl: focusVideoUrl || undefined,
      });
      setStudioByCampaign((prev) => ({
        ...prev,
        [campaign.id]: res.studio,
      }));
      pushToast({
        kind: 'success',
        title: 'Studio Blueprints Ready!',
        detail: `Generated ${res.studio.hooks.length} viral hooks and ${res.studio.blueprints.length} CapCut timelines.`,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to generate viral hooks and blueprints.'
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <section
      aria-labelledby="hook-studio-heading"
      className="space-y-6"
    >
      {/* Generator Controls */}
      <div className="rounded-3xl bg-[#131B31] border-2 border-white/15 p-5 sm:p-6 space-y-5 shadow-[0_14px_40px_rgba(0,0,0,0.35)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/10">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <span className="w-8 h-8 rounded-xl bg-[#A78BFA]/15 border border-[#A78BFA]/35 flex items-center justify-center shrink-0">
                <Wand2 className="w-4 h-4 text-[#A78BFA]" />
              </span>
              <h2
                id="hook-studio-heading"
                className="font-display text-base sm:text-xl font-extrabold text-[#FAFAFA]"
              >
                AI Hook &amp; CapCut Studio 🪄
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-[#A1A1AA]">
              Generate 5 opening 3-second hooks and 3 shot-by-shot 30–45s CapCut editing blueprints tailored to{' '}
              <span className="text-[#FAFAFA] font-semibold">{campaign.title}</span>.
            </p>
          </div>
          {studio?.modelUsed && (
            <span className="px-3 py-1 rounded-xl bg-[#A78BFA]/15 border border-[#A78BFA]/35 text-[11px] font-mono-num font-bold text-[#A78BFA] shrink-0 self-start sm:self-auto">
              {studio.modelUsed}
            </span>
          )}
        </div>

        <form onSubmit={handleGenerate} className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-end">
          <div className="lg:col-span-5 space-y-1.5">
            <label
              htmlFor="studio-focus-video"
              className="block text-[11px] font-bold uppercase tracking-wider text-[#A1A1AA]"
            >
              Reference Top 5 Clip (Optional)
            </label>
            <select
              id="studio-focus-video"
              value={focusVideoUrl}
              onChange={(e) => setFocusVideoUrl(e.target.value)}
              className="w-full min-h-[46px] px-3.5 py-2.5 rounded-2xl bg-[#080D1A] border-2 border-white/15 focus:border-[#A78BFA] focus:outline-none text-xs sm:text-sm text-[#FAFAFA]"
            >
              <option value="">General Campaign Brief (No specific clip)</option>
              {topVideos.map((v, idx) => (
                <option key={v.id} value={v.videoUrl}>
                  #{idx + 1} · {v.platform} · {(v.views || 0).toLocaleString()} views ·{' '}
                  {(v.caption || v.authorHandle || '').slice(0, 48)}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-4 space-y-1.5">
            <label
              htmlFor="studio-custom-angle"
              className="block text-[11px] font-bold uppercase tracking-wider text-[#A1A1AA]"
            >
              Custom Angle / Vibe (Optional)
            </label>
            <input
              id="studio-custom-angle"
              type="text"
              value={customAngle}
              onChange={(e) => setCustomAngle(e.target.value)}
              placeholder="e.g. Fast-cut reaction, exposed myth, before/after..."
              className="w-full min-h-[46px] px-3.5 py-2.5 rounded-2xl bg-[#080D1A] border-2 border-white/15 focus:border-[#A78BFA] focus:outline-none text-xs sm:text-sm text-[#FAFAFA] placeholder:text-[#71717A]"
            />
          </div>

          <div className="lg:col-span-3">
            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[46px] px-4 py-2.5 rounded-2xl btn-3d-violet disabled:opacity-50 text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              <span>{loading ? 'Conjuring Hooks...' : 'Generate Studio Kit 🪄'}</span>
            </button>
          </div>
        </form>

        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-2xl bg-[#F43F5E]/15 border-2 border-[#F43F5E]/40 text-xs sm:text-sm font-medium text-[#FCA5A5] animate-shake"
          >
            {error}
          </div>
        )}
      </div>

      {/* Results */}
      {studio && (
        <div className="space-y-6 animate-pop">
          {/* 5 Viral Hooks */}
          <div className="rounded-3xl bg-[#131B31] border-2 border-white/15 p-5 sm:p-6 space-y-4 shadow-[0_14px_40px_rgba(0,0,0,0.35)]">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-[#A78BFA]">
                ⚡ 5 Viral Opening Hooks (First 3 Seconds)
              </h3>
              <span className="px-2.5 py-1 rounded-xl bg-[#080D1A] border border-white/10 text-[11px] font-mono-num font-bold text-[#A1A1AA]">
                {studio.hooks.length} hooks
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {studio.hooks.map((hook, idx) => {
                const key = `hook-${hook.id}-${idx}`;
                const isCopied = copiedKey === key;
                return (
                  <article
                    key={key}
                    className="rounded-2xl bg-[#080D1A] border-2 border-white/10 hover:border-[#A78BFA]/45 hover:scale-[1.01] transition-all duration-150 p-4 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="px-2.5 py-1 rounded-xl bg-[#A78BFA]/15 border border-[#A78BFA]/35 text-[11px] font-bold text-[#A78BFA]">
                          Hook #{idx + 1} · {hook.angle}
                        </span>
                        <button
                          type="button"
                          onClick={() => copyText(key, hook.hookText)}
                          className={`relative min-h-[36px] px-3 py-1 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-all ${
                            isCopied
                              ? 'bg-[#34D399]/20 border border-[#34D399]/45 text-[#34D399]'
                              : 'btn-3d-surface text-[#FAFAFA]'
                          }`}
                        >
                          <CelebrationBurst active={isCopied} />
                          {isCopied ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              <span>Copied! 🎉</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5 text-[#A78BFA]" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      </div>
                      <p className="text-sm sm:text-base font-bold text-[#FAFAFA] leading-snug">
                        &ldquo;{hook.hookText}&rdquo;
                      </p>
                    </div>
                    <p className="text-xs text-[#A1A1AA] leading-relaxed">
                      {hook.whyItWorks}
                    </p>
                  </article>
                );
              })}
            </div>
          </div>

          {/* 3 CapCut Blueprints */}
          <div className="rounded-3xl bg-[#131B31] border-2 border-white/15 p-5 sm:p-6 space-y-4 shadow-[0_14px_40px_rgba(0,0,0,0.35)]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clapperboard className="w-4 h-4 text-[#34D399]" />
                <h3 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-[#34D399]">
                  🎬 3 Full 30–45s CapCut Blueprints
                </h3>
              </div>
              <span className="px-2.5 py-1 rounded-xl bg-[#080D1A] border border-white/10 text-[11px] font-mono-num font-bold text-[#A1A1AA]">
                {studio.blueprints.length} blueprints
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {studio.blueprints.map((bp, idx) => {
                const capKey = `bp-cap-${bp.id}-${idx}`;
                const isCopied = copiedKey === capKey;
                return (
                  <article
                    key={`${bp.id}-${idx}`}
                    className="rounded-2xl bg-[#080D1A] border-2 border-white/10 hover:border-[#34D399]/40 hover:scale-[1.01] transition-all duration-150 p-4 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-3">
                      <div className="space-y-1">
                        <span className="inline-block px-2 py-0.5 rounded-lg bg-[#22D3EE]/15 border border-[#22D3EE]/30 text-[11px] font-mono-num font-bold uppercase tracking-wider text-[#22D3EE]">
                          {bp.targetFormat}
                        </span>
                        <h4 className="font-display text-sm sm:text-base font-extrabold text-[#FAFAFA]">
                          {bp.title}
                        </h4>
                      </div>

                      <div className="space-y-2.5 text-xs">
                        <div className="rounded-2xl bg-[#131B31] border border-[#22D3EE]/25 p-3 space-y-1">
                          <div className="font-mono-num text-[11px] font-bold text-[#22D3EE]">
                            0:00 – 0:03 · Hook
                          </div>
                          <p className="text-[#FAFAFA] leading-relaxed">
                            {bp.timeline.hook}
                          </p>
                        </div>

                        <div className="rounded-2xl bg-[#131B31] border border-[#34D399]/25 p-3 space-y-1">
                          <div className="font-mono-num text-[11px] font-bold text-[#34D399]">
                            0:03 – 0:15 · Pacing &amp; B-Roll
                          </div>
                          <p className="text-[#FAFAFA] leading-relaxed">
                            {bp.timeline.pacingAndBroll}
                          </p>
                        </div>

                        <div className="rounded-2xl bg-[#131B31] border border-[#FBBF24]/25 p-3 space-y-1">
                          <div className="font-mono-num text-[11px] font-bold text-[#FBBF24]">
                            0:15 – 0:35 · Payoff &amp; Loop
                          </div>
                          <p className="text-[#FAFAFA] leading-relaxed">
                            {bp.timeline.payoffAndLoop}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="pt-3 border-t border-white/10 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-[#A1A1AA]">
                          Compliant Caption
                        </span>
                        <button
                          type="button"
                          onClick={() => copyText(capKey, bp.captionSuggestion)}
                          className={`relative min-h-[36px] px-3 py-1 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-all ${
                            isCopied
                              ? 'bg-[#34D399]/20 border border-[#34D399]/45 text-[#34D399]'
                              : 'btn-3d-surface text-[#FAFAFA]'
                          }`}
                        >
                          <CelebrationBurst active={isCopied} />
                          {isCopied ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              <span>Copied! 🎉</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5 text-[#34D399]" />
                              <span>Copy Caption</span>
                            </>
                          )}
                        </button>
                      </div>
                      <p className="text-xs font-mono-num text-[#CBD5E1] break-words leading-relaxed rounded-xl bg-[#131B31]/60 p-2.5 border border-white/10">
                        {bp.captionSuggestion}
                      </p>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
