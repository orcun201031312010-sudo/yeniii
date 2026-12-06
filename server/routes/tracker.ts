import { Router } from 'express';
import type { PublishedClip, PublishedClipStatus } from '../../shared/types';
import {
  calculateEstimatedEarnings,
  computeMonthlyPayoutSummary,
  extractYouTubeVideoId,
  sanitizeMonthlyGoalUsd,
} from '../../shared/engine';
import {
  CREDIT_ACTION_COSTS,
  appendActivity,
  chargeCreditsAtomic,
  completeActivationStep,
  getDbSnapshot,
  mutateDb,
  recordTrackedPayoutAuditFeedEntry,
  recordUserClipperStreak,
  refundCreditsAtomic,
  toPublicUser,
} from '../db';
import { type AuthedRequest, requireAuth } from '../middleware/auth';
import { SsrfValidationError, assertSafeExternalUrl } from '../security/ssrf';
import { batchSyncPostMetrics, fetchLivePostMetrics } from '../services/discovery';
import {
  batchFetchYouTubeVideoStats,
  fetchYouTubeChannelAndShorts,
  shortMatchesCampaign,
} from '../services/youtubeChannels';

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

export const trackerRouter = Router();

trackerRouter.use(requireAuth);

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

trackerRouter.get('/clips', (req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const user = db.users.find((u) => u.id === req.user!.id);
  const userClips = (db.publishedClips || [])
    .filter((c) => c.userId === req.user!.id)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  res.json(enrichTrackerPayload(userClips, db.campaigns, user?.monthlyGoalUsd));
});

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

trackerRouter.post('/clips', async (req: AuthedRequest, res) => {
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
    normalizedUrl = assertSafeExternalUrl(postUrl.trim()).toString();
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof SsrfValidationError
          ? err.message
          : 'Enter a valid clip post URL from TikTok, YouTube, or Instagram.',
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

  const liveMetrics = await fetchLivePostMetrics(
    normalizedUrl,
    snap.systemConfig
  );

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
    }
    if (newClip.estimatedEarnings > 0) {
      recordTrackedPayoutAuditFeedEntry(db, {
        campaign,
        clip: newClip,
        actorNameOrEmail: user?.name || user?.email,
      });
    }
    const userClips = db.publishedClips.filter((c) => c.userId === req.user!.id);
    return {
      ...enrichTrackerPayload(userClips, db.campaigns, user?.monthlyGoalUsd),
      ...(user ? { user: toPublicUser(user, db) } : {}),
    };
  });

  res.status(201).json(payload);
});

trackerRouter.post('/sync', async (req: AuthedRequest, res) => {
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

    const metricsByUrl = await batchSyncPostMetrics(
      userClips.map((c) => c.postUrl),
      snap.systemConfig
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
      reason: 'Refund: My Clips live metrics sync failed',
    });
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to sync tracked clips.',
    });
  }
});

trackerRouter.post('/sync-youtube', async (req: AuthedRequest, res) => {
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

  const statsMap = await batchFetchYouTubeVideoStats(
    Array.from(clipVideoIds.values()),
    snap.systemConfig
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
      reason: 'Refund: My Clips YouTube sync failed',
    });
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to sync YouTube clips.',
    });
  }
});

trackerRouter.patch('/clips/:id', async (req: AuthedRequest, res) => {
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
    res
      .status(404)
      .json({ error: err instanceof Error ? err.message : 'Tracked clip not found.' });
  }
});

trackerRouter.delete('/clips/:id', async (req: AuthedRequest, res) => {
  const payload = await mutateDb((db) => {
    db.publishedClips = (db.publishedClips || []).filter(
      (c) => !(c.id === req.params.id && c.userId === req.user!.id)
    );
    const user = db.users.find((u) => u.id === req.user!.id);
    const userClips = db.publishedClips.filter((c) => c.userId === req.user!.id);
    return enrichTrackerPayload(userClips, db.campaigns, user?.monthlyGoalUsd);
  });
  res.json(payload);
});
