import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildReadyToPostCaption,
  computeCampaignRulesCount,
  extractAllowedPlatforms,
  extractCampaignEconomicsFromHtml,
  extractRulesDeterministically,
  mergeRules,
} from '../shared/engine';
import type { Campaign, CampaignRules, SystemConfig } from '../shared/types';
import { normalizeGeminiCampaignAnalysis } from './gemini';
import { extractPayoutCardPlatforms } from './services/contentRewards';
import {
  applyUniversalVideoGate,
  buildPriorityDiscoveryQueries,
  runCompetitorDiscovery,
  type RawCandidate,
} from './services/discovery';
import {
  findFreshCachedCampaignForSlug,
  sanitizeCampaignForDisplay,
} from './routes/campaignsAndCopilot';
import type { ClipfyDatabase } from './db';

const SYSTEM_CFG: SystemConfig = {
  auto_join_enabled: false,
  apifyApiTokenEncrypted: 'test_token_plain_or_stub',
  botPool: [],
  botStatus: 'not_configured',
  researchCooldownSeconds: 0,
};

test('1. Economics: parses "$747 / $1,000" + "$253 still up for grabs", 610.4K views, 0 views, and Rank 1 top payout', () => {
  const html = `
    <div class="budget-card">
      <span>$747 / $1,000</span>
      <span>$253 still up for grabs</span>
      <span>$1.00 CPM</span>
      <span>610.4K views</span>
    </div>
    <div class="leaderboard">
      <div>Rank 1 · @topclipper · $232.67</div>
      <div>Rank 2 · @runnerup · $118.40</div>
    </div>
  `;
  const econ = extractCampaignEconomicsFromHtml(html);
  assert.equal(econ.totalBudget, 1000);
  assert.equal(econ.spentBudget, 747);
  assert.equal(econ.budgetRemaining, 253);
  assert.equal(econ.budgetRemainingPercent, 25);
  assert.equal(econ.cpmRate, 1);
  assert.equal(econ.campaignTotalViews, 610400);
  assert.equal(econ.impliedTopClipViews, 232670);

  const zeroViewsEcon = extractCampaignEconomicsFromHtml(`
    <div>$0 / $1,000</div>
    <div>$1,000 still up for grabs</div>
    <div>$1.00 CPM</div>
    <div>0 views</div>
  `);
  assert.equal(zeroViewsEcon.campaignTotalViews, 0);
  assert.equal(zeroViewsEcon.budgetRemaining, 1000);
  assert.equal(zeroViewsEcon.spentBudget, 0);
});

test('1b. Strict Payout Platforms: active TikTok + Instagram payout cards ignore generic YouTube mention in linked doc', () => {
  const crHtml = `
    <section>
      <div>Platforms</div>
      <div>TikTok $1.00 / 1K</div>
      <div>Instagram Reels $1.00 / 1K</div>
    </section>
  `;
  const payoutCardPlatforms = extractPayoutCardPlatforms(crHtml);
  assert.deepEqual(payoutCardPlatforms, ['TikTok', 'Instagram Reels']);

  const allowed = extractAllowedPlatforms({
    payoutCardPlatforms,
    summaryText: 'TikTok $1.00 / 1K Instagram $1.00 / 1K',
    docTexts: [
      'Example rules doc: Do not reupload clips from YouTube Shorts channels or stream VODs.',
    ],
    geminiPlatforms: ['tiktok', 'youtube', 'instagram'],
  });
  assert.deepEqual(allowed, ['tiktok', 'instagram']);
  assert.equal(allowed.includes('youtube'), false);
});

