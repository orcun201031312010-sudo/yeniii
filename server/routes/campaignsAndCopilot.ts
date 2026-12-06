import type { RequestHandler } from 'express';
import { Router } from 'express';
import multer from 'multer';
import type {
  BatchScanItem,
  BatchScanResponse,
  Campaign,
  DiscoverCampaignsResponse,
  DiscoveredCatalogCampaign,
  PreflightCheckInput,
  RadarCampaign,
} from '../../shared/types';
import {
  buildRadarCampaignSummary,
  calculateCampaignOpportunityScore,
  computeCampaignChannelFit,
  computeEnhancedOpportunityScore,
  extractOfficialBrandSlugs,
  hasStripWorthyTitleSuffix,
  inferRecurringHashtagsFromClips,
  isBlacklistedHashtag,
  isDomainLikeHandle,
  isGenericBroadHashtag,
  isOfficialBrandCreatorHandle,
  isBioTextRuleLine,
  mergeRules,
  normalizeAllowedPlatforms,
  normalizeCampaignSlug,
  normalizeContentRewardsUrl,
  runPreflightCheck,
  stableUrlHash,
} from '../../shared/engine';
import {
  appendActivity,
  CREDIT_ACTION_COSTS,
  type ClipfyDatabase,
  chargeCreditsAtomic,
  completeActivationStep,
  extractClientIp,
  getCampaignBudgetMetrics,
  getDbSnapshot,
  incrementCacheHitSaved,
  mutateDb,
  notifyWatchersOfLowBudget,
  recordBudgetSnapshot,
  recordCookieHealthAlert,
  recordFreshCampaignScanUsage,
  recordUserClipperStreak,
  refundCreditsAtomic,
  resolveCampaignSnapshotKey,
  resolveDailyScanQuota,
  resolveEffectivePlanTier,
  sortPublicAuditFeed,
  toPublicUser,
  toSanitizedPublicAuditItem,
  touchUserActivity,
  unlockPendingReferralBonusForUser,
  upsertPublicAuditFeedEntry,
} from '../db';
import {
  analyzeFileWithGemini,
  auditSubmissionRejectionShield,
  evaluateClipsComplianceWithGemini,
  generateCopilotReply,
  generateHookAndCapCutStudio,
  getGeminiClient,
} from '../gemini';
import { type AuthedRequest, requireAuth } from '../middleware/auth';
import {
  analyzeRateLimiter,
  createRateLimiter,
  folderAndClipRateLimiter,
  freshAnalyzeRateLimiterController,
} from '../middleware/rateLimit';
import { stripServerEmojis, withUpstreamTimeout } from '../security/sliceGuard';
import { assertSafeExternalUrl, SsrfValidationError } from '../security/ssrf';
import { withUserCreditLock } from '../security/userMutex';
import {
  discoverLiveContentRewardsCatalog,
  discoverPublicContentRewardsCampaigns,
  fetchAndParseCampaign,
  isGenericSiteShellCopy,
} from '../services/contentRewards';
import {
  applyUniversalVideoGate,
  fetchLivePostMetrics,
  fetchManualVideoMetadata,
  isApifyQuotaOrBillingError,
  runCompetitorDiscovery,
  sanitizeProviderError,
} from '../services/discovery';
import { buildPublicReviewsPayload } from './reviews';
import { getPublicSnapshotHandler } from './snapshots';

export const campaignsRouter = Router();
export const copilotRouter = Router();
export const activitiesRouter = Router();
export const publicRouter = Router();
export const analyzeBatchRouter = Router();

const CONTENT_REWARDS_ALLOWED_HOSTS = [
  'contentrewards.com',
  'www.contentrewards.com',
];

const SOCIAL_VIDEO_ALLOWED_HOSTS = [
  'tiktok.com',
  'www.tiktok.com',
  'youtube.com',
  'www.youtube.com',
  'youtu.be',
  'instagram.com',
  'www.instagram.com',
];

const inFlightCampaignScans = new Map<string, Promise<Campaign>>();

export function clearInFlightCampaignScans(): void {
  inFlightCampaignScans.clear();
}

interface CampaignRouteDeps {
  executePipelineFn: typeof executeCampaignPipeline;
  hookStudioFn: typeof generateHookAndCapCutStudio;
  rejectionShieldFn: typeof auditSubmissionRejectionShield;
  pipelineTimeoutMs: number;
  aiTimeoutMs: number;
}

const DEFAULT_PIPELINE_TIMEOUT_MS = 120_000;
const DEFAULT_AI_TIMEOUT_MS = 45_000;

let activeCampaignRouteDeps: CampaignRouteDeps = {
  executePipelineFn: (params) => executeCampaignPipeline(params),
  hookStudioFn: (params) => generateHookAndCapCutStudio(params),
  rejectionShieldFn: (params) => auditSubmissionRejectionShield(params),
  pipelineTimeoutMs: DEFAULT_PIPELINE_TIMEOUT_MS,
  aiTimeoutMs: DEFAULT_AI_TIMEOUT_MS,
};

export function configureCampaignRouteDepsForTest(
  overrides?: Partial<CampaignRouteDeps> | null
): void {
  activeCampaignRouteDeps = {
    executePipelineFn:
      overrides?.executePipelineFn || ((params) => executeCampaignPipeline(params)),
    hookStudioFn:
      overrides?.hookStudioFn || ((params) => generateHookAndCapCutStudio(params)),
    rejectionShieldFn:
      overrides?.rejectionShieldFn ||
      ((params) => auditSubmissionRejectionShield(params)),
    pipelineTimeoutMs:
      overrides?.pipelineTimeoutMs && overrides.pipelineTimeoutMs > 0
        ? overrides.pipelineTimeoutMs
        : DEFAULT_PIPELINE_TIMEOUT_MS,
    aiTimeoutMs:
      overrides?.aiTimeoutMs && overrides.aiTimeoutMs > 0
        ? overrides.aiTimeoutMs
        : DEFAULT_AI_TIMEOUT_MS,
  };
}

publicRouter.get('/audit-feed', (_req, res) => {
  const db = getDbSnapshot();
  const visible = (db.publicAuditFeed || []).filter((item) => !item.hidden);
  const feed = sortPublicAuditFeed(visible).map(toSanitizedPublicAuditItem);
  const paidCount = (db.users || []).filter(
    (u) => resolveEffectivePlanTier(db, u).planTier !== 'free'
  ).length;
  const foundingSpotsClaimed = Math.min(49, 38 + paidCount);
  res.json({ feed, foundingSpotsClaimed });
});

publicRouter.get('/reviews', (_req, res) => {
  const db = getDbSnapshot();
  res.json(buildPublicReviewsPayload(db));
});

publicRouter.get('/snapshots/:token', getPublicSnapshotHandler);

const CACHE_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours
export const REFRESH_COOLDOWN_MS = 60 * 1000; // 60 seconds
const lastResearchAtByUser = new Map<string, number>();

export function checkCampaignRefreshCooldown(
  db: ClipfyDatabase,
  campaignSlug: string,
  isAdmin: boolean,
  nowMs = Date.now()
): { blocked: boolean; retryAfterSeconds: number } {
  if (isAdmin) {
    return { blocked: false, retryAfterSeconds: 0 };
  }
  const lastIso = db.campaignRefreshCooldowns?.[campaignSlug];
  if (!lastIso) {
    return { blocked: false, retryAfterSeconds: 0 };
  }
  const lastMs = Date.parse(lastIso);
  if (!Number.isFinite(lastMs)) {
    return { blocked: false, retryAfterSeconds: 0 };
  }
  const elapsedMs = nowMs - lastMs;
  if (elapsedMs < REFRESH_COOLDOWN_MS) {
    return {
      blocked: true,
      retryAfterSeconds: Math.max(1, Math.ceil((REFRESH_COOLDOWN_MS - elapsedMs) / 1000)),
    };
  }
  return { blocked: false, retryAfterSeconds: 0 };
}

const hookStudioRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 25,
  message: 'AI Hook Studio rate limit reached. Please wait a moment before generating more hooks.',
});

const shieldRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 25,
  message: 'Rejection Shield rate limit reached. Please wait a moment before running another audit.',
});

export function clearUserResearchCooldown(userId: string): void {
  lastResearchAtByUser.delete(userId);
}

export function buildDeduplicatedRadarList(db: ClipfyDatabase): RadarCampaign[] {
  const byCrId = new Map<string, Campaign>();
  const ordered = [...db.campaigns].sort(
    (a, b) =>
      Date.parse(b.cachedAt || b.updatedAt) -
      Date.parse(a.cachedAt || a.updatedAt)
  );
  for (const camp of ordered) {
    const key = camp.crCampaignId || camp.id;
    if (!byCrId.has(key)) {
      byCrId.set(key, camp);
    }
  }
  return Array.from(byCrId.values())
    .map(buildRadarCampaignSummary)
    .sort((a, b) => b.opportunityScore - a.opportunityScore);
}

const uploadMemory = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

const ALLOWED_DOC_VIDEO_MIMES = new Map<string, string>([
  ['application/pdf', 'application/pdf'],
  [
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ],
  [
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ],
  [
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ],
  ['text/plain', 'text/plain'],
  ['video/mp4', 'video/mp4'],
  ['video/quicktime', 'video/quicktime'],
  ['video/webm', 'video/webm'],
]);

function resolveMimeType(
  originalName: string,
  incomingMime: string
): string | null {
  if (ALLOWED_DOC_VIDEO_MIMES.has(incomingMime)) {
    return ALLOWED_DOC_VIDEO_MIMES.get(incomingMime)!;
  }
  const lower = originalName.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.docx'))
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (lower.endsWith('.xlsx'))
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (lower.endsWith('.pptx'))
    return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  if (lower.endsWith('.txt')) return 'text/plain';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.webm')) return 'video/webm';
  return null;
}

campaignsRouter.use(requireAuth);
copilotRouter.use(requireAuth);
activitiesRouter.use(requireAuth);
analyzeBatchRouter.use(requireAuth);

function resolveStrictMatchTerms(campaign: Partial<Campaign>): string[] {
  if (
    Array.isArray(campaign.strictMatchTerms) &&
    campaign.strictMatchTerms.length > 0
  ) {
    return campaign.strictMatchTerms;
  }
  const fallback = [
    ...(campaign.subjectEntities || []),
    ...(campaign.rules?.requiredHandles || []),
    ...(campaign.rules?.mandatoryHashtags || []).filter(
      (t) => !isGenericBroadHashtag(t) && !isBlacklistedHashtag(t)
    ),
  ]
    .map((t) => t.trim())
    .filter(Boolean);
  return Array.from(new Set(fallback));
}

export function sanitizeCampaignForDisplay(
  campaign: Campaign,
  db?: ClipfyDatabase
): Campaign {
  let cleanRules = campaign.rules ? mergeRules(campaign.rules, {}) : campaign.rules;

  const officialSlugs = extractOfficialBrandSlugs(cleanRules, {
    title: campaign.title,
    summary: campaign.summary,
  });

  const campaignTotalViews =
    typeof campaign.campaignTotalViews === 'number' &&
    Number.isFinite(campaign.campaignTotalViews)
      ? campaign.campaignTotalViews
      : undefined;
  const impliedTopClipViews =
    typeof campaign.impliedTopClipViews === 'number' &&
    Number.isFinite(campaign.impliedTopClipViews) &&
    campaign.impliedTopClipViews > 0
      ? campaign.impliedTopClipViews
      : undefined;

  const filterVideos = (list?: Campaign['videos']) => {
    if (campaignTotalViews === 0) return [];
    return (list || []).filter((v) => {
      const views = Number(v.views || 0);
      if (!Number.isFinite(views) || views <= 0) return false;
      if (
        campaignTotalViews !== undefined &&
        campaignTotalViews > 0 &&
        views > campaignTotalViews
      ) {
        return false;
      }
      if (impliedTopClipViews !== undefined && views > impliedTopClipViews * 1.5) {
        return false;
      }
      return v.isManualLink || !isOfficialBrandCreatorHandle(v, officialSlugs);
    });
  };

  const rawTop =
    Array.isArray(campaign.topVideos) && campaign.topVideos.length > 0
      ? campaign.topVideos
      : campaign.videos || [];
  const filteredVideos = filterVideos(campaign.videos);
  const filteredTopVideos = filterVideos(rawTop).slice(0, 5);

  let cleanKpis = campaign.kpis;
  let cleanViewsToBeatTop5 = campaign.viewsToBeatTop5;
  if (
    campaignTotalViews === 0 ||
    filteredTopVideos.length !== rawTop.length ||
    filteredVideos.length !== (campaign.videos || []).length
  ) {
    const qualifying = filteredTopVideos
      .filter((v) => v.verificationTier !== 'rejected')
      .sort((a, b) => (b.views || 0) - (a.views || 0));
    const bestVideoViews = qualifying[0]?.views ?? 0;
    const viewsToBeat5th =
      qualifying.length >= 5
        ? qualifying[4].views
        : qualifying[qualifying.length - 1]?.views ?? 0;
    let medianViews = 0;
    if (qualifying.length > 0) {
      const mid = Math.floor(qualifying.length / 2);
      medianViews =
        qualifying.length % 2 === 1
          ? qualifying[mid].views
          : Math.round((qualifying[mid - 1].views + qualifying[mid].views) / 2);
    }
    const withPositive = qualifying.filter((v) => v.views > 0);
    const avgEngagement =
      withPositive.length > 0
        ? Number(
            (
              withPositive.reduce((acc, v) => acc + v.engagementRate, 0) /
              withPositive.length
            ).toFixed(1)
          )
        : 0;
    cleanKpis = {
      viewsToBeat5th,
      medianViews,
      bestVideoViews,
      avgEngagement,
    };
    cleanViewsToBeatTop5 = viewsToBeat5th;
  }

  const cleanPlatformStats = (campaign.platformStats || []).map((s) => {
    if (!s.errorMessage) return s;
    const cleanMsg = sanitizeProviderError(s.errorMessage);
    if (isApifyQuotaOrBillingError(s.errorMessage)) {
      return {
        ...s,
        discoverySource: s.discoverySource || 'web_fallback',
        quotaLimited: true,
        fallbackReason: 'Quota Limit',
        errorMessage: undefined,
      };
    }
    return { ...s, errorMessage: cleanMsg };
  });
  const base: Campaign = {
    ...campaign,
    rules: cleanRules,
    videos: filteredVideos,
    ...(campaign.topVideos ? { topVideos: filteredTopVideos } : {}),
    kpis: cleanKpis,
    viewsToBeatTop5: cleanViewsToBeatTop5,
    platformStats: cleanPlatformStats,
  };
  if (db) {
    base.budgetBurn = getCampaignBudgetMetrics(db, base);
  }
  return base;
}

