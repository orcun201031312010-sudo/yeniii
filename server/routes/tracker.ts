import { Router } from 'express';
import type { PublishedClip, PublishedClipStatus } from '../../shared/types';
import {
  calculateEstimatedEarnings,
  computeMonthlyPayoutSummary,
  extractHandleFromUrl,
  extractYouTubeVideoId,
  getUserLinkedHandles,
  sanitizeMonthlyGoalUsd,
  userHasLinkedHandle,
} from '../../shared/engine';
import {
  CREDIT_ACTION_COSTS,
  appendActivity,
  chargeCreditsAtomic,
  completeActivationStep,
  getDbSnapshot,
  grantCreditsToWallet,
  mutateDb,
  recordTrackedPayoutAuditFeedEntry,
  recordUserClipperStreak,
  refundCreditsAtomic,
  toPublicUser,
  unlockPendingReferralBonusForUser,
} from '../db';
import { type AuthedRequest, requireAuth } from '../middleware/auth';
import { folderAndClipRateLimiter } from '../middleware/rateLimit';
import { stripServerEmojis, withUpstreamTimeout } from '../security/sliceGuard';
import { SsrfValidationError, assertSafeExternalUrl } from '../security/ssrf';
import { withUserCreditLock } from '../security/userMutex';
import { batchSyncPostMetrics, fetchLivePostMetrics } from '../services/discovery';
import {
  batchFetchYouTubeVideoStats,
  fetchYouTubeChannelAndShorts,
  shortMatchesCampaign,
} from '../services/youtubeChannels';
import multer from 'multer';
import { auditPayoutReceiptWithGemini } from '../gemini';

export const upload = multer({ limits: { fileSize: 5 * 1024 * 1024 } });

const DEFAULT_TRACKER_SYNC_TIMEOUT_MS = Number(
  process.env.TRACKER_SYNC_TIMEOUT_MS || 60_000
);

const VALID_CLIP_STATUSES = new Set<PublishedClipStatus>([
  'Pending Review',
  'Approved',
  'Paid',
  'Drafting',
  'Posted',
  'Submitted',
]);

function normalizeClipStatus(raw: unknown): PublishedClipStatus {
  return typeof raw === 'string' && VALID_CLIP_STATUSES.has(raw as PublishedClipStatus)
    ? (raw as PublishedClipStatus)
    : 'Pending Review';
}

export function createTrackerRouter(options?: {
  batchSyncFn?: typeof batchSyncPostMetrics;
  batchYouTubeStatsFn?: typeof batchFetchYouTubeVideoStats;
  fetchLiveMetricsFn?: typeof fetchLivePostMetrics;
  auditReceiptFn?: typeof auditPayoutReceiptWithGemini;
  timeoutMs?: number;
}) {
  const router = Router();
  const batchSyncFn = options?.batchSyncFn || batchSyncPostMetrics;
  const batchYouTubeStatsFn = options?.batchYouTubeStatsFn || batchFetchYouTubeVideoStats;
  const fetchLiveMetricsFn = options?.fetchLiveMetricsFn || fetchLivePostMetrics;
  const auditReceiptFn = options?.auditReceiptFn || auditPayoutReceiptWithGemini;
  const syncTimeoutMs = options?.timeoutMs ?? DEFAULT_TRACKER_SYNC_TIMEOUT_MS;

  router.use(requireAuth);

  const trackerRouter = router;

function enrichTrackerPayload(
  clips: PublishedClip[],
  campaigns: ReturnType<typeof getDbSnapshot>['campaigns'],
  monthlyGoalUsd?: number
) {
  const byCampId = new Map(campaigns.map((c) => [c.id, c]));

  const enriched = clips.map((clip) => {
    const camp =
      byCampId.get(clip.campaignId) ||
      campaigns.find((c) => c.crCampaignId === clip.campaignId);
    const budgetPercent =
      typeof camp?.budgetRemainingPercent === 'number' &&
      Number.isFinite(camp.budgetRemainingPercent)
        ? camp.budgetRemainingPercent
        : null;
    const budgetRemaining =
      typeof camp?.budgetRemaining === 'number' &&
      Number.isFinite(camp.budgetRemaining)
        ? camp.budgetRemaining
        : null;
    const budgetBurnWarning =
      (budgetPercent !== null && budgetPercent < 20) ||
      (budgetPercent === null && budgetRemaining !== null && budgetRemaining <= 50) ||
      (camp?.adminBudgetStatus || '').toLowerCase().includes('low') ||
      (camp?.adminBudgetStatus || '').toLowerCase().includes('exhaust');

    return {
      ...clip,
      campaignBudgetPercent: budgetPercent,
      campaignBudgetRemaining: budgetRemaining,
      adminBudgetStatus: camp?.adminBudgetStatus,
      budgetBurnWarning,
    };
  });

  const summary = computeMonthlyPayoutSummary(enriched, monthlyGoalUsd);
  const totalViews = enriched.reduce((acc, c) => acc + (c.views || 0), 0);
  const hasLowBudgetWarning = enriched.some((c) => c.budgetBurnWarning);

  return {
    clips: enriched,
    totalEstimatedEarnings: summary.totalEstimatedEarnings,
    totalViews,
    hasLowBudgetWarning,
    monthlyGoalUsd: summary.monthlyGoalUsd,
    verifiedPaidTotal: summary.verifiedPaidTotal,
    approvedTotal: summary.approvedTotal,
    pendingReviewTotal: summary.pendingReviewTotal,
    approvedPendingTotal: summary.approvedPendingTotal,
    progressPercent: summary.progressPercent,
    pipelineProgressPercent: summary.pipelineProgressPercent,
    platformBreakdown: summary.platformBreakdown,
  };
}

  function handleGetClips(req: AuthedRequest, res: import('express').Response) {
    const db = getDbSnapshot();
    const user = db.users.find((u) => u.id === req.user!.id);
    const userClips = (db.publishedClips || [])
      .filter((c) => c.userId === req.user!.id)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    res.json(enrichTrackerPayload(userClips, db.campaigns, user?.monthlyGoalUsd));
  }

  trackerRouter.get('/', handleGetClips);
  trackerRouter.get('/clips', handleGetClips);
  trackerRouter.get('/my-clips', handleGetClips);

async function handleUpdateMonthlyGoal(req: AuthedRequest, res: import('express').Response) {
  const raw = (req.body as { monthlyGoalUsd?: unknown } | undefined)?.monthlyGoalUsd;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 50 || num > 1_000_000) {
    res.status(400).json({
      error: 'Enter a monthly goal between $50 and $1,000,000.',
    });
    return;
  }

  const sanitizedGoal = sanitizeMonthlyGoalUsd(num);
  const payload = await mutateDb((db) => {
    const user = db.users.find((u) => u.id === req.user!.id);
    if (!user) throw new Error('User not found.');
    user.monthlyGoalUsd = sanitizedGoal;
    const userClips = (db.publishedClips || [])
      .filter((c) => c.userId === req.user!.id)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return {
      ...enrichTrackerPayload(userClips, db.campaigns, user.monthlyGoalUsd),
      user: toPublicUser(user, db),
    };
  });

  res.json(payload);
}

