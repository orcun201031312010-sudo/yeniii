import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { scoreDiscoveredCampaignDnaMatch } from '../shared/engine';
import type { DiscoverCampaignsResponse } from '../shared/types';
import {
  clearRuntimeContentRewardsCookieCache,
  discoverLiveContentRewardsCatalog,
  extractDiscoveredCatalogFromHtml,
} from './services/contentRewards';

const EMOJI_RE = /\p{Extended_Pictographic}/u;

test('extractDiscoveredCatalogFromHtml parses __NEXT_DATA__, RSC chunks, and excludes ended campaigns', () => {
  const nextDataPayload = {
    props: {
      pageProps: {
        campaigns: [
          {
            slug: 'theo-von-podcast-clips',
            title: 'Theo Von Podcast Clips Bounty',
            cpmRate: 2.25,
            remainingBudget: 4500,
            totalBudget: 6000,
            allowedPlatforms: ['tiktok', 'youtube'],
            category: 'Podcasts & Comedy',
            startDate: '2026-12-01',
            status: 'active',
          },
          {
            slug: 'archived-old-campaign',
            title: 'Archived Old Campaign',
            cpmRate: 1.0,
            remainingBudget: 0,
            totalBudget: 1000,
            status: 'ended',
          },
        ],
      },
    },
  };

  const rscPayloadObj = {
    id: 'apex-ugc-app-launch',
    name: 'Apex Focus UGC App',
    cpmCents: 300,
    remainingBudget: 2400,
    totalBudget: 3000,
    platforms: ['instagram', 'tiktok'],
    categoryTag: 'UGC & Apps',
    cutoffDate: '2026-11-28',
  };
  const rscFlightLine = `3:${JSON.stringify({ campaign: rscPayloadObj })}`;

  const html = `<!doctype html>
  <html>
    <body>
      <script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextDataPayload)}</script>
      <script>self.__next_f.push([1,${JSON.stringify(rscFlightLine)}])</script>
    </body>
  </html>`;

  const parsed = extractDiscoveredCatalogFromHtml(html);
  assert.equal(parsed.length, 2);

  const theo = parsed.find((c) => c.id === 'theo-von-podcast-clips');
  assert.ok(theo);
  assert.equal(theo.title, 'Theo Von Podcast Clips Bounty');
  assert.equal(theo.url, 'https://contentrewards.com/c/campaigns/theo-von-podcast-clips');
  assert.equal(theo.cpmRate, 2.25);
  assert.equal(theo.remainingBudget, 4500);
  assert.equal(theo.totalBudget, 6000);
  assert.equal(theo.budgetLeftPct, 75);
  assert.deepEqual(theo.allowedPlatforms, ['tiktok', 'youtube']);
  assert.equal(theo.categoryTag, 'Podcasts & Comedy');
  assert.equal(theo.startDateCutoff, '2026-12-01');

  const apex = parsed.find((c) => c.id === 'apex-ugc-app-launch');
  assert.ok(apex);
  assert.equal(apex.cpmRate, 3);
  assert.equal(apex.budgetLeftPct, 80);
  assert.deepEqual(apex.allowedPlatforms, ['tiktok', 'instagram']);
  assert.equal(apex.categoryTag, 'UGC & Apps');
  assert.equal(apex.startDateCutoff, '2026-11-28');

  assert.equal(
    parsed.some((c) => c.id === 'archived-old-campaign'),
    false,
    'Ended campaigns must be excluded from live catalog'
  );
});

