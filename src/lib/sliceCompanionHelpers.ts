import type {
  Campaign,
  SliceStudioContext,
} from '../../shared/types';
import {
  buildReadyToPostCaption,
  computeBudgetBurnVelocity,
  computeEnhancedOpportunityScore,
  computeVideoViewsPerDay,
  dedupeNormalizedHandles,
  findSourceFootageAssets,
  normalizeAllowedPlatforms,
  sanitizeComplianceKitHashtags,
  sanitizeComplianceKitMentions,
  selectPrimaryRequiredBioUrl,
} from '../../shared/engine';

export type SliceEdgeMood = 'idle' | 'hyped' | 'warning' | 'thinking';

export const SLICE_GENERAL_CLIPPING_TIPS: readonly string[] = [
  'Tip: Always verify remaining pool burn rate before cutting your first clip.',
  'Tip: Study the Top #1 video pacing and first 3 seconds before shaping your hook.',
  'Tip: Check required bio URLs and hidden-likes rules before exporting your draft.',
  'Tip: Paste any Content Rewards campaign link to extract rules and Compliance Kit tags.',
];

export const SLICE_QUICK_ACTIONS: readonly string[] = [
  'Summarize dealbreakers',
  'Draft Rejection Appeal',
  'Write 3 viral hooks',
  'Burn & velocity plan',
  'Check if my idea fits rules',
];

export interface PayoutSimulationInput {
  accounts: number;
  clipsPerDay: number;
  avgViewsPerClip: number;
  cpmRate: number;
  maxPayoutPerClip?: number;
  remainingBudget?: number;
}

export interface PayoutSimulationOutput {
  totalDailyClips: number;
  totalDailyViews: number;
  effectivePerClipUsd: number;
  dailyEarningsUsd: number;
  monthlyEarningsUsd: number;
  perClipCapped: boolean;
  poolCappedMonthly: boolean;
  daysToDepleteBudget: number | null;
}

export function computePayoutSimulation(
  input: PayoutSimulationInput
): PayoutSimulationOutput {
  const accounts = Math.max(1, Math.min(100, Math.round(Number(input.accounts) || 1)));
  const clipsPerDay = Math.max(1, Math.min(50, Math.round(Number(input.clipsPerDay) || 1)));
  const avgViewsPerClip = Math.max(0, Math.round(Number(input.avgViewsPerClip) || 0));
  const cpmRate = Math.max(0, Number(input.cpmRate) || 0);
  const maxPayoutPerClip = Math.max(0, Number(input.maxPayoutPerClip) || 0);
  const remainingBudget = Math.max(0, Number(input.remainingBudget) || 0);

  const rawPerClipUsd = (avgViewsPerClip / 1000) * cpmRate;
  const perClipCapped = maxPayoutPerClip > 0 && rawPerClipUsd > maxPayoutPerClip;
  const effectivePerClipUsd = perClipCapped ? maxPayoutPerClip : rawPerClipUsd;

  const totalDailyClips = accounts * clipsPerDay;
  const totalDailyViews = totalDailyClips * avgViewsPerClip;
  const uncappedDailyUsd = totalDailyClips * effectivePerClipUsd;
  const uncappedMonthlyUsd = uncappedDailyUsd * 30;

  const dailyEarningsUsd =
    remainingBudget > 0 ? Math.min(uncappedDailyUsd, remainingBudget) : uncappedDailyUsd;
  const poolCappedMonthly = remainingBudget > 0 && uncappedMonthlyUsd > remainingBudget;
  const monthlyEarningsUsd = poolCappedMonthly ? remainingBudget : uncappedMonthlyUsd;
  const daysToDepleteBudget =
    remainingBudget > 0 && uncappedDailyUsd > 0 ? remainingBudget / uncappedDailyUsd : null;

  return {
    totalDailyClips,
    totalDailyViews,
    effectivePerClipUsd,
    dailyEarningsUsd,
    monthlyEarningsUsd,
    perClipCapped,
    poolCappedMonthly,
    daysToDepleteBudget,
  };
}

