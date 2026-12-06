import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import type {
  AdminHealthSubsystemCheck,
  AdminLedgerItem,
  AdminOverview,
  AdminPayoutReviewItem,
  AdminSystemHealthResponse,
  BotSessionEntry,
  CreditLedgerEntry,
  FeaturedCampaignItem,
  HighIntentFreeUser,
  PromoCode,
  RemixJob,
  SupportChatMessage,
  SupportThread,
  SupportTicket,
  User,
} from '../../shared/types';
import {
  calculateCampaignOpportunityScore,
  normalizeApifyActorId,
  normalizeCampaignSlug,
  normalizeContentRewardsUrl,
} from '../../shared/engine';
import {
  appendActivity,
  appendAdminAuditLog,
  appendCreditLedger,
  appendNotification,
  buildAdminTelemetrySummary,
  DEFAULT_REMIX_DEFAULTS,
  getDbSnapshot,
  getMonthlyAllocationForTier,
  getStorageMode,
  getSupabaseKeyMode,
  grantCreditsToWallet,
  mutateDb,
  normalizeMaintenanceConfig,
  notifyWatchersOfLowBudget,
  recordCookieHealthAlert,
  resolveEffectivePlanTier,
  sortPublicAuditFeed,
  syncUserCreditWallet,
  toPublicBotSession,
  toPublicUser,
  UPLOADS_DIR,
} from '../db';
import { registerMaintenanceAdminRoutes } from './maintenance';
import { decryptSecret, encryptSecret, hashPassword, maskSecret } from '../vault';
import { stripServerEmojis } from '../security/sliceGuard';
import { assertSafeExternalUrl, SsrfValidationError } from '../security/ssrf';
import { withUserCreditLock } from '../security/userMutex';
import {
  type AuthedRequest,
  requireAdmin,
  requireAuth,
  requireModeratorOrAdmin,
} from '../middleware/auth';
import { generateHooksWithGemini } from '../gemini';
import {
  checkBotSessionHealth,
  clearRuntimeContentRewardsCookieCache,
  getEnvContentRewardsCookie,
  testLiveContentRewardsAccess,
  verifyContentRewardsSession,
} from '../services/contentRewards';
import { syncInFlightCrayoExportsForUser } from '../services/crayo';
import { resolveApifyToken } from '../services/discovery';
import {
  buildCompliantCaption,
  resolveVideoMp4Pipeline,
  scheduleCrayoJobExecution,
} from '../services/mediaResolver';
import {
  buildDeduplicatedRadarList,
  clearUserResearchCooldown,
  executeCampaignPipeline,
  findFreshCachedCampaignForSlug,
  serveCachedCampaignToUser,
} from './campaignsAndCopilot';

export const remixRouter = Router();
export const adminRouter = Router();
export const uploadsRouter = Router();

let testLiveContentRewardsAccessFn: typeof testLiveContentRewardsAccess =
  testLiveContentRewardsAccess;

export function configureCookieHealthTesterForTest(
  fn?: typeof testLiveContentRewardsAccess | null
): void {
  testLiveContentRewardsAccessFn = fn || testLiveContentRewardsAccess;
}

const mp4Upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
    filename: (_req, file, cb) => {
      const safeExt =
        path.extname(file.originalname).toLowerCase() === '.mov'
          ? '.mov'
          : '.mp4';
      cb(
        null,
        `clip_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${safeExt}`
      );
    },
  }),
  limits: { fileSize: 120 * 1024 * 1024 },
});

uploadsRouter.get('/:filename', (req, res) => {
  const rawName = path.basename(req.params.filename);
  const resolved = path.resolve(UPLOADS_DIR, rawName);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'Uploaded clip not found.' });
    return;
  }
  res.sendFile(resolved);
});

remixRouter.use(requireAuth);

remixRouter.get('/jobs', async (req: AuthedRequest, res) => {
  await syncInFlightCrayoExportsForUser(req.user!);
  const db = getDbSnapshot();
  const jobs = db.remixJobs
    .filter((j) => j.userId === req.user!.id)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  res.json({ jobs });
});

remixRouter.post('/resolve-mp4', async (req: AuthedRequest, res) => {
  const { sourceVideoUrl, directMp4Url } = req.body as {
    sourceVideoUrl?: string;
    directMp4Url?: string;
  };

  if (!sourceVideoUrl && !directMp4Url) {
    res.status(400).json({ error: 'sourceVideoUrl is required.' });
    return;
  }

  if (sourceVideoUrl && /^https?:\/\//i.test(sourceVideoUrl.trim())) {
    try {
      assertSafeExternalUrl(sourceVideoUrl.trim());
    } catch (err) {
      res.status(400).json({
        error: err instanceof SsrfValidationError ? err.message : 'Invalid sourceVideoUrl.',
      });
      return;
    }
  }

  const db = getDbSnapshot();
  const resolution = await resolveVideoMp4Pipeline({
    sourceVideoUrl: sourceVideoUrl || directMp4Url || '',
    directMp4Url,
    systemConfig: db.systemConfig,
  });

  res.json(resolution);
});

remixRouter.post(
  '/upload-mp4',
  mp4Upload.single('file'),
  (req: AuthedRequest, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Attach a valid .mp4 or .mov video file.' });
      return;
    }
    const url = `/api/uploads/${req.file.filename}`;
    res.status(201).json({
      mp4Url: url,
      fileName: req.file.originalname,
      sizeBytes: req.file.size,
    });
  }
);

remixRouter.post('/generate-hooks', async (req: AuthedRequest, res) => {
  const {
    campaignId,
    sourceVideoUrl,
    customHook,
    hookCount,
    targetLanguage,
  } = req.body as {
    campaignId?: string;
    sourceVideoUrl?: string;
    customHook?: string;
    hookCount?: number;
    targetLanguage?: string;
  };

  if (!campaignId) {
    res.status(400).json({ error: 'campaignId is required.' });
    return;
  }

  const snap = getDbSnapshot();
  const campaign = snap.campaigns.find(
    (c) => c.id === campaignId && (c.userId === req.user!.id || req.user!.is_admin)
  );
  if (!campaign) {
    res.status(404).json({ error: 'Campaign not found.' });
    return;
  }

  const normalizeUrl = (u: string) => u.trim().replace(/\/+$/, '');
  const sourceVideo = sourceVideoUrl
    ? campaign.videos.find(
        (v) => normalizeUrl(v.videoUrl) === normalizeUrl(sourceVideoUrl)
      )
    : undefined;
  const sourceContext = sourceVideo
    ? `${sourceVideo.caption} ${sourceVideo.hashtags.join(' ')}`
    : '';

  const count: 1 | 3 = hookCount === 3 ? 3 : 1;
  const currentUser = snap.users.find((u) => u.id === req.user!.id);
  const result = await generateHooksWithGemini({
    campaign,
    sourceContext,
    customHook,
    targetLanguage,
    hookCount: count,
    clipperDna: currentUser?.clipperDna || null,
  });

  if (result.usedGemini) {
    await mutateDb((db) => {
      if (!db.systemConfig.telemetry) {
        db.systemConfig.telemetry = { geminiCalls: 0, crayoJobs: 0, cacheHits: 0 };
      }
      db.systemConfig.telemetry.geminiCalls += 1;
    });
  }

  res.json(result);
});

