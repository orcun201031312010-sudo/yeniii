import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  Film,
  Loader2,
  Play,
  ScanSearch,
  Search,
  TrendingUp,
  Trophy,
  Wand2,
  Zap,
} from 'lucide-react';
import type { Campaign, CandidateVideo } from '../../shared/types';
import { api } from '../lib/api';
import {
  computeVideoViewsPerDay,
  formatCampaignDisplayEntityTerms,
  getAllowedUiPlatforms,
  resolveVideoThumbnailUrl,
} from '../../shared/engine';
import { CelebrationBurst } from './ui/CelebrationBurst';
import { TiltSpotlightCard } from './MotionPrimitives';

interface Top5VideosPanelProps {
  campaign: Campaign;
  onAnalyzeHook?: (video: CandidateVideo) => void;
  onXRayClip?: (video: CandidateVideo) => void;
}

type PlatformFilter = 'All' | 'TikTok' | 'YouTube Shorts' | 'Instagram Reels';
type SortMode = 'highest_views' | 'velocity' | 'newest';

function formatAllowedPlatformList(platforms: string[]): string {
  if (platforms.length === 0) return 'TikTok, YouTube Shorts, and Instagram Reels';
  if (platforms.length === 1) return platforms[0];
  if (platforms.length === 2) return `${platforms[0]} and ${platforms[1]}`;
  return `${platforms.slice(0, -1).join(', ')}, and ${platforms[platforms.length - 1]}`;
}

const SORT_OPTIONS: {
  id: SortMode;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}[] = [
  { id: 'highest_views', label: 'Highest Views', icon: TrendingUp },
  { id: 'velocity', label: 'Views/Day', icon: Zap },
  { id: 'newest', label: 'Newest', icon: Clock },
];

function formatExactViews(views: number): string {
  return Math.max(0, Math.round(views)).toLocaleString('en-US');
}

function formatPublishDate(iso: string): string {
  if (!iso) return 'Unknown';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toISOString().slice(0, 10);
}

function getPlatformShortTag(platform: CandidateVideo['platform']): string {
  if (platform === 'YouTube Shorts') return 'Shorts';
  if (platform === 'Instagram Reels') return 'Reels';
  return 'TikTok';
}

function VideoThumbnail({ video }: { video: CandidateVideo }) {
  const resolvedUrl = resolveVideoThumbnailUrl(
    video.videoUrl,
    video.thumbnailUrl
  );
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [resolvedUrl, video.id]);

  return (
    <div className="relative w-16 h-24 sm:w-20 sm:h-28 rounded-lg overflow-hidden bg-[#18181B] border border-zinc-800 group-hover:border-emerald-500/35 shrink-0 flex items-center justify-center transition-colors">
      {resolvedUrl && !imageFailed ? (
        <>
          <img
            src={resolvedUrl}
            alt={`${video.platform} clip by ${video.authorHandle || '@creator'}`}
            referrerPolicy="no-referrer"
            loading="lazy"
            onError={() => setImageFailed(true)}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300 ease-out"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-tr from-transparent via-white/15 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300"
          />
        </>
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 bg-[#111113] text-zinc-400">
          <div className="w-7 h-7 rounded-full bg-zinc-800/80 border border-zinc-700 flex items-center justify-center group-hover:scale-105 transition-transform">
            <Play className="w-3.5 h-3.5 text-zinc-200 ml-0.5" strokeWidth={1.75} />
          </div>
          <span className="text-[10px] font-medium tracking-wide text-zinc-500">
            {getPlatformShortTag(video.platform)}
          </span>
        </div>
      )}
    </div>
  );
}