campaignsRouter.get('/', (req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const list = db.campaigns
    .filter((c) => c.userId === req.user!.id)
    .sort((a, b) => {
      const pinDiff = (b.isPinned ? 1 : 0) - (a.isPinned ? 1 : 0);
      if (pinDiff !== 0) return pinDiff;
      return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    })
    .map((c) => sanitizeCampaignForDisplay(c, db));
  res.json({ campaigns: list });
});

// Declared BEFORE /:id so static paths are never matched as a campaign id
campaignsRouter.get('/workspace-meta', (req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const isStaff = Boolean(req.user?.is_admin || req.user?.isModerator);
  res.json({
    featuredCampaigns: db.systemConfig.featuredCampaigns || [],
    announcement: db.systemConfig.announcement || null,
    ...(isStaff
      ? {
          cookieAuthAlert: db.systemConfig.cookieAuthAlert || null,
          botStatus: db.systemConfig.botStatus,
        }
      : {}),
  });
});

campaignsRouter.get('/radar', (_req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  res.json({ radarCampaigns: buildDeduplicatedRadarList(db) });
});

export const DISCOVER_CATALOG_CACHE_TTL_MS = 45 * 60 * 1000; // 45 minutes
export const DISCOVER_CATALOG_REFRESH_COOLDOWN_MS = 15 * 60 * 1000; // 15 minutes

function buildFallbackCatalogFromDb(db: ClipfyDatabase): {
  campaigns: DiscoveredCatalogCampaign[];
  source: 'cached_fallback' | 'featured_fallback';
} {
  const prevCached = db.discoveredCatalogCache?.campaigns;
  if (Array.isArray(prevCached) && prevCached.length > 0) {
    return {
      campaigns: prevCached.map((item) => ({
        ...item,
        source: 'cache' as const,
      })),
      source: 'cached_fallback',
    };
  }

  const bySlug = new Map<string, DiscoveredCatalogCampaign>();
  const radar = buildDeduplicatedRadarList(db);
  for (const r of radar) {
    const slug = normalizeCampaignSlug(r.crCampaignId || r.url || r.id);
    if (!slug || bySlug.has(slug)) continue;
    const remainingBudget =
      typeof r.budgetRemaining === 'number' && Number.isFinite(r.budgetRemaining)
        ? r.budgetRemaining
        : 0;
    const estTotal =
      typeof r.budgetRemainingPercent === 'number' &&
      r.budgetRemainingPercent > 0 &&
      remainingBudget > 0
        ? Math.round((remainingBudget / r.budgetRemainingPercent) * 100)
        : remainingBudget;
    bySlug.set(slug, {
      id: r.crCampaignId || slug,
      title: r.title,
      url: r.url,
      cpmRate: r.cpmRate,
      remainingBudget,
      totalBudget: Math.max(estTotal, remainingBudget),
      budgetLeftPct:
        typeof r.budgetRemainingPercent === 'number'
          ? Math.max(0, Math.min(100, Math.round(r.budgetRemainingPercent)))
          : 0,
      allowedPlatforms: normalizeAllowedPlatforms(r.allowedPlatforms),
      categoryTag: 'Creator Clips',
      summary: r.summary,
      aiBanned: r.aiBanned,
      mandatoryHashtags: r.mandatoryHashtags,
      source: 'cache',
    });
  }

  for (const feat of db.systemConfig.featuredCampaigns || []) {
    const m = (feat.url || '').match(/\/campaigns\/([a-zA-Z0-9_-]+)/i);
    const id = m?.[1] || normalizeCampaignSlug(feat.id || feat.title);
    const slug = normalizeCampaignSlug(id);
    if (!slug || bySlug.has(slug)) continue;
    const cpmMatch = (feat.cpmBadge || '').match(/(\d+(?:\.\d+)?)/);
    const cpmRate = cpmMatch?.[1] ? Number(cpmMatch[1]) : 1.5;
    bySlug.set(slug, {
      id,
      title: feat.title,
      url: feat.url,
      cpmRate: Number.isFinite(cpmRate) ? cpmRate : 1.5,
      remainingBudget: 0,
      totalBudget: 0,
      budgetLeftPct: 0,
      allowedPlatforms: ['tiktok', 'youtube', 'instagram'],
      categoryTag: feat.tag || 'Featured',
      source: 'featured',
    });
  }

  return {
    campaigns: Array.from(bySlug.values()),
    source: 'featured_fallback',
  };
}

export function createDiscoverCatalogHandler(
  discoverFn: typeof discoverLiveContentRewardsCatalog = discoverLiveContentRewardsCatalog
): RequestHandler {
  return async (req: AuthedRequest, res) => {
    try {
      const db = getDbSnapshot();
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const isAdmin = Boolean(req.user?.is_admin);
      const refreshRequested =
        req.query.refresh === 'true' || req.query.refresh === '1';

      const cacheEntry = db.discoveredCatalogCache;
      const lastRefreshAnchor =
        cacheEntry?.lastManualRefreshAt || cacheEntry?.cachedAt;
      const lastRefreshMs = lastRefreshAnchor ? Date.parse(lastRefreshAnchor) : NaN;
      const nextRefreshMs = Number.isFinite(lastRefreshMs)
        ? lastRefreshMs + DISCOVER_CATALOG_REFRESH_COOLDOWN_MS
        : nowMs;
      const nextRefreshAvailableAt =
        nextRefreshMs > nowMs ? new Date(nextRefreshMs).toISOString() : null;

      // 15-minute cooldown on manual ?refresh=true requests (bypassed for admins)
      if (refreshRequested && !isAdmin && Number.isFinite(lastRefreshMs)) {
        const elapsed = nowMs - lastRefreshMs;
        if (elapsed < DISCOVER_CATALOG_REFRESH_COOLDOWN_MS) {
          const retryAfterSeconds = Math.max(
            1,
            Math.ceil((DISCOVER_CATALOG_REFRESH_COOLDOWN_MS - elapsed) / 1000)
          );
          const minsLeft = Math.ceil(retryAfterSeconds / 60);
          res.status(429).json({
            ok: false,
            error: `Live feed refresh cooldown active. Try again in ${minsLeft} min (${retryAfterSeconds}s).`,
            retryAfterSeconds,
            lastSyncedAt: cacheEntry?.cachedAt || null,
            nextRefreshAvailableAt: new Date(nextRefreshMs).toISOString(),
          });
          return;
        }
      }

      // 45-minute global Supabase/memory cache hit when not manually refreshing
      if (
        !refreshRequested &&
        cacheEntry &&
        Array.isArray(cacheEntry.campaigns) &&
        cacheEntry.campaigns.length > 0 &&
        Number.isFinite(Date.parse(cacheEntry.cachedAt)) &&
        nowMs - Date.parse(cacheEntry.cachedAt) < DISCOVER_CATALOG_CACHE_TTL_MS
      ) {
        const payload: DiscoverCampaignsResponse = {
          ok: true,
          campaigns: cacheEntry.campaigns,
          cached: true,
          cookieNeedsRefresh: Boolean(cacheEntry.cookieNeedsRefresh),
          lastSyncedAt: cacheEntry.cachedAt,
          nextRefreshAvailableAt,
          source: cacheEntry.source || 'live',
        };
        res.json(payload);
        return;
      }

      // Live fetch ONLY from contentrewards.com (zero Apify spend)
      const liveResult = await discoverFn(db.systemConfig);
      if (liveResult.campaigns.length > 0) {
        await mutateDb((mDb) => {
          mDb.discoveredCatalogCache = {
            campaigns: liveResult.campaigns,
            cachedAt: nowIso,
            lastManualRefreshAt: refreshRequested
              ? nowIso
              : mDb.discoveredCatalogCache?.lastManualRefreshAt || nowIso,
            cookieNeedsRefresh: false,
            source: 'live',
          };
          mDb.systemConfig.cookieAuthAlert = null;
        });

        const payload: DiscoverCampaignsResponse = {
          ok: true,
          campaigns: liveResult.campaigns,
          cached: false,
          cookieNeedsRefresh: false,
          lastSyncedAt: nowIso,
          nextRefreshAvailableAt: new Date(
            nowMs + DISCOVER_CATALOG_REFRESH_COOLDOWN_MS
          ).toISOString(),
          source: 'live',
        };
        res.json(payload);
        return;
      }

      // Graceful fallback when 401/403 or zero items returned
      const fallback = buildFallbackCatalogFromDb(db);
      const fallbackSyncedAt = cacheEntry?.cachedAt || nowIso;

      await mutateDb((mDb) => {
        if (
          liveResult.httpStatus === 401 ||
          liveResult.httpStatus === 403 ||
          liveResult.cookieNeedsRefresh
        ) {
          const statusCode: 401 | 403 = liveResult.httpStatus === 403 ? 403 : 401;
          recordCookieHealthAlert(mDb, {
            statusCode,
            botStatus:
              liveResult.httpStatus === 401 || liveResult.httpStatus === 403
                ? 'rejected'
                : 'expired',
            message: stripServerEmojis(
              liveResult.error ||
                `Content Rewards returned HTTP ${statusCode} or a login wall during catalog discovery. Update CONTENTREWARDS_COOKIE in Admin Console.`
            ),
            sourceUrl: 'https://contentrewards.com/discover',
          });
        }
        if (mDb.discoveredCatalogCache?.campaigns?.length) {
          mDb.discoveredCatalogCache.cookieNeedsRefresh = liveResult.cookieNeedsRefresh;
          if (refreshRequested) {
            mDb.discoveredCatalogCache.lastManualRefreshAt = nowIso;
          }
        } else {
          mDb.discoveredCatalogCache = {
            campaigns: fallback.campaigns,
            cachedAt: fallbackSyncedAt,
            lastManualRefreshAt: nowIso,
            cookieNeedsRefresh: liveResult.cookieNeedsRefresh,
            source: fallback.source,
          };
        }
      });

      const payload: DiscoverCampaignsResponse = {
        ok: true,
        campaigns: fallback.campaigns,
        cached: true,
        cookieNeedsRefresh: liveResult.cookieNeedsRefresh,
        lastSyncedAt: fallbackSyncedAt,
        nextRefreshAvailableAt: refreshRequested
          ? new Date(nowMs + DISCOVER_CATALOG_REFRESH_COOLDOWN_MS).toISOString()
          : nextRefreshAvailableAt,
        source: fallback.source,
      };
      res.json(payload);
    } catch (err) {
      const db = getDbSnapshot();
      const fallback = buildFallbackCatalogFromDb(db);
      res.json({
        ok: true,
        campaigns: fallback.campaigns,
        cached: true,
        cookieNeedsRefresh: true,
        lastSyncedAt: db.discoveredCatalogCache?.cachedAt || null,
        nextRefreshAvailableAt: null,
        source: fallback.source,
        error:
          err instanceof Error
            ? err.message
            : 'Unable to sync live campaigns.',
      });
    }
  };
}

campaignsRouter.get('/discover', createDiscoverCatalogHandler());

campaignsRouter.post('/watch-slug', async (req: AuthedRequest, res) => {
  const { slug, url } = (req.body || {}) as { slug?: string; url?: string };
  const rawSlug =
    (typeof slug === 'string' && slug.trim()) ||
    (typeof url === 'string' && url.match(/\/campaigns\/([a-zA-Z0-9_-]+)/i)?.[1]) ||
    '';
  const normalizedSlug = normalizeCampaignSlug(rawSlug);
  if (!normalizedSlug) {
    res.status(400).json({ ok: false, error: 'A valid campaign slug is required.' });
    return;
  }

  try {
    const result = await mutateDb((db) => {
      const user = db.users.find((u) => u.id === req.user!.id);
      if (!user) throw new Error('User not found.');

      const current = Array.isArray(user.watchedCampaignSlugs)
        ? user.watchedCampaignSlugs
        : [];
      const alreadyWatched = current.includes(normalizedSlug);

      user.watchedCampaignSlugs = alreadyWatched
        ? current.filter((s) => s !== normalizedSlug)
        : [...current, normalizedSlug];

      if (!alreadyWatched) {
        const matched = db.campaigns.find(
          (c) =>
            normalizeCampaignSlug(c.campaignSlug || c.crCampaignId || c.id) ===
            normalizedSlug
        );
        if (matched) {
          notifyWatchersOfLowBudget(db, matched);
        }
      }

      return {
        watched: !alreadyWatched,
        watchedCampaignSlugs: user.watchedCampaignSlugs,
        user: toPublicUser(user, db),
      };
    });

    res.json(result);
  } catch (err) {
    res.status(404).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to update watchlist.',
    });
  }
});

campaignsRouter.post('/radar/discover', async (_req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const cached = buildDeduplicatedRadarList(db);
  const existingCrIds = new Set(cached.map((c) => c.crCampaignId));

  const publicDiscovered = await discoverPublicContentRewardsCampaigns(
    db.systemConfig
  );
  const merged = [
    ...cached,
    ...publicDiscovered.filter((item) => !existingCrIds.has(item.crCampaignId)),
  ].sort((a, b) => b.opportunityScore - a.opportunityScore);

  res.json({
    radarCampaigns: merged,
    discoveredNewCount: publicDiscovered.filter(
      (item) => !existingCrIds.has(item.crCampaignId)
    ).length,
  });
});

campaignsRouter.get('/:id', (req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const campaign = db.campaigns.find(
    (c) =>
      c.id === req.params.id && (c.userId === req.user!.id || req.user!.is_admin)
  );
  if (!campaign) {
    res.status(404).json({ error: 'Campaign not found.' });
    return;
  }
  res.json({ campaign: sanitizeCampaignForDisplay(campaign, db) });
});

