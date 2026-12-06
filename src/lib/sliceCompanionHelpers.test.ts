import test from 'node:test';
import assert from 'node:assert/strict';
import type { Campaign, CampaignRules } from '../../shared/types';
import {
  buildSliceBubbleLine,
  buildSliceCampaignContextPayload,
  computePayoutSimulation,
  deriveSliceMood,
  SLICE_GENERAL_CLIPPING_TIPS,
  SLICE_QUICK_ACTIONS,
} from './sliceCompanionHelpers';

const BASE_RULES: CampaignRules = {
  aiBanned: false,
  aiBanReasons: [],
  mandatoryHashtags: ['#ad', '#Customuse', '#roblox'],
  requiredPhrases: [],
  requiredHandles: ['@customuseapp'],
  requiredBioUrls: [],
  contentRules: [{ text: 'Show custom avatar workflow clearly', source: 'brief' }],
  prohibitedContent: [{ text: 'No static slideshows', source: 'brief' }],
  otherRequirements: [],
};

function makeCampaign(overrides: Partial<Campaign> = {}): Campaign {
  return {
    id: 'camp-slice-test',
    userId: 'user-1',
    crCampaignId: 'customuse-clipping',
    url: 'https://contentrewards.com/c/campaigns/customuse-clipping',
    title: 'Customuse Clipping',
    summary: 'Clip Customuse Roblox creation videos.',
    status: 'done',
    startDateIsApprox: false,
    materialsLocked: false,
    diagnostics: [],
    allowedPlatforms: ['tiktok', 'youtube', 'instagram'],
    rules: { ...BASE_RULES },
    materials: [],
    platformStats: [],
    videos: [],
    topVideos: [],
    kpis: {
      viewsToBeat5th: 0,
      medianViews: 0,
      bestVideoViews: 0,
      avgEngagement: 0,
    },
    updatedAt: '2026-06-10T00:00:00.000Z',
    ...overrides,
  };
}

test('SLICE mood derivation transitions cleanly across idle, thinking, warning, and hyped', () => {
  // 1. Default idle when no campaign is active
  assert.equal(deriveSliceMood({ activeCampaign: null }), 'idle');

  // 2. Thinking overrides everything while scanning or chatting
  assert.equal(
    deriveSliceMood({ activeCampaign: makeCampaign(), isAnalyzing: true }),
    'thinking'
  );
  assert.equal(
    deriveSliceMood({ activeCampaign: null, isChatThinking: true }),
    'thinking'
  );

  // 3. Warning on low budget <= 15%
  assert.equal(
    deriveSliceMood({
      activeCampaign: makeCampaign({
        budgetRemaining: 52,
        budgetRemainingPercent: 1,
      }),
    }),
    'warning'
  );

  // 4. Warning on hidden-likes / bio URL / pinned comment dealbreakers
  assert.equal(
    deriveSliceMood({
      activeCampaign: makeCampaign({
        budgetRemainingPercent: 80,
        rules: {
          ...BASE_RULES,
          prohibitedContent: [{ text: 'Hidden likes result in automatic rejection', source: 'brief' }],
        },
      }),
    }),
    'warning'
  );
  assert.equal(
    deriveSliceMood({
      activeCampaign: makeCampaign({
        budgetRemainingPercent: 80,
        rules: {
          ...BASE_RULES,
          requiredBioUrls: [{ url: 'https://customuse.com', source: 'brief' }],
        },
      }),
    }),
    'warning'
  );

  // 5. Hyped on viral Top 5 clips (50K+) or strong opportunityScore >= 65
  assert.equal(
    deriveSliceMood({
      activeCampaign: makeCampaign({
        cpmRate: 3.0,
        budgetRemaining: 4200,
        budgetRemainingPercent: 72,
        topVideos: [
          {
            id: 'v1',
            campaignId: 'camp-slice-test',
            platform: 'TikTok',
            authorHandle: '@topclipper',
            videoUrl: 'https://www.tiktok.com/@topclipper/video/123456',
            title: '98K viral Customuse hook',
            caption: 'Customuse skin tutorial #Customuse',
            hashtags: ['#Customuse'],
            publishedAt: '2026-06-05T00:00:00.000Z',
            views: 98300,
            likes: 4200,
            comments: 110,
            engagementRate: 4.4,
            verificationTier: 'full_brief_match',
            matchExplanation: 'Matched #Customuse',
          },
        ],
      }),
    }),
    'hyped'
  );
});

