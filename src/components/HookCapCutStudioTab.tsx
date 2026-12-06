import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Clapperboard,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Film,
  Loader2,
  Lock,
  RefreshCw,
  Scissors,
  Sparkles,
  Wand2,
  Zap,
} from 'lucide-react';
import type {
  Campaign,
  CapCutBlueprintItem,
  ClipperDNA,
  HookAndBlueprintStudioResult,
  PublicUser,
  YouTubeTimestampsResult,
} from '../../shared/types';
import {
  buildCapCutTimedSrt,
  buildHookCapCutSrt,
  findSourceFootageAssets,
} from '../../shared/engine';
import { api } from '../lib/api';
import { CelebrationBurst } from './ui/CelebrationBurst';
import { useToast } from './ui/ToastStack';
import { VerticalSafeZonePreview } from './VerticalSafeZonePreview';
import { playCopyTick, playScanComplete } from '../utils/studioSound';
import { trackEvent } from '../utils/telemetry';

interface HookCapCutStudioTabProps {
  campaign: Campaign | null;
  clipperDna?: ClipperDNA | null;
  initialFocusVideoUrl?: string | null;
  initialCustomAngle?: string | null;
  autoGenerateTrigger?: number;
  isPro?: boolean;
  onOpenUpgrade?: () => void;
  onUserUpdated?: (user: PublicUser) => void;
}

function isYouTubeUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    return host === 'youtu.be' || host === 'youtube.com' || host.endsWith('.youtube.com');
  } catch {
    return false;
  }
}

function timestampToSeconds(ts: string): number {
  const parts = String(ts || '')
    .trim()
    .split(':')
    .map((n) => Number(n));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 1) return parts[0];
  return 0;
}

