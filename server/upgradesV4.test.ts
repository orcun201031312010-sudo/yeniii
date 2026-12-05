import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type {
  AdminTelemetrySummary,
  Campaign,
  CampaignRules,
  SystemConfig,
} from '../shared/types';
import type { ClipfyDatabase } from './db';

const BASE_RULES: CampaignRules = {
  aiBanned: false,
  aiBanReasons: [],
  mandatoryHashtags: ['#clipfy'],
  requiredPhrases: [],
  requiredHandles: [],
  requiredBioUrls: [],
  contentRules: [],
  prohibitedContent: [],
  otherRequirements: [],
};

const BASE_SYSTEM_CONFIG: SystemConfig = {
  botStatus: 'not_configured',
  auto_join_enabled: false,
  telemetry: { geminiCalls: 0, crayoJobs: 0, cacheHits: 0 },
};

test('Upgrades V4 (1): extractAllowedPlatforms narrows explicit restrictions & defaults to all 3', async () => {
  const { extractAllowedPlatforms } = await import('../shared/engine');

  assert.deepEqual(
    extractAllowedPlatforms({
      summaryText: 'Submit clips on YouTube Shorts & Instagram Reels only.',
    }),
    ['youtube', 'instagram']
  );

  assert.deepEqual(
    extractAllowedPlatforms({
      rulesTexts: ['Allowed platforms: TikTok only'],
    }),
    ['tiktok']
  );

  assert.deepEqual(
    extractAllowedPlatforms({
      rulesTexts: ['No TikTok submissions accepted for this campaign.'],
    }),
    ['youtube', 'instagram']
  );

  assert.deepEqual(
    extractAllowedPlatforms({
      structuredPlatforms: ['YouTube Shorts', 'Instagram'],
    }),
    ['youtube', 'instagram']
  );

  assert.deepEqual(
    extractAllowedPlatforms({
      summaryText: 'Open to viral vertical clips everywhere with high retention.',
    }),
    ['tiktok', 'youtube', 'instagram']
  );
});