remixRouter.post('/start', async (req: AuthedRequest, res) => {
  const {
    campaignId,
    sourceVideoUrl,
    directMp4Url,
    customHook,
    aspectRatio,
    captionStyle,
    hookTone,
    targetLanguage,
  } = req.body as {
    campaignId?: string;
    sourceVideoUrl?: string;
    directMp4Url?: string;
    customHook?: string;
    aspectRatio?: '9:16' | '1:1' | '16:9';
    captionStyle?: 'bold_hormozi' | 'clean_minimal' | 'neon_pop';
    hookTone?: string;
    targetLanguage?: string;
  };

  if (!campaignId) {
    res.status(400).json({ error: 'campaignId is required.' });
    return;
  }

  const snap = getDbSnapshot();
  const campaign = snap.campaigns.find(
    (c) => c.id === campaignId && (c.userId === req.user!.id || req.user!.is_admin)
  );
  if (!campaign) {
    res.status(404).json({ error: 'Campaign not found.' });
    return;
  }

  // CRITICAL: Role-based AI-ban enforcement (Admin override preserved)
  if (campaign.rules.aiBanned && !req.user!.is_admin) {
    res.status(403).json({
      error: 'Blocked: Campaign requires original creator footage (0 credits spent)',
    });
    return;
  }

  if (req.user!.credits < 1) {
    res.status(402).json({
      error:
        'Insufficient credits. Ask an admin to top up your credits before remixing.',
    });
    return;
  }

  // Execute .mp4 resolver BEFORE deducting credits
  const resolved = await resolveVideoMp4Pipeline({
    sourceVideoUrl: sourceVideoUrl || directMp4Url || '',
    directMp4Url,
    systemConfig: snap.systemConfig,
  });

  if (!resolved.resolved || !resolved.mp4Url) {
    res.status(422).json({
      resolved: false,
      requiresManualMp4: true,
      creditsSpent: 0,
      error: resolved.reason,
    });
    return;
  }

  const resolvedMp4Url = resolved.mp4Url;

  const normalizeUrl = (u: string) => u.trim().replace(/\/+$/, '');
  const sourceVideo = sourceVideoUrl
    ? campaign.videos.find(
        (v) => normalizeUrl(v.videoUrl) === normalizeUrl(sourceVideoUrl)
      )
    : undefined;
  const sourceContext = sourceVideo
    ? `${sourceVideo.caption} ${sourceVideo.hashtags.join(' ')}`
    : '';

  const effectiveCampaign =
    campaign.adminOverrideHashtags && campaign.adminOverrideHashtags.length > 0
      ? {
          ...campaign,
          rules: {
            ...campaign.rules,
            mandatoryHashtags: campaign.adminOverrideHashtags,
          },
        }
      : campaign;

  const { caption, compliant } = buildCompliantCaption(
    effectiveCampaign,
    customHook,
    sourceContext
  );
  const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  let remixResult: { job: RemixJob; updatedUser: User };
  try {
    remixResult = await withUserCreditLock(req.user!.id, () =>
      mutateDb((db) => {
        const user = db.users.find((u) => u.id === req.user!.id);
        if (!user) throw new Error('User not found.');
        if (user.credits < 1) throw new Error('Insufficient credits.');

        user.credits -= 1;
        user.totalSpentCredits = (user.totalSpentCredits ?? 0) + 1;

        const newJob: RemixJob = {
          id: jobId,
          userId: user.id,
          campaignId: campaign.id,
          campaignTitle: campaign.title,
          sourceVideoUrl: sourceVideoUrl || resolvedMp4Url,
          resolvedMp4Url,
          status: 'queued',
          progress: 10,
          generatedCaption: caption,
          captionCompliant: compliant,
          creditCharged: 1,
          hookTone,
          targetLanguage,
          createdAt: new Date().toISOString(),
        };
        db.remixJobs.unshift(newJob);

        if (!db.systemConfig.telemetry) {
          db.systemConfig.telemetry = { geminiCalls: 0, crayoJobs: 0, cacheHits: 0 };
        }
        db.systemConfig.telemetry.crayoJobs += 1;

        appendActivity(db, {
          userId: user.id,
          type: 'credit_charge',
          title: 'Escrowed 1 Credit for Crayo Remix',
          detail: `Confirmed .mp4 source (${resolved.stepUsed}) for ${campaign.title}.`,
          creditsDelta: -1,
        });
        appendCreditLedger(db, {
          userId: user.id,
          delta: -1,
          reason: `Crayo Remix queued for ${campaign.title}`,
          campaignId: campaign.id,
        });

        return { job: newJob, updatedUser: user };
      })
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to start remix.';
    res.status(msg.toLowerCase().includes('insufficient') ? 402 : 400).json({ error: msg });
    return;
  }

  const { job, updatedUser } = remixResult;

  scheduleCrayoJobExecution({
    jobId: job.id,
    user: updatedUser,
    campaignTitle: campaign.title,
    resolvedMp4Url,
    aspectRatio: aspectRatio || updatedUser.remixDefaults.aspectRatio,
    captionStyle: captionStyle || updatedUser.remixDefaults.captionStyle,
    customHook,
    generatedCaption: caption,
  });

  res.status(201).json({
    job,
    user: toPublicUser(updatedUser),
  });
});

remixRouter.post('/batch-start', async (req: AuthedRequest, res) => {
  const {
    campaignId,
    sourceVideoUrl,
    directMp4Url,
    hooks,
    aspectRatio,
    captionStyle,
    targetLanguage,
  } = req.body as {
    campaignId?: string;
    sourceVideoUrl?: string;
    directMp4Url?: string;
    hooks?: { hookText?: string; tone?: string }[];
    aspectRatio?: '9:16' | '1:1' | '16:9';
    captionStyle?: 'bold_hormozi' | 'clean_minimal' | 'neon_pop';
    targetLanguage?: string;
  };

  if (!campaignId) {
    res.status(400).json({ error: 'campaignId is required.' });
    return;
  }

  const validHooks = Array.isArray(hooks)
    ? hooks
        .map((h) => ({
          hookText: String(h?.hookText || '').trim(),
          tone: String(h?.tone || 'curiosity').trim(),
        }))
        .filter((h) => h.hookText.length > 0)
        .slice(0, 3)
    : [];

  if (validHooks.length === 0) {
    res.status(400).json({ error: 'Provide at least 1 hook variation to launch batch remix.' });
    return;
  }

  const snap = getDbSnapshot();
  const campaign = snap.campaigns.find(
    (c) => c.id === campaignId && (c.userId === req.user!.id || req.user!.is_admin)
  );
  if (!campaign) {
    res.status(404).json({ error: 'Campaign not found.' });
    return;
  }

  if (campaign.rules.aiBanned && !req.user!.is_admin) {
    res.status(403).json({
      error: 'Blocked: Campaign requires original creator footage (0 credits spent)',
    });
    return;
  }

  const totalCost = validHooks.length;
  if (req.user!.credits < totalCost) {
    res.status(402).json({
      error: `Insufficient credits for ${totalCost}-clip batch remix (need ${totalCost}, have ${req.user!.credits}).`,
    });
    return;
  }

  const resolved = await resolveVideoMp4Pipeline({
    sourceVideoUrl: sourceVideoUrl || directMp4Url || '',
    directMp4Url,
    systemConfig: snap.systemConfig,
  });

  if (!resolved.resolved || !resolved.mp4Url) {
    res.status(422).json({
      resolved: false,
      requiresManualMp4: true,
      creditsSpent: 0,
      error: resolved.reason,
    });
    return;
  }

  const resolvedMp4Url = resolved.mp4Url;
  const normalizeUrl = (u: string) => u.trim().replace(/\/+$/, '');
  const sourceVideo = sourceVideoUrl
    ? campaign.videos.find(
        (v) => normalizeUrl(v.videoUrl) === normalizeUrl(sourceVideoUrl)
      )
    : undefined;
  const sourceContext = sourceVideo
    ? `${sourceVideo.caption} ${sourceVideo.hashtags.join(' ')}`
    : '';

  const effectiveCampaign =
    campaign.adminOverrideHashtags && campaign.adminOverrideHashtags.length > 0
      ? {
          ...campaign,
          rules: {
            ...campaign.rules,
            mandatoryHashtags: campaign.adminOverrideHashtags,
          },
        }
      : campaign;

  let batchResult: { jobs: RemixJob[]; updatedUser: User };
  try {
    batchResult = await withUserCreditLock(req.user!.id, () =>
      mutateDb((db) => {
        const user = db.users.find((u) => u.id === req.user!.id);
        if (!user) throw new Error('User not found.');
        if (user.credits < totalCost) throw new Error('Insufficient credits.');

        user.credits -= totalCost;
        user.totalSpentCredits = (user.totalSpentCredits ?? 0) + totalCost;

        const createdJobs: RemixJob[] = validHooks.map((item, idx) => {
          const { caption, compliant } = buildCompliantCaption(
            effectiveCampaign,
            item.hookText,
            sourceContext
          );
          const job: RemixJob = {
            id: `job_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
            userId: user.id,
            campaignId: campaign.id,
            campaignTitle: campaign.title,
            sourceVideoUrl: sourceVideoUrl || resolvedMp4Url,
            resolvedMp4Url,
            status: 'queued',
            progress: 10,
            generatedCaption: caption,
            captionCompliant: compliant,
            creditCharged: 1,
            hookTone: item.tone,
            targetLanguage,
            createdAt: new Date().toISOString(),
          };
          return job;
        });

        db.remixJobs.unshift(...createdJobs);

        if (!db.systemConfig.telemetry) {
          db.systemConfig.telemetry = { geminiCalls: 0, crayoJobs: 0, cacheHits: 0 };
        }
        db.systemConfig.telemetry.crayoJobs += createdJobs.length;

        appendActivity(db, {
          userId: user.id,
          type: 'credit_charge',
          title: `Batch 3-Hook A/B Remix (${totalCost} Credits)`,
          detail: `Queued ${createdJobs.length} Crayo jobs in parallel (${resolved.stepUsed}) for ${campaign.title}.`,
          creditsDelta: -totalCost,
        });
        appendCreditLedger(db, {
          userId: user.id,
          delta: -totalCost,
          reason: `Batch A/B Remix (${createdJobs.length} variations) for ${campaign.title}`,
          campaignId: campaign.id,
        });

        return { jobs: createdJobs, updatedUser: user };
      })
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to launch batch remix.';
    res.status(msg.toLowerCase().includes('insufficient') ? 402 : 400).json({ error: msg });
    return;
  }

  const { jobs, updatedUser } = batchResult;

  // Schedule all batch jobs in parallel
  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];
    const hook = validHooks[i];
    scheduleCrayoJobExecution({
      jobId: job.id,
      user: updatedUser,
      campaignTitle: `${campaign.title} (${hook.tone})`,
      resolvedMp4Url,
      aspectRatio: aspectRatio || updatedUser.remixDefaults.aspectRatio,
      captionStyle: captionStyle || updatedUser.remixDefaults.captionStyle,
      customHook: hook.hookText,
      generatedCaption: job.generatedCaption,
    });
  }

  res.status(201).json({
    jobs,
    user: toPublicUser(updatedUser),
  });
});

// --- Admin Panel Routes ---
adminRouter.use(requireAuth);

function buildUsersWithStats(db: ReturnType<typeof getDbSnapshot>) {
  const remixCounts = new Map<string, number>();
  for (const job of db.remixJobs) {
    remixCounts.set(job.userId, (remixCounts.get(job.userId) || 0) + 1);
  }
  const campaignCounts = new Map<string, number>();
  for (const camp of db.campaigns) {
    campaignCounts.set(camp.userId, (campaignCounts.get(camp.userId) || 0) + 1);
  }
  const clipCounts = new Map<string, number>();
  for (const clip of db.publishedClips || []) {
    clipCounts.set(clip.userId, (clipCounts.get(clip.userId) || 0) + 1);
  }
  return db.users.map((u) => {
    const pub = toPublicUser(u);
    return {
      ...pub,
      remixedCount: remixCounts.get(u.id) || 0,
      savedClipsCount: clipCounts.get(u.id) || 0,
      campaignsAnalyzedCount: Math.max(
        pub.campaignsAnalyzedCount || 0,
        campaignCounts.get(u.id) || 0
      ),
    };
  });
}

function buildAdminSystemStatus(db: ReturnType<typeof getDbSnapshot>) {
  const yt = decryptSecret(db.systemConfig.youtubeApiKeyEncrypted);
  const apify = decryptSecret(db.systemConfig.apifyApiTokenEncrypted);
  const gemini = decryptSecret(db.systemConfig.geminiApiKeyEncrypted);
  const whopSecret = decryptSecret(db.systemConfig.whopWebhookSecretEncrypted);
  const clips = Array.isArray(db.publishedClips) ? db.publishedClips : [];
  const cacheHitsSaved = Math.max(
    Number(db.cacheHitsSaved ?? 0) || 0,
    Number(db.systemConfig.telemetry?.cacheHits ?? 0) || 0
  );

  return {
    hasYoutubeKey: Boolean(yt || process.env.YOUTUBE_API_KEY),
    youtubeKeyMasked: yt
      ? maskSecret(yt)
      : process.env.YOUTUBE_API_KEY
      ? 'env-configured'
      : undefined,
    hasApifyToken: Boolean(apify || process.env.APIFY_API_TOKEN),
    apifyTokenMasked: apify
      ? maskSecret(apify)
      : process.env.APIFY_API_TOKEN
      ? 'env-configured'
      : undefined,
    hasGeminiKey: Boolean(
      gemini ||
        (process.env.GEMINI_API_KEY &&
          process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY')
    ),
    geminiKeyMasked: gemini
      ? maskSecret(gemini)
      : process.env.GEMINI_API_KEY &&
        process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
      ? 'env-configured'
      : undefined,
    apifyMp4ActorId:
      db.systemConfig.apifyMp4ActorId || 'apify~social-media-video-downloader',
    whopMonthlyCheckoutUrl:
      db.systemConfig.whopMonthlyCheckoutUrl ||
      process.env.WHOP_MONTHLY_CHECKOUT_URL ||
      '',
    whopYearlyCheckoutUrl:
      db.systemConfig.whopYearlyCheckoutUrl ||
      process.env.WHOP_YEARLY_CHECKOUT_URL ||
      '',
    whopAgencyCheckoutUrl:
      db.systemConfig.whopAgencyCheckoutUrl ||
      process.env.WHOP_AGENCY_CHECKOUT_URL ||
      '',
    hasWhopWebhookSecret: Boolean(whopSecret || process.env.WHOP_WEBHOOK_SECRET),
    whopWebhookSecretMasked: whopSecret
      ? maskSecret(whopSecret)
      : process.env.WHOP_WEBHOOK_SECRET
      ? 'env-configured'
      : undefined,
    whopConnected: Boolean(
      (process.env.WHOP_API_KEY || '').trim() ||
        whopSecret ||
        (process.env.WHOP_WEBHOOK_SECRET || '').trim()
    ),
    whopWebhookLogs: (db.systemConfig.whopWebhookLogs || []).slice(0, 15),
    cacheHitsSaved,
    botStatus: db.systemConfig.botStatus,
    botStatusMessage: db.systemConfig.botStatusMessage,
    botCookieSummary: db.systemConfig.botCookieSummary,
    auto_join_enabled: db.systemConfig.auto_join_enabled,
    lastBotJoinAt: db.systemConfig.lastBotJoinAt,
    researchCooldownSeconds: db.systemConfig.researchCooldownSeconds ?? 15,
    telemetry: {
      ...(db.systemConfig.telemetry || {
        geminiCalls: 0,
        crayoJobs: 0,
        cacheHits: 0,
      }),
      cacheHits: cacheHitsSaved,
    },
    storageMode: getStorageMode(),
    supabaseKeyMode: getSupabaseKeyMode(),
    hasEnvContentRewardsCookie: Boolean(getEnvContentRewardsCookie()),
    hasSavedBotCookie: Boolean(
      db.systemConfig.botCookiesEncrypted ||
        db.systemConfig.envRotatedCookiesEncrypted ||
        getEnvContentRewardsCookie()
    ),
    cookieMaskPlaceholder: '••••••••••••',
    cookieAuthAlert: db.systemConfig.cookieAuthAlert || null,
    uptimeSeconds: Math.round(process.uptime()),
    topVideoCacheBuckets: Object.keys(db.topVideosBySlug || {}).length,
    trackedClipsSummary: {
      totalClips: clips.length,
      totalViews: clips.reduce((sum, c) => sum + (Number(c.views) || 0), 0),
      totalEstimatedEarnings: Number(
        clips
          .reduce((sum, c) => sum + (Number(c.estimatedEarnings) || 0), 0)
          .toFixed(2)
      ),
    },
  };
}

export function buildHighIntentFreeUsers(
  db: ReturnType<typeof getDbSnapshot>,
  nowMs = Date.now()
): HighIntentFreeUser[] {
  const todayPrefix = new Date(nowMs).toISOString().slice(0, 10);
  const dailyScansByUser = new Map<string, number>();
  for (const act of db.activities || []) {
    if (act.type === 'video_scan' && act.createdAt?.startsWith(todayPrefix)) {
      dailyScansByUser.set(act.userId, (dailyScansByUser.get(act.userId) || 0) + 1);
    }
  }

  const campaignCounts = new Map<string, number>();
  for (const camp of db.campaigns || []) {
    campaignCounts.set(camp.userId, (campaignCounts.get(camp.userId) || 0) + 1);
  }

  return (db.users || [])
    .filter((u) => {
      if (u.is_admin || u.suspended) return false;
      const tier = resolveEffectivePlanTier(db, u, nowMs);
      if (tier.ownPlanTier !== 'free') return false;
      const analyzedCount = Math.max(
        u.campaignsAnalyzedCount || 0,
        campaignCounts.get(u.id) || 0
      );
      const dailyScansToday = dailyScansByUser.get(u.id) || 0;
      const hasTrialActive =
        Boolean(u.proTrialExpiresAt) &&
        Date.parse(u.proTrialExpiresAt!) > nowMs;
      return analyzedCount >= 2 || dailyScansToday >= 2 || hasTrialActive;
    })
    .map((u) => {
      const analyzedCount = Math.max(
        u.campaignsAnalyzedCount || 0,
        campaignCounts.get(u.id) || 0
      );
      const dailyScansToday = dailyScansByUser.get(u.id) || 0;
      return {
        id: u.id,
        email: u.email,
        name: u.name,
        campaignsAnalyzedCount: analyzedCount,
        lastActiveAt: u.lastActiveAt || u.createdAt,
        hitDailyQuota: dailyScansToday >= 2 || analyzedCount >= 2,
        proTrialExpiresAt: u.proTrialExpiresAt,
      };
    })
    .sort((a, b) => {
      const countDiff = b.campaignsAnalyzedCount - a.campaignsAnalyzedCount;
      if (countDiff !== 0) return countDiff;
      return Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt);
    });
}

adminRouter.get('/overview', requireModeratorOrAdmin, (_req, res) => {
  const db = getDbSnapshot();
  const userLookup = new Map(db.users.map((u) => [u.id, u]));

  const overview: AdminOverview = {
    users: buildUsersWithStats(db),
    systemStatus: buildAdminSystemStatus(db),
    botPool: (db.systemConfig.botPool || []).map(toPublicBotSession),
    cachedCampaigns: buildDeduplicatedRadarList(db),
    featuredCampaigns: db.systemConfig.featuredCampaigns || [],
    publicAuditFeed: sortPublicAuditFeed(db.publicAuditFeed || []),
    announcement: db.systemConfig.announcement ?? null,
    maintenanceConfig: normalizeMaintenanceConfig(db.systemConfig.maintenanceConfig),
    totalCampaigns: db.campaigns.length,
    totalRemixJobs: db.remixJobs.length,
    activities: (db.activities || []).slice(0, 100).map((item) => {
      const owner = userLookup.get(item.userId);
      return {
        ...item,
        userEmail: owner?.email,
        userName: owner?.name,
      };
    }),
    creditLedger: [...(db.creditLedger || [])]
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, 250)
      .map((entry) => {
        const owner = userLookup.get(entry.userId);
        return {
          ...entry,
          type:
            entry.type ||
            (entry.delta < 0 ? 'CREDIT_DEDUCTION' : 'CREDIT_GRANT'),
          userEmail: owner?.email,
          userName: owner?.name,
        };
      }),
    adminAuditLogs: (db.adminAuditLogs || []).slice(0, 100),
    publishedClips: (db.publishedClips || []).slice(0, 50),
    highIntentFreeUsers: buildHighIntentFreeUsers(db),
    promoCodes: [...(db.promoCodes || [])].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
    ),
    supportTickets: [...(db.supportTickets || [])].sort(
      (a, b) =>
        Date.parse(b.updatedAt || b.createdAt) -
        Date.parse(a.updatedAt || a.createdAt)
    ),
    supportThreads: [...(db.supportThreads || [])].sort((a, b) => {
      if (a.unreadByAdmin !== b.unreadByAdmin) {
        return a.unreadByAdmin ? -1 : 1;
      }
      return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    }),
  };
  res.json(overview);
});

type LedgerFilterCategory = 'all' | 'spend' | 'refund' | 'referral' | 'whop' | 'admin';

function classifyLedgerCategory(
  entry: CreditLedgerEntry
): Exclude<LedgerFilterCategory, 'all'> {
  const type = entry.type;
  const reasonUpper = String(entry.reason || '').toUpperCase();
  if (type === 'CREDIT_REFUND' || reasonUpper.includes('CREDIT_REFUND')) {
    return 'refund';
  }
  if (type === 'WHOP_PRO_ACTIVATED' || reasonUpper.includes('WHOP')) {
    return 'whop';
  }
  if (
    type === 'REFERRAL_BONUS' ||
    reasonUpper.includes('REFERRAL') ||
    reasonUpper.includes('PARTNER')
  ) {
    return 'referral';
  }
  if (
    type === 'CREDIT_DEDUCTION' ||
    (entry.delta < 0 && type !== 'ADMIN_ADJUSTMENT')
  ) {
    return 'spend';
  }
  return 'admin';
}

adminRouter.get('/ledger', requireModeratorOrAdmin, (req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const userLookup = new Map(db.users.map((u) => [u.id, u]));
  const rawType = String(req.query.type || 'all').trim().toLowerCase();
  const filterType: LedgerFilterCategory =
    rawType === 'spend' ||
    rawType === 'refund' ||
    rawType === 'referral' ||
    rawType === 'whop' ||
    rawType === 'admin'
      ? rawType
      : 'all';
  const searchQuery = String(req.query.q || '').trim().toLowerCase();

  const allEntries: AdminLedgerItem[] = [...(db.creditLedger || [])]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map((entry) => {
      const owner = userLookup.get(entry.userId);
      const inferredType: CreditLedgerEntry['type'] =
        entry.type || (entry.delta < 0 ? 'CREDIT_DEDUCTION' : 'CREDIT_GRANT');
      return {
        ...entry,
        type: inferredType,
        userEmail: owner?.email,
        userName: owner?.name,
      };
    });

  const counts = {
    all: allEntries.length,
    spend: 0,
    refund: 0,
    referral: 0,
    whop: 0,
    admin: 0,
  };

  for (const item of allEntries) {
    counts[classifyLedgerCategory(item)] += 1;
  }

  const filtered = allEntries.filter((item) => {
    if (filterType !== 'all' && classifyLedgerCategory(item) !== filterType) {
      return false;
    }
    if (!searchQuery) return true;
    return (
      String(item.reason || '').toLowerCase().includes(searchQuery) ||
      String(item.type || '').toLowerCase().includes(searchQuery) ||
      String(item.userEmail || '').toLowerCase().includes(searchQuery) ||
      String(item.userName || '').toLowerCase().includes(searchQuery) ||
      String(item.userId || '').toLowerCase().includes(searchQuery)
    );
  });

  res.json({
    ok: true,
    ledger: filtered.slice(0, 250),
    counts,
  });
});

adminRouter.get('/users', requireAdmin, (_req, res) => {
  const db = getDbSnapshot();
  res.json({ users: buildUsersWithStats(db) });
});

adminRouter.post('/users', requireAdmin, async (req: AuthedRequest, res) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    name?: unknown;
    email?: unknown;
    password?: unknown;
    credits?: unknown;
    role?: unknown;
  };

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const initialCredits =
    typeof body.credits === 'number' && Number.isFinite(body.credits)
      ? Math.max(0, Math.min(100000, Math.round(body.credits)))
      : 25;
  const role =
    body.role === 'admin' || body.role === 'moderator' ? body.role : 'creator';

  if (!name || !email || !password) {
    res.status(400).json({ error: 'Name, email, and password are required.' });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'Please provide a valid email address.' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ error: 'Password must be at least 6 characters.' });
    return;
  }

  try {
    const publicCreated = await mutateDb((db) => {
      if (db.users.some((u) => u.email.toLowerCase() === email)) {
        throw new Error('An account with this email already exists.');
      }
      const newUser: User = {
        id: `usr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        email,
        name: name.slice(0, 80),
        passwordHash: hashPassword(password),
        is_admin: role === 'admin',
        isModerator: role === 'moderator',
        role,
        credits: initialCredits,
        totalSpentCredits: 0,
        personalCrStatus: 'not_connected',
        remixDefaults: { ...DEFAULT_REMIX_DEFAULTS },
        channelKits: [],
        remixBlueprints: [],
        createdAt: new Date().toISOString(),
      };
      db.users.push(newUser);
      const wallet = syncUserCreditWallet(db, newUser);
      wallet.balance = initialCredits;
      newUser.creditWallet = { ...wallet };
      appendActivity(db, {
        userId: newUser.id,
        type: 'admin_adjustment',
        title: `User Created by Admin (${role})`,
        detail: `${email} created by ${req.user!.email} with ${initialCredits} credits.`,
        creditsDelta: initialCredits,
      });
      if (initialCredits > 0) {
        appendCreditLedger(db, {
          userId: newUser.id,
          delta: initialCredits,
          reason: `Initial balance granted by admin (${req.user!.email})`,
        });
      }
      appendAdminAuditLog(db, {
        actorEmail: req.user!.email,
        action: 'user_manage',
        targetEmail: newUser.email,
        detail: `Created ${role} user with ${initialCredits} credits.`,
      });
      return toPublicUser(newUser, db);
    });

    res.status(201).json({ user: publicCreated });
  } catch (err) {
    res
      .status(400)
      .json({ error: err instanceof Error ? err.message : 'Unable to create user.' });
  }
});

adminRouter.patch('/users/:id/password', requireAdmin, async (req: AuthedRequest, res) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    password?: unknown;
  };
  const password = typeof body.password === 'string' ? body.password : '';
  if (password.length < 6) {
    res.status(400).json({ error: 'New password must be at least 6 characters.' });
    return;
  }

  try {
    const updated = await mutateDb((db) => {
      const target = db.users.find((u) => u.id === req.params.id);
      if (!target) throw new Error('User not found.');
      target.passwordHash = hashPassword(password);
      appendActivity(db, {
        userId: target.id,
        type: 'admin_adjustment',
        title: 'Account Password Reset by Admin',
        detail: `Password rotated for ${target.email} by ${req.user!.email}.`,
        creditsDelta: 0,
      });
      return target;
    });
    res.json({ ok: true, user: toPublicUser(updated) });
  } catch (err) {
    res
      .status(404)
      .json({ error: err instanceof Error ? err.message : 'User not found.' });
  }
});

adminRouter.delete('/users/:id', requireAdmin, async (req: AuthedRequest, res) => {
  if (req.params.id === req.user!.id) {
    res.status(400).json({ error: 'You cannot delete the currently signed-in admin account.' });
    return;
  }

  try {
    const deleted = await mutateDb((db) => {
      const target = db.users.find((u) => u.id === req.params.id);
      if (!target) throw new Error('User not found.');
      if (target.is_admin) {
        const otherAdmins = db.users.filter((u) => u.id !== target.id && u.is_admin).length;
        if (otherAdmins === 0) {
          throw new Error('Cannot delete the last administrator account.');
        }
      }
      db.users = db.users.filter((u) => u.id !== target.id);
      db.campaigns = db.campaigns.filter((c) => c.userId !== target.id);
      db.remixJobs = db.remixJobs.filter((j) => j.userId !== target.id);
      db.publishedClips = db.publishedClips.filter((c) => c.userId !== target.id);
      appendActivity(db, {
        userId: req.user!.id,
        type: 'admin_adjustment',
        title: `Deleted User (${target.email})`,
        detail: `Account ${target.email} and owned workspace records removed by ${req.user!.email}.`,
        creditsDelta: 0,
      });
      return target.id;
    });

    res.json({ deletedId: deleted });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to delete user.';
    res.status(msg === 'User not found.' ? 404 : 400).json({ error: msg });
  }
});

async function handleCreditAdjustment(req: AuthedRequest, res: import('express').Response) {
  const body = req.body as {
    delta?: number;
    creditsDelta?: number;
    note?: string;
    reason?: string;
  };
  const amount = Number(body.delta ?? body.creditsDelta);
  const note = String(body.note ?? body.reason ?? '').trim();

  if (!Number.isInteger(amount) || Math.abs(amount) > 10000) {
    res
      .status(400)
      .json({ error: 'Provide a valid integer credit adjustment (-10000 to +10000).' });
    return;
  }

  try {
    const updatedUser = await withUserCreditLock(String(req.params.id || 'unknown'), () =>
      mutateDb((db) => {
        const target = db.users.find((u) => u.id === req.params.id);
        if (!target) throw new Error('User not found.');
        const reasonText =
          note || `Admin adjustment (${amount >= 0 ? `+${amount}` : amount}) by ${req.user!.email}`;

        const grantRes = grantCreditsToWallet(db, {
          targetUserId: target.id,
          delta: amount,
          reason: stripServerEmojis(reasonText),
          resolveTeamPool: false,
        });
        if (!grantRes) throw new Error('User wallet not found.');
        const wallet = grantRes.wallet;

        appendActivity(db, {
          userId: target.id,
          type: 'admin_adjustment',
          title: `Admin Adjusted Credits (${amount >= 0 ? `+${amount}` : amount})`,
          detail: `${reasonText} · New balance: ${wallet.balance} credits.`,
          creditsDelta: amount,
        });
        appendAdminAuditLog(db, {
          actorEmail: req.user!.email,
          action: 'credit_adjustment',
          targetEmail: target.email,
          detail: `${amount >= 0 ? `+${amount}` : amount} Cr (new balance: ${wallet.balance} Cr)${note ? ` — ${note}` : ''}`,
        });
        return toPublicUser(target, db);
      })
    );
    res.json({ user: updatedUser });
  } catch (err) {
    res
      .status(404)
      .json({ error: err instanceof Error ? err.message : 'User not found.' });
  }
}

adminRouter.post('/users/:id/credits', requireAdmin, handleCreditAdjustment);
adminRouter.patch('/users/:id/credits', requireAdmin, handleCreditAdjustment);

adminRouter.patch('/users/:id/role', requireAdmin, async (req: AuthedRequest, res) => {
  const { is_admin, isModerator } = req.body as {
    is_admin?: boolean;
    isModerator?: boolean;
  };
  if (typeof is_admin !== 'boolean' && typeof isModerator !== 'boolean') {
    res.status(400).json({ error: 'Provide is_admin or isModerator boolean.' });
    return;
  }

  try {
    const updatedUser = await mutateDb((db) => {
      const target = db.users.find((u) => u.id === req.params.id);
      if (!target) throw new Error('User not found.');

      if (typeof is_admin === 'boolean' && !is_admin && target.is_admin) {
        const remainingAdmins = db.users.filter(
          (u) => u.id !== target.id && u.is_admin
        ).length;
        if (remainingAdmins === 0) {
          throw new Error('Cannot remove Admin role from the last workspace administrator.');
        }
      }

      if (typeof is_admin === 'boolean') target.is_admin = is_admin;
      if (typeof isModerator === 'boolean') target.isModerator = isModerator;
      target.role = target.is_admin
        ? 'admin'
        : target.isModerator
        ? 'moderator'
        : 'creator';
      const roleLabel = target.is_admin
        ? 'Admin'
        : target.isModerator
        ? 'Moderator'
        : 'Creator';

      appendActivity(db, {
        userId: target.id,
        type: 'admin_adjustment',
        title: 'Updated Account Role',
        detail: `Role updated to ${roleLabel} by ${req.user!.email}.`,
        creditsDelta: 0,
      });
      appendAdminAuditLog(db, {
        actorEmail: req.user!.email,
        action: 'role_change',
        targetEmail: target.email,
        detail: `Updated role to ${roleLabel}.`,
      });
      return toPublicUser(target, db);
    });

    res.json({ user: updatedUser });
  } catch (err) {
    res
      .status(400)
      .json({ error: err instanceof Error ? err.message : 'Unable to update role.' });
  }
});

adminRouter.put('/integrations', requireAdmin, async (req: AuthedRequest, res) => {
  const {
    youtubeApiKey,
    apifyApiToken,
    geminiApiKey,
    apifyMp4ActorId,
    researchCooldownSeconds,
    whopMonthlyCheckoutUrl,
    whopYearlyCheckoutUrl,
    whopAgencyCheckoutUrl,
    whopWebhookSecret,
  } = req.body as {
    youtubeApiKey?: string;
    apifyApiToken?: string;
    geminiApiKey?: string;
    apifyMp4ActorId?: string;
    researchCooldownSeconds?: number;
    whopMonthlyCheckoutUrl?: string;
    whopYearlyCheckoutUrl?: string;
    whopAgencyCheckoutUrl?: string;
    whopWebhookSecret?: string;
  };

  let normalizedActorId: string | undefined;
  if (apifyMp4ActorId?.trim()) {
    try {
      normalizedActorId = normalizeApifyActorId(apifyMp4ActorId);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid Apify Actor ID.',
      });
      return;
    }
  }

  const normalizeOptionalUrl = (val: unknown, label: string): string | undefined => {
    if (typeof val !== 'string') return undefined;
    const trimmed = val.trim();
    if (!trimmed) return '';
    try {
      const u = new URL(trimmed);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        throw new Error('Invalid protocol');
      }
      return u.toString();
    } catch {
      throw new Error(`${label} must be a valid https:// URL.`);
    }
  };

  let nextMonthlyUrl: string | undefined;
  let nextYearlyUrl: string | undefined;
  let nextAgencyUrl: string | undefined;
  try {
    nextMonthlyUrl = normalizeOptionalUrl(whopMonthlyCheckoutUrl, 'Whop Monthly Checkout URL');
    nextYearlyUrl = normalizeOptionalUrl(whopYearlyCheckoutUrl, 'Whop Yearly Checkout URL');
    nextAgencyUrl = normalizeOptionalUrl(whopAgencyCheckoutUrl, 'Whop Agency Checkout URL');
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid Whop URL.' });
    return;
  }

  await mutateDb((db) => {
    if (youtubeApiKey?.trim()) {
      db.systemConfig.youtubeApiKeyEncrypted = encryptSecret(
        youtubeApiKey.trim()
      );
    }
    if (apifyApiToken?.trim()) {
      db.systemConfig.apifyApiTokenEncrypted = encryptSecret(
        apifyApiToken.trim()
      );
    }
    if (geminiApiKey?.trim()) {
      db.systemConfig.geminiApiKeyEncrypted = encryptSecret(geminiApiKey.trim());
    }
    if (normalizedActorId) {
      db.systemConfig.apifyMp4ActorId = normalizedActorId;
    }
    if (nextMonthlyUrl !== undefined) {
      db.systemConfig.whopMonthlyCheckoutUrl = nextMonthlyUrl || undefined;
    }
    if (nextYearlyUrl !== undefined) {
      db.systemConfig.whopYearlyCheckoutUrl = nextYearlyUrl || undefined;
    }
    if (nextAgencyUrl !== undefined) {
      db.systemConfig.whopAgencyCheckoutUrl = nextAgencyUrl || undefined;
    }
    if (whopWebhookSecret?.trim()) {
      db.systemConfig.whopWebhookSecretEncrypted = encryptSecret(
        whopWebhookSecret.trim()
      );
    }
    if (
      typeof researchCooldownSeconds === 'number' &&
      Number.isFinite(researchCooldownSeconds)
    ) {
      db.systemConfig.researchCooldownSeconds = Math.max(
        0,
        Math.min(300, Math.round(researchCooldownSeconds))
      );
    }
    appendActivity(db, {
      userId: req.user!.id,
      type: 'admin_adjustment',
      title: 'Updated Platform API & Whop Integrations',
      detail: 'Encrypted system integration keys and Whop billing configuration updated.',
      creditsDelta: 0,
    });
  });

  res.json({ ok: true });
});

