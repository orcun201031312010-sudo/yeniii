import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AtSign,
  Ban,
  Calculator,
  Calendar,
  Check,
  CheckSquare,
  Copy,
  DollarSign,
  ExternalLink,
  FileText,
  FolderOpen,
  Gauge,
  Hash,
  Link2,
  ListChecks,
  Sparkles,
  Square,
  Trophy,
  Wallet,
} from 'lucide-react';
import type { Campaign, RuleEntry } from '../../shared/types';
import {
  buildReadyToPostCaption,
  calculateEstimatedEarnings,
  computeEnhancedOpportunityScore,
  findSourceFootageAssets,
  isStandaloneSourceLabelNoise,
  stripTrailingSourceLabel,
} from '../../shared/engine';
import { CelebrationBurst } from './ui/CelebrationBurst';

interface CampaignRulesPanelProps {
  campaign: Campaign;
  onOpenCookieSettings: () => void;
}

type KitPlatform = 'TikTok' | 'YouTube Shorts' | 'Instagram Reels';

const KIT_PLATFORMS: KitPlatform[] = [
  'TikTok',
  'YouTube Shorts',
  'Instagram Reels',
];

function getAssetProviderName(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'drive.google.com') return 'Google Drive';
    if (host.includes('dropbox.com')) return 'Dropbox';
    if (host === 'mega.nz' || host === 'mega.co.nz') return 'MEGA';
    if (host.includes('youtube.com') || host === 'youtu.be') return 'YouTube';
    return host;
  } catch {
    return 'Asset';
  }
}

