import test from 'node:test';
import assert from 'node:assert';
import { getDbSnapshot, mutateDb } from './db';
import { sortLeaderboardEntries } from '../shared/engine';
import type { LeaderboardEntry, PublishedClip, User } from '../shared/types';

test('Whop account linking and verified leaderboard sorting', async () => {
  const userId = `usr_test_${Date.now()}`;
  const nowIso = new Date().toISOString();

  await mutateDb((db) => {
    const user: User = {
      id: userId,
      email: 'testclipper@clipfy.studio',
      name: 'Test Clipper',
      passwordHash: 'hash',
      is_admin: false,
      planTier: 'free',
      credits: 100,
      totalSpentCredits: 0,
      personalCrStatus: 'not_connected',
      referralCode: 'CLIP-TEST',
      referredCount: 0,
      referredUsers: [],
      showOnLeaderboard: true,
      remixDefaults: {
        aspectRatio: '9:16',
        captionStyle: 'bold_hormozi',
        autoIncludeMandatoryHashtags: true,
        autoIncludeRequiredCaption: true,
      },
      channelKits: [],
      remixBlueprints: [],
      createdAt: nowIso,
    };
    db.users.push(user);
    db.publishedClips = [
      {
        id: 'pclip_test_1',
        userId,
        campaignId: 'camp_1',
        campaignTitle: 'Test Campaign',
        platform: 'tiktok',
        postUrl: 'https://tiktok.com/@test/video/12345',
        views: 50000,
        likes: 2500,
        cpmRate: 2.0,
        maxPayoutPerClip: 500,
        estimatedEarnings: 100,
        status: 'Approved',
        lastSyncedAt: nowIso,
        createdAt: nowIso,
      },
    ];
  });

  // Test linking Whop handle
  await mutateDb((db) => {
    const u = db.users.find((item) => item.id === userId);
    assert.ok(u);
    u.whopUsername = 'testwhophandle';
    u.whopVerified = true;
    u.whopLinkedAt = nowIso;
    u.planTier = 'pro';

    const clip = db.publishedClips.find((c) => c.id === 'pclip_test_1');
    assert.ok(clip);
    clip.payoutVerified = true;
    clip.verifiedPaidAmount = 150;
    clip.status = 'Paid';
  });

  const dbFinal = getDbSnapshot();
  const verifiedUser = dbFinal.users.find((u) => u.id === userId);
  assert.equal(verifiedUser?.whopVerified, true);
  assert.equal(verifiedUser?.whopUsername, 'testwhophandle');
  assert.equal(verifiedUser?.planTier, 'pro');

  const entryA: LeaderboardEntry = {
    id: userId,
    name: 'Test Clipper',
    whopVerified: true,
    planTier: 'pro',
    primaryPlatform: 'TikTok',
    niche: 'Finance',
    weeklyViews: 50000,
    weeklyEarnings: 100,
    weeklyVerifiedPaidEarnings: 150,
    totalViews: 50000,
    estimatedEarnings: 100,
    verifiedPaidEarnings: 150,
    clipsCount: 1,
    referredCount: 0,
    referralRewardsUsd: 0,
    avgCpm: 2.0,
    rankDelta: 1,
  };

  const entryB: LeaderboardEntry = {
    id: 'usr_other',
    name: 'Other Clipper',
    whopVerified: false,
    planTier: 'free',
    primaryPlatform: 'TikTok',
    niche: 'Finance',
    weeklyViews: 200000,
    weeklyEarnings: 400,
    weeklyVerifiedPaidEarnings: 0,
    totalViews: 200000,
    estimatedEarnings: 400,
    verifiedPaidEarnings: 0,
    clipsCount: 2,
    referredCount: 0,
    referralRewardsUsd: 0,
    avgCpm: 2.0,
    rankDelta: 0,
  };

  const sorted = sortLeaderboardEntries([entryB, entryA], 'weekly');
  // entryA should be ranked first due to whopVerified and verifiedPaidEarnings priority
  assert.equal(sorted[0].id, userId);
});