adminRouter.put('/cooldown', requireAdmin, async (req: AuthedRequest, res) => {
  const { researchCooldownSeconds } = req.body as {
    researchCooldownSeconds?: number;
  };
  const seconds = Number(researchCooldownSeconds);
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 300) {
    res
      .status(400)
      .json({ error: 'Cooldown must be between 0 and 300 seconds.' });
    return;
  }
  const saved = await mutateDb((db) => {
    db.systemConfig.researchCooldownSeconds = Math.round(seconds);
    return db.systemConfig.researchCooldownSeconds;
  });
  res.json({ researchCooldownSeconds: saved });
});

// Multi-Bot Pool Management + Legacy /bot-session compatibility
adminRouter.post('/bots', requireAdmin, async (req: AuthedRequest, res) => {
  const { label, rawCookies } = req.body as {
    label?: string;
    rawCookies?: string;
  };
  if (!rawCookies || !rawCookies.trim()) {
    res
      .status(400)
      .json({ error: 'Paste bot account cookies (JSON or Cookie header).' });
    return;
  }

  try {
    const verified = await verifyContentRewardsSession(rawCookies);
    const botStatus: BotSessionEntry['status'] =
      verified.status === 'active' ? 'active' : 'expired';

    const result = await mutateDb((db) => {
      if (!Array.isArray(db.systemConfig.botPool)) {
        db.systemConfig.botPool = [];
      }
      const entry: BotSessionEntry = {
        id: `bot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        label:
          (label || '').trim() || `Shared Bot #${db.systemConfig.botPool.length + 1}`,
        cookiesEncrypted: encryptSecret(verified.cookieHeader),
        cookieSummary: verified.summary,
        status: botStatus,
        lastCheckedAt: new Date().toISOString(),
        lastError: botStatus === 'active' ? undefined : verified.message,
        successCount: 0,
      };
      db.systemConfig.botPool.push(entry);

      const primary =
        db.systemConfig.botPool.find((b) => b.status === 'active') ||
        db.systemConfig.botPool[0];
      if (primary) {
        db.systemConfig.botCookiesEncrypted = primary.cookiesEncrypted;
        db.systemConfig.botCookieSummary = primary.cookieSummary;
        db.systemConfig.botStatus = primary.status === 'active' ? 'active' : 'expired';
        db.systemConfig.botStatusMessage = verified.message;
        if (primary.status === 'active') {
          db.systemConfig.cookieAuthAlert = null;
        }
      }

      appendActivity(db, {
        userId: req.user!.id,
        type: 'auto_join',
        title: `Added Bot "${entry.label}" (${botStatus.toUpperCase()})`,
        detail: verified.message,
        creditsDelta: 0,
      });
      appendAdminAuditLog(db, {
        actorEmail: req.user!.email,
        action: 'cookie_update',
        detail: `Added bot session "${entry.label}" (${botStatus}).`,
      });

      return db.systemConfig.botPool.map(toPublicBotSession);
    });

    res.status(201).json({
      botPool: result,
      message: verified.message,
    });
  } catch (err) {
    res
      .status(400)
      .json({ error: err instanceof Error ? err.message : 'Invalid cookies.' });
  }
});