function applyBotUpdatesAndOverrides(params: {
  db: ClipfyDatabase;
  campaignRecord: Campaign;
  scraped: Awaited<ReturnType<typeof fetchAndParseCampaign>>;
  discoveryGeminiCallCount?: number;
}) {
  const { db, campaignRecord, scraped, discoveryGeminiCallCount } = params;

  // Apply bot status updates back to botPool
  if (Array.isArray(db.systemConfig.botPool) && scraped.botStatusUpdates.length > 0) {
    for (const upd of scraped.botStatusUpdates) {
      const target = db.systemConfig.botPool.find((b) => b.id === upd.botId);
      if (!target) continue;
      target.status = upd.status;
      target.lastCheckedAt = upd.lastCheckedAt;
      if (upd.lastError) target.lastError = upd.lastError;
      else if (upd.status === 'active') delete target.lastError;
      if (upd.incrementSuccess) {
        target.successCount = (target.successCount || 0) + 1;
      }
      if (upd.updatedCookiesEncrypted) {
        target.cookiesEncrypted = upd.updatedCookiesEncrypted;
      }
      if (upd.updatedCookieSummary) {
        target.cookieSummary = upd.updatedCookieSummary;
      }
    }
    const firstActive = db.systemConfig.botPool.find((b) => b.status === 'active');
    if (firstActive) {
      db.systemConfig.botCookiesEncrypted = firstActive.cookiesEncrypted;
      db.systemConfig.botCookieSummary = firstActive.cookieSummary;
      db.systemConfig.botStatus = 'active';
      db.systemConfig.cookieAuthAlert = null;
    } else if (db.systemConfig.botPool.length > 0) {
      recordCookieHealthAlert(db, {
        statusCode: 401,
        botStatus: 'expired',
        message:
          'All Content Rewards shared bot sessions expired or hit a login gate. Rotate CONTENTREWARDS_COOKIE in Admin Console.',
        sourceUrl: campaignRecord.url,
      });
    }
  }

  // Inherit any admin overrides stored on other records for the same crCampaignId
  const existingOverrideSource = db.campaigns.find(
    (c) =>
      c.crCampaignId === campaignRecord.crCampaignId &&
      (c.adminPinnedNote ||
        c.adminOverrideHashtags?.length ||
        c.adminBudgetStatus)
  );
  if (existingOverrideSource) {
    if (existingOverrideSource.adminPinnedNote) {
      campaignRecord.adminPinnedNote = existingOverrideSource.adminPinnedNote;
    }
    if (existingOverrideSource.adminOverrideHashtags?.length) {
      campaignRecord.adminOverrideHashtags = [
        ...existingOverrideSource.adminOverrideHashtags,
      ];
    }
    if (existingOverrideSource.adminBudgetStatus) {
      campaignRecord.adminBudgetStatus = existingOverrideSource.adminBudgetStatus;
    }
  }

  // Telemetry counter
  if (!db.systemConfig.telemetry) {
    db.systemConfig.telemetry = { geminiCalls: 0, crayoJobs: 0, cacheHits: 0 };
  }
  db.systemConfig.telemetry.geminiCalls +=
    (scraped.geminiCallCount || 0) + (discoveryGeminiCallCount || 0);
}

export async function executeCampaignPipeline(params: {
  userId: string;
  campaignId: string;
  rawUrl: string;
  existingCampaign?: Campaign;
  bypassCache?: boolean;
  auditFeedOptions?: {
    source?: 'admin_showcase' | 'user_audit';
    isFeatured?: boolean;
    hidden?: boolean;
  };
}): Promise<Campaign> {
  const snapshot = getDbSnapshot();
  const user = snapshot.users.find((u) => u.id === params.userId);
  if (!user) throw new Error('User not found.');

  let scraped: Awaited<ReturnType<typeof fetchAndParseCampaign>>;
  try {
    scraped = await fetchAndParseCampaign({
      rawUrl: params.rawUrl,
      userId: user.id,
      personalCookiesEncrypted: user.personalCrCookiesEncrypted,
      personalCrStatus: user.personalCrStatus,
      systemConfig: snapshot.systemConfig,
    });
  } catch (err) {
    const msg = stripServerEmojis(err instanceof Error ? err.message : '');
    const match = msg.match(/HTTP\s*(401|403)\b/i);
    const isAuthOrLoginWall =
      Boolean(match) ||
      msg.includes('BOT_AUTH_OR_GATED_ERROR') ||
      /(?:login\s*wall|auth\s*gate|session\s*expired|sign\s*in\s*required|unauthorized)/i.test(
        msg
      );
    if (isAuthOrLoginWall) {
      const code: 401 | 403 = match && Number(match[1]) === 403 ? 403 : 401;
      await mutateDb((mDb) => {
        recordCookieHealthAlert(mDb, {
          statusCode: code,
          botStatus: match ? 'rejected' : 'expired',
          message:
            msg ||
            `Content Rewards returned HTTP ${code} or a login wall during campaign scrape. Update CONTENTREWARDS_COOKIE in Admin Console.`,
          sourceUrl: params.rawUrl,
        });
      });
    }
    throw err;
  }

  const campaignSlug = normalizeCampaignSlug(scraped.crCampaignId);
  if (params.bypassCache) {
    await mutateDb((mDb) => {
      if (mDb.campaignCache) {
        delete mDb.campaignCache[campaignSlug];
      }
      if (mDb.topVideosBySlug?.[campaignSlug]) {
        const retainedManual = mDb.topVideosBySlug[campaignSlug].filter((v) =>
          Boolean(v.isManualLink)
        );
        if (retainedManual.length > 0) {
          mDb.topVideosBySlug[campaignSlug] = retainedManual;
        } else {
          delete mDb.topVideosBySlug[campaignSlug];
        }
      }
    });
  }
  const existingForSameSlug =
    params.existingCampaign &&
    normalizeCampaignSlug(params.existingCampaign.crCampaignId) === campaignSlug
      ? (params.existingCampaign.topVideos || params.existingCampaign.videos).filter(
          (v) => Boolean(v.isManualLink)
        )
      : [];

  let finalRules = mergeRules(scraped.rules, {});

  const allowedPlatforms = normalizeAllowedPlatforms(scraped.allowedPlatforms);

  const discovery = await runCompetitorDiscovery({
    campaignId: params.campaignId,
    campaignSlug,
    searchQueries: scraped.searchQueries,
    strictMatchTerms: scraped.strictMatchTerms,
    promotedEntities: scraped.promotedEntities,
    entitySearchTerms: scraped.entitySearchTerms,
    entityHashtags: scraped.entityHashtags,
    broadCategories: scraped.broadCategories,
    campaignTotalViews: scraped.economics.campaignTotalViews,
    impliedTopClipViews: scraped.economics.impliedTopClipViews,
    searchStrategy: scraped.searchStrategy,
    embeddedTopVideoUrls: scraped.embeddedTopVideoUrls,
    harvestedCreatorHandles: scraped.harvestedCreatorHandles,
    rules: finalRules,
    allowedPlatforms,
    startDate: scraped.startDate,
    systemConfig: snapshot.systemConfig,
    existingVideos: params.bypassCache
      ? existingForSameSlug.filter((v) => v.isManualLink)
      : existingForSameSlug,
    campaignContext: {
      title: scraped.title,
      summary: scraped.summary,
    },
  });

  const extraDiagnostics: string[] = [];

  const hasBlockedPlatform = discovery.platformStats.some(
    (p) => p.status === 'blocked'
  );
  const status: Campaign['status'] =
    scraped.cookieBlocked || hasBlockedPlatform ? 'partial' : 'done';

  const nowIso = new Date().toISOString();
  const viewsToBeatTop5 = discovery.kpis.viewsToBeat5th;
  const opportunityScore = calculateCampaignOpportunityScore({
    budgetRemaining: scraped.economics.budgetRemaining,
    budgetRemainingPercent: scraped.economics.budgetRemainingPercent,
    cpmRate: scraped.economics.cpmRate,
    viewsToBeatTop5,
    aiBanned: finalRules.aiBanned,
  });

  const isolatedVideos = discovery.videos.map((v) => ({
    ...v,
    campaignId: params.campaignId,
  }));

  const campaignRecord: Campaign = {
    id: params.campaignId,
    userId: params.userId,
    crCampaignId: scraped.crCampaignId,
    campaignSlug,
    url: scraped.normalizedUrl,
    title: scraped.title,
    summary: scraped.summary,
    status,
    startDate: scraped.startDate,
    startDateIsApprox: scraped.startDateIsApprox,
    endDate: scraped.endDate,
    materialsLocked: scraped.materialsLocked,
    cookieBlocked: scraped.cookieBlocked,
    docAuthBlocked: scraped.docAuthBlocked,
    diagnostics: [
      ...scraped.diagnostics,
      ...extraDiagnostics,
      `Subject entities: ${scraped.subjectEntities.join(', ') || 'None'}`,
      `Discovery queries executed: ${discovery.queriesUsed.join(', ') || 'None'}`,
      `Strict match terms: ${scraped.strictMatchTerms.join(', ') || 'None'}`,
    ],
    rules: finalRules,
    allowedPlatforms,
    promotedEntities: scraped.promotedEntities,
    entitySearchTerms: scraped.entitySearchTerms,
    entityHashtags: scraped.entityHashtags,
    broadCategories: scraped.broadCategories,
    subjectEntities: scraped.subjectEntities,
    searchQueries: scraped.searchQueries,
    strictMatchTerms: scraped.strictMatchTerms,
    searchStrategy: scraped.searchStrategy,
    embeddedTopVideoUrls: scraped.embeddedTopVideoUrls,
    platformDiagnostics: discovery.platformDiagnostics,
    materials: scraped.materials,
    platformStats: discovery.platformStats,
    videos: isolatedVideos,
    topVideos: isolatedVideos,
    kpis: discovery.kpis,
    totalBudget: scraped.economics.totalBudget,
    spentBudget: scraped.economics.spentBudget,
    budgetRemaining: scraped.economics.budgetRemaining,
    budgetRemainingPercent: scraped.economics.budgetRemainingPercent,
    campaignTotalViews: scraped.economics.campaignTotalViews,
    impliedTopClipViews: scraped.economics.impliedTopClipViews,
    cpmRate: scraped.economics.cpmRate,
    platformCpms: scraped.economics.platformCpms,
    maxPayoutPerClip: scraped.economics.maxPayoutPerClip,
    viewsToBeatTop5,
    opportunityScore,
    adminPinnedNote: params.existingCampaign?.adminPinnedNote,
    adminOverrideHashtags: params.existingCampaign?.adminOverrideHashtags,
    adminBudgetStatus: params.existingCampaign?.adminBudgetStatus,
    cachedAt: nowIso,
    servedFromCache: false,
    updatedAt: nowIso,
  };

  await mutateDb((db) => {
    applyBotUpdatesAndOverrides({
      db,
      campaignRecord,
      scraped,
      discoveryGeminiCallCount: discovery.geminiCallCount,
    });

    if (!db.topVideosBySlug) db.topVideosBySlug = {};
    db.topVideosBySlug[campaignSlug] = isolatedVideos.map((v) => ({ ...v }));

    if (!db.campaignCache) db.campaignCache = {};
    db.campaignCache[campaignSlug] = {
      campaignSlug,
      crCampaignId: scraped.crCampaignId,
      url: scraped.normalizedUrl,
      title: scraped.title,
      summary: scraped.summary,
      allowedPlatforms,
      campaign: { ...campaignRecord },
      cachedAt: nowIso,
    };

    if (!db.campaignRefreshCooldowns) db.campaignRefreshCooldowns = {};
    db.campaignRefreshCooldowns[campaignSlug] = nowIso;

    const idx = db.campaigns.findIndex((c) => c.id === campaignRecord.id);
    if (idx >= 0) {
      campaignRecord.isPinned = db.campaigns[idx].isPinned;
      db.campaigns[idx] = campaignRecord;
    } else {
      db.campaigns.unshift(campaignRecord);
    }

    // Overwrite all shared campaign copies with fresh scraper results
    for (const otherCamp of db.campaigns) {
      if (otherCamp.id !== campaignRecord.id && otherCamp.campaignSlug === campaignSlug) {
        otherCamp.topVideos = isolatedVideos.map((v) => ({ ...v, campaignId: otherCamp.id }));
        otherCamp.videos = isolatedVideos.map((v) => ({ ...v, campaignId: otherCamp.id }));
        otherCamp.platformStats = discovery.platformStats;
        otherCamp.kpis = discovery.kpis;
        otherCamp.rules = finalRules;
        otherCamp.allowedPlatforms = allowedPlatforms;
        otherCamp.promotedEntities = scraped.promotedEntities;
        otherCamp.entitySearchTerms = scraped.entitySearchTerms;
        otherCamp.entityHashtags = scraped.entityHashtags;
        otherCamp.broadCategories = scraped.broadCategories;
        otherCamp.subjectEntities = scraped.subjectEntities;
        otherCamp.searchQueries = scraped.searchQueries;
        otherCamp.strictMatchTerms = scraped.strictMatchTerms;
        otherCamp.searchStrategy = scraped.searchStrategy;
        otherCamp.totalBudget = scraped.economics.totalBudget;
        otherCamp.spentBudget = scraped.economics.spentBudget;
        otherCamp.budgetRemaining = scraped.economics.budgetRemaining;
        otherCamp.budgetRemainingPercent = scraped.economics.budgetRemainingPercent;
        otherCamp.campaignTotalViews = scraped.economics.campaignTotalViews;
        otherCamp.impliedTopClipViews = scraped.economics.impliedTopClipViews;
        otherCamp.cpmRate = scraped.economics.cpmRate;
        otherCamp.platformCpms = scraped.economics.platformCpms;
        otherCamp.embeddedTopVideoUrls = scraped.embeddedTopVideoUrls;
        otherCamp.maxPayoutPerClip = scraped.economics.maxPayoutPerClip;
        otherCamp.viewsToBeatTop5 = viewsToBeatTop5;
        otherCamp.servedFromCache = false;
        otherCamp.cachedAt = nowIso;
        otherCamp.updatedAt = nowIso;
      }
    }

    const owner = db.users.find((u) => u.id === params.userId);
    if (owner) {
      owner.campaignsAnalyzedCount = (owner.campaignsAnalyzedCount ?? 0) + 1;
      recordUserClipperStreak(db, owner.id);
      completeActivationStep(db, owner.id, 'audit_first_brief');
      unlockPendingReferralBonusForUser(db, owner.id, 'campaign_analyze');
    }

    if (scraped.usedBotAutoJoin) {
      db.systemConfig.lastBotJoinAt = nowIso;
      appendActivity(db, {
        userId: params.userId,
        type: 'auto_join',
        title: 'Shared Bot Auto-Joined Campaign',
        detail: `Unlocked ${scraped.materials.length} reference link(s) for ${scraped.title}.`,
        creditsDelta: 0,
      });
    }

    const docsRead = scraped.materials.filter(
      (m) => m.type === 'Doc' && m.docReadStatus === 'read'
    ).length;
    if (docsRead > 0) {
      appendActivity(db, {
        userId: params.userId,
        type: 'doc_extraction',
        title: `Parsed ${docsRead} Google Doc Brief(s)`,
        detail: `Merged hashtags, bio URLs, and prohibited rules for ${scraped.title}.`,
        creditsDelta: 0,
      });
    }

    appendActivity(db, {
      userId: params.userId,
      type: 'video_scan',
      title: `Completed Competitor Scan (${discovery.videos.length} Videos)`,
      detail: `Analyzed ${scraped.title} across TikTok, YouTube Shorts, and Instagram Reels.`,
      creditsDelta: 0,
    });

    notifyWatchersOfLowBudget(db, campaignRecord);
    recordBudgetSnapshot(db, campaignRecord, nowIso);
    const actorUser = db.users.find((u) => u.id === params.userId);
    upsertPublicAuditFeedEntry(db, campaignRecord, {
      source: 'user_audit',
      ...(params.auditFeedOptions ?? {}),
      actorNameOrEmail: actorUser?.name || actorUser?.email,
    });
    campaignRecord.budgetBurn = getCampaignBudgetMetrics(db, campaignRecord);
  });

  return campaignRecord;
}

