import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

test('Clipfy SaaS upgrade: tracker PATCH, campaign pin/delete, workspace-meta, featured campaigns, announcement, and user suspend/tier/reset', async () => {
  const originalCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-upgrade-test-'));

  try {
    process.chdir(tmpDir);
    fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });

    const { mutateDb } = await import('./db');
    const { authRouter } = await import('./routes/authAndSettings');
    const { campaignsRouter } = await import('./routes/campaignsAndCopilot');
    const { adminRouter } = await import('./routes/remixAndAdmin');
    const { trackerRouter } = await import('./routes/tracker');

    const app = express();
    app.use(express.json({ limit: '2mb' }));
    app.use('/api/auth', authRouter);
    app.use('/api/campaigns', campaignsRouter);
    app.use('/api/admin', adminRouter);
    app.use('/api/tracker', trackerRouter);

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      // 1. Register admin + creator
      const adminReg = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Admin Owner',
          email: 'admin-up@clipfy.test',
          password: 'password123',
        }),
      });
      assert.equal(adminReg.status, 201);
      const adminAuth = (await adminReg.json()) as {
        token: string;
        user: { id: string; is_admin: boolean };
      };
      assert.equal(adminAuth.user.is_admin, true);

      const userReg = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Clipper Pro',
          email: 'clipper@clipfy.test',
          password: 'password123',
        }),
      });
      assert.equal(userReg.status, 201);
      const userAuth = (await userReg.json()) as {
        token: string;
        user: { id: string; planTier?: string; suspended?: boolean };
      };
      assert.equal(userAuth.user.planTier, 'free');
      assert.equal(userAuth.user.suspended, false);

      // Seed 2 campaigns + Account Vault handle for creator
      mutateDb((draft) => {
        const u = draft.users.find((item) => item.id === userAuth.user.id);
        if (u) {
          u.accountVault = ['@clipper'];
        }
        draft.campaigns.push(
          {
            id: 'cmp_up_1',
            userId: userAuth.user.id,
            crCampaignId: 'slug-one',
            url: 'https://contentrewards.com/c/campaigns/slug-one',
            title: 'Campaign Alpha',
            summary: 'Alpha summary',
            status: 'done',
            startDate: '2026-01-01',
            startDateIsApprox: false,
            materialsLocked: false,
            diagnostics: [],
            rules: {
              aiBanned: false,
              aiBanReasons: [],
              mandatoryHashtags: ['#alpha'],
              requiredPhrases: [],
              requiredBioUrls: [],
              contentRules: [],
              prohibitedContent: [],
              otherRequirements: [],
            },
            materials: [],
            platformStats: [],
            videos: [],
            kpis: { viewsToBeat5th: 0, medianViews: 0, bestVideoViews: 0, avgEngagement: 0 },
            cpmRate: 2.0,
            maxPayoutPerClip: 50,
            budgetRemaining: 2000,
            budgetRemainingPercent: 75,
            updatedAt: '2026-02-01T00:00:00.000Z',
          },
          {
            id: 'cmp_up_2',
            userId: userAuth.user.id,
            crCampaignId: 'slug-two',
            url: 'https://contentrewards.com/c/campaigns/slug-two',
            title: 'Campaign Beta',
            summary: 'Beta summary',
            status: 'done',
            startDate: '2026-01-01',
            startDateIsApprox: false,
            materialsLocked: false,
            diagnostics: [],
            rules: {
              aiBanned: false,
              aiBanReasons: [],
              mandatoryHashtags: ['#beta'],
              requiredPhrases: [],
              requiredBioUrls: [],
              contentRules: [],
              prohibitedContent: [],
              otherRequirements: [],
            },
            materials: [],
            platformStats: [],
            videos: [],
            kpis: { viewsToBeat5th: 0, medianViews: 0, bestVideoViews: 0, avgEngagement: 0 },
            cpmRate: 1.0,
            maxPayoutPerClip: 100,
            budgetRemaining: 1000,
            budgetRemainingPercent: 50,
            updatedAt: '2026-02-05T00:00:00.000Z',
          }
        );
      });

      // 2. Pin Campaign Alpha and verify pinned-first sort on GET /api/campaigns
      const pinRes = await fetch(`${base}/api/campaigns/cmp_up_1/pin`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userAuth.token}`,
        },
        body: JSON.stringify({ isPinned: true }),
      });
      assert.equal(pinRes.status, 200);
      const pinJson = (await pinRes.json()) as { campaign: { isPinned?: boolean } };
      assert.equal(pinJson.campaign.isPinned, true);

      const listCampRes = await fetch(`${base}/api/campaigns`, {
        headers: { Authorization: `Bearer ${userAuth.token}` },
      });
      assert.equal(listCampRes.status, 200);
      const listCampJson = (await listCampRes.json()) as { campaigns: { id: string }[] };
      assert.equal(listCampJson.campaigns[0].id, 'cmp_up_1');

      // Delete Campaign Beta
      const delCampRes = await fetch(`${base}/api/campaigns/cmp_up_2`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${userAuth.token}` },
      });
      assert.equal(delCampRes.status, 200);

      // 3. Tracker clip create + PATCH views & status (recalculates payout capped at $50)
      const createClipRes = await fetch(`${base}/api/tracker/clips`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userAuth.token}`,
        },
        body: JSON.stringify({
          campaignId: 'cmp_up_1',
          postUrl: 'https://www.tiktok.com/@clipper/video/777111222',
          initialViews: 10_000,
          status: 'Posted',
        }),
      });
      assert.equal(createClipRes.status, 201);
      const createdTracker = (await createClipRes.json()) as {
        clips: { id: string; estimatedEarnings: number; status: string }[];
      };
      assert.equal(createdTracker.clips.length, 1);
      assert.equal(createdTracker.clips[0].estimatedEarnings, 20);
      assert.equal(createdTracker.clips[0].status, 'Posted');

      const clipId = createdTracker.clips[0].id;
      const patchClipRes = await fetch(`${base}/api/tracker/clips/${clipId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userAuth.token}`,
        },
        body: JSON.stringify({
          views: 40_000, // 40 * $2 = $80, capped at maxPayoutPerClip = $50
          status: 'Submitted',
        }),
      });
      assert.equal(patchClipRes.status, 200);
      const patchedTracker = (await patchClipRes.json()) as {
        clips: { estimatedEarnings: number; status: string; views: number }[];
        totalEstimatedEarnings: number;
      };
      assert.equal(patchedTracker.clips[0].views, 40_000);
      assert.equal(patchedTracker.clips[0].status, 'Submitted');
      assert.equal(patchedTracker.clips[0].estimatedEarnings, 50);
      assert.equal(patchedTracker.totalEstimatedEarnings, 50);

      // Verify monthly goal endpoint + 3-stage payout pipeline (Pending Review -> Approved -> Paid)
      const { clipperDnaRouter } = await import('./routes/channels');
      app.use('/api/clipper-dna', clipperDnaRouter);

      const goalRes = await fetch(`${base}/api/tracker/goal`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userAuth.token}`,
        },
        body: JSON.stringify({ monthlyGoalUsd: 200 }),
      });
      assert.equal(goalRes.status, 200);
      const goalJson = (await goalRes.json()) as {
        monthlyGoalUsd: number;
        verifiedPaidTotal: number;
        approvedPendingTotal: number;
        progressPercent: number;
      };
      assert.equal(goalJson.monthlyGoalUsd, 200);
      assert.equal(goalJson.verifiedPaidTotal, 0);
      assert.equal(goalJson.approvedPendingTotal, 50);
      assert.equal(goalJson.progressPercent, 0);

      const paidStageRes = await fetch(`${base}/api/tracker/clips/${clipId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userAuth.token}`,
        },
        body: JSON.stringify({ status: 'Paid' }),
      });
      assert.equal(paidStageRes.status, 200);
      const paidTracker = (await paidStageRes.json()) as {
        verifiedPaidTotal: number;
        approvedPendingTotal: number;
        progressPercent: number;
        platformBreakdown: Array<{ platform: string; earnings: number; sharePercent: number }>;
      };
      assert.equal(paidTracker.verifiedPaidTotal, 50);
      assert.equal(paidTracker.approvedPendingTotal, 0);
      assert.equal(paidTracker.progressPercent, 25);
      const ttSlice = paidTracker.platformBreakdown.find((p) => p.platform === 'tiktok');
      assert.equal(ttSlice?.earnings, 50);
      assert.equal(ttSlice?.sharePercent, 100);

      const dnaMissingSignalsRes = await fetch(`${base}/api/clipper-dna`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminAuth.token}` },
      });
      assert.equal(dnaMissingSignalsRes.status, 400);

      // 4. Admin Featured Campaigns + Global Announcement + workspace-meta
      const featAddRes = await fetch(`${base}/api/admin/featured`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminAuth.token}`,
        },
        body: JSON.stringify({
          title: 'ForgeGUI Showcase',
          url: 'https://contentrewards.com/c/campaigns/forgegui',
          cpmBadge: '$1.50 CPM',
          tag: 'Hot',
        }),
      });
      assert.equal(featAddRes.status, 201);
      const featAddJson = (await featAddRes.json()) as {
        featuredCampaigns: { id: string; title: string }[];
      };
      assert.equal(featAddJson.featuredCampaigns.length, 1);
      const featId = featAddJson.featuredCampaigns[0].id;

      const annRes = await fetch(`${base}/api/admin/announcement`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminAuth.token}`,
        },
        body: JSON.stringify({ message: 'Weekend $2.00 CPM Boost Live!' }),
      });
      assert.equal(annRes.status, 200);

      const metaRes = await fetch(`${base}/api/campaigns/workspace-meta`, {
        headers: { Authorization: `Bearer ${userAuth.token}` },
      });
      assert.equal(metaRes.status, 200);
      const metaJson = (await metaRes.json()) as {
        featuredCampaigns: { title: string }[];
        announcement: { message: string } | null;
      };
      assert.equal(metaJson.featuredCampaigns[0].title, 'ForgeGUI Showcase');
      assert.equal(metaJson.announcement?.message, 'Weekend $2.00 CPM Boost Live!');

      const featDelRes = await fetch(`${base}/api/admin/featured/${featId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminAuth.token}` },
      });
      assert.equal(featDelRes.status, 200);

      // 5. Admin Manage User: Upgrade Free -> Pro, Reset Usage, Suspend & Enforce 403
      mutateDb((draft) => {
        const u = draft.users.find((item) => item.id === userAuth.user.id);
        if (u) u.campaignsAnalyzedCount = 7;
      });

      const upgradeRes = await fetch(
        `${base}/api/admin/users/${userAuth.user.id}/manage`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminAuth.token}`,
          },
          body: JSON.stringify({ planTier: 'pro', resetUsage: true }),
        }
      );
      assert.equal(upgradeRes.status, 200);
      const upgradeJson = (await upgradeRes.json()) as {
        user: { planTier?: string; campaignsAnalyzedCount?: number };
      };
      assert.equal(upgradeJson.user.planTier, 'pro');
      assert.equal(upgradeJson.user.campaignsAnalyzedCount, 0);

      const suspendRes = await fetch(
        `${base}/api/admin/users/${userAuth.user.id}/manage`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminAuth.token}`,
          },
          body: JSON.stringify({ suspended: true }),
        }
      );
      assert.equal(suspendRes.status, 200);

      // Suspended user blocked from Bearer endpoints & login with HTTP 403
      const blockedMeRes = await fetch(`${base}/api/auth/me`, {
        headers: { Authorization: `Bearer ${userAuth.token}` },
      });
      assert.equal(blockedMeRes.status, 403);

      const blockedLoginRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'clipper@clipfy.test',
          password: 'password123',
        }),
      });
      assert.equal(blockedLoginRes.status, 403);

      // Reactivate user and verify login works again
      const reactivateRes = await fetch(
        `${base}/api/admin/users/${userAuth.user.id}/manage`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminAuth.token}`,
          },
          body: JSON.stringify({ suspended: false }),
        }
      );
      assert.equal(reactivateRes.status, 200);

      const okLoginRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'clipper@clipfy.test',
          password: 'password123',
        }),
      });
      assert.equal(okLoginRes.status, 200);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
