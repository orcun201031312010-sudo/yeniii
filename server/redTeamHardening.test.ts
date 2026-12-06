import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

const EMOJI_REGEX =
  /([\u2700-\u27BF]|[\uE000-\uF8FF]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|[\u2011-\u26FF]|\uD83E[\uDD10-\uDDFF])/;

function makeReceiptFormData(bytes: string, filename = 'receipt.png') {
  const fd = new FormData();
  const blob = new Blob([Buffer.from(bytes)], { type: 'image/png' });
  fd.append('receipt', blob, filename);
  return fd;
}

test('Red-Team Hardening Pass: Ownership, Receipt Guardrails, Atomic Locks, Whop Replay & Public XSS', async () => {
  const originalCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-redteam-test-'));
  const prevWebhookSecret = process.env.WHOP_WEBHOOK_SECRET;
  const whopSecret = 'whop_test_secret_hardening_key';
  process.env.WHOP_WEBHOOK_SECRET = whopSecret;

  try {
    process.chdir(tmpDir);
    fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });

    const { getDbSnapshot, mutateDb, sanitizePublicUser } =
      await import('./db');
    const { clearRateLimitBuckets } = await import('./middleware/rateLimit');
    clearRateLimitBuckets();

    const { authRouter, leaderboardRouter, userRouter } = await import(
      './routes/authAndSettings'
    );
    const {
      campaignsRouter,
      configureCampaignRouteDepsForTest,
    } = await import('./routes/campaignsAndCopilot');
    const { adminRouter } = await import('./routes/remixAndAdmin');
    const { creditsRouter } = await import('./routes/credits');
    const { whopWebhookRouter } = await import('./routes/billing');
    const { createSliceRouter } = await import('./routes/sliceChat');
    const {
      buildSharedCampaignSnapshot,
      getPublicSnapshotHandler,
      snapshotsRouter,
    } = await import('./routes/snapshots');
    const { createTrackerRouter } = await import('./routes/tracker');

    // Configure deterministic mocked live metrics & receipt audits for isolated tests
    let mockedLiveAuthorHandle: string | undefined = '@stolen_channel';
    let mockedLiveChannelId: string | undefined = undefined;
    let mockedReceiptAuditResult = {
      isValidPayoutReceipt: true,
      paidAmountUsd: 150,
      currency: 'USD',
      confidence: 0.96,
      payoutStatus: 'Paid' as 'Paid' | 'Completed' | 'Pending' | 'Rejected',
      receiptDate: '2026-02-10',
      recipientHandleOrEmail: 'alpha@clipfy.test',
      campaignOrMerchantName: 'RedTeam Brand Brief',
      reason: 'Verified Whop payout statement for $150.00 USD',
      tamperingDetected: false,
      tamperingReasons: [] as string[],
      modelUsed: 'gemini-test-stub',
    };

    const customTrackerRouter = createTrackerRouter({
      fetchLiveMetricsFn: async () => ({
        platform: 'tiktok',
        syncedLive: true,
        views: 100000,
        likes: 4200,
        authorHandle: mockedLiveAuthorHandle,
        channelId: mockedLiveChannelId,
      }),
      auditReceiptFn: async () => ({ ...mockedReceiptAuditResult }),
    });

    const customSliceRouter = createSliceRouter({
      generateReplyFn: async ({ message }) => {
        await new Promise((r) => setTimeout(r, 15));
        return {
          reply: `Studio plan ready for ${message}`,
          mood: 'verified' as const,
          modeUsed: 'fast' as const,
          modelUsed: 'slice-test-stub',
        };
      },
    });

    configureCampaignRouteDepsForTest({
      executePipelineFn: async (opts) => {
        await new Promise((r) => setTimeout(r, 25));
        const now = new Date().toISOString();
        return {
          id: opts.campaignId,
          userId: opts.userId,
          crCampaignId: opts.rawUrl.split('/').pop() || 'slug-test',
          campaignSlug: opts.rawUrl.split('/').pop() || 'slug-test',
          url: opts.rawUrl,
          title: 'Mocked Audited Campaign',
          summary: 'Mocked brief summary',
          status: 'done',
          startDate: '2026-01-01',
          startDateIsApprox: false,
          materialsLocked: false,
          diagnostics: [],
          cpmRate: 2.0,
          maxPayoutPerClip: 500,
          budgetRemaining: 2000,
          budgetRemainingPercent: 80,
          platformStats: [],
          kpis: {
            viewsToBeat5th: 0,
            medianViews: 0,
            bestVideoViews: 0,
            avgEngagement: 0,
          },
          rules: {
            mandatoryHashtags: ['#clipfy'],
            requiredHandles: ['@clipfy'],
            requiredPhrases: [],
            requiredBioUrls: [],
            aiBanned: false,
            aiBanReasons: [],
            contentRules: [],
            otherRequirements: [],
            prohibitedContent: [],
          },
          materials: [],
          videos: [],
          topVideos: [],
          updatedAt: now,
        };
      },
    });

    const app = express();
    app.use(
      express.json({
        limit: '4mb',
        verify: (req, _res, buf) => {
          (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
        },
      })
    );
    app.use('/api/auth', authRouter);
    app.use('/api/user', userRouter);
    app.use('/api', leaderboardRouter);
    app.use('/api/campaigns', campaignsRouter);
    app.use('/api/admin', adminRouter);
    app.use('/api/tracker', customTrackerRouter);
    app.use('/api/clips', customTrackerRouter);
    app.post('/api/verify-payout', (req, res, next) => {
      req.url = '/verify-payout';
      customTrackerRouter(req, res, next);
    });
    app.post('/api/clips/manual-review', (req, res, next) => {
      req.url = '/manual-review';
      customTrackerRouter(req, res, next);
    });
    app.use('/api/credits', creditsRouter);
    app.use('/api/webhooks', whopWebhookRouter);
    app.use('/api/slice', customSliceRouter);
    app.use('/api/snapshots', snapshotsRouter);
    app.get('/api/snapshots/:token', getPublicSnapshotHandler);

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      // Register Admin + Creator
      const adminReg = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Admin Auditor',
          email: 'admin-redteam@clipfy.test',
          password: 'Password123!',
        }),
      });
      assert.equal(adminReg.status, 201);
      const adminAuth = (await adminReg.json()) as {
        token: string;
        user: { id: string; is_admin: boolean };
      };
      assert.equal(adminAuth.user.is_admin, true);

      const creatorReg = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Clipper Alpha',
          email: 'alpha@clipfy.test',
          password: 'Password123!',
        }),
      });
      assert.equal(creatorReg.status, 201);
      const creatorAuth = (await creatorReg.json()) as {
        token: string;
        user: { id: string; credits: number };
      };

      const adminHeaders = {
        Authorization: `Bearer ${adminAuth.token}`,
        'Content-Type': 'application/json',
      };
      const creatorHeaders = {
        Authorization: `Bearer ${creatorAuth.token}`,
        'Content-Type': 'application/json',
      };

      // Seed campaign for Creator
      const campaignId = 'cmp_redteam_1';
      await mutateDb((db) => {
        const creator = db.users.find((u) => u.id === creatorAuth.user.id);
        assert.ok(creator);
        creator.showOnLeaderboard = true;
        creator.signupIp = '203.0.113.55';
        (creator as unknown as Record<string, unknown>).whopAccessToken =
          'secret_whop_token_999';
        (creator as unknown as Record<string, unknown>).personalCrCookie =
          'secret_cr_cookie_999';
        creator.referredUsers = [
          {
            userId: 'usr_ref_1',
            email: 'friend@clipfy.test',
            name: 'Friend',
            joinedAt: '2026-01-20T00:00:00.000Z',
            status: 'rewarded',
            signupIp: '198.51.100.77',
            rewardCredits: 10,
          } as any,
        ];
        db.campaigns.push({
          id: campaignId,
          userId: creator.id,
          crCampaignId: 'redteam-camp',
          campaignSlug: 'redteam-camp',
          url: 'https://contentrewards.com/c/campaigns/redteam-camp',
          title: 'RedTeam Brand Brief',
          summary: 'Clean editorial clips',
          status: 'done',
          startDate: '2026-01-15',
          startDateIsApprox: false,
          materialsLocked: false,
          diagnostics: [],
          cpmRate: 2.0,
          maxPayoutPerClip: 500,
          budgetRemaining: 4000,
          budgetRemainingPercent: 80,
          platformStats: [],
          kpis: {
            viewsToBeat5th: 0,
            medianViews: 0,
            bestVideoViews: 0,
            avgEngagement: 0,
          },
          rules: {
            mandatoryHashtags: ['#brand'],
            requiredHandles: ['@brand'],
            requiredPhrases: [],
            requiredBioUrls: [{ url: 'https://brand.example.com/offer', source: 'Brief' }],
            aiBanned: false,
            aiBanReasons: [],
            contentRules: [{ text: 'Must show product in first 3 seconds.', source: 'Brief' }],
            otherRequirements: [],
            prohibitedContent: [{ text: 'No fake giveaway claims.', source: 'Brief' }],
          },
          materials: [],
          videos: [],
          topVideos: [],
          createdAt: '2026-01-15T00:00:00.000Z',
          updatedAt: '2026-01-15T00:00:00.000Z',
        } as any);
      });

      // ================================================================
      // PILLAR 4A: Strict sanitizePublicUser() field stripping
      // ================================================================
      const meResp = await fetch(`${base}/api/auth/me`, { headers: creatorHeaders });
      assert.equal(meResp.status, 200);
      const meData = (await meResp.json()) as { user: Record<string, unknown> };
      assert.equal(meData.user.passwordHash, undefined);
      assert.equal(meData.user.signupIp, undefined);
      assert.equal(meData.user.whopAccessToken, undefined);
      assert.equal(meData.user.personalCrCookie, undefined);
      const refUsers = meData.user.referredUsers as Array<Record<string, unknown>>;
      assert.equal(refUsers[0].signupIp, undefined);
      const directSanitized = sanitizePublicUser({
        id: 'u1',
        email: 'x@y.com',
        name: 'X',
        passwordHash: 'secret',
        signupIp: '1.2.3.4',
        youtubeRefreshToken: 'yt_secret',
        pendingReferral: {
          code: 'ABC',
          referrerUserId: 'r1',
          createdAt: '2026-01-01',
          signupIp: '9.9.9.9',
        },
      } as any);
      assert.equal((directSanitized as any).signupIp, undefined);
      assert.equal((directSanitized as any).youtubeRefreshToken, undefined);
      assert.equal((directSanitized as any).pendingReferral?.signupIp, undefined);

      // ================================================================
      // PILLAR 1: Clip Ownership Verification (Account Vault Match)
      // ================================================================
      // 1A: User has zero linked handles -> rejected with 403
      const zeroHandleRes = await fetch(`${base}/api/tracker/clips`, {
        method: 'POST',
        headers: creatorHeaders,
        body: JSON.stringify({
          campaignId,
          postUrl: 'https://www.tiktok.com/@someone_else/video/7001',
          initialViews: 50000,
        }),
      });
      assert.equal(zeroHandleRes.status, 403);
      const zeroHandleJson = (await zeroHandleRes.json()) as { error: string };
      assert.equal(
        zeroHandleJson.error,
        'Add this posting handle to your Account Vault before logging clips from this account'
      );
      assert.equal(EMOJI_REGEX.test(zeroHandleJson.error), false);

      // 1B: Link @myvault in Account Vault via PUT /api/user/profile
      const updateVaultRes = await fetch(`${base}/api/user/profile`, {
        method: 'PUT',
        headers: creatorHeaders,
        body: JSON.stringify({ accountVault: ['MyVault'] }),
      });
      assert.equal(updateVaultRes.status, 200);

      // 1C: Attempt to log clip from unlinked handle -> rejected 403
      const unlinkedRes = await fetch(`${base}/api/tracker/clips`, {
        method: 'POST',
        headers: creatorHeaders,
        body: JSON.stringify({
          campaignId,
          postUrl: 'https://www.tiktok.com/@victim_creator/video/7002',
          initialViews: 80000,
        }),
      });
      assert.equal(unlinkedRes.status, 403);

      // 1D: Handle-less youtu.be URL whose upstream metadata belongs to @stolen_channel -> rejected 403
      mockedLiveAuthorHandle = '@stolen_channel';
      const stolenShortRes = await fetch(`${base}/api/tracker/clips`, {
        method: 'POST',
        headers: creatorHeaders,
        body: JSON.stringify({
          campaignId,
          postUrl: 'https://youtu.be/stolen999',
          initialViews: 90000,
        }),
      });
      assert.equal(stolenShortRes.status, 403);

      // 1E: Matching TikTok URL & matching handle-less youtu.be URL succeed (201)
      mockedLiveAuthorHandle = '@myvault';
      const ownedTikTokRes = await fetch(`${base}/api/tracker/clips`, {
        method: 'POST',
        headers: creatorHeaders,
        body: JSON.stringify({
          campaignId,
          postUrl: 'https://www.tiktok.com/@MYVAULT/video/7003',
          initialViews: 80000,
          status: 'Approved',
        }),
      });
      assert.equal(ownedTikTokRes.status, 201);
      const ownedTikTokPayload = (await ownedTikTokRes.json()) as {
        clips: Array<{ id: string; views: number; cpmRate: number }>;
      };
      const highValueClipId = ownedTikTokPayload.clips[0].id;

      const ownedYouTuBeRes = await fetch(`${base}/api/tracker/clips`, {
        method: 'POST',
        headers: creatorHeaders,
        body: JSON.stringify({
          campaignId,
          postUrl: 'https://youtu.be/owned888',
          initialViews: 30000,
          status: 'Approved',
        }),
      });
      assert.equal(ownedYouTuBeRes.status, 201);
      const ownedYtPayload = (await ownedYouTuBeRes.json()) as {
        clips: Array<{ id: string }>;
      };
      const smallValueClipId = ownedYtPayload.clips[0].id;

      // 1F: Direct POST /api/clips and GET /api/clips route alignment
      const directClipsRes = await fetch(`${base}/api/clips`, {
        method: 'POST',
        headers: creatorHeaders,
        body: JSON.stringify({
          campaignId,
          postUrl: 'https://www.tiktok.com/@myvault/video/7004',
          initialViews: 15000,
          status: 'Approved',
        }),
      });
      assert.equal(directClipsRes.status, 201);
      const directClipsJson = (await directClipsRes.json()) as {
        clip: { id: string; postUrl: string };
        clips: Array<{ id: string }>;
      };
      assert.ok(directClipsJson.clip?.id);
      assert.ok(Array.isArray(directClipsJson.clips));

      const listClipsRes = await fetch(`${base}/api/clips`, {
        method: 'GET',
        headers: creatorHeaders,
      });
      assert.equal(listClipsRes.status, 200);
      const listClipsJson = (await listClipsRes.json()) as { clips: Array<{ id: string }> };
      assert.ok(Array.isArray(listClipsJson.clips));

      // ================================================================
      // PILLAR 2: AI Payout Receipt Guardrails & Admin Review Queue
      // ================================================================
      // 2A: Reject tampered screenshot
      mockedReceiptAuditResult = {
        ...mockedReceiptAuditResult,
        isValidPayoutReceipt: true,
        paidAmountUsd: 120,
        tamperingDetected: true,
        tamperingReasons: ['Font mismatch tampering detected on payout total'],
      };
      const tamperRes = await fetch(
        `${base}/api/tracker/clips/${highValueClipId}/verify-payout`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${creatorAuth.token}` },
          body: makeReceiptFormData('tampered-receipt-bytes-01'),
        }
      );
      assert.equal(tamperRes.status, 400);
      const tamperJson = (await tamperRes.json()) as { error: string };
      assert.match(tamperJson.error, /tampering/i);
      assert.equal(EMOJI_REGEX.test(tamperJson.error), false);

      // 2B: Reject pre-campaign receipt date (< 2026-01-15)
      mockedReceiptAuditResult = {
        ...mockedReceiptAuditResult,
        tamperingDetected: false,
        tamperingReasons: [],
        receiptDate: '2025-12-01',
        paidAmountUsd: 120,
      };
      const earlyDateRes = await fetch(
        `${base}/api/tracker/clips/${highValueClipId}/verify-payout`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${creatorAuth.token}` },
          body: makeReceiptFormData('early-date-receipt-bytes-02'),
        }
      );
      assert.equal(earlyDateRes.status, 400);
      const earlyDateJson = (await earlyDateRes.json()) as { error: string };
      assert.match(earlyDateJson.error, /earlier than campaign start date/i);

      // 2C: Reject payout exceeding ceiling: Math.max((80000 / 1000) * 2.0 * 1.15, 5) = $184
      mockedReceiptAuditResult = {
        ...mockedReceiptAuditResult,
        receiptDate: '2026-02-10',
        paidAmountUsd: 500,
      };
      const ceilingRes = await fetch(
        `${base}/api/tracker/clips/${highValueClipId}/verify-payout`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${creatorAuth.token}` },
          body: makeReceiptFormData('over-ceiling-receipt-bytes-03'),
        }
      );
      assert.equal(ceilingRes.status, 400);
      const ceilingJson = (await ceilingRes.json()) as { error: string };
      assert.match(ceilingJson.error, /exceeds the campaign payout ceiling/i);

      // 2D: Valid >= $100 receipt ($150 <= $184) -> Pending Admin Review (0 credits granted)
      const creditsBeforeQueue = getDbSnapshot().users.find(
        (u) => u.id === creatorAuth.user.id
      )!.credits;
      mockedReceiptAuditResult = {
        ...mockedReceiptAuditResult,
        receiptDate: '2026-02-10',
        paidAmountUsd: 150,
      };
      const queueRes = await fetch(
        `${base}/api/tracker/clips/${highValueClipId}/verify-payout`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${creatorAuth.token}` },
          body: makeReceiptFormData('valid-high-value-receipt-150'),
        }
      );
      assert.equal(queueRes.status, 200);
      const queueJson = (await queueRes.json()) as {
        pendingReview: boolean;
        status: string;
        pendingVerifiedAmount: number;
      };
      assert.equal(queueJson.pendingReview, true);
      assert.equal(queueJson.status, 'Pending Admin Review');
      assert.equal(queueJson.pendingVerifiedAmount, 150);

      const creditsAfterQueue = getDbSnapshot().users.find(
        (u) => u.id === creatorAuth.user.id
      )!.credits;
      assert.equal(creditsAfterQueue, creditsBeforeQueue);

      // Cannot spoof PATCH status -> 'Paid' while Pending Admin Review
      const spoofPatchRes = await fetch(
        `${base}/api/tracker/clips/${highValueClipId}`,
        {
          method: 'PATCH',
          headers: creatorHeaders,
          body: JSON.stringify({ status: 'Paid' }),
        }
      );
      assert.equal(spoofPatchRes.status, 403);

      // Leaderboard must NOT count pending amount yet
      const lbBeforeRes = await fetch(`${base}/api/leaderboard`, {
        headers: creatorHeaders,
      });
      const lbBefore = (await lbBeforeRes.json()) as {
        leaderboard: Array<{ id: string; verifiedPaidEarnings?: number }>;
      };
      const lbBeforeCreator = lbBefore.leaderboard.find(
        (e) => e.id === creatorAuth.user.id
      );
      assert.equal(lbBeforeCreator?.verifiedPaidEarnings ?? 0, 0);

      // 2E: Admin sees item in GET /api/admin/payout-reviews & concurrent approvals only grant once
      const reviewsListRes = await fetch(`${base}/api/admin/payout-reviews`, {
        headers: adminHeaders,
      });
      assert.equal(reviewsListRes.status, 200);
      const reviewsListJson = (await reviewsListRes.json()) as {
        reviews: Array<{ clipId: string; pendingVerifiedAmount: number }>;
      };
      assert.ok(reviewsListJson.reviews.some((r) => r.clipId === highValueClipId));

      const [approveA, approveB] = await Promise.all([
        fetch(`${base}/api/admin/payout-reviews/${highValueClipId}/decision`, {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ decision: 'approve' }),
        }),
        fetch(`${base}/api/admin/payout-reviews/${highValueClipId}/decision`, {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ decision: 'approve' }),
        }),
      ]);
      const statuses = [approveA.status, approveB.status].sort();
      assert.deepEqual(statuses, [200, 409]);

      const creditsAfterApprove = getDbSnapshot().users.find(
        (u) => u.id === creatorAuth.user.id
      )!.credits;
      assert.equal(creditsAfterApprove, creditsBeforeQueue + 150);

      // Leaderboard now includes $150 verifiedPaidEarnings
      const lbAfterRes = await fetch(`${base}/api/leaderboard`, {
        headers: creatorHeaders,
      });
      const lbAfter = (await lbAfterRes.json()) as {
        leaderboard: Array<{ id: string; verifiedPaidEarnings?: number }>;
      };
      const lbAfterCreator = lbAfter.leaderboard.find(
        (e) => e.id === creatorAuth.user.id
      );
      assert.equal(lbAfterCreator?.verifiedPaidEarnings, 150);

      // 2F: Small receipt (< $100) approves immediately (note: clip views=100,000 * 2.0 = $200 est)
      mockedReceiptAuditResult = {
        ...mockedReceiptAuditResult,
        paidAmountUsd: 45,
        receiptDate: '2026-02-11',
      };
      const smallApproveRes = await fetch(
        `${base}/api/tracker/clips/${smallValueClipId}/verify-payout`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${creatorAuth.token}` },
          body: makeReceiptFormData('valid-small-receipt-45'),
        }
      );
      assert.equal(smallApproveRes.status, 200);
      const smallApproveJson = (await smallApproveRes.json()) as {
        pendingReview: boolean;
        verifiedAmount: number;
        creditsAwarded: number;
      };
      assert.equal(smallApproveJson.pendingReview, false);
      assert.equal(smallApproveJson.verifiedAmount, 45);
      assert.equal(smallApproveJson.creditsAwarded, 45);

      // 2F: Verify payout via base64 JSON payload on POST /api/verify-payout
      mockedReceiptAuditResult = {
        isValidPayoutReceipt: true,
        payoutStatus: 'Completed',
        paidAmountUsd: 35,
        currency: 'USD',
        receiptDate: '2026-02-01',
        modelUsed: 'gemini-2.5-flash',
        recipientHandleOrEmail: 'creator@clipfy.test',
        campaignOrMerchantName: 'ApexHabits UGC',
        tamperingDetected: false,
        tamperingReasons: [],
        confidence: 0.95,
        reason: 'Clean base64 payout confirmation verified.',
      };

      const freshClipRes = await fetch(`${base}/api/clips`, {
        method: 'POST',
        headers: creatorHeaders,
        body: JSON.stringify({
          campaignId,
          postUrl: 'https://www.tiktok.com/@myvault/video/7009',
          initialViews: 20000,
          status: 'Approved',
        }),
      });
      assert.equal(freshClipRes.status, 201);
      const freshClipId = (await freshClipRes.json() as any).clip.id;

      const base64VerifyRes = await fetch(`${base}/api/verify-payout`, {
        method: 'POST',
        headers: creatorHeaders,
        body: JSON.stringify({
          clipId: freshClipId,
          imageDataUrl: `data:image/jpeg;base64,${Buffer.from('unique-receipt-bytes-999').toString('base64')}`,
          fileName: 'receipt-base64.jpg',
        }),
      });
      assert.equal(base64VerifyRes.status, 200);
      const base64VerifyJson = (await base64VerifyRes.json()) as {
        verifiedAmount: number;
        creditsAwarded: number;
      };
      assert.equal(base64VerifyJson.verifiedAmount, 35);
      assert.equal(base64VerifyJson.creditsAwarded, 35);

      // ================================================================
      // PILLAR 3: Atomic Credit Locks & Whop Webhook Replay Protection
      // ================================================================
      // 3A: Concurrent daily bonus claims (only 1 wins)
      const bonusBefore = getDbSnapshot().users.find(
        (u) => u.id === creatorAuth.user.id
      )!.credits;
      const bonusResps = await Promise.all(
        Array.from({ length: 6 }, () =>
          fetch(`${base}/api/credits/daily-bonus`, {
            method: 'POST',
            headers: creatorHeaders,
          })
        )
      );
      const bonusOkCount = bonusResps.filter((r) => r.status === 200).length;
      assert.equal(bonusOkCount, 1);
      const bonusAfter = getDbSnapshot().users.find(
        (u) => u.id === creatorAuth.user.id
      )!.credits;
      assert.equal(bonusAfter, bonusBefore + 5);

      // 3B: Concurrent referral milestone claims (only 1 wins)
      let creditsBeforeRefClaim = 0;
      await mutateDb((db) => {
        const creator = db.users.find((u) => u.id === creatorAuth.user.id);
        assert.ok(creator);
        creator.referredCount = 3;
        delete creator.referralProClaimedAt;
        creditsBeforeRefClaim = creator.credits;
      });
      const refClaimResps = await Promise.all(
        Array.from({ length: 5 }, () =>
          fetch(`${base}/api/user/referrals/claim-pro`, {
            method: 'POST',
            headers: creatorHeaders,
          })
        )
      );
      assert.equal(refClaimResps.filter((r) => r.status === 200).length, 1);
      assert.equal(refClaimResps.filter((r) => r.status === 400).length, 4);
      const creditsAfterRefClaim = getDbSnapshot().users.find(
        (u) => u.id === creatorAuth.user.id
      )!.credits;
      assert.equal(creditsAfterRefClaim, creditsBeforeRefClaim + 500);

      // 3C: Concurrent over-quota Pro SLICE chats never overdraw balance below 0
      await mutateDb((db) => {
        const creator = db.users.find((u) => u.id === creatorAuth.user.id);
        assert.ok(creator);
        creator.planTier = 'pro';
        creator.credits = 2;
        if (creator.creditWallet) creator.creditWallet.balance = 2;
        creator.sliceChatUsageCount = 5;
        creator.sliceChatUsageDate = new Date().toISOString().slice(0, 10);
      });
      const sliceResps = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          fetch(`${base}/api/slice/chat`, {
            method: 'POST',
            headers: creatorHeaders,
            body: JSON.stringify({ message: `Concurrent hook prompt ${i}` }),
          })
        )
      );
      assert.equal(sliceResps.filter((r) => r.status === 200).length, 2);
      assert.equal(sliceResps.filter((r) => r.status === 402).length, 4);
      const balanceAfterSlice = getDbSnapshot().users.find(
        (u) => u.id === creatorAuth.user.id
      )!.credits;
      assert.equal(balanceAfterSlice, 0);

      // 3D: Concurrent /api/campaigns/analyze requests never overdraw balance below 0
      await mutateDb((db) => {
        const creator = db.users.find((u) => u.id === creatorAuth.user.id);
        assert.ok(creator);
        creator.credits = 7;
        if (creator.creditWallet) creator.creditWallet.balance = 7;
      });
      const analyzeResps = await Promise.all([
        fetch(`${base}/api/campaigns/analyze`, {
          method: 'POST',
          headers: creatorHeaders,
          body: JSON.stringify({
            url: 'https://contentrewards.com/c/campaigns/race-alpha',
            forceRefresh: true,
          }),
        }),
        fetch(`${base}/api/campaigns/analyze`, {
          method: 'POST',
          headers: creatorHeaders,
          body: JSON.stringify({
            url: 'https://contentrewards.com/c/campaigns/race-beta',
            forceRefresh: true,
          }),
        }),
      ]);
      const analyzeStatuses = analyzeResps.map((r) => r.status).sort();
      assert.deepEqual(analyzeStatuses, [201, 402]);
      const balanceAfterAnalyze = getDbSnapshot().users.find(
        (u) => u.id === creatorAuth.user.id
      )!.credits;
      assert.equal(balanceAfterAnalyze, 2);

      // 3E: Whop webhook replay deduplication (signed webhook replayed twice -> only 1 credit grant)
      const webhookPayload = JSON.stringify({
        id: 'evt_whop_replay_001',
        type: 'membership.went_valid',
        data: {
          id: 'mem_001',
          user: { email: 'alpha@clipfy.test', username: 'alphawhop' },
          plan: { id: 'plan_pro_monthly', title: 'Clipfy Pro Monthly' },
        },
      });
      const whopSig = crypto
        .createHmac('sha256', whopSecret)
        .update(webhookPayload)
        .digest('hex');

      const creditsBeforeWhop = getDbSnapshot().users.find(
        (u) => u.id === creatorAuth.user.id
      )!.credits;

      const whopFirst = await fetch(`${base}/api/webhooks/whop`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'whop-signature': whopSig,
          'webhook-id': 'evt_whop_replay_001',
        },
        body: webhookPayload,
      });
      assert.equal(whopFirst.status, 200);
      const whopFirstJson = (await whopFirst.json()) as {
        received?: boolean;
        matched?: boolean;
        action?: string;
      };
      assert.equal(whopFirstJson.received, true);
      assert.equal(whopFirstJson.matched, true);
      assert.equal(whopFirstJson.action, 'upgraded');

      const creditsAfterWhop1 = getDbSnapshot().users.find(
        (u) => u.id === creatorAuth.user.id
      )!.credits;
      assert.ok(creditsAfterWhop1 > creditsBeforeWhop);

      // Replay exact same webhook event
      const whopReplay = await fetch(`${base}/api/webhooks/whop`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'whop-signature': whopSig,
          'webhook-id': 'evt_whop_replay_001',
        },
        body: webhookPayload,
      });
      assert.equal(whopReplay.status, 200);
      const whopReplayJson = (await whopReplay.json()) as {
        received: boolean;
        status: string;
      };
      assert.equal(whopReplayJson.received, true);
      assert.equal(whopReplayJson.status, 'already_processed');

      const creditsAfterWhopReplay = getDbSnapshot().users.find(
        (u) => u.id === creatorAuth.user.id
      )!.credits;
      assert.equal(creditsAfterWhopReplay, creditsAfterWhop1);

      // ================================================================
      // PILLAR 4B: Public /b/:id Snapshot XSS Shield
      // ================================================================
      let xssToken = 'xss_test_tok_1';
      await mutateDb((db) => {
        if (!db.sharedSnapshots) db.sharedSnapshots = {};
        db.sharedSnapshots[xssToken] = {
          token: xssToken,
          campaignId: 'cmp_xss',
          campaignSlug: 'xss-camp',
          title: '<script>alert(1)</script>Summer <img src=x onerror=alert(2)>Drop',
          summary: 'Clean<svg onload=alert(3)> summary',
          url: 'javascript:alert(4)',
          brandLogoUrl: 'data:text/html,<script>alert(5)</script>',
          cpmRate: 3.5,
          rulesCount: 2,
          rules: {
            mandatoryHashtags: ['<script>x</script>#clipfy'],
            requiredHandles: ['<img src=x onerror=alert(1)>@brand'],
            requiredPhrases: [{ text: '<script>evil()</script>Say this phrase', source: 'Brief' }],
            requiredBioUrls: [
              { url: 'javascript:alert(6)', source: '<script>s</script>Brief' },
              { url: 'https://safe.example.com/bio', source: 'Brief' },
            ],
            aiBanned: false,
            aiBanReasons: [],
            contentRules: [{ text: '<iframe src="evil"></iframe>Keep vertical 9:16', source: 'Brief' }],
            otherRequirements: [],
            prohibitedContent: [{ text: '<script>z()</script>No watermarks', source: 'Brief' }],
          },
          topVideos: [
            {
              id: 'tv1',
              campaignId: 'cmp_xss',
              platform: 'TikTok',
              authorHandle: '<script>@clip</script>',
              videoUrl: 'javascript:alert(7)',
              title: '<img src=x onerror=alert(8)>Viral Hook',
              caption: 'Caption<script>alert(9)</script>',
              hashtags: ['#ok'],
              views: 50000,
              likes: 1200,
              comments: 20,
              engagementRate: 2.5,
              matchExplanation: '<script>m</script>Clean match',
              publishedAt: '2026-02-01',
              verificationTier: 'full_brief_match',
            },
          ],
          opportunityScore: 92,
          createdAt: '2026-02-01T00:00:00.000Z',
          creatorMasked: '<script>@al</script>al***',
        };
      });

      const pubSnapRes = await fetch(`${base}/api/snapshots/${xssToken}`);
      assert.equal(pubSnapRes.status, 200);
      const { snapshot } = (await pubSnapRes.json()) as {
        snapshot: Record<string, any>;
      };
      const serialized = JSON.stringify(snapshot);
      assert.equal(/<script/i.test(serialized), false);
      assert.equal(/onerror=/i.test(serialized), false);
      assert.equal(/onload=/i.test(serialized), false);
      assert.equal(/javascript:/i.test(serialized), false);
      assert.equal(/<iframe/i.test(serialized), false);
      assert.equal(snapshot.url, '');
      assert.equal(snapshot.brandLogoUrl, undefined);
      assert.deepEqual(snapshot.rules.requiredBioUrls, [
        { url: 'https://safe.example.com/bio', source: 'Brief' },
      ]);

      // Direct buildSharedCampaignSnapshot also sanitizes
      const built = buildSharedCampaignSnapshot({
        campaign: {
          id: 'c_xss',
          userId: 'u1',
          crCampaignId: 'c-xss',
          url: 'https://contentrewards.com/c/campaigns/c-xss',
          title: '<script>bad()</script>Clean Title',
          summary: 'Clean<img src=x onerror=bad()>',
          status: 'done',
          startDate: '2026-01-01',
          startDateIsApprox: false,
          materialsLocked: false,
          diagnostics: [],
          cpmRate: 2,
          maxPayoutPerClip: 100,
          platformStats: [],
          kpis: {
            viewsToBeat5th: 0,
            medianViews: 0,
            bestVideoViews: 0,
            avgEngagement: 0,
          },
          rules: {
            mandatoryHashtags: ['#tag'],
            requiredHandles: [],
            requiredPhrases: [],
            requiredBioUrls: [
              { url: 'vbscript:msgbox(1)', source: 'Brief' },
              { url: 'https://valid.example.com', source: 'Brief' },
            ],
            aiBanned: false,
            aiBanReasons: [],
            contentRules: [{ text: '<svg onload=evil()>Vertical only', source: 'Brief' }],
            otherRequirements: [],
            prohibitedContent: [],
          },
          materials: [
            {
              id: 'm1',
              type: 'Doc',
              label: '<script>m</script>Drive',
              url: 'javascript:alert(1)',
              source: 'Campaign page',
            },
          ],
          videos: [],
          updatedAt: '2026-01-01',
        },
        creatorHandleOrEmail: '<script>a</script>clip@test.com',
      });
      const builtSerialized = JSON.stringify(built);
      assert.equal(/<script/i.test(builtSerialized), false);
      assert.equal(/javascript:/i.test(builtSerialized), false);
      assert.equal(/onerror=/i.test(builtSerialized), false);
      assert.equal(/onload=/i.test(builtSerialized), false);
      assert.deepEqual(built.rules.requiredBioUrls, [
        { url: 'https://valid.example.com/', source: 'Brief' },
      ]);
    } finally {
      server.close();
      configureCampaignRouteDepsForTest(null);
    }
  } finally {
    if (prevWebhookSecret === undefined) {
      delete process.env.WHOP_WEBHOOK_SECRET;
    } else {
      process.env.WHOP_WEBHOOK_SECRET = prevWebhookSecret;
    }
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