function isCacheCandidateValid(c: Campaign, nowMs: number): boolean {
  if (c.status === 'error') return false;
  if (!c.strictMatchTerms?.length && !c.searchQueries?.length) {
    return false;
  }
  if ((c.rules?.mandatoryHashtags || []).some((t) => isBlacklistedHashtag(t))) {
    return false;
  }
  if ((c.rules?.requiredPhrases || []).some((p) => isBioTextRuleLine(p.text))) {
    return false;
  }
  if (isGenericSiteShellCopy(c.summary, c.crCampaignId, c.title)) {
    return false;
  }
  const clipsToCheck =
    Array.isArray(c.topVideos) && c.topVideos.length > 0
      ? c.topVideos
      : c.videos || [];
  if (c.campaignTotalViews === 0 && clipsToCheck.length > 0) {
    return false;
  }
  if (
    clipsToCheck.some((v) => {
      const cap = `${v.caption || ''} ${v.title || ''}`;
      if (cap.includes('Manual reference clip from http')) return true;
      const views = Number(v.views || 0);
      if (!Number.isFinite(views) || views <= 0) return true;
      if (
        typeof c.campaignTotalViews === 'number' &&
        c.campaignTotalViews > 0 &&
        views > c.campaignTotalViews
      ) {
        return true;
      }
      if (
        typeof c.impliedTopClipViews === 'number' &&
        c.impliedTopClipViews > 0 &&
        views > c.impliedTopClipViews * 1.5
      ) {
        return true;
      }
      return false;
    })
  ) {
    return false;
  }
  if (
    (c.platformStats || []).some(
      (s) =>
        s.status !== 'skipped' &&
        (s.status === 'blocked' ||
          (s.errorMessage && isApifyQuotaOrBillingError(s.errorMessage)))
    )
  ) {
    return false;
  }
  // Invalidate old 0-clip caches produced before title-suffix stripping & entitySearchTerms extraction
  if (
    clipsToCheck.length === 0 &&
    typeof c.campaignTotalViews === 'number' &&
    c.campaignTotalViews > 0 &&
    hasStripWorthyTitleSuffix(c.title || '') &&
    (!Array.isArray(c.entitySearchTerms) || c.entitySearchTerms.length === 0)
  ) {
    return false;
  }
  if (c.searchStrategy) {
    if (
      (c.searchStrategy.validHandles || []).some((h) => isDomainLikeHandle(h)) ||
      (c.searchStrategy.complianceKitMentions || []).some((h) => isDomainLikeHandle(h))
    ) {
      return false;
    }
    if (
      (c.searchStrategy.cleanSearchQueries || []).some(
        (q) => q.includes('#') || q.trim().split(/\s+/).length > 3
      )
    ) {
      return false;
    }
    const kitTags = c.searchStrategy.complianceKitHashtags || [];
    const seenLower = new Set(kitTags.map((t) => t.toLowerCase()));
    if (seenLower.size !== kitTags.length) {
      return false;
    }
  }
  const ts = Date.parse(c.cachedAt || '');
  return Number.isFinite(ts) && nowMs - ts < CACHE_TTL_MS;
}

export function findFreshCachedCampaignForSlug(
  db: ClipfyDatabase,
  campaignSlug: string,
  nowMs = Date.now()
): Campaign | undefined {
  const canonicalEntry = db.campaignCache?.[campaignSlug];
  if (canonicalEntry?.campaign) {
    const candidate: Campaign = {
      ...canonicalEntry.campaign,
      allowedPlatforms: normalizeAllowedPlatforms(
        canonicalEntry.allowedPlatforms || canonicalEntry.campaign.allowedPlatforms
      ),
      cachedAt: canonicalEntry.cachedAt || canonicalEntry.campaign.cachedAt,
    };
    if (isCacheCandidateValid(candidate, nowMs)) {
      return candidate;
    }
  }

  return [...db.campaigns]
    .filter((c) => {
      const cSlug = c.campaignSlug || normalizeCampaignSlug(c.crCampaignId);
      if (cSlug !== campaignSlug) return false;
      const withUpdatedAt = { ...c, cachedAt: c.cachedAt || c.updatedAt };
      return isCacheCandidateValid(withUpdatedAt, nowMs);
    })
    .sort(
      (a, b) =>
        Date.parse(b.cachedAt || b.updatedAt) -
        Date.parse(a.cachedAt || a.updatedAt)
    )[0];
}

