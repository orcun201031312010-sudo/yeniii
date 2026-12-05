import { Router } from 'express';
import multer from 'multer';
import type {
  BatchScanItem,
  BatchScanResponse,
  Campaign,
  PreflightCheckInput,
  RadarCampaign,
} from '../../shared/types';
import {
  buildRadarCampaignSummary,
  calculateCampaignOpportunityScore,
  computeCampaignChannelFit,
  computeEnhancedOpportunityScore,
  extractOfficialBrandSlugs,
  inferRecurringHashtagsFromClips,
  isBlacklistedHashtag,
  isGenericBroadHashtag,
  isOfficialBrandCreatorHandle,
  mergeRules,
  normalizeCampaignSlug,
  normalizeContentRewardsUrl,
  runPreflightCheck,
  stableUrlHash,
} from '../../shared/engine';
import {
  appendActivity,
  type ClipfyDatabase,
  getCampaignBudgetMetrics,
  getDbSnapshot,
  incrementCacheHitSaved,
  mutateDb,
  notifyWatchersOfLowBudget,
  recordBudgetSnapshot,
  recordUserClipperStreak,
  resolveCampaignSnapshotKey,
  resolveEffectivePlanTier,
  sortPublicAuditFeed,
  toPublicUser,
  toSanitizedPublicAuditItem,
  touchUserActivity,
  upsertPublicAuditFeedEntry,
} from '../db';
import {
  analyzeFileWithGemini,
  auditSubmissionRejectionShield,
  generateCopilotReply,
  generateHookAndCapCutStudio,
} from '../gemini';
import { type AuthedRequest, requireAuth } from '../middleware/auth';
import { createRateLimiter } from '../middleware/rateLimit';
import {
  discoverPublicContentRewardsCampaigns,
  fetchAndParseCampaign,
  isGenericSiteShellCopy,
} from '../services/contentRewards';
import {
  applyUniversalVideoGate,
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

const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const lastResearchAtByUser = new Map<string, number>();

const analyzeRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 20,
  message: 'Campaign analysis rate limit reached. Please wait a moment before analyzing more campaigns.',
});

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

