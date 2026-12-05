import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

test('Verified Reviews API: public curated reviews, Pro/Agency auth gating, validation, and privacy masking', async () => {
  const originalCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-reviews-test-'));

  try {
    process.chdir(tmpDir);
    fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });

    const { mutateDb } = await import('./db');
    const { authRouter } = await import('./routes/authAndSettings');
    const { publicRouter } = await import('./routes/campaignsAndCopilot');
    const { reviewsRouter } = await import('./routes/reviews');

    const app = express();
    app.use(express.json({ limit: '1mb' }));
    app.use('/api/auth', authRouter);
    app.use('/api/public', publicRouter);
    app.use('/api/reviews', reviewsRouter);

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      // 1. Public GET /api/public/reviews returns 6 curated studio reviews and trust metrics
      const publicRes = await fetch(`${base}/api/public/reviews`);
      assert.equal(publicRes.status, 200);
      const publicData = (await publicRes.json()) as {
        reviews: Array<{
          id: string;
          displayName: string;
          monogram: string;
          planTier: string;
          rating: number;
          platformNiche: string;
          quote: string;
          resultTag?: string;
          userId?: string;
        }>;
        metrics: {
          averageRating: number;
          preSubmitPassRate: number;
          totalTrackedPayoutsUsd: number;
          totalReviewsCount: number;
        };
      };
      assert.equal(publicData.reviews.length, 6);
      assert.equal(publicData.metrics.averageRating, 4.9);
      assert.equal(publicData.metrics.preSubmitPassRate, 99.4);
      assert.equal(publicData.metrics.totalTrackedPayoutsUsd, 148400);

      // 2. Unauthenticated POST /api/reviews is rejected with 401
      const unauthPost = await fetch(`${base}/api/reviews`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rating: 5,
          platformNiche: 'YouTube Shorts · Podcasts',
          quote: 'Rejection Shield saved our team from uploading non-compliant clips.',
          privacyMode: 'public',
        }),
      });
      assert.equal(unauthPost.status, 401);

      // 3. Register admin user first, then Free user, then Pro user
      await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Admin Seed',
          email: 'admin@reviews.test',
          password: 'password123',
        }),
      });

      const freeReg = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Free Clipper',
          email: 'free@reviews.test',
          password: 'password123',
        }),
      });
      assert.equal(freeReg.status, 201);
      const freeJson = (await freeReg.json()) as { token: string; user: { id: string } };

      // Free user cannot post a verified review (403)
      const freePost = await fetch(`${base}/api/reviews`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${freeJson.token}`,
        },
        body: JSON.stringify({
          rating: 5,
          platformNiche: 'TikTok · Gaming',
          quote: 'Trying to post a review while still on the Free tier.',
          privacyMode: 'public',
        }),
      });
      assert.equal(freePost.status, 403);

      // 4. Register and upgrade a Pro user + an Agency user
      const proReg = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Orcun Cuts',
          email: 'orcun@reviews.test',
          password: 'password123',
        }),
      });
      assert.equal(proReg.status, 201);
      const proJson = (await proReg.json()) as { token: string; user: { id: string } };

      await mutateDb((db) => {
        const u = db.users.find((candidate) => candidate.id === proJson.user.id);
        if (u) {
          u.planTier = 'pro';
          u.handle = '@orcun_cuts';
        }
      });

      // Validation check: reject quote > 240 chars
      const tooLongPost = await fetch(`${base}/api/reviews`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${proJson.token}`,
        },
        body: JSON.stringify({
          rating: 5,
          platformNiche: 'YouTube Shorts · Comedy',
          quote: 'a'.repeat(245),
          privacyMode: 'public',
        }),
      });
      assert.equal(tooLongPost.status, 400);

      // Valid masked submission from Pro user
      const maskedPost = await fetch(`${base}/api/reviews`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${proJson.token}`,
        },
        body: JSON.stringify({
          rating: 5,
          platformNiche: 'YouTube Shorts · Podcast Clipping',
          quote: 'YouTube Timestamp Finder and Google Doc rule extraction cut my prep time down to 2 minutes.',
          resultTag: '+$640.00 Verified Payout',
          privacyMode: 'masked',
        }),
      });
      assert.equal(maskedPost.status, 201);
      const maskedData = (await maskedPost.json()) as {
        review: { displayName: string; planTier: string; rating: number; userId?: string };
        reviews: Array<{ id: string; displayName: string; userId?: string }>;
      };
      assert.equal(maskedData.review.displayName, 'o****');
      assert.equal(maskedData.review.planTier, 'pro');
      assert.equal(maskedData.review.userId, undefined);
      assert.equal(maskedData.reviews.length, 7);
      assert.equal(maskedData.reviews[0].displayName, 'o****');

      // Valid public submission from Agency user
      await mutateDb((db) => {
        const u = db.users.find((candidate) => candidate.id === proJson.user.id);
        if (u) {
          u.planTier = 'agency';
        }
      });
      const publicPost = await fetch(`${base}/api/reviews`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${proJson.token}`,
        },
        body: JSON.stringify({
          rating: 5,
          platformNiche: 'Multi-Platform · Agency Ops',
          quote: 'Managing 4 clippers with Share Brief links and Rejection Shield keeps our approval rate near 100%.',
          resultTag: '5-Seat Agency Pod',
          privacyMode: 'public',
        }),
      });
      assert.equal(publicPost.status, 201);
      const publicPostData = (await publicPost.json()) as {
        review: { displayName: string; planTier: string };
        reviews: Array<{ displayName: string; userId?: string }>;
      };
      assert.equal(publicPostData.review.displayName, '@orcun_cuts');
      assert.equal(publicPostData.review.planTier, 'agency');
      assert.equal(publicPostData.reviews.length, 8);
      assert.equal(publicPostData.reviews[0].displayName, '@orcun_cuts');

      // Verify GET /api/public/reviews returns persisted reviews merged with curated ones & strips userId
      const afterGet = await fetch(`${base}/api/public/reviews`);
      assert.equal(afterGet.status, 200);
      const afterData = (await afterGet.json()) as {
        reviews: Array<{ displayName: string; userId?: string }>;
      };
      assert.equal(afterData.reviews.length, 8);
      for (const item of afterData.reviews) {
        assert.equal(item.userId, undefined);
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