export function CampaignRulesPanel({
  campaign,
  onOpenCookieSettings,
}: CampaignRulesPanelProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [burstId, setBurstId] = useState<string | null>(null);
  const [sliderViews, setSliderViews] = useState<number>(100_000);
  const [kitPlatform, setKitPlatform] = useState<KitPlatform>('TikTok');
  const [checklistState, setChecklistState] = useState<Record<string, boolean>>({});
  const [checklistCompleteBurst, setChecklistCompleteBurst] = useState(false);
  const prevAllCheckedRef = useRef(false);

  const checklistStorageKey = `clipfy_checklist_${campaign.id}`;

  useEffect(() => {
    prevAllCheckedRef.current = false;
    setChecklistCompleteBurst(false);
    try {
      const raw = window.localStorage.getItem(checklistStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, boolean>;
        if (parsed && typeof parsed === 'object') {
          setChecklistState(parsed);
          return;
        }
      }
    } catch {
      // Ignore localStorage parse errors
    }
    setChecklistState({});
  }, [checklistStorageKey]);

  const rules = campaign.rules || {
    aiBanned: false,
    aiBanReasons: [],
    mandatoryHashtags: [],
    requiredPhrases: [],
    requiredHandles: [],
    requiredBioUrls: [],
    contentRules: [],
    prohibitedContent: [],
    otherRequirements: [],
  };

  const cleanRuleList = (entries: RuleEntry[]) =>
    entries
      .map((entry) => ({
        ...entry,
        text: stripTrailingSourceLabel(entry.text),
      }))
      .filter((entry) => entry.text && !isStandaloneSourceLabelNoise(entry.text));

  const extractedRequirementRules = cleanRuleList([
    ...(rules.contentRules || []),
    ...(rules.otherRequirements || []),
  ]);
  const prohibitedRules = cleanRuleList(rules.prohibitedContent || []);

  const docMaterials = (campaign.materials || []).filter((m) => m.type === 'Doc');
  const sourceFootageAssets = findSourceFootageAssets(campaign.materials || []);
  const accountMaterials = (campaign.materials || []).filter(
    (m) => m.type === 'Example Account' || m.type === 'Example Channel'
  );
  const allHandles = Array.from(
    new Set([
      ...(rules.requiredHandles || []),
      ...accountMaterials
        .map((m) => {
          const match = m.url.match(/@[A-Za-z0-9._-]+/);
          return match ? match[0] : m.label;
        })
        .filter(Boolean),
    ])
  );

  const hasCpm =
    typeof campaign.cpmRate === 'number' &&
    Number.isFinite(campaign.cpmRate) &&
    campaign.cpmRate > 0;
  const hasBudget =
    typeof campaign.budgetRemaining === 'number' &&
    Number.isFinite(campaign.budgetRemaining) &&
    campaign.budgetRemaining > 0;
  const hasBudgetPercent =
    typeof campaign.budgetRemainingPercent === 'number' &&
    Number.isFinite(campaign.budgetRemainingPercent) &&
    campaign.budgetRemainingPercent > 0;
  const hasMaxPayout =
    typeof campaign.maxPayoutPerClip === 'number' &&
    Number.isFinite(campaign.maxPayoutPerClip) &&
    campaign.maxPayoutPerClip > 0;

  const topOrAllVideos =
    Array.isArray(campaign.topVideos) && campaign.topVideos.length > 0
      ? campaign.topVideos
      : campaign.videos || [];

  const opportunity = useMemo(
    () =>
      computeEnhancedOpportunityScore({
        budgetRemaining: campaign.budgetRemaining,
        budgetRemainingPercent: campaign.budgetRemainingPercent,
        cpmRate: campaign.cpmRate,
        startDate: campaign.startDate,
        videos: topOrAllVideos,
        viewsToBeatTop5: campaign.viewsToBeatTop5 ?? campaign.kpis?.viewsToBeat5th,
        aiBanned: rules.aiBanned,
      }),
    [
      campaign.budgetRemaining,
      campaign.budgetRemainingPercent,
      campaign.cpmRate,
      campaign.startDate,
      campaign.viewsToBeatTop5,
      campaign.kpis?.viewsToBeat5th,
      rules.aiBanned,
      topOrAllVideos,
    ]
  );

  const estimatedSliderPayout = calculateEstimatedEarnings(
    sliderViews,
    campaign.cpmRate || 0,
    campaign.maxPayoutPerClip || 0
  );
  const uncappedSliderPayout = Number(
    (((sliderViews || 0) / 1000) * (campaign.cpmRate || 0)).toFixed(2)
  );
  const isCappedByMaxPayout =
    hasMaxPayout && uncappedSliderPayout > estimatedSliderPayout;

  const readyToPostKit = useMemo(
    () => buildReadyToPostCaption(campaign, kitPlatform),
    [campaign, kitPlatform]
  );

  const checklistItems = useMemo(() => {
    const items: { id: string; label: string }[] = [];
    if (rules.mandatoryHashtags.length > 0) {
      items.push({
        id: 'hashtags',
        label: `Include mandatory hashtags (${rules.mandatoryHashtags.slice(0, 3).join(' ')})`,
      });
    }
    if (rules.requiredPhrases.length > 0) {
      items.push({
        id: 'phrases',
        label: 'Include required exact caption phrase(s)',
      });
    }
    if (rules.requiredBioUrls.length > 0) {
      items.push({
        id: 'biolink',
        label: `Set profile bio link (${rules.requiredBioUrls[0].url})`,
      });
    }
    if (allHandles.length > 0) {
      items.push({
        id: 'handles',
        label: `Tag required account(s): ${allHandles.slice(0, 2).join(', ')}`,
      });
    }
    if (rules.aiBanned) {
      items.push({
        id: 'no_ai',
        label: 'Original creator footage only (no AI avatars/voices)',
      });
    }
    items.push({
      id: 'duration_quality',
      label: 'Double-check clip pacing, watermark-free export & sound levels',
    });
    return items;
  }, [rules, allHandles]);

  const completedChecklistCount = checklistItems.filter(
    (item) => checklistState[item.id]
  ).length;
  const allChecklistDone =
    checklistItems.length > 0 && completedChecklistCount === checklistItems.length;

  useEffect(() => {
    if (allChecklistDone && !prevAllCheckedRef.current) {
      setChecklistCompleteBurst(true);
      const timer = window.setTimeout(() => setChecklistCompleteBurst(false), 900);
      prevAllCheckedRef.current = true;
      return () => window.clearTimeout(timer);
    }
    if (!allChecklistDone) {
      prevAllCheckedRef.current = false;
    }
  }, [allChecklistDone]);

  function toggleChecklistItem(key: string) {
    setChecklistState((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        window.localStorage.setItem(checklistStorageKey, JSON.stringify(next));
      } catch {
        // Ignore quota errors
      }
      return next;
    });
  }

  function copyValue(id: string, text: string) {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    setBurstId(id);
    window.setTimeout(() => setCopiedId(null), 1700);
    window.setTimeout(() => setBurstId(null), 800);
  }

  const tierTone =
    opportunity.tier === 'High Opportunity'
      ? 'bg-[#34D399]/15 border-[#34D399]/40 text-[#34D399]'
      : opportunity.tier === 'Low Budget'
      ? 'bg-[#FBBF24]/15 border-[#FBBF24]/40 text-[#FBBF24]'
      : 'bg-[#22D3EE]/15 border-[#22D3EE]/40 text-[#22D3EE]';

  const oppBarColor =
    opportunity.tier === 'High Opportunity'
      ? 'from-[#34D399] via-[#6EE7B7] to-[#34D399]'
      : opportunity.tier === 'Low Budget'
      ? 'from-[#F97316] via-[#FBBF24] to-[#F97316]'
      : 'from-[#06B6D4] via-[#22D3EE] to-[#06B6D4]';

  const budgetBarPercent = hasBudgetPercent
    ? Math.max(4, Math.min(100, Math.round(campaign.budgetRemainingPercent!)))
    : hasBudget
    ? 65
    : 0;

  return (
    <section
      aria-labelledby="campaign-rules-heading"
      className="rounded-3xl bg-[#131B31] border-2 border-white/15 p-5 sm:p-7 space-y-6 shadow-[0_18px_48px_rgba(0,0,0,0.35)]"
    >
      {/* Header: Title, URL, Opportunity Radar, Start Date Cutoff + Payout Strip */}
      <div className="space-y-4 pb-5 border-b border-white/10">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-extrabold uppercase tracking-wider text-[#22D3EE]">
                📋 Campaign Rules &amp; Payouts
              </span>
              {campaign.servedFromCache && (
                <span className="text-[11px] font-semibold text-[#94A3B8]">
                  · Cached
                </span>
              )}
              {campaign.adminBudgetStatus && (
                <span className="text-[11px] font-bold text-[#FBBF24]">
                  · {campaign.adminBudgetStatus}
                </span>
              )}
            </div>
            <h2
              id="campaign-rules-heading"
              className="font-display text-xl sm:text-2xl font-extrabold text-[#FAFAFA] tracking-tight break-words"
            >
              {campaign.title}
            </h2>
            {campaign.summary && (
              <p className="text-xs sm:text-sm text-[#CBD5E1] max-w-3xl leading-relaxed">
                {campaign.summary}
              </p>
            )}
            {campaign.adminPinnedNote && (
              <div className="rounded-2xl bg-[#22D3EE]/12 border border-[#22D3EE]/35 px-3.5 py-2.5 text-xs text-[#FAFAFA]">
                <span className="font-extrabold text-[#22D3EE]">📌 Moderator Tip: </span>
                {campaign.adminPinnedNote}
              </div>
            )}
            {campaign.url && (
              <a
                href={campaign.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#22D3EE] hover:underline break-all"
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                <span>{campaign.url}</span>
              </a>
            )}
          </div>

          <div className="flex flex-col sm:flex-row lg:flex-col xl:flex-row gap-3 shrink-0">
            {/* Opportunity & Budget Burn Radar */}
            <div
              aria-label="Opportunity and Budget Burn Radar"
              className="rounded-2xl bg-[#080D1A] border-2 border-white/10 px-4 py-3.5 min-w-[245px] space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#CBD5E1]">
                  <Gauge className="w-3.5 h-3.5 text-[#22D3EE]" />
                  <span>Opportunity Score</span>
                </span>
                <span
                  className={`px-2 py-0.5 rounded-xl border text-[11px] font-extrabold whitespace-nowrap ${tierTone}`}
                >
                  {opportunity.tier}
                </span>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-extrabold font-mono-num text-[#FAFAFA]">
                  {opportunity.score}
                  <span className="text-xs font-normal text-[#94A3B8]">/100</span>
                </span>
                <span className="text-[11px] font-mono-num text-[#CBD5E1]">
                  · {opportunity.avgViewsPerDay.toLocaleString()} views/day avg
                </span>
              </div>
              {/* Animated Opportunity Bar */}
              <div className="w-full h-2.5 rounded-full bg-[#131B31] overflow-hidden border border-white/10">
                <div
                  style={{ width: `${Math.max(8, opportunity.score)}%` }}
                  className={`h-full rounded-full bg-gradient-to-r progress-candy-bar transition-all duration-500 ${oppBarColor}`}
                />
              </div>
              <p className="text-[11px] font-mono-num text-[#94A3B8]">
                Age {opportunity.ageDays}d · Top-5 bar{' '}
                {(campaign.viewsToBeatTop5 ?? campaign.kpis?.viewsToBeat5th ?? 0).toLocaleString()} views
              </p>
            </div>

            {/* Strict Start Date Cutoff */}
            <div className="rounded-2xl bg-[#080D1A] border-2 border-white/10 px-4 py-3.5 min-w-[200px] space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#CBD5E1]">
                <Calendar className="w-3.5 h-3.5 text-[#22D3EE]" />
                <span>Start Date Cutoff</span>
              </div>
              <div className="text-lg font-extrabold font-mono-num text-[#FAFAFA]">
                {campaign.startDate || 'Not detected'}
              </div>
              <p className="text-[11px] text-[#94A3B8]">
                {campaign.startDate
                  ? 'Clips before this date are filtered out.'
                  : 'No launch date found on page.'}
              </p>
            </div>
          </div>
        </div>

        {/* Compact Payout & Budget Strip */}
        <div
          aria-label="Campaign payout and budget"
          className="grid grid-cols-1 sm:grid-cols-3 gap-3"
        >
          <div className="rounded-2xl bg-[#080D1A] border border-white/10 px-4 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-bold text-[#CBD5E1]">
              <DollarSign className="w-4 h-4 text-[#34D399] shrink-0" />
              <span>CPM Rate</span>
            </div>
            <span className="font-mono-num text-sm font-extrabold text-[#34D399]">
              {hasCpm ? `$${campaign.cpmRate!.toFixed(2)} / 1K` : 'Not stated'}
            </span>
          </div>

          <div className="rounded-2xl bg-[#080D1A] border border-white/10 px-4 py-3 space-y-1.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-bold text-[#CBD5E1]">
                <Wallet className="w-4 h-4 text-[#22D3EE] shrink-0" />
                <span>Remaining Budget</span>
              </div>
              <div className="text-right font-mono-num">
                <span className="text-sm font-extrabold text-[#FAFAFA]">
                  {hasBudget
                    ? `$${Math.round(campaign.budgetRemaining!).toLocaleString()}`
                    : 'Not stated'}
                </span>
                {hasBudget && hasBudgetPercent && (
                  <span className="ml-1.5 text-[11px] font-bold text-[#34D399]">
                    ({campaign.budgetRemainingPercent}%)
                  </span>
                )}
              </div>
            </div>
            {budgetBarPercent > 0 && (
              <div className="w-full h-2 rounded-full bg-[#131B31] overflow-hidden border border-white/10">
                <div
                  style={{ width: `${budgetBarPercent}%` }}
                  className={`h-full rounded-full bg-gradient-to-r progress-candy-bar transition-all duration-500 ${
                    budgetBarPercent < 20
                      ? 'from-[#F97316] via-[#FBBF24] to-[#F97316]'
                      : 'from-[#06B6D4] via-[#34D399] to-[#06B6D4]'
                  }`}
                />
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-[#080D1A] border border-white/10 px-4 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-bold text-[#CBD5E1]">
              <Trophy className="w-4 h-4 text-[#FBBF24] shrink-0" />
              <span>Max Payout / Clip</span>
            </div>
            <span className="font-mono-num text-sm font-extrabold text-[#FAFAFA]">
              {hasMaxPayout
                ? `$${Math.round(campaign.maxPayoutPerClip!).toLocaleString()}`
                : 'No cap'}
            </span>
          </div>
        </div>

        {/* Interactive Views-to-Earnings Slider */}
        <div
          aria-label="Views to earnings calculator"
          className="rounded-2xl bg-[#080D1A] border border-white/10 px-4 py-4 space-y-3"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-extrabold text-[#FAFAFA]">
              <Calculator className="w-4 h-4 text-[#34D399]" />
              <span>💰 Payout Estimator</span>
              {!hasCpm && (
                <span className="text-[11px] font-normal text-[#94A3B8]">
                  (CPM not listed on brief)
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2.5 font-mono-num">
              <span className="text-xs font-semibold text-[#CBD5E1]">
                {sliderViews.toLocaleString()} views
              </span>
              <span className="text-[#64748B]">→</span>
              <span className="text-lg font-extrabold text-[#34D399]">
                ${estimatedSliderPayout.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
              {isCappedByMaxPayout && (
                <span className="text-[11px] px-2.5 py-0.5 rounded-xl bg-[#FBBF24]/15 border border-[#FBBF24]/35 font-bold text-[#FBBF24]">
                  Capped at ${Math.round(campaign.maxPayoutPerClip!).toLocaleString()} max
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-[11px] font-mono-num font-bold text-[#94A3B8] shrink-0">10K</span>
            <input
              type="range"
              min={10_000}
              max={1_000_000}
              step={10_000}
              value={sliderViews}
              onChange={(e) => setSliderViews(Number(e.target.value))}
              aria-label="Projected clip views slider"
              className="w-full clipfy-slider"
            />
            <span className="text-[11px] font-mono-num font-bold text-[#94A3B8] shrink-0">1M</span>
          </div>
        </div>
      </div>

      {/* Warning if materials/session blocked */}
      {(campaign.status === 'partial' || campaign.materialsLocked) && (
        <div className="p-4 rounded-2xl bg-[#FBBF24]/12 border-2 border-[#FBBF24]/35 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs font-semibold text-[#FDE68A]">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#FBBF24]" />
            <span>
              {campaign.materialsLocked
                ? 'Some linked campaign materials require an active Content Rewards session cookie.'
                : 'Campaign rules were partially readable. Refresh your session cookie if details look incomplete.'}
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenCookieSettings}
            className="min-h-[44px] px-4 py-2 rounded-2xl btn-3d-amber text-xs font-extrabold cursor-pointer whitespace-nowrap shrink-0"
          >
            Update Session Cookie
          </button>
        </div>
      )}

      {/* 1-Click Ready-to-Post Compliance Kit + Pre-Post Checklist */}
      <div
        aria-label="Ready-to-Post Compliance Kit"
        className="rounded-2xl bg-[#080D1A] border border-white/10 p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#22D3EE]" />
              <h3 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-[#FAFAFA]">
                ✨ Ready-to-Post Compliance Kit
              </h3>
            </div>
            <p className="text-xs text-[#94A3B8]">
              1-click caption assembled with mandatory tags, phrases, and @mentions.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Select platform for Ready-to-Post Kit"
            className="inline-flex rounded-2xl bg-[#131B31] border border-white/10 p-1 gap-1 self-start sm:self-auto"
          >
            {KIT_PLATFORMS.map((plat) => {
              const active = kitPlatform === plat;
              return (
                <button
                  key={plat}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setKitPlatform(plat)}
                  className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer transition-all duration-150 ${
                    active
                      ? 'bg-[#22D3EE] text-[#0B1020]'
                      : 'text-[#CBD5E1] hover:text-[#FAFAFA]'
                  }`}
                >
                  {plat}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Caption & Bio Link */}
          <div className="rounded-2xl bg-[#131B31] border border-white/10 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#CBD5E1]">
                {kitPlatform} Caption
              </span>
              <div className="flex items-center gap-2">
                {readyToPostKit.bioUrl && (
                  <button
                    type="button"
                    onClick={() => copyValue('kit-bio', readyToPostKit.bioUrl)}
                    className="relative min-h-[38px] px-3 py-1.5 rounded-xl btn-3d-surface text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <CelebrationBurst active={burstId === 'kit-bio'} />
                    {copiedId === 'kit-bio' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#34D399]" />
                        <span className="text-[#34D399]">Copied! 🎉</span>
                      </>
                    ) : (
                      <>
                        <Link2 className="w-3.5 h-3.5 text-[#22D3EE]" />
                        <span>Copy Bio Link</span>
                      </>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => copyValue('kit-caption', readyToPostKit.caption)}
                  className={`relative min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                    copiedId === 'kit-caption' ? 'btn-3d-emerald' : 'btn-3d-cyan'
                  }`}
                >
                  <CelebrationBurst active={burstId === 'kit-caption'} />
                  {copiedId === 'kit-caption' ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Copied! 🎉</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Caption</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <pre className="whitespace-pre-wrap break-words rounded-xl bg-[#080D1A] border border-white/10 p-3 text-xs font-mono-num text-[#FAFAFA] leading-relaxed">
              {readyToPostKit.caption}
            </pre>

            {readyToPostKit.missingNotes.length > 0 && (
              <ul className="space-y-1 text-[11px] font-semibold text-[#FBBF24]">
                {readyToPostKit.missingNotes.map((note, idx) => (
                  <li key={idx}>· {note}</li>
                ))}
              </ul>
            )}
          </div>

          {/* Persistent Pre-Post Checklist */}
          <div className="relative rounded-2xl bg-[#131B31] border border-white/10 p-4 space-y-3">
            <CelebrationBurst active={checklistCompleteBurst} />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#CBD5E1]">
                ✅ Pre-Post Checklist
              </span>
              <span
                className={`text-xs font-mono-num font-extrabold ${
                  allChecklistDone ? 'text-[#34D399]' : 'text-[#22D3EE]'
                }`}
              >
                {allChecklistDone
                  ? `${completedChecklistCount}/${checklistItems.length} All Set! 🎉`
                  : `${completedChecklistCount}/${checklistItems.length} checked`}
              </span>
            </div>

            <div className="space-y-2">
              {checklistItems.map((item) => {
                const checked = Boolean(checklistState[item.id]);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => toggleChecklistItem(item.id)}
                    aria-pressed={checked}
                    className={`w-full min-h-[44px] px-3 py-2 rounded-xl border-2 text-left text-xs font-semibold flex items-start gap-2.5 cursor-pointer transition-all duration-150 ${
                      checked
                        ? 'bg-[#34D399]/12 border-[#34D399]/40 text-[#FAFAFA]'
                        : 'bg-[#080D1A] border-white/10 text-[#CBD5E1] hover:border-white/25 hover:text-[#FAFAFA]'
                    }`}
                  >
                    {checked ? (
                      <CheckSquare className="w-4 h-4 text-[#34D399] shrink-0 mt-0.5" />
                    ) : (
                      <Square className="w-4 h-4 text-[#64748B] shrink-0 mt-0.5" />
                    )}
                    <span className={checked ? 'line-through text-[#94A3B8]' : ''}>
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Source Footage & Assets Bar */}
      <div
        aria-label="Source Footage and Assets"
        className="rounded-2xl bg-[#080D1A] border border-white/10 p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FolderOpen className="w-4 h-4 text-[#22D3EE]" />
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#FAFAFA]">
              🎬 Source Footage &amp; Assets
            </h3>
            <span className="font-mono-num text-xs font-bold text-[#94A3B8]">
              ({sourceFootageAssets.length})
            </span>
          </div>
          <span className="text-[11px] text-[#94A3B8]">
            Google Drive, Dropbox, MEGA &amp; YouTube raw links
          </span>
        </div>

        {sourceFootageAssets.length === 0 ? (
          <p className="text-xs text-[#94A3B8]">
            No raw footage folders or YouTube source links detected on this campaign page or linked docs.
          </p>
        ) : (
          <div className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-[#131B31]/80 overflow-hidden">
            {sourceFootageAssets.map((asset) => {
              const provider = getAssetProviderName(asset.url);
              const copyKey = `asset-${asset.id}`;
              return (
                <div
                  key={asset.id}
                  className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-white/[0.03] transition-colors duration-150"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-extrabold text-[#22D3EE]">
                        {provider}
                      </span>
                      <span className="text-[#64748B]">·</span>
                      <span className="font-bold text-[#FAFAFA]">
                        {asset.label}
                      </span>
                      <span className="text-[11px] text-[#94A3B8]">
                        · {asset.source}
                      </span>
                    </div>
                    <p className="text-[11px] font-mono-num text-[#CBD5E1] truncate">
                      {asset.url}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => copyValue(copyKey, asset.url)}
                      className="relative min-h-[42px] px-3 py-1.5 rounded-xl btn-3d-surface text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <CelebrationBurst active={burstId === copyKey} />
                      {copiedId === copyKey ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#34D399]" />
                          <span className="text-[#34D399]">Copied! 🎉</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-[#CBD5E1]" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>

                    <a
                      href={asset.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[42px] px-3.5 py-1.5 rounded-xl btn-3d-cyan text-xs font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <span>Open</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Search & Compliance Signals Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* 1. Mandatory Hashtags */}
        <div className="rounded-2xl bg-[#080D1A] border border-white/10 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#FAFAFA]">
              <Hash className="w-3.5 h-3.5 text-[#22D3EE]" />
              <span>Mandatory Hashtags</span>
            </div>
            {rules.mandatoryHashtags.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  copyValue('all-tags', rules.mandatoryHashtags.join(' '))
                }
                className="relative text-xs font-bold text-[#22D3EE] hover:underline flex items-center gap-1 cursor-pointer"
              >
                <CelebrationBurst active={burstId === 'all-tags'} />
                {copiedId === 'all-tags' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#34D399]" />
                    <span className="text-[#34D399]">Copied! 🎉</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy all</span>
                  </>
                )}
              </button>
            )}
          </div>

          {rules.mandatoryHashtags.length === 0 ? (
            <p className="text-xs text-[#94A3B8]">
              No mandatory hashtags extracted.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {rules.mandatoryHashtags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => copyValue(`tag-${tag}`, tag)}
                  className="relative px-3 py-1.5 rounded-xl bg-[#131B31] hover:bg-[#192340] border border-white/15 hover:border-[#22D3EE]/45 text-xs font-mono-num font-bold text-[#FAFAFA] cursor-pointer transition-all duration-150 hover:scale-[1.03]"
                  title="Click to copy hashtag"
                >
                  {copiedId === `tag-${tag}` ? `${tag} ✓` : tag}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 2. Required Title / Caption Keywords */}
        <div className="rounded-2xl bg-[#080D1A] border border-white/10 p-4 space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#FAFAFA]">
            <ListChecks className="w-3.5 h-3.5 text-[#22D3EE]" />
            <span>Required Caption Phrases</span>
          </div>

          {rules.requiredPhrases.length === 0 ? (
            <p className="text-xs text-[#94A3B8]">
              No exact required caption phrases extracted.
            </p>
          ) : (
            <ul className="space-y-2">
              {rules.requiredPhrases.map((phrase, idx) => (
                <li
                  key={`${phrase.text}-${idx}`}
                  className="flex items-start justify-between gap-2 text-xs text-[#FAFAFA] bg-[#131B31] border border-white/10 rounded-xl px-3 py-2.5"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="break-words font-semibold">&ldquo;{phrase.text}&rdquo;</div>
                    <div className="text-[11px] text-[#94A3B8]">
                      {phrase.source}
                      {phrase.appliesWhenKeywords?.length
                        ? ` · Only for ${phrase.appliesWhenKeywords.join(', ')}`
                        : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyValue(`phrase-${idx}`, phrase.text)}
                    aria-label="Copy required phrase"
                    className="relative p-1.5 text-[#94A3B8] hover:text-[#FAFAFA] shrink-0 cursor-pointer"
                  >
                    <CelebrationBurst active={burstId === `phrase-${idx}`} />
                    {copiedId === `phrase-${idx}` ? (
                      <Check className="w-3.5 h-3.5 text-[#34D399]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* 3. Required Mentions, Channels & Bio Links */}
        <div className="rounded-2xl bg-[#080D1A] border border-white/10 p-4 space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#FAFAFA]">
            <AtSign className="w-3.5 h-3.5 text-[#22D3EE]" />
            <span>Account Mentions &amp; Bio Links</span>
          </div>

          {allHandles.length === 0 && rules.requiredBioUrls.length === 0 ? (
            <p className="text-xs text-[#94A3B8]">
              No required @handles or bio links extracted.
            </p>
          ) : (
            <div className="space-y-2.5">
              {allHandles.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {allHandles.map((handle) => (
                    <span
                      key={handle}
                      className="px-2.5 py-1 rounded-xl bg-[#131B31] border border-white/10 text-xs font-mono-num font-bold text-[#FAFAFA]"
                    >
                      {handle}
                    </span>
                  ))}
                </div>
              )}

              {rules.requiredBioUrls.map((bio, idx) => (
                <a
                  key={`${bio.url}-${idx}`}
                  href={bio.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1.5 text-xs font-semibold text-[#22D3EE] hover:underline break-all"
                >
                  <Link2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{bio.url}</span>
                </a>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Verbatim Rules & Prohibited Content */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl bg-[#080D1A] border border-white/10 p-4 space-y-3">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#CBD5E1]">
            📝 Extracted Rules ({extractedRequirementRules.length})
          </h3>

          {extractedRequirementRules.length === 0 ? (
            <p className="text-xs text-[#94A3B8]">
              No explicit bullet rules extracted from this campaign page or linked docs.
            </p>
          ) : (
            <ul className="space-y-2 text-xs text-[#FAFAFA]">
              {extractedRequirementRules.map((rule, idx) => (
                <li
                  key={`${rule.text}-${idx}`}
                  className="py-2 border-b border-white/10 last:border-b-0 leading-relaxed break-words"
                >
                  {rule.text}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-2xl bg-[#080D1A] border border-white/10 p-4 space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#FDA4AF]">
            <Ban className="w-3.5 h-3.5 text-[#F43F5E]" />
            <span>Prohibited / Watch Out ({prohibitedRules.length})</span>
          </div>

          {prohibitedRules.length === 0 && !rules.aiBanned ? (
            <p className="text-xs text-[#94A3B8]">
              No explicit prohibitions extracted.
            </p>
          ) : (
            <ul className="space-y-2 text-xs text-[#FAFAFA]">
              {rules.aiBanned && rules.aiBanReasons.length === 0 && (
                <li className="py-2 text-[#FBBF24] font-bold">
                  Original creator footage required (AI-generated video prohibited).
                </li>
              )}
              {prohibitedRules.map((rule, idx) => (
                <li
                  key={`${rule.text}-${idx}`}
                  className="py-2 border-b border-white/10 last:border-b-0 leading-relaxed break-words"
                >
                  {rule.text}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Linked External Docs (Google Docs / Notion) */}
      {docMaterials.length > 0 && (
        <div className="rounded-2xl bg-[#080D1A] border border-white/10 p-4 space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#FAFAFA]">
            <FileText className="w-3.5 h-3.5 text-[#22D3EE]" />
            <span>Linked Rule Docs ({docMaterials.length})</span>
          </div>
          <div className="divide-y divide-white/10">
            {docMaterials.map((doc) => (
              <div
                key={doc.id}
                className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <a
                  href={doc.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#22D3EE] hover:underline font-semibold inline-flex items-center gap-1.5 break-all"
                >
                  <ExternalLink className="w-3 h-3 shrink-0" />
                  <span>{doc.label}</span>
                  <span className="text-[#94A3B8] font-normal truncate max-w-md">
                    ({doc.url})
                  </span>
                </a>
                <span
                  className={`text-[11px] font-mono-num font-bold shrink-0 ${
                    doc.docReadStatus === 'read'
                      ? 'text-[#34D399]'
                      : 'text-[#FBBF24]'
                  }`}
                >
                  {doc.docReadStatus === 'read'
                    ? `Read · ${(doc.docCharCount || 0).toLocaleString()} chars`
                    : 'Private / Blocked'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