export function Top5VideosPanel({
  campaign,
  onAnalyzeHook,
  onXRayClip,
}: Top5VideosPanelProps) {
  const [selectedPlatform, setSelectedPlatform] =
    useState<PlatformFilter>('All');
  const [sortMode, setSortMode] = useState<SortMode>('highest_views');
  const [copiedVideoId, setCopiedVideoId] = useState<string | null>(null);
  const [burstVideoId, setBurstVideoId] = useState<string | null>(null);

  const [clipCommandInput, setClipCommandInput] = useState('');
  const [clipCommandLoading, setClipCommandLoading] = useState(false);
  const [clipCommandReply, setClipCommandReply] = useState<string | null>(null);

  async function handleExecuteClipCommand(e: React.FormEvent) {
    e.preventDefault();
    if (!clipCommandInput.trim() || clipCommandLoading) return;
    setClipCommandLoading(true);
    setClipCommandReply(null);
    try {
      const res = await api.executeClipCommand(campaign.id, clipCommandInput.trim());
      setClipCommandReply(res.reply);
      setClipCommandInput('');
      window.location.reload();
    } catch (err) {
      setClipCommandReply(err instanceof Error ? err.message : 'Clip command failed.');
    } finally {
      setClipCommandLoading(false);
    }
  }

  const allowedUiPlatforms = useMemo(
    () => getAllowedUiPlatforms(campaign.allowedPlatforms),
    [campaign.allowedPlatforms]
  );

  const availablePlatformFilters = useMemo<PlatformFilter[]>(
    () => ['All', ...allowedUiPlatforms],
    [allowedUiPlatforms]
  );

  useEffect(() => {
    setSelectedPlatform('All');
    setSortMode('highest_views');
  }, [campaign.id]);

  useEffect(() => {
    if (
      selectedPlatform !== 'All' &&
      !allowedUiPlatforms.includes(selectedPlatform)
    ) {
      setSelectedPlatform('All');
    }
  }, [selectedPlatform, allowedUiPlatforms]);

  const sourceList =
    Array.isArray(campaign.topVideos) && campaign.topVideos.length > 0
      ? campaign.topVideos
      : campaign.videos || [];

  const eligibleVideos = useMemo(
    () => {
      if (campaign.campaignTotalViews === 0) return [];
      return sourceList.filter(
        (v) =>
          v.verificationTier !== 'rejected' &&
          Number(v.views || 0) > 0 &&
          allowedUiPlatforms.includes(v.platform)
      );
    },
    [sourceList, allowedUiPlatforms, campaign.campaignTotalViews]
  );

  const platformCounts: Record<PlatformFilter, number> = {
    All: eligibleVideos.length,
    TikTok: eligibleVideos.filter((v) => v.platform === 'TikTok').length,
    'YouTube Shorts': eligibleVideos.filter(
      (v) => v.platform === 'YouTube Shorts'
    ).length,
    'Instagram Reels': eligibleVideos.filter(
      (v) => v.platform === 'Instagram Reels'
    ).length,
  };

  const visibleTop5 = useMemo(() => {
    const filtered =
      selectedPlatform === 'All'
        ? eligibleVideos
        : eligibleVideos.filter((v) => v.platform === selectedPlatform);

    const sorted = [...filtered].sort((a, b) => {
      if (sortMode === 'velocity') {
        return (
          computeVideoViewsPerDay(b) - computeVideoViewsPerDay(a) ||
          (b.views || 0) - (a.views || 0)
        );
      }
      if (sortMode === 'newest') {
        const tsB = Date.parse(b.publishedAt || '') || 0;
        const tsA = Date.parse(a.publishedAt || '') || 0;
        return tsB - tsA || (b.views || 0) - (a.views || 0);
      }
      return (b.views || 0) - (a.views || 0) || (b.likes || 0) - (a.likes || 0);
    });

    return sorted.slice(0, 5);
  }, [eligibleVideos, selectedPlatform, sortMode]);

  const RAW_BILLING_ERROR_RE =
    /\b402\b|monthly\s+usage|usage\s+limit|usage\s+cycle|platform-feature-disabled|exceeded\s+your\s+monthly|"error"\s*:/i;

  const platformErrors = (campaign.platformStats || []).filter(
    (s) =>
      s.errorMessage &&
      s.status !== 'done' &&
      s.status !== 'skipped' &&
      !s.quotaLimited &&
      s.discoverySource !== 'web_fallback' &&
      !RAW_BILLING_ERROR_RE.test(s.errorMessage)
  );

  const displaySubject = formatCampaignDisplayEntityTerms(campaign);

  function handleCopyVideoLink(video: CandidateVideo) {
    navigator.clipboard?.writeText(video.videoUrl).catch(() => {});
    setCopiedVideoId(video.id);
    setBurstVideoId(video.id);
    window.setTimeout(() => setCopiedVideoId(null), 1700);
    window.setTimeout(() => setBurstVideoId(null), 800);
  }

  return (
    <section
      aria-labelledby="top-5-videos-heading"
      className="rounded-xl studio-card p-5 sm:p-6 space-y-5"
    >
      <div className="pb-4 border-b border-zinc-800/80">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Trophy className="w-4 h-4 text-amber-400" strokeWidth={1.75} />
            <h2
              id="top-5-videos-heading"
              className="text-lg font-semibold text-zinc-100 tracking-tight"
            >
              Top 5 Matching Clips
            </h2>
          </div>
          <p className="text-xs text-zinc-400">
            Highest-viewed {formatAllowedPlatformList(allowedUiPlatforms)} clips matching campaign rules
            {campaign.startDate
              ? ` and posted on or after ${campaign.startDate}`
              : ''}
            .
          </p>
        </div>
      </div>

      {/* Top 5 AI Clip Finder Chat */}
      <div className="bg-[#111113] border border-zinc-800 rounded-xl p-4">
        <form onSubmit={handleExecuteClipCommand} className="flex flex-col sm:flex-row items-center gap-2">
          <div className="relative flex-1 w-full">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-500" />
            <input
              type="text"
              value={clipCommandInput}
              onChange={(e) => setClipCommandInput(e.target.value)}
              placeholder="Ask AI Clip Finder (e.g., 'Find TikTok clips about founder journey with >50k views')..."
              className="w-full bg-[#09090B] border border-zinc-800 rounded-lg pl-9 pr-4 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-zinc-600 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={clipCommandLoading || !clipCommandInput.trim()}
            className="w-full sm:w-auto px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white flex items-center justify-center gap-2 disabled:opacity-50 transition-colors shrink-0 cursor-pointer"
          >
            {clipCommandLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Wand2 className="w-3.5 h-3.5" />
            )}
            Run AI Finder
          </button>
        </form>
        {clipCommandReply && (
          <div className="mt-2.5 px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-300 font-mono-num">
            {clipCommandReply}
          </div>
        )}
      </div>

      {/* Segmented Platform Filter + Sort Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filter top videos by platform"
          className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#09090B] border border-zinc-800/80 self-start"
        >
          {availablePlatformFilters.map((platform) => {
            const isActive = selectedPlatform === platform;
            const count = platformCounts[platform];
            return (
              <button
                key={platform}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setSelectedPlatform(platform)}
                className={`h-8 px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-zinc-800 text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <span>{platform}</span>
                <span
                  className={`font-mono-num text-[11px] ${
                    isActive ? 'text-zinc-300' : 'text-zinc-500'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div
          role="group"
          aria-label="Sort top videos"
          className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#09090B] border border-zinc-800/80 self-start lg:self-auto"
        >
          {SORT_OPTIONS.map((opt) => {
            const active = sortMode === opt.id;
            const Icon = opt.icon;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSortMode(opt.id)}
                className={`h-8 px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  active
                    ? 'bg-zinc-800 text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {platformErrors.length > 0 && (
        <div className="p-3.5 rounded-lg bg-[#09090B] border border-zinc-800/80 space-y-1 text-xs text-zinc-400">
          {platformErrors.map((s) => (
            <div key={s.platform}>
              <span className="font-medium text-amber-400">
                {s.platform}:
              </span>{' '}
              {s.errorMessage}
            </div>
          ))}
        </div>
      )}

      {campaign.platformDiagnostics && (
        <div className="space-y-1">
          {selectedPlatform === 'TikTok' && campaign.platformDiagnostics.tiktok && (
            <div className="p-3 rounded-lg bg-[#09090B] border border-zinc-800/80 text-xs text-zinc-400">
              <span className="font-medium text-zinc-200">TikTok Status:</span> {campaign.platformDiagnostics.tiktok}
            </div>
          )}
          {selectedPlatform === 'Instagram Reels' && campaign.platformDiagnostics.instagram && (
            <div className="p-3 rounded-lg bg-[#09090B] border border-zinc-800/80 text-xs text-zinc-400">
              <span className="font-medium text-zinc-200">Instagram Status:</span> {campaign.platformDiagnostics.instagram}
            </div>
          )}
          {selectedPlatform === 'YouTube Shorts' && campaign.platformDiagnostics.youtube && (
            <div className="p-3 rounded-lg bg-[#09090B] border border-zinc-800/80 text-xs text-zinc-400">
              <span className="font-medium text-zinc-200">YouTube Status:</span> {campaign.platformDiagnostics.youtube}
            </div>
          )}
        </div>
      )}

      {visibleTop5.length === 0 ? (
        <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-10 text-center space-y-2.5">
          <div className="w-9 h-9 rounded-lg bg-[#111113] border border-zinc-800 flex items-center justify-center mx-auto text-zinc-400">
            <Search className="w-4 h-4" strokeWidth={1.75} />
          </div>
          <p className="text-sm font-semibold text-zinc-100">
            {selectedPlatform === 'All'
              ? `No matching clips found${campaign.startDate ? ` after ${campaign.startDate}` : ''} for ${displaySubject}`
              : `No matching ${selectedPlatform} clips found in this campaign`}
          </p>
          <p className="text-xs text-zinc-400 max-w-lg mx-auto leading-relaxed">
            {selectedPlatform === 'All'
              ? `Only clips referencing ${displaySubject} (or the campaign's unique handles/hashtags)${campaign.startDate ? ` on or after ${campaign.startDate}` : ''} qualify for Top 5 Videos.`
              : 'Switch back to All or pick another platform tab to view ranked clips.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {(() => {
            const maxViewsPerDay = Math.max(
              ...visibleTop5.map((v) => computeVideoViewsPerDay(v)),
              1
            );
            return visibleTop5.map((video, index) => {
              const viewsPerDay = computeVideoViewsPerDay(video);
              const velocityPct = Math.max(
                8,
                Math.min(100, Math.round((viewsPerDay / maxViewsPerDay) * 100))
              );
              return (
                <TiltSpotlightCard
                  key={`${campaign.id}-${video.id}`}
                  tone={index === 0 ? 'amber' : 'emerald'}
                  maxTiltDeg={3}
                  style={{ '--stagger-idx': index } as React.CSSProperties}
                  className="group animate-stagger-enter rounded-xl bg-[#09090B]/95 border border-zinc-800/80 hover:border-zinc-700/90 hover:bg-[#141418] p-4 sm:p-5 transition-colors duration-200"
                >
                  <article className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="flex items-start gap-3.5 min-w-0 flex-1">
                      <div
                        className={`px-2 py-1 rounded-md border font-mono-num text-xs font-semibold shrink-0 ${
                          index === 0
                            ? 'bg-amber-500/10 border-amber-500/25 text-amber-400'
                            : 'bg-[#111113] border-zinc-800 text-zinc-400'
                        }`}
                      >
                        #{index + 1}
                      </div>

                      <VideoThumbnail video={video} />

                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                          <span className="font-medium text-zinc-200 inline-flex items-center gap-1">
                            <Film className="w-3.5 h-3.5 text-zinc-500" strokeWidth={1.75} />
                            <span>{video.platform}</span>
                          </span>
                          <span aria-hidden="true" className="text-zinc-600">&middot;</span>
                          <span className="font-mono-num text-zinc-300">
                            {video.authorHandle || '@creator'}
                          </span>
                          <span aria-hidden="true" className="text-zinc-600">&middot;</span>
                          <span className="font-mono-num text-zinc-500">
                            {formatPublishDate(video.publishedAt)}
                          </span>
                        </div>

                        <p className="text-sm font-medium text-zinc-100 leading-snug break-words">
                          {video.caption || '(No caption available)'}
                        </p>

                        {video.hashtags && video.hashtags.length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-0.5 text-[11px] font-code text-zinc-400">
                            {video.hashtags.slice(0, 6).map((tag) => (
                              <span key={tag}>{tag}</span>
                            ))}
                          </div>
                        )}

                        {video.matchExplanation && (
                          <p className="text-[11px] text-zinc-500">
                            {video.matchExplanation}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row md:flex-col items-start sm:items-center md:items-end justify-between gap-3 shrink-0 pl-9 md:pl-0">
                      <div className="space-y-1 md:text-right min-w-[148px]">
                        <div className="flex items-center md:justify-end gap-1.5 text-sm sm:text-base font-semibold font-mono-num text-emerald-400">
                          <Eye className="w-4 h-4" strokeWidth={1.75} />
                          <span>{formatExactViews(video.views)} views</span>
                        </div>
                        <div className="flex items-center md:justify-end gap-1 text-[11px] font-mono-num text-zinc-400">
                          <Zap className="w-3 h-3 text-amber-400" strokeWidth={1.75} />
                          <span>{Number(viewsPerDay).toLocaleString('en-US')} views/day</span>
                        </div>
                        <div
                          aria-hidden="true"
                          className="w-full h-1 rounded-full bg-zinc-800/90 overflow-hidden"
                        >
                          <div
                            style={{ width: `${velocityPct}%` }}
                            className={`h-full rounded-full transition-all duration-500 ${
                              index === 0
                                ? 'bg-gradient-to-r from-amber-500 to-emerald-400'
                                : 'bg-gradient-to-r from-emerald-600 to-emerald-400'
                            }`}
                          />
                        </div>
                      </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {onXRayClip && (
                      <button
                        type="button"
                        onClick={() => onXRayClip(video)}
                        className="h-8 text-xs bg-[#18181B] border border-zinc-700 hover:border-zinc-500 rounded-md px-2.5 py-1 font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                      >
                        <ScanSearch className="w-3.5 h-3.5 text-indigo-400" strokeWidth={1.75} />
                        <span>X-Ray Formula</span>
                      </button>
                    )}

                    {onAnalyzeHook && (
                      <button
                        type="button"
                        onClick={() => onAnalyzeHook(video)}
                        className="h-8 px-3 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                      >
                        <Wand2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>Analyze Viral Hook</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleCopyVideoLink(video)}
                      className="relative h-8 px-3 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                    >
                      <CelebrationBurst active={burstVideoId === video.id} />
                      {copiedVideoId === video.id ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                          <span className="text-emerald-400">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                          <span>Copy Link</span>
                        </>
                      )}
                    </button>

                    <a
                      href={video.videoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-8 px-3 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium inline-flex items-center gap-1.5 shadow-sm whitespace-nowrap shrink-0 transition-colors"
                    >
                      <span>Open Video</span>
                      <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </a>
                  </div>
                </div>
                </article>
              </TiltSpotlightCard>
            );
            });
          })()}
        </div>
      )}
    </section>
  );
}
