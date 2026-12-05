import { Router } from 'express';
import { stableUrlHash } from '../../shared/engine';
import {
  appendActivity,
  getDbSnapshot,
  hasProOrAgencyAccess,
  incrementCacheHitSaved,
  mutateDb,
  touchUserActivity,
} from '../db';
import { type AuthedRequest, requireAuth } from '../middleware/auth';
import { createRateLimiter } from '../middleware/rateLimit';
import { SsrfValidationError, assertSafeExternalUrl } from '../security/ssrf';
import {
  applyFolderInspectorProGate,
  inspectRawFolderPipeline,
  validateRawFolderUrl,
} from '../services/folderInspector';

export const folderInspectorRouter = Router();

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

const inspectRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 15,
  message: 'Folder inspector rate limit reached. Please wait a moment.',
});

folderInspectorRouter.post(
  '/',
  requireAuth,
  inspectRateLimiter,
  async (req: AuthedRequest, res) => {
    const { folderUrl, campaignId, forceRefresh } = (req.body || {}) as {
      folderUrl?: string;
      campaignId?: string;
      forceRefresh?: boolean;
    };

    let validatedUrl: string;
    try {
      assertSafeExternalUrl(folderUrl || '', {
        extraAllowedHosts: ['drive.google.com', 'dropbox.com'],
      });
      validatedUrl = validateRawFolderUrl(folderUrl || '').url;
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof SsrfValidationError
            ? err.message
            : err instanceof Error
            ? err.message
            : 'Enter a valid https:// Google Drive or Dropbox folder URL.',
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

    const isPro = hasProOrAgencyAccess(snap, req.user!);
    const cacheKey = stableUrlHash(
      `${validatedUrl}::${campaign?.campaignSlug || 'global'}`
    );
    const nowMs = Date.now();

    if (!forceRefresh) {
      const cached = snap.folderInspectCache?.[cacheKey];
      if (
        cached &&
        Number.isFinite(Date.parse(cached.cachedAt)) &&
        nowMs - Date.parse(cached.cachedAt) < CACHE_TTL_MS
      ) {
        await mutateDb((db) => {
          incrementCacheHitSaved(db, 1);
          touchUserActivity(db, req.user!.id);
        });
        const gated = applyFolderInspectorProGate(
          { ...cached, cached: true },
          isPro
        );
        res.json({ result: gated, cached: true });
        return;
      }
    }

    try {
      const fullResult = await inspectRawFolderPipeline({
        rawFolderUrl: validatedUrl,
        campaign,
      });

      await mutateDb((db) => {
        if (!db.folderInspectCache) db.folderInspectCache = {};
        db.folderInspectCache[cacheKey] = fullResult;
        if (!db.systemConfig.telemetry) {
          db.systemConfig.telemetry = { geminiCalls: 0, crayoJobs: 0, cacheHits: 0 };
        }
        db.systemConfig.telemetry.geminiCalls += 1;
        touchUserActivity(db, req.user!.id);
        appendActivity(db, {
          userId: req.user!.id,
          type: 'gemini_analysis',
          title: `Inspected ${fullResult.provider} Raw Folder`,
          detail: `Ranked ${fullResult.items.length} of ${fullResult.totalFilesDetected} media files in "${fullResult.folderTitle}" via ${fullResult.modelUsed}.`,
          creditsDelta: 0,
        });
      });

      const gated = applyFolderInspectorProGate(fullResult, isPro);
      res.json({ result: gated, cached: false });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to inspect raw footage folder.';
      const status = /private|no public media files/i.test(msg) ? 422 : 502;
      res.status(status).json({ error: msg });
    }
  }
);