test('Upgrades V4 (2): runCompetitorDiscovery skips disallowed platforms & enforces maxItems/resultsLimit = 12', async () => {
  const { runCompetitorDiscovery } = await import('./services/discovery');
  const { encryptSecret } = await import('./vault');

  const apifyCalls: Array<{ actorId: string; input: Record<string, unknown> }> = [];
  const mockApifyRunner = async (params: {
    actorId: string;
    token: string;
    input: Record<string, unknown>;
    maxWaitMs?: number;
  }) => {
    apifyCalls.push({ actorId: params.actorId, input: params.input });
    if (params.actorId === 'apify~instagram-hashtag-scraper') {
      return {
        items: [
          {
            url: 'https://www.instagram.com/reel/Cxyz12345/',
            shortCode: 'Cxyz12345',
            caption: 'Viral clipfy breakdown #clipfy',
            ownerUsername: 'creator_ig',
            videoPlayCount: 42000,
            likesCount: 1500,
            commentsCount: 45,
            timestamp: '2026-06-01T12:00:00.000Z',
          },
        ],
      };
    }
    return {
      items: [
        {
          webVideoUrl: 'https://www.tiktok.com/@creator_tt/video/7123456789012345678',
          id: '7123456789012345678',
          text: 'Clipfy hook test #clipfy',
          authorMeta: { name: 'creator_tt' },
          playCount: 65000,
          diggCount: 2200,
          commentCount: 80,
          createTimeISO: '2026-06-02T12:00:00.000Z',
        },
      ],
    };
  };

  const configWithApify: SystemConfig = {
    ...BASE_SYSTEM_CONFIG,
    apifyApiTokenEncrypted: encryptSecret('apify_test_token_123456'),
  };

  // Case A: youtube + instagram only -> TikTok scraper must NEVER be invoked
  const resYtIg = await runCompetitorDiscovery({
    campaignId: 'camp-v4-yt-ig',
    searchQueries: ['#clipfy'],
    strictMatchTerms: ['clipfy'],
    rules: BASE_RULES,
    allowedPlatforms: ['youtube', 'instagram'],
    systemConfig: configWithApify,
    apifyRunner: mockApifyRunner,
  });

  assert.equal(
    apifyCalls.some((c) => c.actorId === 'clockworks~tiktok-scraper'),
    false
  );
  const igCall = apifyCalls.find((c) => c.actorId === 'apify~instagram-hashtag-scraper');
  assert.ok(igCall, 'Instagram Apify scraper should run when allowed');
  assert.equal(igCall.input.resultsLimit, 12);
  assert.equal(igCall.input.maxItems, 12);

  const ttStatA = resYtIg.platformStats.find((s) => s.platform === 'TikTok');
  assert.equal(ttStatA?.status, 'skipped');
  assert.equal(ttStatA?.foundCount, 0);

  // Case B: tiktok only -> Instagram & YouTube must be skipped, TikTok capped at 12
  apifyCalls.length = 0;
  const resTikTokOnly = await runCompetitorDiscovery({
    campaignId: 'camp-v4-tt',
    searchQueries: ['#clipfy'],
    strictMatchTerms: ['clipfy'],
    rules: BASE_RULES,
    allowedPlatforms: ['tiktok'],
    systemConfig: configWithApify,
    apifyRunner: mockApifyRunner,
  });

  assert.equal(apifyCalls.length, 1);
  assert.equal(apifyCalls[0].actorId, 'clockworks~tiktok-scraper');
  assert.equal(apifyCalls[0].input.resultsPerPage, 12);
  assert.equal(apifyCalls[0].input.resultsLimit, 12);
  assert.equal(apifyCalls[0].input.maxItems, 12);

  const igStatB = resTikTokOnly.platformStats.find(
    (s) => s.platform === 'Instagram Reels'
  );
  const ytStatB = resTikTokOnly.platformStats.find(
    (s) => s.platform === 'YouTube Shorts'
  );
  assert.equal(igStatB?.status, 'skipped');
  assert.equal(igStatB?.foundCount, 0);
  assert.equal(ytStatB?.status, 'skipped');
  assert.equal(ytStatB?.foundCount, 0);
});

test('Upgrades V4 (3): batchSyncPostMetrics runs at most 1 Apify actor call per platform batch', async () => {
  const { batchSyncPostMetrics } = await import('./services/discovery');
  const { encryptSecret } = await import('./vault');

  const actorRuns: Array<{ actorId: string; input: Record<string, unknown> }> = [];
  const mockApifyRunner = async (params: {
    actorId: string;
    token: string;
    input: Record<string, unknown>;
  }) => {
    actorRuns.push({ actorId: params.actorId, input: params.input });
    if (params.actorId === 'clockworks~tiktok-scraper') {
      return {
        items: [
          {
            webVideoUrl: 'https://www.tiktok.com/@a/video/111111111',
            id: '111111111',
            playCount: 12000,
            diggCount: 500,
          },
          {
            webVideoUrl: 'https://www.tiktok.com/@b/video/222222222',
            id: '222222222',
            playCount: 34000,
            diggCount: 1200,
          },
          {
            webVideoUrl: 'https://www.tiktok.com/@c/video/333333333',
            id: '333333333',
            playCount: 56000,
            diggCount: 2300,
          },
        ],
      };
    }
    return {
      items: [
        {
          url: 'https://www.instagram.com/reel/CodeAlpha1/',
          shortCode: 'CodeAlpha1',
          videoPlayCount: 21000,
          likesCount: 900,
        },
        {
          url: 'https://www.instagram.com/reel/CodeBeta22/',
          shortCode: 'CodeBeta22',
          videoPlayCount: 48000,
          likesCount: 1850,
        },
      ],
    };
  };

  const ttUrls = [
    'https://www.tiktok.com/@a/video/111111111',
    'https://www.tiktok.com/@b/video/222222222',
    'https://www.tiktok.com/@c/video/333333333',
  ];
  const igUrls = [
    'https://www.instagram.com/reel/CodeAlpha1/',
    'https://www.instagram.com/reel/CodeBeta22/',
  ];

  const results = await batchSyncPostMetrics(
    [...ttUrls, ...igUrls],
    {
      ...BASE_SYSTEM_CONFIG,
      apifyApiTokenEncrypted: encryptSecret('apify_batch_secret_999'),
    },
    { apifyRunner: mockApifyRunner }
  );

  // Strictly 1 TikTok batch call + 1 Instagram batch call (not 5 calls)
  assert.equal(actorRuns.length, 2);
  const ttRun = actorRuns.find((r) => r.actorId === 'clockworks~tiktok-scraper');
  const igRun = actorRuns.find((r) => r.actorId === 'apify~instagram-reel-scraper');
  assert.deepEqual(ttRun?.input.postURLs, ttUrls);
  assert.deepEqual(igRun?.input.directUrls, igUrls);

  assert.equal(results.get(ttUrls[0])?.views, 12000);
  assert.equal(results.get(ttUrls[2])?.views, 56000);
  assert.equal(results.get(igUrls[0])?.views, 21000);
  assert.equal(results.get(igUrls[1])?.likes, 1850);
});