adminRouter.delete('/bots/:id', requireAdmin, async (req: AuthedRequest, res) => {
  clearRuntimeContentRewardsCookieCache(req.params.id);
  const botPool = await mutateDb((db) => {
    db.systemConfig.botPool = (db.systemConfig.botPool || []).filter(
      (b) => b.id !== req.params.id
    );
    const primary =
      db.systemConfig.botPool.find((b) => b.status === 'active') ||
      db.systemConfig.botPool[0];
    if (primary) {
      db.systemConfig.botCookiesEncrypted = primary.cookiesEncrypted;
      db.systemConfig.botCookieSummary = primary.cookieSummary;
      db.systemConfig.botStatus = primary.status === 'active' ? 'active' : 'expired';
    } else {
      delete db.systemConfig.botCookiesEncrypted;
      delete db.systemConfig.botCookieSummary;
      db.systemConfig.botStatus = 'not_configured';
      db.systemConfig.botStatusMessage = undefined;
    }
    return db.systemConfig.botPool.map(toPublicBotSession);
  });
  res.json({ botPool });
});

adminRouter.post('/bots/health-check', requireAdmin, async (req: AuthedRequest, res) => {
  const snap = getDbSnapshot();
  const pool = snap.systemConfig.botPool || [];

  const results = await Promise.all(
    pool.map(async (entry) => ({
      id: entry.id,
      health: await checkBotSessionHealth(entry),
    }))
  );

  const updatedPool = await mutateDb((db) => {
    for (const r of results) {
      const target = (db.systemConfig.botPool || []).find((b) => b.id === r.id);
      if (!target) continue;
      target.status = r.health.status;
      target.lastCheckedAt = r.health.lastCheckedAt;
      target.lastError = r.health.lastError;
      if (r.health.updatedCookiesEncrypted) {
        target.cookiesEncrypted = r.health.updatedCookiesEncrypted;
      }
      if (r.health.updatedCookieSummary) {
        target.cookieSummary = r.health.updatedCookieSummary;
      }
    }
    const primary = (db.systemConfig.botPool || []).find(
      (b) => b.status === 'active'
    );
    if (primary) {
      db.systemConfig.botCookiesEncrypted = primary.cookiesEncrypted;
      db.systemConfig.botCookieSummary = primary.cookieSummary;
      db.systemConfig.botStatus = 'active';
      db.systemConfig.cookieAuthAlert = null;
      db.systemConfig.botStatusMessage = 'Verified active via Bot Pool health check.';
    } else if ((db.systemConfig.botPool || []).length > 0) {
      recordCookieHealthAlert(db, {
        statusCode: 401,
        botStatus: 'expired',
        message:
          'All Content Rewards shared bot sessions failed health check. Update CONTENTREWARDS_COOKIE in Admin Console.',
        sourceUrl: 'https://contentrewards.com',
      });
    } else {
      db.systemConfig.botStatus = 'not_configured';
    }

    appendActivity(db, {
      userId: req.user!.id,
      type: 'auto_join',
      title: `Bot Pool Health Check (${results.length} Bots)`,
      detail: `Active bots: ${(db.systemConfig.botPool || []).filter((b) => b.status === 'active').length}/${results.length}.`,
      creditsDelta: 0,
    });

    return (db.systemConfig.botPool || []).map(toPublicBotSession);
  });

  res.json({ botPool: updatedPool, checkedCount: results.length });
});

adminRouter.post('/bot-session', requireAdmin, async (req: AuthedRequest, res) => {
  const { rawCookies } = req.body as { rawCookies?: string };
  if (!rawCookies || !rawCookies.trim()) {
    res
      .status(400)
      .json({ error: 'Paste Shared Bot cookies (JSON or Cookie header).' });
    return;
  }

  try {
    const verified = await verifyContentRewardsSession(rawCookies);
    const encrypted = encryptSecret(verified.cookieHeader);
    await mutateDb((db) => {
      db.systemConfig.botCookiesEncrypted = encrypted;
      db.systemConfig.botCookieSummary = verified.summary;
      db.systemConfig.botStatus = verified.status;
      db.systemConfig.botStatusMessage = verified.message;
      if (verified.status === 'active') {
        db.systemConfig.cookieAuthAlert = null;
      }

      if (!Array.isArray(db.systemConfig.botPool)) {
        db.systemConfig.botPool = [];
      }
      const mappedStatus: BotSessionEntry['status'] =
        verified.status === 'active' ? 'active' : 'expired';
      if (db.systemConfig.botPool.length === 0) {
        db.systemConfig.botPool.push({
          id: 'bot_primary_1',
          label: 'Primary Shared Bot',
          cookiesEncrypted: encrypted,
          cookieSummary: verified.summary,
          status: mappedStatus,
          lastCheckedAt: new Date().toISOString(),
          lastError: mappedStatus === 'active' ? undefined : verified.message,
          successCount: 0,
        });
      } else {
        clearRuntimeContentRewardsCookieCache(db.systemConfig.botPool[0].id);
        db.systemConfig.botPool[0] = {
          ...db.systemConfig.botPool[0],
          cookiesEncrypted: encrypted,
          cookieSummary: verified.summary,
          status: mappedStatus,
          lastCheckedAt: new Date().toISOString(),
          lastError: mappedStatus === 'active' ? undefined : verified.message,
        };
      }

      appendActivity(db, {
        userId: req.user!.id,
        type: 'auto_join',
        title: `Shared Bot Session ${verified.status.toUpperCase()}`,
        detail: verified.message,
        creditsDelta: 0,
      });
      appendAdminAuditLog(db, {
        actorEmail: req.user!.email,
        action: 'cookie_update',
        detail: `Updated shared bot session (${verified.status}).`,
      });
    });

    res.json({
      botStatus: verified.status,
      botCookieSummary: verified.summary,
      botStatusMessage: verified.message,
    });
  } catch (err) {
    res
      .status(400)
      .json({ error: err instanceof Error ? err.message : 'Invalid cookies.' });
  }
});

adminRouter.put('/bot-session/toggle', requireAdmin, async (req: AuthedRequest, res) => {
  const { enabled } = req.body as { enabled?: boolean };
  const next = await mutateDb((db) => {
    db.systemConfig.auto_join_enabled = Boolean(enabled);
    return db.systemConfig.auto_join_enabled;
  });
  res.json({ auto_join_enabled: next });
});

adminRouter.post(
  '/campaigns/:id/override',
  requireModeratorOrAdmin,
  async (req: AuthedRequest, res) => {
    const {
      adminPinnedNote,
      adminOverrideHashtags,
      adminBudgetStatus,
      budgetRemaining,
      budgetRemainingPercent,
      cpmRate,
      maxPayoutPerClip,
    } = req.body as {
      adminPinnedNote?: string;
      adminOverrideHashtags?: string[] | string;
      adminBudgetStatus?: string;
      budgetRemaining?: number;
      budgetRemainingPercent?: number;
      cpmRate?: number;
      maxPayoutPerClip?: number;
    };

    const normalizedHashtags: string[] | undefined = Array.isArray(
      adminOverrideHashtags
    )
      ? adminOverrideHashtags
          .map((t) => String(t).trim())
          .filter(Boolean)
          .map((t) => (t.startsWith('#') ? t : `#${t}`))
      : typeof adminOverrideHashtags === 'string'
      ? adminOverrideHashtags
          .split(/[\s,]+/)
          .map((t) => t.trim())
          .filter(Boolean)
          .map((t) => (t.startsWith('#') ? t : `#${t}`))
      : undefined;

    try {
      const result = await mutateDb((db) => {
        const target = db.campaigns.find(
          (c) => c.id === req.params.id || c.crCampaignId === req.params.id
        );
        if (!target) throw new Error('Cached campaign not found.');

        const crId = target.crCampaignId;
        const matches = db.campaigns.filter(
          (c) => c.crCampaignId === crId || c.id === target.id
        );

        for (const camp of matches) {
          if (typeof adminPinnedNote === 'string') {
            camp.adminPinnedNote = adminPinnedNote.trim() || undefined;
          }
          if (normalizedHashtags !== undefined) {
            camp.adminOverrideHashtags =
              normalizedHashtags.length > 0 ? normalizedHashtags : undefined;
            if (normalizedHashtags.length > 0) {
              camp.rules.mandatoryHashtags = normalizedHashtags;
            }
          }
          if (typeof adminBudgetStatus === 'string') {
            camp.adminBudgetStatus = adminBudgetStatus.trim() || undefined;
          }
          if (typeof budgetRemaining === 'number' && Number.isFinite(budgetRemaining)) {
            camp.budgetRemaining = Math.max(0, Math.round(budgetRemaining));
          }
          if (
            typeof budgetRemainingPercent === 'number' &&
            Number.isFinite(budgetRemainingPercent)
          ) {
            camp.budgetRemainingPercent = Math.max(
              0,
              Math.min(100, Math.round(budgetRemainingPercent))
            );
          }
          if (typeof cpmRate === 'number' && Number.isFinite(cpmRate)) {
            camp.cpmRate = Math.max(0.05, Number(cpmRate.toFixed(2)));
          }
          if (
            typeof maxPayoutPerClip === 'number' &&
            Number.isFinite(maxPayoutPerClip)
          ) {
            camp.maxPayoutPerClip = Math.max(1, Math.round(maxPayoutPerClip));
          }

          camp.opportunityScore = calculateCampaignOpportunityScore({
            budgetRemaining: camp.budgetRemaining,
            budgetRemainingPercent: camp.budgetRemainingPercent,
            cpmRate: camp.cpmRate,
            viewsToBeatTop5: camp.viewsToBeatTop5 ?? camp.kpis?.viewsToBeat5th,
            aiBanned: camp.rules.aiBanned,
          });
          camp.updatedAt = new Date().toISOString();
        }

        notifyWatchersOfLowBudget(db, target);

        appendActivity(db, {
          userId: req.user!.id,
          type: 'admin_adjustment',
          title: `Updated Campaign Override (${target.title})`,
          detail: `Pinned brief overrides applied across ${matches.length} workspace copy(s).`,
          creditsDelta: 0,
        });

        return {
          campaign: target,
          cachedCampaigns: buildDeduplicatedRadarList(db),
        };
      });

      res.json(result);
    } catch (err) {
      res
        .status(404)
        .json({ error: err instanceof Error ? err.message : 'Not found.' });
    }
  }
);