export async function serveCachedCampaignToUser(params: {
  userId: string;
  campaignSlug: string;
  freshCached: Campaign;
  auditFeedOptions?: {
    source?: 'admin_showcase' | 'user_audit';
    isFeatured?: boolean;
    hidden?: boolean;
  };
}): Promise<Campaign> {
  const { userId, campaignSlug, freshCached, auditFeedOptions } = params;
  const clonedId = `camp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const nowIso = new Date().toISOString();

  return mutateDb((db) => {
    const existingForUser = db.campaigns.find(
      (c) =>
        c.userId === userId &&
        (c.campaignSlug || normalizeCampaignSlug(c.crCampaignId)) === campaignSlug
    );
    const targetId = existingForUser ? existingForUser.id : clonedId;

    const slugBucket =
      db.topVideosBySlug?.[campaignSlug] ??
      freshCached.topVideos ??
      freshCached.videos;

    const cleanRules = mergeRules(freshCached.rules, {});
    const allowedPlatforms = normalizeAllowedPlatforms(freshCached.allowedPlatforms);
    const isolatedRaw = slugBucket.map(
      ({
        engagementRate: _e,
        verificationTier: _t,
        matchExplanation: _m,
        ...rest
      }) => ({ ...rest, campaignId: targetId })
    );
    const top5Result = applyUniversalVideoGate({
      candidates: isolatedRaw,
      startDate: freshCached.startDate,
      strictMatchTerms: resolveStrictMatchTerms(freshCached),
      promotedEntities: freshCached.promotedEntities,
      entitySearchTerms: freshCached.entitySearchTerms,
      entityHashtags: freshCached.entityHashtags,
      broadCategories: freshCached.broadCategories,
      campaignTotalViews: freshCached.campaignTotalViews,
      impliedTopClipViews: freshCached.impliedTopClipViews,
      searchStrategy: freshCached.searchStrategy,
      rules: cleanRules,
      campaignContext: {
        title: freshCached.title,
        summary: freshCached.summary,
      },
    });
    const isolatedVideos = top5Result.videos;
    const syncedPlatformStats = (freshCached.platformStats && freshCached.platformStats.length > 0
      ? freshCached.platformStats
      : top5Result.platformStats
    ).map((s) => {
      const pKey =
        s.platform === 'TikTok'
          ? 'tiktok'
          : s.platform === 'YouTube Shorts'
          ? 'youtube'
          : 'instagram';
      if (!allowedPlatforms.includes(pKey)) {
        return {
          ...s,
          status: 'skipped' as const,
          foundCount: 0,
          matchedTagsDateCount: 0,
          passedFullBriefCount: 0,
          fallbackReason: 'Excluded by campaign brief',
        };
      }
      return s;
    });

    const cloned: Campaign = sanitizeCampaignForDisplay({
      ...freshCached,
      id: targetId,
      userId,
      campaignSlug,
      allowedPlatforms,
      rules: cleanRules,
      platformStats: syncedPlatformStats,
      videos: isolatedVideos,
      topVideos: isolatedVideos,
      kpis: top5Result.kpis,
      viewsToBeatTop5: top5Result.kpis.viewsToBeat5th,
      servedFromCache: true,
      diagnostics: [
        `Served from <4h global campaign cache (0 Gemini/Apify credits spent)`,
        ...(freshCached.diagnostics || []).filter(
          (d) => !d.startsWith('Served from <4h global campaign cache') && !d.startsWith('Served from <6h global campaign cache')
        ),
      ],
      updatedAt: nowIso,
    });

    if (!db.topVideosBySlug) db.topVideosBySlug = {};
    db.topVideosBySlug[campaignSlug] = isolatedVideos.map((v) => ({ ...v }));

    const existingIdx = db.campaigns.findIndex((c) => c.id === targetId);
    if (existingIdx >= 0) {
      cloned.isPinned = db.campaigns[existingIdx].isPinned;
      db.campaigns[existingIdx] = cloned;
    } else {
      db.campaigns.unshift(cloned);
    }

    const owner = db.users.find((u) => u.id === userId);
    if (owner) {
      owner.campaignsAnalyzedCount = (owner.campaignsAnalyzedCount ?? 0) + 1;
      recordUserClipperStreak(db, owner.id);
      completeActivationStep(db, owner.id, 'audit_first_brief');
      unlockPendingReferralBonusForUser(db, owner.id, 'campaign_analyze');
    }

    incrementCacheHitSaved(db, 1);

    appendActivity(db, {
      userId,
      type: 'video_scan',
      title: `Loaded Cached Campaign Brief (${cloned.title})`,
      detail: 'Served from <4h global cache (0 external API credits spent).',
      creditsDelta: 0,
    });

    const snapshotKey = resolveCampaignSnapshotKey(cloned);
    if (!db.budgetSnapshots?.[snapshotKey]?.length) {
      recordBudgetSnapshot(db, cloned, cloned.cachedAt || nowIso);
    }
    cloned.budgetBurn = getCampaignBudgetMetrics(db, cloned);

    upsertPublicAuditFeedEntry(db, cloned, {
      source: 'user_audit',
      ...(auditFeedOptions ?? {}),
      actorNameOrEmail: owner?.name || owner?.email,
    });
    return cloned;
  });
}

campaignsRouter.post('/analyze', async (req: AuthedRequest, res) => {
  const { url, forceRefresh } = req.body as {
    url?: string;
    forceRefresh?: boolean;
  };
  if (!url || !url.trim()) {
    res.status(400).json({ ok: false, error: 'Campaign URL is required.' });
    return;
  }

  let crCampaignId: string;
  let canonicalUrl: string;
  try {
    assertSafeExternalUrl(url.trim(), {
      allowedHosts: CONTENT_REWARDS_ALLOWED_HOSTS,
    });
    const normalized = normalizeContentRewardsUrl(url.trim());
    crCampaignId = normalized.crCampaignId;
    canonicalUrl = normalized.normalizedUrl;
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: stripServerEmojis(
        err instanceof Error ? err.message : 'Invalid contentrewards.com URL.'
      ),
    });
    return;
  }

  const lockKey = `${req.user!.id}:${canonicalUrl}`;
  const inFlightExisting = inFlightCampaignScans.get(lockKey);
  if (inFlightExisting) {
    try {
      const sharedCampaign = await inFlightExisting;
      const latestSnap = getDbSnapshot();
      const latestOwner = latestSnap.users.find((u) => u.id === req.user!.id);
      res.status(201).json({
        campaign: sanitizeCampaignForDisplay(sharedCampaign, latestSnap),
        cached: false,
        deduplicated: true,
        creditsCharged: 0,
        ...(latestOwner ? { user: toPublicUser(latestOwner, latestSnap) } : {}),
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        deduplicated: true,
        error: stripServerEmojis(
          err instanceof Error ? err.message : 'Failed to analyze campaign URL.'
        ),
      });
    }
    return;
  }

  let chargedCampaignId: string | undefined;
  let chargedAmount = 0;

  try {
    const snap = getDbSnapshot();
    const nowMs = Date.now();
    const campaignSlug = normalizeCampaignSlug(crCampaignId);

    // Global < 4h Cache check unless forceRefresh is requested (0 Credits, bypasses fresh-scrape rate limiter)
    if (!forceRefresh) {
      const freshCached = findFreshCachedCampaignForSlug(snap, campaignSlug, nowMs);

      if (freshCached) {
        const servedCampaign = await serveCachedCampaignToUser({
          userId: req.user!.id,
          campaignSlug,
          freshCached,
          auditFeedOptions: { source: 'user_audit' },
        });

        const latestSnap = getDbSnapshot();
        const latestOwner = latestSnap.users.find((u) => u.id === req.user!.id);
        res.status(201).json({
          campaign: servedCampaign,
          cached: true,
          creditsCharged: 0,
          ...(latestOwner ? { user: toPublicUser(latestOwner, latestSnap) } : {}),
        });
        return;
      }
    }

    // Per-IP & per-user cost protection: max 6 fresh campaign analyses/min
    if (!freshAnalyzeRateLimiterController.checkAndConsume(req, res)) {
      return;
    }

    const clientIp = extractClientIp(req);
    const browserId =
      typeof req.headers['x-clipfy-browser-id'] === 'string'
        ? req.headers['x-clipfy-browser-id']
        : typeof (req.body as { browserId?: unknown })?.browserId === 'string'
        ? String((req.body as { browserId?: string }).browserId)
        : undefined;

    type AnalyzeGateResult =
      | { kind: 'dedupe'; promise: Promise<Campaign> }
      | { kind: 'cached'; campaign: Campaign; user?: ReturnType<typeof toPublicUser> }
      | { kind: 'quota'; payload: Record<string, unknown> }
      | { kind: 'cooldown'; retryAfterSeconds: number; message: string }
      | { kind: 'insufficient'; balance: number }
      | { kind: 'proceed'; jobPromise: Promise<Campaign>; campaignId: string };

    const gateResult: AnalyzeGateResult = await withUserCreditLock(
      req.user!.id,
      async (): Promise<AnalyzeGateResult> => {
        const innerInFlight = inFlightCampaignScans.get(lockKey);
        if (innerInFlight) {
          return { kind: 'dedupe', promise: innerInFlight };
        }

        const innerSnap = getDbSnapshot();
        const innerNowMs = Date.now();

        if (!forceRefresh) {
          const innerCached = findFreshCachedCampaignForSlug(
            innerSnap,
            campaignSlug,
            innerNowMs
          );
          if (innerCached) {
            const servedCampaign = await serveCachedCampaignToUser({
              userId: req.user!.id,
              campaignSlug,
              freshCached: innerCached,
              auditFeedOptions: { source: 'user_audit' },
            });
            const latestSnap = getDbSnapshot();
            const latestOwner = latestSnap.users.find((u) => u.id === req.user!.id);
            return {
              kind: 'cached',
              campaign: servedCampaign,
              user: latestOwner ? toPublicUser(latestOwner, latestSnap) : undefined,
            };
          }
        }

        const actorUser = innerSnap.users.find((u) => u.id === req.user!.id);
        if (actorUser && !req.user?.is_admin) {
          const dailyQuota = resolveDailyScanQuota(
            innerSnap,
            actorUser,
            browserId,
            innerNowMs,
            clientIp
          );
          if (dailyQuota.exceeded) {
            return {
              kind: 'quota',
              payload: {
                ok: false,
                code: 'FREE_QUOTA_EXCEEDED',
                error:
                  'Daily Free-tier scan limit reached (2/2 fresh scans today). Upgrade to Clipfy Pro for unlimited scans.',
                dailyScansUsed: dailyQuota.dailyScansUsed,
                dailyScansLimit: dailyQuota.dailyScansLimit,
                dailyScansRemaining: 0,
                upgradeRequired: true,
              },
            };
          }
        }

        // Per-campaign cooldown on manual Refresh clicks (admins can bypass)
        if (forceRefresh) {
          const refreshGate = checkCampaignRefreshCooldown(
            innerSnap,
            campaignSlug,
            Boolean(req.user?.is_admin),
            innerNowMs
          );
          if (refreshGate.blocked) {
            const minsLeft = Math.ceil(refreshGate.retryAfterSeconds / 60);
            return {
              kind: 'cooldown',
              retryAfterSeconds: refreshGate.retryAfterSeconds,
              message: `Refresh cooldown active for this campaign. Try again in ${minsLeft} min (${refreshGate.retryAfterSeconds}s).`,
            };
          }
        }

        // Per-user cooldown check for live research calls (skip when user explicitly clicks forceRefresh)
        const cooldownSeconds = Math.max(
          0,
          Number(innerSnap.systemConfig.researchCooldownSeconds ?? 15)
        );
        if (!forceRefresh && cooldownSeconds > 0) {
          const lastRun = lastResearchAtByUser.get(req.user!.id) || 0;
          const elapsedMs = innerNowMs - lastRun;
          if (elapsedMs < cooldownSeconds * 1000) {
            const waitSec = Math.ceil((cooldownSeconds * 1000 - elapsedMs) / 1000);
            return {
              kind: 'cooldown',
              retryAfterSeconds: waitSec,
              message: `Cooldown active: wait ${waitSec}s before starting another live campaign audit.`,
            };
          }
        }

        const existingForUser = innerSnap.campaigns.find(
          (c) => c.userId === req.user!.id && c.crCampaignId === crCampaignId
        );
        const campaignId =
          existingForUser?.id ||
          `camp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

        const chargeResult = await mutateDb((mDb) =>
          chargeCreditsAtomic(mDb, {
            actorUserId: req.user!.id,
            amount: CREDIT_ACTION_COSTS.live_analyze,
            reason: `Live campaign scrape & Top 5 audit (${campaignSlug})`,
            campaignId,
          })
        );
        if (!chargeResult.ok) {
          return { kind: 'insufficient', balance: chargeResult.balance };
        }

        lastResearchAtByUser.set(req.user!.id, innerNowMs);

        const nextJobPromise = (async () => {
          if (forceRefresh) {
            await mutateDb((mDb) => {
              if (mDb.campaignCache) {
                delete mDb.campaignCache[campaignSlug];
              }
              if (mDb.topVideosBySlug?.[campaignSlug]) {
                const retainedManual = mDb.topVideosBySlug[campaignSlug].filter((v) =>
                  Boolean(v.isManualLink)
                );
                if (retainedManual.length > 0) {
                  mDb.topVideosBySlug[campaignSlug] = retainedManual;
                } else {
                  delete mDb.topVideosBySlug[campaignSlug];
                }
              }
            });
          }

          return withUpstreamTimeout(
            activeCampaignRouteDeps.executePipelineFn({
              userId: req.user!.id,
              campaignId,
              rawUrl: canonicalUrl,
              existingCampaign: existingForUser,
              bypassCache: Boolean(forceRefresh),
            }),
            activeCampaignRouteDeps.pipelineTimeoutMs,
            'Live campaign scrape'
          );
        })();

        inFlightCampaignScans.set(lockKey, nextJobPromise);
        return { kind: 'proceed', jobPromise: nextJobPromise, campaignId };
      }
    );

    if (gateResult.kind === 'dedupe') {
      try {
        const sharedCampaign = await gateResult.promise;
        const latestSnap = getDbSnapshot();
        const latestOwner = latestSnap.users.find((u) => u.id === req.user!.id);
        res.status(201).json({
          campaign: sanitizeCampaignForDisplay(sharedCampaign, latestSnap),
          cached: false,
          deduplicated: true,
          creditsCharged: 0,
          ...(latestOwner ? { user: toPublicUser(latestOwner, latestSnap) } : {}),
        });
      } catch (err) {
        res.status(400).json({
          ok: false,
          deduplicated: true,
          error: stripServerEmojis(
            err instanceof Error ? err.message : 'Failed to analyze campaign URL.'
          ),
        });
      }
      return;
    }

    if (gateResult.kind === 'cached') {
      res.status(201).json({
        campaign: gateResult.campaign,
        cached: true,
        creditsCharged: 0,
        ...(gateResult.user ? { user: gateResult.user } : {}),
      });
      return;
    }

    if (gateResult.kind === 'quota') {
      res.status(429).json(gateResult.payload);
      return;
    }

    if (gateResult.kind === 'cooldown') {
      res.status(429).json({
        ok: false,
        error: gateResult.message,
        retryAfterSeconds: gateResult.retryAfterSeconds,
      });
      return;
    }

    if (gateResult.kind === 'insufficient') {
      res.status(402).json({
        ok: false,
        code: 'INSUFFICIENT_CREDITS',
        error: `Insufficient credits. Required ${CREDIT_ACTION_COSTS.live_analyze}, you have ${gateResult.balance}.`,
        required: CREDIT_ACTION_COSTS.live_analyze,
        balance: gateResult.balance,
      });
      return;
    }

    chargedCampaignId = gateResult.campaignId;
    chargedAmount = CREDIT_ACTION_COSTS.live_analyze;
    const jobPromise = gateResult.jobPromise;

    let campaign: Campaign;
    try {
      campaign = await jobPromise;
    } finally {
      if (inFlightCampaignScans.get(lockKey) === jobPromise) {
        inFlightCampaignScans.delete(lockKey);
      }
    }

    await withUserCreditLock(req.user!.id, () =>
      mutateDb((mDb) => {
        const owner = mDb.users.find((u) => u.id === req.user!.id);
        if (owner) {
          if (!req.user?.is_admin) {
            recordFreshCampaignScanUsage(mDb, owner, browserId, Date.now(), clientIp);
          }
          unlockPendingReferralBonusForUser(mDb, owner.id, 'campaign_analyze');
        }
      })
    );

    const latestSnap = getDbSnapshot();
    const latestOwner = latestSnap.users.find((u) => u.id === req.user!.id);
    res.status(201).json({
      campaign,
      cached: false,
      creditsCharged: chargedAmount,
      ...(latestOwner ? { user: toPublicUser(latestOwner, latestSnap) } : {}),
    });
  } catch (err) {
    if (chargedAmount > 0) {
      await withUserCreditLock(req.user!.id, () =>
        refundCreditsAtomic({
          actorUserId: req.user!.id,
          amount: chargedAmount,
          reason: `CREDIT_REFUND: Live campaign scrape failed (${crCampaignId})`,
          campaignId: chargedCampaignId,
        })
      ).catch(() => {});
    }
    res.status(400).json({
      ok: false,
      error: stripServerEmojis(
        err instanceof Error ? err.message : 'Failed to analyze campaign URL.'
      ),
    });
  }
});

campaignsRouter.post('/:id/rerun', analyzeRateLimiter, async (req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const existing = db.campaigns.find(
    (c) => c.id === req.params.id && (c.userId === req.user!.id || req.user!.is_admin)
  );
  if (!existing) {
    res.status(404).json({ ok: false, error: 'Campaign not found.' });
    return;
  }

  let canonicalUrl = existing.url;
  try {
    canonicalUrl = normalizeContentRewardsUrl(existing.url).normalizedUrl;
  } catch {
    canonicalUrl = existing.url;
  }

  const lockKey = `${req.user!.id}:${canonicalUrl}`;
  const inFlightExisting = inFlightCampaignScans.get(lockKey);
  if (inFlightExisting) {
    try {
      const sharedCampaign = await inFlightExisting;
      const latestSnap = getDbSnapshot();
      const latestOwner = latestSnap.users.find((u) => u.id === req.user!.id);
      res.json({
        campaign: sanitizeCampaignForDisplay(sharedCampaign, latestSnap),
        cached: false,
        deduplicated: true,
        creditsCharged: 0,
        ...(latestOwner ? { user: toPublicUser(latestOwner, latestSnap) } : {}),
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        deduplicated: true,
        error: stripServerEmojis(
          err instanceof Error ? err.message : 'Failed to re-run campaign audit.'
        ),
      });
    }
    return;
  }

  const campaignSlug =
    existing.campaignSlug || normalizeCampaignSlug(existing.crCampaignId || existing.id);
  const isAdmin = Boolean(req.user?.is_admin);
  const refreshGate = checkCampaignRefreshCooldown(
    db,
    campaignSlug,
    isAdmin,
    Date.now()
  );
  if (refreshGate.blocked && !isAdmin) {
    const minsLeft = Math.ceil(refreshGate.retryAfterSeconds / 60);
    res.status(429).json({
      ok: false,
      error: `Refresh cooldown active for this campaign. Try again in ${minsLeft} min (${refreshGate.retryAfterSeconds}s).`,
      retryAfterSeconds: refreshGate.retryAfterSeconds,
    });
    return;
  }

  const clientIp = extractClientIp(req);
  const browserId =
    typeof req.headers['x-clipfy-browser-id'] === 'string'
      ? req.headers['x-clipfy-browser-id']
      : typeof (req.body as { browserId?: unknown })?.browserId === 'string'
      ? String((req.body as { browserId?: string }).browserId)
      : undefined;

  type RerunGateResult =
    | { kind: 'dedupe'; promise: Promise<Campaign> }
    | { kind: 'quota'; payload: Record<string, unknown> }
    | { kind: 'insufficient'; balance: number }
    | { kind: 'proceed'; jobPromise: Promise<Campaign>; creditsCharged: number };

  const rerunGate: RerunGateResult = await withUserCreditLock(
    req.user!.id,
    async (): Promise<RerunGateResult> => {
      const innerInFlight = inFlightCampaignScans.get(lockKey);
      if (innerInFlight) {
        return { kind: 'dedupe', promise: innerInFlight };
      }

      let nextCharged = 0;
      if (!isAdmin) {
        const innerSnap = getDbSnapshot();
        const actorUser = innerSnap.users.find((u) => u.id === req.user!.id);
        if (actorUser) {
          const dailyQuota = resolveDailyScanQuota(
            innerSnap,
            actorUser,
            browserId,
            Date.now(),
            clientIp
          );
          if (dailyQuota.exceeded) {
            return {
              kind: 'quota',
              payload: {
                ok: false,
                code: 'FREE_QUOTA_EXCEEDED',
                error:
                  'Daily Free-tier scan limit reached (2/2 fresh scans today). Upgrade to Clipfy Pro for unlimited scans.',
                dailyScansUsed: dailyQuota.dailyScansUsed,
                dailyScansLimit: dailyQuota.dailyScansLimit,
                dailyScansRemaining: 0,
                upgradeRequired: true,
              },
            };
          }
        }

        const chargeResult = await mutateDb((mDb) =>
          chargeCreditsAtomic(mDb, {
            actorUserId: req.user!.id,
            amount: CREDIT_ACTION_COSTS.live_analyze,
            reason: `Live campaign refresh & Top 5 audit (${existing.title})`,
            campaignId: existing.id,
          })
        );
        if (!chargeResult.ok) {
          return { kind: 'insufficient', balance: chargeResult.balance };
        }
        nextCharged = CREDIT_ACTION_COSTS.live_analyze;
      }

      const nextJobPromise = (async () => {
        await mutateDb((mDb) => {
          if (mDb.campaignCache) {
            delete mDb.campaignCache[campaignSlug];
          }
          if (mDb.topVideosBySlug?.[campaignSlug]) {
            const retainedManual = mDb.topVideosBySlug[campaignSlug].filter((v) =>
              Boolean(v.isManualLink)
            );
            if (retainedManual.length > 0) {
              mDb.topVideosBySlug[campaignSlug] = retainedManual;
            } else {
              delete mDb.topVideosBySlug[campaignSlug];
            }
          }
        });

        return withUpstreamTimeout(
          activeCampaignRouteDeps.executePipelineFn({
            userId: existing.userId,
            campaignId: existing.id,
            rawUrl: canonicalUrl,
            existingCampaign: existing,
            bypassCache: true,
          }),
          activeCampaignRouteDeps.pipelineTimeoutMs,
          'Live campaign refresh'
        );
      })();

      inFlightCampaignScans.set(lockKey, nextJobPromise);
      return {
        kind: 'proceed',
        jobPromise: nextJobPromise,
        creditsCharged: nextCharged,
      };
    }
  );

  if (rerunGate.kind === 'dedupe') {
    try {
      const sharedCampaign = await rerunGate.promise;
      const latestSnap = getDbSnapshot();
      const latestOwner = latestSnap.users.find((u) => u.id === req.user!.id);
      res.json({
        campaign: sanitizeCampaignForDisplay(sharedCampaign, latestSnap),
        cached: false,
        deduplicated: true,
        creditsCharged: 0,
        ...(latestOwner ? { user: toPublicUser(latestOwner, latestSnap) } : {}),
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        deduplicated: true,
        error: stripServerEmojis(
          err instanceof Error ? err.message : 'Failed to re-run campaign audit.'
        ),
      });
    }
    return;
  }

  if (rerunGate.kind === 'quota') {
    res.status(429).json(rerunGate.payload);
    return;
  }

  if (rerunGate.kind === 'insufficient') {
    res.status(402).json({
      ok: false,
      code: 'INSUFFICIENT_CREDITS',
      error: `Insufficient credits. Required ${CREDIT_ACTION_COSTS.live_analyze}, you have ${rerunGate.balance}.`,
      required: CREDIT_ACTION_COSTS.live_analyze,
      balance: rerunGate.balance,
    });
    return;
  }

  const creditsCharged = rerunGate.creditsCharged;
  const jobPromise = rerunGate.jobPromise;

  try {
    let campaign: Campaign;
    try {
      campaign = await jobPromise;
    } finally {
      if (inFlightCampaignScans.get(lockKey) === jobPromise) {
        inFlightCampaignScans.delete(lockKey);
      }
    }

    await withUserCreditLock(req.user!.id, () =>
      mutateDb((mDb) => {
        const owner = mDb.users.find((u) => u.id === req.user!.id);
        if (owner) {
          if (!isAdmin) {
            recordFreshCampaignScanUsage(mDb, owner, browserId, Date.now(), clientIp);
          }
          unlockPendingReferralBonusForUser(mDb, owner.id, 'campaign_analyze');
        }
      })
    );

    const latestSnap = getDbSnapshot();
    const latestOwner = latestSnap.users.find((u) => u.id === req.user!.id);
    res.json({
      campaign,
      cached: false,
      creditsCharged,
      ...(latestOwner ? { user: toPublicUser(latestOwner, latestSnap) } : {}),
    });
  } catch (err) {
    if (creditsCharged > 0) {
      await withUserCreditLock(req.user!.id, () =>
        refundCreditsAtomic({
          actorUserId: req.user!.id,
          amount: creditsCharged,
          reason: `CREDIT_REFUND: Campaign re-run failed (${existing.title})`,
          campaignId: existing.id,
        })
      ).catch(() => {});
    }
    res.status(400).json({
      ok: false,
      error: stripServerEmojis(
        err instanceof Error ? err.message : 'Failed to re-run campaign audit.'
      ),
    });
  }
});