test('2. Search Targeting: separates promotedEntities vs broadCategories and strips standalone "roblox" / "#robloxdev"', () => {
  const normalized = normalizeGeminiCampaignAnalysis(
    {
      campaignTitle: 'RigDirectors Roblox Clipping Campaign',
      cpmRate: '$1.00',
      allowedPlatforms: ['TikTok', 'Instagram Reels'],
      promotedEntities: ['RigDirectors', 'Rig Directors'],
      broadCategories: ['roblox', 'gaming'],
      subjectEntities: ['RigDirectors', 'Rig Directors', 'roblox', 'gaming'],
      searchQueries: ['roblox', '#robloxdev', 'RigDirectors', 'Rig Directors'],
      strictMatchTerms: ['RigDirectors', 'Rig Directors', 'roblox', 'gaming'],
      mandatoryHashtags: ['#roblox', '#RigDirectors'],
      searchStrategy: {
        primaryHashtags: ['#robloxdev', '#RigDirectors'],
        fallbackKeywords: ['roblox', 'RigDirectors roblox'],
      },
      bioRuleText: 'The best animation tool is RigDirectors',
      exampleCaptions: [
        'This animation tool makes Roblox studio 10x faster',
        'How I rigged my Roblox avatar in 30 seconds',
      ],
      pinnedCommentRule: 'Pin a comment mentioning Rig Directors',
      groupLinks: ['https://whop.com/rig-directors', 'https://discord.gg/rigdirectors'],
      requiredCaptionPhrases: [
        'Bio must say "The best animation tool is RigDirectors"',
        'This animation tool makes Roblox studio 10x faster',
      ],
    },
    {
      fallbackTitle: 'RigDirectors Roblox Clipping Campaign',
    }
  );

  assert.deepEqual(normalized.promotedEntities, ['RigDirectors', 'Rig Directors']);
  assert.ok(!normalized.strictMatchTerms.some((t) => t.toLowerCase() === 'roblox'));
  assert.ok(!normalized.strictMatchTerms.some((t) => t.toLowerCase() === 'gaming'));
  assert.ok(!normalized.searchQueries.some((q) => q.toLowerCase() === 'roblox'));
  assert.ok(!normalized.searchQueries.some((q) => q.toLowerCase() === '#robloxdev'));
  assert.equal(normalized.bioRuleText, 'The best animation tool is RigDirectors');
  assert.equal(normalized.pinnedCommentRule, 'Pin a comment mentioning Rig Directors');
  assert.equal(normalized.groupLinks?.length, 2);
  assert.equal(normalized.exampleCaptions?.length, 2);
  assert.equal(normalized.requiredPhrases.length, 0);

  const rules = mergeRules(
    {
      mandatoryHashtags: normalized.mandatoryHashtags,
      requiredPhrases: normalized.requiredPhrases,
      bioRule: { requiredBioText: normalized.bioRuleText },
      pinnedCommentRule: normalized.pinnedCommentRule,
      groupLinks: normalized.groupLinks,
      exampleCaptions: normalized.exampleCaptions,
    },
    {}
  );

  const queries = buildPriorityDiscoveryQueries({
    rules,
    searchQueries: normalized.searchQueries,
    strictMatchTerms: normalized.strictMatchTerms,
    promotedEntities: normalized.promotedEntities,
    broadCategories: normalized.broadCategories,
    searchStrategy: normalized.searchStrategy,
    campaignContext: {
      title: 'RigDirectors Roblox Clipping Campaign',
      summary: 'Every video MUST promote Rig Directors.',
    },
  });

  assert.ok(!queries.tiktokSearchQueries.some((q) => q.toLowerCase() === 'roblox'));
  assert.ok(!queries.tiktokHashtags.some((t) => t.toLowerCase() === 'roblox'));
  assert.ok(!queries.tiktokHashtags.some((t) => t.toLowerCase() === 'robloxdev'));
  assert.ok(
    queries.tiktokSearchQueries.some((q) => /rig\s*directors/i.test(q)),
    'TikTok queries must anchor on RigDirectors'
  );
  assert.ok(
    queries.tiktokHashtags.some((h) => h === 'rigdirectors'),
    'TikTok hashtags must include promoted slug rigdirectors'
  );
});

