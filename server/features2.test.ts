import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  validateYouTubeUrl,
  extractChaptersFromDescription,
  parseTimedtextXmlToLines,
  parseJson3CaptionsToLines,
} from './services/youtubeTimestamps';
import {
  buildWhopCheckoutRedirectUrl,
  verifyWhopSignature,
} from './routes/billing';

test('YouTube Timestamp Finder: strict SSRF URL validation and caption/chapter parsers', () => {
  const valid1 = validateYouTubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s');
  assert.equal(valid1.videoId, 'dQw4w9WgXcQ');
  assert.equal(valid1.canonicalUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');

  const valid2 = validateYouTubeUrl('https://youtu.be/abc123XYZ_9');
  assert.equal(valid2.videoId, 'abc123XYZ_9');

  assert.throws(() => validateYouTubeUrl('https://evil.example.com/watch?v=dQw4w9WgXcQ'));
  assert.throws(() => validateYouTubeUrl('http://127.0.0.1:3000/watch?v=dQw4w9WgXcQ'));
  assert.throws(() => validateYouTubeUrl('file:///etc/passwd'));

  const chapters = extractChaptersFromDescription(
    'Intro note\n0:00 Warmup\n14:22 Heated Debate\n1:02:10 Final Twist'
  );
  assert.ok(chapters.includes('14:22 Heated Debate'));
  assert.ok(chapters.includes('1:02:10 Final Twist'));
  assert.ok(!chapters.includes('Intro note'));

  const xmlLines = parseTimedtextXmlToLines(
    '<transcript><text start="65.2" dur="3.1">This is wild &amp; true</text></transcript>'
  );
  assert.equal(xmlLines, '[1:05] This is wild & true');

  const json3Lines = parseJson3CaptionsToLines(
    JSON.stringify({
      events: [{ tStartMs: 125000, segs: [{ utf8: 'Wait until ' }, { utf8: 'the end!' }] }],
    })
  );
  assert.equal(json3Lines, '[2:05] Wait until the end!');
});

test('Whop checkout redirect attribution and HMAC-SHA256 webhook signature verification', () => {
  const redirect = buildWhopCheckoutRedirectUrl(
    'https://whop.com/checkout/plan_pro_monthly',
    { id: 'usr_123', email: 'creator@clipfy.test' },
    'agency'
  );
  const parsed = new URL(redirect);
  assert.equal(parsed.searchParams.get('email'), 'creator@clipfy.test');
  assert.equal(parsed.searchParams.get('metadata[clipfy_user_id]'), 'usr_123');
  assert.equal(parsed.searchParams.get('metadata[clipfy_plan]'), 'agency');

  const secret = 'whop_test_secret_123';
  const payload = JSON.stringify({ event: 'membership.went_valid', data: { id: 'mem_1' } });
  const hexSig = crypto.createHmac('sha256', secret).update(payload).digest('hex');

  assert.equal(verifyWhopSignature(payload, hexSig, secret), true);
  assert.equal(verifyWhopSignature(payload, `sha256=${hexSig}`, secret), true);

  const ts = '1730000000';
  const tsSig = crypto.createHmac('sha256', secret).update(`${ts}.${payload}`).digest('hex');
  assert.equal(verifyWhopSignature(payload, `t=${ts},v1=${tsSig}`, secret), true);

  assert.equal(verifyWhopSignature(payload, 'sha256=deadbeef', secret), false);
  assert.equal(verifyWhopSignature(payload, undefined, secret), false);
});

test('End-to-end Whop webhook lifecycle, Agency 5-seat inheritance, Watchlist <25% alerts, and 6h cache counter', async () => {
  const originalCwd = process.cwd();
  const originalWhopSecret = process.env.WHOP_WEBHOOK_SECRET;
  const originalWhopAgencyUrl = process.env.WHOP_AGENCY_CHECKOUT_URL;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-features2-test-'));

  try {
    process.chdir(tmpDir);
    fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
    process.env.WHOP_WEBHOOK_SECRET = 'whop_live_secret_abc';
    process.env.WHOP_AGENCY_CHECKOUT_URL = 'https://whop.com/checkout/plan_agency_test';

    const {
      mutateDb,
      getDbSnapshot,
      resolveEffectivePlanTier,
      toPublicUser,
      notifyWatchersOfLowBudget,
      incrementCacheHitSaved,
    } = await import('./db');
    const { authRouter, leaderboardRouter, userRouter } = await import('./routes/authAndSettings');
    const { billingRouter, whopWebhookRouter } = await import('./routes/billing');
    const { campaignsRouter, analyzeBatchRouter } = await import('./routes/campaignsAndCopilot');

    const app = express();
    app.use(
      express.json({
        limit: '2mb',
        verify: (req, _res, buf) => {
          (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
        },
      })
    );
    app.use('/api/auth', authRouter);
    app.use('/api/user', userRouter);
    app.use('/api', leaderboardRouter);
    app.use('/api/billing', billingRouter);
    app.use('/api/webhooks', whopWebhookRouter);
    app.use('/api/campaigns', campaignsRouter);
    app.use('/api/analyze-batch', analyzeBatchRouter);

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      // 1. Register admin (1st user), agency owner (2nd user), and 5 teammates
      const adminRes = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Admin User',
          email: 'admin-f2@clipfy.test',
          password: 'password123',
        }),
      });
      assert.equal(adminRes.status, 201);

      const ownerRes = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Agency Owner',
          email: 'owner@agency.test',
          password: 'password123',
        }),
      });
      assert.equal(ownerRes.status, 201);
      const ownerAuth = (await ownerRes.json()) as {
        token: string;
        user: { id: string; email: string; planTier: string };
      };
      assert.equal(ownerAuth.user.planTier, 'free');

      const teammateRes = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Teammate One',
          email: 'mate1@agency.test',
          password: 'password123',
        }),
      });
      assert.equal(teammateRes.status, 201);
      const mate1Auth = (await teammateRes.json()) as {
        token: string;
        user: { id: string; email: string; planTier: string };
      };
      assert.equal(mate1Auth.user.planTier, 'free');

      // 2. Checkout endpoint returns attributed Whop redirect URL for Agency
      const checkoutResp = await fetch(`${base}/api/billing/checkout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerAuth.token}`,
        },
        body: JSON.stringify({ billingCycle: 'monthly', plan: 'agency' }),
      });
      assert.equal(checkoutResp.status, 200);
      const checkoutJson = (await checkoutResp.json()) as {
        provider: string;
        url: string;
      };
      assert.equal(checkoutJson.provider, 'whop');
      assert.ok(checkoutJson.url.includes('metadata%5Bclipfy_plan%5D=agency'));

      // 3. Invalid Whop signature is rejected (401)
      const badWebhookResp = await fetch(`${base}/api/webhooks/whop`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-whop-signature': 'sha256=invalid',
        },
        body: JSON.stringify({
          event: 'membership.went_valid',
          data: { id: 'mem_bad', user: { email: 'owner@agency.test' } },
        }),
      });
      assert.equal(badWebhookResp.status, 401);

      // 4. Valid Whop membership.went_valid webhook upgrades owner to Agency + adds receipt & log
      const validPayload = JSON.stringify({
        event: 'membership.went_valid',
        data: {
          id: 'mem_agency_999',
          plan_name: 'Clipfy Agency (5 Seats)',
          amount: 29,
          user: { email: 'owner@agency.test' },
          metadata: {
            clipfy_user_id: ownerAuth.user.id,
            clipfy_plan: 'agency',
          },
        },
      });
      const validSig = crypto
        .createHmac('sha256', 'whop_live_secret_abc')
        .update(validPayload)
        .digest('hex');

      const okWebhookResp = await fetch(`${base}/api/webhooks/whop`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-whop-signature': validSig,
        },
        body: validPayload,
      });
      assert.equal(okWebhookResp.status, 200);
      const okWebhookJson = (await okWebhookResp.json()) as {
        received: boolean;
        action: string;
        tier: string;
      };
      assert.equal(okWebhookJson.received, true);
      assert.equal(okWebhookJson.tier, 'agency');

      // Verify owner is Agency & has receipt + webhook log
      const snapshotAfterUpgrade = getDbSnapshot();
      const upgradedOwner = snapshotAfterUpgrade.users.find((u) => u.id === ownerAuth.user.id)!;
      assert.equal(upgradedOwner.planTier, 'agency');
      assert.equal(upgradedOwner.whopMembershipId, 'mem_agency_999');
      assert.ok((upgradedOwner.receipts || []).some((r) => r.provider === 'whop' && r.amount === 29));

      // 5. Add up to 4 teammate seats (total 5 seats including owner); 5th teammate must be rejected
      for (const email of ['mate1@agency.test', 'mate2@agency.test', 'mate3@agency.test', 'mate4@agency.test']) {
        const seatResp = await fetch(`${base}/api/user/agency-seats`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerAuth.token}`,
          },
          body: JSON.stringify({ email }),
        });
        assert.equal(seatResp.status, 201);
      }

      const fifthSeatResp = await fetch(`${base}/api/user/agency-seats`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerAuth.token}`,
        },
        body: JSON.stringify({ email: 'mate5@agency.test' }),
      });
      assert.equal(fifthSeatResp.status, 400);

      // Verify mate1 dynamically inherits Pro access
      const snapWithSeats = getDbSnapshot();
      const mate1User = snapWithSeats.users.find((u) => u.id === mate1Auth.user.id)!;
      assert.equal(resolveEffectivePlanTier(snapWithSeats, mate1User).planTier, 'pro');
      assert.equal(toPublicUser(mate1User, snapWithSeats).agencyOwnerEmail, 'owner@agency.test');

      // 6. Seed campaign, toggle Watch Campaign, trigger <25% low budget alert
      await mutateDb((draft) => {
        draft.campaigns.push({
          id: 'cmp_watch_1',
          userId: ownerAuth.user.id,
          crCampaignId: 'watch-camp-slug',
          campaignSlug: 'watch-camp-slug',
          url: 'https://contentrewards.com/c/campaigns/watch-camp-slug',
          title: 'Watched High-CPM Campaign',
          summary: 'Summary',
          status: 'done',
          startDateIsApprox: false,
          materialsLocked: false,
          diagnostics: [],
          rules: {
            aiBanned: false,
            aiBanReasons: [],
            mandatoryHashtags: ['#clip'],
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
          budgetRemaining: 400,
          budgetRemainingPercent: 40,
          updatedAt: new Date().toISOString(),
        });
      });

      const watchResp = await fetch(`${base}/api/campaigns/cmp_watch_1/watch`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerAuth.token}` },
      });
      assert.equal(watchResp.status, 200);
      const watchJson = (await watchResp.json()) as { watched: boolean };
      assert.equal(watchJson.watched, true);

      // At 40%, no low-budget notification should be generated
      await mutateDb((draft) => {
        const cmp = draft.campaigns.find((c) => c.id === 'cmp_watch_1')!;
        notifyWatchersOfLowBudget(draft, cmp);
        // Drop budget to 22% -> triggers low budget notification
        cmp.budgetRemainingPercent = 22;
        notifyWatchersOfLowBudget(draft, cmp);
        // Calling a second time while unread should dedupe
        notifyWatchersOfLowBudget(draft, cmp);
      });

      const notifResp = await fetch(`${base}/api/user/notifications`, {
        headers: { Authorization: `Bearer ${ownerAuth.token}` },
      });
      assert.equal(notifResp.status, 200);
      const notifJson = (await notifResp.json()) as {
        notifications: { type: string; message: string }[];
        unreadCount: number;
      };
      const lowBudgetAlerts = notifJson.notifications.filter((n) => n.type === 'low_budget');
      assert.equal(lowBudgetAlerts.length, 1);
      assert.ok(lowBudgetAlerts[0].message.includes('22%'));

      // 7. Cache savings counter increments both cacheHitsSaved & telemetry.cacheHits
      await mutateDb((draft) => {
        incrementCacheHitSaved(draft, 3);
      });
      assert.equal(getDbSnapshot().cacheHitsSaved, 3);
      assert.equal(getDbSnapshot().systemConfig.telemetry?.cacheHits, 3);

      // 8. Whop membership.went_invalid downgrades owner back to Free and revokes Agency seats
      const cancelPayload = JSON.stringify({
        event: 'membership.went_invalid',
        data: {
          id: 'mem_agency_999',
          user: { email: 'owner@agency.test' },
          metadata: { clipfy_user_id: ownerAuth.user.id },
        },
      });
      const cancelSig = crypto
        .createHmac('sha256', 'whop_live_secret_abc')
        .update(cancelPayload)
        .digest('hex');

      const cancelResp = await fetch(`${base}/api/webhooks/whop`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-whop-signature': `sha256=${cancelSig}`,
        },
        body: cancelPayload,
      });
      assert.equal(cancelResp.status, 200);

      const afterCancel = getDbSnapshot();
      const downgradedOwner = afterCancel.users.find((u) => u.id === ownerAuth.user.id)!;
      assert.equal(downgradedOwner.planTier, 'free');
      assert.deepEqual(downgradedOwner.agencyTeamEmails, []);
      const mate1After = afterCancel.users.find((u) => u.id === mate1Auth.user.id)!;
      assert.equal(resolveEffectivePlanTier(afterCancel, mate1After).planTier, 'free');

      // 9. Verify webhook log cap of 15 entries
      for (let i = 0; i < 18; i++) {
        const pingPayload = JSON.stringify({
          event: 'membership.went_valid',
          data: { id: `mem_cap_${i}`, user: { email: 'nonexistent@example.com' } },
        });
        const pingSig = crypto
          .createHmac('sha256', 'whop_live_secret_abc')
          .update(pingPayload)
          .digest('hex');
        const r = await fetch(`${base}/api/webhooks/whop`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-whop-signature': pingSig },
          body: pingPayload,
        });
        assert.equal(r.status, 200);
      }
      assert.equal((getDbSnapshot().systemConfig.whopWebhookLogs || []).length, 15);

      // 10. Verify POST /api/analyze-batch validates input, ranks cached campaigns by ROI, and reports invalid URLs cleanly
      const emptyBatchResp = await fetch(`${base}/api/analyze-batch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerAuth.token}`,
        },
        body: JSON.stringify({ urls: [] }),
      });
      assert.equal(emptyBatchResp.status, 400);

      const nowCachedIso = new Date().toISOString();
      await mutateDb((draft) => {
        draft.campaigns.push(
          {
            id: 'cmp_batch_low',
            userId: ownerAuth.user.id,
            crCampaignId: 'batch-low-roi',
            campaignSlug: 'batch-low-roi',
            url: 'https://contentrewards.com/c/campaigns/batch-low-roi',
            title: 'Low ROI Campaign',
            summary: 'Low budget left',
            status: 'done',
            startDateIsApprox: false,
            materialsLocked: false,
            diagnostics: [],
            rules: {
              aiBanned: true,
              aiBanReasons: ['No AI'],
              mandatoryHashtags: ['#low'],
              requiredPhrases: [],
              requiredBioUrls: [],
              contentRules: [],
              prohibitedContent: [],
              otherRequirements: [],
            },
            materials: [],
            platformStats: [],
            videos: [],
            kpis: { viewsToBeat5th: 500_000, medianViews: 600_000, bestVideoViews: 900_000, avgEngagement: 3.1 },
            budgetRemaining: 100,
            budgetRemainingPercent: 8,
            cpmRate: 0.75,
            strictMatchTerms: ['low roi'],
            searchQueries: ['#low'],
            cachedAt: nowCachedIso,
            updatedAt: nowCachedIso,
          },
          {
            id: 'cmp_batch_high',
            userId: ownerAuth.user.id,
            crCampaignId: 'batch-high-roi',
            campaignSlug: 'batch-high-roi',
            url: 'https://contentrewards.com/c/campaigns/batch-high-roi',
            title: 'High ROI Campaign',
            summary: 'Fresh budget and high CPM campaign for creators',
            status: 'done',
            startDateIsApprox: false,
            materialsLocked: false,
            diagnostics: [],
            rules: {
              aiBanned: false,
              aiBanReasons: [],
              mandatoryHashtags: ['#high'],
              requiredPhrases: [],
              requiredBioUrls: [],
              contentRules: [],
              prohibitedContent: [],
              otherRequirements: [],
            },
            materials: [],
            platformStats: [],
            videos: [],
            kpis: { viewsToBeat5th: 12_000, medianViews: 25_000, bestVideoViews: 60_000, avgEngagement: 6.4 },
            budgetRemaining: 6500,
            budgetRemainingPercent: 92,
            cpmRate: 3.5,
            strictMatchTerms: ['high roi'],
            searchQueries: ['#high'],
            cachedAt: nowCachedIso,
            updatedAt: nowCachedIso,
          }
        );
      });

      const batchResp = await fetch(`${base}/api/analyze-batch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerAuth.token}`,
        },
        body: JSON.stringify({
          urls: [
            'https://contentrewards.com/c/campaigns/batch-low-roi',
            'https://contentrewards.com/c/campaigns/batch-high-roi',
            'https://not-a-valid-host.example/foo',
          ],
        }),
      });
      assert.equal(batchResp.status, 200);
      const batchJson = (await batchResp.json()) as {
        items: Array<{
          campaign: { crCampaignId: string };
          opportunityScore: number;
          isTopRoiPick: boolean;
        }>;
        totalProcessed: number;
        errors?: Array<{ url: string; error: string }>;
      };
      assert.equal(batchJson.totalProcessed, 3);
      assert.equal(batchJson.items.length, 2);
      assert.equal(batchJson.items[0].campaign.crCampaignId, 'batch-high-roi');
      assert.equal(batchJson.items[0].isTopRoiPick, true);
      assert.equal(batchJson.items[1].campaign.crCampaignId, 'batch-low-roi');
      assert.equal(batchJson.items[1].isTopRoiPick, false);
      assert.ok(batchJson.items[0].opportunityScore > batchJson.items[1].opportunityScore);
      assert.equal(batchJson.errors?.length, 1);

      // 11. Verify GET /api/leaderboard & PUT /api/leaderboard-optin with live clip stats and privacy masking
      await mutateDb((draft) => {
        if (!Array.isArray(draft.publishedClips)) draft.publishedClips = [];
        draft.publishedClips.push({
          id: 'pclip_lb_1',
          userId: ownerAuth.user.id,
          campaignId: 'cmp_batch_high',
          campaignTitle: 'High ROI Campaign',
          platform: 'youtube',
          postUrl: 'https://www.youtube.com/shorts/dQw4w9WgXcQ',
          views: 150_000,
          likes: 5_000,
          cpmRate: 2.0,
          maxPayoutPerClip: 500,
          estimatedEarnings: 300,
          status: 'Approved',
          lastSyncedAt: new Date().toISOString(),
          createdAt: new Date().toISOString(),
        });
        draft.users.push({
          id: 'usr_verify_round2',
          email: 'verify_r2@clipfy.local',
          name: 'Verify Round2',
          passwordHash: 'x',
          is_admin: false,
          credits: 10,
          personalCrStatus: 'not_connected',
          remixDefaults: {
            aspectRatio: '9:16',
            captionStyle: 'bold_hormozi',
            autoIncludeMandatoryHashtags: true,
            autoIncludeRequiredCaption: true,
          },
          showOnLeaderboard: true,
          createdAt: new Date().toISOString(),
        });
        draft.publishedClips.push({
          id: 'pclip_verify_r2',
          userId: 'usr_verify_round2',
          campaignId: 'cmp_batch_high',
          campaignTitle: 'High ROI Campaign',
          platform: 'tiktok',
          postUrl: 'https://www.tiktok.com/@test/video/123456',
          views: 999_000,
          likes: 5_000,
          cpmRate: 2.0,
          maxPayoutPerClip: 500,
          estimatedEarnings: 1998,
          status: 'Approved',
          lastSyncedAt: new Date().toISOString(),
          createdAt: new Date().toISOString(),
        });
      });

      const lbPublicResp = await fetch(`${base}/api/leaderboard?league=weekly`);
      assert.equal(lbPublicResp.status, 200);
      const lbPublicJson = (await lbPublicResp.json()) as {
        seasonResetAt: string;
        leaderboard: Array<{ id: string; name: string; primaryPlatform: string; niche: string; approvalRate?: number | null }>;
        standing: null | { rank: number };
      };
      assert.ok(lbPublicJson.seasonResetAt);
      assert.ok(lbPublicJson.leaderboard.length >= 1);
      assert.equal(lbPublicJson.standing, null);
      assert.equal(
        lbPublicJson.leaderboard.some((item) => /verify\s*round|mert\s*clips|sarah\s*viral/i.test(item.name)),
        false
      );

      const lbAuthedResp = await fetch(`${base}/api/leaderboard?league=weekly`, {
        headers: { Authorization: `Bearer ${ownerAuth.token}` },
      });
      assert.equal(lbAuthedResp.status, 200);
      const lbAuthedJson = (await lbAuthedResp.json()) as {
        leaderboard: Array<{ id: string; name: string; isCurrentUser?: boolean; isMasked?: boolean; approvalRate?: number | null }>;
        standing: { rank: number; entry: { name: string; weeklyViews: number; weeklyEarnings: number; approvalRate?: number | null }; viewsToOvertake: number } | null;
      };
      assert.ok(lbAuthedJson.standing);
      assert.equal(lbAuthedJson.standing.entry.weeklyViews, 150_000);
      assert.equal(lbAuthedJson.standing.entry.weeklyEarnings, 300);
      assert.equal(lbAuthedJson.standing.entry.name, 'Agency Owner');
      assert.equal(typeof lbAuthedJson.standing.entry.approvalRate, 'number');
      assert.equal(lbAuthedJson.standing.viewsToOvertake, 0);

      const optOutResp = await fetch(`${base}/api/leaderboard-optin`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerAuth.token}`,
        },
        body: JSON.stringify({ showOnLeaderboard: false }),
      });
      assert.equal(optOutResp.status, 200);

      const lbMaskedResp = await fetch(`${base}/api/leaderboard?league=weekly`, {
        headers: { Authorization: `Bearer ${ownerAuth.token}` },
      });
      assert.equal(lbMaskedResp.status, 200);
      const lbMaskedJson = (await lbMaskedResp.json()) as {
        leaderboard: Array<{ id: string; name: string; isMasked?: boolean }>;
        standing: { entry: { name: string; isMasked?: boolean } } | null;
      };
      assert.equal(lbMaskedJson.standing?.entry.name, 'a****');
      assert.equal(lbMaskedJson.standing?.entry.isMasked, true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    process.chdir(originalCwd);
    if (originalWhopSecret === undefined) delete process.env.WHOP_WEBHOOK_SECRET;
    else process.env.WHOP_WEBHOOK_SECRET = originalWhopSecret;
    if (originalWhopAgencyUrl === undefined) delete process.env.WHOP_AGENCY_CHECKOUT_URL;
    else process.env.WHOP_AGENCY_CHECKOUT_URL = originalWhopAgencyUrl;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
