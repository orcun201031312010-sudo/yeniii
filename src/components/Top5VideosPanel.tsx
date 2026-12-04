import React from 'react';
import { ExternalLink, Eye, Film } from 'lucide-react';
import type { Campaign } from '../../shared/types';
import { stripAgencyNoiseFromTitle } from '../../shared/engine';

interface Top5VideosPanelProps {
  campaign: Campaign;
}

function formatExactViews(views: number): string {
  return Math.max(0, Math.round(views)).toLocaleString();
}

function formatPublishDate(iso: string): string {
  if (!iso) return 'Unknown';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toISOString().slice(0, 10);
}

export function Top5VideosPanel({ campaign }: Top5VideosPanelProps) {
  const sourceList =
    Array.isArray(campaign.topVideos) && campaign.topVideos.length > 0
      ? campaign.topVideos
      : campaign.videos || [];

  const top5 = [...sourceList]
    .filter((v) => v.verificationTier !== 'rejected')
    .sort((a, b) => (b.views || 0) - (a.views || 0) || (b.likes || 0) - (a.likes || 0))
    .slice(0, 5);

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
    stripAgencyNoiseFromTitle(campaign.title || '') || campaign.title || 'this campaign';

  return (
    <section
      aria-labelledby="top-5-videos-heading"
      className="rounded-xl bg-[#121216] border border-white/10 p-5 sm:p-6 space-y-5"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/10">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Film className="w-4 h-4 text-[#06B6D4]" />
            <h2
              id="top-5-videos-heading"
              className="text-base sm:text-lg font-bold text-[#FAFAFA]"
            >
              Top 5 Videos
            </h2>
          </div>
          <p className="text-xs text-[#A1A1AA]">
            Highest-viewed TikTok, YouTube Shorts, and Instagram Reels matching campaign rules
            {campaign.startDate
              ? ` and published on or after ${campaign.startDate}`
              : ''}.
          </p>
        </div>

        {/* Platform Coverage Summary */}
        <div className="flex flex-wrap items-center gap-2">
          {(campaign.platformStats || []).map((stat) => {
            const isQuotaLimit =
              Boolean(stat.quotaLimited) ||
              stat.fallbackReason === 'Quota Limit' ||
              (stat.errorMessage ? RAW_BILLING_ERROR_RE.test(stat.errorMessage) : false);
            const isWebFallback =
              !isQuotaLimit &&
              (stat.discoverySource === 'web_fallback' ||
                stat.fallbackReason === 'Web Fallback Active');
            return (
              <div
                key={stat.platform}
                className="px-2.5 py-1 rounded-md bg-[#09090B] border border-white/10 text-[11px] flex items-center gap-1.5"
              >
                <span className="font-medium text-[#FAFAFA]">{stat.platform}</span>
                <span className="font-mono-num text-[#71717A]">
                  {stat.status === 'done'
                    ? `${stat.matchedTagsDateCount}/${stat.foundCount} kept`
                    : stat.status}
                </span>
                {isQuotaLimit && (
                  <span className="px-1.5 py-0.5 rounded bg-[#F59E0B]/10 border border-[#F59E0B]/30 text-[10px] font-medium text-[#F59E0B]">
                    Quota Limit
                  </span>
                )}
                {isWebFallback && (
                  <span className="px-1.5 py-0.5 rounded bg-[#06B6D4]/10 border border-[#06B6D4]/30 text-[10px] font-medium text-[#06B6D4]">
                    Web Fallback Active
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {platformErrors.length > 0 && (
        <div className="p-3 rounded-lg bg-[#09090B] border border-white/10 space-y-1 text-xs text-[#A1A1AA]">
          {platformErrors.map((s) => (
            <div key={s.platform}>
              <span className="font-semibold text-[#F59E0B]">{s.platform}:</span>{' '}
              {s.errorMessage}
            </div>
          ))}
        </div>
      )}

      {top5.length === 0 ? (
        <div className="rounded-lg bg-[#09090B] border border-white/10 p-8 text-center space-y-2">
          <p className="text-sm font-semibold text-[#FAFAFA]">
            No matching clips found{campaign.startDate ? ` after ${campaign.startDate}` : ''} for {displaySubject}
          </p>
          <p className="text-xs text-[#A1A1AA] max-w-lg mx-auto">
            Only clips explicitly referencing {displaySubject} (or the campaign&apos;s unique handles/hashtags)
            {campaign.startDate ? ` on or after ${campaign.startDate}` : ''} qualify for Top 5 Videos.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-white/10 rounded-lg bg-[#09090B] border border-white/10 overflow-hidden">
          {top5.map((video, index) => (
            <article
              key={video.id}
              className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-white/[0.02] transition-colors"
            >
              <div className="flex items-start gap-3.5 min-w-0 flex-1">
                <div className="w-8 h-8 rounded-lg bg-[#121216] border border-white/10 flex items-center justify-center font-mono-num text-xs font-bold text-[#06B6D4] shrink-0">
                  #{index + 1}
                </div>

                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="px-2 py-0.5 rounded bg-white/[0.06] border border-white/10 text-[#FAFAFA] font-medium">
                      {video.platform}
                    </span>
                    <span className="font-mono-num text-[#A1A1AA]">
                      {video.authorHandle || '@creator'}
                    </span>
                    <span className="text-[#71717A]">·</span>
                    <span className="font-mono-num text-[#71717A]">
                      Published {formatPublishDate(video.publishedAt)}
                    </span>
                  </div>

                  <p className="text-sm font-medium text-[#FAFAFA] leading-snug break-words">
                    {video.caption || '(No caption available)'}
                  </p>

                  {video.hashtags && video.hashtags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {video.hashtags.slice(0, 6).map((tag) => (
                        <span
                          key={tag}
                          className="text-[11px] font-mono-num text-[#06B6D4]"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}

                  {video.matchExplanation && (
                    <p className="text-[11px] text-[#71717A]">
                      {video.matchExplanation}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0 pl-11 sm:pl-0">
                <div className="flex items-center gap-1.5 text-sm sm:text-base font-bold font-mono-num text-[#FAFAFA]">
                  <Eye className="w-4 h-4 text-[#10B981]" />
                  <span>{formatExactViews(video.views)} views</span>
                </div>

                <a
                  href={video.videoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-medium text-[#FAFAFA] inline-flex items-center gap-1.5 transition-colors"
                >
                  <span>Open Video</span>
                  <ExternalLink className="w-3 h-3 text-[#06B6D4]" />
                </a>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
