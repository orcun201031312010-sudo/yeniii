import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

test('Anti-farming referrals hold +15 Cr until studio action, block self-referrals, cap 2/IP, and unlock milestones', async () => {
  const originalCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-referral-pack-'));

  try {
    process.chdir(tmpDir);
    fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });

    const { authRouter, userRouter } = await import('./routes/authAndSettings');
    const { createAnalyzeRawRouter } = await import('./routes/analyzeRaw');

    const stubAnalyzeRaw = createAnalyzeRawRouter(async () => ({
      campaignTitle: 'Referral Verification Brief',
      summary: 'Test campaign brief for verifying referred user studio action.',
      cpmRateText: '$2.00',
      cpmRateNumber: 2,
      allowedPlatforms: ['tiktok', 'youtube', 'instagram'],
      aiBanned: false,
      aiBanReasons: [],
      cleanRules: [{ text: 'Minimum 15s vertical clip', source: 'Campaign page' }],
      prohibited: [],
      mandatoryHashtags: ['#clipfytest'],
      requiredPhrases: [],
      requiredHandles: [],
      requiredBioUrls: [],
      sourceAssets: [],
      subjectEntities: ['ClipfyTest'],
      promotedEntities: ['ClipfyTest'],
      entitySearchTerms: [],
      entityHashtags: ['#clipfytest'],
      broadCategories: ['Creator'],
      searchQueries: [],
      strictMatchTerms: [],
      modelUsed: 'test-stub',
    }));

    const app = express();
    app.use(express.json({ limit: '1mb' }));
    app.use('/api/auth', authRouter);
    app.use('/api/user', userRouter);
    app.use('/api/analyze-raw', stubAnalyzeRaw);

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      // 1. Register admin seed + regular partner
      await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Admin Seed',
          email: 'admin-seed@clipfy.test',
          password: 'password123',
        }),
      });

      const partnerRes = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '198.51.100.1',
        },
        body: JSON.stringify({
          name: 'Studio Partner',
          email: 'partner@clipfy.test',
          password: 'password123',
        }),
      });
      assert.equal(partnerRes.status, 201);
      const partnerJson = (await partnerRes.json()) as {
        token: string;
        user: {
          id: string;
          planTier: string;
          credits: number;
          referralCode: string;
          referredCount: number;
        };
      };
      assert.equal(partnerJson.user.planTier, 'free');
      const startingCredits = partnerJson.user.credits;
      const partnerCode = partnerJson.user.referralCode;
      assert.ok(partnerCode.startsWith('CLIP-'));

      // Self-referral via Gmail alias dot/+ normalization must NOT award referral
      const selfAliasRes = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '198.51.100.2',
        },
        body: JSON.stringify({
          name: 'Self Alias',
          email: 'partner+farm@clipfy.test',
          password: 'password123',
          referralCode: partnerCode,
        }),
      });
      assert.equal(selfAliasRes.status, 201);
      const selfAliasJson = (await selfAliasRes.json()) as {
        user: { referredBy?: string; pendingReferral?: unknown };
      };
      assert.equal(selfAliasJson.user.referredBy, undefined);
      assert.equal(selfAliasJson.user.pendingReferral, undefined);

      // Same-IP farming test: 2 signups allowed on 203.0.113.50, 3rd blocked from referral reward
      const ipFarmTokens: string[] = [];
      for (let slot = 1; slot <= 3; slot++) {
        const res = await fetch(`${base}/api/auth/register`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': '203.0.113.50',
          },
          body: JSON.stringify({
            name: `Same IP User ${slot}`,
            email: `ip-farm-${slot}@clipfy.test`,
            password: 'password123',
            referralCode: partnerCode,
          }),
        });
        assert.equal(res.status, 201);
        const body = (await res.json()) as {
          token: string;
          user: {
            credits: number;
            pendingReferral?: { status?: string };
            referredBy?: string;
          };
        };
        ipFarmTokens.push(body.token);
        // Should be pending verification (no instant +15 credits)
        assert.equal(body.user.credits, startingCredits);
        if (slot <= 2) {
          assert.equal(body.user.pendingReferral?.status, 'pending_verification');
        } else {
          // 3rd signup from same IP is blocked from receiving referral bonus
          assert.equal(body.user.pendingReferral, undefined);
          assert.equal(body.user.referredBy, undefined);
        }
      }

      // Partner credits remain unchanged before any referred user takes a real studio action
      const partnerBeforeRes = await fetch(`${base}/api/auth/me`, {
        headers: { Authorization: `Bearer ${partnerJson.token}` },
      });
      const partnerBeforeJson = (await partnerBeforeRes.json()) as {
        user: { credits: number; referredCount: number };
      };
      assert.equal(partnerBeforeJson.user.credits, startingCredits);
      assert.equal(partnerBeforeJson.user.referredCount, 0);

      // First two same-IP signups complete a campaign analysis -> unlocks +15 Cr for both (2 verified)
      for (let slot = 0; slot < 2; slot++) {
        const analyzeRes = await fetch(`${base}/api/analyze-raw`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ipFarmTokens[slot]}`,
            'x-forwarded-for': `203.0.113.${60 + slot}`,
          },
          body: JSON.stringify({
            rawText: 'Campaign rules: post 15s vertical clip with #clipfytest tag and CPM $2.',
            runDiscovery: false,
          }),
        });
        assert.equal(analyzeRes.status, 201);
      }

      // 3rd same-IP signup analyzing does NOT grant a 3rd bonus
      const blockedAnalyzeRes = await fetch(`${base}/api/analyze-raw`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ipFarmTokens[2]}`,
          'x-forwarded-for': '203.0.113.62',
        },
        body: JSON.stringify({
          rawText: 'Campaign rules: post 15s vertical clip with #clipfytest tag.',
          runDiscovery: false,
        }),
      });
      assert.equal(blockedAnalyzeRes.status, 201);

      // Partner now has 2 verified referrals (+30 Cr), still below 3 so claim-pro fails
      const earlyClaimRes = await fetch(`${base}/api/user/referrals/claim-pro`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${partnerJson.token}` },
      });
      assert.equal(earlyClaimRes.status, 400);

      // Register 3rd legitimate referral from a fresh IP using lowercase referralCode & verify via studio action
      const thirdUserRes = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '203.0.113.103',
        },
        body: JSON.stringify({
          name: 'Referred Clipper 3',
          email: 'ref-clipper-3@clipfy.test',
          password: 'password123',
          referralCode: partnerCode.toLowerCase(),
        }),
      });
      assert.equal(thirdUserRes.status, 201);
      const thirdUserJson = (await thirdUserRes.json()) as {
        token: string;
        user: { credits: number; referredBy?: string };
      };
      assert.equal(thirdUserJson.user.referredBy, 'partner@clipfy.test');
      assert.equal(thirdUserJson.user.credits, startingCredits);

      const thirdAnalyzeRes = await fetch(`${base}/api/analyze-raw`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${thirdUserJson.token}`,
          'x-forwarded-for': '203.0.113.103',
        },
        body: JSON.stringify({
          rawText: 'Campaign rules: vertical clip with #clipfytest required.',
          runDiscovery: false,
        }),
      });
      assert.equal(thirdAnalyzeRes.status, 201);
      const thirdAnalyzeJson = (await thirdAnalyzeRes.json()) as {
        user?: { credits: number };
      };
      // Unlocked +15 referral bonus (+ 5 Cr activation bonus for first campaign analyzed)
      assert.equal(thirdAnalyzeJson.user?.credits, startingCredits + 20);

      const meRes = await fetch(`${base}/api/auth/me`, {
        headers: { Authorization: `Bearer ${partnerJson.token}` },
      });
      assert.equal(meRes.status, 200);
      const meJson = (await meRes.json()) as {
        user: { credits: number; referredCount: number; planTier: string };
      };
      assert.equal(meJson.user.referredCount, 3);
      assert.equal(meJson.user.credits, startingCredits + 45);
      assert.equal(meJson.user.planTier, 'free');

      // 3. Claim Milestone 1 (30 Days Clipfy Pro + 500 Credits)
      const claimProRes = await fetch(`${base}/api/user/referrals/claim-pro`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${partnerJson.token}` },
      });
      assert.equal(claimProRes.status, 200);
      const claimProJson = (await claimProRes.json()) as {
        success: boolean;
        user: {
          planTier: string;
          credits: number;
          referralProClaimedAt?: string;
          referralProExpiresAt?: string;
        };
      };
      assert.equal(claimProJson.success, true);
      assert.equal(claimProJson.user.planTier, 'pro');
      assert.equal(claimProJson.user.credits, startingCredits + 45 + 500);
      assert.ok(claimProJson.user.referralProClaimedAt);
      assert.ok(claimProJson.user.referralProExpiresAt);

      // Double claim must fail
      const doubleClaimRes = await fetch(`${base}/api/user/referrals/claim-pro`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${partnerJson.token}` },
      });
      assert.equal(doubleClaimRes.status, 400);

      // Claiming Agency before 10 referrals must fail
      const earlyAgencyRes = await fetch(`${base}/api/user/referrals/claim-agency`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${partnerJson.token}` },
      });
      assert.equal(earlyAgencyRes.status, 400);

      // 4. Register 7 more referrals on distinct IPs and verify each to reach 10 total
      for (let i = 4; i <= 10; i++) {
        const res = await fetch(`${base}/api/auth/register`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': `203.0.113.${110 + i}`,
          },
          body: JSON.stringify({
            name: `Referred Clipper ${i}`,
            email: `ref-clipper-${i}@clipfy.test`,
            password: 'password123',
            referralCode: partnerCode,
          }),
        });
        assert.equal(res.status, 201);
        const regBody = (await res.json()) as { token: string };

        const actRes = await fetch(`${base}/api/analyze-raw`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${regBody.token}`,
            'x-forwarded-for': `203.0.113.${110 + i}`,
          },
          body: JSON.stringify({
            rawText: `Brief #${i}: keep cuts tight with #clipfytest.`,
            runVideoDiscovery: false,
          }),
        });
        assert.equal(actRes.status, 201);
      }

      const claimAgencyRes = await fetch(`${base}/api/user/referrals/claim-agency`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${partnerJson.token}` },
      });
      assert.equal(claimAgencyRes.status, 200);
      const claimAgencyJson = (await claimAgencyRes.json()) as {
        success: boolean;
        user: {
          planTier: string;
          referralAgencyClaimedAt?: string;
          referralAgencyStatus?: string;
        };
      };
      assert.equal(claimAgencyJson.success, true);
      assert.equal(claimAgencyJson.user.planTier, 'agency');
      assert.equal(claimAgencyJson.user.referralAgencyStatus, 'priority_whop_affiliate');
      assert.ok(claimAgencyJson.user.referralAgencyClaimedAt);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
