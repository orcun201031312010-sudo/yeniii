import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { assertSafeExternalUrl, SsrfValidationError } from './security/ssrf';
import {
  authRateLimiter,
  clearRateLimitBuckets,
  folderAndClipRateLimiter,
  freshAnalyzeRateLimiterController,
  sliceChatRateLimiter,
} from './middleware/rateLimit';

const EMOJI_REGEX =
  /([\u2700-\u27BF]|[\uE000-\uF8FF]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|[\u2011-\u26FF]|\uD83E[\uDD10-\uDDFF])/;

test('SSRF strict domain allowlist validates verified HTTPS hosts and blocks internal/unapproved targets', () => {
  const allowedExamples = [
    'https://contentrewards.com/c/campaigns/123',
    'https://www.contentrewards.com/c/campaigns/123',
    'https://drive.google.com/drive/folders/abc123',
    'https://dropbox.com/sh/abc123',
    'https://www.dropbox.com/scl/fo/abc123',
    'https://mega.nz/folder/abc123',
    'https://youtube.com/watch?v=xyz',
    'https://www.youtube.com/watch?v=xyz',
    'https://youtu.be/xyz',
    'https://tiktok.com/@clipfy',
    'https://www.tiktok.com/@clipfy/video/123',
    'https://instagram.com/reel/abc',
    'https://www.instagram.com/reel/abc',
  ];

  for (const url of allowedExamples) {
    assert.doesNotThrow(() => assertSafeExternalUrl(url), `Expected allowed URL: ${url}`);
  }

  const blockedExamples = [
    'http://contentrewards.com/c/campaigns/123',
    'http://127.0.0.1/admin',
    'https://127.0.0.1/admin',
    'http://localhost:3000/api',
    'https://localhost/api',
    'https://10.0.0.5/internal',
    'https://192.168.1.10/router',
    'https://169.254.169.254/latest/meta-data',
    'https://2130706433/numeric-ip',
    'https://docs.google.com/document/d/123',
    'https://sub.youtube.com/watch?v=123',
    'https://evil-phishing-site.com/steal',
    'not-a-url',
  ];

  for (const url of blockedExamples) {
    assert.throws(
      () => assertSafeExternalUrl(url),
      SsrfValidationError,
      `Expected blocked URL: ${url}`
    );
  }
});