test('3. Discovery & Video Gate: IG playCount normalization, 0-view drop, campaignTotalViews & impliedTopClipViews ceilings, brand gate & bio verification', async () => {
  const rules: CampaignRules = {
    aiBanned: false,
    aiBanReasons: [],
    mandatoryHashtags: [],
    requiredPhrases: [],
    requiredHandles: [],
    requiredBioUrls: [],
    bioRule: {
      requiredBioText: 'The best animation tool is RigDirectors',
    },
    contentRules: [],
    prohibitedContent: [],
    otherRequirements: [],
  };

  const fakeApifyRunner = async ({ actorId }: { actorId: string }) => {
    if (actorId.includes('tiktok')) {
      return {
        items: [
          {
            // Viral unrelated Roblox meme (> campaignTotalViews, no brand mention)
            webVideoUrl: 'https://www.tiktok.com/@venomx.blox/video/7400000000111',
            authorMeta: { name: 'venomx.blox', signature: 'Daily blox memes' },
            text: 'Funny Roblox obby fail haha #roblox',
            playCount: 6099862,
            diggCount: 120000,
            createTimeISO: '2026-11-20T12:00:00.000Z',
          },
          {
            // Exceeds impliedTopClipViews * 1.5 (232670 * 1.5 = 349005)
            webVideoUrl: 'https://www.tiktok.com/@mega.clipper/video/7400000000222',
            authorMeta: { name: 'mega.clipper', signature: 'RigDirectors fan' },
            text: 'Testing RigDirectors inside Roblox #RigDirectors',
            playCount: 450000,
            diggCount: 14000,
            createTimeISO: '2026-11-22T12:00:00.000Z',
          },
          {
            // 0 views -> must be rejected
            webVideoUrl: 'https://www.tiktok.com/@zero.clipper/video/7400000000333',
            authorMeta: { name: 'zero.clipper' },
            text: 'RigDirectors quick animation #RigDirectors',
            playCount: 0,
            diggCount: 0,
            createTimeISO: '2026-11-23T12:00:00.000Z',
          },
          {
            // Valid matching clip with verified bio rule
            webVideoUrl: 'https://www.tiktok.com/@bloxstudio.anim/video/7400000000444',
            authorMeta: {
              name: 'bloxstudio.anim',
              signature: 'The best animation tool is RigDirectors',
            },
            text: 'How I animated my character using Rig Directors #roblox #rigdirectors',
            playCount: 185000,
            diggCount: 9500,
            createTimeISO: '2026-11-24T12:00:00.000Z',
          },
        ],
      };
    }

    // Instagram Reels scraper: uses videoPlayCount / playCount (no viewCount)
    return {
      items: [
        {
          shortCode: 'IgReelMatch1',
          url: 'https://www.instagram.com/reel/IgReelMatch1/',
          ownerUsername: 'deepak1240singh',
          ownerBio: 'Random memes page',
          caption: 'Crazy animation meme haha #reels',
          videoPlayCount: 98000,
          likesCount: 4100,
          timestamp: '2026-11-21T10:00:00.000Z',
        },
        {
          shortCode: 'IgReelValid2',
          url: 'https://www.instagram.com/reel/IgReelValid2/',
          ownerUsername: 'rigclipper.ig',
          ownerBio: 'The best animation tool is RigDirectors',
          caption: 'RigDirectors workflow breakdown in Studio',
          playCount: 74200,
          likesCount: 3200,
          timestamp: '2026-11-24T10:00:00.000Z',
        },
      ],
    };
  };

  process.env.APIFY_API_TOKEN = 'test_apify_token';
  const res = await runCompetitorDiscovery({
    campaignId: 'camp_rig_test',
    searchQueries: ['RigDirectors', 'Rig Directors'],
    strictMatchTerms: ['RigDirectors', 'Rig Directors'],
    promotedEntities: ['RigDirectors', 'Rig Directors'],
    broadCategories: ['roblox', 'gaming'],
    campaignTotalViews: 610400,
    impliedTopClipViews: 232670,
    rules,
    allowedPlatforms: ['tiktok', 'instagram'],
    systemConfig: SYSTEM_CFG,
    apifyRunner: fakeApifyRunner as never,
    campaignContext: {
      title: 'RigDirectors',
      summary: 'Every video MUST promote Rig Directors.',
    },
  });

  // YouTube must remain skipped because allowedPlatforms = ['tiktok', 'instagram']
  const ytStat = res.platformStats.find((s) => s.platform === 'YouTube Shorts');
  assert.equal(ytStat?.status, 'skipped');

  // @venomx.blox (6,099,862) is rejected because views > campaignTotalViews (610,400).
  // @mega.clipper (450,000) is accepted (450,000 <= 610,400).
  // @bloxstudio.anim (185,000) and @rigclipper.ig (74,200) survive all gates.
  assert.equal(res.videos.length, 3);
  assert.equal(res.videos[0].authorHandle, '@mega.clipper');
  assert.equal(res.videos[0].views, 450000);
  assert.equal(res.videos[1].authorHandle, '@bloxstudio.anim');
  assert.equal(res.videos[1].views, 185000);
  assert.equal(res.videos[2].authorHandle, '@rigclipper.ig');
  assert.equal(res.videos[2].views, 74200);

  // campaignTotalViews === 0 -> immediate empty list
  const zeroRes = applyUniversalVideoGate({
    candidates: [
      {
        id: 'v_ok',
        campaignId: 'camp_zero',
        platform: 'TikTok',
        videoUrl: 'https://www.tiktok.com/@creator/video/1',
        authorHandle: '@creator',
        caption: 'RigDirectors demo',
        hashtags: ['#rigdirectors'],
        views: 15000,
        likes: 400,
        comments: 10,
        publishedAt: '2026-11-24T00:00:00.000Z',
      } as RawCandidate,
    ],
    strictMatchTerms: ['RigDirectors'],
    promotedEntities: ['RigDirectors'],
    campaignTotalViews: 0,
    rules,
  });
  assert.deepEqual(zeroRes.videos, []);
});

