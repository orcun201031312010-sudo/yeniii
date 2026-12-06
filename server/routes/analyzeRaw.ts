import { Router } from 'express';
import type { Campaign, PlatformStats } from '../../shared/types';
import {
  calculateCampaignOpportunityScore,
  mergeRules,
  normalizeAllowedPlatforms,
  normalizeCampaignSlug,
  normalizeContentRewardsUrl,
  stableUrlHash,
} from '../../shared/engine';
import {
  appendActivity,
  completeActivationStep,
  extractClientIp,
  getCampaignBudgetMetrics,
  getDbSnapshot,
  mutateDb,
  recordBudgetSnapshot,
  recordFreshCampaignScanUsage,
  recordUserClipperStreak,
  resolveDailyScanQuota,
  toPublicUser,
  unlockPendingReferralBonusForUser,
} from '../db';
import { analyzeRawBriefWithGemini } from '../gemini';
import { type AuthedRequest, requireAuth } from '../middleware/auth';
import { analyzeRateLimiter } from '../middleware/rateLimit';
import { SsrfValidationError, assertSafeExternalUrl } from '../security/ssrf';
import { runCompetitorDiscovery } from '../services/discovery';
import { sanitizeCampaignForDisplay } from './campaignsAndCopilot';

const ALLOWED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

const MAX_IMAGE_BYTES = 6 * 1024 * 1024; // 6 MB

const analyzeRawRateLimiter = analyzeRateLimiter;

function normalizeImagePayload(rawBase64?: unknown, rawMime?: unknown): {
  base64?: string;
  mimeType?: string;
  error?: string;
} {
  if (rawBase64 === undefined || rawBase64 === null || rawBase64 === '') {
    return {};
  }
  if (typeof rawBase64 !== 'string') {
    return { error: 'imageBase64 must be a base64-encoded string.' };
  }

  let dataPart = rawBase64.trim();
  let detectedMime = typeof rawMime === 'string' ? rawMime.trim().toLowerCase() : '';

  const dataUriMatch = dataPart.match(/^data:([^;]+);base64,(.+)$/i);
  if (dataUriMatch) {
    detectedMime = detectedMime || dataUriMatch[1].trim().toLowerCase();
    dataPart = dataUriMatch[2].trim();
  }

  if (detectedMime === 'image/jpg') {
    detectedMime = 'image/jpeg';
  }

  if (!detectedMime || !ALLOWED_IMAGE_MIMES.has(detectedMime)) {
    return {
      error:
        'Unsupported screenshot format. Upload or paste a PNG, JPEG, WEBP, or GIF image.',
    };
  }

  const compactBase64 = dataPart.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(compactBase64)) {
    return { error: 'Invalid base64 image payload.' };
  }

  const approxBytes = Buffer.byteLength(compactBase64, 'base64');
  if (approxBytes === 0) {
    return { error: 'Uploaded screenshot appears empty.' };
  }
  if (approxBytes > MAX_IMAGE_BYTES) {
    return { error: 'Screenshot exceeds the 6 MB upload limit.' };
  }

  return { base64: compactBase64, mimeType: detectedMime };
}

function buildIdlePlatformStats(
  allowedPlatforms: Array<'tiktok' | 'youtube' | 'instagram'>
): PlatformStats[] {
  const entries: Array<{
    key: 'tiktok' | 'youtube' | 'instagram';
    label: PlatformStats['platform'];
  }> = [
    { key: 'tiktok', label: 'TikTok' },
    { key: 'youtube', label: 'YouTube Shorts' },
    { key: 'instagram', label: 'Instagram Reels' },
  ];
  return entries.map(({ key, label }) => {
    const allowed = allowedPlatforms.includes(key);
    return {
      platform: label,
      status: allowed ? 'done' : 'skipped',
      foundCount: 0,
      matchedTagsDateCount: 0,
      passedFullBriefCount: 0,
      ...(allowed ? {} : { fallbackReason: 'Excluded by campaign brief' }),
    };
  });
}

