import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  Film,
  Flame,
  Play,
  Wand2,
} from 'lucide-react';
import type { Campaign, CandidateVideo } from '../../shared/types';
import {
  computeVideoViewsPerDay,
  resolveVideoThumbnailUrl,
  stripAgencyNoiseFromTitle,
} from '../../shared/engine';
import { CelebrationBurst } from './ui/CelebrationBurst';

interface Top5VideosPanelProps {
  campaign: Campaign;
  onAnalyzeHook?: (video: CandidateVideo) => void;
}

type PlatformFilter = 'All' | 'TikTok' | 'YouTube Shorts' | 'Instagram Reels';
type SortMode = 'highest_views' | 'velocity' | 'newest';

const PLATFORM_FILTERS: PlatformFilter[] = [
  'All',
  'TikTok',
  'YouTube Shorts',
  'Instagram Reels',
];

const SORT_OPTIONS: { id: SortMode; label: string }[] = [
  { id: 'highest_views', label: '🔥 Highest Views' },
  { id: 'velocity', label: '⚡ Views/Day' },
  { id: 'newest', label: '🕒 Newest' },
];

function formatExactViews(views: number): string {
  return Math.max(0, Math.round(views)).toLocaleString();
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

function getRankLabel(index: number): string {
  if (index === 0) return '🥇 #1';
  if (index === 1) return '🥈 #2';
  if (index === 2) return '🥉 #3';
  return `#${index + 1}`;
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
    <div className="relative w-16 h-24 sm:w-20 sm:h-28 rounded-2xl overflow-hidden bg-[#131B31] border-2 border-white/10 shrink-0 flex items-center justify-center">
      {resolvedUrl && !imageFailed ? (
        <img
          src={resolvedUrl}
          alt={`${video.platform} clip by ${video.authorHandle || '@creator'}`}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setImageFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 bg-gradient-to-b from-[#22D3EE]/20 via-[#131B31] to-[#080D1A] text-[#CBD5E1]">
          <div className="w-8 h-8 rounded-full bg-white/10 border border-white/15 flex items-center justify-center">
            <Play className="w-3.5 h-3.5 text-[#22D3EE] fill-[#22D3EE]/35 ml-0.5" />
          </div>
          <span className="text-[10px] font-bold tracking-wide text-[#94A3B8]">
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
}: Top5VideosPanelProps) {
  const [selectedPlatform, setSelectedPlatform] =
    useState<PlatformFilter>('All');
  const [sortMode, setSortMode] = useState<SortMode>('highest_views');
  const [copiedVideoId, setCopiedVideoId] = useState<string | null>(null);
  const [burstVideoId, setBurstVideoId] = useState<string | null>(null);

  useEffect(() => {
    setSelectedPlatform('All');
    setSortMode('highest_views');
  }, [campaign.id]);

  const sourceList =
    Array.isArray(campaign.topVideos) && campaign.topVideos.length > 0
      ? campaign.topVideos
      : campaign.videos || [];

  const eligibleVideos = useMemo(
    () => sourceList.filter((v) => v.verificationTier !== 'rejected'),
    [sourceList]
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
      !s.quotaLimited &&
      s.discoverySource !== 'web_fallback' &&
      !RAW_BILLING_ERROR_RE.test(s.errorMessage)
  );

  const displaySubject =
    stripAgencyNoiseFromTitle(campaign.title || '') ||
    campaign.title ||
    'this campaign';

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
      className="rounded-3xl bg-[#131B31] border-2 border-white/15 p-5 sm:p-7 space-y-5 shadow-[0_18px_48px_rgba(0,0,0,0.35)]"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/10">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Film className="w-4 h-4 text-[#22D3EE]" />
            <h2
              id="top-5-videos-heading"
              className="font-display text-lg sm:text-xl font-extrabold text-[#FAFAFA]"
            >
              🏆 Top 5 Viral Winners
            </h2>
          </div>
          <p className="text-xs text-[#CBD5E1]">
            Highest-viewed TikTok, YouTube Shorts, and Instagram Reels matching campaign rules
            {campaign.startDate
              ? ` and posted on or after ${campaign.startDate}`
              : ''}
            .
          </p>
        </div>

        {/* Platform Coverage Summary */}
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-num text-[#CBD5E1]">
          {(campaign.platformStats || []).map((stat) => {
            const isQuotaLimit =
              Boolean(stat.quotaLimited) ||
              stat.fallbackReason === 'Quota Limit' ||
              (stat.errorMessage
                ? RAW_BILLING_ERROR_RE.test(stat.errorMessage)
                : false);
            return (
              <span
                key={stat.platform}
                className="px-2.5 py-1 rounded-xl bg-[#080D1A] border border-white/10 inline-flex items-center gap-1.5"
              >
                <span className="font-bold text-[#FAFAFA]">
                  {stat.platform}
                </span>
                <span className="text-[#94A3B8]">
                  {stat.status === 'done'
                    ? `${stat.matchedTagsDateCount}/${stat.foundCount}`
                    : stat.status}
                </span>
                {isQuotaLimit && (
                  <span className="text-[#FBBF24] font-bold">· Quota Limit</span>
                )}
              </span>
            );
          })}
        </div>
      </div>

      {/* Platform Filter Pills + Sort Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filter top videos by platform"
          className="flex flex-wrap items-center gap-2"
        >
          {PLATFORM_FILTERS.map((platform) => {
            const isActive = selectedPlatform === platform;
            const count = platformCounts[platform];
            return (
              <button
                key={platform}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setSelectedPlatform(platform)}
                className={`min-h-[42px] px-3.5 py-1.5 rounded-2xl border-2 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-all duration-150 whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-[#22D3EE] border-[#22D3EE] text-[#0B1020]'
                    : 'bg-[#080D1A] border-white/10 text-[#CBD5E1] hover:text-[#FAFAFA] hover:border-white/25'
                }`}
              >
                <span>{platform}</span>
                <span
                  className={`font-mono-num text-[11px] ${
                    isActive ? 'text-[#0B1020]/80' : 'text-[#22D3EE]'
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
          className="inline-flex flex-wrap items-center gap-1 p-1 rounded-2xl bg-[#080D1A] border border-white/10 self-start lg:self-auto"
        >
          {SORT_OPTIONS.map((opt) => {
            const active = sortMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSortMode(opt.id)}
                className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer transition-all duration-150 ${
                  active
                    ? 'bg-[#22D3EE]/20 text-[#22D3EE] border border-[#22D3EE]/40'
                    : 'text-[#CBD5E1] hover:text-[#FAFAFA] border border-transparent'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {platformErrors.length > 0 && (
        <div className="p-3.5 rounded-2xl bg-[#080D1A] border border-white/10 space-y-1 text-xs text-[#CBD5E1]">
          {platformErrors.map((s) => (
            <div key={s.platform}>
              <span className="font-bold text-[#FBBF24]">
                {s.platform}:
              </span>{' '}
              {s.errorMessage}
            </div>
          ))}
        </div>
      )}

      {visibleTop5.length === 0 ? (
        <div className="rounded-2xl bg-[#080D1A] border border-white/10 p-8 text-center space-y-2">
          <div className="text-2xl">🔎</div>
          <p className="text-sm font-extrabold text-[#FAFAFA]">
            {selectedPlatform === 'All'
              ? `No matching clips found${campaign.startDate ? ` after ${campaign.startDate}` : ''} for ${displaySubject}`
              : `No matching ${selectedPlatform} clips found in this campaign`}
          </p>
          <p className="text-xs text-[#94A3B8] max-w-lg mx-auto">
            {selectedPlatform === 'All'
              ? `Only clips referencing ${displaySubject} (or the campaign's unique handles/hashtags)${campaign.startDate ? ` on or after ${campaign.startDate}` : ''} qualify for Top 5 Videos.`
              : 'Switch back to All or pick another platform tab to view ranked clips.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {visibleTop5.map((video, index) => {
            const viewsPerDay = computeVideoViewsPerDay(video);
            return (
              <article
                key={video.id}
                className="rounded-2xl bg-[#080D1A] border-2 border-white/10 hover:border-[#22D3EE]/45 hover:scale-[1.01] p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 transition-all duration-150"
              >
                <div className="flex items-start gap-3.5 min-w-0 flex-1">
                  <div className="px-2.5 py-1.5 rounded-xl bg-[#131B31] border border-white/15 font-mono-num text-xs font-extrabold text-[#FBBF24] shrink-0">
                    {getRankLabel(index)}
                  </div>

                  <VideoThumbnail video={video} />

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#94A3B8]">
                      <span className="font-bold text-[#FAFAFA]">
                        {video.platform}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-num text-[#CBD5E1]">
                        {video.authorHandle || '@creator'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-num">
                        {formatPublishDate(video.publishedAt)}
                      </span>
                    </div>

                    <p className="text-sm font-bold text-[#FAFAFA] leading-snug break-words">
                      {video.caption || '(No caption available)'}
                    </p>

                    {video.hashtags && video.hashtags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5 text-[11px] font-mono-num font-bold text-[#22D3EE]">
                        {video.hashtags.slice(0, 6).map((tag) => (
                          <span key={tag}>{tag}</span>
                        ))}
                      </div>
                    )}

                    {video.matchExplanation && (
                      <p className="text-[11px] text-[#94A3B8]">
                        {video.matchExplanation}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row md:flex-col items-start sm:items-center md:items-end justify-between gap-2.5 shrink-0 pl-10 md:pl-0">
                  <div className="space-y-0.5 md:text-right">
                    <div className="flex items-center gap-1.5 text-sm sm:text-base font-extrabold font-mono-num text-[#34D399]">
                      <Eye className="w-4 h-4" />
                      <span>{formatExactViews(video.views)} views</span>
                    </div>
                    <div className="flex items-center md:justify-end gap-1 text-[11px] font-mono-num font-semibold text-[#FBBF24]">
                      <Flame className="w-3.5 h-3.5" />
                      <span>{viewsPerDay.toLocaleString()} views/day</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {onAnalyzeHook && (
                      <button
                        type="button"
                        onClick={() => onAnalyzeHook(video)}
                        className="min-h-[44px] sm:min-h-[38px] px-3.5 py-1.5 rounded-xl btn-3d-violet text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Wand2 className="w-3.5 h-3.5" />
                        <span>Analyze Viral Hook</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleCopyVideoLink(video)}
                      className="relative min-h-[44px] sm:min-h-[38px] px-3 py-1.5 rounded-xl btn-3d-surface text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <CelebrationBurst active={burstVideoId === video.id} />
                      {copiedVideoId === video.id ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#34D399]" />
                          <span className="text-[#34D399]">Copied! 🎉</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-[#CBD5E1]" />
                          <span>Copy Link</span>
                        </>
                      )}
                    </button>

                    <a
                      href={video.videoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] sm:min-h-[38px] px-3.5 py-1.5 rounded-xl btn-3d-cyan text-xs font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <span>Open Video</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
