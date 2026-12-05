import { Router } from 'express';
import type { CampaignRules, PublicUser, User } from '../../shared/types';
import {
  appendActivity,
  getDbSnapshot,
  hasProOrAgencyAccess,
  mutateDb,
  toPublicUser,
  touchUserActivity,
} from '../db';
import { reverseEngineerWinnerWithGemini } from '../gemini';
import { type AuthedRequest, requireAuth } from '../middleware/auth';
import { createRateLimiter } from '../middleware/rateLimit';
import { SsrfValidationError, assertSafeExternalUrl } from '../security/ssrf';
import { fetchYouTubeClipContext } from '../services/youtubeTimestamps';

export const reverseEngineerRouter = Router();

export const FREE_XRAY_DAILY_LIMIT = 2;

const reverseEngineerRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 20,
  message: 'Winner X-Ray rate limit reached. Please wait a moment.',
});

export function getUtcDateKey(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function evaluateXRayQuota(
  user: Pick<User, 'xrayUsageDate' | 'xrayUsageCount'>,
  isUnlimited: boolean,
  todayUtc = getUtcDateKey()
): {
  allowed: boolean;
  usedToday: number;
  remainingDailyScans: number | null;
  dailyLimit: number | null;
} {
  if (isUnlimited) {
    return {
      allowed: true,
      usedToday: 0,
      remainingDailyScans: null,
      dailyLimit: null,
    };
  }

  const usedToday =
    user.xrayUsageDate === todayUtc
      ? Math.max(0, Math.round(Number(user.xrayUsageCount ?? 0) || 0))
      : 0;
  const remainingDailyScans = Math.max(0, FREE_XRAY_DAILY_LIMIT - usedToday);

  return {
    allowed: usedToday < FREE_XRAY_DAILY_LIMIT,
    usedToday,
    remainingDailyScans,
    dailyLimit: FREE_XRAY_DAILY_LIMIT,
  };
}

reverseEngineerRouter.use(requireAuth);

reverseEngineerRouter.post(
  '/',
  reverseEngineerRateLimiter,
  async (req: AuthedRequest, res) => {
    const body = (req.body || {}) as {
      clipUrl?: string;
      clipTitle?: string;
      platform?: string;
      views?: number;
      viewsPerDay?: number;
      campaignId?: string;
      campaignTitle?: string;
      campaignRules?: Partial<CampaignRules>;
    };

    const rawClipUrl = String(body.clipUrl || '').trim();
    if (!rawClipUrl) {
      res.status(400).json({ error: 'clipUrl is required.' });
      return;
    }

    let clipUrl: string;
    try {
      clipUrl = assertSafeExternalUrl(rawClipUrl).toString();
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof SsrfValidationError
            ? err.message
            : 'Enter a valid clip URL from an approved platform.',
      });
      return;
    }

    const snap = getDbSnapshot();
    const currentUser = snap.users.find((u) => u.id === req.user!.id);
    if (!currentUser) {
      res.status(401).json({ error: 'User session not found.' });
      return;
    }

    const todayUtc = getUtcDateKey();
    const isUnlimited = hasProOrAgencyAccess(snap, currentUser);
    const quotaBefore = evaluateXRayQuota(currentUser, isUnlimited, todayUtc);

    if (!quotaBefore.allowed) {
      res.status(402).json({
        error:
          'Daily Free limit reached (2/2 Winner X-Ray scans used today). Upgrade to Pro for unlimited reverse-engineering.',
        code: 'XRAY_DAILY_LIMIT',
        dailyLimit: FREE_XRAY_DAILY_LIMIT,
        remainingDailyScans: 0,
      });
      return;
    }

    const matchedCampaign = body.campaignId
      ? snap.campaigns.find(
          (c) =>
            c.id === body.campaignId &&
            (c.userId === req.user!.id || req.user!.is_admin)
        )
      : undefined;

    const resolvedCampaignTitle =
      String(body.campaignTitle || matchedCampaign?.title || '').trim() ||
      'Active Campaign';
    const resolvedRules: Partial<CampaignRules> =
      matchedCampaign?.rules || body.campaignRules || {};

    try {
      const ytMetadata = await fetchYouTubeClipContext(
        clipUrl,
        snap.systemConfig
      );

      const result = await reverseEngineerWinnerWithGemini({
        clipUrl,
        clipTitle: String(body.clipTitle || '').trim(),
        platform: String(body.platform || 'Short-Form').trim(),
        views: Math.max(0, Number(body.views ?? 0) || 0),
        viewsPerDay: Math.max(0, Number(body.viewsPerDay ?? 0) || 0),
        campaignTitle: resolvedCampaignTitle,
        campaignRules: resolvedRules,
        ytMetadata,
      });

      let updatedUser: PublicUser | undefined;
      let remainingAfter: number | null = isUnlimited ? null : 0;

      await mutateDb((db) => {
        const owner = db.users.find((u) => u.id === req.user!.id);
        if (owner) {
          const ownerUnlimited = hasProOrAgencyAccess(db, owner);
          if (!ownerUnlimited) {
            const priorUsed =
              owner.xrayUsageDate === todayUtc
                ? Math.max(0, Math.round(Number(owner.xrayUsageCount ?? 0) || 0))
                : 0;
            owner.xrayUsageDate = todayUtc;
            owner.xrayUsageCount = priorUsed + 1;
            remainingAfter = Math.max(
              0,
              FREE_XRAY_DAILY_LIMIT - owner.xrayUsageCount
            );
          } else {
            remainingAfter = null;
          }
          touchUserActivity(db, owner.id);
          updatedUser = toPublicUser(owner, db);
        }

        if (!db.systemConfig.telemetry) {
          db.systemConfig.telemetry = {
            geminiCalls: 0,
            crayoJobs: 0,
            cacheHits: 0,
          };
        }
        db.systemConfig.telemetry.geminiCalls += 1;

        appendActivity(db, {
          userId: req.user!.id,
          type: 'gemini_analysis',
          title: `Winner X-Ray (${result.platform})`,
          detail: `Reverse-engineered ${result.clipTitle.slice(0, 60)} — Replicability ${result.replicabilityScore}/100.`,
          creditsDelta: 0,
        });
      });

      res.json({
        result,
        remainingDailyScans: remainingAfter,
        dailyLimit: isUnlimited ? null : FREE_XRAY_DAILY_LIMIT,
        modelUsed: result.modelUsed,
        ...(updatedUser ? { user: updatedUser } : {}),
      });
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Unable to reverse-engineer clip right now.',
      });
    }
  }
);