adminRouter.delete(
  '/integrations/:provider',
  requireAdmin,
  async (req: AuthedRequest, res) => {
    const provider = String(req.params.provider || '').toLowerCase();
    if (!['youtube', 'apify', 'gemini', 'whop', 'all'].includes(provider)) {
      res.status(400).json({ error: 'Invalid integration provider.' });
      return;
    }

    await mutateDb((db) => {
      if (provider === 'youtube' || provider === 'all') {
        delete db.systemConfig.youtubeApiKeyEncrypted;
      }
      if (provider === 'apify' || provider === 'all') {
        delete db.systemConfig.apifyApiTokenEncrypted;
      }
      if (provider === 'gemini' || provider === 'all') {
        delete db.systemConfig.geminiApiKeyEncrypted;
      }
      if (provider === 'whop' || provider === 'all') {
        delete db.systemConfig.whopWebhookSecretEncrypted;
      }
      appendActivity(db, {
        userId: req.user!.id,
        type: 'admin_adjustment',
        title: `Cleared ${provider.toUpperCase()} Integration Key`,
        detail: `Stored vault key removed by ${req.user!.email}.`,
        creditsDelta: 0,
      });
    });

    res.json({ ok: true });
  }
);

adminRouter.delete(
  '/campaigns/:id',
  requireModeratorOrAdmin,
  async (req: AuthedRequest, res) => {
    try {
      const result = await mutateDb((db) => {
        const target = db.campaigns.find(
          (c) => c.id === req.params.id || c.crCampaignId === req.params.id
        );
        if (!target) throw new Error('Cached campaign not found.');

        const crId = target.crCampaignId;
        const slug = normalizeCampaignSlug(target.campaignSlug || target.crCampaignId || target.id);
        const beforeCount = db.campaigns.length;
        db.campaigns = db.campaigns.filter(
          (c) => c.crCampaignId !== crId && c.id !== target.id
        );
        const deletedCount = beforeCount - db.campaigns.length;

        if (db.topVideosBySlug && slug) {
          delete db.topVideosBySlug[slug];
        }

        appendActivity(db, {
          userId: req.user!.id,
          type: 'admin_adjustment',
          title: `Purged Cached Campaign (${target.title})`,
          detail: `Removed ${deletedCount} campaign record(s) and isolated video cache bucket "${slug}".`,
          creditsDelta: 0,
        });

        return {
          deletedCount,
          cachedCampaigns: buildDeduplicatedRadarList(db),
        };
      });

      res.json(result);
    } catch (err) {
      res
        .status(404)
        .json({ error: err instanceof Error ? err.message : 'Campaign not found.' });
    }
  }
);

adminRouter.post('/cache/clear', requireAdmin, async (req: AuthedRequest, res) => {
  const scope = (req.body as { scope?: string })?.scope === 'all' ? 'all' : 'videos_only';

  const result = await mutateDb((db) => {
    const clearedVideoBuckets = Object.keys(db.topVideosBySlug || {}).length;
    db.topVideosBySlug = {};
    db.hookStudioCache = {};
    db.youtubeTimestampsCache = {};
    db.folderInspectCache = {};
    db.campaignCache = {};

    let clearedCampaigns = 0;
    if (scope === 'all') {
      clearedCampaigns = db.campaigns.length;
      db.campaigns = [];
      db.campaignRefreshCooldowns = {};
    } else {
      for (const camp of db.campaigns) {
        camp.cachedAt = '1970-01-01T00:00:00.000Z';
      }
      clearedCampaigns = db.campaigns.length;
    }

    appendActivity(db, {
      userId: req.user!.id,
      type: 'admin_adjustment',
      title:
        scope === 'all'
          ? 'Purged All Cached Campaigns & Video Buckets'
          : 'Expired Global Campaign & Video Cache',
      detail: `Cleared ${clearedVideoBuckets} video buckets (${scope}) by ${req.user!.email}.`,
      creditsDelta: 0,
    });

    return {
      ok: true,
      scope,
      clearedCampaigns,
      clearedVideoBuckets,
      cachedCampaigns: buildDeduplicatedRadarList(db),
    };
  });

  res.json(result);
});

adminRouter.patch('/users/:id/manage', requireAdmin, async (req: AuthedRequest, res) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    planTier?: unknown;
    suspended?: unknown;
    resetUsage?: unknown;
  };

  try {
    const updated = await withUserCreditLock(String(req.params.id || 'unknown'), () =>
      mutateDb((db) => {
        const target = db.users.find((u) => u.id === req.params.id);
        if (!target) throw new Error('User not found.');

      const previousTier = target.planTier || 'free';
      if (body.planTier === 'free' || body.planTier === 'pro' || body.planTier === 'agency') {
        target.planTier = body.planTier;
        const wallet = syncUserCreditWallet(db, target);
        const nextAllocation = getMonthlyAllocationForTier(body.planTier);
        wallet.monthlyAllocation = nextAllocation;
        if (body.planTier !== 'free' && wallet.balance < nextAllocation) {
          const topUp = nextAllocation - wallet.balance;
          grantCreditsToWallet(db, {
            targetUserId: target.id,
            delta: topUp,
            reason: `Admin plan override (${body.planTier.toUpperCase()}) monthly allocation`,
            resolveTeamPool: false,
          });
        } else {
          target.creditWallet = { ...wallet };
        }
      }

      if (typeof body.suspended === 'boolean') {
        if (body.suspended && target.id === req.user!.id) {
          throw new Error('You cannot suspend the currently signed-in admin account.');
        }
        if (body.suspended && target.is_admin) {
          const activeAdmins = db.users.filter(
            (u) => u.id !== target.id && u.is_admin && !u.suspended
          ).length;
          if (activeAdmins === 0) {
            throw new Error('Cannot suspend the last active administrator.');
          }
        }
        target.suspended = body.suspended;
      }

      if (body.resetUsage === true) {
        target.campaignsAnalyzedCount = 0;
        target.totalSpentCredits = 0;
        clearUserResearchCooldown(target.id);
      }

      appendActivity(db, {
        userId: target.id,
        type: 'admin_adjustment',
        title: 'Updated User Account State',
        detail: `${target.email} — Tier: ${target.planTier || 'free'}, Status: ${target.suspended ? 'Suspended' : 'Active'}${body.resetUsage === true ? ' (usage reset)' : ''}.`,
        creditsDelta: 0,
      });
      appendAdminAuditLog(db, {
        actorEmail: req.user!.email,
        action:
          body.planTier && body.planTier !== previousTier
            ? 'plan_override'
            : 'user_manage',
        targetEmail: target.email,
        detail: `Tier: ${(target.planTier || 'free').toUpperCase()}, Status: ${target.suspended ? 'Suspended' : 'Active'}${body.resetUsage === true ? ', usage reset' : ''}.`,
      });

      return toPublicUser(target, db);
    })
    );

    res.json({ user: updated });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to update user.';
    res.status(msg === 'User not found.' ? 404 : 400).json({ error: msg });
  }
});

adminRouter.get('/cookie-health', requireAdmin, async (req: AuthedRequest, res) => {
  const runLiveCheck = req.query.live === 'true' || req.query.live === '1';
  const testUrl = typeof req.query.testUrl === 'string' ? req.query.testUrl.trim() : '';

  if (testUrl) {
    try {
      assertSafeExternalUrl(testUrl, {
        allowedHosts: ['contentrewards.com', 'www.contentrewards.com'],
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: stripServerEmojis(
          err instanceof SsrfValidationError ? err.message : 'Invalid testUrl.'
        ),
      });
      return;
    }
  }

  let liveResult: Awaited<ReturnType<typeof testLiveContentRewardsAccess>> | null = null;
  if (runLiveCheck) {
    const snap = getDbSnapshot();
    liveResult = await testLiveContentRewardsAccessFn(
      snap.systemConfig,
      testUrl || undefined
    );
    await mutateDb((db) => {
      if (liveResult!.status === 'healthy') {
        db.systemConfig.botStatus = 'active';
        db.systemConfig.cookieAuthAlert = null;
        db.systemConfig.botStatusMessage = stripServerEmojis(liveResult!.message);
      } else if (
        liveResult!.httpStatus === 401 ||
        liveResult!.httpStatus === 403 ||
        liveResult!.status === 'expiring_blocked'
      ) {
        const statusCode: 401 | 403 = liveResult!.httpStatus === 403 ? 403 : 401;
        recordCookieHealthAlert(db, {
          statusCode,
          botStatus:
            liveResult!.httpStatus === 401 || liveResult!.httpStatus === 403
              ? 'rejected'
              : 'expired',
          message: stripServerEmojis(liveResult!.message),
          sourceUrl: testUrl || 'https://contentrewards.com',
        });
      } else {
        db.systemConfig.botStatus = 'not_configured';
        db.systemConfig.botStatusMessage = stripServerEmojis(liveResult!.message);
      }
      appendActivity(db, {
        userId: req.user!.id,
        type: 'auto_join',
        title: `Cookie Health Check (${liveResult!.status})`,
        detail: stripServerEmojis(liveResult!.message),
        creditsDelta: 0,
      });
    });
  }

  const latestDb = getDbSnapshot();
  const status = buildAdminSystemStatus(latestDb);
  const healthy =
    status.botStatus === 'active' &&
    !status.cookieAuthAlert &&
    (!liveResult || liveResult.status === 'healthy');

  res.json({
    ok: true,
    healthy,
    botStatus: status.botStatus,
    botStatusMessage: stripServerEmojis(status.botStatusMessage || ''),
    botCookieSummary: status.botCookieSummary || null,
    cookieAuthAlert: status.cookieAuthAlert,
    hasEnvContentRewardsCookie: status.hasEnvContentRewardsCookie,
    hasSavedBotCookie: status.hasSavedBotCookie,
    botPool: (latestDb.systemConfig.botPool || []).map(toPublicBotSession),
    ...(liveResult
      ? {
          cookieHealth: {
            ...liveResult,
            message: stripServerEmojis(liveResult.message),
          },
        }
      : {}),
  });
});

adminRouter.post('/cookie-health/test', requireAdmin, async (req: AuthedRequest, res) => {
  const { testUrl } = (req.body || {}) as { testUrl?: string };
  if (testUrl && testUrl.trim()) {
    try {
      assertSafeExternalUrl(testUrl.trim(), {
        allowedHosts: ['contentrewards.com', 'www.contentrewards.com'],
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: stripServerEmojis(
          err instanceof SsrfValidationError ? err.message : 'Invalid testUrl.'
        ),
      });
      return;
    }
  }

  const snap = getDbSnapshot();
  const result = await testLiveContentRewardsAccessFn(snap.systemConfig, testUrl);

  await mutateDb((db) => {
    if (result.status === 'healthy') {
      db.systemConfig.botStatus = 'active';
      db.systemConfig.cookieAuthAlert = null;
      db.systemConfig.botStatusMessage = stripServerEmojis(result.message);
    } else if (
      result.httpStatus === 401 ||
      result.httpStatus === 403 ||
      result.status === 'expiring_blocked'
    ) {
      const statusCode: 401 | 403 = result.httpStatus === 403 ? 403 : 401;
      recordCookieHealthAlert(db, {
        statusCode,
        botStatus:
          result.httpStatus === 401 || result.httpStatus === 403
            ? 'rejected'
            : 'expired',
        message: stripServerEmojis(result.message),
        sourceUrl: testUrl || 'https://contentrewards.com',
      });
    } else {
      db.systemConfig.botStatus = 'not_configured';
      db.systemConfig.botStatusMessage = stripServerEmojis(result.message);
    }
    appendActivity(db, {
      userId: req.user!.id,
      type: 'auto_join',
      title: `Session Health Check (${result.status})`,
      detail: stripServerEmojis(result.message),
      creditsDelta: 0,
    });
  });

  res.json({
    cookieHealth: {
      ...result,
      message: stripServerEmojis(result.message),
    },
  });
});

adminRouter.post('/cookie-health/update', requireAdmin, async (req: AuthedRequest, res) => {
  const { rawCookies } = (req.body || {}) as { rawCookies?: string };
  if (!rawCookies || !rawCookies.trim()) {
    res.status(400).json({ error: 'Paste Cookie-Editor JSON or Cookie header string.' });
    return;
  }

  try {
    const verified = await verifyContentRewardsSession(rawCookies);
    const encrypted = encryptSecret(verified.cookieHeader);
    const mappedStatus: BotSessionEntry['status'] =
      verified.status === 'active' ? 'active' : 'expired';

    const updatedConfig = await mutateDb((db) => {
      clearRuntimeContentRewardsCookieCache('admin_cookie_override');
      db.systemConfig.botCookiesEncrypted = encrypted;
      db.systemConfig.botCookieSummary = verified.summary;
      db.systemConfig.botStatus = verified.status;
      db.systemConfig.botStatusMessage = stripServerEmojis(verified.message);
      db.systemConfig.auto_join_enabled = true;
      if (verified.status === 'active') {
        db.systemConfig.cookieAuthAlert = null;
      }

      const restPool = (db.systemConfig.botPool || []).filter(
        (b) => b.id !== 'admin_cookie_override'
      );
      const overrideEntry: BotSessionEntry = {
        id: 'admin_cookie_override',
        label: 'Admin Runtime Cookie Override',
        cookiesEncrypted: encrypted,
        cookieSummary: verified.summary,
        status: mappedStatus,
        lastCheckedAt: new Date().toISOString(),
        lastError: mappedStatus === 'active' ? undefined : verified.message,
        successCount: 0,
      };
      db.systemConfig.botPool = [overrideEntry, ...restPool];

      appendActivity(db, {
        userId: req.user!.id,
        type: 'auto_join',
        title: 'Admin Updated ContentRewards Session Cookie',
        detail: stripServerEmojis(verified.message),
        creditsDelta: 0,
      });
      appendAdminAuditLog(db, {
        actorEmail: req.user!.email,
        action: 'cookie_update',
        detail: `Updated runtime Content Rewards session cookie (${verified.status}).`,
      });

      return db.systemConfig;
    });

    const cookieHealth = await testLiveContentRewardsAccessFn(updatedConfig);
    if (
      cookieHealth.httpStatus === 401 ||
      cookieHealth.httpStatus === 403 ||
      cookieHealth.status === 'expiring_blocked'
    ) {
      const statusCode: 401 | 403 = cookieHealth.httpStatus === 403 ? 403 : 401;
      await mutateDb((db) => {
        recordCookieHealthAlert(db, {
          statusCode,
          botStatus:
            cookieHealth.httpStatus === 401 || cookieHealth.httpStatus === 403
              ? 'rejected'
              : 'expired',
          message: stripServerEmojis(cookieHealth.message),
          sourceUrl: 'https://contentrewards.com',
        });
      });
    }
    res.json({
      ok: true,
      cookieHealth: {
        ...cookieHealth,
        message: stripServerEmojis(cookieHealth.message),
      },
      botStatus: verified.status,
      botCookieSummary: verified.summary,
      message: stripServerEmojis(verified.message),
    });
  } catch (err) {
    res.status(400).json({
      error: stripServerEmojis(
        err instanceof Error ? err.message : 'Invalid cookie string.'
      ),
    });
  }
});