test('SLICE speech bubbles generate context-aware zero-emoji copy and quick prompts match brief actions', () => {
  const warningLine = buildSliceBubbleLine({
    activeCampaign: makeCampaign({
      budgetRemaining: 52,
      budgetRemainingPercent: 1,
    }),
    mood: 'warning',
    rotationIndex: 0,
  });
  assert.ok(warningLine.includes('$52') && warningLine.includes('1%'));
  assert.equal(/\p{Extended_Pictographic}/u.test(warningLine), false);

  const hiddenLikesLine = buildSliceBubbleLine({
    activeCampaign: makeCampaign({
      budgetRemaining: 3000,
      budgetRemainingPercent: 75,
      rules: {
        ...BASE_RULES,
        prohibitedContent: [{ text: 'No hidden likes allowed', source: 'brief' }],
      },
    }),
    mood: 'warning',
    rotationIndex: 0,
  });
  assert.ok(hiddenLikesLine.toLowerCase().includes('hidden likes'));
  assert.equal(/\p{Extended_Pictographic}/u.test(hiddenLikesLine), false);

  const hypedLine = buildSliceBubbleLine({
    activeCampaign: makeCampaign({
      cpmRate: 3.0,
      budgetRemainingPercent: 80,
      topVideos: [
        {
          id: 'v1',
          campaignId: 'camp-slice-test',
          platform: 'TikTok',
          authorHandle: '@topclipper',
          videoUrl: 'https://www.tiktok.com/@topclipper/video/123456',
          title: 'Top clip',
          caption: 'Customuse skin tutorial',
          hashtags: ['#Customuse'],
          publishedAt: '2026-06-05T00:00:00.000Z',
          views: 98300,
          likes: 3500,
          comments: 95,
          engagementRate: 3.7,
          verificationTier: 'full_brief_match',
          matchExplanation: 'Matched',
        },
      ],
    }),
    mood: 'hyped',
    rotationIndex: 0,
  });
  assert.ok(hypedLine.includes('98.3K') && hypedLine.includes('$3.00 CPM'));
  assert.equal(/\p{Extended_Pictographic}/u.test(hypedLine), false);

  const generalLine = buildSliceBubbleLine({
    activeCampaign: null,
    mood: 'idle',
    rotationIndex: 0,
  });
  assert.equal(generalLine, SLICE_GENERAL_CLIPPING_TIPS[0]);
  for (const tip of [...SLICE_GENERAL_CLIPPING_TIPS, ...SLICE_QUICK_ACTIONS]) {
    assert.equal(/\p{Extended_Pictographic}/u.test(tip), false);
  }
});

test('SLICE campaign context payload includes Compliance Kit, rules, prohibited items, and Top 5 clips', () => {
  const payload = buildSliceCampaignContextPayload(
    makeCampaign({
      cpmRate: 2.5,
      budgetRemaining: 1800,
      budgetRemainingPercent: 45,
      rules: {
        ...BASE_RULES,
        requiredBioUrls: [{ url: 'https://customuse.com', source: 'brief' }],
      },
      topVideos: [
        {
          id: 'v1',
          campaignId: 'camp-slice-test',
          platform: 'YouTube Shorts',
          authorHandle: '@ytclipper',
          videoUrl: 'https://www.youtube.com/shorts/abcdefghijk',
          title: 'How to make Roblox fits fast',
          caption: 'How to make Roblox fits fast #Customuse',
          hashtags: ['#Customuse'],
          publishedAt: '2026-06-07T00:00:00.000Z',
          views: 142000,
          likes: 5100,
          comments: 140,
          engagementRate: 3.7,
          verificationTier: 'full_brief_match',
          matchExplanation: 'Matched',
        },
      ],
    })
  );

  assert.ok(payload);
  assert.equal(payload.title, 'Customuse Clipping');
  assert.equal(payload.cpm, 2.5);
  assert.equal(payload.remainingBudget, 1800);
  assert.equal(payload.budgetRemainingPercent, 45);
  assert.equal(payload.bioUrl, 'https://customuse.com');
  assert.ok((payload.requiredTags || []).includes('#Customuse'));
  assert.ok((payload.requiredTags || []).includes('@customuseapp'));
  assert.ok((payload.rules || []).some((r) => r.includes('PROHIBITED: No static slideshows')));
  assert.ok((payload.rules || []).some((r) => r.includes('Top #1 clip') && r.includes('142K views')));
  assert.equal(/\p{Extended_Pictographic}/u.test(JSON.stringify(payload)), false);
});