campaignsRouter.post('/:id/reverify', async (req: AuthedRequest, res) => {
  try {
    const updated = await mutateDb((db) => {
      const c = db.campaigns.find(
        (item) =>
          item.id === req.params.id &&
          (item.userId === req.user!.id || req.user!.is_admin)
      );
      if (!c) throw new Error('Campaign not found.');

      const slug = c.campaignSlug || normalizeCampaignSlug(c.crCampaignId);
      c.campaignSlug = slug;
      c.rules = mergeRules(c.rules, {});
      const sourceList = (c.topVideos || c.videos).filter(
        (v) => !v.campaignId || v.campaignId === c.id
      );
      const raw = sourceList.map(
        ({
          engagementRate: _e,
          verificationTier: _t,
          matchExplanation: _m,
          ...rest
        }) => ({ ...rest, campaignId: c.id })
      );
      const verified = applyUniversalVideoGate({
        candidates: raw,
        startDate: c.startDate,
        strictMatchTerms: resolveStrictMatchTerms(c),
        promotedEntities: c.promotedEntities,
        entitySearchTerms: c.entitySearchTerms,
        entityHashtags: c.entityHashtags,
        broadCategories: c.broadCategories,
        campaignTotalViews: c.campaignTotalViews,
        impliedTopClipViews: c.impliedTopClipViews,
        searchStrategy: c.searchStrategy,
        rules: c.rules,
        campaignContext: {
          title: c.title,
          summary: c.summary,
        },
      });
      c.videos = verified.videos;
      c.topVideos = verified.videos;
      if (!db.topVideosBySlug) db.topVideosBySlug = {};
      db.topVideosBySlug[slug] = verified.videos.map((v) => ({ ...v }));
      c.platformStats = verified.platformStats.map((s) => {
        const prev = c.platformStats.find((p) => p.platform === s.platform);
        const quotaLimited =
          prev?.quotaLimited ||
          (prev?.errorMessage ? isApifyQuotaOrBillingError(prev.errorMessage) : false);
        if (s.foundCount === 0 && prev && prev.status !== 'done') {
          return {
            ...s,
            status: quotaLimited ? 'done' : prev.status,
            ...(quotaLimited ? { quotaLimited: true, fallbackReason: 'Quota Limit' } : {}),
            errorMessage: quotaLimited
              ? undefined
              : prev.errorMessage
              ? sanitizeProviderError(prev.errorMessage)
              : undefined,
          };
        }
        return {
          ...s,
          discoverySource: prev?.discoverySource,
          ...(quotaLimited ? { quotaLimited: true } : {}),
          fallbackReason: quotaLimited ? 'Quota Limit' : prev?.fallbackReason,
        };
      });
      c.kpis = verified.kpis;
      c.viewsToBeatTop5 = verified.kpis.viewsToBeat5th;
      c.opportunityScore = calculateCampaignOpportunityScore({
        budgetRemaining: c.budgetRemaining,
        budgetRemainingPercent: c.budgetRemainingPercent,
        cpmRate: c.cpmRate,
        viewsToBeatTop5: c.viewsToBeatTop5,
        aiBanned: c.rules.aiBanned,
      });
      c.updatedAt = new Date().toISOString();

      appendActivity(db, {
        userId: req.user!.id,
        type: 'video_scan',
        title: 'Re-verified Stored Videos (0 Credits)',
        detail: `Re-applied current brief rules across ${c.videos.length} stored video(s).`,
        creditsDelta: 0,
      });

      return sanitizeCampaignForDisplay(c, db);
    });

    res.json({ campaign: updated });
  } catch (err) {
    res
      .status(404)
      .json({ error: err instanceof Error ? err.message : 'Not found.' });
  }
});

campaignsRouter.post(
  '/:id/add-video',
  folderAndClipRateLimiter,
  async (req: AuthedRequest, res) => {
    const { videoUrl } = req.body as { videoUrl?: string };
    if (!videoUrl || !videoUrl.trim()) {
      res.status(400).json({ ok: false, error: 'Video URL is required.' });
      return;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = assertSafeExternalUrl(videoUrl.trim(), {
        allowedHosts: SOCIAL_VIDEO_ALLOWED_HOSTS,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: stripServerEmojis(
          err instanceof SsrfValidationError
            ? err.message
            : 'Enter a valid https:// TikTok, YouTube, or Instagram URL.'
        ),
      });
      return;
    }

  try {
    const manualRaw = await fetchManualVideoMetadata(
      parsedUrl.toString(),
      String(req.params.id)
    );
    if (manualRaw.views <= 0) {
      try {
        const snap = getDbSnapshot();
        const metrics = await fetchLivePostMetrics(
          parsedUrl.toString(),
          snap.systemConfig
        );
        if (metrics.views > 0) {
          manualRaw.views = metrics.views;
          manualRaw.likes = Math.max(manualRaw.likes, metrics.likes);
        }
      } catch {
        // Keep 0 views if live metrics lookup fails; universal gate will reject 0-view clips
      }
    }

    const updated = await mutateDb((db) => {
      const c = db.campaigns.find(
        (item) =>
          item.id === req.params.id &&
          (item.userId === req.user!.id || req.user!.is_admin)
      );
      if (!c) throw new Error('Campaign not found.');

      const slug = c.campaignSlug || normalizeCampaignSlug(c.crCampaignId);
      c.campaignSlug = slug;

      const existingRaw = (c.topVideos || c.videos)
        .filter((v) => !v.campaignId || v.campaignId === c.id)
        .map(
          ({
            engagementRate: _e,
            verificationTier: _t,
            matchExplanation: _m,
            ...rest
          }) => ({ ...rest, campaignId: c.id })
        );
      const verified = applyUniversalVideoGate({
        candidates: [manualRaw, ...existingRaw],
        startDate: c.startDate,
        strictMatchTerms: resolveStrictMatchTerms(c),
        promotedEntities: c.promotedEntities,
        entitySearchTerms: c.entitySearchTerms,
        entityHashtags: c.entityHashtags,
        broadCategories: c.broadCategories,
        campaignTotalViews: c.campaignTotalViews,
        impliedTopClipViews: c.impliedTopClipViews,
        searchStrategy: c.searchStrategy,
        rules: c.rules,
        campaignContext: {
          title: c.title,
          summary: c.summary,
        },
      });
      c.videos = verified.videos;
      c.topVideos = verified.videos;
      if (!db.topVideosBySlug) db.topVideosBySlug = {};
      db.topVideosBySlug[slug] = verified.videos.map((v) => ({ ...v }));
      c.platformStats = verified.platformStats;
      c.kpis = verified.kpis;
      c.viewsToBeatTop5 = verified.kpis.viewsToBeat5th;
      c.updatedAt = new Date().toISOString();

      appendActivity(db, {
        userId: req.user!.id,
        type: 'video_scan',
        title: 'Added Manual Competitor Video (0 Credits)',
        detail: `Checked oEmbed metadata and verified ${manualRaw.videoUrl}.`,
        creditsDelta: 0,
      });

      return sanitizeCampaignForDisplay(c, db);
    });

    res.json({ campaign: updated });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to add video.',
    });
  }
});

campaignsRouter.post('/:id/preflight-check', async (req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const campaign = db.campaigns.find(
    (c) =>
      c.id === req.params.id && (c.userId === req.user!.id || req.user!.is_admin)
  );
  if (!campaign) {
    res.status(404).json({ error: 'Campaign not found.' });
    return;
  }

  const effectiveCampaign: Campaign =
    campaign.adminOverrideHashtags && campaign.adminOverrideHashtags.length > 0
      ? {
          ...campaign,
          rules: {
            ...campaign.rules,
            mandatoryHashtags: campaign.adminOverrideHashtags,
          },
        }
      : campaign;

  const body = req.body as Partial<PreflightCheckInput>;
  const result = runPreflightCheck(effectiveCampaign, {
    draftCaption: body.draftCaption || '',
    bioUrl: body.bioUrl || '',
    clipDurationSeconds: Number(body.clipDurationSeconds || 0),
    usesOriginalFootageOnly: Boolean(body.usesOriginalFootageOnly),
  });

  const updatedOwner = await mutateDb((mDb) => {
    appendActivity(mDb, {
      userId: req.user!.id,
      type: 'video_scan',
      title: `Preflight Shield Check (${campaign.title})`,
      detail: `Checked ${result.items.length} brief rules.`,
      creditsDelta: 0,
    });
    completeActivationStep(mDb, req.user!.id, 'verify_rejection_shield');
    const owner = mDb.users.find((u) => u.id === req.user!.id);
    return owner ? toPublicUser(owner, mDb) : undefined;
  });

  res.json({ result, ...(updatedOwner ? { user: updatedOwner } : {}) });
});