test('Sliding window rate limiters enforce per-IP & per-user quotas (10 auth, 6 fresh analyze, 10 folder/clip, 20 SLICE)', () => {
  clearRateLimitBuckets();

  const makeMockRes = () => ({
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: null as any,
    setHeader(k: string, v: string) {
      this.headers[k] = v;
    },
    set(k: string, v: string) {
      this.setHeader(k, v);
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
  });

  // 1. Auth limiter (10/min per IP)
  const reqAuth: any = { ip: '10.20.30.40', headers: {} };
  let nextAuth = 0;
  for (let i = 0; i < 10; i++) {
    const res = makeMockRes();
    authRateLimiter(reqAuth, res as any, () => {
      nextAuth++;
    });
    assert.equal(res.statusCode, 200);
  }
  assert.equal(nextAuth, 10);
  const resAuth11 = makeMockRes();
  authRateLimiter(reqAuth, resAuth11 as any, () => {
    nextAuth++;
  });
  assert.equal(resAuth11.statusCode, 429);
  assert.equal(resAuth11.body.ok, false);
  assert.equal(EMOJI_REGEX.test(resAuth11.body.error), false);

  // 2. Fresh campaign analyses (max 6/min across both IP and user)
  clearRateLimitBuckets();
  for (let i = 0; i < 6; i++) {
    const req: any = { ip: `203.0.113.${i + 1}`, headers: {}, user: { id: 'usr_rl_1' } };
    const res = makeMockRes();
    const ok = freshAnalyzeRateLimiterController.checkAndConsume(req, res as any);
    assert.equal(ok, true);
  }
  // Same user from a DIFFERENT IP on 7th request must STILL be blocked!
  const reqDiffIp: any = { ip: '198.51.100.77', headers: {}, user: { id: 'usr_rl_1' } };
  const resAnalyzeBlocked = makeMockRes();
  const ok7 = freshAnalyzeRateLimiterController.checkAndConsume(reqDiffIp, resAnalyzeBlocked as any);
  assert.equal(ok7, false);
  assert.equal(resAnalyzeBlocked.statusCode, 429);
  assert.equal(resAnalyzeBlocked.body.ok, false);
  assert.ok(Number(resAnalyzeBlocked.headers['Retry-After']) > 0);
  assert.equal(EMOJI_REGEX.test(resAnalyzeBlocked.body.error), false);

  // 3. Folder / clip checks (max 10/min per user/IP)
  clearRateLimitBuckets();
  for (let i = 0; i < 10; i++) {
    const req: any = { ip: '198.51.100.5', headers: {}, user: { id: 'usr_folder_1' } };
    const res = makeMockRes();
    folderAndClipRateLimiter(req, res as any, () => {});
    assert.equal(res.statusCode, 200);
  }
  const resFolder11 = makeMockRes();
  folderAndClipRateLimiter(
    { ip: '198.51.100.5', headers: {}, user: { id: 'usr_folder_1' } } as any,
    resFolder11 as any,
    () => {}
  );
  assert.equal(resFolder11.statusCode, 429);

  // 4. SLICE messages (max 20/min)
  clearRateLimitBuckets();
  for (let i = 0; i < 20; i++) {
    const req: any = { ip: '198.51.100.8', headers: {}, user: { id: 'usr_slice_1' } };
    const res = makeMockRes();
    sliceChatRateLimiter(req, res as any, () => {});
    assert.equal(res.statusCode, 200);
  }
  const resSlice21 = makeMockRes();
  sliceChatRateLimiter(
    { ip: '198.51.100.8', headers: {}, user: { id: 'usr_slice_1' } } as any,
    resSlice21 as any,
    () => {}
  );
  assert.equal(resSlice21.statusCode, 429);
  clearRateLimitBuckets();
});

test('End-to-end backend hardening: Admin guard, SSRF routes, scan deduplication, atomic CREDIT_REFUND rollback (failure & timeout), and Cookie Health Studio Inbox alerts', async () => {
  const originalCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-sec-test-'));

  try {
    process.chdir(tmpDir);
    fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, 'data', 'clipfy-db.json'),
      JSON.stringify({ users: [], campaigns: [], remixJobs: [], activities: [] }, null, 2),
      'utf8'
    );

    const { CREDIT_ACTION_COSTS, getDbSnapshot, mutateDb } = await import('./db');
    const { authRouter, userRouter } = await import('./routes/authAndSettings');
    const {
      campaignsRouter,
      clearInFlightCampaignScans,
      configureCampaignRouteDepsForTest,
    } = await import('./routes/campaignsAndCopilot');
    const {
      adminRouter,
      configureCookieHealthTesterForTest,
    } = await import('./routes/remixAndAdmin');
    const { folderInspectorRouter } = await import('./routes/folderInspector');
    const { timestampsRouter } = await import('./routes/timestamps');
    const { createTrackerRouter } = await import('./routes/tracker');
    const { createSliceRouter } = await import('./routes/sliceChat');

    clearRateLimitBuckets();
    clearInFlightCampaignScans();

    let trackerMode: 'fail' | 'timeout' = 'fail';
    const customTrackerRouter = createTrackerRouter({
      batchSyncFn: async () => {
        if (trackerMode === 'timeout') {
          await new Promise((r) => setTimeout(r, 120));
        }
        throw new Error('Apify upstream error');
      },
      timeoutMs: 30,
    });

    let sliceMode: 'fail' | 'timeout' = 'fail';
    const customSliceRouter = createSliceRouter({
      generateReplyFn: async () => {
        if (sliceMode === 'timeout') {
          await new Promise((r) => setTimeout(r, 120));
        }
        throw new Error('Gemini SLICE failure');
      },
      timeoutMs: 30,
    });

    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api/auth', authRouter);
    app.use('/api/user', userRouter);
    app.use('/api/admin', adminRouter);
    app.use('/api/campaigns', campaignsRouter);
    app.post('/api/analyze', (req, res, next) => {
      req.url = '/analyze';
      campaignsRouter(req, res, next);
    });
    app.use('/api/inspect-folder', folderInspectorRouter);
    app.use('/api/youtube-timestamps', timestampsRouter);
    app.use('/api/tracker', customTrackerRouter);
    app.post('/api/track-clip', (req, res, next) => {
      req.url = '/clips';
      customTrackerRouter(req, res, next);
    });
    app.use('/api/slice', customSliceRouter);
    app.post('/api/slice-chat', (req, res, next) => {
      req.url = '/chat';
      customSliceRouter(req, res, next);
    });

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      // Register admin (first user) & creator (second user)
      const adminReg = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Admin Lead',
          email: 'admin-sec@clipfy.test',
          password: 'Password123!',
        }),
      });
      const adminAuth = (await adminReg.json()) as { token: string; user: { id: string } };

      const creatorReg = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Creator Member',
          email: 'creator-sec@clipfy.test',
          password: 'Password123!',
        }),
      });
      const creatorAuth = (await creatorReg.json()) as {
        token: string;
        user: { id: string; credits: number };
      };

      // Promote creator plan & top up credits for refund tests
      await mutateDb((db) => {
        const u = db.users.find((x) => x.id === creatorAuth.user.id)!;
        u.credits = 100;
        u.planTier = 'pro';
        if (u.creditWallet) u.creditWallet.balance = 100;
        // Disable cooldown so tests don't pause 15s between calls
        db.systemConfig.researchCooldownSeconds = 0;
      });

      // --- 1. Admin Auth Guard (/api/admin/*) ---
      const unauthAdminRes = await fetch(`${base}/api/admin/cookie-health`);
      assert.equal(unauthAdminRes.status, 401);

      const nonAdminUsersRes = await fetch(`${base}/api/admin/users`, {
        headers: { Authorization: `Bearer ${creatorAuth.token}` },
      });
      assert.equal(nonAdminUsersRes.status, 403);
      const nonAdminBody = (await nonAdminUsersRes.json()) as { error: string };
      assert.equal(nonAdminBody.error, 'Admin privileges required');

      const nonAdminCookieRes = await fetch(`${base}/api/admin/cookie-health`, {
        headers: { Authorization: `Bearer ${creatorAuth.token}` },
      });
      assert.equal(nonAdminCookieRes.status, 403);
      assert.equal(
        ((await nonAdminCookieRes.json()) as { error: string }).error,
        'Admin privileges required'
      );

      // Suspended admin must also be rejected cleanly
      const secondAdminReg = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Second Admin',
          email: 'admin2-sec@clipfy.test',
          password: 'Password123!',
        }),
      });
      const secondAdminAuth = (await secondAdminReg.json()) as {
        token: string;
        user: { id: string };
      };
      await mutateDb((db) => {
        const a2 = db.users.find((x) => x.id === secondAdminAuth.user.id)!;
        a2.is_admin = true;
        a2.role = 'admin';
        a2.suspended = true;
      });
      const suspendedAdminRes = await fetch(`${base}/api/admin/cookie-health`, {
        headers: { Authorization: `Bearer ${secondAdminAuth.token}` },
      });
      assert.equal(suspendedAdminRes.status, 403);

      // --- 2. Strict SSRF validation on all 4 endpoints ---
      const ssrfAnalyze = await fetch(`${base}/api/analyze`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creatorAuth.token}`,
        },
        body: JSON.stringify({ url: 'http://127.0.0.1:8080/internal' }),
      });
      assert.equal(ssrfAnalyze.status, 400);

      const ssrfFolder = await fetch(`${base}/api/inspect-folder`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creatorAuth.token}`,
        },
        body: JSON.stringify({ folderUrl: 'https://169.254.169.254/latest/meta-data' }),
      });
      assert.equal(ssrfFolder.status, 400);

      const ssrfTimestamps = await fetch(`${base}/api/youtube-timestamps`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creatorAuth.token}`,
        },
        body: JSON.stringify({ youtubeUrl: 'https://evil-domain.example/watch?v=1' }),
      });
      assert.equal(ssrfTimestamps.status, 400);

      const ssrfTrackClip = await fetch(`${base}/api/track-clip`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creatorAuth.token}`,
        },
        body: JSON.stringify({
          campaignTitle: 'Test',
          postUrl: 'http://localhost:3000/secret',
        }),
      });
      assert.equal(ssrfTrackClip.status, 400);

      // --- 3. Concurrent Scan Deduplication Lock (Analyze double-click) ---
      let pipelineExecutions = 0;
      configureCampaignRouteDepsForTest({
        executePipelineFn: async (params) => {
          pipelineExecutions++;
          await new Promise((r) => setTimeout(r, 45));
          const now = new Date().toISOString();
          const fakeCamp = {
            id: params.campaignId,
            userId: params.userId,
            crCampaignId: 'dedup-brief',
            campaignSlug: 'dedup-brief',
            url: params.rawUrl,
            title: 'Dedup Campaign',
            summary: 'Test campaign brief summary for deduplication check.',
            status: 'done' as const,
            startDateIsApprox: false,
            materialsLocked: false,
            cookieBlocked: false,
            diagnostics: [],
            rules: {
              aiBanned: false,
              aiBanReasons: [],
              mandatoryHashtags: ['#dedup'],
              requiredPhrases: [],
              requiredHandles: [],
              requiredBioUrls: [],
              contentRules: [],
              prohibitedContent: [],
              otherRequirements: [],
            },
            allowedPlatforms: ['tiktok' as const],
            materials: [],
            platformStats: [],
            videos: [],
            topVideos: [],
            kpis: { viewsToBeat5th: 0, medianViews: 0, bestVideoViews: 0, avgEngagement: 0 },
            cachedAt: now,
            servedFromCache: false,
            updatedAt: now,
          };
          await mutateDb((db) => {
            db.campaigns.unshift(fakeCamp);
          });
          return fakeCamp;
        },
        pipelineTimeoutMs: 5000,
      });

      clearRateLimitBuckets();
      const [dupRes1, dupRes2] = await Promise.all([
        fetch(`${base}/api/analyze`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${creatorAuth.token}`,
          },
          body: JSON.stringify({ url: 'https://contentrewards.com/c/campaigns/dedup-brief/' }),
        }),
        fetch(`${base}/api/analyze`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${creatorAuth.token}`,
          },
          body: JSON.stringify({ url: 'https://www.contentrewards.com/c/campaigns/dedup-brief' }),
        }),
      ]);

      assert.equal(dupRes1.status, 201);
      assert.equal(dupRes2.status, 201);
      const dupBody1 = (await dupRes1.json()) as { creditsCharged: number; deduplicated?: boolean; campaign: { id: string } };
      const dupBody2 = (await dupRes2.json()) as { creditsCharged: number; deduplicated?: boolean };
      assert.equal(pipelineExecutions, 1, 'Double-click Analyze must execute upstream pipeline once');
      assert.equal(dupBody1.creditsCharged + dupBody2.creditsCharged, CREDIT_ACTION_COSTS.live_analyze, 'Credits charged once for deduplicated scan');
      assert.ok(dupBody1.deduplicated || dupBody2.deduplicated);

      // --- 4. Atomic Credit Deduction + Automatic CREDIT_REFUND Rollback ---
      // 4a. Live Campaign Scrape timeout -> auto refund + CREDIT_REFUND ledger entry
      configureCampaignRouteDepsForTest({
        executePipelineFn: async () => {
          await new Promise((r) => setTimeout(r, 120));
          throw new Error('Should time out first');
        },
        pipelineTimeoutMs: 25,
      });
      const balBeforeScrapeFail = getDbSnapshot().users.find(
        (u) => u.id === creatorAuth.user.id
      )!.credits;
      const failedAnalyzeRes = await fetch(`${base}/api/analyze`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creatorAuth.token}`,
        },
        body: JSON.stringify({ url: 'https://contentrewards.com/c/campaigns/timeout-brief' }),
      });
      assert.equal(failedAnalyzeRes.status, 400);
      assert.equal(
        getDbSnapshot().users.find((u) => u.id === creatorAuth.user.id)!.credits,
        balBeforeScrapeFail
      );

      // 4b. AI Hook Studio failure -> auto refund
      configureCampaignRouteDepsForTest({
        hookStudioFn: async () => {
          throw new Error('Gemini Hook Studio 503');
        },
        rejectionShieldFn: async () => {
          await new Promise((r) => setTimeout(r, 120));
          throw new Error('Should time out first');
        },
        aiTimeoutMs: 25,
      });
      const failedHookRes = await fetch(
        `${base}/api/campaigns/${dupBody1.campaign.id}/hook-studio`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${creatorAuth.token}`,
          },
          body: JSON.stringify({ forceRefresh: true }),
        }
      );
      assert.equal(failedHookRes.status, 502);
      assert.equal(
        getDbSnapshot().users.find((u) => u.id === creatorAuth.user.id)!.credits,
        balBeforeScrapeFail
      );

      // 4c. Rejection Shield timeout -> auto refund
      const failedShieldRes = await fetch(
        `${base}/api/campaigns/${dupBody1.campaign.id}/rejection-shield`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${creatorAuth.token}`,
          },
          body: JSON.stringify({ draftCaption: 'Testing compliance timeout refund' }),
        }
      );
      assert.equal(failedShieldRes.status, 502);
      assert.equal(
        getDbSnapshot().users.find((u) => u.id === creatorAuth.user.id)!.credits,
        balBeforeScrapeFail
      );

      // 4d. My Clips Sync failure/timeout -> auto refund
      await mutateDb((db) => {
        db.publishedClips.push({
          id: 'clip_refund_test',
          userId: creatorAuth.user.id,
          campaignId: dupBody1.campaign.id,
          campaignTitle: 'Dedup Campaign',
          platform: 'tiktok',
          postUrl: 'https://www.tiktok.com/@creator/video/123456',
          views: 1000,
          likes: 50,
          estimatedEarnings: 2,
          cpmRate: 2,
          maxPayoutPerClip: 100,
          lastSyncedAt: new Date().toISOString(),
          status: 'Posted',
          createdAt: new Date().toISOString(),
        });
      });
      trackerMode = 'timeout';
      const failedSyncRes = await fetch(`${base}/api/tracker/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creatorAuth.token}`,
        },
      });
      assert.equal(failedSyncRes.status, 502);
      assert.equal(
        getDbSnapshot().users.find((u) => u.id === creatorAuth.user.id)!.credits,
        balBeforeScrapeFail
      );

      // 4e. SLICE Chat failure (beyond 5 free daily Pro messages -> credit charge) -> auto refund
      await mutateDb((db) => {
        const u = db.users.find((x) => x.id === creatorAuth.user.id)!;
        u.sliceChatUsageDate = new Date().toISOString().slice(0, 10);
        u.sliceChatUsageCount = 5;
      });
      sliceMode = 'timeout';
      const failedSliceRes = await fetch(`${base}/api/slice-chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creatorAuth.token}`,
        },
        body: JSON.stringify({
          message: 'Audit this strategy deeply',
          mode: 'high_thinking',
        }),
      });
      assert.equal(failedSliceRes.status, 502);
      assert.equal(
        getDbSnapshot().users.find((u) => u.id === creatorAuth.user.id)!.credits,
        balBeforeScrapeFail
      );

      const postRefundSnap = getDbSnapshot();
      const refundEntries = (postRefundSnap.creditLedger || []).filter(
        (e) => e.userId === creatorAuth.user.id && e.type === 'CREDIT_REFUND'
      );
      assert.equal(refundEntries.length, 5, 'All 5 failed/timed-out actions must log CREDIT_REFUND');
      const refundActivities = (postRefundSnap.activities || []).filter(
        (a) => a.userId === creatorAuth.user.id && a.type === 'credit_refund'
      );
      assert.equal(refundActivities.length, 5);
      for (const entry of refundEntries) {
        assert.equal(EMOJI_REGEX.test(entry.reason), false);
      }

      // --- 5. Cookie Health Monitor & Passive Auth-Wall Alert -> Admin Studio Inbox ---
      configureCookieHealthTesterForTest(async () => ({
        status: 'expiring_blocked',
        httpStatus: 401,
        message: 'Content Rewards session cookie expired (HTTP 401 login gate).',
        checkedAt: new Date().toISOString(),
        source: 'admin_override',
      }));

      const cookieHealthRes = await fetch(`${base}/api/admin/cookie-health?live=true`, {
        headers: { Authorization: `Bearer ${adminAuth.token}` },
      });
      assert.equal(cookieHealthRes.status, 200);
      const cookieHealthJson = (await cookieHealthRes.json()) as {
        ok: boolean;
        healthy: boolean;
        botStatus: string;
        cookieAuthAlert: { statusCode: number; message: string } | null;
      };
      assert.equal(cookieHealthJson.ok, true);
      assert.equal(cookieHealthJson.healthy, false);
      assert.equal(cookieHealthJson.cookieAuthAlert?.statusCode, 401);
      assert.equal(EMOJI_REGEX.test(cookieHealthJson.cookieAuthAlert?.message || ''), false);

      const adminNotifRes = await fetch(`${base}/api/user/notifications`, {
        headers: { Authorization: `Bearer ${adminAuth.token}` },
      });
      assert.equal(adminNotifRes.status, 200);
      const adminNotifJson = (await adminNotifRes.json()) as {
        notifications: Array<{ type: string; title: string; message: string }>;
      };
      const cookieAlerts = adminNotifJson.notifications.filter(
        (n) => n.type === 'cookie_health_alert'
      );
      assert.ok(cookieAlerts.length >= 1, 'Cookie Health Alert must be pushed to Admin Studio Inbox');
      assert.ok(cookieAlerts[0].title.includes('Cookie Health Alert'));
      assert.equal(EMOJI_REGEX.test(cookieAlerts[0].title + cookieAlerts[0].message), false);

      // Creator must NOT receive admin cookie health alerts
      const creatorNotifRes = await fetch(`${base}/api/user/notifications`, {
        headers: { Authorization: `Bearer ${creatorAuth.token}` },
      });
      const creatorNotifJson = (await creatorNotifRes.json()) as {
        notifications: Array<{ type: string }>;
      };
      assert.equal(
        creatorNotifJson.notifications.some((n) => n.type === 'cookie_health_alert'),
        false
      );
    } finally {
      configureCampaignRouteDepsForTest(null);
      configureCookieHealthTesterForTest(null);
      clearInFlightCampaignScans();
      clearRateLimitBuckets();
      server.close();
    }
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
