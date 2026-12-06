import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  AtSign,
  Ban,
  Calendar,
  CheckCircle2,
  DollarSign,
  ExternalLink,
  Hash,
  Link2,
  Loader2,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { SharedCampaignSnapshot } from '../../shared/types';
import { sanitizeHtmlText, selectPrimaryRequiredBioUrl } from '../../shared/engine';
import { api } from '../lib/api';
import { ClipfyLogo, SliceMascot3D } from './BrandMark';

export interface PublicBriefViewProps {
  token: string;
  onRunFullAudit: (campaignUrl: string) => void;
  onOpenLanding: () => void;
}

function sanitizeHttpUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function PublicBriefView({
  token,
  onRunFullAudit,
  onOpenLanding,
}: PublicBriefViewProps) {
  const [snapshot, setSnapshot] = useState<SharedCampaignSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    api
      .getPublicSnapshot(token)
      .then((res) => {
        if (cancelled) return;
        setSnapshot(res.snapshot);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Unable to load shared campaign brief.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  const primaryBioUrl = useMemo(() => {
    if (!snapshot) return null;
    return sanitizeHttpUrl(selectPrimaryRequiredBioUrl(snapshot.rules?.requiredBioUrls));
  }, [snapshot]);

  const safeCampaignUrl = useMemo(() => {
    return sanitizeHttpUrl(snapshot?.url);
  }, [snapshot]);

  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100 flex flex-col">
      {/* Studio Top Bar */}
      <header className="sticky top-0 z-30 border-b border-zinc-800 bg-[#09090B]/90 backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onOpenLanding}
            className="cursor-pointer focus:outline-none"
            aria-label="Open Clipfy home"
          >
            <ClipfyLogo size="sm" showStoryPopover={false} />
          </button>

          <div className="flex items-center gap-2.5">
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#111113] border border-zinc-800 text-[11px] font-code text-zinc-400">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              Read-Only Campaign Brief
            </span>
            <button
              type="button"
              onClick={onOpenLanding}
              className="px-3 py-1.5 rounded-lg border border-zinc-800 bg-[#111113] hover:border-zinc-700 text-xs font-medium text-zinc-300 transition-colors cursor-pointer"
            >
              Clipfy Home
            </button>
            {snapshot && (
              <button
                type="button"
                onClick={() => onRunFullAudit(snapshot.url)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold transition-colors cursor-pointer"
              >
                <span>Audit Your Clip Before Submitting (Free)</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-10">
        {loading && (
          <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-10 flex flex-col items-center justify-center gap-3 text-center">
            <Loader2 className="w-6 h-6 text-emerald-400 animate-spin" />
            <p className="text-sm font-medium text-zinc-200">Loading verified campaign brief...</p>
            <p className="text-xs text-zinc-500 font-code">Token: {token}</p>
          </div>
        )}

        {!loading && (error || !snapshot) && (
          <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-8 text-center max-w-lg mx-auto space-y-4">
            <div className="w-11 h-11 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center mx-auto text-zinc-400">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-semibold text-zinc-100">Brief Snapshot Unavailable</h1>
              <p className="text-sm text-zinc-400">
                {error || 'This shared campaign brief link is invalid or has expired.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenLanding}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold transition-colors cursor-pointer"
            >
              <span>Open Clipfy Studio</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {!loading && snapshot && (
          <div className="space-y-6">
            {/* Hero Brief Overview Card */}
            <section className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 sm:p-7 space-y-6">
              {/* Top Studio Header & Badge */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-zinc-800/80">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-[11px] font-code font-semibold text-emerald-300">
                  Audited with Clipfy Studio
                </span>
                {snapshot.brandLogoUrl && sanitizeHttpUrl(snapshot.brandLogoUrl) && (
                  <a
                    href={sanitizeHttpUrl(snapshot.brandLogoUrl)!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#09090B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-300 transition-colors"
                  >
                    <span>Download Brand Logo</span>
                    <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
                  </a>
                )}
              </div>

              <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-5">
                <div className="space-y-3 flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-[11px] font-code font-semibold text-emerald-300">
                      Opportunity {snapshot.opportunityScore.toLocaleString('en-US')}/100
                    </span>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#09090B] border border-zinc-800 text-[11px] font-code text-zinc-300">
                      Shared by {sanitizeHtmlText(snapshot.creatorMasked)}
                    </span>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#09090B] border border-zinc-800 text-[11px] font-code text-zinc-400">
                      Snapshot {new Date(snapshot.createdAt).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                    </span>
                  </div>

                  <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-zinc-100 break-words">
                    {sanitizeHtmlText(snapshot.title)}
                  </h1>

                  {snapshot.summary && (
                    <p className="text-sm text-zinc-400 leading-relaxed max-w-3xl">
                      {sanitizeHtmlText(snapshot.summary)}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => onRunFullAudit(snapshot.url)}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Audit Your Clip Before Submitting (Free)</span>
                    </button>
                    {safeCampaignUrl && (
                      <a
                        href={safeCampaignUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#09090B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-300 transition-colors"
                      >
                        <span>View Source Campaign</span>
                        <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
                      </a>
                    )}
                  </div>
                </div>

                <div className="shrink-0 hidden sm:block">
                  <SliceMascot3D
                    mood="verified"
                    size="md"
                    speechText="Verified brief snapshot ready. Run the full audit to scan top clips and Rejection Shield."
                  />
                </div>
              </div>

              {/* Metrics Grid */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-4 border-t border-zinc-800/80">
                <div className="rounded-xl bg-[#09090B] border border-zinc-800 p-3.5 space-y-1">
                  <div className="text-[11px] font-code text-zinc-400 flex items-center gap-1.5">
                    <DollarSign className="w-3.5 h-3.5 text-emerald-400" />
                    CPM Rate
                  </div>
                  <div className="text-lg font-bold text-emerald-400 font-code">
                    ${Number(snapshot.cpmRate || 0).toLocaleString('en-US', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}{' '}
                    / 1K
                  </div>
                  {snapshot.platformCpms && (snapshot.platformCpms.tiktok !== undefined || snapshot.platformCpms.instagram !== undefined || snapshot.platformCpms.youtube !== undefined) && (
                    <div className="pt-1 text-[10px] font-code text-zinc-400 flex flex-wrap gap-2">
                      {snapshot.platformCpms.tiktok !== undefined && <span>TikTok ${snapshot.platformCpms.tiktok.toFixed(2)}</span>}
                      {snapshot.platformCpms.instagram !== undefined && <span>IG ${snapshot.platformCpms.instagram.toFixed(2)}</span>}
                      {snapshot.platformCpms.youtube !== undefined && <span>YT ${snapshot.platformCpms.youtube.toFixed(2)}</span>}
                    </div>
                  )}
                </div>

                <div className="rounded-xl bg-[#09090B] border border-zinc-800 p-3.5">
                  <div className="text-[11px] font-code text-zinc-400 flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5 text-zinc-400" />
                    Budget Remaining
                  </div>
                  <div className="text-lg font-bold text-zinc-100 mt-1 font-code">
                    {typeof snapshot.budgetRemaining === 'number' && snapshot.budgetRemaining > 0
                      ? `$${snapshot.budgetRemaining.toLocaleString('en-US', {
                          maximumFractionDigits: 0,
                        })}`
                      : typeof snapshot.budgetRemainingPercent === 'number'
                        ? `${snapshot.budgetRemainingPercent.toLocaleString('en-US')}%`
                        : 'Active Pool'}
                  </div>
                </div>

                <div className="rounded-xl bg-[#09090B] border border-zinc-800 p-3.5">
                  <div className="text-[11px] font-code text-zinc-400 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-zinc-400" />
                    Start Date Cutoff
                  </div>
                  <div className="text-sm font-semibold text-zinc-100 mt-1.5 font-code">
                    {snapshot.cutoffDate ? sanitizeHtmlText(snapshot.cutoffDate) : 'Not specified'}
                    {snapshot.startDateIsApprox ? ' (Est.)' : ''}
                  </div>
                </div>

                <div className="rounded-xl bg-[#09090B] border border-zinc-800 p-3.5">
                  <div className="text-[11px] font-code text-zinc-400 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    Parsed Rules
                  </div>
                  <div className="text-lg font-bold text-zinc-100 mt-1 font-code">
                    {Number(snapshot.rulesCount || 0).toLocaleString('en-US')} checks
                  </div>
                </div>
              </div>
            </section>

            {/* Mandatory Tokens & Rules Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Compliance Tokens */}
              <section className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 space-y-4">
                <h2 className="text-sm font-semibold text-zinc-100">
                  Mandatory Tags &amp; Bio Link
                </h2>

                {primaryBioUrl && (
                  <div className="rounded-xl bg-[#09090B] border border-zinc-800 p-3.5 space-y-1.5">
                    <div className="text-[11px] font-code uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                      <Link2 className="w-3.5 h-3.5 text-emerald-400" />
                      Primary Required Bio Link
                    </div>
                    <a
                      href={primaryBioUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-code text-emerald-400 hover:underline break-all inline-flex items-center gap-1.5"
                    >
                      <span>{primaryBioUrl}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                  </div>
                )}

                <div className="space-y-2">
                  <div className="text-[11px] font-code uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                    <AtSign className="w-3.5 h-3.5 text-zinc-400" />
                    Mandatory Mentions
                  </div>
                  {snapshot.rules?.requiredHandles?.length ? (
                    <div className="flex flex-wrap gap-1.5">
                      {snapshot.rules.requiredHandles.map((m) => (
                        <span
                          key={m}
                          className="px-2.5 py-1 rounded-md bg-[#09090B] border border-zinc-800 text-xs font-code text-zinc-200"
                        >
                          {sanitizeHtmlText(m)}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-zinc-500">No mandatory @mentions specified.</p>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="text-[11px] font-code uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                    <Hash className="w-3.5 h-3.5 text-zinc-400" />
                    Mandatory Hashtags
                  </div>
                  {snapshot.rules?.mandatoryHashtags?.length ? (
                    <div className="flex flex-wrap gap-1.5">
                      {snapshot.rules.mandatoryHashtags.map((tag) => (
                        <span
                          key={tag}
                          className="px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-xs font-code text-emerald-300"
                        >
                          {sanitizeHtmlText(tag)}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-zinc-500">No mandatory hashtags specified.</p>
                  )}
                </div>

                {(snapshot.rules?.requiredPhrases?.length ?? 0) > 0 && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-code uppercase tracking-wider text-zinc-400">
                      Required Spoken / Text Phrases
                    </div>
                    <ul className="space-y-1.5">
                      {snapshot.rules.requiredPhrases.map((phrase, idx) => (
                        <li
                          key={`${phrase.text}-${idx}`}
                          className="text-xs text-zinc-300 bg-[#09090B] border border-zinc-800 rounded-lg px-3 py-2"
                        >
                          {sanitizeHtmlText(phrase.text)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>

              {/* Rules & Prohibited Content */}
              <section className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 space-y-4">
                <h2 className="text-sm font-semibold text-zinc-100">
                  Campaign Rules &amp; Disallowed Content
                </h2>

                {(() => {
                  const combinedRules = [
                    ...(snapshot.rules?.contentRules || []),
                    ...(snapshot.rules?.otherRequirements || []),
                  ];
                  return combinedRules.length > 0 ? (
                    <ul className="space-y-2">
                      {combinedRules.map((rule, idx) => (
                        <li
                          key={`${idx}-${rule.text.slice(0, 24)}`}
                          className="flex items-start gap-2.5 text-xs text-zinc-300 leading-relaxed bg-[#09090B] border border-zinc-800 rounded-lg p-3"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                          <span>{sanitizeHtmlText(rule.text)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-zinc-500">No explicit rules list captured.</p>
                  );
                })()}

                {(snapshot.rules?.prohibitedContent?.length ?? 0) > 0 && (
                  <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                    <div className="text-[11px] font-code uppercase tracking-wider text-rose-400 flex items-center gap-1.5">
                      <Ban className="w-3.5 h-3.5" />
                      Prohibited / Rejection Triggers
                    </div>
                    <ul className="space-y-1.5">
                      {snapshot.rules.prohibitedContent.map((item, idx) => (
                        <li
                          key={`${idx}-${item.text.slice(0, 20)}`}
                          className="text-xs text-rose-200/90 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2"
                        >
                          {sanitizeHtmlText(item.text)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            </div>

            {/* Top Clips Preview */}
            {snapshot.topVideos?.length > 0 && (
              <section className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-zinc-100">
                    Top Matching Clips ({snapshot.topVideos.length.toLocaleString('en-US')})
                  </h2>
                  <span className="text-[11px] font-code text-zinc-400">
                    Sorted by verified view velocity
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {snapshot.topVideos.slice(0, 6).map((video) => {
                    const safeVideoUrl = sanitizeHttpUrl(video.videoUrl);
                    return (
                      <div
                        key={video.id}
                        className="rounded-xl bg-[#09090B] border border-zinc-800 p-3.5 flex flex-col justify-between gap-3"
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[11px] font-code">
                            <span className="text-emerald-400">{video.platform}</span>
                            <span className="text-zinc-400">
                              {Number(video.views || 0).toLocaleString('en-US')} views
                            </span>
                          </div>
                          <p className="text-xs font-medium text-zinc-200 line-clamp-2">
                            {sanitizeHtmlText(video.title || video.caption || 'Matching clip')}
                          </p>
                          <p className="text-[11px] text-zinc-500 font-code truncate">
                            {sanitizeHtmlText(video.authorHandle || '@creator')}
                          </p>
                        </div>
                        {safeVideoUrl && (
                          <a
                            href={safeVideoUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-300 hover:text-emerald-400 transition-colors"
                          >
                            <span>Inspect Clip</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Bottom Studio CTA */}
            <section className="rounded-2xl bg-[#111113] border border-emerald-500/30 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-zinc-100">
                  Ready to produce and pass Rejection Shield?
                </h3>
                <p className="text-xs text-zinc-400">
                  Open this campaign inside Clipfy to generate 9:16 hooks, run Winner X-Ray, and pre-audit captions.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onRunFullAudit(snapshot.url)}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold transition-colors shrink-0 cursor-pointer"
              >
                <span>Audit Your Clip Before Submitting (Free)</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