export function stripSliceEmojis(text: string): string {
  return (text || '')
    .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function formatCompactViews(views: number): string {
  const n = Math.max(0, Number(views) || 0);
  if (n >= 1_000_000) {
    return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (n >= 1_000) {
    return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  }
  return n.toLocaleString('en-US');
}

function getQualifyingTopClips(campaign: Campaign | null) {
  if (!campaign) return [];
  const list =
    Array.isArray(campaign.topVideos) && campaign.topVideos.length > 0
      ? campaign.topVideos
      : campaign.videos || [];
  return [...list]
    .filter((v) => v.verificationTier !== 'rejected')
    .sort((a, b) => (b.views || 0) - (a.views || 0));
}

function detectStrictDealbreakers(campaign: Campaign): {
  hasHiddenLikesRule: boolean;
  hasBioUrlRule: boolean;
  hasPinnedCommentRule: boolean;
  hasDealbreaker: boolean;
} {
  const rules = campaign.rules;
  const corpus = [
    campaign.summary || '',
    ...(rules?.contentRules || []).map((r) => r.text),
    ...(rules?.prohibitedContent || []).map((r) => r.text),
    ...(rules?.otherRequirements || []).map((r) => r.text),
    ...(rules?.aiBanReasons || []),
  ]
    .join('\n')
    .toLowerCase();

  const hasHiddenLikesRule =
    /\b(hidden\s+likes?|hide\s+(?:your\s+)?likes?|likes?\s+(?:cannot|must\s+not|not)\s+be\s+hidden|visible\s+likes?|do\s+not\s+hide\s+likes?)\b/i.test(
      corpus
    );
  const hasBioUrlRule = Boolean(
    selectPrimaryRequiredBioUrl(rules?.requiredBioUrls) ||
      (rules?.requiredBioUrls && rules.requiredBioUrls.length > 0) ||
      rules?.bioRule?.requiredBioUrl
  );
  const hasPinnedCommentRule = Boolean(
    rules?.pinnedCommentRule && rules.pinnedCommentRule.trim().length > 0
  );

  return {
    hasHiddenLikesRule,
    hasBioUrlRule,
    hasPinnedCommentRule,
    hasDealbreaker: hasHiddenLikesRule || hasBioUrlRule || hasPinnedCommentRule,
  };
}

export function deriveSliceMood(params: {
  activeCampaign: Campaign | null;
  isAnalyzing?: boolean;
  isChatThinking?: boolean;
}): SliceEdgeMood {
  if (params.isAnalyzing || params.isChatThinking) {
    return 'thinking';
  }

  const campaign = params.activeCampaign;
  if (!campaign) {
    return 'idle';
  }

  const pct =
    typeof campaign.budgetRemainingPercent === 'number' &&
    Number.isFinite(campaign.budgetRemainingPercent)
      ? campaign.budgetRemainingPercent
      : null;

  const dealbreakers = detectStrictDealbreakers(campaign);
  if ((pct !== null && pct <= 15) || dealbreakers.hasDealbreaker) {
    return 'warning';
  }

  const topClips = getQualifyingTopClips(campaign);
  const topViews = topClips[0]?.views ?? 0;
  const enhancedOpp = computeEnhancedOpportunityScore({
    budgetRemaining: campaign.budgetRemaining,
    budgetRemainingPercent: campaign.budgetRemainingPercent,
    cpmRate: campaign.cpmRate,
    startDate: campaign.startDate,
    videos: topClips,
    viewsToBeatTop5: campaign.viewsToBeatTop5 ?? campaign.kpis?.viewsToBeat5th,
    aiBanned: campaign.rules?.aiBanned,
  });
  const oppScore =
    typeof campaign.opportunityScore === 'number' && Number.isFinite(campaign.opportunityScore)
      ? Math.max(campaign.opportunityScore, enhancedOpp.score)
      : enhancedOpp.score;

  const hasHealthyBudget =
    (pct !== null && pct >= 50) ||
    (typeof campaign.budgetRemaining === 'number' && campaign.budgetRemaining >= 2500);

  if (oppScore >= 65 || topViews >= 50_000 || hasHealthyBudget) {
    return 'hyped';
  }

  return 'idle';
}

export function buildSliceBubbleLine(params: {
  activeCampaign: Campaign | null;
  mood: SliceEdgeMood;
  rotationIndex: number;
}): string {
  const { activeCampaign, mood, rotationIndex } = params;

  if (mood === 'thinking') {
    return 'Scanning campaign brief rules, Compliance Kit, and Top 5 clips...';
  }

  if (!activeCampaign) {
    return SLICE_GENERAL_CLIPPING_TIPS[
      Math.abs(rotationIndex) % SLICE_GENERAL_CLIPPING_TIPS.length
    ];
  }

  const pct =
    typeof activeCampaign.budgetRemainingPercent === 'number' &&
    Number.isFinite(activeCampaign.budgetRemainingPercent)
      ? Math.max(0, Math.round(activeCampaign.budgetRemainingPercent))
      : null;
  const budgetUsd =
    typeof activeCampaign.budgetRemaining === 'number' &&
    Number.isFinite(activeCampaign.budgetRemaining)
      ? Math.max(0, Math.round(activeCampaign.budgetRemaining))
      : null;
  const cpm =
    typeof activeCampaign.cpmRate === 'number' &&
    Number.isFinite(activeCampaign.cpmRate) &&
    activeCampaign.cpmRate > 0
      ? activeCampaign.cpmRate
      : null;

  const topClips = getQualifyingTopClips(activeCampaign);
  const topViews = topClips[0]?.views ?? 0;
  const dealbreakers = detectStrictDealbreakers(activeCampaign);

  const candidates: string[] = [];

  if (pct !== null && pct <= 15) {
    const budgetText =
      budgetUsd !== null ? `$${budgetUsd.toLocaleString('en-US')} (${pct}%)` : `${pct}%`;
    candidates.push(
      `Only ${budgetText} left in this pool. Check a fresher campaign before spending time editing.`
    );
  }

  if (dealbreakers.hasHiddenLikesRule) {
    candidates.push(
      'Watch out: hidden likes mean automatic rejection on this brief. Click to review rules.'
    );
  } else if (dealbreakers.hasPinnedCommentRule || dealbreakers.hasBioUrlRule) {
    candidates.push(
      'Watch out: this brief requires a strict bio URL or pinned comment. Click to review rules.'
    );
  }

  if (topViews >= 50_000) {
    const cpmPart = cpm !== null ? ` at $${cpm.toFixed(2)} CPM` : '';
    candidates.push(
      `${formatCompactViews(topViews)} views on the #1 clip${cpmPart}. Click me to break down its 3-second hook.`
    );
  }

  if (cpm !== null) {
    const cleanTitle = stripSliceEmojis(activeCampaign.title).slice(0, 42);
    candidates.push(
      `${cleanTitle || 'This brief'} pays $${cpm.toFixed(2)} CPM. Ask me to summarize dealbreakers or write 3 hooks.`
    );
  }

  if (candidates.length === 0) {
    candidates.push(
      'Brief loaded. Click me to check prohibited rules, Compliance Kit tags, or 3-second hooks.'
    );
  }

  return stripSliceEmojis(
    candidates[Math.abs(rotationIndex) % candidates.length]
  );
}

export function buildSliceCampaignContextPayload(
  campaign: Campaign | null
): SliceStudioContext['activeCampaign'] {
  if (!campaign) return null;

  const kitMentions = sanitizeComplianceKitMentions(
    dedupeNormalizedHandles([
      ...(campaign.searchStrategy?.complianceKitMentions || []),
      ...(campaign.rules?.requiredHandles || []),
    ])
  );
  const kitHashtags = sanitizeComplianceKitHashtags(
    campaign.adminOverrideHashtags && campaign.adminOverrideHashtags.length > 0
      ? campaign.adminOverrideHashtags
      : campaign.searchStrategy?.complianceKitHashtags &&
        campaign.searchStrategy.complianceKitHashtags.length > 0
      ? campaign.searchStrategy.complianceKitHashtags
      : campaign.rules?.mandatoryHashtags || []
  );

  const primaryBioUrl = selectPrimaryRequiredBioUrl(campaign.rules?.requiredBioUrls);
  const readyKit = buildReadyToPostCaption(campaign, 'TikTok');
  const topClips = getQualifyingTopClips(campaign).slice(0, 5);
  const totalTop5ViewsPerDay = topClips.reduce(
    (sum, clip) => sum + computeVideoViewsPerDay(clip),
    0
  );
  const avgTop5ViewsPerDay = topClips.length > 0 ? totalTop5ViewsPerDay / topClips.length : 0;
  const burn =
    campaign.budgetBurn ||
    computeBudgetBurnVelocity({
      remainingBudget: campaign.budgetRemaining,
      budgetPercent: campaign.budgetRemainingPercent,
      cpmRate: campaign.cpmRate,
      totalTop5ViewsPerDay,
      avgTop5ViewsPerDay,
    });
  const sourceAssetUrls = findSourceFootageAssets(campaign.materials || [])
    .map((asset) => asset.url)
    .filter((u) => /^https?:\/\//i.test(u));

  const combinedRules = [
    ...(campaign.rules?.contentRules || []).map((r) => stripSliceEmojis(r.text)),
    ...(campaign.rules?.prohibitedContent || []).map(
      (r) => `PROHIBITED: ${stripSliceEmojis(r.text)}`
    ),
    ...(campaign.rules?.aiBanReasons || []).map((r) => `AI BAN: ${stripSliceEmojis(r)}`),
    ...(campaign.rules?.otherRequirements || []).map((r) => stripSliceEmojis(r.text)),
    ...(campaign.rules?.pinnedCommentRule
      ? [`Pinned comment required: ${stripSliceEmojis(campaign.rules.pinnedCommentRule)}`]
      : []),
    ...(campaign.rules?.bioRule?.requiredBioText
      ? [`Required bio text: ${stripSliceEmojis(campaign.rules.bioRule.requiredBioText)}`]
      : []),
    ...(readyKit.caption
      ? [`Compliance Kit caption: ${stripSliceEmojis(readyKit.caption).slice(0, 180)}`]
      : []),
    ...topClips.map(
      (clip, idx) =>
        `Top #${idx + 1} clip (${clip.platform}): ${stripSliceEmojis(
          clip.authorHandle
        )} with ${formatCompactViews(clip.views)} views - "${stripSliceEmojis(
          clip.caption || clip.title || ''
        ).slice(0, 110)}"`
    ),
  ].filter(Boolean);

  return {
    title: stripSliceEmojis(campaign.title),
    cpm: campaign.cpmRate,
    remainingBudget: campaign.budgetRemaining,
    budgetRemainingPercent: campaign.budgetRemainingPercent,
    maxPayoutPerClip: campaign.maxPayoutPerClip,
    estBurnDollarsPerHour: burn.dollarsPerHour,
    estBurnPercentPerHour: burn.percentPerHour,
    estimatedHoursLeft: burn.estimatedHoursLeft,
    allowedPlatforms: normalizeAllowedPlatforms(campaign.allowedPlatforms),
    cutoffDate: campaign.startDate,
    rules: combinedRules,
    requiredTags: [...kitHashtags, ...kitMentions],
    bioUrl:
      campaign.rules?.bioRule?.requiredBioUrl ||
      primaryBioUrl ||
      campaign.rules?.requiredBioUrls?.[0]?.url,
    bioTextRule: campaign.rules?.bioRule?.requiredBioText
      ? stripSliceEmojis(campaign.rules.bioRule.requiredBioText)
      : undefined,
    pinnedCommentRule: campaign.rules?.pinnedCommentRule
      ? stripSliceEmojis(campaign.rules.pinnedCommentRule)
      : undefined,
    sourceAssetUrls: sourceAssetUrls.slice(0, 5),
    topClipsSummary: topClips.map((clip) => ({
      platform: clip.platform,
      authorHandle: stripSliceEmojis(clip.authorHandle),
      views: Math.max(0, Number(clip.views) || 0),
      viewsPerDay: Math.round(computeVideoViewsPerDay(clip)),
      caption: stripSliceEmojis(clip.caption || clip.title || '').slice(0, 120),
    })),
  };
}
