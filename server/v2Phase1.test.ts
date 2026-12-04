import test from 'node:test';
import assert from 'node:assert/strict';
import { computeBudgetBurnVelocity } from '../shared/engine';
import {
  defaultDb,
  getCampaignBudgetMetrics,
  normalizeLoadedDb,
  recordBudgetSnapshot,
  toPublicUser,
} from './db';
import { stripEmojis } from './gemini';
import { evaluateXRayQuota, FREE_XRAY_DAILY_LIMIT } from './routes/reverseEngineer';

test('computeBudgetBurnVelocity uses Live Tracked Burn when snapshots are >= 15 minutes apart', () => {
  const burn = computeBudgetBurnVelocity({
    snapshots: [
      {
        campaignUrl: 'https://contentrewards.com/c/campaigns/demo-live',
        campaignSlug: 'demo-live',
        remainingBudget: 7220,
        budgetPercent: 72,
        recordedAt: '2026-12-04T10:00:00.000Z',
      },
      {
        campaignUrl: 'https://contentrewards.com/c/campaigns/demo-live',
        campaignSlug: 'demo-live',
        remainingBudget: 6840,
        budgetPercent: 68,
        recordedAt: '2026-12-04T11:00:00.000Z',
      },
    ],
    remainingBudget: 6840,
    budgetPercent: 68,
    cpmRate: 2.0,
    totalTop5ViewsPerDay: 120_000,
  });

  assert.equal(burn.source, 'live');
  assert.equal(burn.dollarsPerHour, 380);
  assert.equal(burn.percentPerHour, 4);
  assert.equal(burn.estimatedHoursLeft, 18);
  assert.equal(burn.snapshotCount, 2);
});

test('computeBudgetBurnVelocity falls back to Estimated Burn when snapshots are < 15 minutes apart', () => {
  const burn = computeBudgetBurnVelocity({
    snapshots: [
      {
        campaignUrl: 'https://contentrewards.com/c/campaigns/demo-est',
        campaignSlug: 'demo-est',
        remainingBudget: 2400,
        budgetPercent: 48,
        recordedAt: '2026-12-04T10:00:00.000Z',
      },
      {
        campaignUrl: 'https://contentrewards.com/c/campaigns/demo-est',
        campaignSlug: 'demo-est',
        remainingBudget: 2350,
        budgetPercent: 47,
        recordedAt: '2026-12-04T10:05:00.000Z',
      },
    ],
    remainingBudget: 2350,
    budgetPercent: 47,
    cpmRate: 2.0,
    totalTop5ViewsPerDay: 240_000, // $480/day => $20/hr
  });

  assert.equal(burn.source, 'estimated');
  assert.equal(burn.dollarsPerHour, 20);
  assert.equal(burn.estimatedHoursLeft, 117.5);
});

test('computeBudgetBurnVelocity flags urgent <24h depletion cleanly', () => {
  const burn = computeBudgetBurnVelocity({
    snapshots: [
      {
        campaignUrl: 'https://contentrewards.com/c/campaigns/urgent',
        remainingBudget: 1200,
        budgetPercent: 24,
        recordedAt: '2026-12-04T09:00:00.000Z',
      },
      {
        campaignUrl: 'https://contentrewards.com/c/campaigns/urgent',
        remainingBudget: 900,
        budgetPercent: 18,
        recordedAt: '2026-12-04T10:00:00.000Z',
      },
    ],
    remainingBudget: 900,
    budgetPercent: 18,
    cpmRate: 2.0,
  });

  assert.equal(burn.source, 'live');
  assert.equal(burn.dollarsPerHour, 300);
  assert.equal(burn.estimatedHoursLeft, 3);
  assert.ok(burn.estimatedHoursLeft !== null && burn.estimatedHoursLeft < 24);
});