test('Upgrades V4 (4): 6h global campaignCache hit, 30m refresh cooldown & admin bypass', async () => {
  const originalCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-v4-cache-'));

  try {
    process.chdir(tmpDir);
    fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });

    const { mutateDb } = await import('./db');
    const { authRouter } = await import('./routes/authAndSettings');
    const {
      campaignsRouter,
      checkCampaignRefreshCooldown,
      findFreshCachedCampaignForSlug,
      REFRESH_COOLDOWN_MS,
    } = await import('./routes/campaignsAndCopilot');

    const nowMs = Date.now();
    const freshIso = new Date(nowMs - 10 * 60 * 1000).toISOString(); // 10 min ago

    const cachedCamp: Campaign = {
      id: 'camp-cached-seed',
      userId: 'seed-admin',
      crCampaignId: 'whop-clips-challenge',
      campaignSlug: 'whop-clips-challenge',
      title: 'Whop Clips Challenge',
      summary: 'High payout vertical clipping campaign for creators.',
      url: 'https://contentrewards.com/c/campaigns/whop-clips-challenge',
      status: 'done',
      startDateIsApprox: false,
      materialsLocked: false,
      diagnostics: [],
      rules: BASE_RULES,
      allowedPlatforms: ['youtube', 'instagram'],
      strictMatchTerms: ['whop clips'],
      searchQueries: ['#whopclips'],
      materials: [],
      platformStats: [
        {
          platform: 'TikTok',
          status: 'skipped',
          foundCount: 0,
          matchedTagsDateCount: 0,
          passedFullBriefCount: 0,
        },
        {
          platform: 'YouTube Shorts',
          status: 'done',
          foundCount: 1,
          matchedTagsDateCount: 1,
          passedFullBriefCount: 1,
        },
        {
          platform: 'Instagram Reels',
          status: 'done',
          foundCount: 0,
          matchedTagsDateCount: 0,
          passedFullBriefCount: 0,
        },
      ],
      videos: [],
      topVideos: [],
      kpis: {
        viewsToBeat5th: 10000,
        medianViews: 20000,
        bestVideoViews: 50000,
        avgEngagement: 4.5,
      },
      cachedAt: freshIso,
      updatedAt: freshIso,
    };

    const fakeDb = {
      campaigns: [],
      campaignCache: {
        'whop-clips-challenge': {
          campaignSlug: 'whop-clips-challenge',
          crCampaignId: 'whop-clips-challenge',
          url: cachedCamp.url,
          title: cachedCamp.title,
          summary: cachedCamp.summary,
          allowedPlatforms: ['youtube', 'instagram'],
          campaign: cachedCamp,
          cachedAt: freshIso,
        },
      },
      campaignRefreshCooldowns: {
        'whop-clips-challenge': freshIso,
      },
    } as unknown as ClipfyDatabase;

    assert.ok(findFreshCachedCampaignForSlug(fakeDb, 'whop-clips-challenge', nowMs));
    assert.equal(
      findFreshCachedCampaignForSlug(
        fakeDb,
        'whop-clips-challenge',
        nowMs + 7 * 60 * 60 * 1000
      ),
      undefined
    );

    const nonAdminBlocked = checkCampaignRefreshCooldown(
      fakeDb,
      'whop-clips-challenge',
      false,
      nowMs
    );
    assert.equal(nonAdminBlocked.blocked, true);
    assert.ok(nonAdminBlocked.retryAfterSeconds > 0);

    const adminBypass = checkCampaignRefreshCooldown(
      fakeDb,
      'whop-clips-challenge',
      true,
      nowMs
    );
    assert.equal(adminBypass.blocked, false);

    const expiredCooldown = checkCampaignRefreshCooldown(
      fakeDb,
      'whop-clips-challenge',
      false,
      nowMs + REFRESH_COOLDOWN_MS + 1000
    );
    assert.equal(expiredCooldown.blocked, false);

    // Express HTTP test: second user analyzes same URL -> instant cached: true hit, then forceRefresh hits 429 cooldown
    const app = express();
    app.use(express.json({ limit: '1mb' }));
    app.use('/api/auth', authRouter);
    app.use('/api/campaigns', campaignsRouter);

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      // First registered user becomes admin; second is regular user
      const regAdmin = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'AdminUser',
          email: 'admin-cache@example.com',
          password: 'Password123!',
        }),
      });
      assert.equal(regAdmin.status, 201);

      const regCreator = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'CreatorUser',
          email: 'creator-cache@example.com',
          password: 'Password123!',
        }),
      });
      const creatorAuth = (await regCreator.json()) as { token: string };
      assert.equal(regCreator.status, 201);

      await mutateDb((db) => {
        if (!db.campaignCache) db.campaignCache = {};
        db.campaignCache['whop-clips-challenge'] = {
          campaignSlug: 'whop-clips-challenge',
          crCampaignId: 'whop-clips-challenge',
          url: cachedCamp.url,
          title: cachedCamp.title,
          summary: cachedCamp.summary,
          allowedPlatforms: ['youtube', 'instagram'],
          campaign: cachedCamp,
          cachedAt: freshIso,
        };
        if (!db.campaignRefreshCooldowns) db.campaignRefreshCooldowns = {};
        db.campaignRefreshCooldowns['whop-clips-challenge'] = freshIso;
      });

      const hitRes = await fetch(`${base}/api/campaigns/analyze`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creatorAuth.token}`,
        },
        body: JSON.stringify({
          url: 'https://contentrewards.com/c/campaigns/whop-clips-challenge',
        }),
      });
      const hitBody = (await hitRes.json()) as {
        cached: boolean;
        campaign: Campaign;
      };
      assert.equal(hitRes.status, 201);
      assert.equal(hitBody.cached, true);
      assert.equal(hitBody.campaign.servedFromCache, true);
      assert.deepEqual(hitBody.campaign.allowedPlatforms, ['youtube', 'instagram']);

      const cooldownRes = await fetch(`${base}/api/campaigns/analyze`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creatorAuth.token}`,
        },
        body: JSON.stringify({
          url: 'https://contentrewards.com/c/campaigns/whop-clips-challenge',
          forceRefresh: true,
        }),
      });
      const cooldownBody = (await cooldownRes.json()) as {
        error: string;
        retryAfterSeconds: number;
      };
      assert.equal(cooldownRes.status, 429);
      assert.ok(cooldownBody.retryAfterSeconds > 0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Upgrades V4 (5): Consent & Telemetry routes record events, reject invalid names, and guard /api/admin/telemetry', async () => {
  const originalCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-v4-telemetry-'));

  try {
    process.chdir(tmpDir);
    fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });

    const { authRouter } = await import('./routes/authAndSettings');
    const { telemetryRouter } = await import('./routes/telemetry');
    const { adminRouter } = await import('./routes/remixAndAdmin');

    const app = express();
    app.use(express.json({ limit: '1mb' }));
    app.use('/api/auth', authRouter);
    app.use('/api/telemetry', telemetryRouter);
    app.use('/api/admin', adminRouter);

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      const regAdmin = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'AdminTelemetry',
          email: 'admin-tele@example.com',
          password: 'Password123!',
        }),
      });
      const adminAuth = (await regAdmin.json()) as { token: string };
      assert.equal(regAdmin.status, 201);

      const regMember = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'StandardMember',
          email: 'member-tele@example.com',
          password: 'Password123!',
        }),
      });
      const memberAuth = (await regMember.json()) as { token: string };
      assert.equal(regMember.status, 201);

      // Record consent choices (anonymous allowed)
      const c1 = await fetch(`${base}/api/telemetry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'consent', consent: 'all' }),
      });
      assert.equal(c1.status, 201);

      const c2 = await fetch(`${base}/api/telemetry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'consent', consent: 'essential' }),
      });
      assert.equal(c2.status, 201);

      // Reject unsupported eventName
      const badEv = await fetch(`${base}/api/telemetry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventName: 'unknown_hack_event',
          sessionId: 'sess_abc',
          page: '/',
        }),
      });
      assert.equal(badEv.status, 400);

      // Record valid funnel events
      const ev1 = await fetch(`${base}/api/telemetry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventName: 'landing_view',
          sessionId: 'sess_creator_1',
          page: '/',
        }),
      });
      assert.equal(ev1.status, 201);

      const ev2 = await fetch(`${base}/api/telemetry`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${memberAuth.token}`,
        },
        body: JSON.stringify({
          eventName: 'campaign_analyzed',
          sessionId: 'sess_creator_1',
          page: '/workspace',
          metadata: {
            url: 'https://contentrewards.com/c/campaigns/apex',
            title: 'Apex UGC',
          },
        }),
      });
      assert.equal(ev2.status, 201);

      // Non-admin blocked from /api/admin/telemetry
      const deniedUnauth = await fetch(`${base}/api/admin/telemetry`);
      assert.equal(deniedUnauth.status, 401);

      const deniedMember = await fetch(`${base}/api/admin/telemetry`, {
        headers: { Authorization: `Bearer ${memberAuth.token}` },
      });
      assert.equal(deniedMember.status, 403);

      // Admin reads full telemetry summary
      const summaryRes = await fetch(`${base}/api/admin/telemetry`, {
        headers: { Authorization: `Bearer ${adminAuth.token}` },
      });
      assert.equal(summaryRes.status, 200);
      const summary = (await summaryRes.json()) as AdminTelemetrySummary;

      assert.equal(summary.consentStats.acceptedAll, 1);
      assert.equal(summary.consentStats.essentialOnly, 1);
      assert.equal(summary.consentStats.totalDecisions, 2);
      assert.equal(summary.consentStats.acceptanceRatePercent, 50);

      assert.equal(summary.kpis.totalEvents, 2);
      assert.equal(summary.kpis.uniqueSessions, 1);
      assert.equal(summary.kpis.campaignsAudited, 1);
      assert.equal(summary.funnel.length, 9);
      assert.equal(
        summary.topCampaignUrls[0]?.url,
        'https://contentrewards.com/c/campaigns/apex'
      );
      assert.equal(summary.recentEvents.length, 2);
      assert.equal(summary.recentEvents[0]?.userEmail, 'member-tele@example.com');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