adminRouter.post('/featured', requireAdmin, async (req: AuthedRequest, res) => {
  const { title, url, cpmBadge, tag } = (req.body || {}) as {
    title?: string;
    url?: string;
    cpmBadge?: string;
    tag?: string;
  };

  if (!title?.trim() || !url?.trim()) {
    res.status(400).json({ error: 'Title and Content Rewards campaign URL are required.' });
    return;
  }

  let normalizedUrl: string;
  try {
    normalizedUrl = normalizeContentRewardsUrl(url).normalizedUrl;
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Invalid contentrewards.com campaign URL.',
    });
    return;
  }

  const featuredCampaigns = await mutateDb((db) => {
    if (!Array.isArray(db.systemConfig.featuredCampaigns)) {
      db.systemConfig.featuredCampaigns = [];
    }
    const item: FeaturedCampaignItem = {
      id: `feat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: title.trim().slice(0, 80),
      url: normalizedUrl,
      cpmBadge: (cpmBadge || '$1.50 / 1K').trim().slice(0, 32),
      tag: (tag || 'Featured').trim().slice(0, 24),
      createdAt: new Date().toISOString(),
    };
    db.systemConfig.featuredCampaigns.unshift(item);

    for (const user of db.users || []) {
      if (user.suspended) continue;
      appendNotification(db, {
        userId: user.id,
        type: 'hot_campaign',
        title: `New Hot Campaign Pinned: ${item.title}`,
        message: `Admin pinned "${item.title}" (${item.cpmBadge} · ${item.tag}) — click to analyze & start clipping.`,
        campaignUrl: item.url,
        dedupeKey: `hot_${item.id}`,
      });
    }

    appendActivity(db, {
      userId: req.user!.id,
      type: 'admin_adjustment',
      title: `Pinned Featured Campaign (${item.title})`,
      detail: `${item.url} (${item.cpmBadge} · ${item.tag})`,
      creditsDelta: 0,
    });
    return db.systemConfig.featuredCampaigns;
  });

  res.status(201).json({ featuredCampaigns });
});

adminRouter.put('/featured/:id', requireAdmin, async (req: AuthedRequest, res) => {
  const { title, url, cpmBadge, tag } = (req.body || {}) as {
    title?: string;
    url?: string;
    cpmBadge?: string;
    tag?: string;
  };

  let normalizedUrl: string | undefined;
  if (url?.trim()) {
    try {
      normalizedUrl = normalizeContentRewardsUrl(url).normalizedUrl;
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid contentrewards.com campaign URL.',
      });
      return;
    }
  }

  try {
    const featuredCampaigns = await mutateDb((db) => {
      const list = db.systemConfig.featuredCampaigns || [];
      const target = list.find((f) => f.id === req.params.id);
      if (!target) throw new Error('Featured campaign not found.');
      if (title?.trim()) target.title = title.trim().slice(0, 80);
      if (normalizedUrl) target.url = normalizedUrl;
      if (typeof cpmBadge === 'string' && cpmBadge.trim()) {
        target.cpmBadge = cpmBadge.trim().slice(0, 32);
      }
      if (typeof tag === 'string' && tag.trim()) {
        target.tag = tag.trim().slice(0, 24);
      }
      return list;
    });
    res.json({ featuredCampaigns });
  } catch (err) {
    res
      .status(404)
      .json({ error: err instanceof Error ? err.message : 'Featured campaign not found.' });
  }
});

adminRouter.delete('/featured/:id', requireAdmin, async (req: AuthedRequest, res) => {
  const featuredCampaigns = await mutateDb((db) => {
    db.systemConfig.featuredCampaigns = (
      db.systemConfig.featuredCampaigns || []
    ).filter((f) => f.id !== req.params.id);
    return db.systemConfig.featuredCampaigns;
  });
  res.json({ featuredCampaigns });
});

adminRouter.put('/announcement', requireAdmin, async (req: AuthedRequest, res) => {
  const { message } = (req.body || {}) as { message?: string };
  const cleanMessage = typeof message === 'string' ? message.trim().slice(0, 280) : '';

  const announcement = await mutateDb((db) => {
    if (!cleanMessage) {
      db.systemConfig.announcement = null;
    } else {
      db.systemConfig.announcement = {
        message: cleanMessage,
        updatedAt: new Date().toISOString(),
        updatedBy: req.user!.email,
      };
    }

    appendActivity(db, {
      userId: req.user!.id,
      type: 'admin_adjustment',
      title: cleanMessage
        ? 'Published Global Announcement'
        : 'Cleared Global Announcement',
      detail: cleanMessage || 'Global announcement banner removed.',
      creditsDelta: 0,
    });

    return db.systemConfig.announcement;
  });

  res.json({ announcement });
});

// --- Admin Live Audit Feed & Showcase Routes ---
adminRouter.post('/showcase-analyze', requireAdmin, async (req: AuthedRequest, res) => {
  const { url, pinToTop = true, forceRefresh = false } = (req.body || {}) as {
    url?: string;
    pinToTop?: boolean;
    forceRefresh?: boolean;
  };

  if (!url || !url.trim()) {
    res.status(400).json({ error: 'Campaign URL is required.' });
    return;
  }

  let crCampaignId: string;
  let normalizedUrl: string;
  try {
    const parsed = normalizeContentRewardsUrl(url);
    crCampaignId = parsed.crCampaignId;
    normalizedUrl = parsed.normalizedUrl;
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Invalid contentrewards.com campaign URL.',
    });
    return;
  }

  const shouldPin = pinToTop !== false;
  const campaignSlug = normalizeCampaignSlug(crCampaignId);

  try {
    const snap = getDbSnapshot();
    const nowMs = Date.now();
    let campaign;
    let cached = false;

    if (!forceRefresh) {
      const freshCached = findFreshCachedCampaignForSlug(snap, campaignSlug, nowMs);
      if (freshCached) {
        cached = true;
        campaign = await serveCachedCampaignToUser({
          userId: req.user!.id,
          campaignSlug,
          freshCached,
          auditFeedOptions: {
            source: 'admin_showcase',
            isFeatured: shouldPin,
            hidden: false,
          },
        });
      }
    }

    if (!campaign) {
      const existingForUser = snap.campaigns.find(
        (c) => c.userId === req.user!.id && c.crCampaignId === crCampaignId
      );
      const campaignId =
        existingForUser?.id ||
        `camp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

      campaign = await executeCampaignPipeline({
        userId: req.user!.id,
        campaignId,
        rawUrl: normalizedUrl,
        existingCampaign: existingForUser,
        bypassCache: Boolean(forceRefresh),
        auditFeedOptions: {
          source: 'admin_showcase',
          isFeatured: shouldPin,
          hidden: false,
        },
      });
    }

    const updatedFeed = await mutateDb((db) => {
      appendActivity(db, {
        userId: req.user!.id,
        type: 'admin_adjustment',
        title: `Published Showcase Campaign (${campaign!.title})`,
        detail: `${campaign!.url} published to live landing audit feed${shouldPin ? ' (pinned)' : ''}.`,
        creditsDelta: 0,
      });
      return sortPublicAuditFeed(db.publicAuditFeed || []);
    });

    const feedItem =
      updatedFeed.find((item) => item.campaignSlug === campaignSlug) || updatedFeed[0];

    res.status(201).json({
      campaign,
      cached,
      feedItem,
      feed: updatedFeed,
    });
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error
          ? err.message
          : 'Unable to analyze and publish showcase campaign.',
    });
  }
});

adminRouter.patch('/audit-feed/:id', requireAdmin, async (req: AuthedRequest, res) => {
  const { hidden, isFeatured } = (req.body || {}) as {
    hidden?: unknown;
    isFeatured?: unknown;
  };

  if (typeof hidden !== 'boolean' && typeof isFeatured !== 'boolean') {
    res.status(400).json({ error: 'Provide hidden or isFeatured boolean.' });
    return;
  }

  try {
    const result = await mutateDb((db) => {
      const list = db.publicAuditFeed || [];
      const target = list.find((entry) => entry.id === req.params.id);
      if (!target) {
        throw new Error('Audit feed entry not found.');
      }
      if (typeof hidden === 'boolean') target.hidden = hidden;
      if (typeof isFeatured === 'boolean') target.isFeatured = isFeatured;
      db.publicAuditFeed = sortPublicAuditFeed(list);
      return { item: target, feed: db.publicAuditFeed };
    });
    res.json(result);
  } catch (err) {
    res
      .status(404)
      .json({ error: err instanceof Error ? err.message : 'Audit feed entry not found.' });
  }
});

adminRouter.delete('/audit-feed/:id', requireAdmin, async (req: AuthedRequest, res) => {
  try {
    const result = await mutateDb((db) => {
      const list = db.publicAuditFeed || [];
      const exists = list.some((entry) => entry.id === req.params.id);
      if (!exists) {
        throw new Error('Audit feed entry not found.');
      }
      db.publicAuditFeed = sortPublicAuditFeed(
        list.filter((entry) => entry.id !== req.params.id)
      );
      return { deletedId: req.params.id, feed: db.publicAuditFeed };
    });
    res.json(result);
  } catch (err) {
    res
      .status(404)
      .json({ error: err instanceof Error ? err.message : 'Audit feed entry not found.' });
  }
});

// --- High-Intent Lead 7-Day Trial Grant & Promo Code Manager ---
adminRouter.post(
  '/users/:id/grant-trial',
  requireAdmin,
  async (req: AuthedRequest, res) => {
    try {
      const nowMs = Date.now();
      const expiresIso = new Date(nowMs + 7 * 24 * 60 * 60 * 1000).toISOString();

      const result = await mutateDb((db) => {
        const target = db.users.find((u) => u.id === req.params.id);
        if (!target) throw new Error('User not found.');
        target.proTrialExpiresAt = expiresIso;

        appendActivity(db, {
          userId: target.id,
          type: 'admin_adjustment',
          title: 'Granted 7-Day Clipfy Pro Trial',
          detail: `Admin ${req.user!.email} activated a 7-day Pro trial for ${target.email} (expires ${expiresIso.slice(0, 10)}).`,
          creditsDelta: 0,
        });
        appendNotification(db, {
          userId: target.id,
          type: 'plan_upgrade',
          title: '7-Day Clipfy Pro Trial Activated',
          message:
            'Your account has been upgraded with a 7-day Clipfy Pro trial — full Viral Timestamp Finder, Rejection Shield, Folder Inspector, and Top-5 intelligence unlocked.',
          dedupeKey: `trial_${target.id}_${expiresIso.slice(0, 10)}`,
        });

        return {
          user: toPublicUser(target, db),
          highIntentFreeUsers: buildHighIntentFreeUsers(db, nowMs),
        };
      });

      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to grant Pro trial.';
      res.status(msg === 'User not found.' ? 404 : 400).json({ error: msg });
    }
  }
);

adminRouter.post('/promo-codes', requireAdmin, async (req: AuthedRequest, res) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    code?: unknown;
    discountPercent?: unknown;
    maxUses?: unknown;
    description?: unknown;
  };

  const normalizedCode =
    typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
  const discountPercent = Number(body.discountPercent);
  const maxUses = Number(body.maxUses);
  const description =
    typeof body.description === 'string' ? body.description.trim().slice(0, 120) : '';

  if (!/^[A-Z0-9_-]{3,24}$/.test(normalizedCode)) {
    res.status(400).json({
      error: 'Promo code must be 3–24 uppercase letters, numbers, dashes, or underscores.',
    });
    return;
  }
  if (!Number.isInteger(discountPercent) || discountPercent < 1 || discountPercent > 100) {
    res.status(400).json({
      error: 'Discount percentage must be a whole number between 1 and 100.',
    });
    return;
  }
  if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 100000) {
    res.status(400).json({
      error: 'Max uses must be a whole number between 1 and 100,000.',
    });
    return;
  }

  try {
    const result = await mutateDb((db) => {
      if (!Array.isArray(db.promoCodes)) db.promoCodes = [];
      if (db.promoCodes.some((p) => p.code.toUpperCase() === normalizedCode)) {
        throw new Error(`Promo code "${normalizedCode}" already exists.`);
      }
      const created: PromoCode = {
        code: normalizedCode,
        discountPercent,
        maxUses,
        usedCount: 0,
        active: true,
        createdAt: new Date().toISOString(),
      };
      db.promoCodes.unshift(created);
      appendActivity(db, {
        userId: req.user!.id,
        type: 'admin_adjustment',
        title: `Created Promo Code ${created.code}`,
        detail: `${created.discountPercent}% discount, limit ${created.maxUses} redemptions.`,
        creditsDelta: 0,
      });
      return { promoCode: created, promoCodes: db.promoCodes };
    });

    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to create promo code.',
    });
  }
});