test('recordBudgetSnapshot keeps only the last 10 snapshots and persists through normalizeLoadedDb', () => {
  const db = defaultDb();
  const baseMs = Date.parse('2026-12-04T00:00:00.000Z');

  for (let i = 0; i < 14; i++) {
    recordBudgetSnapshot(
      db,
      {
        id: 'camp_snap_1',
        crCampaignId: 'snap-campaign',
        campaignSlug: 'snap-campaign',
        url: 'https://contentrewards.com/c/campaigns/snap-campaign',
        budgetRemaining: 5000 - i * 100,
        budgetRemainingPercent: 90 - i,
      },
      new Date(baseMs + i * 30 * 60 * 1000).toISOString()
    );
  }

  const stored = db.budgetSnapshots?.['snap-campaign'] || [];
  assert.equal(stored.length, 10);
  assert.equal(stored[0].remainingBudget, 4600);
  assert.equal(stored[9].remainingBudget, 3700);

  const normalized = normalizeLoadedDb(JSON.parse(JSON.stringify(db)));
  const restored = normalized.budgetSnapshots?.['snap-campaign'] || [];
  assert.equal(restored.length, 10);
  assert.equal(restored[9].remainingBudget, 3700);

  const metrics = getCampaignBudgetMetrics(normalized, {
    id: 'camp_snap_1',
    userId: 'u1',
    crCampaignId: 'snap-campaign',
    campaignSlug: 'snap-campaign',
    url: 'https://contentrewards.com/c/campaigns/snap-campaign',
    title: 'Snap Campaign',
    summary: 'Summary',
    status: 'done',
    startDateIsApprox: false,
    materialsLocked: false,
    diagnostics: [],
    rules: {
      aiBanned: false,
      aiBanReasons: [],
      mandatoryHashtags: [],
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
    budgetRemaining: 3700,
    budgetRemainingPercent: 77,
    cpmRate: 2.0,
    updatedAt: '2026-12-04T06:30:00.000Z',
  });

  assert.equal(metrics.source, 'live');
  assert.equal(metrics.dollarsPerHour, 200);
  assert.equal(metrics.estimatedHoursLeft, 18.5);
});

test('evaluateXRayQuota enforces 2 daily scans for Free users and unlimited for Pro/Agency', () => {
  const today = '2026-12-04';

  const freeFresh = evaluateXRayQuota({}, false, today);
  assert.equal(freeFresh.allowed, true);
  assert.equal(freeFresh.remainingDailyScans, FREE_XRAY_DAILY_LIMIT);
  assert.equal(freeFresh.dailyLimit, 2);

  const freeOneLeft = evaluateXRayQuota(
    { xrayUsageDate: today, xrayUsageCount: 1 },
    false,
    today
  );
  assert.equal(freeOneLeft.allowed, true);
  assert.equal(freeOneLeft.remainingDailyScans, 1);

  const freeBlocked = evaluateXRayQuota(
    { xrayUsageDate: today, xrayUsageCount: 2 },
    false,
    today
  );
  assert.equal(freeBlocked.allowed, false);
  assert.equal(freeBlocked.remainingDailyScans, 0);

  const freeNewDayReset = evaluateXRayQuota(
    { xrayUsageDate: '2026-12-03', xrayUsageCount: 2 },
    false,
    today
  );
  assert.equal(freeNewDayReset.allowed, true);
  assert.equal(freeNewDayReset.remainingDailyScans, 2);

  const proUnlimited = evaluateXRayQuota(
    { xrayUsageDate: today, xrayUsageCount: 10 },
    true,
    today
  );
  assert.equal(proUnlimited.allowed, true);
  assert.equal(proUnlimited.remainingDailyScans, null);
  assert.equal(proUnlimited.dailyLimit, null);
});

test('toPublicUser preserves xrayUsage counters and stripEmojis removes pictographs', () => {
  const db = defaultDb();
  const publicUser = toPublicUser(
    {
      id: 'u_xray',
      email: 'xray@example.com',
      name: 'XRay Tester',
      passwordHash: 'secret',
      is_admin: false,
      credits: 10,
      personalCrStatus: 'not_connected',
      remixDefaults: {
        aspectRatio: '9:16',
        captionStyle: 'bold_hormozi',
        autoIncludeMandatoryHashtags: true,
        autoIncludeRequiredCaption: true,
      },
      xrayUsageDate: '2026-12-04',
      xrayUsageCount: 1,
      createdAt: '2026-12-04T00:00:00.000Z',
    },
    db
  );

  assert.equal(publicUser.xrayUsageDate, '2026-12-04');
  assert.equal(publicUser.xrayUsageCount, 1);
  assert.equal(
    stripEmojis('🔥 Watch how this hook works 🚀 #viral ⚡'),
    'Watch how this hook works #viral'
  );
});