function sanitizeCampaignForDisplay(
  campaign: Campaign,
  db?: ClipfyDatabase
): Campaign {
  let cleanRules = campaign.rules ? mergeRules(campaign.rules, {}) : campaign.rules;

  const officialSlugs = extractOfficialBrandSlugs(cleanRules, {
    title: campaign.title,
    summary: campaign.summary,
  });

  const filterVideos = (list?: Campaign['videos']) =>
    (list || []).filter(
      (v) => v.isManualLink || !isOfficialBrandCreatorHandle(v, officialSlugs)
    );

  const rawTop =
    Array.isArray(campaign.topVideos) && campaign.topVideos.length > 0
      ? campaign.topVideos
      : campaign.videos || [];
  const filteredVideos = filterVideos(campaign.videos);
  const filteredTopVideos = filterVideos(rawTop).slice(0, 5);

  let cleanKpis = campaign.kpis;
  let cleanViewsToBeatTop5 = campaign.viewsToBeatTop5;
  if (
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

  if (cleanRules && (cleanRules.mandatoryHashtags || []).length === 0) {
    const inferredTags = inferRecurringHashtagsFromClips(
      filteredTopVideos.length > 0 ? filteredTopVideos : filteredVideos,
      2
    );
    if (inferredTags.length > 0) {
      cleanRules = {
        ...cleanRules,
        mandatoryHashtags: inferredTags,
      };
    }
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
campaignsRouter.get('/workspace-meta', (_req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  res.json({
    featuredCampaigns: db.systemConfig.featuredCampaigns || [],
    announcement: db.systemConfig.announcement || null,
  });
});

campaignsRouter.get('/radar', (_req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  res.json({ radarCampaigns: buildDeduplicatedRadarList(db) });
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
}) {
  const { db, campaignRecord, scraped } = params;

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
    } else if (db.systemConfig.botPool.length > 0) {
      db.systemConfig.botStatus = 'expired';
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
  db.systemConfig.telemetry.geminiCalls += scraped.geminiCallCount || 0;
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

  const scraped = await fetchAndParseCampaign({
    rawUrl: params.rawUrl,
    userId: user.id,
    personalCookiesEncrypted: user.personalCrCookiesEncrypted,
    personalCrStatus: user.personalCrStatus,
    systemConfig: snapshot.systemConfig,
  });

  const campaignSlug = normalizeCampaignSlug(scraped.crCampaignId);
  const existingForSameSlug =
    params.existingCampaign &&
    normalizeCampaignSlug(params.existingCampaign.crCampaignId) === campaignSlug
      ? (params.existingCampaign.topVideos || params.existingCampaign.videos).filter(
          (v) => Boolean(v.isManualLink)
        )
      : [];

  let finalRules = mergeRules(scraped.rules, {});

  const discovery = await runCompetitorDiscovery({
    campaignId: params.campaignId,
    campaignSlug,
    searchQueries: scraped.searchQueries,
    strictMatchTerms: scraped.strictMatchTerms,
    rules: finalRules,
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
  if (finalRules.mandatoryHashtags.length === 0 && discovery.videos.length >= 2) {
    const inferredTags = inferRecurringHashtagsFromClips(discovery.videos, 2);
    if (inferredTags.length > 0) {
      finalRules = {
        ...finalRules,
        mandatoryHashtags: inferredTags,
      };
      extraDiagnostics.push(
        `Inferred recurring hashtags from Top 5 clips: ${inferredTags.join(', ')}`
      );
    }
  }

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
    subjectEntities: scraped.subjectEntities,
    searchQueries: scraped.searchQueries,
    strictMatchTerms: scraped.strictMatchTerms,
    materials: scraped.materials,
    platformStats: discovery.platformStats,
    videos: isolatedVideos,
    topVideos: isolatedVideos,
    kpis: discovery.kpis,
    budgetRemaining: scraped.economics.budgetRemaining,
    budgetRemainingPercent: scraped.economics.budgetRemainingPercent,
    cpmRate: scraped.economics.cpmRate,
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
    applyBotUpdatesAndOverrides({ db, campaignRecord, scraped });

    if (!db.topVideosBySlug) db.topVideosBySlug = {};
    db.topVideosBySlug[campaignSlug] = isolatedVideos.map((v) => ({ ...v }));

    const idx = db.campaigns.findIndex((c) => c.id === campaignRecord.id);
    if (idx >= 0) {
      campaignRecord.isPinned = db.campaigns[idx].isPinned;
      db.campaigns[idx] = campaignRecord;
    } else {
      db.campaigns.unshift(campaignRecord);
    }

    const owner = db.users.find((u) => u.id === params.userId);
    if (owner) {
      owner.campaignsAnalyzedCount = (owner.campaignsAnalyzedCount ?? 0) + 1;
      recordUserClipperStreak(db, owner.id);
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

export function findFreshCachedCampaignForSlug(
  db: ClipfyDatabase,
  campaignSlug: string,
  nowMs = Date.now()
): Campaign | undefined {
  return [...db.campaigns]
    .filter((c) => {
      const cSlug = c.campaignSlug || normalizeCampaignSlug(c.crCampaignId);
      if (cSlug !== campaignSlug) return false;
      if (c.status === 'error') return false;
      if (!c.strictMatchTerms?.length && !c.searchQueries?.length) {
        return false;
      }
      if ((c.rules?.mandatoryHashtags || []).some((t) => isBlacklistedHashtag(t))) {
        return false;
      }
      if (isGenericSiteShellCopy(c.summary, c.crCampaignId, c.title)) {
        return false;
      }
      if (
        (c.platformStats || []).some(
          (s) =>
            s.status === 'blocked' ||
            (s.errorMessage && isApifyQuotaOrBillingError(s.errorMessage))
        )
      ) {
        return false;
      }
      return true;
    })
    .sort(
      (a, b) =>
        Date.parse(b.cachedAt || b.updatedAt) -
        Date.parse(a.cachedAt || a.updatedAt)
    )
    .find((c) => {
      const ts = Date.parse(c.cachedAt || c.updatedAt);
      return Number.isFinite(ts) && nowMs - ts < CACHE_TTL_MS;
    });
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
      rules: cleanRules,
      campaignContext: {
        title: freshCached.title,
        summary: freshCached.summary,
      },
    });
    const isolatedVideos = top5Result.videos;

    const cloned: Campaign = sanitizeCampaignForDisplay({
      ...freshCached,
      id: targetId,
      userId,
      campaignSlug,
      rules: cleanRules,
      videos: isolatedVideos,
      topVideos: isolatedVideos,
      kpis: top5Result.kpis,
      servedFromCache: true,
      diagnostics: [
        `Served from <6h global campaign cache (0 Gemini/Apify credits spent)`,
        ...(freshCached.diagnostics || []).filter(
          (d) => !d.startsWith('Served from <6h global campaign cache')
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
    }

    incrementCacheHitSaved(db, 1);

    appendActivity(db, {
      userId,
      type: 'video_scan',
      title: `Loaded Cached Campaign Brief (${cloned.title})`,
      detail: 'Served from <6h global cache (0 external API credits spent).',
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

campaignsRouter.post('/analyze', analyzeRateLimiter, async (req: AuthedRequest, res) => {
  const { url, forceRefresh } = req.body as {
    url?: string;
    forceRefresh?: boolean;
  };
  if (!url || !url.trim()) {
    res.status(400).json({ error: 'Campaign URL is required.' });
    return;
  }

  let crCampaignId: string;
  try {
    crCampaignId = normalizeContentRewardsUrl(url).crCampaignId;
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error ? err.message : 'Invalid contentrewards.com URL.',
    });
    return;
  }

  try {
    const snap = getDbSnapshot();
    const nowMs = Date.now();
    const campaignSlug = normalizeCampaignSlug(crCampaignId);

    // Global < 6h Cache check unless forceRefresh is requested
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
          ...(latestOwner ? { user: toPublicUser(latestOwner, latestSnap) } : {}),
        });
        return;
      }
    }

    // Per-user cooldown check for live research calls (skip when user explicitly clicks forceRefresh)
    const cooldownSeconds = Math.max(
      0,
      Number(snap.systemConfig.researchCooldownSeconds ?? 15)
    );
    if (!forceRefresh && cooldownSeconds > 0) {
      const lastRun = lastResearchAtByUser.get(req.user!.id) || 0;
      const elapsedMs = nowMs - lastRun;
      if (elapsedMs < cooldownSeconds * 1000) {
        const waitSec = Math.ceil((cooldownSeconds * 1000 - elapsedMs) / 1000);
        res.status(429).json({
          error: `Cooldown active: wait ${waitSec}s before starting another live campaign audit.`,
          retryAfterSeconds: waitSec,
        });
        return;
      }
    }

    lastResearchAtByUser.set(req.user!.id, nowMs);

    const existingForUser = snap.campaigns.find(
      (c) => c.userId === req.user!.id && c.crCampaignId === crCampaignId
    );
    const campaignId =
      existingForUser?.id ||
      `camp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const campaign = await executeCampaignPipeline({
      userId: req.user!.id,
      campaignId,
      rawUrl: url,
      existingCampaign: existingForUser,
      bypassCache: Boolean(forceRefresh),
    });
    const latestSnap = getDbSnapshot();
    const latestOwner = latestSnap.users.find((u) => u.id === req.user!.id);
    res.status(201).json({
      campaign,
      cached: false,
      ...(latestOwner ? { user: toPublicUser(latestOwner, latestSnap) } : {}),
    });
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error ? err.message : 'Failed to analyze campaign URL.',
    });
  }
});

campaignsRouter.post('/:id/rerun', analyzeRateLimiter, async (req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const existing = db.campaigns.find(
    (c) => c.id === req.params.id && (c.userId === req.user!.id || req.user!.is_admin)
  );
  if (!existing) {
    res.status(404).json({ error: 'Campaign not found.' });
    return;
  }

  try {
    const campaign = await executeCampaignPipeline({
      userId: existing.userId,
      campaignId: existing.id,
      rawUrl: existing.url,
      existingCampaign: existing,
      bypassCache: true,
    });
    res.json({ campaign });
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error ? err.message : 'Failed to re-run campaign audit.',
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

campaignsRouter.post('/:id/add-video', async (req: AuthedRequest, res) => {
  const { videoUrl } = req.body as { videoUrl?: string };
  if (!videoUrl || !videoUrl.trim()) {
    res.status(400).json({ error: 'Video URL is required.' });
    return;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(videoUrl.trim());
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error('Invalid protocol');
    }
  } catch {
    res.status(400).json({
      error:
        'Enter a valid http/https TikTok, YouTube Shorts, or Instagram Reel URL.',
    });
    return;
  }

  try {
    const manualRaw = await fetchManualVideoMetadata(
      parsedUrl.toString(),
      String(req.params.id)
    );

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

campaignsRouter.post('/:id/preflight-check', (req: AuthedRequest, res) => {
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

  res.json({ result });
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
      await mutateDb((mDb) => {
        incrementCacheHitSaved(mDb, 1);
        touchUserActivity(mDb, req.user!.id);
      });
      res.json({
        studio: {
          ...cachedEntry.studio,
          cached: true,
          cachedAt: cachedEntry.cachedAt,
        },
        cached: true,
        tailoredToDna: Boolean(clipperDna),
      });
      return;
    }
  }

  try {
    const studio = await generateHookAndCapCutStudio({
      campaign,
      customAngle,
      focusVideoUrl,
      clipperDna,
    });
    const nowIso = new Date().toISOString();
    const storedStudio = { ...studio, cached: false, cachedAt: nowIso };

    await mutateDb((mDb) => {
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
        creditsDelta: 0,
      });
    });

    res.json({
      studio: storedStudio,
      cached: false,
      tailoredToDna: Boolean(clipperDna),
    });
  } catch (err) {
    res.status(502).json({
      error:
        err instanceof Error
          ? err.message
          : 'Failed to generate AI hooks and CapCut blueprints.',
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
      await mutateDb((mDb) => {
        incrementCacheHitSaved(mDb, 1);
        touchUserActivity(mDb, req.user!.id);
      });
      res.json({
        studio: {
          ...cachedEntry.studio,
          cached: true,
          cachedAt: cachedEntry.cachedAt,
        },
        cached: true,
        tailoredToDna: Boolean(clipperDna),
      });
      return;
    }
  }

  try {
    const studio = await generateHookAndCapCutStudio({
      campaign,
      customAngle,
      focusVideoUrl,
      clipperDna,
    });
    const nowIso = new Date().toISOString();
    const storedStudio = { ...studio, cached: false, cachedAt: nowIso };

    await mutateDb((mDb) => {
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
    });

    res.json({
      studio: storedStudio,
      cached: false,
      tailoredToDna: Boolean(clipperDna),
    });
  } catch (err) {
    res.status(502).json({
      error:
        err instanceof Error
          ? err.message
          : 'Failed to generate AI hooks.',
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

  try {
    const audit = await auditSubmissionRejectionShield({
      campaign,
      draftCaption: draftCaption || '',
      bioUrl: bioUrl || '',
      durationAndFormatNotes: durationAndFormatNotes || '',
      platform,
    });

    await mutateDb((mDb) => {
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
        creditsDelta: 0,
      });
    });

    res.json({ audit });
  } catch (err) {
    res.status(502).json({
      error:
        err instanceof Error
          ? err.message
          : 'Rejection Shield audit failed. Verify GEMINI_API_KEY configuration.',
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

  for (const targetUrl of uniqueUrls) {
    try {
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
        const existingForUser = currentSnap.campaigns.find(
          (c) => c.userId === req.user!.id && c.crCampaignId === crCampaignId
        );
        const campaignId =
          existingForUser?.id ||
          `camp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        analyzedCampaign = await executeCampaignPipeline({
          userId: req.user!.id,
          campaignId,
          rawUrl: targetUrl,
          existingCampaign: existingForUser,
          bypassCache: Boolean(body.forceRefresh),
        });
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
      errors.push({
        url: targetUrl,
        error:
          err instanceof Error ? err.message : 'Unable to analyze campaign URL.',
      });
    }
  }

  if (items.length === 0 && errors.length > 0) {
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

  const responsePayload: BatchScanResponse = {
    items,
    totalProcessed: uniqueUrls.length,
    ...(errors.length > 0 ? { errors } : {}),
  };

  res.json(responsePayload);
});

