import { Router } from 'express';
import { stableUrlHash } from '../../shared/engine';
import {
  appendActivity,
  getDbSnapshot,
  incrementCacheHitSaved,
  mutateDb,
  touchUserActivity,
} from '../db';
import { type AuthedRequest, requireAuth } from '../middleware/auth';
import { createRateLimiter } from '../middleware/rateLimit';
import { SsrfValidationError, assertSafeExternalUrl } from '../security/ssrf';
import {
  analyzeYouTubeTimestampsPipeline,
  validateYouTubeUrl,
} from '../services/youtubeTimestamps';

export const timestampsRouter = Router();

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

const timestampsRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 20,
  message: 'Viral Timestamp Finder rate limit reached. Please wait a moment.',
});

timestampsRouter.use(requireAuth);

timestampsRouter.post('/', timestampsRateLimiter, async (req: AuthedRequest, res) => {
  const { youtubeUrl, campaignId, forceRefresh } = (req.body || {}) as {
    youtubeUrl?: string;
    campaignId?: string;
    forceRefresh?: boolean;
  };

  let videoId: string;
  let canonicalUrl: string;
  try {
    assertSafeExternalUrl(youtubeUrl || '');
    const validated = validateYouTubeUrl(youtubeUrl || '');
    videoId = validated.videoId;
    canonicalUrl = validated.canonicalUrl;
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof SsrfValidationError
          ? err.message
          : err instanceof Error
          ? err.message
          : 'Enter a valid YouTube URL.',
    });
    return;
  }

  const snap = getDbSnapshot();
  const campaign = campaignId
    ? snap.campaigns.find(
        (c) =>
          c.id === campaignId &&
          (c.userId === req.user!.id || req.user!.is_admin)
      ) || null
    : null;

  const cacheKey = stableUrlHash(`${videoId}::${campaign?.campaignSlug || 'global'}`);
  const nowMs = Date.now();

  if (!forceRefresh) {
    const cachedEntry = snap.youtubeTimestampsCache?.[cacheKey];
    if (
      cachedEntry &&
      Number.isFinite(Date.parse(cachedEntry.cachedAt)) &&
      nowMs - Date.parse(cachedEntry.cachedAt) < CACHE_TTL_MS
    ) {
      await mutateDb((db) => {
        incrementCacheHitSaved(db, 1);
        touchUserActivity(db, req.user!.id);
      });
      res.json({
        result: { ...cachedEntry, cached: true },
        cached: true,
      });
      return;
    }
  }

  try {
    const result = await analyzeYouTubeTimestampsPipeline({
      rawUrl: canonicalUrl,
      systemConfig: snap.systemConfig,
      campaign,
    });

    await mutateDb((db) => {
      if (!db.youtubeTimestampsCache) db.youtubeTimestampsCache = {};
      db.youtubeTimestampsCache[cacheKey] = result;
      if (!db.systemConfig.telemetry) {
        db.systemConfig.telemetry = { geminiCalls: 0, crayoJobs: 0, cacheHits: 0 };
      }
      db.systemConfig.telemetry.geminiCalls += 1;
      touchUserActivity(db, req.user!.id);
      appendActivity(db, {
        userId: req.user!.id,
        type: 'gemini_analysis',
        title: `Viral Timestamp Finder (${result.title.slice(0, 50)})`,
        detail: `Extracted ${result.clips.length} high-retention YouTube cut timestamps via ${result.modelUsed}.`,
        creditsDelta: 0,
      });
    });

    res.json({ result, cached: false });
  } catch (err) {
    res.status(502).json({
      error:
        err instanceof Error
          ? err.message
          : 'Unable to analyze YouTube timestamps right now.',
    });
  }
});