test('computePayoutSimulation enforces Max Payout/Clip and Remaining Pool ceilings accurately', () => {
  // 1. Uncapped calculation: 2 accounts * 3 clips/day * 25,000 views = 150,000 views/day @ $2.00 CPM = $300/day
  const basic = computePayoutSimulation({
    accounts: 2,
    clipsPerDay: 3,
    avgViewsPerClip: 25_000,
    cpmRate: 2.0,
    maxPayoutPerClip: 0,
    remainingBudget: 0,
  });
  assert.equal(basic.totalDailyClips, 6);
  assert.equal(basic.totalDailyViews, 150_000);
  assert.equal(basic.effectivePerClipUsd, 50);
  assert.equal(basic.dailyEarningsUsd, 300);
  assert.equal(basic.monthlyEarningsUsd, 9_000);
  assert.equal(basic.perClipCapped, false);
  assert.equal(basic.poolCappedMonthly, false);
  assert.equal(basic.daysToDepleteBudget, null);

  // 2. Per-clip cap ($40 max/clip) + Pool cap ($2,400 remaining)
  const capped = computePayoutSimulation({
    accounts: 2,
    clipsPerDay: 2,
    avgViewsPerClip: 50_000, // raw = $100/clip at $2.00 CPM -> capped at $40/clip
    cpmRate: 2.0,
    maxPayoutPerClip: 40,
    remainingBudget: 2_400,
  });
  assert.equal(capped.perClipCapped, true);
  assert.equal(capped.effectivePerClipUsd, 40);
  assert.equal(capped.dailyEarningsUsd, 160); // 4 clips * $40
  assert.equal(capped.poolCappedMonthly, true); // 160 * 30 = $4,800 > $2,400
  assert.equal(capped.monthlyEarningsUsd, 2_400);
  assert.equal(capped.daysToDepleteBudget, 15);
});

test('SLICE quick actions, tips, and context payload include burn/top-velocity/source assets with ZERO emojis and ZERO CapCut timelines', () => {
  for (const item of [...SLICE_QUICK_ACTIONS, ...SLICE_GENERAL_CLIPPING_TIPS]) {
    assert.equal(/\p{Extended_Pictographic}/u.test(item), false);
    assert.equal(/capcut/i.test(item), false);
  }

  const enrichedPayload = buildSliceCampaignContextPayload(
    makeCampaign({
      cpmRate: 3.5,
      totalBudget: 5000,
      spentBudget: 1500,
      budgetRemaining: 3500,
      budgetRemainingPercent: 70,
      maxPayoutPerClip: 250,
      startDate: new Date(Date.now() - 10 * 3_600_000).toISOString(),
      rules: {
        ...BASE_RULES,
        pinnedCommentRule: 'Link in bio for Tradever funding',
        bioRule: {
          requiredBioUrl: 'https://tradever.com',
          requiredBioText: 'Official Tradever Partner',
        },
      },
      materials: [
        {
          id: 'm1',
          type: 'Video',
          label: 'Raw Clip Folder',
          source: 'Campaign page',
          url: 'https://drive.google.com/drive/folders/abc123',
        },
      ],
      topVideos: [
        {
          id: 'v1',
          campaignId: 'camp-slice-test',
          platform: 'TikTok',
          authorHandle: '@velocityclipper',
          videoUrl: 'https://www.tiktok.com/@velocityclipper/video/999',
          title: 'Viral opener',
          caption: 'Customuse creator breakdown #Customuse',
          hashtags: ['#Customuse'],
          publishedAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
          views: 80_000,
          likes: 3000,
          comments: 100,
          engagementRate: 3.9,
          verificationTier: 'full_brief_match',
          matchExplanation: 'Matched',
        },
      ],
    })
  );

  assert.ok(enrichedPayload);
  assert.equal(enrichedPayload.maxPayoutPerClip, 250);
  assert.ok((enrichedPayload.estBurnDollarsPerHour ?? 0) > 0);
  assert.equal(enrichedPayload.pinnedCommentRule, 'Link in bio for Tradever funding');
  assert.equal(enrichedPayload.bioTextRule, 'Official Tradever Partner');
  assert.deepEqual(enrichedPayload.sourceAssetUrls, ['https://drive.google.com/drive/folders/abc123']);
  assert.equal(enrichedPayload.topClipsSummary?.length, 1);
  assert.ok((enrichedPayload.topClipsSummary?.[0]?.viewsPerDay ?? 0) >= 35_000);
});