campaignsRouter.post(
  '/:id/hook-studio',
  hookStudioRateLimiter,
  async (req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const campaign = db.campaigns.find(
    (c) =>
      c.id === req.params.id && (c.userId === req.user!.id || req.user!.is_admin)
  );
  if (!campaign) {
    res.status(404).json({ error: 'Campaign not found.' });
    return;
  }

  const currentUser = db.users.find((u) => u.id === req.user!.id);
  const clipperDna = currentUser?.clipperDna || null;

  const { customAngle, focusVideoUrl, forceRefresh } = (req.body || {}) as {
    customAngle?: string;
    focusVideoUrl?: string;
    forceRefresh?: boolean;
  };

  const campaignSlug = campaign.campaignSlug || normalizeCampaignSlug(campaign.crCampaignId || campaign.id);
  const dnaStamp = clipperDna?.updatedAt || 'no-dna';
  const cacheKey = stableUrlHash(
    `${campaignSlug}::${dnaStamp}::${(focusVideoUrl || '').trim()}::${(customAngle || '').trim().toLowerCase()}`
  );
  const nowMs = Date.now();

  if (!forceRefresh) {
    const cachedEntry = db.hookStudioCache?.[cacheKey];
    if (
      cachedEntry &&
      Number.isFinite(Date.parse(cachedEntry.cachedAt)) &&
      nowMs - Date.parse(cachedEntry.cachedAt) < CACHE_TTL_MS
    ) {
      const cachedOwner = await mutateDb((mDb) => {
        incrementCacheHitSaved(mDb, 1);
        touchUserActivity(mDb, req.user!.id);
        completeActivationStep(mDb, req.user!.id, 'generate_hooks_or_srt');
        const owner = mDb.users.find((u) => u.id === req.user!.id);
        return owner ? toPublicUser(owner, mDb) : undefined;
      });
      res.json({
        studio: {
          ...cachedEntry.studio,
          cached: true,
          cachedAt: cachedEntry.cachedAt,
        },
        cached: true,
        creditsCharged: 0,
        ...(cachedOwner ? { user: cachedOwner } : {}),
        tailoredToDna: Boolean(clipperDna),
      });
      return;
    }
  }

  const hookCharge = await withUserCreditLock(req.user!.id, () =>
    mutateDb((mDb) =>
      chargeCreditsAtomic(mDb, {
        actorUserId: req.user!.id,
        amount: CREDIT_ACTION_COSTS.hook_studio,
        reason: `AI Hook Studio & SRT generation (${campaign.title})`,
        campaignId: campaign.id,
      })
    )
  );
  if (!hookCharge.ok) {
    res.status(402).json({
      ok: false,
      code: 'INSUFFICIENT_CREDITS',
      error: `Insufficient credits. Required ${CREDIT_ACTION_COSTS.hook_studio}, you have ${hookCharge.balance}.`,
      required: CREDIT_ACTION_COSTS.hook_studio,
      balance: hookCharge.balance,
    });
    return;
  }

  try {
    const studio = await withUpstreamTimeout(
      activeCampaignRouteDeps.hookStudioFn({
        campaign,
        customAngle,
        focusVideoUrl,
        clipperDna,
      }),
      activeCampaignRouteDeps.aiTimeoutMs,
      'AI Hook Studio'
    );
    const nowIso = new Date().toISOString();
    const storedStudio = { ...studio, cached: false, cachedAt: nowIso };

    const updatedOwner = await mutateDb((mDb) => {
      if (!mDb.hookStudioCache) mDb.hookStudioCache = {};
      mDb.hookStudioCache[cacheKey] = {
        key: cacheKey,
        campaignSlug,
        focusVideoUrl: focusVideoUrl?.trim() || undefined,
        customAngle: customAngle?.trim() || undefined,
        studio: storedStudio,
        cachedAt: nowIso,
      };
      if (!mDb.systemConfig.telemetry) {
        mDb.systemConfig.telemetry = { geminiCalls: 0, crayoJobs: 0, cacheHits: 0 };
      }
      mDb.systemConfig.telemetry.geminiCalls += 1;
      touchUserActivity(mDb, req.user!.id);
      appendActivity(mDb, {
        userId: req.user!.id,
        type: 'gemini_analysis',
        title: `AI Hook & CapCut Studio (${campaign.title})`,
        detail: `Generated ${studio.hooks.length} hooks and ${studio.blueprints.length} CapCut blueprints via ${studio.modelUsed}.`,
        creditsDelta: -CREDIT_ACTION_COSTS.hook_studio,
      });
      completeActivationStep(mDb, req.user!.id, 'generate_hooks_or_srt');
      const owner = mDb.users.find((u) => u.id === req.user!.id);
      return owner ? toPublicUser(owner, mDb) : undefined;
    });

    res.json({
      studio: storedStudio,
      cached: false,
      creditsCharged: CREDIT_ACTION_COSTS.hook_studio,
      ...(updatedOwner ? { user: updatedOwner } : {}),
      tailoredToDna: Boolean(clipperDna),
    });
  } catch (err) {
    await withUserCreditLock(req.user!.id, () =>
      refundCreditsAtomic({
        actorUserId: req.user!.id,
        amount: CREDIT_ACTION_COSTS.hook_studio,
        reason: `CREDIT_REFUND: AI Hook Studio generation failed (${campaign.title})`,
        campaignId: campaign.id,
      })
    ).catch(() => {});
    res.status(502).json({
      ok: false,
      error: stripServerEmojis(
        err instanceof Error
          ? err.message
          : 'Failed to generate AI hooks and CapCut blueprints.'
      ),
    });
  }
});

export const hooksRouter = Router();
hooksRouter.use(requireAuth);

hooksRouter.post('/', hookStudioRateLimiter, async (req: AuthedRequest, res) => {
  const { campaignId, customAngle, focusVideoUrl, forceRefresh } = (req.body || {}) as {
    campaignId?: string;
    customAngle?: string;
    focusVideoUrl?: string;
    forceRefresh?: boolean;
  };

  const db = getDbSnapshot();
  const userCampaigns = db.campaigns.filter(
    (c) => c.userId === req.user!.id || req.user!.is_admin
  );
  const campaign = campaignId
    ? userCampaigns.find((c) => c.id === campaignId)
    : userCampaigns[0];
  if (!campaign) {
    res.status(404).json({ error: 'Analyze a campaign first before generating hooks.' });
    return;
  }

  const currentUser = db.users.find((u) => u.id === req.user!.id);
  const clipperDna = currentUser?.clipperDna || null;

  const campaignSlug =
    campaign.campaignSlug || normalizeCampaignSlug(campaign.crCampaignId || campaign.id);
  const dnaStamp = clipperDna?.updatedAt || 'no-dna';
  const cacheKey = stableUrlHash(
    `${campaignSlug}::${dnaStamp}::${(focusVideoUrl || '').trim()}::${(customAngle || '').trim().toLowerCase()}`
  );
  const nowMs = Date.now();

  if (!forceRefresh) {
    const cachedEntry = db.hookStudioCache?.[cacheKey];
    if (
      cachedEntry &&
      Number.isFinite(Date.parse(cachedEntry.cachedAt)) &&
      nowMs - Date.parse(cachedEntry.cachedAt) < CACHE_TTL_MS
    ) {
      const cachedOwner = await mutateDb((mDb) => {
        incrementCacheHitSaved(mDb, 1);
        touchUserActivity(mDb, req.user!.id);
        completeActivationStep(mDb, req.user!.id, 'generate_hooks_or_srt');
        const owner = mDb.users.find((u) => u.id === req.user!.id);
        return owner ? toPublicUser(owner, mDb) : undefined;
      });
      res.json({
        studio: {
          ...cachedEntry.studio,
          cached: true,
          cachedAt: cachedEntry.cachedAt,
        },
        cached: true,
        creditsCharged: 0,
        ...(cachedOwner ? { user: cachedOwner } : {}),
        tailoredToDna: Boolean(clipperDna),
      });
      return;
    }
  }

  const hookCharge = await withUserCreditLock(req.user!.id, () =>
    mutateDb((mDb) =>
      chargeCreditsAtomic(mDb, {
        actorUserId: req.user!.id,
        amount: CREDIT_ACTION_COSTS.hook_studio,
        reason: `AI Hook Studio generation (${campaign.title})`,
        campaignId: campaign.id,
      })
    )
  );
  if (!hookCharge.ok) {
    res.status(402).json({
      ok: false,
      code: 'INSUFFICIENT_CREDITS',
      error: `Insufficient credits. Required ${CREDIT_ACTION_COSTS.hook_studio}, you have ${hookCharge.balance}.`,
      required: CREDIT_ACTION_COSTS.hook_studio,
      balance: hookCharge.balance,
    });
    return;
  }

  try {
    const studio = await withUpstreamTimeout(
      activeCampaignRouteDeps.hookStudioFn({
        campaign,
        customAngle,
        focusVideoUrl,
        clipperDna,
      }),
      activeCampaignRouteDeps.aiTimeoutMs,
      'AI Hook Studio'
    );
    const nowIso = new Date().toISOString();
    const storedStudio = { ...studio, cached: false, cachedAt: nowIso };

    const updatedOwner = await mutateDb((mDb) => {
      if (!mDb.hookStudioCache) mDb.hookStudioCache = {};
      mDb.hookStudioCache[cacheKey] = {
        key: cacheKey,
        campaignSlug,
        focusVideoUrl: focusVideoUrl?.trim() || undefined,
        customAngle: customAngle?.trim() || undefined,
        studio: storedStudio,
        cachedAt: nowIso,
      };
      if (!mDb.systemConfig.telemetry) {
        mDb.systemConfig.telemetry = { geminiCalls: 0, crayoJobs: 0, cacheHits: 0 };
      }
      mDb.systemConfig.telemetry.geminiCalls += 1;
      touchUserActivity(mDb, req.user!.id);
      completeActivationStep(mDb, req.user!.id, 'generate_hooks_or_srt');
      const owner = mDb.users.find((u) => u.id === req.user!.id);
      return owner ? toPublicUser(owner, mDb) : undefined;
    });

    res.json({
      studio: storedStudio,
      cached: false,
      creditsCharged: CREDIT_ACTION_COSTS.hook_studio,
      ...(updatedOwner ? { user: updatedOwner } : {}),
      tailoredToDna: Boolean(clipperDna),
    });
  } catch (err) {
    await withUserCreditLock(req.user!.id, () =>
      refundCreditsAtomic({
        actorUserId: req.user!.id,
        amount: CREDIT_ACTION_COSTS.hook_studio,
        reason: `CREDIT_REFUND: AI Hook Studio failed (${campaign.title})`,
        campaignId: campaign.id,
      })
    ).catch(() => {});
    res.status(502).json({
      ok: false,
      error: stripServerEmojis(
        err instanceof Error ? err.message : 'Failed to generate AI hooks.'
      ),
    });
  }
});

campaignsRouter.post('/:id/watch', async (req: AuthedRequest, res) => {
  try {
    const result = await mutateDb((db) => {
      const campaign = db.campaigns.find(
        (c) =>
          c.id === req.params.id &&
          (c.userId === req.user!.id || req.user!.is_admin)
      );
      if (!campaign) throw new Error('Campaign not found.');

      const user = db.users.find((u) => u.id === req.user!.id);
      if (!user) throw new Error('User not found.');

      const slug =
        campaign.campaignSlug ||
        normalizeCampaignSlug(campaign.crCampaignId || campaign.id);
      const current = Array.isArray(user.watchedCampaignSlugs)
        ? user.watchedCampaignSlugs
        : [];
      const alreadyWatched = current.includes(slug);

      user.watchedCampaignSlugs = alreadyWatched
        ? current.filter((s) => s !== slug)
        : [...current, slug];

      if (!alreadyWatched) {
        notifyWatchersOfLowBudget(db, campaign);
      }

      return {
        watched: !alreadyWatched,
        watchedCampaignSlugs: user.watchedCampaignSlugs,
        user: toPublicUser(user, db),
      };
    });

    res.json(result);
  } catch (err) {
    res.status(404).json({
      error: err instanceof Error ? err.message : 'Campaign not found.',
    });
  }
});

campaignsRouter.post(
  '/:id/rejection-shield',
  shieldRateLimiter,
  async (req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const campaign = db.campaigns.find(
    (c) =>
      c.id === req.params.id && (c.userId === req.user!.id || req.user!.is_admin)
  );
  if (!campaign) {
    res.status(404).json({ error: 'Campaign not found.' });
    return;
  }

  const { draftCaption, bioUrl, durationAndFormatNotes, platform } = (req.body || {}) as {
    draftCaption?: string;
    bioUrl?: string;
    durationAndFormatNotes?: string;
    platform?: string;
  };

  if (!draftCaption?.trim() && !bioUrl?.trim() && !durationAndFormatNotes?.trim()) {
    res.status(400).json({
      error: 'Enter your draft caption, bio link, or clip duration notes to audit.',
    });
    return;
  }

  const shieldCharge = await withUserCreditLock(req.user!.id, () =>
    mutateDb((mDb) =>
      chargeCreditsAtomic(mDb, {
        actorUserId: req.user!.id,
        amount: CREDIT_ACTION_COSTS.rejection_shield,
        reason: `Rejection Shield pre-submit audit (${campaign.title})`,
        campaignId: campaign.id,
      })
    )
  );
  if (!shieldCharge.ok) {
    res.status(402).json({
      ok: false,
      code: 'INSUFFICIENT_CREDITS',
      error: `Insufficient credits. Required ${CREDIT_ACTION_COSTS.rejection_shield}, you have ${shieldCharge.balance}.`,
      required: CREDIT_ACTION_COSTS.rejection_shield,
      balance: shieldCharge.balance,
    });
    return;
  }

  try {
    const audit = await withUpstreamTimeout(
      activeCampaignRouteDeps.rejectionShieldFn({
        campaign,
        draftCaption: draftCaption || '',
        bioUrl: bioUrl || '',
        durationAndFormatNotes: durationAndFormatNotes || '',
        platform,
      }),
      activeCampaignRouteDeps.aiTimeoutMs,
      'Rejection Shield audit'
    );

    const updatedOwner = await mutateDb((mDb) => {
      if (!mDb.systemConfig.telemetry) {
        mDb.systemConfig.telemetry = { geminiCalls: 0, crayoJobs: 0, cacheHits: 0 };
      }
      mDb.systemConfig.telemetry.geminiCalls += 1;
      touchUserActivity(mDb, req.user!.id);
      appendActivity(mDb, {
        userId: req.user!.id,
        type: 'gemini_analysis',
        title: `Rejection Shield Audit (${platform || 'Short-Form'}): ${audit.verdictLabel}`,
        detail: `${campaign.title} audited via ${audit.modelUsed}.`,
        creditsDelta: -CREDIT_ACTION_COSTS.rejection_shield,
      });
      completeActivationStep(mDb, req.user!.id, 'verify_rejection_shield');
      const owner = mDb.users.find((u) => u.id === req.user!.id);
      return owner ? toPublicUser(owner, mDb) : undefined;
    });

    res.json({
      audit,
      creditsCharged: CREDIT_ACTION_COSTS.rejection_shield,
      ...(updatedOwner ? { user: updatedOwner } : {}),
    });
  } catch (err) {
    await withUserCreditLock(req.user!.id, () =>
      refundCreditsAtomic({
        actorUserId: req.user!.id,
        amount: CREDIT_ACTION_COSTS.rejection_shield,
        reason: `CREDIT_REFUND: Rejection Shield audit failed (${campaign.title})`,
        campaignId: campaign.id,
      })
    ).catch(() => {});
    res.status(502).json({
      ok: false,
      error: stripServerEmojis(
        err instanceof Error
          ? err.message
          : 'Rejection Shield audit failed. Verify GEMINI_API_KEY configuration.'
      ),
    });
  }
});

campaignsRouter.patch('/:id/pin', async (req: AuthedRequest, res) => {
  try {
    const updated = await mutateDb((db) => {
      const target = db.campaigns.find(
        (c) =>
          c.id === req.params.id && (c.userId === req.user!.id || req.user!.is_admin)
      );
      if (!target) throw new Error('Campaign not found.');
      const nextPinned =
        typeof (req.body as { isPinned?: unknown })?.isPinned === 'boolean'
          ? Boolean((req.body as { isPinned?: boolean }).isPinned)
          : !Boolean(target.isPinned);
      target.isPinned = nextPinned;
      return sanitizeCampaignForDisplay(target);
    });
    res.json({ campaign: updated });
  } catch (err) {
    res
      .status(404)
      .json({ error: err instanceof Error ? err.message : 'Campaign not found.' });
  }
});

