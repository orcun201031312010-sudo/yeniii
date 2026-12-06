import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Bell,
  BellRing,
  BookmarkCheck,
  Calendar,
  Check,
  CheckSquare,
  Copy,
  DollarSign,
  ExternalLink,
  FileText,
  Film,
  Fingerprint,
  Flame,
  FolderOpen,
  Gauge,
  Link2,
  ListChecks,
  Loader2,
  Lock,
  ScanSearch,
  Search,
  Share2,
  Sparkles,
  Square,
  Target,
  Trophy,
  Video,
  Wallet,
  Wand2,
  Zap,
} from 'lucide-react';
import type {
  Campaign,
  CandidateVideo,
  ClipperDNA,
  FolderInspectResult,
  RuleEntry,
} from '../../shared/types';
import {
  buildReadyToPostCaption,
  computeBudgetBurnVelocity,
  computeCampaignChannelFit,
  computeEnhancedOpportunityScore,
  computeVideoViewsPerDay,
  dedupeNormalizedHandles,
  findSourceFootageAssets,
  getAllowedUiPlatforms,
  inferRecurringHashtagsFromClips,
  isStandaloneSourceLabelNoise,
  normalizeAllowedPlatforms,
  sanitizeComplianceKitHashtags,
  sanitizeComplianceKitMentions,
  selectPrimaryRequiredBioUrl,
  stripTrailingSourceLabel,
} from '../../shared/engine';
import { api } from '../lib/api';
import { buildDiscordRulesSummary } from '../lib/growthPack';
import { CelebrationBurst } from './ui/CelebrationBurst';
import {
  AnimatedNumber,
  InteractiveAreaChart,
  RadialScoreRing,
  TiltSpotlightCard,
  type AreaChartPoint,
} from './MotionPrimitives';
import { playCopyTick } from '../utils/studioSound';

interface CampaignRulesPanelProps {
  campaign: Campaign;
  clipperDna?: ClipperDNA | null;
  onOpenCookieSettings: () => void;
  onOpenChannels?: () => void;
  onGenerateViralHooks?: () => void;
  onXRayTopClip?: (video: CandidateVideo) => void;
  isWatched?: boolean;
  onToggleWatch?: () => void;
  watchingBusy?: boolean;
  isPro?: boolean;
  onOpenUpgrade?: () => void;
  customCaptionOverride?: string;
  onClearCustomCaptionOverride?: () => void;
  highlightStudioAnchor?: boolean;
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

function isInspectableFolderUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    return host === 'drive.google.com' || host === 'dropbox.com';
  } catch {
    return false;
  }
}

