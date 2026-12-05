import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

test('Referral attribution grants +15 credits to both users and Milestone 1/2 claim routes enforce counts', async () => {
  const originalCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-referral-pack-'));

  try {
    process.chdir(tmpDir);
    fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });

    const { authRouter, userRouter } = await import('./routes/authAndSettings');
    const app = express();
    app.use(express.json({ limit: '1mb' }));
    app.use('/api/auth', authRouter);
    app.use('/api/user', userRouter);

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      // 1. Register referrer (first user gets admin, create second user as regular free partner)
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
        headers: { 'Content-Type': 'application/json' },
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

      // Attempting to claim Pro before 3 referrals must fail
      const earlyClaimRes = await fetch(`${base}/api/user/referrals/claim-pro`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${partnerJson.token}` },
      });
      assert.equal(earlyClaimRes.status, 400);

      // 2. Register 3 referred clippers using lowercase referralCode to test case-insensitivity
      let firstReferredCredits = 0;
      for (let i = 1; i <= 3; i++) {
        const refUserRes = await fetch(`${base}/api/auth/register`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': `203.0.113.${10 + i}`,
          },
          body: JSON.stringify({
            name: `Referred Clipper ${i}`,
            email: `ref-clipper-${i}@clipfy.test`,
            password: 'password123',
            referralCode: partnerCode.toLowerCase(),
          }),
        });
        assert.equal(refUserRes.status, 201);
        const refUserJson = (await refUserRes.json()) as {
          user: { credits: number; referredBy?: string };
        };
        if (i === 1) {
          firstReferredCredits = refUserJson.user.credits;
        }
        assert.equal(refUserJson.user.referredBy, 'partner@clipfy.test');
      }

      // New referred user should receive 25 base + 15 referral bonus = 40 credits
      assert.equal(firstReferredCredits, startingCredits + 15);

      // Check referrer credits (+15 * 3 = +45) and referredCount === 3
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

      // 4. Register 7 more referrals (total = 10) and claim Milestone 2 (Agency 5-Seat Pool)
      for (let i = 4; i <= 10; i++) {
        const res = await fetch(`${base}/api/auth/register`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': `203.0.113.${10 + i}`,
          },
          body: JSON.stringify({
            name: `Referred Clipper ${i}`,
            email: `ref-clipper-${i}@clipfy.test`,
            password: 'password123',
            referralCode: partnerCode,
          }),
        });
        assert.equal(res.status, 201);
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