trackerRouter.put('/goal', (req: AuthedRequest, res) => {
  void handleUpdateMonthlyGoal(req, res);
});

trackerRouter.patch('/goal', (req: AuthedRequest, res) => {
  void handleUpdateMonthlyGoal(req, res);
});

  async function handlePostClip(req: AuthedRequest, res: import('express').Response) {
    const { campaignId, channelKitId, postUrl, initialViews, status, notes } = req.body as {
      campaignId?: string;
      channelKitId?: string;
      postUrl?: string;
      initialViews?: number;
      status?: PublishedClipStatus;
      notes?: string;
    };

    if (!campaignId || !postUrl?.trim()) {
      res.status(400).json({ error: 'campaignId and postUrl are required.' });
      return;
    }

    let normalizedUrl: string;
    try {
      normalizedUrl = assertSafeExternalUrl(postUrl.trim(), {
        allowedHosts: [
          'tiktok.com',
          'www.tiktok.com',
          'youtube.com',
          'www.youtube.com',
          'youtu.be',
          'instagram.com',
          'www.instagram.com',
        ],
      }).toString();
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof SsrfValidationError
            ? err.message
            : 'Enter a valid https:// clip post URL from TikTok, YouTube, or Instagram.',
      });
      return;
    }

    const snap = getDbSnapshot();
    const campaign = snap.campaigns.find(
      (c) =>
        c.id === campaignId && (c.userId === req.user!.id || req.user!.is_admin)
    );
    if (!campaign) {
      res.status(404).json({ error: 'Campaign not found.' });
      return;
    }

    const userObj = snap.users.find((u) => u.id === req.user!.id);
    if (!userObj || getUserLinkedHandles(userObj).size === 0) {
      res.status(403).json({
        error: 'Add this posting handle to your Account Vault before logging clips from this account',
      });
      return;
    }

    const extractedHandle = extractHandleFromUrl(normalizedUrl);
    if (extractedHandle && !userHasLinkedHandle(userObj, extractedHandle)) {
      const handleWithAt = extractedHandle.startsWith('@') ? extractedHandle : `@${extractedHandle}`;
      res.status(403).json({
        error: `Add ${handleWithAt} to your Account Vault or Connected Channels before logging clips from this account.`,
      });
      return;
    }

    const liveMetrics = await fetchLiveMetricsFn(
      normalizedUrl,
      snap.systemConfig
    );

    if (
      (liveMetrics.authorHandle || liveMetrics.channelId) &&
      !userHasLinkedHandle(userObj, liveMetrics.authorHandle || '', liveMetrics.channelId)
    ) {
      const targetHandle = liveMetrics.authorHandle
        ? (liveMetrics.authorHandle.startsWith('@') ? liveMetrics.authorHandle : `@${liveMetrics.authorHandle}`)
        : (extractedHandle ? (extractedHandle.startsWith('@') ? extractedHandle : `@${extractedHandle}`) : 'this account');
      res.status(403).json({
        error: `Add ${targetHandle} to your Account Vault or Connected Channels before logging clips from this account.`,
      });
      return;
    }

    const views =
      liveMetrics.views > 0
        ? liveMetrics.views
        : Math.max(0, Math.round(Number(initialViews) || 0));
    const likes = liveMetrics.likes;
    const cpmRate = campaign.cpmRate ?? 1.5;
    const maxPayoutPerClip = campaign.maxPayoutPerClip ?? 500;
    const estimatedEarnings = calculateEstimatedEarnings(
      views,
      cpmRate,
      maxPayoutPerClip
    );
    const nowIso = new Date().toISOString();

    const payload = await mutateDb((db) => {
      if (!Array.isArray(db.publishedClips)) db.publishedClips = [];
      const newClip: PublishedClip = {
        id: `pclip_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        userId: req.user!.id,
        campaignId: campaign.id,
        campaignTitle: campaign.title,
        ...(channelKitId ? { channelKitId } : {}),
        platform: liveMetrics.platform,
        postUrl: normalizedUrl,
        views,
        likes,
        cpmRate,
        maxPayoutPerClip,
        estimatedEarnings,
        status: normalizeClipStatus(status),
        ...(typeof notes === 'string' && notes.trim()
          ? { notes: notes.trim().slice(0, 200) }
          : {}),
        lastSyncedAt: nowIso,
        createdAt: nowIso,
      };
      db.publishedClips.unshift(newClip);

      appendActivity(db, {
        userId: req.user!.id,
        type: 'video_scan',
        title: `Tracked Published Clip (${liveMetrics.platform})`,
        detail: `Added clip for ${campaign.title} — ${views.toLocaleString()} views · $${estimatedEarnings.toFixed(2)} est.`,
        creditsDelta: 0,
      });

      const user = db.users.find((u) => u.id === req.user!.id);
      if (user) {
        recordUserClipperStreak(db, user.id);
        completeActivationStep(db, user.id, 'log_first_clip');
        unlockPendingReferralBonusForUser(db, user.id, 'clip_log');
      }
      if (newClip.estimatedEarnings > 0) {
        recordTrackedPayoutAuditFeedEntry(db, {
          campaign,
          clip: newClip,
          actorNameOrEmail: user?.name || user?.email,
        });
      }
      const userClips = db.publishedClips.filter((c) => c.userId === req.user!.id);
      const enriched = enrichTrackerPayload(userClips, db.campaigns, user?.monthlyGoalUsd);
      return {
        ...enriched,
        clip: newClip,
        ...(user ? { user: toPublicUser(user, db) } : {}),
      };
    });

    res.status(201).json(payload);
  }

  trackerRouter.post('/', folderAndClipRateLimiter, handlePostClip);
  trackerRouter.post('/clips', folderAndClipRateLimiter, handlePostClip);
  trackerRouter.post('/log', folderAndClipRateLimiter, handlePostClip);
  trackerRouter.post('/my-clips', folderAndClipRateLimiter, handlePostClip);

trackerRouter.post('/sync', folderAndClipRateLimiter, async (req: AuthedRequest, res) => {
  await withUserCreditLock(req.user!.id, async () => {
  const chargeOutcome = await mutateDb((db) =>
    chargeCreditsAtomic(db, {
      actorUserId: req.user!.id,
      amount: CREDIT_ACTION_COSTS.clips_sync,
      reason: 'My Clips live metrics sync',
    })
  );
  if (!chargeOutcome.ok) {
    res.status(402).json({
      ok: false,
      code: 'INSUFFICIENT_CREDITS',
      error: `Insufficient credits for My Clips sync (${chargeOutcome.required} Credit required; balance: ${chargeOutcome.balance}).`,
      required: chargeOutcome.required,
      balance: chargeOutcome.balance,
    });
    return;
  }

  try {
    const snap = getDbSnapshot();
    const userClips = (snap.publishedClips || []).filter(
      (c) => c.userId === req.user!.id
    );

    const metricsByUrl = await withUpstreamTimeout(
      batchSyncFn(
        userClips.map((c) => c.postUrl),
        snap.systemConfig
      ),
      syncTimeoutMs,
      'My Clips live metrics sync'
    );

    const updates = userClips.map((clip) => ({
      id: clip.id,
      live: metricsByUrl.get(clip.postUrl.trim()) || null,
    }));

    const payload = await mutateDb((db) => {
      const nowIso = new Date().toISOString();
      for (const upd of updates) {
        const target = (db.publishedClips || []).find((c) => c.id === upd.id);
        if (!target) continue;

        const camp = db.campaigns.find(
          (c) => c.id === target.campaignId || c.crCampaignId === target.campaignId
        );
        if (camp) {
          if (typeof camp.cpmRate === 'number') target.cpmRate = camp.cpmRate;
          if (typeof camp.maxPayoutPerClip === 'number') {
            target.maxPayoutPerClip = camp.maxPayoutPerClip;
          }
        }

        if (upd.live?.syncedLive && upd.live.views > 0) {
          target.views = Math.max(target.views, upd.live.views);
          target.likes = Math.max(target.likes, upd.live.likes);
        }
        target.estimatedEarnings = calculateEstimatedEarnings(
          target.views,
          target.cpmRate,
          target.maxPayoutPerClip
        );
        target.lastSyncedAt = nowIso;
      }

      const user = db.users.find((u) => u.id === req.user!.id);
      const updatedUserClips = (db.publishedClips || []).filter(
        (c) => c.userId === req.user!.id
      );
      return {
        ...enrichTrackerPayload(updatedUserClips, db.campaigns, user?.monthlyGoalUsd),
        creditsCharged: CREDIT_ACTION_COSTS.clips_sync,
        ...(user ? { user: toPublicUser(user, db) } : {}),
      };
    });

    res.json(payload);
  } catch (err) {
    await refundCreditsAtomic({
      actorUserId: req.user!.id,
      amount: CREDIT_ACTION_COSTS.clips_sync,
      reason: 'CREDIT_REFUND: My Clips live metrics sync failed or timed out',
    });
    const safeMsg = stripServerEmojis(
      err instanceof Error ? err.message : 'Unable to sync tracked clips.'
    );
    res.status(502).json({
      ok: false,
      error: safeMsg || 'Unable to sync tracked clips.',
    });
  }
  });
});

trackerRouter.post('/sync-youtube', folderAndClipRateLimiter, async (req: AuthedRequest, res) => {
  await withUserCreditLock(req.user!.id, async () => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    autoImportMatched?: boolean;
    campaignId?: string;
    refreshChannels?: boolean;
  };

  const snapCheck = getDbSnapshot();
  const userCheck = snapCheck.users.find((u) => u.id === req.user!.id);
  if (!userCheck) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  const chargeOutcome = await mutateDb((db) =>
    chargeCreditsAtomic(db, {
      actorUserId: req.user!.id,
      amount: CREDIT_ACTION_COSTS.clips_sync,
      reason: 'My Clips YouTube sync & auto-import',
    })
  );
  if (!chargeOutcome.ok) {
    res.status(402).json({
      ok: false,
      code: 'INSUFFICIENT_CREDITS',
      error: `Insufficient credits for YouTube clip sync (${chargeOutcome.required} Credit required; balance: ${chargeOutcome.balance}).`,
      required: chargeOutcome.required,
      balance: chargeOutcome.balance,
    });
    return;
  }

  try {
  const snap = getDbSnapshot();
  const user = snap.users.find((u) => u.id === req.user!.id)!;

  const userClips = (snap.publishedClips || []).filter(
    (c) => c.userId === req.user!.id
  );

  // Optionally refresh connected YouTube channels first so newly uploaded Shorts are discovered
  let connectedChannels = user.connectedYouTubeChannels || [];
  if (body.autoImportMatched && body.refreshChannels && connectedChannels.length > 0) {
    const refreshedList = await Promise.all(
      connectedChannels.map(async (ch) => {
        try {
          return await fetchYouTubeChannelAndShorts({
            input: ch.channelId,
            systemConfig: snap.systemConfig,
            existingConnectedAt: ch.connectedAt,
          });
        } catch {
          return ch;
        }
      })
    );
    connectedChannels = refreshedList;
  }

  // Batch fetch live statistics for all tracked YouTube clips
  const clipVideoIds = new Map<string, string>();
  for (const clip of userClips) {
    if (
      clip.platform === 'youtube' ||
      /youtube\.com|youtu\.be/i.test(clip.postUrl)
    ) {
      const vid = extractYouTubeVideoId(clip.postUrl);
      if (vid) {
        clipVideoIds.set(clip.id, vid);
      }
    }
  }

  const statsMap = await withUpstreamTimeout(
    batchYouTubeStatsFn(
      Array.from(clipVideoIds.values()),
      snap.systemConfig
    ),
    syncTimeoutMs,
    'My Clips YouTube sync'
  );

  const payload = await mutateDb((db) => {
    const nowIso = new Date().toISOString();
    if (!Array.isArray(db.publishedClips)) db.publishedClips = [];

    const dbUser = db.users.find((u) => u.id === req.user!.id);
    if (dbUser && body.autoImportMatched && body.refreshChannels) {
      dbUser.connectedYouTubeChannels = connectedChannels;
    }

    let syncedCount = 0;

    for (const [clipId, videoId] of clipVideoIds.entries()) {
      const target = db.publishedClips.find(
        (c) => c.id === clipId && c.userId === req.user!.id
      );
      if (!target) continue;

      const camp = db.campaigns.find(
        (c) => c.id === target.campaignId || c.crCampaignId === target.campaignId
      );
      if (camp) {
        if (typeof camp.cpmRate === 'number') target.cpmRate = camp.cpmRate;
        if (typeof camp.maxPayoutPerClip === 'number') {
          target.maxPayoutPerClip = camp.maxPayoutPerClip;
        }
      }

      const live = statsMap.get(videoId);
      if (live) {
        target.views = Math.max(target.views || 0, live.views);
        target.likes = Math.max(target.likes || 0, live.likes);
        syncedCount += 1;
      }

      target.estimatedEarnings = calculateEstimatedEarnings(
        target.views,
        target.cpmRate,
        target.maxPayoutPerClip
      );
      target.lastSyncedAt = nowIso;
    }

    let autoImportedCount = 0;
    if (body.autoImportMatched && connectedChannels.length > 0) {
      const userCampaigns = db.campaigns.filter(
        (c) => c.userId === req.user!.id || req.user!.is_admin
      );
      const targetCampaign = body.campaignId
        ? userCampaigns.find((c) => c.id === body.campaignId)
        : null;
      const candidateCampaigns = targetCampaign
        ? [targetCampaign]
        : userCampaigns;

      const existingVideoIds = new Set<string>();
      for (const c of db.publishedClips) {
        if (c.userId !== req.user!.id) continue;
        const vid = extractYouTubeVideoId(c.postUrl);
        if (vid) existingVideoIds.add(vid);
      }

      for (const ch of connectedChannels) {
        for (const short of ch.recentShorts || []) {
          if (existingVideoIds.has(short.videoId)) continue;
          const matchedCamp = candidateCampaigns.find((camp) =>
            shortMatchesCampaign(short, camp)
          );
          if (!matchedCamp) continue;

          const cpmRate = matchedCamp.cpmRate ?? 1.5;
          const maxPayoutPerClip = matchedCamp.maxPayoutPerClip ?? 500;
          const estimatedEarnings = calculateEstimatedEarnings(
            short.views,
            cpmRate,
            maxPayoutPerClip
          );

          const importedClip: PublishedClip = {
            id: `pclip_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            userId: req.user!.id,
            campaignId: matchedCamp.id,
            campaignTitle: matchedCamp.title,
            channelKitId: ch.id,
            platform: 'youtube',
            postUrl: short.url,
            views: short.views,
            likes: short.likes,
            cpmRate,
            maxPayoutPerClip,
            estimatedEarnings,
            status: 'Pending Review',
            notes: `Auto-imported from ${ch.handle}`,
            lastSyncedAt: nowIso,
            createdAt: nowIso,
          };

          db.publishedClips.unshift(importedClip);
          if (importedClip.estimatedEarnings > 0) {
            recordTrackedPayoutAuditFeedEntry(db, {
              campaign: matchedCamp,
              clip: importedClip,
              actorNameOrEmail: dbUser?.name || dbUser?.email,
            });
          }
          existingVideoIds.add(short.videoId);
          autoImportedCount += 1;
        }
      }
    }

    if (syncedCount > 0 || autoImportedCount > 0) {
      appendActivity(db, {
        userId: req.user!.id,
        type: 'video_scan',
        title: 'YouTube Clips Auto-Synced',
        detail: `Synced ${syncedCount} YouTube clip(s)${
          autoImportedCount > 0
            ? ` and auto-imported ${autoImportedCount} matched Short(s)`
            : ''
        }.`,
        creditsDelta: 0,
      });
    }

    if (autoImportedCount > 0 && dbUser) {
      recordUserClipperStreak(db, dbUser.id);
    }

    const updatedUserClips = db.publishedClips
      .filter((c) => c.userId === req.user!.id)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    if (updatedUserClips.length > 0 && dbUser) {
      completeActivationStep(db, dbUser.id, 'log_first_clip');
    }

    return {
      ...enrichTrackerPayload(updatedUserClips, db.campaigns, dbUser?.monthlyGoalUsd),
      syncedCount,
      autoImportedCount,
      creditsCharged: CREDIT_ACTION_COSTS.clips_sync,
      ...(dbUser ? { user: toPublicUser(dbUser, db) } : {}),
    };
  });

  res.json(payload);
  } catch (err) {
    await refundCreditsAtomic({
      actorUserId: req.user!.id,
      amount: CREDIT_ACTION_COSTS.clips_sync,
      reason: 'CREDIT_REFUND: My Clips YouTube sync failed or timed out',
    });
    const safeMsg = stripServerEmojis(
      err instanceof Error ? err.message : 'Unable to sync YouTube clips.'
    );
    res.status(502).json({
      ok: false,
      error: safeMsg || 'Unable to sync YouTube clips.',
    });
  }
  });
});

  async function handlePatchClip(req: AuthedRequest, res: import('express').Response) {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      views?: number;
      status?: PublishedClipStatus;
      notes?: string;
    };

    try {
      const payload = await mutateDb((db) => {
        const target = (db.publishedClips || []).find(
          (c) => c.id === req.params.id && c.userId === req.user!.id
        );
        if (!target) {
          throw new Error('Tracked clip not found.');
        }
        if (target.receiptStatus === 'Pending Admin Review' && body.status === 'Paid') {
          throw new Error('Payout receipt is pending Admin Review and cannot be manually marked Paid.');
        }
        if (typeof body.views === 'number' && Number.isFinite(body.views)) {
          target.views = Math.max(0, Math.round(body.views));
        }
        if (body.status !== undefined) {
          target.status = normalizeClipStatus(body.status);
        }
        if (typeof body.notes === 'string') {
          target.notes = body.notes.trim().slice(0, 200) || undefined;
        }
        target.estimatedEarnings = calculateEstimatedEarnings(
          target.views,
          target.cpmRate,
          target.maxPayoutPerClip
        );
        target.lastSyncedAt = new Date().toISOString();

        const user = db.users.find((u) => u.id === req.user!.id);
        if (
          target.estimatedEarnings > 0 &&
          (body.status === 'Approved' || body.status === 'Paid' || typeof body.views === 'number')
        ) {
          const camp = db.campaigns.find(
            (c) => c.id === target.campaignId || c.crCampaignId === target.campaignId
          );
          recordTrackedPayoutAuditFeedEntry(db, {
            campaign: camp,
            clip: target,
            actorNameOrEmail: user?.name || user?.email,
          });
        }
        const userClips = (db.publishedClips || []).filter(
          (c) => c.userId === req.user!.id
        );
        return enrichTrackerPayload(userClips, db.campaigns, user?.monthlyGoalUsd);
      });

      res.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Tracked clip not found.';
      const status = msg.includes('Pending Admin Review') || msg.includes('pending Admin Review') ? 403 : 404;
      res.status(status).json({ error: msg });
    }
  }

  trackerRouter.patch('/clips/:id', handlePatchClip);
  trackerRouter.patch('/:id', handlePatchClip);

  async function handleDeleteClip(req: AuthedRequest, res: import('express').Response) {
    const payload = await mutateDb((db) => {
      db.publishedClips = (db.publishedClips || []).filter(
        (c) => !(c.id === req.params.id && c.userId === req.user!.id)
      );
      const user = db.users.find((u) => u.id === req.user!.id);
      const userClips = db.publishedClips.filter((c) => c.userId === req.user!.id);
      return enrichTrackerPayload(userClips, db.campaigns, user?.monthlyGoalUsd);
    });
    res.json(payload);
  }

  trackerRouter.delete('/clips/:id', handleDeleteClip);
  trackerRouter.delete('/:id', handleDeleteClip);

  const handleVerifyPayout = async (req: AuthedRequest, res: import('express').Response) => {
  await withUserCreditLock(req.user!.id, async () => {
  const clipId = req.params.id || req.body?.clipId;
  if (!clipId) {
    res.status(400).json({ ok: false, error: 'clipId is required.' });
    return;
  }

  let fileBuffer: Buffer | null = null;
  let fileMimeType = 'image/jpeg';

  if (req.file && req.file.buffer) {
    fileBuffer = req.file.buffer;
    fileMimeType = req.file.mimetype;
  } else if (typeof req.body?.imageDataUrl === 'string' && req.body.imageDataUrl.includes('base64,')) {
    const parts = req.body.imageDataUrl.split('base64,');
    const meta = parts[0];
    const base64Str = parts[1];
    const match = meta.match(/data:([^;]+)/);
    fileMimeType = match ? match[1] : 'image/jpeg';
    fileBuffer = Buffer.from(base64Str, 'base64');
  }

  if (!fileBuffer || fileBuffer.length === 0) {
    res.status(400).json({ ok: false, error: 'A valid receipt image (PNG, JPG, WEBP, max 5MB) is required.' });
    return;
  }
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/jpg'].includes(fileMimeType)) {
    res.status(400).json({ ok: false, error: 'Only PNG, JPG, and WEBP receipt images are accepted.' });
    return;
  }

  const crypto = await import('node:crypto');
  const receiptHash = crypto.createHash('sha256').update(fileBuffer).digest('hex');

  const dbSnapshotBefore = getDbSnapshot();
  if (dbSnapshotBefore.usedReceiptHashes?.includes(receiptHash)) {
    res.status(409).json({ ok: false, error: 'This receipt screenshot has already been verified and cannot be reused across clips.' });
    return;
  }

  const clip = (dbSnapshotBefore.publishedClips || []).find(
    (c) => c.id === clipId && c.userId === req.user!.id
  );
  if (!clip) {
    res.status(404).json({ ok: false, error: 'Tracked clip not found.' });
    return;
  }
  if (clip.payoutVerified || clip.receiptStatus === 'Pending Admin Review') {
    res.status(409).json({
      ok: false,
      error:
        clip.receiptStatus === 'Pending Admin Review'
          ? 'This clip already has a payout receipt queued for Admin Review.'
          : 'This clip has already been payout-verified.',
    });
    return;
  }

  const campaign = dbSnapshotBefore.campaigns.find(
    (c) => c.id === clip.campaignId || c.crCampaignId === clip.campaignId
  );

  const forceManualReview =
    req.body?.forceManualReview === 'true' ||
    req.body?.forceManualReview === true ||
    (req.body as any)?.manualFallback === 'true';

  try {
    const effectiveViews = Math.max(0, Number(clip.views) || 0);
    const effectiveCpm = Math.max(0, Number(campaign?.cpmRate ?? clip.cpmRate ?? 1.5) || 0);

    let auditResult: any;
    if (forceManualReview) {
      const estimatedUsd = Math.max(
        Number(clip.estimatedEarnings || 0),
        Number(((effectiveViews / 1000) * effectiveCpm).toFixed(2)),
        25
      );
      auditResult = {
        isValidPayoutReceipt: true,
        payoutStatus: 'Pending',
        paidAmountUsd: estimatedUsd,
        currency: 'USD',
        recipientHandleOrEmail: req.user!.email,
        campaignOrMerchantName: campaign?.title || clip.campaignTitle || 'Campaign',
        tamperingDetected: false,
        tamperingReasons: [],
        confidence: 0.9,
        reason: 'Manually submitted by creator for Admin review after AI vision queue limits.',
      };
    } else {
      auditResult = await auditReceiptFn({
        imageBuffer: fileBuffer,
        mimeType: fileMimeType,
        campaignTitle: campaign?.title || clip.campaignTitle,
        expectedRecipient: req.user!.name || req.user!.email,
        campaignStartDate: campaign?.startDate,
        trackedViews: effectiveViews,
        cpmRate: effectiveCpm,
      });
    }

    if (!auditResult.isValidPayoutReceipt || auditResult.paidAmountUsd <= 0) {
      res.status(400).json({
        ok: false,
        error: stripServerEmojis(
          auditResult.reason ||
            'Gemini Vision could not verify a valid paid payout confirmation in this receipt screenshot.'
        ),
        auditSummary: stripServerEmojis(auditResult.reason),
      });
      return;
    }

    if (auditResult.tamperingDetected) {
      const tamperDetail = stripServerEmojis(
        auditResult.tamperingReasons?.[0] ||
          auditResult.reason ||
          'Visual tampering or mismatched receipt formatting detected.'
      );
      res.status(400).json({
        ok: false,
        error: `Receipt rejected: ${tamperDetail}`,
        auditSummary: stripServerEmojis(auditResult.reason),
      });
      return;
    }

    if (auditResult.receiptDate && campaign?.startDate) {
      const receiptDayMs = Date.parse(`${auditResult.receiptDate.slice(0, 10)}T00:00:00Z`);
      const startDayMs = Date.parse(`${campaign.startDate.slice(0, 10)}T00:00:00Z`);
      if (Number.isFinite(receiptDayMs) && Number.isFinite(startDayMs) && receiptDayMs < startDayMs) {
        res.status(400).json({
          ok: false,
          error: `Receipt date (${auditResult.receiptDate}) is earlier than campaign start date (${campaign.startDate}).`,
          auditSummary: stripServerEmojis(auditResult.reason),
        });
        return;
      }
    }

    const maxAllowedPayout = Math.max((effectiveViews / 1000) * effectiveCpm * 1.15, 5);
    if (auditResult.paidAmountUsd > maxAllowedPayout) {
      res.status(400).json({
        ok: false,
        error: `Receipt amount ($${auditResult.paidAmountUsd.toFixed(2)}) exceeds the campaign payout ceiling ($${maxAllowedPayout.toFixed(2)} for ${effectiveViews.toLocaleString('en-US')} tracked views at $${effectiveCpm.toFixed(2)} CPM).`,
        auditSummary: stripServerEmojis(auditResult.reason),
      });
      return;
    }

    const requiresAdminReview = auditResult.paidAmountUsd >= 100;
    const nowIso = new Date().toISOString();
    const cleanAuditReason = stripServerEmojis(auditResult.reason);
    const cleanMerchant = stripServerEmojis(auditResult.campaignOrMerchantName);
    const cleanAmountUsd = Number(auditResult.paidAmountUsd.toFixed(2));

    const payload = await mutateDb((db) => {
      if (!db.usedReceiptHashes) db.usedReceiptHashes = [];
      if (db.usedReceiptHashes.includes(receiptHash)) {
        throw new Error('This receipt screenshot has already been verified and cannot be reused.');
      }
      db.usedReceiptHashes.push(receiptHash);

      const target = (db.publishedClips || []).find((c) => c.id === clipId && c.userId === req.user!.id);
      if (!target) throw new Error('Tracked clip not found.');

      target.receiptHash = receiptHash;
      target.receiptAuditSummary = cleanAuditReason;
      target.receiptMerchant = cleanMerchant;
      target.receiptSubmittedAt = nowIso;
      target.receiptConfidence = auditResult.confidence;
      if (auditResult.receiptDate) {
        target.receiptDate = auditResult.receiptDate;
      }
      target.lastSyncedAt = nowIso;

      const user = db.users.find((u) => u.id === req.user!.id);

      if (requiresAdminReview) {
        target.payoutVerified = false;
        target.verifiedPaidAmount = undefined;
        target.pendingVerifiedAmount = cleanAmountUsd;
        target.receiptStatus = 'Pending Admin Review';
        target.status = 'Pending Review';

        if (user) {
          appendActivity(db, {
            userId: user.id,
            type: 'admin_adjustment',
            title: `Payout Receipt Queued for Admin Review ($${cleanAmountUsd.toFixed(2)})`,
            detail: `High-value payout receipt for campaign "${target.campaignTitle}" requires admin review before releasing Studio Credits or Verified status.`,
            creditsDelta: 0,
          });
        }

        const userClips = (db.publishedClips || []).filter((c) => c.userId === req.user!.id);
        return {
          ...enrichTrackerPayload(userClips, db.campaigns, user?.monthlyGoalUsd),
          pendingAdminReview: true,
          pendingReview: true,
          status: target.receiptStatus,
          pendingVerifiedAmount: cleanAmountUsd,
          creditsAwarded: 0,
          clip: target,
          verifiedClip: target,
          auditResult,
          ...(user ? { user: toPublicUser(user, db) } : {}),
        };
      }

      target.payoutVerified = true;
      target.verifiedPaidAmount = cleanAmountUsd;
      target.pendingVerifiedAmount = undefined;
      target.receiptVerifiedAt = nowIso;
      target.receiptStatus = auditResult.payoutStatus === 'Completed' ? 'Completed' : 'Paid';
      target.status = 'Paid';

      const awardedCredits = Math.round(target.verifiedPaidAmount);
      if (user) {
        grantCreditsToWallet(db, {
          targetUserId: user.id,
          delta: awardedCredits,
          ledgerType: 'PAYOUT_RECEIPT_VERIFIED',
          reason: `Payout Receipt Verified (${target.verifiedPaidAmount} USD)`,
          resolveTeamPool: false,
        });
        appendActivity(db, {
          userId: user.id,
          type: 'admin_adjustment',
          title: `Payout Receipt Verified ($${target.verifiedPaidAmount.toFixed(2)})`,
          detail: `Verified payout receipt for campaign "${target.campaignTitle}". Status: ${auditResult.payoutStatus || 'Paid'}.`,
          creditsDelta: awardedCredits,
        });
      }

      const userClips = (db.publishedClips || []).filter((c) => c.userId === req.user!.id);
      return {
        ...enrichTrackerPayload(userClips, db.campaigns, user?.monthlyGoalUsd),
        pendingAdminReview: false,
        pendingReview: false,
        status: target.receiptStatus,
        verifiedAmount: cleanAmountUsd,
        creditsAwarded: awardedCredits,
        clip: target,
        verifiedClip: target,
        auditResult,
        ...(user ? { user: toPublicUser(user, db) } : {}),
      };
    });

    res.json({ ok: true, success: true, ...payload });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isTransientOutage =
      (err as any)?.isTransientAiOutage ||
      (err as any)?.statusCode === 503 ||
      msg.includes('503') ||
      msg.includes('UNAVAILABLE') ||
      msg.includes('429') ||
      msg.includes('high demand') ||
      msg.includes('temporarily busy');

    const status = isTransientOutage ? 503 : 400;
    const errorMsg = isTransientOutage
      ? 'AI Vision Auditor is temporarily busy due to high model demand. Please retry in a few seconds or submit for manual Admin review.'
      : stripServerEmojis(msg);

    res.status(status).json({
      ok: false,
      isTransientAiOutage: isTransientOutage,
      error: errorMsg,
    });
  }
  });
};

  trackerRouter.post('/verify-payout', upload.single('receipt'), handleVerifyPayout);
  trackerRouter.post('/:id/verify-payout', upload.single('receipt'), handleVerifyPayout);
  trackerRouter.post('/clips/:id/verify-payout', upload.single('receipt'), handleVerifyPayout);

  async function handleManualReview(req: AuthedRequest, res: import('express').Response) {
    try {
      const clipId = req.params.id || req.body?.clipId;
      if (!clipId) {
        res.status(400).json({ ok: false, error: 'clipId is required.' });
        return;
      }
      const nowIso = new Date().toISOString();
      const payload = await mutateDb((db) => {
        const target = (db.publishedClips || []).find((c) => c.id === clipId && c.userId === req.user!.id);
        if (!target) {
          throw new Error('Tracked clip not found.');
        }
        target.receiptStatus = 'Pending Admin Review';
        target.status = 'Pending Review';
        target.payoutVerified = false;
        target.lastSyncedAt = nowIso;

        const user = db.users.find((u) => u.id === req.user!.id);
        if (user) {
          appendActivity(db, {
            userId: user.id,
            type: 'admin_adjustment',
            title: 'Clip Payout Submitted for Manual Review',
            detail: `Payout verification for campaign "${target.campaignTitle}" queued for manual Admin review.`,
            creditsDelta: 0,
          });
        }

        const userClips = (db.publishedClips || []).filter((c) => c.userId === req.user!.id);
        return {
          ...enrichTrackerPayload(userClips, db.campaigns, user?.monthlyGoalUsd),
          pendingAdminReview: true,
          pendingReview: true,
          status: target.receiptStatus,
          clip: target,
          verifiedClip: target,
          ...(user ? { user: toPublicUser(user, db) } : {}),
        };
      });

      res.json({ ok: true, success: true, ...payload });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ ok: false, error: stripServerEmojis(msg) });
    }
  }

  trackerRouter.post('/manual-review', handleManualReview);
  trackerRouter.post('/clips/manual-review', handleManualReview);
  trackerRouter.post('/:id/manual-review', handleManualReview);
  trackerRouter.post('/clips/:id/manual-review', handleManualReview);

return router;
}

export const trackerRouter = createTrackerRouter();