export function HookCapCutStudioTab({
  campaign,
  clipperDna,
  initialFocusVideoUrl,
  initialCustomAngle,
  autoGenerateTrigger = 0,
  isPro = false,
  onOpenUpgrade,
  onUserUpdated,
}: HookCapCutStudioTabProps) {
  const { pushToast } = useToast();
  const [focusVideoUrl, setFocusVideoUrl] = useState<string>(() => {
    if (initialFocusVideoUrl) return initialFocusVideoUrl;
    const first = (campaign?.topVideos || campaign?.videos || [])[0];
    return first?.videoUrl || '';
  });
  const [customAngle, setCustomAngle] = useState<string>(() => initialCustomAngle || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [studioByCampaign, setStudioByCampaign] = useState<
    Record<string, HookAndBlueprintStudioResult>
  >({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [selectedHookIdx, setSelectedHookIdx] = useState<number>(0);
  const lastHandledAutoGenRef = React.useRef<number>(0);

  // Viral Timestamp Finder state
  const [ytInputUrl, setYtInputUrl] = useState<string>('');
  const [ytLoading, setYtLoading] = useState(false);
  const [ytError, setYtError] = useState<string | null>(null);
  const [timestampsResult, setTimestampsResult] = useState<YouTubeTimestampsResult | null>(null);

  const youtubeSourceAssets = useMemo(() => {
    if (!campaign) return [];
    return findSourceFootageAssets(campaign.materials || []).filter((asset) =>
      isYouTubeUrl(asset.url)
    );
  }, [campaign]);

  useEffect(() => {
    if (initialFocusVideoUrl) {
      setFocusVideoUrl(initialFocusVideoUrl);
    } else if (campaign) {
      const firstVideo = (campaign.topVideos || campaign.videos || [])[0];
      setFocusVideoUrl(firstVideo?.videoUrl || '');
    } else {
      setFocusVideoUrl('');
    }
    if (initialCustomAngle) {
      setCustomAngle(initialCustomAngle);
    }
    setError(null);
    setYtError(null);
    setSelectedHookIdx(0);
    if (youtubeSourceAssets.length > 0 && !ytInputUrl) {
      setYtInputUrl(youtubeSourceAssets[0].url);
    }
  }, [campaign?.id, initialFocusVideoUrl, initialCustomAngle, youtubeSourceAssets.length]);

  if (!campaign) {
    return (
      <section className="rounded-xl studio-card p-10 sm:p-12 text-center space-y-3 animate-studio-enter">
        <div className="w-10 h-10 rounded-lg bg-[#18181B] border border-zinc-800 flex items-center justify-center mx-auto text-indigo-400">
          <Wand2 className="w-5 h-5" strokeWidth={1.75} />
        </div>
        <h2 className="text-base sm:text-lg font-semibold text-zinc-100 tracking-tight">
          AI Hook &amp; CapCut Studio
        </h2>
        <p className="text-xs sm:text-sm text-zinc-400 max-w-md mx-auto leading-relaxed">
          Analyze a campaign URL first to generate 5 opening 3-second hooks, 3 CapCut timelines, and YouTube raw-footage viral timestamps.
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
    playCopyTick();
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  }

  function handleDownloadSrt(bp: CapCutBlueprintItem, idx: number) {
    const srtContent = buildCapCutTimedSrt(bp);
    const slug = (bp.title || `capcut-blueprint-${idx + 1}`)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);
    const blob = new Blob([srtContent], {
      type: 'application/x-subrip;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug || 'clipfy-blueprint'}.srt`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast({
      kind: 'success',
      title: 'CapCut .SRT Exported',
      detail: `Downloaded ${slug || 'clipfy-blueprint'}.srt for CapCut Text > Local Captions.`,
    });
    api
      .completeActivationStepClient('generate_hooks_or_srt')
      .then((res) => {
        if (res?.user?.id) onUserUpdated?.(res.user);
      })
      .catch(() => {});
  }

  function handleDownloadHookSrt(
    hook: { id: string; angle: string; hookText: string; whyItWorks: string },
    idx: number
  ) {
    const companionBp = studio?.blueprints?.[idx % Math.max(1, studio.blueprints.length)];
    const srtContent = buildHookCapCutSrt({
      hookText: hook.hookText,
      whyItWorks: hook.whyItWorks,
      pacingBeat: companionBp?.timeline?.pacingAndBroll,
      payoffBeat: companionBp?.timeline?.payoffAndLoop,
      ctaLine: companionBp?.captionSuggestion,
    });
    const slug = (hook.angle || `hook-${idx + 1}`)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40);
    const blob = new Blob([srtContent], {
      type: 'application/x-subrip;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hook-${idx + 1}-${slug || 'capcut'}.srt`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast({
      kind: 'success',
      title: 'Hook CapCut .SRT Exported',
      detail: `Downloaded hook-${idx + 1}-${slug || 'capcut'}.srt with 4s timed beat cues.`,
    });
    api
      .completeActivationStepClient('generate_hooks_or_srt')
      .then((res) => {
        if (res?.user?.id) onUserUpdated?.(res.user);
      })
      .catch(() => {});
  }

  async function runHookGeneration(
    forceRefresh = false,
    explicitFocusUrl?: string,
    explicitAngle?: string
  ) {
    if (!campaign) return;
    const resolvedFocusUrl =
      explicitFocusUrl ??
      (focusVideoUrl ||
        initialFocusVideoUrl ||
        (campaign.topVideos || campaign.videos || [])[0]?.videoUrl ||
        '');
    const resolvedAngle = explicitAngle ?? customAngle;
    setLoading(true);
    setError(null);
    try {
      const res = await api.generateHookStudio(campaign.id, {
        customAngle: resolvedAngle.trim() || undefined,
        focusVideoUrl: resolvedFocusUrl || undefined,
        forceRefresh,
      });
      if (res?.user?.id) {
        onUserUpdated?.(res.user);
      }
      setStudioByCampaign((prev) => ({
        ...prev,
        [campaign.id]: res.studio,
      }));
      setSelectedHookIdx(0);
      playScanComplete();
      trackEvent('hook_studio_generated', {
        page: '/workspace/studio',
        metadata: {
          campaignId: campaign.id,
          cached: Boolean(res.cached),
          hooksCount: res.studio.hooks.length,
        },
      });
      pushToast({
        kind: 'success',
        title: res.cached ? 'Loaded From 6h Cache' : 'Studio Blueprints Ready',
        detail: `Loaded ${res.studio.hooks.length} viral hooks and ${res.studio.blueprints.length} CapCut timelines.`,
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

  useEffect(() => {
    if (
      autoGenerateTrigger > 0 &&
      autoGenerateTrigger !== lastHandledAutoGenRef.current &&
      campaign?.id
    ) {
      lastHandledAutoGenRef.current = autoGenerateTrigger;
      const firstUrl =
        initialFocusVideoUrl ||
        (campaign.topVideos || campaign.videos || [])[0]?.videoUrl ||
        '';
      void runHookGeneration(false, firstUrl, initialCustomAngle || '');
    }
  }, [autoGenerateTrigger, campaign?.id]);

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    await runHookGeneration(false);
  }

  async function runTimestampAnalysis(urlToScan: string, forceRefresh = false) {
    const cleaned = urlToScan.trim();
    if (!cleaned) {
      setYtError('Paste a YouTube podcast, stream, or raw video URL first.');
      return;
    }
    setYtInputUrl(cleaned);
    setYtLoading(true);
    setYtError(null);
    try {
      const res = await api.findYouTubeTimestamps({
        youtubeUrl: cleaned,
        campaignId: campaign?.id,
        forceRefresh,
      });
      setTimestampsResult(res.result);
      pushToast({
        kind: 'success',
        title: res.cached
          ? 'Timestamps Loaded From 6h Cache'
          : `Found ${res.result.clips.length} Viral Cuts`,
        detail: res.result.title,
      });
    } catch (err) {
      setYtError(
        err instanceof Error
          ? err.message
          : 'Unable to find viral timestamps for that YouTube video.'
      );
    } finally {
      setYtLoading(false);
    }
  }

  function handleTimestampSubmit(e: React.FormEvent) {
    e.preventDefault();
    void runTimestampAnalysis(ytInputUrl, false);
  }

  return (
    <section aria-labelledby="hook-studio-heading" className="space-y-6">
      {/* Generator Controls */}
      <div className="rounded-xl studio-card p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-zinc-800/80">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Wand2 className="w-4 h-4 text-indigo-400 shrink-0" strokeWidth={1.75} />
              <h2
                id="hook-studio-heading"
                className="text-base sm:text-lg font-semibold text-zinc-100 tracking-tight"
              >
                AI Hook &amp; CapCut Studio
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-zinc-400">
              Generate 5 opening 3-second hooks and 3 shot-by-shot 30–45s CapCut editing timelines tailored to{' '}
              <span className="text-zinc-200 font-medium">{campaign.title}</span>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            {clipperDna && (
              <span
                title={`Active pillars: ${(clipperDna.primaryPillars || []).join(', ')}`}
                className="px-2.5 py-1 rounded-md bg-indigo-500/10 border border-indigo-500/25 text-[11px] font-medium text-indigo-300 inline-flex items-center gap-1.5 shrink-0"
              >
                <Sparkles className="w-3 h-3" strokeWidth={1.75} />
                <span>Tailored to Clipper DNA</span>
              </span>
            )}
            {studio?.cached && (
              <span className="px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-[11px] font-medium text-emerald-400 inline-flex items-center gap-1 shrink-0">
                <Zap className="w-3 h-3" strokeWidth={1.75} />
                <span>Cached (0 API cost)</span>
              </span>
            )}
            {studio?.modelUsed && (
              <span className="px-2.5 py-1 rounded-md bg-[#09090B] border border-zinc-800 text-[11px] font-code text-zinc-400 shrink-0">
                {studio.modelUsed}
              </span>
            )}
          </div>
        </div>

        <form onSubmit={handleGenerate} className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
          <div className="lg:col-span-5 space-y-1.5">
            <label
              htmlFor="studio-focus-video"
              className="block text-xs font-medium text-zinc-400"
            >
              Reference Top 5 Clip (Optional)
            </label>
            <select
              id="studio-focus-video"
              value={focusVideoUrl}
              onChange={(e) => setFocusVideoUrl(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs sm:text-sm text-zinc-100 transition-colors"
            >
              <option value="">General Campaign Brief (No specific clip)</option>
              {topVideos.map((v, idx) => (
                <option key={v.id} value={v.videoUrl}>
                  #{idx + 1} · {v.platform} · {Number(v.views || 0).toLocaleString('en-US')} views ·{' '}
                  {(v.caption || v.authorHandle || '').slice(0, 48)}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-4 space-y-1.5">
            <label
              htmlFor="studio-custom-angle"
              className="block text-xs font-medium text-zinc-400"
            >
              Custom Angle / Tone (Optional)
            </label>
            <input
              id="studio-custom-angle"
              type="text"
              value={customAngle}
              onChange={(e) => setCustomAngle(e.target.value)}
              placeholder="e.g. Fast-cut reaction, myth breakdown, before/after..."
              className="w-full h-10 px-3.5 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs sm:text-sm text-zinc-100 placeholder:text-zinc-600 transition-colors"
            />
          </div>

          <div className="lg:col-span-3 flex items-center gap-2">
            <button
              type="submit"
              disabled={loading}
              className="flex-1 h-10 px-4 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 disabled:opacity-50 text-xs sm:text-sm font-medium shadow-sm inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap transition-colors"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.75} />
              ) : (
                <Sparkles className="w-4 h-4" strokeWidth={1.75} />
              )}
              <span>{loading ? 'Generating...' : 'Generate Studio Kit'}</span>
            </button>
            {studio && (
              <button
                type="button"
                disabled={loading}
                onClick={() => void runHookGeneration(true)}
                title="Bypass 6-hour cache and regenerate fresh hooks"
                className="h-10 px-3 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 disabled:opacity-50 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-zinc-400 ${loading ? 'animate-spin' : ''}`} strokeWidth={1.75} />
                <span className="hidden xl:inline">Refresh</span>
              </button>
            )}
          </div>
        </form>

        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs sm:text-sm font-medium text-rose-300 animate-shake"
          >
            {error}
          </div>
        )}
      </div>

      {/* Hook & Blueprint Results */}
      {studio && (
        <div className="space-y-6 animate-studio-enter">
          {/* 5 Viral Hooks + Live 9:16 Safe-Zone Previewer */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            <div className="xl:col-span-7 rounded-xl studio-card p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Zap className="w-4 h-4 text-indigo-400" strokeWidth={1.75} />
                  <h3 className="text-sm font-semibold text-zinc-100">
                    5 Opening Hooks (First 3 Seconds)
                  </h3>
                </div>
                <span className="px-2 py-0.5 rounded-md bg-[#09090B] border border-zinc-800 text-[11px] font-mono-num text-zinc-400">
                  Click any hook to preview 9:16
                </span>
              </div>

              {/* Animated Retention Audio Waveform + Glowing Cut Markers */}
              <div
                aria-label="Opening 3-second audio retention waveform"
                className="rounded-lg bg-[#09090B]/95 border border-zinc-800/80 px-3.5 py-2.5 space-y-2"
              >
                <div className="flex items-center justify-between text-[10px] font-mono-num text-zinc-400">
                  <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    <span>0.0s – 3.0s Retention Waveform</span>
                  </span>
                  <span className="text-zinc-500">
                    Cut Markers: 0.4s &middot; 1.6s &middot; 2.8s
                  </span>
                </div>
                <div className="relative h-9 flex items-end gap-[3px] px-1">
                  {[
                    38, 62, 85, 96, 74, 52, 68, 91, 100, 88, 64, 48, 72, 94, 82, 58, 76, 95,
                    86, 61, 49, 78, 92, 84, 67, 54, 81, 90, 69, 55, 73, 88,
                  ].map((pct, barIdx) => {
                    const isCutMarker = barIdx === 3 || barIdx === 13 || barIdx === 26;
                    return (
                      <div key={barIdx} className="relative flex-1 h-full flex items-end">
                        {isCutMarker && (
                          <span
                            aria-hidden="true"
                            className="absolute -top-0.5 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.95)]"
                          />
                        )}
                        <span
                          aria-hidden="true"
                          className={`studio-wave-bar w-full rounded-t-sm ${
                            isCutMarker
                              ? 'bg-gradient-to-t from-emerald-500 to-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.45)]'
                              : barIdx < 12
                              ? 'bg-emerald-500/75'
                              : 'bg-indigo-400/65'
                          }`}
                          style={{
                            height: `${pct}%`,
                            animationDelay: `${(barIdx % 8) * 140}ms`,
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {studio.hooks.map((hook, idx) => {
                  const key = `hook-${hook.id}-${idx}`;
                  const isCopied = copiedKey === key;
                  const isPreviewSelected = idx === selectedHookIdx;
                  return (
                    <article
                      key={key}
                      onClick={() => setSelectedHookIdx(idx)}
                      className={`rounded-lg bg-[#09090B] border transition-colors p-4 flex flex-col justify-between gap-3 cursor-pointer ${
                        isPreviewSelected
                          ? 'border-emerald-500/50 bg-[#131516]'
                          : 'border-zinc-800/80 hover:border-zinc-700/80 hover:bg-[#151518]'
                      }`}
                    >
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[11px] font-medium ${
                              isPreviewSelected
                                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                                : 'bg-indigo-500/10 border-indigo-500/20 text-indigo-300'
                            }`}
                          >
                            Hook #{idx + 1} &middot; {hook.angle}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedHookIdx(idx);
                                handleDownloadHookSrt(hook, idx);
                              }}
                              title="Download timed CapCut .SRT subtitle file for this hook"
                              className="h-7 px-2 rounded-md bg-[#18181B] border border-zinc-800 hover:border-emerald-500/40 text-xs font-medium text-zinc-200 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                            >
                              <Download className="w-3 h-3 text-emerald-400" strokeWidth={1.75} />
                              <span>Download CapCut .SRT</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedHookIdx(idx);
                                copyText(key, hook.hookText);
                              }}
                              className={`relative h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                                isCopied
                                  ? 'bg-emerald-500/10 border border-emerald-500/25 text-emerald-400'
                                  : 'bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-zinc-200'
                              }`}
                            >
                              <CelebrationBurst active={isCopied} />
                              {isCopied ? (
                                <>
                                  <Check className="w-3.5 h-3.5" strokeWidth={1.75} />
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                        <p className="text-sm font-medium text-zinc-100 leading-snug">
                          &ldquo;{hook.hookText}&rdquo;
                        </p>
                      </div>
                      <p className="text-xs text-zinc-400 leading-relaxed">
                        {hook.whyItWorks}
                      </p>
                    </article>
                  );
                })}
              </div>
            </div>

            <div className="xl:col-span-5">
              <VerticalSafeZonePreview
                hookText={studio.hooks[selectedHookIdx]?.hookText || ''}
                captionText={studio.blueprints[0]?.captionSuggestion || ''}
                hashtags={campaign.rules?.mandatoryHashtags || []}
                mentions={campaign.rules?.requiredHandles || []}
                title="9:16 Hook Safe-Zone Preview"
              />
            </div>
          </div>

          {/* 3 CapCut Blueprints */}
          <div className="rounded-xl studio-card p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clapperboard className="w-4 h-4 text-emerald-400" strokeWidth={1.75} />
                <h3 className="text-sm font-semibold text-zinc-100">
                  3 Full 30–45s CapCut Blueprints
                </h3>
              </div>
              <span className="px-2 py-0.5 rounded-md bg-[#09090B] border border-zinc-800 text-[11px] font-mono-num text-zinc-400">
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
                    className="rounded-lg bg-[#09090B] border border-zinc-800/80 hover:border-zinc-700/80 transition-colors p-4 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <span className="inline-block px-2 py-0.5 rounded-md bg-zinc-800 text-[11px] font-mono-num font-medium text-zinc-300">
                          {bp.targetFormat}
                        </span>
                        <h4 className="text-sm font-semibold text-zinc-100">
                          {bp.title}
                        </h4>
                      </div>

                      <div className="space-y-2 text-xs">
                        <div className="rounded-lg bg-[#111113] border border-zinc-800/80 p-3 space-y-1">
                          <div className="font-mono-num text-[11px] font-medium text-indigo-400">
                            0:00 – 0:03 &middot; Hook
                          </div>
                          <p className="text-zinc-200 leading-relaxed">
                            {bp.timeline.hook}
                          </p>
                        </div>

                        <div className="rounded-lg bg-[#111113] border border-zinc-800/80 p-3 space-y-1">
                          <div className="font-mono-num text-[11px] font-medium text-emerald-400">
                            0:03 – 0:15 &middot; Pacing &amp; B-Roll
                          </div>
                          <p className="text-zinc-200 leading-relaxed">
                            {bp.timeline.pacingAndBroll}
                          </p>
                        </div>

                        <div className="rounded-lg bg-[#111113] border border-zinc-800/80 p-3 space-y-1">
                          <div className="font-mono-num text-[11px] font-medium text-amber-400">
                            0:15 – 0:35 &middot; Payoff &amp; Loop
                          </div>
                          <p className="text-zinc-200 leading-relaxed">
                            {bp.timeline.payoffAndLoop}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="pt-3 border-t border-zinc-800/80 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-zinc-400">
                          Compliant Caption
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleDownloadSrt(bp, idx)}
                            title="Export timed CapCut .SRT subtitle file"
                            className="h-7 px-2.5 rounded-md bg-[#18181B] border border-zinc-800 hover:border-emerald-500/40 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                          >
                            <Download className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                            <span>Download CapCut .SRT</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => copyText(capKey, bp.captionSuggestion)}
                            className={`relative h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                              isCopied
                                ? 'bg-emerald-500/10 border border-emerald-500/25 text-emerald-400'
                                : 'bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-zinc-200'
                            }`}
                          >
                            <CelebrationBurst active={isCopied} />
                            {isCopied ? (
                              <>
                                <Check className="w-3.5 h-3.5" strokeWidth={1.75} />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                                <span>Copy Caption</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                      <p className="text-xs font-code text-zinc-300 break-words leading-relaxed rounded-lg bg-[#111113] p-2.5 border border-zinc-800/80">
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

      {/* YouTube Raw Footage Viral Timestamp Finder */}
      <div
        aria-labelledby="viral-timestamps-heading"
        className="rounded-xl studio-card p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-zinc-800/80">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Scissors className="w-4 h-4 text-indigo-400 shrink-0" strokeWidth={1.75} />
              <h3
                id="viral-timestamps-heading"
                className="text-base sm:text-lg font-semibold text-zinc-100 tracking-tight"
              >
                YouTube Viral Timestamp Finder
              </h3>
            </div>
            <p className="text-xs sm:text-sm text-zinc-400">
              Scan any long YouTube podcast, stream, or campaign raw footage to pinpoint 4–5 high-retention clip cuts with CapCut hook overlays.
            </p>
          </div>
          {timestampsResult && (
            <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
              {timestampsResult.cached && (
                <span className="px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-[11px] font-medium text-emerald-400 inline-flex items-center gap-1">
                  <Zap className="w-3 h-3" strokeWidth={1.75} />
                  <span>Cached (0 API cost)</span>
                </span>
              )}
              <span className="px-2.5 py-1 rounded-md bg-[#09090B] border border-zinc-800 text-[11px] font-medium text-zinc-300">
                {timestampsResult.transcriptSource === 'youtube_captions'
                  ? 'Captions + Chapters'
                  : 'Chapters & Description'}
              </span>
            </div>
          )}
        </div>

        {/* 1-Tap Extracted YouTube Source Footage Buttons */}
        {youtubeSourceAssets.length > 0 && (
          <div className="space-y-2">
            <span className="block text-xs font-medium text-zinc-400">
              1-Tap Scan From Campaign Source Footage
            </span>
            <div className="flex flex-wrap gap-2">
              {youtubeSourceAssets.map((asset) => (
                <button
                  key={asset.id}
                  type="button"
                  disabled={ytLoading}
                  onClick={() => void runTimestampAnalysis(asset.url, false)}
                  className="h-8 px-3 rounded-lg bg-[#09090B] hover:bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
                >
                  <Film className="w-3.5 h-3.5 text-indigo-400" strokeWidth={1.75} />
                  <span>{asset.label || 'YouTube Raw Footage'}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <form onSubmit={handleTimestampSubmit} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="url"
            required
            value={ytInputUrl}
            onChange={(e) => setYtInputUrl(e.target.value)}
            placeholder="Paste any YouTube podcast, interview, or VOD URL (https://youtube.com/watch?v=...)"
            aria-label="YouTube video URL for Viral Timestamp Finder"
            className="flex-1 h-10 px-3.5 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs sm:text-sm text-zinc-100 placeholder:text-zinc-600 transition-colors"
          />
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="submit"
              disabled={ytLoading || !ytInputUrl.trim()}
              className="h-10 px-4 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white disabled:opacity-50 text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-1.5 shadow-sm cursor-pointer whitespace-nowrap transition-colors"
            >
              {ytLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.75} />
              ) : (
                <Clock className="w-4 h-4" strokeWidth={1.75} />
              )}
              <span>{ytLoading ? 'Scanning Video...' : 'Find Viral Cuts'}</span>
            </button>
            {timestampsResult && (
              <button
                type="button"
                disabled={ytLoading || !ytInputUrl.trim()}
                onClick={() => void runTimestampAnalysis(ytInputUrl, true)}
                title="Bypass 6h cache and re-scan YouTube timestamps"
                className="h-10 px-3 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 disabled:opacity-50 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-zinc-400 ${ytLoading ? 'animate-spin' : ''}`} strokeWidth={1.75} />
                <span className="hidden md:inline">Refresh</span>
              </button>
            )}
          </div>
        </form>

        {ytError && (
          <div
            role="alert"
            className="p-3.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs sm:text-sm font-medium text-rose-300 animate-shake"
          >
            {ytError}
          </div>
        )}

        {timestampsResult && (
          <div className="space-y-4 animate-studio-enter">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#09090B] border border-zinc-800/80 px-4 py-3 text-xs">
              <div className="min-w-0 space-y-0.5">
                <div className="font-medium text-zinc-100 truncate">
                  {timestampsResult.title}
                </div>
                {timestampsResult.channelTitle && (
                  <div className="text-[11px] text-zinc-500">
                    Channel: {timestampsResult.channelTitle}
                  </div>
                )}
              </div>
              <span className="px-2 py-0.5 rounded-md bg-indigo-500/10 border border-indigo-500/20 text-[11px] font-mono-num font-medium text-indigo-300 shrink-0">
                {timestampsResult.clips.length} high-retention cuts
              </span>
            </div>

            {/* Retention Cut Map Waveform */}
            <div className="rounded-lg bg-[#09090B]/90 border border-zinc-800/80 px-4 py-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-[10px] font-mono-num text-zinc-400">
                <span>Retention Energy Curve</span>
                <span className="text-cyan-400">
                  {timestampsResult.clips.length} Peak Cut Points Highlighted
                </span>
              </div>
              <div className="h-7 flex items-end gap-[3px]">
                {[
                  28, 44, 68, 92, 56, 40, 72, 95, 84, 48, 35, 62, 88, 96, 65, 42, 58, 91,
                  78, 46, 64, 89, 71, 39, 55, 86, 94, 62, 45, 74,
                ].map((h, i) => {
                  const isCutPeak = h >= 88;
                  return (
                    <span
                      key={i}
                      aria-hidden="true"
                      className={`studio-wave-bar flex-1 rounded-t-sm ${
                        isCutPeak
                          ? 'bg-gradient-to-t from-indigo-500 to-cyan-300 shadow-[0_0_8px_rgba(34,211,238,0.55)]'
                          : 'bg-zinc-700/80'
                      }`}
                      style={{
                        height: `${h}%`,
                        animationDelay: `${(i % 7) * 160}ms`,
                      }}
                    />
                  );
                })}
              </div>
            </div>

            {(() => {
              const visibleClips = isPro
                ? timestampsResult.clips
                : timestampsResult.clips.slice(0, 1);
              const lockedClips = isPro ? [] : timestampsResult.clips.slice(1);

              const renderClipCard = (
                clip: YouTubeTimestampsResult['clips'][number],
                idx: number,
                lockedPreview = false
              ) => {
                const copyKey = `yt-ts-${clip.id}-${idx}`;
                const isCopied = copiedKey === copyKey;
                const jumpSeconds = timestampToSeconds(clip.startTime);
                const jumpUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(
                  timestampsResult.videoId
                )}&t=${jumpSeconds}s`;
                const copyPayload = `[${clip.startTime}–${clip.endTime}] ${clip.suggestedHook}`;

                return (
                  <article
                    key={copyKey}
                    className="rounded-lg bg-[#09090B] border border-zinc-800/80 hover:border-zinc-700/80 hover:bg-[#151518] transition-colors p-4 flex flex-col justify-between gap-3.5"
                  >
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          {lockedPreview ? (
                            <span className="px-2.5 py-1 rounded-md bg-indigo-500/10 border border-indigo-500/25 text-xs font-mono-num font-medium text-indigo-300 inline-flex items-center gap-1.5">
                              <Clock className="w-3 h-3" strokeWidth={1.75} />
                              <span>
                                {clip.startTime} &rarr; {clip.endTime}
                              </span>
                            </span>
                          ) : (
                            <a
                              href={jumpUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Open YouTube at this exact timestamp"
                              className="px-2.5 py-1 rounded-md bg-indigo-500/10 border border-indigo-500/25 text-xs font-mono-num font-medium text-indigo-300 inline-flex items-center gap-1.5 hover:bg-indigo-500/20 transition-colors"
                            >
                              <Clock className="w-3 h-3" strokeWidth={1.75} />
                              <span>
                                {clip.startTime} &rarr; {clip.endTime}
                              </span>
                              <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
                            </a>
                          )}
                          <span className="px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/20 text-[11px] font-medium text-amber-400">
                            {clip.angleTag}
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <span className="text-[11px] font-medium text-zinc-500">
                          Suggested CapCut Text Hook
                        </span>
                        <p className="text-sm font-medium text-zinc-100 leading-snug">
                          &ldquo;{clip.suggestedHook}&rdquo;
                        </p>
                      </div>

                      <p className="text-xs text-zinc-400 leading-relaxed">
                        {clip.whyItWillPop}
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={lockedPreview}
                      onClick={() => copyText(copyKey, copyPayload)}
                      className={`relative w-full h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                        isCopied
                          ? 'bg-emerald-500/10 border border-emerald-500/25 text-emerald-400'
                          : 'bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-zinc-200'
                      }`}
                    >
                      <CelebrationBurst active={isCopied} />
                      {isCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5" strokeWidth={1.75} />
                          <span>Timestamp &amp; Hook Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                          <span>Copy Timestamp &amp; Hook</span>
                        </>
                      )}
                    </button>
                  </article>
                );
              };

              return (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {visibleClips.map((clip, idx) => renderClipCard(clip, idx, false))}
                  </div>

                  {lockedClips.length > 0 && (
                    <div className="relative rounded-xl border border-zinc-800/80 overflow-hidden bg-[#09090B]/60">
                      <div
                        aria-hidden="true"
                        className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 blur-sm select-none pointer-events-none opacity-60"
                      >
                        {lockedClips.map((clip, idx) =>
                          renderClipCard(clip, idx + 1, true)
                        )}
                      </div>
                      <div className="absolute inset-0 flex items-center justify-center p-4 bg-[#09090B]/45 backdrop-blur-[2px]">
                        <div className="w-full max-w-md rounded-xl bg-[#111113]/95 border border-zinc-800 p-5 sm:p-6 text-center space-y-3 shadow-2xl">
                          <div className="w-9 h-9 rounded-lg bg-[#18181B] border border-zinc-800 flex items-center justify-center mx-auto text-indigo-400">
                            <Lock className="w-4 h-4" strokeWidth={1.75} />
                          </div>
                          <div className="space-y-1">
                            <div className="text-sm font-semibold text-zinc-100">
                              {lockedClips.length} additional high-retention timestamp
                              {lockedClips.length === 1 ? '' : 's'} detected — Unlock full breakdown with Pro
                            </div>
                            <p className="text-xs text-zinc-400 leading-relaxed">
                              See every viral cut point, CapCut overlay hook, and instant YouTube jump link across the entire video.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => onOpenUpgrade?.()}
                            className="h-9 px-4 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium shadow-sm inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                          >
                            <span>Unlock Pro</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}
      </div>
    </section>
  );
}