export function createAnalyzeRawRouter(
  analyzerFn: typeof analyzeRawBriefWithGemini = analyzeRawBriefWithGemini
): Router {
  const router = Router();
  router.use(requireAuth);

  router.post('/', analyzeRawRateLimiter, async (req: AuthedRequest, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      rawText?: unknown;
      imageBase64?: unknown;
      imageMimeType?: unknown;
      sourceUrl?: unknown;
      runDiscovery?: unknown;
    };

    const rawText = typeof body.rawText === 'string' ? body.rawText.trim() : '';
    const imageCheck = normalizeImagePayload(body.imageBase64, body.imageMimeType);
    if (imageCheck.error) {
      res.status(400).json({ ok: false, error: imageCheck.error });
      return;
    }

    const hasImage = Boolean(imageCheck.base64 && imageCheck.mimeType);
    if (!hasImage && rawText.length < 8) {
      res.status(400).json({
        ok: false,
        error:
          'Paste campaign rules text (at least 8 characters) or upload/paste a brief screenshot.',
      });
      return;
    }

    let validatedSourceUrl = '';
    if (typeof body.sourceUrl === 'string' && body.sourceUrl.trim()) {
      try {
        validatedSourceUrl = assertSafeExternalUrl(body.sourceUrl.trim()).toString();
      } catch (err) {
        res.status(400).json({
          ok: false,
          error:
            err instanceof SsrfValidationError
              ? err.message
              : 'Optional campaign URL must be a valid approved platform URL.',
        });
        return;
      }
    }

    const clientIp = extractClientIp(req);
    const browserId =
      typeof req.headers['x-clipfy-browser-id'] === 'string'
        ? req.headers['x-clipfy-browser-id']
        : typeof (body as { browserId?: unknown }).browserId === 'string'
        ? String((body as { browserId?: string }).browserId)
        : undefined;

    if (!req.user?.is_admin) {
      const preSnap = getDbSnapshot();
      const actor = preSnap.users.find((u) => u.id === req.user!.id);
      if (actor) {
        const quota = resolveDailyScanQuota(
          preSnap,
          actor,
          browserId,
          Date.now(),
          clientIp
        );
        if (quota.exceeded) {
          res.status(429).json({
            ok: false,
            code: 'FREE_QUOTA_EXCEEDED',
            error:
              'Daily Free-tier scan limit reached (2/2 fresh scans today). Upgrade to Clipfy Pro for unlimited scans.',
            dailyScansUsed: quota.dailyScansUsed,
            dailyScansLimit: quota.dailyScansLimit,
            dailyScansRemaining: 0,
            upgradeRequired: true,
          });
          return;
        }
      }
    }

    try {
      const extracted = await analyzerFn({
        rawText: rawText || undefined,
        imageBase64: imageCheck.base64,
        imageMimeType: imageCheck.mimeType,
        sourceUrl: validatedSourceUrl || undefined,
      });

      const snapshot = getDbSnapshot();
      const allowedPlatforms = normalizeAllowedPlatforms(extracted.allowedPlatforms);

      const fallbackRules = (
        extracted as unknown as { rules?: Partial<Campaign['rules']> }
      ).rules;
      const safeRequiredBioUrls =
        extracted.requiredBioUrls || fallbackRules?.requiredBioUrls || [];

      let finalRules = mergeRules(
        {
          aiBanned: extracted.aiBanned ?? fallbackRules?.aiBanned ?? false,
          aiBanReasons: extracted.aiBanReasons || fallbackRules?.aiBanReasons || [],
          mandatoryHashtags:
            extracted.mandatoryHashtags || fallbackRules?.mandatoryHashtags || [],
          requiredPhrases:
            extracted.requiredPhrases || fallbackRules?.requiredPhrases || [],
          requiredHandles:
            extracted.requiredHandles || fallbackRules?.requiredHandles || [],
          requiredBioUrls: safeRequiredBioUrls,
          ...(extracted.bioRuleText ||
          fallbackRules?.bioRule?.requiredBioText ||
          safeRequiredBioUrls[0]?.url
            ? {
                bioRule: {
                  ...(extracted.bioRuleText || fallbackRules?.bioRule?.requiredBioText
                    ? {
                        requiredBioText:
                          extracted.bioRuleText ||
                          fallbackRules?.bioRule?.requiredBioText,
                      }
                    : {}),
                  ...(safeRequiredBioUrls[0]?.url
                    ? { requiredBioUrl: safeRequiredBioUrls[0].url }
                    : {}),
                },
              }
            : {}),
          ...(extracted.pinnedCommentRule || fallbackRules?.pinnedCommentRule
            ? {
                pinnedCommentRule:
                  extracted.pinnedCommentRule || fallbackRules?.pinnedCommentRule,
              }
            : {}),
          ...(extracted.groupLinks?.length || fallbackRules?.groupLinks?.length
            ? {
                groupLinks:
                  extracted.groupLinks || fallbackRules?.groupLinks || [],
              }
            : {}),
          ...(extracted.exampleCaptions?.length ||
          fallbackRules?.exampleCaptions?.length
            ? {
                exampleCaptions:
                  extracted.exampleCaptions ||
                  fallbackRules?.exampleCaptions ||
                  [],
              }
            : {}),
          contentRules: extracted.cleanRules || fallbackRules?.contentRules || [],
          prohibitedContent:
            extracted.prohibited || fallbackRules?.prohibitedContent || [],
          otherRequirements: fallbackRules?.otherRequirements || [],
        },
        {}
      );

      let crCampaignId = '';
      let canonicalUrl = validatedSourceUrl;
      if (validatedSourceUrl && /contentrewards\.com/i.test(validatedSourceUrl)) {
        try {
          const norm = normalizeContentRewardsUrl(validatedSourceUrl);
          crCampaignId = norm.crCampaignId;
          canonicalUrl = norm.normalizedUrl;
        } catch {
          // Use raw slug fallback below
        }
      }

      const rawSlugBase = normalizeCampaignSlug(
        extracted.campaignTitle || 'raw-brief'
      );
      if (!crCampaignId) {
        const seed = `${extracted.campaignTitle}|${rawText.slice(0, 120)}|${Date.now()}`;
        crCampaignId = `raw-${rawSlugBase.slice(0, 32)}-${stableUrlHash(seed).slice(0, 6)}`;
      }
      if (!canonicalUrl) {
        canonicalUrl = `https://contentrewards.com/c/campaigns/${crCampaignId}`;
      }

      const campaignSlug = normalizeCampaignSlug(crCampaignId);
      const campaignId = `camp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

      let videos: Campaign['videos'] = [];
      let platformStats: PlatformStats[] = buildIdlePlatformStats(allowedPlatforms);
      let kpis: Campaign['kpis'] = {
        viewsToBeat5th: 0,
        medianViews: 0,
        bestVideoViews: 0,
        avgEngagement: 0,
      };
      let queriesUsed: string[] = [];
      let platformDiagnostics: { tiktok?: string; youtube?: string; instagram?: string } = {};
      let discoveryGeminiCallCount = 0;

      const shouldRunDiscovery =
        body.runDiscovery !== false &&
        (extracted.searchQueries.length > 0 ||
          (extracted.searchStrategy?.cleanSearchQueries?.length ?? 0) > 0 ||
          (extracted.searchStrategy?.primaryHashtags.length ?? 0) > 0 ||
          (extracted.searchStrategy?.fallbackKeywords.length ?? 0) > 0);
      if (shouldRunDiscovery) {
        try {
          const discovery = await runCompetitorDiscovery({
            campaignId,
            campaignSlug,
            searchQueries: extracted.searchQueries,
            strictMatchTerms: extracted.strictMatchTerms,
            promotedEntities: extracted.promotedEntities,
            entitySearchTerms: extracted.entitySearchTerms,
            entityHashtags: extracted.entityHashtags,
            broadCategories: extracted.broadCategories,
            searchStrategy: extracted.searchStrategy,
            rules: finalRules,
            allowedPlatforms,
            startDate: extracted.startDate,
            systemConfig: snapshot.systemConfig,
            campaignContext: {
              title: extracted.campaignTitle,
              summary: extracted.summary,
            },
          });
          videos = discovery.videos.map((v) => ({ ...v, campaignId }));
          platformStats = discovery.platformStats;
          kpis = discovery.kpis;
          queriesUsed = discovery.queriesUsed;
          platformDiagnostics = discovery.platformDiagnostics;
          discoveryGeminiCallCount = discovery.geminiCallCount || 0;
        } catch {
          // Keep structured rules even if external competitor discovery fails
        }
      }

      const nowIso = new Date().toISOString();
      const viewsToBeatTop5 = kpis.viewsToBeat5th;
      const opportunityScore = calculateCampaignOpportunityScore({
        budgetRemaining: extracted.budgetRemaining,
        budgetRemainingPercent: extracted.budgetRemainingPercent,
        cpmRate: extracted.cpmRateNumber,
        viewsToBeatTop5,
        aiBanned: finalRules.aiBanned,
      });

      const sourceMode = hasImage && rawText
        ? 'screenshot + text'
        : hasImage
        ? 'screenshot'
        : 'pasted text';

      const campaignRecord: Campaign = {
        id: campaignId,
        userId: req.user!.id,
        crCampaignId,
        campaignSlug,
        url: canonicalUrl,
        title: extracted.campaignTitle,
        summary: extracted.summary,
        status: 'done',
        startDate: extracted.startDate,
        startDateIsApprox: !extracted.startDate,
        materialsLocked: false,
        cookieBlocked: false,
        diagnostics: [
          `Parsed via Smart Brief Fallback (${sourceMode}) using ${extracted.modelUsed}`,
          `Allowed platforms: ${allowedPlatforms.join(', ')}`,
          `Subject entities: ${extracted.subjectEntities.join(', ') || 'None'}`,
          ...(extracted.searchStrategy?.primaryHashtags.length
            ? [
                `Search strategy primary tags: ${extracted.searchStrategy.primaryHashtags.join(', ')}`,
              ]
            : []),
          ...(queriesUsed.length > 0
            ? [`Discovery queries executed: ${queriesUsed.join(', ')}`]
            : []),
        ],
        rules: finalRules,
        allowedPlatforms,
        promotedEntities: extracted.promotedEntities,
        entitySearchTerms: extracted.entitySearchTerms,
        entityHashtags: extracted.entityHashtags,
        broadCategories: extracted.broadCategories,
        subjectEntities: extracted.subjectEntities,
        searchQueries: extracted.searchQueries,
        strictMatchTerms: extracted.strictMatchTerms,
        searchStrategy: extracted.searchStrategy,
        platformDiagnostics,
        materials: extracted.sourceAssets,
        platformStats,
        videos,
        topVideos: videos,
        kpis,
        budgetRemaining: extracted.budgetRemaining,
        budgetRemainingPercent: extracted.budgetRemainingPercent,
        cpmRate: extracted.cpmRateNumber,
        maxPayoutPerClip: extracted.maxPayoutPerClip,
        viewsToBeatTop5,
        opportunityScore,
        cachedAt: nowIso,
        servedFromCache: false,
        updatedAt: nowIso,
      };

      const persisted = await mutateDb((db) => {
        db.campaigns.unshift(campaignRecord);

        const owner = db.users.find((u) => u.id === req.user!.id);
        if (owner) {
          owner.campaignsAnalyzedCount = (owner.campaignsAnalyzedCount ?? 0) + 1;
          recordUserClipperStreak(db, owner.id);
          completeActivationStep(db, owner.id, 'audit_first_brief');
          recordFreshCampaignScanUsage(db, owner, browserId, Date.now(), clientIp);
          unlockPendingReferralBonusForUser(db, owner.id, 'campaign_analyze');
        }

        if (!db.systemConfig.telemetry) {
          db.systemConfig.telemetry = { geminiCalls: 0, crayoJobs: 0, cacheHits: 0 };
        }
        db.systemConfig.telemetry.geminiCalls += 1 + discoveryGeminiCallCount;

        appendActivity(db, {
          userId: req.user!.id,
          type: 'gemini_analysis',
          title: `Smart Brief Fallback: ${campaignRecord.title}`,
          detail: `Parsed ${sourceMode} into structured rules & compliance brief (${videos.length} matching clips).`,
          creditsDelta: 0,
        });

        recordBudgetSnapshot(db, campaignRecord, nowIso);
        campaignRecord.budgetBurn = getCampaignBudgetMetrics(db, campaignRecord);

        return {
          campaign: sanitizeCampaignForDisplay(campaignRecord, db),
          user: owner ? toPublicUser(owner, db) : undefined,
        };
      });

      res.status(201).json({
        ok: true,
        sourceMode,
        campaign: persisted.campaign,
        ...(persisted.user ? { user: persisted.user } : {}),
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to parse brief text or screenshot.';
      const status = /GEMINI_API_KEY/i.test(msg) ? 400 : 502;
      res.status(status).json({ ok: false, error: msg });
    }
  });

  return router;
}

export const analyzeRawRouter = createAnalyzeRawRouter();