campaignsRouter.delete('/:id', async (req: AuthedRequest, res) => {
  try {
    const deletedId = await mutateDb((db) => {
      const target = db.campaigns.find(
        (c) =>
          c.id === req.params.id && (c.userId === req.user!.id || req.user!.is_admin)
      );
      if (!target) throw new Error('Campaign not found.');
      db.campaigns = db.campaigns.filter((c) => c.id !== target.id);
      return target.id;
    });
    res.json({ deletedId });
  } catch (err) {
    res
      .status(404)
      .json({ error: err instanceof Error ? err.message : 'Campaign not found.' });
  }
});

// --- Gemini AI Copilot & Multimodal Doc/Video File Analyzer ---
copilotRouter.post('/chat', async (req: AuthedRequest, res) => {
  const { campaignId, message, history, highThinking } = req.body as {
    campaignId?: string;
    message?: string;
    history?: { role: 'user' | 'assistant'; text: string }[];
    highThinking?: boolean;
  };

  if (!message || !message.trim()) {
    res.status(400).json({ error: 'Prompt message cannot be empty.' });
    return;
  }

  const db = getDbSnapshot();
  const campaign = campaignId
    ? db.campaigns.find((c) => c.id === campaignId && c.userId === req.user!.id) ||
      null
    : null;

  try {
    const out = await generateCopilotReply({
      campaign,
      message: message.trim(),
      history: Array.isArray(history) ? history : [],
      highThinking: Boolean(highThinking),
    });
    await mutateDb((mDb) => {
      if (!mDb.systemConfig.telemetry) {
        mDb.systemConfig.telemetry = { geminiCalls: 0, crayoJobs: 0, cacheHits: 0 };
      }
      mDb.systemConfig.telemetry.geminiCalls += 1;
    });
    res.json(out);
  } catch (err) {
    res.status(502).json({
      error:
        err instanceof Error
          ? err.message
          : 'Gemini Copilot request failed. Verify GEMINI_API_KEY in Secrets or Admin Integrations.',
    });
  }
});

copilotRouter.post(
  '/analyze-file',
  uploadMemory.single('file'),
  async (req: AuthedRequest, res) => {
    const file = req.file;
    if (!file) {
      res
        .status(400)
        .json({ error: 'Attach a PDF, Word, Excel, PowerPoint, or Video file.' });
      return;
    }

    const resolvedMime = resolveMimeType(file.originalname, file.mimetype);
    if (!resolvedMime) {
      res.status(400).json({
        error:
          'Unsupported file format. Supported formats: .pdf, .docx, .xlsx, .pptx, .txt, .mp4, .mov, .webm',
      });
      return;
    }

    const campaignId = req.body?.campaignId as string | undefined;
    const prompt = (req.body?.prompt as string | undefined) || '';

    const db = getDbSnapshot();
    const campaign = campaignId
      ? db.campaigns.find(
          (c) => c.id === campaignId && c.userId === req.user!.id
        ) || null
      : null;

    try {
      const result = await analyzeFileWithGemini({
        buffer: file.buffer,
        mimeType: resolvedMime,
        fileName: file.originalname,
        prompt,
        campaign,
      });

      await mutateDb((mDb) => {
        if (!mDb.systemConfig.telemetry) {
          mDb.systemConfig.telemetry = { geminiCalls: 0, crayoJobs: 0, cacheHits: 0 };
        }
        mDb.systemConfig.telemetry.geminiCalls += 1;
        appendActivity(mDb, {
          userId: req.user!.id,
          type: 'gemini_analysis',
          title: `Gemini File Analysis: ${file.originalname}`,
          detail: `Analyzed ${resolvedMime} using ${result.modelUsed} with High Thinking.`,
          creditsDelta: 0,
        });
      });

      res.json(result);
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Gemini multimodal analysis failed.',
      });
    }
  }
);

activitiesRouter.get('/', (req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const list = db.activities
    .filter((a) => a.userId === req.user!.id)
    .slice(0, 80);
  res.json({ activities: list });
});

analyzeBatchRouter.post('/', analyzeRateLimiter, async (req: AuthedRequest, res) => {
  const body = (req.body || {}) as {
    urls?: string[] | string;
    forceRefresh?: boolean;
  };

  const rawList = Array.isArray(body.urls)
    ? body.urls
    : typeof body.urls === 'string'
    ? body.urls.split(/[\r\n,]+/)
    : [];

  const uniqueUrls: string[] = [];
  const seenNormalized = new Set<string>();
  for (const entry of rawList) {
    const trimmed = String(entry || '').trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase().replace(/\/+$/, '');
    if (seenNormalized.has(key)) continue;
    seenNormalized.add(key);
    uniqueUrls.push(trimmed);
    if (uniqueUrls.length >= 6) break;
  }

  if (uniqueUrls.length === 0) {
    res.status(400).json({
      error: 'Paste between 1 and 6 Content Rewards campaign URLs to run a batch scan.',
    });
    return;
  }

  const snapAtStart = getDbSnapshot();
  const actor = snapAtStart.users.find((u) => u.id === req.user!.id);
  const clipperDna = actor?.clipperDna || null;

  const items: BatchScanItem[] = [];
  const errors: Array<{ url: string; error: string }> = [];
  let insufficientErr: { required: number; balance: number; error: string } | null = null;

  for (const targetUrl of uniqueUrls) {
    let chargedCampaignId: string | undefined;
    let chargedLive = false;
    try {
      assertSafeExternalUrl(targetUrl, {
        allowedHosts: CONTENT_REWARDS_ALLOWED_HOSTS,
      });
      const { crCampaignId } = normalizeContentRewardsUrl(targetUrl);
      const campaignSlug = normalizeCampaignSlug(crCampaignId);
      const currentSnap = getDbSnapshot();
      const freshCached = !body.forceRefresh
        ? findFreshCachedCampaignForSlug(currentSnap, campaignSlug, Date.now())
        : undefined;

      let analyzedCampaign: Campaign;
      if (freshCached) {
        analyzedCampaign = await serveCachedCampaignToUser({
          userId: req.user!.id,
          campaignSlug,
          freshCached,
          auditFeedOptions: { source: 'user_audit' },
        });
      } else {
        if (body.forceRefresh) {
          const refreshGate = checkCampaignRefreshCooldown(
            currentSnap,
            campaignSlug,
            Boolean(req.user?.is_admin),
            Date.now()
          );
          if (refreshGate.blocked) {
            const minsLeft = Math.ceil(refreshGate.retryAfterSeconds / 60);
            throw new Error(
              `Refresh cooldown active for ${campaignSlug}. Try again in ${minsLeft} min.`
            );
          }
        }
        const existingForUser = currentSnap.campaigns.find(
          (c) => c.userId === req.user!.id && c.crCampaignId === crCampaignId
        );
        const campaignId =
          existingForUser?.id ||
          `camp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

        const chargeResult = await withUserCreditLock(req.user!.id, () =>
          mutateDb((mDb) =>
            chargeCreditsAtomic(mDb, {
              actorUserId: req.user!.id,
              amount: CREDIT_ACTION_COSTS.live_analyze,
              reason: `Batch live campaign scrape (${campaignSlug})`,
              campaignId,
            })
          )
        );
        if (!chargeResult.ok) {
          const errMsg = `Insufficient credits. Required ${CREDIT_ACTION_COSTS.live_analyze}, you have ${chargeResult.balance}.`;
          insufficientErr = {
            required: CREDIT_ACTION_COSTS.live_analyze,
            balance: chargeResult.balance,
            error: errMsg,
          };
          throw new Error(errMsg);
        }
        chargedCampaignId = campaignId;
        chargedLive = true;

        analyzedCampaign = await withUpstreamTimeout(
          activeCampaignRouteDeps.executePipelineFn({
            userId: req.user!.id,
            campaignId,
            rawUrl: targetUrl,
            existingCampaign: existingForUser,
            bypassCache: Boolean(body.forceRefresh),
          }),
          activeCampaignRouteDeps.pipelineTimeoutMs,
          'Batch live campaign scrape'
        );
      }

      const latestDb = getDbSnapshot();
      const topOrAll =
        Array.isArray(analyzedCampaign.topVideos) && analyzedCampaign.topVideos.length > 0
          ? analyzedCampaign.topVideos
          : analyzedCampaign.videos || [];
      const opp = computeEnhancedOpportunityScore({
        budgetRemaining: analyzedCampaign.budgetRemaining,
        budgetRemainingPercent: analyzedCampaign.budgetRemainingPercent,
        cpmRate: analyzedCampaign.cpmRate,
        startDate: analyzedCampaign.startDate,
        videos: topOrAll,
        viewsToBeatTop5:
          analyzedCampaign.viewsToBeatTop5 ?? analyzedCampaign.kpis?.viewsToBeat5th,
        aiBanned: Boolean(analyzedCampaign.rules?.aiBanned),
      });
      const burnVelocity =
        analyzedCampaign.budgetBurn || getCampaignBudgetMetrics(latestDb, analyzedCampaign);
      const fit = clipperDna
        ? computeCampaignChannelFit(clipperDna, analyzedCampaign)
        : null;

      items.push({
        campaign: sanitizeCampaignForDisplay(analyzedCampaign, latestDb),
        opportunityScore: opp.score,
        burnVelocity,
        channelFitScore: fit ? fit.score : null,
        channelFitTier: fit ? fit.tier : null,
        channelFitReason: fit ? fit.reason : null,
        isTopRoiPick: false,
        estimatedHoursToEmpty: burnVelocity.estimatedHoursLeft ?? null,
      });
    } catch (err) {
      if (chargedLive) {
        await withUserCreditLock(req.user!.id, () =>
          refundCreditsAtomic({
            actorUserId: req.user!.id,
            amount: CREDIT_ACTION_COSTS.live_analyze,
            reason: `CREDIT_REFUND: Batch scrape failed (${targetUrl})`,
            campaignId: chargedCampaignId,
          })
        ).catch(() => {});
      }
      errors.push({
        url: targetUrl,
        error: stripServerEmojis(
          err instanceof Error ? err.message : 'Unable to analyze campaign URL.'
        ),
      });
    }
  }

  if (items.length === 0 && errors.length > 0) {
    if (insufficientErr) {
      res.status(402).json({
        ok: false,
        code: 'INSUFFICIENT_CREDITS',
        error: insufficientErr.error,
        required: insufficientErr.required,
        balance: insufficientErr.balance,
        items: [],
        totalProcessed: 0,
        errors,
      });
      return;
    }
    res.status(400).json({
      error: errors[0].error || 'Failed to analyze the pasted campaign URLs.',
      items: [],
      totalProcessed: 0,
      errors,
    });
    return;
  }

  items.sort((a, b) => {
    if (b.opportunityScore !== a.opportunityScore) {
      return b.opportunityScore - a.opportunityScore;
    }
    const cpmDiff = (b.campaign.cpmRate ?? 0) - (a.campaign.cpmRate ?? 0);
    if (cpmDiff !== 0) return cpmDiff;
    return (b.campaign.budgetRemainingPercent ?? 0) - (a.campaign.budgetRemainingPercent ?? 0);
  });

  if (items.length > 0) {
    items[0].isTopRoiPick = true;
  }

  const finalSnap = getDbSnapshot();
  const finalActor = finalSnap.users.find((u) => u.id === req.user!.id);
  const responsePayload: BatchScanResponse = {
    items,
    totalProcessed: uniqueUrls.length,
    ...(errors.length > 0 ? { errors } : {}),
    ...(finalActor ? { user: toPublicUser(finalActor, finalSnap) } : {}),
  };

  res.json(responsePayload);
});

campaignsRouter.post('/clips/command', requireAuth, async (req: AuthedRequest, res) => {
  const { campaignId, command } = req.body as {
    campaignId?: string;
    command?: string;
  };
  if (!campaignId || !command?.trim()) {
    res.status(400).json({ error: 'campaignId and command are required.' });
    return;
  }
  const db = getDbSnapshot();
  const campaign = db.campaigns.find(
    (c) => c.id === campaignId && (c.userId === req.user!.id || req.user!.is_admin)
  );
  if (!campaign) {
    res.status(404).json({ error: 'Campaign not found.' });
    return;
  }

  try {
    const ai = getGeminiClient();
    const parseResp = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: `COMMAND: "${command.trim()}"\nCAMPAIGN: "${campaign.title}"\nExtract search query as JSON: { "query": string }`,
      config: { responseMimeType: 'application/json' },
    });
    const parsed = JSON.parse((parseResp.text ?? '{}').trim()) as {
      query?: string;
    };
    const searchQuery = parsed.query || command.trim();

    const discovery = await runCompetitorDiscovery({
      campaignId: campaign.id,
      searchQueries: [searchQuery, ...(campaign.rules?.mandatoryHashtags || [])],
      allowedPlatforms: campaign.allowedPlatforms,
      startDate: campaign.startDate,
      strictMatchTerms: campaign.strictMatchTerms || [],
      promotedEntities: campaign.promotedEntities,
      entitySearchTerms: campaign.entitySearchTerms,
      entityHashtags: campaign.entityHashtags,
      broadCategories: campaign.broadCategories,
      campaignTotalViews: campaign.campaignTotalViews,
      impliedTopClipViews: campaign.impliedTopClipViews,
      searchStrategy: campaign.searchStrategy,
      rules: campaign.rules,
      campaignContext: { title: campaign.title, summary: campaign.summary },
      systemConfig: db.systemConfig,
    });

    const evaluated = await evaluateClipsComplianceWithGemini({
      candidates: discovery.videos,
      rules: campaign.rules,
      campaignTitle: campaign.title,
    });

    const updatedVideos = evaluated.slice(0, 5);
    await mutateDb((d) => {
      const target = d.campaigns.find((c) => c.id === campaign.id);
      if (target) {
        target.videos = updatedVideos;
        target.updatedAt = new Date().toISOString();
      }
    });

    res.json({
      success: true,
      reply: `Executed command "${command}": found and verified ${updatedVideos.length} matching clips for ${searchQuery}.`,
      videos: updatedVideos,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Clip command execution failed.',
    });
  }
});