adminRouter.patch('/promo-codes/:code', requireAdmin, async (req: AuthedRequest, res) => {
  const normalizedCode = String(req.params.code || '').trim().toUpperCase();
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    active?: unknown;
    discountPercent?: unknown;
    maxUses?: unknown;
  };

  try {
    const result = await mutateDb((db) => {
      if (!Array.isArray(db.promoCodes)) db.promoCodes = [];
      const target = db.promoCodes.find((p) => p.code.toUpperCase() === normalizedCode);
      if (!target) throw new Error('Promo code not found.');

      if (typeof body.active === 'boolean') {
        target.active = body.active;
      } else if (body.discountPercent === undefined && body.maxUses === undefined) {
        target.active = !target.active;
      }

      if (body.discountPercent !== undefined) {
        const pct = Number(body.discountPercent);
        if (!Number.isInteger(pct) || pct < 1 || pct > 100) {
          throw new Error('Discount percentage must be an integer between 1 and 100.');
        }
        target.discountPercent = pct;
      }

      if (body.maxUses !== undefined) {
        const limit = Number(body.maxUses);
        if (!Number.isInteger(limit) || limit < 1 || limit > 100000) {
          throw new Error('Max uses must be an integer between 1 and 100,000.');
        }
        target.maxUses = limit;
      }

      appendActivity(db, {
        userId: req.user!.id,
        type: 'admin_adjustment',
        title: `${target.active ? 'Activated' : 'Paused'} Promo Code ${target.code}`,
        detail: `${target.discountPercent}% off (${target.usedCount}/${target.maxUses} used).`,
        creditsDelta: 0,
      });

      return { promoCode: target, promoCodes: db.promoCodes };
    });

    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to update promo code.';
    res.status(msg === 'Promo code not found.' ? 404 : 400).json({ error: msg });
  }
});

adminRouter.delete('/promo-codes/:code', requireAdmin, async (req: AuthedRequest, res) => {
  const normalizedCode = String(req.params.code || '').trim().toUpperCase();
  try {
    const result = await mutateDb((db) => {
      if (!Array.isArray(db.promoCodes)) db.promoCodes = [];
      const exists = db.promoCodes.some((p) => p.code.toUpperCase() === normalizedCode);
      if (!exists) throw new Error('Promo code not found.');
      db.promoCodes = db.promoCodes.filter((p) => p.code.toUpperCase() !== normalizedCode);
      appendActivity(db, {
        userId: req.user!.id,
        type: 'admin_adjustment',
        title: `Deleted Promo Code ${normalizedCode}`,
        detail: 'Promo code was removed by admin.',
        creditsDelta: 0,
      });
      return { deletedCode: normalizedCode, promoCodes: db.promoCodes };
    });
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to delete promo code.';
    res.status(msg === 'Promo code not found.' ? 404 : 400).json({ error: msg });
  }
});

async function handleSupportTicketUpdate(req: AuthedRequest, res: import('express').Response) {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    action?: unknown;
    status?: unknown;
    adminNote?: unknown;
    replyText?: unknown;
    creditDelta?: unknown;
    creditReason?: unknown;
  };

  const hasCreditDelta =
    body.creditDelta !== undefined &&
    body.creditDelta !== null &&
    String(body.creditDelta).trim() !== '' &&
    Number(body.creditDelta) !== 0;

  let parsedCreditDelta = 0;
  if (hasCreditDelta) {
    if (!req.user?.is_admin) {
      res.status(403).json({ ok: false, error: 'Admin privileges required' });
      return;
    }
    parsedCreditDelta = Number(body.creditDelta);
    if (
      !Number.isInteger(parsedCreditDelta) ||
      Math.abs(parsedCreditDelta) > 10000
    ) {
      res.status(400).json({
        ok: false,
        error: 'Provide a valid integer credit adjustment (-10000 to +10000).',
      });
      return;
    }
  }

  const cleanReply = stripServerEmojis(
    typeof body.replyText === 'string' ? body.replyText : ''
  )
    .trim()
    .slice(0, 2000);
  const cleanNote = stripServerEmojis(
    typeof body.adminNote === 'string' ? body.adminNote : ''
  )
    .trim()
    .slice(0, 1000);
  const cleanCreditReason = stripServerEmojis(
    typeof body.creditReason === 'string' ? body.creditReason : ''
  )
    .trim()
    .slice(0, 200);

  const preSnap = getDbSnapshot();
  const preTicket = (preSnap.supportTickets || []).find((t) => t.id === req.params.id);
  const preTargetUser = preTicket
    ? (preTicket.userId && preSnap.users.find((u) => u.id === preTicket.userId)) ||
      preSnap.users.find(
        (u) => u.email.toLowerCase() === String(preTicket.email || '').toLowerCase()
      )
    : undefined;
  const ticketLockKey = preTargetUser?.id || `ticket:${req.params.id}`;

  try {
    const result = await withUserCreditLock(ticketLockKey, () =>
      mutateDb((db) => {
        if (!Array.isArray(db.supportTickets)) db.supportTickets = [];
        if (!Array.isArray(db.supportThreads)) db.supportThreads = [];
        const ticket = db.supportTickets.find((t) => t.id === req.params.id);
        if (!ticket) throw new Error('Support ticket not found.');

      const nowIso = new Date().toISOString();
      if (body.action === 'resolve' || body.status === 'resolved') {
        ticket.status = 'resolved';
      } else if (body.action === 'reopen' || body.status === 'open') {
        ticket.status = 'open';
      } else if (!body.replyText && !hasCreditDelta && body.adminNote === undefined) {
        ticket.status = ticket.status === 'open' ? 'resolved' : 'open';
      }

      if (body.adminNote !== undefined) {
        ticket.adminNote = cleanNote || undefined;
      }

      let targetUser =
        (ticket.userId && db.users.find((u) => u.id === ticket.userId)) ||
        db.users.find(
          (u) => u.email.toLowerCase() === String(ticket.email || '').toLowerCase()
        );

      if (parsedCreditDelta !== 0) {
        if (!targetUser) {
          throw new Error(
            'Cannot apply credit adjustment: no registered user account matches this ticket.'
          );
        }
        const reasonText =
          cleanCreditReason ||
          `Support ticket adjustment (${ticket.id}) by ${req.user!.email}`;
        const grantRes = grantCreditsToWallet(db, {
          targetUserId: targetUser.id,
          delta: parsedCreditDelta,
          reason: stripServerEmojis(reasonText),
          ledgerType: 'ADMIN_ADJUSTMENT',
          resolveTeamPool: false,
        });
        if (!grantRes) {
          throw new Error('Unable to update user credit wallet.');
        }

        ticket.creditAdjustmentDelta =
          (Number(ticket.creditAdjustmentDelta) || 0) + parsedCreditDelta;

        appendActivity(db, {
          userId: targetUser.id,
          type: 'admin_adjustment',
          title: `Support Credit Adjustment (${parsedCreditDelta >= 0 ? `+${parsedCreditDelta}` : parsedCreditDelta} Cr)`,
          detail: stripServerEmojis(
            `${reasonText} · Balance: ${grantRes.wallet.balance} Cr`
          ),
          creditsDelta: parsedCreditDelta,
        });
        appendAdminAuditLog(db, {
          actorEmail: req.user!.email,
          action: 'credit_adjustment',
          targetEmail: targetUser.email,
          detail: stripServerEmojis(
            `Support ticket ${ticket.id}: ${parsedCreditDelta >= 0 ? `+${parsedCreditDelta}` : parsedCreditDelta} Cr (${reasonText})`
          ),
        });
        appendNotification(db, {
          userId: targetUser.id,
          type: 'plan_upgrade',
          title: 'Support Credit Adjustment Applied',
          message: stripServerEmojis(
            `${parsedCreditDelta >= 0 ? `+${parsedCreditDelta}` : parsedCreditDelta} Studio Credits applied to your wallet regarding ticket "${ticket.subject || ticket.category}".`
          ),
          dedupeKey: `ticket_credit_${ticket.id}_${nowIso}`,
        });
      }

      const replySummary =
        cleanReply ||
        (parsedCreditDelta !== 0
          ? `Credit adjustment applied: ${parsedCreditDelta >= 0 ? `+${parsedCreditDelta}` : parsedCreditDelta} Credits.`
          : '');

      if (replySummary) {
        ticket.adminReply = replySummary;
        if (!Array.isArray(ticket.replies)) ticket.replies = [];
        ticket.replies.push({
          id: `trep_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          sender: 'admin',
          text: replySummary,
          createdAt: nowIso,
          ...(parsedCreditDelta !== 0 ? { creditDelta: parsedCreditDelta } : {}),
        });

        const ticketEmail = String(ticket.email || '').trim().toLowerCase();
        let thread = db.supportThreads.find(
          (t) => t.userEmail.toLowerCase() === ticketEmail
        );
        const msgObj: SupportChatMessage = {
          id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          sender: 'admin',
          text: replySummary,
          createdAt: nowIso,
        };
        if (thread) {
          thread.messages.push(msgObj);
          thread.unreadByAdmin = false;
          thread.unreadByUser = true;
          thread.status = ticket.status;
          thread.updatedAt = nowIso;
        } else if (ticketEmail) {
          thread = {
            id: `th_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            userEmail: ticketEmail,
            userName: targetUser?.name || targetUser?.handle,
            category: ticket.category,
            status: ticket.status,
            unreadByAdmin: false,
            unreadByUser: true,
            updatedAt: nowIso,
            messages: [msgObj],
          };
          db.supportThreads.unshift(thread);
        }
      }

      ticket.updatedAt = nowIso;

      const sortedTickets: SupportTicket[] = [...db.supportTickets].sort(
        (a, b) =>
          Date.parse(b.updatedAt || b.createdAt) -
          Date.parse(a.updatedAt || a.createdAt)
      );
      return {
        ok: true,
        ticket,
        supportTickets: sortedTickets,
        threads: db.supportThreads,
      };
    })
    );
    res.json(result);
  } catch (err) {
    const msg = stripServerEmojis(
      err instanceof Error ? err.message : 'Unable to update ticket.'
    );
    res
      .status(msg === 'Support ticket not found.' ? 404 : 400)
      .json({ ok: false, error: msg });
  }
}

adminRouter.patch('/support-tickets/:id', requireModeratorOrAdmin, handleSupportTicketUpdate);
adminRouter.post('/support-tickets/:id/action', requireModeratorOrAdmin, handleSupportTicketUpdate);

adminRouter.delete('/support-tickets/:id', requireAdmin, async (req: AuthedRequest, res) => {
  try {
    const result = await mutateDb((db) => {
      if (!Array.isArray(db.supportTickets)) db.supportTickets = [];
      const exists = db.supportTickets.some((t) => t.id === req.params.id);
      if (!exists) throw new Error('Support ticket not found.');
      db.supportTickets = db.supportTickets.filter((t) => t.id !== req.params.id);
      return { deletedId: req.params.id, supportTickets: db.supportTickets };
    });
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to delete ticket.';
    res.status(msg === 'Support ticket not found.' ? 404 : 400).json({ error: msg });
  }
});

adminRouter.get('/support-threads', requireModeratorOrAdmin, (_req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const sorted = [...(db.supportThreads || [])].sort((a, b) => {
    if (a.unreadByAdmin !== b.unreadByAdmin) {
      return a.unreadByAdmin ? -1 : 1;
    }
    return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
  });
  res.json({ threads: sorted });
});

adminRouter.post('/support-threads/:id/reply', requireModeratorOrAdmin, async (req: AuthedRequest, res) => {
  const { text } = (req.body || {}) as { text?: unknown };
  const cleanText = typeof text === 'string' ? text.trim().slice(0, 3000) : '';
  if (!cleanText) {
    res.status(400).json({ error: 'Reply text cannot be empty.' });
    return;
  }

  try {
    const result = await mutateDb((db) => {
      if (!Array.isArray(db.supportThreads)) db.supportThreads = [];
      const thread = db.supportThreads.find((t) => t.id === req.params.id);
      if (!thread) throw new Error('Support thread not found.');

      const replyMsg: SupportChatMessage = {
        id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sender: 'admin',
        text: cleanText,
        createdAt: new Date().toISOString(),
      };

      thread.messages.push(replyMsg);
      thread.unreadByAdmin = false;
      thread.unreadByUser = true;
      thread.updatedAt = new Date().toISOString();

      return { thread, threads: db.supportThreads };
    });

    res.status(201).json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to send reply.';
    res.status(msg === 'Support thread not found.' ? 404 : 400).json({ error: msg });
  }
});

adminRouter.patch('/support-threads/:id/status', requireModeratorOrAdmin, async (req: AuthedRequest, res) => {
  const { status, markRead } = (req.body || {}) as {
    status?: unknown;
    markRead?: unknown;
  };

  try {
    const result = await mutateDb((db) => {
      if (!Array.isArray(db.supportThreads)) db.supportThreads = [];
      const thread = db.supportThreads.find((t) => t.id === req.params.id);
      if (!thread) throw new Error('Support thread not found.');

      if (status === 'open' || status === 'resolved') {
        thread.status = status;
      } else if (markRead === undefined) {
        thread.status = thread.status === 'open' ? 'resolved' : 'open';
      }

      if (typeof markRead === 'boolean') {
        thread.unreadByAdmin = !markRead;
      } else if (status) {
        thread.unreadByAdmin = false;
      }

      thread.updatedAt = new Date().toISOString();
      return { thread, threads: db.supportThreads };
    });

    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to update thread status.';
    res.status(msg === 'Support thread not found.' ? 404 : 400).json({ error: msg });
  }
});

adminRouter.delete('/reviews/:id', requireAdmin, async (req: AuthedRequest, res) => {
  try {
    const result = await mutateDb((db) => {
      if (!Array.isArray(db.verifiedReviews)) db.verifiedReviews = [];
      const exists = db.verifiedReviews.some((r) => r.id === req.params.id);
      if (!exists) throw new Error('Review not found.');
      db.verifiedReviews = db.verifiedReviews.filter((r) => r.id !== req.params.id);
      return {
        ok: true,
        deletedId: req.params.id,
        reviews: (db.verifiedReviews || []).map((r) => {
          const { userId: _u, approved: _a, ...rest } = r;
          return rest;
        }),
      };
    });
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to delete review.';
    res.status(msg === 'Review not found.' ? 404 : 400).json({ error: msg });
  }
});