test('discoverLiveContentRewardsCatalog attaches Cookie + Bearer JWT and flags 401 for refresh without Apify calls', async () => {
  clearRuntimeContentRewardsCookieCache();
  const originalCookie = process.env.CONTENTREWARDS_COOKIE;
  process.env.CONTENTREWARDS_COOKIE =
    '__Host-cr-access-token=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJleHAiOjQ3MDAwMDAwMDB9.sig; __Host-cr-session=refresh_tok';

  let seenCookie = '';
  let seenAuth = '';
  try {
    const okResult = await discoverLiveContentRewardsCatalog(
      { botStatus: 'not_configured', auto_join_enabled: true },
      {
        fetchImpl: (async (_input: unknown, init?: RequestInit) => {
          const headers = (init?.headers || {}) as Record<string, string>;
          seenCookie = headers.Cookie || headers.cookie || '';
          seenAuth = headers.Authorization || headers.authorization || '';
          const bodyHtml = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
            campaigns: [
              {
                slug: 'live-gaming-bounty',
                title: 'GTA 6 Creator Clips',
                cpmRate: 2.5,
                remainingBudget: 5000,
                totalBudget: 10000,
                allowedPlatforms: ['youtube', 'tiktok'],
                category: 'Gaming',
              },
            ],
          })}</script>`;
          return new Response(bodyHtml, { status: 200 });
        }) as typeof fetch,
      }
    );

    assert.ok(seenCookie.includes('__Host-cr-access-token='));
    assert.ok(seenAuth.startsWith('Bearer eyJ'));
    assert.equal(okResult.cookieNeedsRefresh, false);
    assert.equal(okResult.campaigns.length, 1);
    assert.equal(okResult.campaigns[0].id, 'live-gaming-bounty');

    const unauthResult = await discoverLiveContentRewardsCatalog(
      { botStatus: 'not_configured', auto_join_enabled: true },
      {
        fetchImpl: (async () => new Response('Unauthorized', { status: 401 })) as typeof fetch,
      }
    );
    assert.equal(unauthResult.campaigns.length, 0);
    assert.equal(unauthResult.cookieNeedsRefresh, true);
  } finally {
    clearRuntimeContentRewardsCookieCache();
    if (originalCookie === undefined) delete process.env.CONTENTREWARDS_COOKIE;
    else process.env.CONTENTREWARDS_COOKIE = originalCookie;
  }
});

test('GET /api/campaigns/discover enforces 45m cache, 15m cooldown (admin bypass), 401 fallback, watch-slug, and DNA scoring', async () => {
  const originalCwd = process.cwd();
  const originalApifyToken = process.env.APIFY_API_TOKEN;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-discover-test-'));

  try {
    process.chdir(tmpDir);
    fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
    delete process.env.APIFY_API_TOKEN;

    const { ensureDefaultAdminAccount, flushDbWrites, initDb, mutateDb } = await import('./db');
    const { signSessionToken } = await import('./vault');
    const { requireAuth } = await import('./middleware/auth');
    const { createDiscoverCatalogHandler } = await import('./routes/campaignsAndCopilot');
    const { campaignsRouter } = await import('./routes/campaignsAndCopilot');

    await initDb();
    await ensureDefaultAdminAccount();

    let adminId = '';
    let adminEmail = '';
    let creatorId = '';

    await mutateDb((db) => {
      const admin = db.users.find((u) => u.is_admin);
      assert.ok(admin);
      adminId = admin.id;
      adminEmail = admin.email;
      creatorId = `u_creator_${Date.now()}`;
      db.users.push({
        id: creatorId,
        email: 'clipper@clipfy.test',
        name: 'Clipper User',
        passwordHash: 'hash',
        is_admin: false,
        credits: 20,
        personalCrStatus: 'not_connected',
        remixDefaults: {
          aspectRatio: '9:16',
          captionStyle: 'bold_hormozi',
          autoIncludeMandatoryHashtags: true,
          autoIncludeRequiredCaption: true,
        },
        createdAt: new Date().toISOString(),
      });
    });

    const adminToken = signSessionToken({
      userId: adminId,
      email: adminEmail,
      is_admin: true,
    });
    const creatorToken = signSessionToken({
      userId: creatorId,
      email: 'clipper@clipfy.test',
      is_admin: false,
    });

    let liveFetchCount = 0;
    let simulateAuthFailure = false;

    const mockDiscoverFn = async () => {
      liveFetchCount += 1;
      if (simulateAuthFailure) {
        return {
          campaigns: [],
          cookieNeedsRefresh: true,
          httpStatus: 401,
          error: 'Simulated 401 expired cookie',
        };
      }
      return {
        campaigns: [
          {
            id: 'podcast-clips-live',
            title: 'Comedy Podcast Viral Clips',
            url: 'https://contentrewards.com/c/campaigns/podcast-clips-live',
            cpmRate: 2.75,
            remainingBudget: 7200,
            totalBudget: 10000,
            budgetLeftPct: 72,
            allowedPlatforms: ['tiktok', 'youtube'] as Array<'tiktok' | 'youtube' | 'instagram'>,
            categoryTag: 'Podcasts & Comedy',
            startDateCutoff: '2026-12-01',
            source: 'live' as const,
          },
        ],
        cookieNeedsRefresh: false,
        httpStatus: 200,
      };
    };

    const app = express();
    app.use(express.json());
    const testCampaignsRouter = express.Router();
    testCampaignsRouter.use(requireAuth);
    testCampaignsRouter.get('/discover', createDiscoverCatalogHandler(mockDiscoverFn));
    app.use('/api/campaigns', testCampaignsRouter);
    app.use('/api/campaigns', campaignsRouter);

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      // 1. Unauthenticated blocked
      const unauth = await fetch(`${base}/api/campaigns/discover`);
      assert.equal(unauth.status, 401);

      // 2. First fetch populates cache (liveFetchCount === 1)
      const firstResp = await fetch(`${base}/api/campaigns/discover`, {
        headers: { Authorization: `Bearer ${creatorToken}` },
      });
      assert.equal(firstResp.status, 200);
      const firstBody = (await firstResp.json()) as DiscoverCampaignsResponse;
      assert.equal(firstBody.ok, true);
      assert.equal(firstBody.cached, false);
      assert.equal(firstBody.cookieNeedsRefresh, false);
      assert.equal(firstBody.campaigns.length, 1);
      assert.equal(liveFetchCount, 1);

      // 3. Second fetch hits 45-minute cache without hitting upstream again
      const secondResp = await fetch(`${base}/api/campaigns/discover`, {
        headers: { Authorization: `Bearer ${creatorToken}` },
      });
      assert.equal(secondResp.status, 200);
      const secondBody = (await secondResp.json()) as DiscoverCampaignsResponse;
      assert.equal(secondBody.ok, true);
      assert.equal(secondBody.cached, true);
      assert.equal(secondBody.campaigns.length, 1);
      assert.equal(liveFetchCount, 1);

      // 4. Non-admin ?refresh=true hits 15-minute cooldown -> 429 JSON
      const cooldownResp = await fetch(`${base}/api/campaigns/discover?refresh=true`, {
        headers: { Authorization: `Bearer ${creatorToken}` },
      });
      assert.equal(cooldownResp.status, 429);

      // 5. Admin ?refresh=true bypasses cooldown; on 401/empty upstream, falls back gracefully to cached catalog with cookieNeedsRefresh=true
      simulateAuthFailure = true;
      const fallbackResp = await fetch(`${base}/api/campaigns/discover?refresh=true`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(fallbackResp.status, 200);
      const fallbackBody = (await fallbackResp.json()) as DiscoverCampaignsResponse;
      assert.equal(fallbackBody.ok, true);
      assert.equal(fallbackBody.cached, true);
      assert.equal(fallbackBody.cookieNeedsRefresh, true);
      assert.equal(fallbackBody.campaigns.length, 1);
      assert.equal(liveFetchCount, 2);

      // 6. POST /api/campaigns/watch-slug toggles un-analyzed discovered campaign slug
      const watchOn = await fetch(`${base}/api/campaigns/watch-slug`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creatorToken}`,
        },
        body: JSON.stringify({ slug: 'podcast-clips-live' }),
      });
      assert.equal(watchOn.status, 200);
      const watchOnBody = (await watchOn.json()) as {
        watched: boolean;
        watchedCampaignSlugs: string[];
      };
      assert.equal(watchOnBody.watched, true);
      assert.ok(watchOnBody.watchedCampaignSlugs.includes('podcast-clips-live'));

      // 7. DNA match scoring prioritizes matching niche + primary platform with zero emojis
      const highFit = scoreDiscoveredCampaignDnaMatch({
        campaign: firstBody.campaigns[0],
        clipperDna: {
          primaryPillars: ['Podcasts', 'Comedy'],
          editingTone: 'Fast-paced captions',
          hookStyle: 'Punchy quote',
          audienceSummary: 'Comedy podcast viewers',
          recommendedCampaignTypes: ['Podcast Clips'],
          sourceSignalsCount: 5,
          updatedAt: new Date().toISOString(),
        },
        onboardingProfile: {
          primaryPlatform: 'tiktok',
          niches: ['Podcasts', 'Comedy'],
        },
      });
      const lowFit = scoreDiscoveredCampaignDnaMatch({
        campaign: {
          title: 'Skincare Serum Beauty Routine',
          categoryTag: 'Lifestyle & Beauty',
          allowedPlatforms: ['instagram'],
          cpmRate: 0.75,
          budgetLeftPct: 15,
        },
        clipperDna: {
          primaryPillars: ['Gaming', 'Esports'],
          editingTone: 'High energy',
          hookStyle: 'Challenge',
          audienceSummary: 'FPS gamers',
          recommendedCampaignTypes: ['Gaming Clips'],
          sourceSignalsCount: 3,
          updatedAt: new Date().toISOString(),
        },
        onboardingProfile: {
          primaryPlatform: 'youtube',
          niches: ['Gaming'],
        },
      });
      assert.ok(highFit.score > lowFit.score);
      assert.equal(EMOJI_RE.test(JSON.stringify(firstBody)), false);
    } finally {
      server.close();
      await flushDbWrites();
    }
  } finally {
    process.chdir(originalCwd);
    if (originalApifyToken === undefined) delete process.env.APIFY_API_TOKEN;
    else process.env.APIFY_API_TOKEN = originalApifyToken;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