export function CampaignRulesPanel({
  campaign,
  clipperDna,
  onOpenCookieSettings,
  onOpenChannels,
  onGenerateViralHooks,
  onXRayTopClip,
  isWatched = false,
  onToggleWatch,
  watchingBusy = false,
  isPro = false,
  onOpenUpgrade,
  customCaptionOverride,
  onClearCustomCaptionOverride,
  highlightStudioAnchor = false,
}: CampaignRulesPanelProps) {
  const channelFit = useMemo(
    () => (clipperDna ? computeCampaignChannelFit(clipperDna, campaign) : null),
    [clipperDna, campaign]
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [burstId, setBurstId] = useState<string | null>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [sharingBrief, setSharingBrief] = useState(false);
  const [shareBarOpen, setShareBarOpen] = useState(false);

  const allowedPlatforms = useMemo(
    () => normalizeAllowedPlatforms(campaign.allowedPlatforms),
    [campaign.allowedPlatforms]
  );
  const allowedUiPlatforms = useMemo<KitPlatform[]>(
    () => getAllowedUiPlatforms(allowedPlatforms),
    [allowedPlatforms]
  );

  const [kitPlatform, setKitPlatform] = useState<KitPlatform>(
    () => allowedUiPlatforms[0] || 'TikTok'
  );
  const [checklistState, setChecklistState] = useState<Record<string, boolean>>({});
  const [checklistCompleteBurst, setChecklistCompleteBurst] = useState(false);
  const prevAllCheckedRef = useRef(false);

  useEffect(() => {
    if (!allowedUiPlatforms.includes(kitPlatform)) {
      setKitPlatform(allowedUiPlatforms[0] || 'TikTok');
    }
  }, [campaign.id, allowedUiPlatforms, kitPlatform]);

  // Raw Folder Inspector state
  const [folderUrlInput, setFolderUrlInput] = useState('');
  const [inspectingUrl, setInspectingUrl] = useState<string | null>(null);
  const [inspectResult, setInspectResult] = useState<FolderInspectResult | null>(null);
  const [inspectError, setInspectError] = useState<string | null>(null);

  const checklistStorageKey = `clipfy_checklist_${campaign.id}`;

  useEffect(() => {
    setShareUrl(null);
    setSharingBrief(false);
    setShareBarOpen(false);
  }, [campaign.id]);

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
  const allHandles = sanitizeComplianceKitMentions(
    dedupeNormalizedHandles([
      ...(campaign.searchStrategy?.complianceKitMentions || []),
      ...(rules.requiredHandles || []),
      ...accountMaterials
        .map((m) => {
          const match = m.url.match(/@[A-Za-z0-9._-]+/);
          return match ? match[0] : '';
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

  const cpmRate = hasCpm ? Number(campaign.cpmRate) : 0;
  const maxPayout = hasMaxPayout ? Number(campaign.maxPayoutPerClip) : 0;
  const top5BarViews = Math.max(
    0,
    Math.round(Number(campaign.viewsToBeatTop5 ?? campaign.kpis?.viewsToBeat5th ?? 0))
  );
  const proBreakEvenViews = hasCpm ? Math.ceil((9 / cpmRate) * 1000) : null;
  const top5EntryPayout =
    hasCpm && top5BarViews > 0 ? Number(((top5BarViews / 1000) * cpmRate).toFixed(2)) : null;
  const maxCapTargetViews =
    hasCpm && hasMaxPayout ? Math.round((maxPayout / cpmRate) * 1000) : null;

  const combinedRuleCorpus = [
    campaign.summary || '',
    ...rules.aiBanReasons,
    ...extractedRequirementRules.map((r) => r.text),
    ...prohibitedRules.map((r) => r.text),
    ...rules.requiredPhrases.map((r) => r.text),
  ]
    .join('\n')
    .toLowerCase();

  const isOriginalCutsOnly =
    Boolean(rules.aiBanned) ||
    (rules.aiBanReasons && rules.aiBanReasons.length > 0) ||
    /\b(no\s+(?:generative\s+)?ai|original\s+(?:creator\s+)?footage|no\s+deepfakes?|ai[\s-]generated\s+(?:videos?|clips?|avatars?)\s+(?:are\s+)?(?:prohibited|not\s+allowed|banned))\b/i.test(
      combinedRuleCorpus
    );

  const isBioUrlRequired =
    (rules.requiredBioUrls && rules.requiredBioUrls.length > 0) ||
    Boolean(rules.bioRule?.requiredBioUrl) ||
    /\b(bio\s+url|bio\s+link|link\s+in\s+bio|profile\s+link)\b/i.test(
      combinedRuleCorpus
    );

  const hasRawFolderLinked =
    (campaign.materials || []).some((m) => isInspectableFolderUrl(m.url)) ||
    sourceFootageAssets.some((a) => /drive\.google\.com|dropbox\.com/i.test(a.url));

  const topHighestViewedClip = useMemo(() => {
    const qualifying = topOrAllVideos.filter((v) => v.verificationTier !== 'rejected');
    const pool = qualifying.length > 0 ? qualifying : topOrAllVideos;
    if (pool.length === 0) return null;
    return [...pool].sort((a, b) => (b.views || 0) - (a.views || 0))[0] || null;
  }, [topOrAllVideos]);

  const effectiveHashtags = useMemo(() => {
    const rawTags =
      campaign.adminOverrideHashtags && campaign.adminOverrideHashtags.length > 0
        ? campaign.adminOverrideHashtags
        : campaign.searchStrategy?.complianceKitHashtags &&
          campaign.searchStrategy.complianceKitHashtags.length > 0
        ? campaign.searchStrategy.complianceKitHashtags
        : rules.mandatoryHashtags || [];
    return sanitizeComplianceKitHashtags(rawTags);
  }, [
    campaign.adminOverrideHashtags,
    campaign.searchStrategy?.complianceKitHashtags,
    rules.mandatoryHashtags,
  ]);

  const readyToPostKit = useMemo(() => {
    const base = buildReadyToPostCaption(campaign, kitPlatform);
    const trimmedOverride = (customCaptionOverride || '').trim();
    if (!trimmedOverride) return base;
    const missingHandles = allHandles.filter(
      (h) => !trimmedOverride.toLowerCase().includes(h.toLowerCase())
    );
    const missingTags = effectiveHashtags.filter(
      (t) => !trimmedOverride.toLowerCase().includes(t.toLowerCase())
    );
    const tail = [...missingHandles, ...missingTags].join(' ').trim();
    return {
      ...base,
      caption: tail ? `${trimmedOverride}\n${tail}` : trimmedOverride,
    };
  }, [campaign, kitPlatform, customCaptionOverride, allHandles, effectiveHashtags]);

  const checklistItems = useMemo(() => {
    const items: { id: string; label: string }[] = [];
    if (effectiveHashtags.length > 0) {
      items.push({
        id: 'hashtags',
        label: `Include mandatory hashtags (${effectiveHashtags.slice(0, 3).join(' ')})`,
      });
    }
    if (rules.requiredPhrases.length > 0) {
      items.push({
        id: 'phrases',
        label: 'Include required exact caption phrase(s)',
      });
    }
    if (rules.bioRule?.requiredBioText) {
      items.push({
        id: 'bio_text',
        label: `Set profile bio text: "${rules.bioRule.requiredBioText}"`,
      });
    }
    if (rules.requiredBioUrls.length > 0 || rules.bioRule?.requiredBioUrl) {
      items.push({
        id: 'biolink',
        label: `Set profile bio link (${rules.bioRule?.requiredBioUrl || rules.requiredBioUrls[0].url})`,
      });
    }
    if (rules.pinnedCommentRule) {
      items.push({
        id: 'pinned_comment',
        label: `Pin comment: ${rules.pinnedCommentRule}`,
      });
    }
    if (rules.groupLinks && rules.groupLinks.length > 0) {
      items.push({
        id: 'group_links',
        label: `Join required group: ${rules.groupLinks[0]}`,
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
      label: 'Verify clip pacing, watermark-free export, and audio levels',
    });
    return items;
  }, [rules, allHandles, effectiveHashtags]);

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

  function buildShareBriefText(): string {
    const cpmText = hasCpm
      ? `$${cpmRate.toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })} / 1K views`
      : 'Not stated';
    const cutoffText = campaign.startDate || 'Not stated';
    const mentionsText = allHandles.length > 0 ? allHandles.join(' ') : 'None';
    const hashtagsText =
      effectiveHashtags.length > 0
        ? effectiveHashtags.join(' ')
        : 'None';
    const bioLinksText =
      rules.requiredBioUrls.length > 0
        ? rules.requiredBioUrls.map((b) => b.url).join(', ')
        : 'None required';

    const dealbreakers: string[] = [
      isOriginalCutsOnly
        ? 'Original Cuts Only (AI-generated footage prohibited)'
        : 'AI / Repost footage allowed unless prohibited below',
      ...rules.requiredPhrases.map((p) => `Required caption phrase: "${p.text}"`),
      ...prohibitedRules.map((r) => `Avoid: ${r.text}`),
    ];

    return [
      `Campaign: ${campaign.title}`,
      `CPM Rate: ${cpmText}`,
      `Cutoff Date: ${cutoffText}`,
      `Mandatory @mentions: ${mentionsText}`,
      `Mandatory #hashtags: ${hashtagsText}`,
      `Bio Link: ${bioLinksText}`,
      'Dealbreakers:',
      ...dealbreakers.map((d) => `- ${d}`),
    ].join('\n');
  }

  function copyValue(id: string, text: string) {
    navigator.clipboard?.writeText(text).catch(() => {});
    playCopyTick();
    setCopiedId(id);
    setBurstId(id);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 2200);
    window.setTimeout(() => {
      setBurstId((prev) => (prev === id ? null : prev));
    }, 800);
  }

  async function ensurePublicBriefUrl(): Promise<string | null> {
    if (shareUrl) return shareUrl;
    setSharingBrief(true);
    try {
      const res = await api.createCampaignSnapshot(campaign.id);
      const liveUrl = `${window.location.origin}/?brief=${res.token}`;
      setShareUrl(liveUrl);
      return liveUrl;
    } catch {
      return null;
    } finally {
      setSharingBrief(false);
    }
  }

  async function handleShareBrief() {
    setShareBarOpen(true);
    const liveUrl = await ensurePublicBriefUrl();
    if (liveUrl) {
      copyValue('share-brief-url', liveUrl);
    } else {
      copyValue('share-brief', buildShareBriefText());
    }
  }

  async function handleCopyPublicBriefUrl() {
    const liveUrl = shareUrl || (await ensurePublicBriefUrl());
    if (liveUrl) {
      copyValue('share-brief-url', liveUrl);
    }
  }

  async function handleCopyDiscordRulesSummary() {
    const liveUrl = shareUrl || (await ensurePublicBriefUrl());
    const primaryBioUrl =
      selectPrimaryRequiredBioUrl(rules.requiredBioUrls) ||
      rules.requiredBioUrls?.[0]?.url ||
      null;
    const markdown = buildDiscordRulesSummary({
      title: campaign.title,
      cpmRate: campaign.cpmRate,
      cutoffDate: campaign.startDate || null,
      requiredBioUrl: primaryBioUrl,
      requiredMentions: allHandles,
      mandatoryHashtags: effectiveHashtags,
      publicBriefUrl: liveUrl,
    });
    copyValue('share-discord-summary', markdown);
  }

  async function handleInspectFolder(targetUrl: string, forceRefresh = false) {
    const cleaned = targetUrl.trim();
    if (!cleaned) {
      setInspectError('Enter a public Google Drive or Dropbox folder URL to inspect.');
      return;
    }
    setFolderUrlInput(cleaned);
    setInspectingUrl(cleaned);
    setInspectError(null);
    try {
      const res = await api.inspectFolder({
        folderUrl: cleaned,
        campaignId: campaign.id,
        forceRefresh,
      });
      setInspectResult(res.result);
    } catch (err) {
      setInspectError(
        err instanceof Error
          ? err.message
          : 'Unable to inspect folder URL. Verify it is a public Google Drive or Dropbox link.'
      );
    } finally {
      setInspectingUrl(null);
    }
  }

  const tierTone =
    opportunity.tier === 'High Opportunity'
      ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
      : opportunity.tier === 'Low Budget'
      ? 'bg-amber-500/10 border-amber-500/20 text-amber-400'
      : 'bg-indigo-500/10 border-indigo-500/20 text-indigo-300';

  const oppBarColor =
    opportunity.tier === 'High Opportunity'
      ? 'bg-emerald-400'
      : opportunity.tier === 'Low Budget'
      ? 'bg-amber-400'
      : 'bg-indigo-400';

  const budgetBarPercent = hasBudgetPercent
    ? Math.max(4, Math.min(100, Math.round(campaign.budgetRemainingPercent!)))
    : hasBudget
    ? 65
    : 0;

  const budgetBurnMetrics = useMemo(() => {
    const topList = topOrAllVideos.slice(0, 5);
    const totalTop5Daily = topList.reduce(
      (sum, v) => sum + computeVideoViewsPerDay(v),
      0
    );
    const burn =
      campaign.budgetBurn ??
      computeBudgetBurnVelocity({
        remainingBudget: campaign.budgetRemaining,
        budgetPercent: campaign.budgetRemainingPercent,
        cpmRate: campaign.cpmRate,
        totalTop5ViewsPerDay: totalTop5Daily,
      });
    return { burn, totalTop5Daily };
  }, [
    topOrAllVideos,
    campaign.budgetBurn,
    campaign.budgetRemaining,
    campaign.budgetRemainingPercent,
    campaign.cpmRate,
  ]);

  const sevenDayVelocityData = useMemo<AreaChartPoint[]>(() => {
    const now = Date.now();
    const qualifying = topOrAllVideos.filter((v) => v.verificationTier !== 'rejected');
    const pool = (qualifying.length > 0 ? qualifying : topOrAllVideos).slice(0, 5);
    const baseDaily =
      budgetBurnMetrics.totalTop5Daily > 0
        ? budgetBurnMetrics.totalTop5Daily
        : Math.max(0, opportunity.avgViewsPerDay);
    const weights = [0.76, 0.84, 0.89, 0.96, 1.05, 1.14, 1.24];

    const points: AreaChartPoint[] = [];
    for (let i = 0; i < 7; i++) {
      const daysAgo = 6 - i;
      const dayTs = now - daysAgo * 86_400_000;
      const dayLabel = new Date(dayTs).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
      });

      let dayViews = 0;
      if (pool.length > 0) {
        for (const v of pool) {
          const pubTs = v.publishedAt ? Date.parse(v.publishedAt) : NaN;
          const isPublishedByDay =
            !Number.isFinite(pubTs) || pubTs <= dayTs + 86_400_000;
          if (isPublishedByDay) {
            dayViews += computeVideoViewsPerDay(v) * weights[i];
          }
        }
        if (dayViews === 0 && baseDaily > 0) {
          dayViews = baseDaily * weights[i] * 0.45;
        }
      } else if (baseDaily > 0) {
        dayViews = baseDaily * weights[i];
      }

      const roundedViews = Math.max(0, Math.round(dayViews));
      const estBurnUsd = hasCpm ? (roundedViews / 1000) * cpmRate : 0;
      points.push({
        label: dayLabel,
        value: roundedViews,
        secondaryLabel: hasCpm
          ? `~$${estBurnUsd.toLocaleString('en-US', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })} daily burn`
          : `${pool.length} tracked top clips`,
      });
    }
    return points;
  }, [
    topOrAllVideos,
    budgetBurnMetrics.totalTop5Daily,
    opportunity.avgViewsPerDay,
    hasCpm,
    cpmRate,
  ]);

  return (
    <section
      aria-labelledby="campaign-rules-heading"
      className="relative overflow-hidden rounded-xl studio-card p-5 sm:p-6 space-y-6"
    >
      {/* Ambient 3D Perspective Grid Backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[340px] overflow-hidden"
      >
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_65%_55%_at_50%_-5%,rgba(16,185,129,0.14),transparent_72%)]" />
        <div className="studio-perspective-grid absolute -inset-x-[12%] -top-10 h-[300px] opacity-75" />
        <div className="absolute inset-0 bg-gradient-to-b from-transparent via-[#111113]/45 to-[#111113]" />
      </div>

      {/* Header: Title, URL, Opportunity Radar, Start Date Cutoff + Payout Strip */}
      <div className="relative z-10 space-y-5 pb-5 border-b border-zinc-800/80">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-indigo-400">
                <FileText className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>Campaign Brief &amp; Payouts</span>
              </span>
              {campaign.servedFromCache && (
                <span className="text-[11px] text-zinc-500">
                  &middot; Served from 6h shared cache
                </span>
              )}
              {campaign.adminBudgetStatus && (
                <span className="px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/20 text-[11px] font-medium text-amber-400">
                  {campaign.adminBudgetStatus}
                </span>
              )}
            </div>

            <div
              aria-label="Allowed Platforms"
              className="flex flex-wrap items-center gap-1.5 pt-0.5"
            >
              <span className="text-[11px] font-medium text-zinc-400 mr-0.5">
                Allowed Platforms:
              </span>
              {allowedUiPlatforms.map((plat) => (
                <span
                  key={plat}
                  className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-[11px] font-medium text-emerald-300"
                >
                  {plat}
                </span>
              ))}
              {allowedUiPlatforms.length < KIT_PLATFORMS.length && (
                <span className="text-[11px] text-zinc-500 ml-1">
                  Platform-scoped scraping active
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <h2
                id="campaign-rules-heading"
                className="text-xl sm:text-2xl font-semibold text-zinc-50 tracking-tight break-words"
              >
                {campaign.title}
              </h2>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {onToggleWatch && (
                  <button
                    type="button"
                    disabled={watchingBusy}
                    onClick={onToggleWatch}
                    aria-pressed={isWatched}
                    title="Get notified when remaining budget drops below 25%"
                    className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 shrink-0 ${
                      isWatched
                        ? 'bg-amber-500/10 border border-amber-500/25 text-amber-400 hover:bg-amber-500/15'
                        : 'bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-zinc-200'
                    }`}
                  >
                    {isWatched ? (
                      <BellRing className="w-3.5 h-3.5" strokeWidth={1.75} />
                    ) : (
                      <Bell className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                    )}
                    <span>{isWatched ? 'Watching' : 'Watch Campaign'}</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={sharingBrief}
                  onClick={() => void handleShareBrief()}
                  aria-expanded={shareBarOpen || Boolean(shareUrl)}
                  title="Generate live read-only brief link and Discord rules summary"
                  className={`relative rounded-lg px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors disabled:opacity-60 ${
                    copiedId === 'share-brief-url' || copiedId === 'share-discord-summary'
                      ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-400'
                      : 'bg-[#18181B] border border-zinc-700 hover:border-zinc-500 text-zinc-200'
                  }`}
                >
                  <CelebrationBurst
                    active={burstId === 'share-brief-url' || burstId === 'share-discord-summary'}
                  />
                  {sharingBrief ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" strokeWidth={1.75} />
                      <span>Creating Link...</span>
                    </>
                  ) : (
                    <>
                      <Share2 className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                      <span>Share Brief</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {campaign.summary && (
              <p className="text-xs sm:text-sm text-zinc-400 max-w-3xl leading-relaxed">
                {campaign.summary}
              </p>
            )}

            {campaign.adminPinnedNote && (
              <div className="rounded-lg bg-indigo-500/10 border border-indigo-500/20 px-3.5 py-2.5 text-xs text-zinc-200 flex items-start gap-2">
                <BookmarkCheck className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" strokeWidth={1.75} />
                <div>
                  <span className="font-medium text-indigo-300">Moderator Tip: </span>
                  {campaign.adminPinnedNote}
                </div>
              </div>
            )}

            {campaign.url && (
              <a
                href={campaign.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-code text-zinc-400 hover:text-zinc-200 transition-colors break-all"
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                <span>{campaign.url}</span>
              </a>
            )}
          </div>

          <div className="flex flex-col sm:flex-row lg:flex-col xl:flex-row gap-3 shrink-0">
            {/* Opportunity Score Card */}
            <TiltSpotlightCard
              aria-label="Opportunity and Budget Burn Radar"
              tone={
                opportunity.tier === 'High Opportunity'
                  ? 'emerald'
                  : opportunity.tier === 'Low Budget'
                  ? 'amber'
                  : 'indigo'
              }
              className="rounded-lg bg-[#09090B]/95 border border-zinc-800/80 px-4 py-3.5 min-w-[255px]"
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
                    <Gauge className="w-3.5 h-3.5 text-indigo-400" strokeWidth={1.75} />
                    <span>Opportunity Score</span>
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md border text-[11px] font-medium whitespace-nowrap ${tierTone}`}
                  >
                    {opportunity.tier}
                  </span>
                </div>

                <div className="flex items-center gap-3.5">
                  <RadialScoreRing
                    score={opportunity.score}
                    max={100}
                    size={58}
                    strokeWidth={5}
                    valueClassName="text-sm font-semibold"
                  />
                  <div className="min-w-0 space-y-1">
                    <div className="text-xs font-medium text-zinc-200">
                      <AnimatedNumber
                        value={opportunity.avgViewsPerDay}
                        suffix=" views/day"
                        className="text-zinc-100 font-semibold"
                      />
                    </div>
                    <div className="text-[11px] font-mono-num text-zinc-400">
                      Age {opportunity.ageDays}d &middot; Bar{' '}
                      <AnimatedNumber
                        value={Number(
                          campaign.viewsToBeatTop5 ??
                            campaign.kpis?.viewsToBeat5th ??
                            0
                        )}
                        compact
                        className="text-zinc-300"
                      />
                    </div>
                  </div>
                </div>

                <div className="w-full h-1 rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    style={{ width: `${Math.max(8, opportunity.score)}%` }}
                    className={`h-full rounded-full transition-all duration-500 ${oppBarColor}`}
                  />
                </div>
              </div>
            </TiltSpotlightCard>

            {/* Channel Fit Score Card */}
            <TiltSpotlightCard
              aria-label="Personal Channel Fit Score"
              tone={
                channelFit
                  ? channelFit.score >= 80
                    ? 'emerald'
                    : channelFit.score >= 65
                    ? 'indigo'
                    : 'amber'
                  : 'neutral'
              }
              className="rounded-lg bg-[#09090B]/95 border border-zinc-800/80 px-4 py-3.5 min-w-[245px] max-w-[290px]"
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
                    <Fingerprint className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                    <span>Channel Fit Score</span>
                  </span>
                  {channelFit ? (
                    <span
                      className={`px-2 py-0.5 rounded-md border text-[11px] font-medium whitespace-nowrap ${
                        channelFit.tier === 'High Fit'
                          ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-400'
                          : channelFit.tier === 'Solid Fit'
                          ? 'bg-indigo-500/10 border-indigo-500/25 text-indigo-300'
                          : 'bg-amber-500/10 border-amber-500/25 text-amber-400'
                      }`}
                    >
                      {channelFit.tier}
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-md border border-zinc-800 bg-zinc-900 text-[10px] font-medium text-zinc-400">
                      Uncalibrated
                    </span>
                  )}
                </div>

                {channelFit ? (
                  <>
                    <div className="flex items-center gap-3.5">
                      <RadialScoreRing
                        score={channelFit.score}
                        max={100}
                        size={58}
                        strokeWidth={5}
                        suffix="%"
                        valueClassName="text-sm font-semibold"
                      />
                      <p className="text-[11px] text-zinc-400 leading-snug line-clamp-3">
                        {channelFit.reason}
                      </p>
                    </div>
                    <div className="w-full h-1 rounded-full bg-zinc-800 overflow-hidden">
                      <div
                        style={{ width: `${channelFit.score}%` }}
                        className={`h-full rounded-full transition-all duration-500 ${
                          channelFit.score >= 80
                            ? 'bg-emerald-400'
                            : channelFit.score >= 65
                            ? 'bg-indigo-400'
                            : 'bg-amber-400'
                        }`}
                      />
                    </div>
                  </>
                ) : (
                  <div className="space-y-2 pt-0.5">
                    <p className="text-[11px] text-zinc-500 leading-snug">
                      Build your Clipper DNA from Connected Channels to score how well this brief matches your audience.
                    </p>
                    {onOpenChannels && (
                      <button
                        type="button"
                        onClick={onOpenChannels}
                        className="h-7 px-2.5 rounded-md bg-[#18181B] border border-zinc-700 hover:border-zinc-500 text-[11px] font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Fingerprint className="w-3 h-3 text-emerald-400" strokeWidth={1.75} />
                        <span>Build Clipper DNA</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </TiltSpotlightCard>

            {/* Start Date Cutoff Card */}
            <TiltSpotlightCard
              tone="neutral"
              className="rounded-lg bg-[#09090B]/95 border border-zinc-800/80 px-4 py-3.5 min-w-[195px]"
            >
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
                  <Calendar className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                  <span>Start Date Cutoff</span>
                </div>
                <div className="text-lg font-semibold font-mono-num text-zinc-100">
                  {campaign.startDate || 'Not detected'}
                </div>
                <p className="text-[11px] text-zinc-500">
                  {campaign.startDate
                    ? 'Clips posted earlier are excluded.'
                    : 'No launch date found on page.'}
                </p>
              </div>
            </TiltSpotlightCard>
          </div>
        </div>

        {(shareBarOpen || shareUrl) && (
          <div className="rounded-xl bg-[#09090B] border border-emerald-500/30 px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <Link2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={1.75} />
              <span className="text-zinc-400 shrink-0">Public Brief URL:</span>
              <span className="font-code text-emerald-300 truncate">
                {shareUrl || 'Generating shareable link...'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={sharingBrief}
                onClick={() => void handleCopyPublicBriefUrl()}
                className="h-8 px-3 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-600 text-[11px] font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60 whitespace-nowrap"
              >
                {copiedId === 'share-brief-url' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                    <span>Brief URL Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                    <span>Copy Public Brief URL</span>
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={sharingBrief}
                onClick={() => void handleCopyDiscordRulesSummary()}
                className="h-8 px-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 hover:bg-emerald-500/20 text-[11px] font-medium text-emerald-300 inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60 whitespace-nowrap"
              >
                {copiedId === 'share-discord-summary' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                    <span>Discord Rules Copied</span>
                  </>
                ) : (
                  <>
                    <FileText className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                    <span>Copy Discord Rules Summary</span>
                  </>
                )}
              </button>
              {shareUrl && (
                <a
                  href={shareUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-8 px-3 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-600 text-[11px] font-medium text-zinc-300 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <span>Preview</span>
                  <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />
                </a>
              )}
            </div>
          </div>
        )}

        {/* 3-Column Metric Row */}
        <div
          aria-label="Campaign payout and budget"
          className="grid grid-cols-1 sm:grid-cols-3 gap-3"
        >
          <TiltSpotlightCard
            tone="emerald"
            className="rounded-lg bg-[#09090B]/95 border border-zinc-800/80 px-4 py-3.5"
          >
            <div className="h-full flex items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
                  <DollarSign className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                  <span>CPM Rate</span>
                </div>
                <div className="text-[11px] text-zinc-500">Per 1,000 qualifying views</div>
              </div>
              <span className="font-mono-num text-base font-semibold text-emerald-400">
                {hasCpm ? (
                  <AnimatedNumber
                    value={Number(campaign.cpmRate!)}
                    prefix="$"
                    suffix=" / 1K"
                    minimumFractionDigits={2}
                    maximumFractionDigits={2}
                  />
                ) : (
                  'Not stated'
                )}
              </span>
            </div>
            {campaign.platformCpms && (campaign.platformCpms.tiktok !== undefined || campaign.platformCpms.instagram !== undefined || campaign.platformCpms.youtube !== undefined) && (
              <div className="mt-2 pt-2 border-t border-zinc-800/60 flex items-center gap-2 text-[11px] font-mono text-zinc-400">
                {campaign.platformCpms.tiktok !== undefined && (
                  <span>TikTok ${campaign.platformCpms.tiktok.toFixed(2)}</span>
                )}
                {campaign.platformCpms.instagram !== undefined && (
                  <span>IG ${campaign.platformCpms.instagram.toFixed(2)}</span>
                )}
                {campaign.platformCpms.youtube !== undefined && (
                  <span>YT ${campaign.platformCpms.youtube.toFixed(2)}</span>
                )}
              </div>
            )}
          </TiltSpotlightCard>

          <TiltSpotlightCard
            tone={budgetBarPercent < 25 ? 'amber' : 'emerald'}
            className="rounded-lg bg-[#09090B]/95 border border-zinc-800/80 px-4 py-3.5"
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
                    <Wallet className="w-4 h-4 text-zinc-400 shrink-0" strokeWidth={1.75} />
                    <span>Remaining Budget</span>
                  </div>
                  <div className="font-mono-num text-base font-semibold text-zinc-100">
                    {hasBudget ? (
                      <AnimatedNumber
                        value={Math.round(Number(campaign.budgetRemaining!))}
                        prefix="$"
                      />
                    ) : (
                      'Not stated'
                    )}
                  </div>
                </div>
                {(hasBudgetPercent || hasBudget) && (
                  <RadialScoreRing
                    score={
                      hasBudgetPercent
                        ? Math.round(Number(campaign.budgetRemainingPercent!))
                        : budgetBarPercent
                    }
                    max={100}
                    size={46}
                    strokeWidth={4}
                    suffix="%"
                    valueClassName="text-[11px] font-semibold"
                  />
                )}
              </div>
              {(() => {
                if (!hasBudget) return null;
                const { burn } = budgetBurnMetrics;
                const isUrgent =
                  burn.estimatedHoursLeft !== null && burn.estimatedHoursLeft < 24;
                const formattedRate =
                  burn.dollarsPerHour >= 10
                    ? Math.round(burn.dollarsPerHour).toLocaleString('en-US')
                    : burn.dollarsPerHour.toFixed(1);
                const hoursLabel =
                  burn.estimatedHoursLeft === null
                    ? null
                    : burn.estimatedHoursLeft < 1
                    ? '<1h left'
                    : `~${Math.round(burn.estimatedHoursLeft).toLocaleString('en-US')}h left`;
                return (
                  <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5 text-[11px] font-mono-num">
                    <span
                      className={`inline-flex items-center gap-1 ${
                        isUrgent
                          ? 'text-amber-400 font-medium'
                          : burn.dollarsPerHour > 0
                          ? 'text-zinc-300'
                          : 'text-zinc-500'
                      }`}
                    >
                      {isUrgent && (
                        <Flame className="w-3 h-3 text-amber-400 shrink-0" strokeWidth={1.75} />
                      )}
                      <span>
                        {burn.dollarsPerHour > 0
                          ? `-$${formattedRate}/hr${hoursLabel ? ` · ${hoursLabel}` : ''}`
                          : '$0/hr burn · Steady'}
                      </span>
                    </span>
                    <span
                      className={`text-[10px] ${
                        isUrgent
                          ? 'text-amber-400'
                          : burn.source === 'live'
                          ? 'text-emerald-400'
                          : 'text-zinc-500'
                      }`}
                    >
                      {burn.source === 'live' ? 'Live Burn' : 'Est. Burn'}
                    </span>
                  </div>
                );
              })()}
            </div>
          </TiltSpotlightCard>

          <TiltSpotlightCard
            tone="indigo"
            className="rounded-lg bg-[#09090B]/95 border border-zinc-800/80 px-4 py-3.5"
          >
            <div className="h-full flex items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
                  <Trophy className="w-4 h-4 text-indigo-400 shrink-0" strokeWidth={1.75} />
                  <span>Max Payout / Clip</span>
                </div>
                <div className="text-[11px] text-zinc-500">Single-clip cap</div>
              </div>
              <span className="font-mono-num text-base font-semibold text-zinc-100">
                {hasMaxPayout ? (
                  <AnimatedNumber
                    value={Math.round(Number(campaign.maxPayoutPerClip!))}
                    prefix="$"
                  />
                ) : (
                  'No cap'
                )}
              </span>
            </div>
          </TiltSpotlightCard>
        </div>

        {/* 7-Day Campaign Velocity & Budget Burn Chart */}
        <div
          aria-label="7-Day Campaign Velocity and Budget Burn"
          className="rounded-lg bg-[#09090B]/90 border border-zinc-800/80 p-4 sm:p-5 space-y-3"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <Gauge className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                <h3 className="text-xs sm:text-sm font-semibold text-zinc-100">
                  7-Day Campaign Velocity &amp; Budget Burn
                </h3>
              </div>
              <p className="text-[11px] text-zinc-400">
                Daily view momentum derived from Top 5 qualifying clips and hourly pool burn rate.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono-num">
              <div className="rounded-md bg-[#111113] border border-zinc-800 px-2.5 py-1">
                <span className="text-zinc-500 mr-1.5">Top-5 Pace:</span>
                <AnimatedNumber
                  value={Math.round(budgetBurnMetrics.totalTop5Daily)}
                  compact
                  suffix="/day"
                  className="text-emerald-400 font-semibold"
                />
              </div>
              <div className="rounded-md bg-[#111113] border border-zinc-800 px-2.5 py-1">
                <span className="text-zinc-500 mr-1.5">Burn:</span>
                <AnimatedNumber
                  value={budgetBurnMetrics.burn.dollarsPerHour * 24}
                  prefix="$"
                  suffix="/day"
                  minimumFractionDigits={0}
                  maximumFractionDigits={0}
                  className="text-zinc-200 font-semibold"
                />
              </div>
            </div>
          </div>

          <InteractiveAreaChart
            data={sevenDayVelocityData}
            tone="emerald"
            valueFormat="compact"
            valueSuffix=" views"
            height={148}
            emptyLabel="Analyze clips to visualize 7-day campaign momentum."
          />
        </div>

        {/* 3-Column Tactical Execution Strip */}
        <div
          aria-label="Tactical Execution Strip"
          className="grid grid-cols-1 lg:grid-cols-3 gap-3"
        >
          {/* Card 1: Payout Milestones */}
          <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                <Target className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={1.75} />
                <span>Payout Milestones</span>
              </div>
              <span className="text-[11px] font-mono-num text-zinc-500">
                {hasCpm
                  ? `$${cpmRate.toLocaleString('en-US', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })} CPM`
                  : 'CPM N/A'}
              </span>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2 py-1 border-b border-zinc-800/60">
                <span className="text-zinc-400">Pro Break-Even ($9)</span>
                <span className="font-mono-num font-medium text-emerald-400 text-right">
                  {proBreakEvenViews !== null
                    ? `${proBreakEvenViews.toLocaleString('en-US')} views`
                    : 'CPM N/A'}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 py-1 border-b border-zinc-800/60">
                <span className="text-zinc-400">Top-5 Entry Bar</span>
                <span className="font-mono-num font-medium text-zinc-100 text-right">
                  {top5BarViews > 0 ? (
                    <>
                      <span>{top5BarViews.toLocaleString('en-US')} views</span>
                      {top5EntryPayout !== null && (
                        <>
                          {' '}
                          <span className="text-zinc-400">
                            (${top5EntryPayout.toLocaleString('en-US', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}{' '}
                            payout)
                          </span>
                        </>
                      )}
                    </>
                  ) : (
                    <span className="text-zinc-500">No Top-5 bar yet</span>
                  )}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 py-0.5">
                <span className="text-zinc-400">Max Cap Target</span>
                <span className="font-mono-num font-medium text-zinc-100 text-right">
                  {maxCapTargetViews !== null ? (
                    <>
                      <span>{maxCapTargetViews.toLocaleString('en-US')} views</span>
                      {' '}
                      <span className="text-zinc-400">
                        (${Math.round(maxPayout).toLocaleString('en-US')} cap)
                      </span>
                    </>
                  ) : hasMaxPayout ? (
                    <span className="text-zinc-400">
                      ${Math.round(maxPayout).toLocaleString('en-US')} cap
                    </span>
                  ) : (
                    <span className="text-zinc-400">Uncapped payout</span>
                  )}
                </span>
              </div>
            </div>
          </div>

          {/* Card 2: Format & Dealbreakers */}
          <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                <ListChecks className="w-3.5 h-3.5 text-indigo-400 shrink-0" strokeWidth={1.75} />
                <span>Format &amp; Dealbreakers</span>
              </div>
              <span className="text-[11px] text-zinc-500">Auto-extracted</span>
            </div>

            <div className="space-y-1.5">
              <div className="bg-[#18181B] border border-zinc-800 rounded-md px-2.5 py-1.5 text-xs flex items-center justify-between gap-2">
                <span className="text-zinc-400">Footage Rule</span>
                <span
                  className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap ${
                    isOriginalCutsOnly ? 'text-amber-400' : 'text-emerald-400'
                  }`}
                >
                  <Film className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                  <span>
                    {isOriginalCutsOnly ? 'Original Cuts Only' : 'AI / Repost Allowed'}
                  </span>
                </span>
              </div>

              <div className="bg-[#18181B] border border-zinc-800 rounded-md px-2.5 py-1.5 text-xs flex items-center justify-between gap-2">
                <span className="text-zinc-400">Bio Link</span>
                <span
                  className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap ${
                    isBioUrlRequired ? 'text-indigo-300' : 'text-zinc-300'
                  }`}
                >
                  <Link2 className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                  <span>
                    {isBioUrlRequired ? 'Bio URL Required' : 'No Bio Link Needed'}
                  </span>
                </span>
              </div>

              <div className="bg-[#18181B] border border-zinc-800 rounded-md px-2.5 py-1.5 text-xs flex items-center justify-between gap-2">
                <span className="text-zinc-400">Source Assets</span>
                <span
                  className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap ${
                    hasRawFolderLinked ? 'text-emerald-400' : 'text-zinc-300'
                  }`}
                >
                  <FolderOpen className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                  <span>
                    {hasRawFolderLinked ? 'Raw Folder Linked' : 'Self-Sourced Footage'}
                  </span>
                </span>
              </div>
            </div>
          </div>

          {/* Card 3: Instant Studio Actions */}
          <div
            id="instant-studio-actions"
            tabIndex={-1}
            className={`rounded-lg bg-[#09090B] border p-4 flex flex-col justify-between gap-3 transition-all outline-none ${
              highlightStudioAnchor
                ? 'border-emerald-400/70 ring-2 ring-emerald-400/30'
                : 'border-zinc-800/80'
            }`}
          >
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                <Zap className="w-3.5 h-3.5 text-amber-400 shrink-0" strokeWidth={1.75} />
                <span>Instant Studio Actions</span>
              </div>
              <p className="text-[11px] text-zinc-500">
                Launch hook generation or reverse-engineer the #1 clip.
              </p>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={() => onGenerateViralHooks?.()}
                className="w-full h-9 px-3.5 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer whitespace-nowrap transition-colors"
              >
                <Wand2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                <span>Generate Viral Hooks</span>
              </button>

              <button
                type="button"
                disabled={!topHighestViewedClip || !onXRayTopClip}
                onClick={() =>
                  topHighestViewedClip && onXRayTopClip?.(topHighestViewedClip)
                }
                title={
                  topHighestViewedClip
                    ? `X-Ray #1 clip (${Number(topHighestViewedClip.views || 0).toLocaleString('en-US')} views)`
                    : 'No qualifying top clip available to X-Ray yet'
                }
                className="w-full h-9 px-3.5 rounded-lg bg-[#18181B] border border-zinc-700 hover:border-zinc-500 disabled:opacity-50 disabled:cursor-not-allowed text-zinc-200 text-xs font-medium inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap transition-colors"
              >
                <ScanSearch className="w-3.5 h-3.5 text-indigo-400 shrink-0" strokeWidth={1.75} />
                <span>X-Ray #1 Top Clip</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Warning only when cookieBlocked is true AND core rules/description failed or linked doc returned 401/403 */}
      {(() => {
        const hasExtractedCoreRules =
          rules.aiBanned ||
          effectiveHashtags.length > 0 ||
          rules.requiredPhrases.length > 0 ||
          allHandles.length > 0 ||
          rules.requiredBioUrls.length > 0 ||
          Boolean(rules.bioRule?.requiredBioText) ||
          Boolean(rules.pinnedCommentRule) ||
          extractedRequirementRules.length > 0 ||
          prohibitedRules.length > 0;
        const hasExtractedDescription = Boolean(
          campaign.summary && campaign.summary.trim().length >= 25
        );
        const coreBriefFailed = !hasExtractedCoreRules || !hasExtractedDescription;
        const showCookieWarning =
          Boolean(campaign.cookieBlocked) &&
          (coreBriefFailed || Boolean(campaign.docAuthBlocked));

        if (!showCookieWarning) return null;

        return (
          <div className="p-4 rounded-lg bg-amber-500/10 border border-amber-500/20 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" strokeWidth={1.75} />
              <span>
                Some linked campaign materials require an active Content Rewards session cookie.
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenCookieSettings}
              className="h-8 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              Update Session Cookie
            </button>
          </div>
        );
      })()}

      {/* Ready-to-Post Compliance Kit + Pre-Post Checklist */}
      <div
        id="ready-to-post-compliance-kit"
        tabIndex={-1}
        aria-label="Ready-to-Post Compliance Kit"
        className={`relative z-10 rounded-lg bg-[#09090B] border p-4 sm:p-5 space-y-4 transition-all outline-none ${
          highlightStudioAnchor
            ? 'border-emerald-400/70 ring-2 ring-emerald-400/30'
            : 'border-zinc-800/80'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-indigo-400" strokeWidth={1.75} />
              <h3 className="text-sm font-semibold text-zinc-100">
                Ready-to-Post Compliance Kit
              </h3>
            </div>
            <p className="text-xs text-zinc-400">
              Auto-assembled caption with mandatory tags, required phrases, and @mentions.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Select platform for Ready-to-Post Kit"
            className="inline-flex rounded-lg bg-[#111113] border border-zinc-800 p-1 gap-1 self-start sm:self-auto"
          >
            {allowedUiPlatforms.map((plat) => {
              const active = kitPlatform === plat;
              return (
                <button
                  key={plat}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setKitPlatform(plat)}
                  className={`h-7 px-3 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    active
                      ? 'bg-zinc-800 text-zinc-100'
                      : 'text-zinc-400 hover:text-zinc-200'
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
          <div className="rounded-lg bg-[#111113] border border-white/[0.08] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-zinc-400">
                  {kitPlatform} Caption
                </span>
                {Boolean(customCaptionOverride?.trim()) && (
                  <span className="text-[11px] font-medium text-emerald-400">
                    SLICE Applied
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {Boolean(customCaptionOverride?.trim()) && onClearCustomCaptionOverride && (
                  <button
                    type="button"
                    onClick={onClearCustomCaptionOverride}
                    className="h-8 px-2.5 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-300 hover:text-zinc-100 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                  >
                    Reset
                  </button>
                )}
                {readyToPostKit.bioText && (
                  <button
                    type="button"
                    onClick={() => copyValue('kit-bio-text', readyToPostKit.bioText)}
                    className="relative h-8 px-3 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                  >
                    <CelebrationBurst active={burstId === 'kit-bio-text'} />
                    {copiedId === 'kit-bio-text' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                        <span className="text-emerald-400">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                        <span>Copy Bio Text</span>
                      </>
                    )}
                  </button>
                )}
                {readyToPostKit.bioUrl && (
                  <button
                    type="button"
                    onClick={() => copyValue('kit-bio', readyToPostKit.bioUrl)}
                    className="relative h-8 px-3 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                  >
                    <CelebrationBurst active={burstId === 'kit-bio'} />
                    {copiedId === 'kit-bio' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                        <span className="text-emerald-400">Copied</span>
                      </>
                    ) : (
                      <>
                        <Link2 className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                        <span>Copy Bio Link</span>
                      </>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => copyValue('kit-caption', readyToPostKit.caption)}
                  className={`relative h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                    copiedId === 'kit-caption'
                      ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-400'
                      : 'bg-zinc-100 text-zinc-950 hover:bg-white shadow-sm'
                  }`}
                >
                  <CelebrationBurst active={burstId === 'kit-caption'} />
                  {copiedId === 'kit-caption' ? (
                    <>
                      <Check className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>Copy Caption</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <pre className="whitespace-pre-wrap break-words rounded-lg bg-[#09090B] border border-zinc-800/80 p-3 text-xs font-code text-zinc-200 leading-relaxed">
              {readyToPostKit.caption}
            </pre>

            {readyToPostKit.bioText && (
              <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-3 space-y-1">
                <span className="text-[11px] font-medium text-zinc-400">
                  Required Profile Bio Text
                </span>
                <p className="text-xs font-code text-zinc-200 break-words">
                  {readyToPostKit.bioText}
                </p>
              </div>
            )}
          </div>

          {/* Persistent Pre-Post Checklist */}
          <div className="relative rounded-lg bg-[#111113] border border-white/[0.08] p-4 space-y-3">
            <CelebrationBurst active={checklistCompleteBurst} />
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-zinc-400 inline-flex items-center gap-1.5">
                <ListChecks className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                <span>Pre-Post Checklist</span>
              </span>
              <span
                className={`text-xs font-mono-num font-medium ${
                  allChecklistDone ? 'text-emerald-400' : 'text-zinc-400'
                }`}
              >
                {allChecklistDone
                  ? `${completedChecklistCount}/${checklistItems.length} complete`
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
                    className={`w-full min-h-[38px] px-3 py-2 rounded-lg border text-left text-xs flex items-start gap-2.5 cursor-pointer transition-colors ${
                      checked
                        ? 'bg-emerald-500/10 border-emerald-500/20 text-zinc-100'
                        : 'bg-[#09090B] border-zinc-800/80 text-zinc-300 hover:border-zinc-700 hover:text-zinc-100'
                    }`}
                  >
                    {checked ? (
                      <CheckSquare className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" strokeWidth={1.75} />
                    ) : (
                      <Square className="w-4 h-4 text-zinc-600 shrink-0 mt-0.5" strokeWidth={1.75} />
                    )}
                    <span className={checked ? 'line-through text-zinc-500' : ''}>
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
        id="source-footage-assets"
        tabIndex={-1}
        aria-label="Source Footage and Assets"
        className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-4 space-y-3 outline-none"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FolderOpen className="w-4 h-4 text-indigo-400" strokeWidth={1.75} />
            <h3 className="text-xs font-semibold text-zinc-200">
              Source Footage &amp; Assets
            </h3>
            <span className="font-mono-num text-xs text-zinc-500">
              ({sourceFootageAssets.length})
            </span>
          </div>
          <span className="text-[11px] text-zinc-500">
            Google Drive, Dropbox, MEGA, and YouTube source links
          </span>
        </div>

        {sourceFootageAssets.length === 0 ? (
          <p className="text-xs text-zinc-500">
            No raw footage folders or YouTube source links detected on this campaign page or linked docs.
          </p>
        ) : (
          <div className="divide-y divide-zinc-800/80 rounded-lg border border-zinc-800/80 bg-[#111113] overflow-hidden">
            {sourceFootageAssets.map((asset) => {
              const provider = getAssetProviderName(asset.url);
              const copyKey = `asset-${asset.id}`;
              const canInspect = isInspectableFolderUrl(asset.url);
              const isInspectingThis = inspectingUrl === asset.url;
              return (
                <div
                  key={asset.id}
                  className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-[#151518] transition-colors"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-medium text-indigo-400 inline-flex items-center gap-1">
                        <Video className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>{provider}</span>
                      </span>
                      <span className="text-zinc-600">&middot;</span>
                      <span className="font-medium text-zinc-100">
                        {asset.label}
                      </span>
                      <span className="text-[11px] text-zinc-500">
                        &middot; {asset.source}
                      </span>
                    </div>
                    <p className="text-[11px] font-code text-zinc-400 truncate">
                      {asset.url}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {canInspect && (
                      <button
                        type="button"
                        disabled={Boolean(inspectingUrl)}
                        onClick={() => void handleInspectFolder(asset.url, false)}
                        className="h-8 px-3 rounded-lg bg-[#18181B] border border-indigo-500/30 hover:border-indigo-400/50 disabled:opacity-50 text-xs font-medium text-indigo-300 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                      >
                        {isInspectingThis ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
                        )}
                        <span>{isInspectingThis ? 'Inspecting...' : 'Inspect Folder'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => copyValue(copyKey, asset.url)}
                      className="relative h-8 px-3 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                    >
                      <CelebrationBurst active={burstId === copyKey} />
                      {copiedId === copyKey ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                          <span className="text-emerald-400">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                          <span>Copy</span>
                        </>
                      )}
                    </button>

                    <a
                      href={asset.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-8 px-3 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium inline-flex items-center gap-1.5 shadow-sm whitespace-nowrap shrink-0 transition-colors"
                    >
                      <span>Open</span>
                      <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Manual Google Drive / Dropbox Folder Inspector Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleInspectFolder(folderUrlInput, false);
          }}
          className="pt-1 flex flex-col sm:flex-row gap-2"
        >
          <input
            type="url"
            value={folderUrlInput}
            onChange={(e) => setFolderUrlInput(e.target.value)}
            placeholder="Inspect any public Google Drive or Dropbox folder URL for viral clips..."
            aria-label="Google Drive or Dropbox folder URL"
            className="flex-1 h-9 px-3 rounded-lg bg-[#111113] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600 transition-colors"
          />
          <button
            type="submit"
            disabled={Boolean(inspectingUrl) || !folderUrlInput.trim()}
            className="h-9 px-3.5 rounded-lg bg-[#18181B] border border-zinc-700 hover:border-zinc-500 disabled:opacity-50 text-xs font-medium text-zinc-200 inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            {inspectingUrl ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400" strokeWidth={1.75} />
            ) : (
              <Search className="w-3.5 h-3.5 text-indigo-400" strokeWidth={1.75} />
            )}
            <span>{inspectingUrl ? 'Inspecting...' : 'Inspect Folder'}</span>
          </button>
        </form>

        {inspectError && (
          <div
            role="alert"
            className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-300"
          >
            {inspectError}
          </div>
        )}

        {inspectResult && (
          <div className="rounded-lg bg-[#111113] border border-zinc-800 p-4 space-y-3 animate-studio-enter">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 pb-2.5">
              <div className="space-y-0.5 min-w-0">
                <div className="text-xs font-semibold text-zinc-100 truncate">
                  {inspectResult.folderTitle} ({inspectResult.provider})
                </div>
                <div className="text-[11px] font-mono-num text-zinc-400">
                  {inspectResult.totalFilesDetected} media file{inspectResult.totalFilesDetected === 1 ? '' : 's'} ranked by hook potential
                </div>
              </div>
              <div className="flex items-center gap-2">
                {inspectResult.cached && (
                  <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-[11px] font-medium text-emerald-400 inline-flex items-center gap-1">
                    <Zap className="w-3 h-3" strokeWidth={1.75} />
                    <span>Cached (6h)</span>
                  </span>
                )}
                <span className="px-2 py-0.5 rounded-md bg-[#09090B] border border-zinc-800 text-[11px] font-code text-zinc-400">
                  {inspectResult.modelUsed}
                </span>
              </div>
            </div>

            {inspectResult.items.length === 0 ? (
              <p className="text-xs text-zinc-400">
                No publicly readable video or audio files (.mp4, .mov, .mkv, .wav) were detected in this folder listing.
              </p>
            ) : (
              <div className="space-y-2.5">
                {inspectResult.items.slice(0, 1).map((item, idx) => (
                  <div
                    key={`${item.fileName}-${idx}`}
                    className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 font-mono-num text-[11px] font-semibold text-emerald-400">
                          #{idx + 1} · {item.viralHookScore}/100
                        </span>
                        <span className="font-code text-zinc-100 font-medium truncate">
                          {item.fileName}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-zinc-800 text-[10px] font-medium text-zinc-300 uppercase">
                          {item.fileType}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-400 leading-relaxed">
                        {item.editRecommendation}
                      </p>
                    </div>
                  </div>
                ))}

                {inspectResult.items.length > 1 && (
                  isPro && !inspectResult.proLockedCount ? (
                    <div className="space-y-2">
                      {inspectResult.items.slice(1).map((item, idx) => (
                        <div
                          key={`${item.fileName}-${idx + 1}`}
                          className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="px-2 py-0.5 rounded-md bg-indigo-500/10 border border-indigo-500/25 font-mono-num text-[11px] font-semibold text-indigo-300">
                                #{idx + 2} · {item.viralHookScore}/100
                              </span>
                              <span className="font-code text-zinc-100 font-medium truncate">
                                {item.fileName}
                              </span>
                              <span className="px-2 py-0.5 rounded-md bg-zinc-800 text-[10px] font-medium text-zinc-300 uppercase">
                                {item.fileType}
                              </span>
                            </div>
                            <p className="text-xs text-zinc-400 leading-relaxed">
                              {item.editRecommendation}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="relative rounded-xl border border-zinc-800/80 overflow-hidden bg-[#09090B]/60">
                      <div
                        aria-hidden="true"
                        className="space-y-2 p-3 blur-sm select-none pointer-events-none opacity-60"
                      >
                        {inspectResult.items.slice(1, 4).map((item, idx) => (
                          <div
                            key={`${item.fileName}-locked-${idx}`}
                            className="rounded-lg bg-[#111113] border border-zinc-800 p-3 space-y-1"
                          >
                            <div className="flex items-center gap-2 text-xs">
                              <span className="px-2 py-0.5 rounded-md bg-indigo-500/10 font-mono-num text-[11px] text-indigo-300">
                                #{idx + 2} · {item.viralHookScore}/100
                              </span>
                              <span className="font-code text-zinc-200">{item.fileName}</span>
                            </div>
                            <p className="text-xs text-zinc-400">{item.editRecommendation}</p>
                          </div>
                        ))}
                      </div>
                      <div className="absolute inset-0 flex items-center justify-center p-4 bg-[#09090B]/50 backdrop-blur-[2px]">
                        <div className="w-full max-w-md rounded-xl bg-[#111113]/95 border border-zinc-800 p-4 text-center space-y-2.5 shadow-2xl">
                          <div className="w-8 h-8 rounded-lg bg-[#18181B] border border-zinc-800 flex items-center justify-center mx-auto text-indigo-400">
                            <Lock className="w-4 h-4" strokeWidth={1.75} />
                          </div>
                          <div className="text-xs font-semibold text-zinc-100">
                            {inspectResult.proLockedCount || inspectResult.items.length - 1} additional ranked source file{(inspectResult.proLockedCount || inspectResult.items.length - 1) === 1 ? '' : 's'} detected — Unlock full folder ranking with Pro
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
                  )
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Verbatim Rules & Prohibited Content */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-4 space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
            <FileText className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
            <span>Extracted Rules ({extractedRequirementRules.length})</span>
          </div>

          {extractedRequirementRules.length === 0 &&
          !rules.bioRule?.requiredBioText &&
          !rules.pinnedCommentRule &&
          (!rules.groupLinks || rules.groupLinks.length === 0) &&
          (!rules.exampleCaptions || rules.exampleCaptions.length === 0) ? (
            <p className="text-xs text-zinc-500">
              No explicit bullet rules extracted from this campaign page or linked docs.
            </p>
          ) : (
            <ul className="divide-y divide-zinc-800/70 text-xs text-zinc-300">
              {rules.bioRule?.requiredBioText && (
                <li className="py-2 first:pt-0 last:pb-0 leading-relaxed break-words">
                  <span className="text-zinc-400 font-medium">Required bio text: </span>
                  <span>{rules.bioRule.requiredBioText}</span>
                </li>
              )}
              {rules.pinnedCommentRule && (
                <li className="py-2 first:pt-0 last:pb-0 leading-relaxed break-words">
                  <span className="text-zinc-400 font-medium">Pinned comment rule: </span>
                  <span>{rules.pinnedCommentRule}</span>
                </li>
              )}
              {(rules.groupLinks || []).map((link, idx) => (
                <li
                  key={`group-link-${idx}`}
                  className="py-2 first:pt-0 last:pb-0 leading-relaxed break-words"
                >
                  <span className="text-zinc-400 font-medium">Required group link: </span>
                  <a
                    href={link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-indigo-400 hover:text-indigo-300 underline"
                  >
                    {link}
                  </a>
                </li>
              ))}
              {extractedRequirementRules.map((rule, idx) => (
                <li
                  key={`${rule.text}-${idx}`}
                  className="py-2 first:pt-0 last:pb-0 leading-relaxed break-words"
                >
                  {rule.text}
                </li>
              ))}
              {rules.exampleCaptions && rules.exampleCaptions.length > 0 && (
                <li className="py-2 first:pt-0 last:pb-0 leading-relaxed break-words">
                  <span className="text-zinc-400 font-medium">
                    Example captions (optional inspiration, not exact mandatory copy):{' '}
                  </span>
                  <span>{rules.exampleCaptions.join(' | ')}</span>
                </li>
              )}
            </ul>
          )}
        </div>

        <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-4 space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-400">
            <Ban className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Prohibited / Watch Out ({prohibitedRules.length})</span>
          </div>

          {prohibitedRules.length === 0 && !rules.aiBanned ? (
            <p className="text-xs text-zinc-500">
              No explicit prohibitions extracted.
            </p>
          ) : (
            <ul className="divide-y divide-zinc-800/70 text-xs text-zinc-300">
              {rules.aiBanned && rules.aiBanReasons.length === 0 && (
                <li className="py-2 first:pt-0 text-amber-400 font-medium">
                  Original creator footage required (AI-generated video prohibited).
                </li>
              )}
              {prohibitedRules.map((rule, idx) => (
                <li
                  key={`${rule.text}-${idx}`}
                  className="py-2 first:pt-0 last:pb-0 leading-relaxed break-words"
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
        <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-4 space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
            <FileText className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
            <span>Linked Rule Docs ({docMaterials.length})</span>
          </div>
          <div className="divide-y divide-zinc-800/70">
            {docMaterials.map((doc) => (
              <div
                key={doc.id}
                className="py-2.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <a
                  href={doc.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-indigo-400 hover:text-indigo-300 font-medium inline-flex items-center gap-1.5 break-all transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                  <span>{doc.label}</span>
                  <span className="text-zinc-500 font-code font-normal truncate max-w-md">
                    ({doc.url})
                  </span>
                </a>
                <span
                  className={`text-[11px] font-mono-num font-medium shrink-0 ${
                    doc.docReadStatus === 'read'
                      ? 'text-emerald-400'
                      : 'text-amber-400'
                  }`}
                >
                  {doc.docReadStatus === 'read'
                    ? `Read · ${Number(doc.docCharCount || 0).toLocaleString('en-US')} chars`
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
