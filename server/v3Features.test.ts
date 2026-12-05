import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Campaign } from '../shared/types';
import type { ClipfyDatabase } from './db';

test('Clipfy V3: Daily Clipper Streak increments consecutively, stays idempotent same-day, and resets after gap', async () => {
  const { recordUserClipperStreak } = await import('./db');

  const db = {
    users: [
      {
        id: 'u-streak',
        email: 'clipper@example.com',
        name: 'Clipper',
        passwordHash: 'hash',
        is_admin: false,
        credits: 10,
        personalCrStatus: 'not_connected',
        remixDefaults: {
          aspectRatio: '9:16',
          captionStyle: 'bold_hormozi',
          autoIncludeMandatoryHashtags: true,
          autoIncludeRequiredCaption: true,
        },
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ],
  } as unknown as ClipfyDatabase;

  const day1 = new Date('2026-05-10T14:00:00.000Z');
  assert.equal(recordUserClipperStreak(db, 'u-streak', day1), 1);
  assert.equal(db.users[0].streakLastDate, '2026-05-10');

  // Same day remains idempotent at 1
  const day1Later = new Date('2026-05-10T22:30:00.000Z');
  assert.equal(recordUserClipperStreak(db, 'u-streak', day1Later), 1);

  // Next consecutive UTC day increments to 2
  const day2 = new Date('2026-05-11T09:15:00.000Z');
  assert.equal(recordUserClipperStreak(db, 'u-streak', day2), 2);
  assert.equal(db.users[0].streakLastDate, '2026-05-11');

  // Gap of 2 days resets streak back to 1
  const day4 = new Date('2026-05-13T10:00:00.000Z');
  assert.equal(recordUserClipperStreak(db, 'u-streak', day4), 1);
  assert.equal(db.users[0].streakLastDate, '2026-05-13');
});

test('Clipfy V3: Shared Campaign Snapshots enforce auth/ownership and expose sanitized public briefs', async () => {
  const originalCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-v3-snapshots-'));

  try {
    process.chdir(tmpDir);
    fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });

    const { mutateDb } = await import('./db');
    const { authRouter } = await import('./routes/authAndSettings');
    const { publicRouter } = await import('./routes/campaignsAndCopilot');
    const { snapshotsRouter } = await import('./routes/snapshots');

    const app = express();
    app.use(express.json({ limit: '1mb' }));
    app.use('/api/auth', authRouter);
    app.use('/api/public', publicRouter);
    app.use('/api/snapshots', snapshotsRouter);

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      // 1. Register user A (becomes first admin) and user B (standard user)
      const regA = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Admin Creator',
          email: 'owner@example.com',
          password: 'Password123!',
          handle: '@orcun_clips',
        }),
      });
      const dataA = (await regA.json()) as { token: string; user: { id: string } };
      assert.equal(regA.status, 201);

      const regB = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Other Clipper',
          email: 'other@example.com',
          password: 'Password123!',
          handle: '@other_clipper',
        }),
      });
      const dataB = (await regB.json()) as { token: string; user: { id: string } };
      assert.equal(regB.status, 201);

      const seedCampaign: Campaign = {
        id: 'camp-v3-1',
        userId: dataA.user.id,
        crCampaignId: 'apex-habits',
        campaignSlug: 'apex-habits',
        title: 'ApexHabits UGC Brief',
        summary: 'Short-form productivity clips featuring daily habit tracking.',
        url: 'https://contentrewards.com/c/campaigns/apex-habits',
        status: 'done',
        startDateIsApprox: false,
        materialsLocked: false,
        diagnostics: [],
        cpmRate: 2.5,
        budgetRemaining: 4200,
        budgetRemainingPercent: 72,
        startDate: 'May 1, 2026',
        rules: {
          aiBanned: true,
          aiBanReasons: ['Original edits only'],
          mandatoryHashtags: ['#apexhabits', '#productivity'],
          requiredPhrases: [{ text: 'Link in bio', source: 'Campaign Brief' }],
          requiredHandles: ['@apexhabits'],
          requiredBioUrls: [{ url: 'https://www.apexhabits.app/', source: 'Campaign Brief' }],
          contentRules: [{ text: 'Minimum 15 seconds vertical 9:16', source: 'Campaign Brief' }],
          prohibitedContent: [{ text: 'No fake screenshots', source: 'Campaign Brief' }],
          otherRequirements: [],
        },
        materials: [],
        platformStats: [],
        videos: [],
        topVideos: [
          {
            id: 'vid-1',
            campaignId: 'camp-v3-1',
            platform: 'TikTok',
            videoUrl: 'https://www.tiktok.com/@creator/video/123',
            title: '3 habits that changed my focus',
            authorHandle: '@creator',
            caption: '3 habits that changed my focus #apexhabits',
            hashtags: ['#apexhabits'],
            views: 125000,
            likes: 9400,
            comments: 310,
            engagementRate: 7.7,
            publishedAt: '2026-05-05T10:00:00.000Z',
            verificationTier: 'full_brief_match',
            matchExplanation: 'Contains #apexhabits',
          },
        ],
        kpis: {
          viewsToBeat5th: 40000,
          medianViews: 85000,
          bestVideoViews: 125000,
          avgEngagement: 7.7,
        },
        updatedAt: new Date().toISOString(),
      };

      await mutateDb((db) => {
        db.campaigns.push(seedCampaign);
      });

      // 2. Unauthenticated POST /api/snapshots rejected with 401
      const unauthRes = await fetch(`${base}/api/snapshots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ campaignId: 'camp-v3-1' }),
      });
      assert.equal(unauthRes.status, 401);

      // 3. Non-owner user B cannot create snapshot for user A's campaign
      const otherCreate = await fetch(`${base}/api/snapshots`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${dataB.token}`,
        },
        body: JSON.stringify({ campaignId: 'camp-v3-1' }),
      });
      assert.equal(otherCreate.status, 404);

      // 4. Owner user A creates snapshot successfully
      const ownerCreate = await fetch(`${base}/api/snapshots`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${dataA.token}`,
        },
        body: JSON.stringify({ campaignId: 'camp-v3-1' }),
      });
      assert.equal(ownerCreate.status, 201);
      const createdJson = (await ownerCreate.json()) as {
        token: string;
        snapshot: {
          title: string;
          cpmRate: number;
          creatorMasked: string;
          rules: { mandatoryHashtags: string[] };
          topVideos: Array<{ id: string }>;
        };
      };
      assert.ok(createdJson.token.length >= 8);
      assert.equal(createdJson.snapshot.title, 'ApexHabits UGC Brief');
      assert.equal(createdJson.snapshot.cpmRate, 2.5);
      assert.ok(!createdJson.snapshot.creatorMasked.includes('@'));
      assert.ok(!JSON.stringify(createdJson.snapshot).includes('owner@example.com'));

      // 5. Public GET /api/public/snapshots/:token returns brief without auth
      const publicFetch = await fetch(`${base}/api/public/snapshots/${createdJson.token}`);
      assert.equal(publicFetch.status, 200);
      const publicJson = (await publicFetch.json()) as {
        snapshot: { title: string; topVideos: Array<{ id: string }> };
      };
      assert.equal(publicJson.snapshot.title, 'ApexHabits UGC Brief');
      assert.equal(publicJson.snapshot.topVideos.length, 1);

      // 6. Invalid token returns 404
      const missingFetch = await fetch(`${base}/api/public/snapshots/invalid!token`);
      assert.equal(missingFetch.status, 404);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