test('4. Rule Separation & Ready-to-Post Compliance Kit: separates bioRule, exampleCaptions, pinnedCommentRule, and groupLinks with zero emojis', () => {
  const briefText = `
    Requirements:
    - Bio must say "The best animation tool is RigDirectors"
    - Pin a comment mentioning Rig Directors
    - Join Whop group: https://whop.com/rig-directors
    - Join Discord: https://discord.gg/rigdirectors

    Example captions:
    - "This Roblox animation tool saves me hours"
    - "Stop animating by hand, use RigDirectors"
  `;

  const deterministic = extractRulesDeterministically(briefText, 'doc');
  assert.equal(
    deterministic.bioRule?.requiredBioText,
    'The best animation tool is RigDirectors'
  );
  assert.equal(
    deterministic.pinnedCommentRule,
    'Pin a comment mentioning Rig Directors'
  );
  assert.ok(deterministic.groupLinks?.includes('https://whop.com/rig-directors'));
  assert.ok(deterministic.groupLinks?.includes('https://discord.gg/rigdirectors'));
  assert.ok(deterministic.exampleCaptions?.length === 2);
  assert.equal((deterministic.requiredPhrases || []).length, 0);

  const rules = mergeRules(deterministic, {});
  assert.equal(rules.requiredPhrases.length, 0);
  assert.ok(computeCampaignRulesCount({ rules }) >= 4);

  const mockCampaign: Campaign = {
    id: 'camp_kit',
    userId: 'u1',
    crCampaignId: 'rigdirectors',
    url: 'https://contentrewards.com/c/campaigns/rigdirectors',
    title: 'RigDirectors',
    summary: 'Promote Rig Directors.',
    status: 'done',
    startDateIsApprox: false,
    materialsLocked: false,
    cookieBlocked: false,
    diagnostics: [],
    rules,
    allowedPlatforms: ['tiktok', 'instagram'],
    materials: [],
    platformStats: [],
    videos: [],
    kpis: { viewsToBeat5th: 0, medianViews: 0, bestVideoViews: 0, avgEngagement: 0 },
    updatedAt: new Date().toISOString(),
  };

  const kit = buildReadyToPostCaption(mockCampaign, 'TikTok');
  assert.equal(kit.bioText, 'The best animation tool is RigDirectors');
  assert.ok(!kit.caption.includes('The best animation tool is RigDirectors'));
  assert.ok(kit.missingNotes.some((n) => n.includes('Rig Directors')));

  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  assert.equal(emojiRe.test(kit.caption), false);
  assert.equal(emojiRe.test(kit.bioText), false);
  assert.equal(emojiRe.test(kit.missingNotes.join(' ')), false);
});

