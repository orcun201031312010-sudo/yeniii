import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

test('SaaS upgrade end-to-end persistence, RBAC, cache, cooldown, kits, blueprints, ledger, tracker & batch guard', async () => {
  const originalCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-saas-test-'));

  try {
    process.chdir(tmpDir);
    fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });

    // Pre-populate legacy clipfy-db.json with legacy botCookiesEncrypted to verify migration
    const { encryptSecret } = await import('./vault');
    const legacyCookiesEnc = encryptSecret('session_token=abc123; cr_user=legacy');
    const legacyDb = {
      users: [],
      systemConfig: {
        botCookiesEncrypted: legacyCookiesEnc,
        botCookieSummary: '2 cookies (session_token, cr_user)',
        botStatus: 'active',
        auto_join_enabled: true,
      },
      campaigns: [],
      remixJobs: [],
      activities: [],
    };
    fs.writeFileSync(
      path.join(tmpDir, 'data', 'clipfy-db.json'),
      JSON.stringify(legacyDb, null, 2),
      'utf8'
    );

    const { getDbSnapshot, mutateDb } = await import('./db');
    const { authRouter, settingsRouter, userRouter } = await import(
      './routes/authAndSettings'
    );
    const { campaignsRouter, publicRouter } = await import(
      './routes/campaignsAndCopilot'
    );
    const { adminRouter, remixRouter } = await import('./routes/remixAndAdmin');
    const { trackerRouter } = await import('./routes/tracker');

    // Verify automatic migration promoted legacy botCookiesEncrypted into botPool[0]
    const migratedSnap = getDbSnapshot();
    assert.equal(migratedSnap.systemConfig.botPool?.length, 1);
    assert.equal(migratedSnap.systemConfig.botPool?.[0].id, 'bot_legacy_1');
    assert.equal(migratedSnap.systemConfig.botPool?.[0].status, 'active');
    assert.equal(migratedSnap.systemConfig.researchCooldownSeconds, 15);

    const app = express();
    app.use(express.json({ limit: '2mb' }));
    app.use('/api/auth', authRouter);
    app.use('/api/user', userRouter);
    app.use('/api/settings', settingsRouter);
    app.use('/api/campaigns', campaignsRouter);
    app.use('/api/public', publicRouter);
    app.use('/api/remix', remixRouter);
    app.use('/api/admin', adminRouter);
    app.use('/api/tracker', trackerRouter);

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      // 1. Register first user (admin) and second user (creator)
      const adminReg = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Admin Owner',
          email: 'admin@clipfy.test',
          password: 'password123',
        }),
      });
      assert.equal(adminReg.status, 201);
      const adminJson = (await adminReg.json()) as {
        token: string;
        user: { id: string; is_admin: boolean; credits: number };
      };
      assert.equal(adminJson.user.is_admin, true);

      const userReg = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Creator Two',
          email: 'creator@clipfy.test',
          password: 'password123',
        }),
      });
      assert.equal(userReg.status, 201);
      const userJson = (await userReg.json()) as {
        token: string;
        user: { id: string; is_admin: boolean; credits: number };
      };
      assert.equal(userJson.user.is_admin, false);

      // 2. Credit Ledger shows signup bonus for Creator Two
      const ledgerRes = await fetch(`${base}/api/user/ledger`, {
        headers: { Authorization: `Bearer ${userJson.token}` },
      });
      assert.equal(ledgerRes.status, 200);
      const ledgerData = (await ledgerRes.json()) as {
        ledger: { delta: number; reason: string }[];
      };
      assert.ok(ledgerData.ledger.length >= 1);
      assert.equal(ledgerData.ledger[0].delta, 25);

      // 3. Channel Kits CRUD
      const kitCreate = await fetch(`${base}/api/settings/channels`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userJson.token}`,
        },
        body: JSON.stringify({
          name: 'TikTok Main',
          platform: 'tiktok',
          handle: '@clipgym',
          niche: 'Comedy',
          bioUrl: 'https://tomsegura.com/special',
          isDefault: true,
        }),
      });
      assert.equal(kitCreate.status, 201);
      const kitJson = (await kitCreate.json()) as {
        channelKits: { id: string; bioUrl: string }[];
      };
      assert.equal(kitJson.channelKits.length, 1);

      // 4. Remix Blueprints CRUD
      const bpCreate = await fetch(`${base}/api/settings/blueprints`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userJson.token}`,
        },
        body: JSON.stringify({
          name: 'Viral Hormozi FR',
          aspectRatio: '9:16',
          captionStyle: 'bold_hormozi',
          hookTone: 'curiosity',
          targetLanguage: 'French',
        }),
      });
      assert.equal(bpCreate.status, 201);
      const bpJson = (await bpCreate.json()) as {
        remixBlueprints: { id: string; targetLanguage: string }[];
      };
      assert.equal(bpJson.remixBlueprints[0].targetLanguage, 'French');

      // 5. Campaign Radar & Global <6h Cache Hit
      const radarRes = await fetch(`${base}/api/campaigns/radar`, {
        headers: { Authorization: `Bearer ${userJson.token}` },
      });
      assert.equal(radarRes.status, 200);
      const radarJson = (await radarRes.json()) as {
        radarCampaigns: { id: string; url: string; opportunityScore: number }[];
      };
      assert.ok(radarJson.radarCampaigns.length >= 2);

      // Analyze the already-cached Segura URL as Creator Two (should hit <6h cache without crawling)
      const cacheAnalyze = await fetch(`${base}/api/campaigns/analyze`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userJson.token}`,
        },
        body: JSON.stringify({
          url: 'https://contentrewards.com/c/campaigns/tom-segura-preposterous',
        }),
      });
      assert.equal(cacheAnalyze.status, 201);
      const cacheAnalyzeJson = (await cacheAnalyze.json()) as {
        cached?: boolean;
        campaign: { id: string; servedFromCache?: boolean };
      };
      assert.equal(cacheAnalyzeJson.cached, true);
      assert.equal(cacheAnalyzeJson.campaign.servedFromCache, true);
      assert.ok((getDbSnapshot().systemConfig.telemetry?.cacheHits ?? 0) >= 1);

      // 6. Research Cooldown 429 enforcement on immediate second un-cached analyze
      // Prime user's last live run via forceRefresh, then immediately send another live analyze
      await fetch(`${base}/api/campaigns/analyze`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userJson.token}`,
        },
        body: JSON.stringify({
          url: 'https://contentrewards.com/c/campaigns/brand-new-99998',
        }),
      });
      const cooldownRes = await fetch(`${base}/api/campaigns/analyze`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userJson.token}`,
        },
        body: JSON.stringify({
          url: 'https://contentrewards.com/c/campaigns/brand-new-99999',
        }),
      });
      assert.equal(cooldownRes.status, 429);

      // 7. Published Clips & Live Earnings Tracker + <15% Budget Burn Warning
      const campsRes = await fetch(`${base}/api/campaigns`, {
        headers: { Authorization: `Bearer ${userJson.token}` },
      });
      const campsJson = (await campsRes.json()) as {
        campaigns: { id: string; crCampaignId: string; rules: { aiBanned: boolean } }[];
      };
      const aiBannedCamp = campsJson.campaigns.find((c) => c.rules.aiBanned)!;

      // Simulate admin setting low budget (<15%) on aiBannedCamp
      const overrideRes = await fetch(
        `${base}/api/admin/campaigns/${aiBannedCamp.id}/override`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminJson.token}`,
          },
          body: JSON.stringify({
            adminPinnedNote: 'Pool closing soon',
            adminBudgetStatus: '12% remaining',
            budgetRemainingPercent: 12,
          }),
        }
      );
      assert.equal(overrideRes.status, 200);

      const trackAdd = await fetch(`${base}/api/tracker/clips`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userJson.token}`,
        },
        body: JSON.stringify({
          campaignId: aiBannedCamp.id,
          postUrl: 'https://www.tiktok.com/@clipgym/video/743900000001',
          initialViews: 20000,
        }),
      });
      assert.equal(trackAdd.status, 201);
      const trackJson = (await trackAdd.json()) as {
        totalEstimatedEarnings: number;
        hasLowBudgetWarning: boolean;
      };
      assert.equal(trackJson.totalEstimatedEarnings, 40);
      assert.equal(trackJson.hasLowBudgetWarning, true);

      // 8. Batch 3-Hook A/B Remix respects AI Ban for non-admin (0 credits spent)
      const batchBanned = await fetch(`${base}/api/remix/batch-start`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userJson.token}`,
        },
        body: JSON.stringify({
          campaignId: aiBannedCamp.id,
          sourceVideoUrl: 'https://www.youtube.com/shorts/dQw4w9WgXcQ',
          directMp4Url: 'https://cdn.example.com/clip.mp4',
          hooks: [
            { hookText: 'Hook 1', tone: 'curiosity' },
            { hookText: 'Hook 2', tone: 'direct_benefit' },
            { hookText: 'Hook 3', tone: 'storytime' },
          ],
        }),
      });
      assert.equal(batchBanned.status, 403);
      const creatorSnap = getDbSnapshot().users.find((u) => u.id === userJson.user.id)!;
      // 25 starter + 5 (audit_first_brief on cached analyze) + 5 (log_first_clip) = 35; rejected batch spent 0
      assert.equal(creatorSnap.credits, 35);

      // 9. Admin RBAC: Standard Creator cannot adjust credits or promote roles; Admin can promote Moderator
      const forbidCredits = await fetch(
        `${base}/api/admin/users/${userJson.user.id}/credits`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${userJson.token}`,
          },
          body: JSON.stringify({ delta: 50 }),
        }
      );
      assert.equal(forbidCredits.status, 403);

      const grantMod = await fetch(
        `${base}/api/admin/users/${userJson.user.id}/role`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminJson.token}`,
          },
          body: JSON.stringify({ isModerator: true }),
        }
      );
      assert.equal(grantMod.status, 200);
      const grantModJson = (await grantMod.json()) as {
        user: { isModerator: boolean; is_admin: boolean };
      };
      assert.equal(grantModJson.user.isModerator, true);
      assert.equal(grantModJson.user.is_admin, false);

      // Moderator can access /api/admin/overview (campaigns/rules) but cannot adjust user credits
      const modOverview = await fetch(`${base}/api/admin/overview`, {
        headers: { Authorization: `Bearer ${userJson.token}` },
      });
      assert.equal(modOverview.status, 200);

      const modAdjustForbidden = await fetch(
        `${base}/api/admin/users/${userJson.user.id}/credits`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${userJson.token}`,
          },
          body: JSON.stringify({ delta: 50 }),
        }
      );
      assert.equal(modAdjustForbidden.status, 403);

      // Admin adjusts credits and records ledger entry
      const adjRes = await fetch(
        `${base}/api/admin/users/${userJson.user.id}/credits`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminJson.token}`,
          },
          body: JSON.stringify({ delta: 25, note: 'Creator bonus' }),
        }
      );
      assert.equal(adjRes.status, 200);
      const adjJson = (await adjRes.json()) as { user: { credits: number } };
      assert.equal(adjJson.user.credits, 60);

      // Touch mutateDb to ensure clean final write
      await mutateDb((db) => {
        assert.ok(db.creditLedger.some((l) => l.reason === 'Creator bonus'));
      });

      // 10. Public Audit Feed + Admin Showcase & Moderation RBAC
      const showcaseForbidden = await fetch(`${base}/api/admin/showcase-analyze`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userJson.token}`,
        },
        body: JSON.stringify({
          url: 'https://contentrewards.com/c/campaigns/tom-segura-preposterous',
          pinToTop: true,
        }),
      });
      assert.equal(showcaseForbidden.status, 403);

      const showcaseOk = await fetch(`${base}/api/admin/showcase-analyze`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminJson.token}`,
        },
        body: JSON.stringify({
          url: 'https://contentrewards.com/c/campaigns/tom-segura-preposterous',
          pinToTop: true,
        }),
      });
      assert.equal(showcaseOk.status, 201);
      const showcaseJson = (await showcaseOk.json()) as {
        feedItem: { id: string; isFeatured: boolean; campaignSlug: string };
      };
      assert.equal(showcaseJson.feedItem.isFeatured, true);

      const publicFeedRes = await fetch(`${base}/api/public/audit-feed`);
      assert.equal(publicFeedRes.status, 200);
      const publicFeedJson = (await publicFeedRes.json()) as {
        feed: Array<Record<string, unknown>>;
      };
      assert.ok(publicFeedJson.feed.length >= 1);
      const published = publicFeedJson.feed.find(
        (f) => f.id === showcaseJson.feedItem.id
      );
      assert.ok(published);
      assert.equal('source' in published, false);
      assert.equal('hidden' in published, false);
      assert.equal('userEmail' in published, false);

      // Admin hides item -> disappears from public feed
      const hideRes = await fetch(
        `${base}/api/admin/audit-feed/${showcaseJson.feedItem.id}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminJson.token}`,
          },
          body: JSON.stringify({ hidden: true, isFeatured: false }),
        }
      );
      assert.equal(hideRes.status, 200);

      const publicAfterHide = await fetch(`${base}/api/public/audit-feed`);
      const afterHideJson = (await publicAfterHide.json()) as {
        feed: Array<{ id: string }>;
      };
      assert.equal(
        afterHideJson.feed.some((f) => f.id === showcaseJson.feedItem.id),
        false
      );

      // Admin deletes item
      const deleteRes = await fetch(
        `${base}/api/admin/audit-feed/${showcaseJson.feedItem.id}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${adminJson.token}` },
        }
      );
      assert.equal(deleteRes.status, 200);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