adminRouter.delete('/support-threads/:id', requireAdmin, async (req: AuthedRequest, res) => {
  try {
    const result = await mutateDb((db) => {
      if (!Array.isArray(db.supportThreads)) db.supportThreads = [];
      const exists = db.supportThreads.some((t) => t.id === req.params.id);
      if (!exists) throw new Error('Support thread not found.');
      db.supportThreads = db.supportThreads.filter((t) => t.id !== req.params.id);
      return { deletedId: req.params.id, threads: db.supportThreads };
    });
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to delete thread.';
    res.status(msg === 'Support thread not found.' ? 404 : 400).json({ error: msg });
  }
});

adminRouter.get('/telemetry', requireModeratorOrAdmin, (_req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  res.json(buildAdminTelemetrySummary(db));
});

export function buildAdminSystemHealth(
  db: ReturnType<typeof getDbSnapshot>,
  nowMs = Date.now()
): AdminSystemHealthResponse {
  const storageMode = getStorageMode();
  const supabaseKeyMode = getSupabaseKeyMode();
  const hasSupabaseEnv = Boolean(
    process.env.SUPABASE_URL?.trim() &&
      (process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
        process.env.SUPABASE_ANON_KEY?.trim())
  );
  const supabaseConnected = storageMode === 'supabase' && hasSupabaseEnv;

  const ytDb = decryptSecret(db.systemConfig.youtubeApiKeyEncrypted);
  const ytEnv = (process.env.YOUTUBE_API_KEY || '').trim();
  const youtubeConnected = Boolean(ytDb || ytEnv);

  const geminiDb = decryptSecret(db.systemConfig.geminiApiKeyEncrypted);
  const geminiEnv = (process.env.GEMINI_API_KEY || '').trim();
  const hasValidGeminiEnv = Boolean(geminiEnv && geminiEnv !== 'MY_GEMINI_API_KEY');
  const geminiConnected = Boolean(geminiDb || hasValidGeminiEnv);

  const apifyDb = decryptSecret(db.systemConfig.apifyApiTokenEncrypted);
  const apifyEnv = (process.env.APIFY_API_TOKEN || process.env.APIFY_TOKEN || '').trim();
  const apifyConnected = Boolean(apifyDb || apifyEnv);

  const cacheHitsSaved = Math.max(
    Number(db.cacheHitsSaved ?? 0) || 0,
    Number(db.systemConfig.telemetry?.cacheHits ?? 0) || 0
  );
  const sixHoursMs = 6 * 60 * 60 * 1000;
  const activeCachedCampaigns = Object.values(db.campaignCache || {}).filter((entry) => {
    const ts = Date.parse(entry?.cachedAt || '');
    return Number.isFinite(ts) && nowMs - ts < sixHoursMs;
  }).length;

  const whopApiKey = (process.env.WHOP_API_KEY || '').trim();
  const whopSecretDb = decryptSecret(db.systemConfig.whopWebhookSecretEncrypted);
  const whopSecretEnv = (process.env.WHOP_WEBHOOK_SECRET || '').trim();
  const hasWhopWebhookSecret = Boolean(whopSecretDb || whopSecretEnv);
  const whopUrlCount = [
    db.systemConfig.whopMonthlyCheckoutUrl || process.env.WHOP_MONTHLY_CHECKOUT_URL,
    db.systemConfig.whopYearlyCheckoutUrl || process.env.WHOP_YEARLY_CHECKOUT_URL,
    db.systemConfig.whopAgencyCheckoutUrl || process.env.WHOP_AGENCY_CHECKOUT_URL,
  ].filter((u) => Boolean(u && u.trim())).length;
  const whopConnected = Boolean(whopApiKey || hasWhopWebhookSecret);

  const checks: AdminHealthSubsystemCheck[] = [
    {
      id: 'supabase',
      label: 'Supabase Persistence',
      status: supabaseConnected ? 'connected' : 'missing',
      detail: supabaseConnected
        ? supabaseKeyMode === 'anon'
          ? 'clipfy_state active (anon)'
          : 'clipfy_state active (service_role)'
        : hasSupabaseEnv
        ? 'Env keys present; using local JSON fallback'
        : 'Missing SUPABASE_URL or SERVICE_ROLE_KEY / ANON_KEY',
    },
    {
      id: 'gemini',
      label: 'Gemini AI Engine',
      status: geminiConnected ? 'connected' : 'missing',
      detail: geminiConnected
        ? geminiDb && hasValidGeminiEnv
          ? 'Vault + GEMINI_API_KEY active'
          : geminiDb
          ? 'Encrypted vault key active'
          : 'GEMINI_API_KEY active'
        : 'Missing GEMINI_API_KEY',
    },
    {
      id: 'youtube',
      label: 'YouTube Data API v3',
      status: youtubeConnected ? 'connected' : 'missing',
      detail: youtubeConnected
        ? ytDb
          ? 'Encrypted vault key active'
          : 'YOUTUBE_API_KEY active'
        : 'Missing YOUTUBE_API_KEY',
    },
    {
      id: 'apify',
      label: 'Apify Scraper Pool',
      status: apifyConnected ? 'connected' : 'missing',
      detail: apifyConnected
        ? `${cacheHitsSaved.toLocaleString('en-US')} cache hits saved · ${activeCachedCampaigns} warm briefs`
        : `Missing APIFY_API_TOKEN · ${cacheHitsSaved.toLocaleString('en-US')} cache hits saved`,
    },
    {
      id: 'whop',
      label: 'Whop Billing & Webhook',
      status: whopConnected ? 'connected' : 'missing',
      detail: whopConnected
        ? [
            whopApiKey ? 'API key active' : null,
            hasWhopWebhookSecret ? 'Webhook secret active' : null,
            whopUrlCount > 0 ? `${whopUrlCount} checkout URL(s)` : null,
          ]
            .filter(Boolean)
            .join(' · ')
        : 'Missing WHOP_API_KEY / WHOP_WEBHOOK_SECRET',
    },
  ];

  return {
    ok: true,
    allConnected: checks.every((c) => c.status === 'connected'),
    checkedAt: new Date(nowMs).toISOString(),
    storageMode,
    cacheHitsSaved,
    activeCachedCampaigns,
    checks,
  };
}

adminRouter.post('/test-apify', requireAdmin, async (req: AuthedRequest, res) => {
  const { token } = req.body as { token?: string };
  const db = getDbSnapshot();
  const activeToken = resolveApifyToken(db.systemConfig, token);
  if (!activeToken) {
    res.status(400).json({ error: 'No Apify API token configured or provided.' });
    return;
  }
  try {
    const resp = await fetch(
      `https://api.apify.com/v2/users/me?token=${encodeURIComponent(activeToken)}`,
      { signal: AbortSignal.timeout(10000) }
    );
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      res.status(400).json({
        error: `Apify validation failed (HTTP ${resp.status}): ${errText.slice(0, 100)}`,
      });
      return;
    }
    const json = (await resp.json()) as {
      data?: {
        username?: string;
        plan?: { name?: string };
        limits?: { usdBalance?: number };
      };
    };
    res.json({
      success: true,
      username: json.data?.username || 'Apify Account',
      plan: json.data?.plan?.name || 'Developer / Free',
      creditBalance: json.data?.limits?.usdBalance ?? 0,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Apify health test error',
    });
  }
});

adminRouter.get('/health', requireAdmin, (_req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  res.json(buildAdminSystemHealth(db));
});

adminRouter.get('/payout-reviews', requireAdmin, (_req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const reviews: AdminPayoutReviewItem[] = (db.publishedClips || [])
    .filter((clip) => clip.receiptStatus === 'Pending Admin Review')
    .map((clip) => {
      const owner = db.users.find((u) => u.id === clip.userId);
      const campaign = clip.campaignId
        ? db.campaigns.find((c) => c.id === clip.campaignId)
        : undefined;
      return {
        clipId: clip.id,
        clip,
        userId: clip.userId,
        userEmail: owner?.email || 'unknown',
        userHandle: owner?.handle || owner?.name || undefined,
        userName: owner?.name || owner?.handle || owner?.email || undefined,
        campaignId: clip.campaignId,
        campaignTitle: clip.campaignTitle || campaign?.title || 'Campaign Clip',
        videoUrl: clip.postUrl,
        platform: clip.platform,
        views: clip.views,
        cpmRate: clip.cpmRate,
        maxPayoutPerClip: clip.maxPayoutPerClip,
        pendingVerifiedAmount: Number(clip.pendingVerifiedAmount ?? 0),
        pendingAmountUsd: Number(clip.pendingVerifiedAmount ?? 0),
        receiptConfidence: clip.receiptConfidence,
        receiptDate: clip.receiptDate,
        receiptAuditSummary: clip.receiptAuditSummary,
        submittedAt: clip.receiptSubmittedAt || clip.createdAt,
        receiptImagePath: clip.receiptImagePath,
      };
    })
    .sort((a, b) => Date.parse(b.submittedAt || '') - Date.parse(a.submittedAt || ''));

  res.json({ ok: true, reviews });
});

adminRouter.post(
  '/payout-reviews/:clipId/decision',
  requireAdmin,
  async (req: AuthedRequest, res) => {
    const clipId = String(req.params.clipId || '').trim();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      decision?: unknown;
      reason?: unknown;
    };
    const decision = body.decision === 'approve' || body.decision === 'reject' ? body.decision : null;
    const reason = typeof body.reason === 'string' ? stripServerEmojis(body.reason).trim().slice(0, 240) : '';

    if (!decision) {
      res.status(400).json({ ok: false, error: 'Specify decision as "approve" or "reject".' });
      return;
    }

    const snap = getDbSnapshot();
    const preClip = (snap.publishedClips || []).find((c) => c.id === clipId);
    if (!preClip) {
      res.status(404).json({ ok: false, error: 'Clip payout submission not found.' });
      return;
    }

    try {
      const outcome = await withUserCreditLock(preClip.userId, () =>
        mutateDb((db) => {
          const clip = (db.publishedClips || []).find((c) => c.id === clipId);
          if (!clip) {
            const err = new Error('Clip payout submission not found.') as Error & { statusCode?: number };
            err.statusCode = 404;
            throw err;
          }
          if (clip.receiptStatus !== 'Pending Admin Review') {
            const err = new Error('This payout receipt has already been reviewed.') as Error & { statusCode?: number };
            err.statusCode = 409;
            throw err;
          }

          const owner = db.users.find((u) => u.id === clip.userId);
          const nowIso = new Date().toISOString();

          if (decision === 'approve') {
            const amount = Number(clip.pendingVerifiedAmount || 0);
            if (!Number.isFinite(amount) || amount <= 0) {
              const err = new Error('Pending payout amount is invalid.') as Error & { statusCode?: number };
              err.statusCode = 400;
              throw err;
            }

            clip.payoutVerified = true;
            clip.verifiedPaidAmount = Number(amount.toFixed(2));
            clip.pendingVerifiedAmount = undefined;
            clip.receiptStatus = 'Paid';
            clip.status = 'Paid';
            clip.receiptVerifiedAt = nowIso;
            clip.receiptReviewedBy = req.user!.email;
            clip.receiptReviewedAt = nowIso;
            clip.receiptRejectedReason = undefined;

            const bonusCredits = Math.max(1, Math.round(amount));
            grantCreditsToWallet(db, {
              targetUserId: clip.userId,
              delta: bonusCredits,
              reason: stripServerEmojis(
                `Admin Approved Payout Receipt ($${amount.toFixed(2)}) for ${clip.campaignTitle || 'Clip'}`
              ),
              ledgerType: 'PAYOUT_RECEIPT_VERIFIED',
              campaignId: clip.campaignId,
              resolveTeamPool: false,
            });

            appendActivity(db, {
              userId: clip.userId,
              type: 'admin_adjustment',
              title: `Admin Approved Payout Receipt (+${bonusCredits} Cr)`,
              detail: stripServerEmojis(
                `High-value payout receipt ($${amount.toFixed(2)}) approved by ${req.user!.email}.`
              ),
              creditsDelta: bonusCredits,
            });
            appendAdminAuditLog(db, {
              actorEmail: req.user!.email,
              action: 'payout_review',
              targetEmail: owner?.email || clip.userId,
              detail: stripServerEmojis(
                `Approved payout receipt $${amount.toFixed(2)} for clip ${clip.id} (+${bonusCredits} Cr)`
              ),
            });

            return {
              ok: true,
              decision: 'approve' as const,
              clip: { ...clip },
              ...(owner ? { user: toPublicUser(owner, db) } : {}),
            };
          }

          const rejectedAmount = Number(clip.pendingVerifiedAmount || 0);
          clip.payoutVerified = false;
          clip.verifiedPaidAmount = undefined;
          clip.pendingVerifiedAmount = undefined;
          clip.receiptStatus = undefined;
          clip.status = 'Pending Review';
          clip.receiptReviewedBy = req.user!.email;
          clip.receiptReviewedAt = nowIso;
          clip.receiptRejectedReason = reason || 'Rejected by Admin during receipt audit.';

          appendActivity(db, {
            userId: clip.userId,
            type: 'admin_adjustment',
            title: 'Payout Receipt Rejected in Admin Review',
            detail: stripServerEmojis(
              `${clip.receiptRejectedReason} ($${rejectedAmount.toFixed(2)} claim declined)`
            ),
            creditsDelta: 0,
          });
          appendAdminAuditLog(db, {
            actorEmail: req.user!.email,
            action: 'payout_review',
            targetEmail: owner?.email || clip.userId,
            detail: stripServerEmojis(
              `Rejected payout receipt $${rejectedAmount.toFixed(2)} for clip ${clip.id}${reason ? ` — ${reason}` : ''}`
            ),
          });

          return {
            ok: true,
            decision: 'reject' as const,
            clip: { ...clip },
          };
        })
      );

      res.json(outcome);
    } catch (err) {
      const code = (err as { statusCode?: number }).statusCode || 400;
      res.status(code).json({
        ok: false,
        error: stripServerEmojis(
          err instanceof Error ? err.message : 'Unable to process payout review decision.'
        ),
      });
    }
  }
);

registerMaintenanceAdminRoutes(adminRouter);

adminRouter.all('*', requireAdmin, (_req, res) => {
  res.status(404).json({ ok: false, error: 'Admin endpoint not found.' });
});