test('5. Cache Invalidation & Display Sanitizer: rejects stale 0-view or over-ceiling cached campaigns', () => {
  const nowIso = new Date().toISOString();
  const staleCampaign: Campaign = {
    id: 'camp_stale',
    userId: 'u1',
    crCampaignId: 'rigdirectors',
    campaignSlug: 'rigdirectors',
    url: 'https://contentrewards.com/c/campaigns/rigdirectors',
    title: 'RigDirectors',
    summary: 'Valid non-shell summary describing RigDirectors animation rewards.',
    status: 'done',
    startDateIsApprox: false,
    materialsLocked: false,
    cookieBlocked: false,
    diagnostics: [],
    campaignTotalViews: 610400,
    strictMatchTerms: ['RigDirectors'],
    rules: {
      aiBanned: false,
      aiBanReasons: [],
      mandatoryHashtags: [],
      requiredPhrases: [],
      requiredHandles: [],
      requiredBioUrls: [],
      contentRules: [],
      prohibitedContent: [],
      otherRequirements: [],
    },
    materials: [],
    platformStats: [],
    videos: [
      {
        id: 'v_over',
        campaignId: 'camp_stale',
        platform: 'TikTok',
        videoUrl: 'https://www.tiktok.com/@venomx.blox/video/1',
        authorHandle: '@venomx.blox',
        caption: 'Roblox fail',
        hashtags: ['#roblox'],
        views: 6099862,
        likes: 100000,
        comments: 500,
        publishedAt: nowIso,
        engagementRate: 1.6,
        verificationTier: 'full_brief_match',
        matchExplanation: 'Stale test entry',
      },
      {
        id: 'v_zero',
        campaignId: 'camp_stale',
        platform: 'Instagram Reels',
        videoUrl: 'https://www.instagram.com/reel/abc/',
        authorHandle: '@zero',
        caption: 'RigDirectors test',
        hashtags: [],
        views: 0,
        likes: 0,
        comments: 0,
        publishedAt: nowIso,
        engagementRate: 0,
        verificationTier: 'full_brief_match',
        matchExplanation: 'Stale 0-view entry',
      },
    ],
    kpis: { viewsToBeat5th: 6099862, medianViews: 3000000, bestVideoViews: 6099862, avgEngagement: 1.6 },
    cachedAt: nowIso,
    updatedAt: nowIso,
  };

  const sanitized = sanitizeCampaignForDisplay(staleCampaign);
  assert.equal(sanitized.videos.length, 0);
  assert.equal(sanitized.kpis.bestVideoViews, 0);

  const fakeDb = {
    campaigns: [staleCampaign],
    campaignCache: {
      rigdirectors: {
        campaignSlug: 'rigdirectors',
        crCampaignId: 'rigdirectors',
        url: staleCampaign.url,
        title: staleCampaign.title,
        summary: staleCampaign.summary,
        allowedPlatforms: ['tiktok', 'instagram'],
        campaign: staleCampaign,
        cachedAt: nowIso,
      },
    },
  } as unknown as ClipfyDatabase;

  const cachedHit = findFreshCachedCampaignForSlug(fakeDb, 'rigdirectors', Date.now());
  assert.equal(cachedHit, undefined, 'Stale cache with 0-view or over-ceiling clips must be invalidated');
});
