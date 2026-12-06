import test from 'node:test';
import assert from 'node:assert/strict';
import type { Campaign, CampaignRules, SystemConfig } from '../shared/types';
import {
  buildReadyToPostCaption,
  isDomainLikeHandle,
  sanitizeCampaignSearchStrategy,
  sanitizeComplianceKitHashtags,
  sanitizeComplianceKitMentions,
} from '../shared/engine';
import { normalizeGeminiCampaignAnalysis } from './gemini';
import { runCompetitorDiscovery } from './services/discovery';
import { encryptSecret } from './vault';

const BASE_SYSTEM_CONFIG: SystemConfig = {
  botStatus: 'not_configured',
  auto_join_enabled: false,
  telemetry: { geminiCalls: 0, crayoJobs: 0, cacheHits: 0 },
};

const EMPTY_RULES: CampaignRules = {
  aiBanned: false,
  aiBanReasons: [],
  mandatoryHashtags: [],
  requiredPhrases: [],
  requiredHandles: [],
  requiredBioUrls: [],
  contentRules: [],
  prohibitedContent: [],
  otherRequirements: [],
};

test('Stage 1 Sanitizer: Tradever finance campaign strips domains from validHandles & complianceKitMentions while preserving real social handles', () => {
  const normalized = normalizeGeminiCampaignAnalysis(
    {
      campaignTitle: 'Tradever Prop Firm Clipping',
      startDate: '2026-06-01',
      cpmRate: '$1.25 / 1K views',
      allowedPlatforms: ['tiktok', 'instagram', 'youtube'],
      subjectEntities: ['Tradever', 'Layth Banks'],
      promotedEntities: ['Tradever'],
      entitySearchTerms: ['Tradever', 'Tradever funding', 'Layth Banks'],
      entityHashtags: ['tradever'],
      broadCategories: ['trading', 'daytrading'],
      searchQueries: ['Tradever', 'Tradever funding'],
      strictMatchTerms: ['Tradever', 'tradeverfunding', 'laythbanks'],
      mandatoryHashtags: ['#ad', '#tradever', '#Trading', '#trading'],
      requiredCaptionPhrases: [],
      accountMentionsAndLinks: [
        '@tradeverfunding',
        '@laythbanks',
        'https://tradever.com',
        'tradever.io',
        'app.tradever.gg',
      ],
      cleanRules: ['Include @tradeverfunding in caption'],
      prohibited: ['No unrelated car edits or automotive drift clips'],
      sourceAssets: [],
      searchStrategy: {
        cleanSearchQueries: [
          'Tradever',
          'Tradever funding',
          '#tradever #trading #fyp',
          'best prop firm trading payouts challenge guide',
        ],
        cleanHashtags: ['#tradever', '#ad', '#trading', '#daytrading', '#fyp'],
        validHandles: [
          '@tradeverfunding',
          'laythbanks',
          'tradever.com',
          'https://tradever.io',
        ],
        topicFingerprint:
          'Videos must discuss or showcase Tradever prop firm trading, funded payouts, or Layth Banks trading setups.',
        complianceKitMentions: [
          '@tradeverfunding',
          'laythbanks',
          'tradever.com',
          'http://tradever.ai',
        ],
        complianceKitHashtags: ['#ad', '#tradever', '#Trading', '#trading', '#AD'],
        primaryHashtags: ['#tradever'],
        fallbackKeywords: ['Tradever', 'Tradever funding'],
        excludedNoiseTerms: ['trading', 'daytrading', 'ad', 'fyp'],
      },
    },
    { fallbackTitle: 'Tradever' }
  );

  const strategy = normalized.searchStrategy;
  assert.ok(strategy, 'searchStrategy should be populated');

  // cleanSearchQueries: max 3 words, zero '#'
  assert.ok((strategy.cleanSearchQueries || []).length >= 2);
  for (const q of strategy.cleanSearchQueries || []) {
    assert.equal(q.includes('#'), false, `Query must not contain #: ${q}`);
    assert.ok(q.split(/\s+/).length <= 3, `Query exceeds 3 words: ${q}`);
  }
  assert.deepEqual(strategy.cleanSearchQueries, [
    'Tradever',
    'Tradever funding',
    'Layth Banks',
  ]);

  // cleanHashtags: 1-2 unique brand-specific tags without '#', generic noise excluded
  assert.deepEqual(strategy.cleanHashtags, ['tradever', 'tradeverfunding']);

  // validHandles & complianceKitMentions: real handles only, never domains
  assert.deepEqual(strategy.validHandles, ['tradeverfunding', 'laythbanks']);
  assert.deepEqual(strategy.complianceKitMentions, [
    '@tradeverfunding',
    '@laythbanks',
  ]);
  for (const h of [
    ...(strategy.validHandles || []),
    ...(strategy.complianceKitMentions || []),
  ]) {
    assert.equal(isDomainLikeHandle(h), false, `Handle looks like domain: ${h}`);
  }

  // complianceKitHashtags: case-insensitively deduplicated
  assert.deepEqual(strategy.complianceKitHashtags, [
    '#ad',
    '#tradever',
    '#Trading',
  ]);

  assert.equal(/\p{Extended_Pictographic}/u.test(JSON.stringify(normalized)), false);
});

test('Stage 1 Sanitizer + Ready-to-Post Compliance Kit: Customuse Roblox campaign deduplicates hashtags case-insensitively with zero compound queries', () => {
  const strategy = sanitizeCampaignSearchStrategy(
    {
      cleanSearchQueries: [
        'Customuse',
        'Customuse Roblox',
        '#Customuse #robloxdev #roblox',
        'How to design Roblox avatar outfits fast',
      ],
      cleanHashtags: ['#Customuse', '#ad', '#roblox', '#fyp', '#shorts'],
      validHandles: ['@customuseapp', 'customuse.com', 'studio.customuse.gg'],
      topicFingerprint:
        'Clips must showcase Customuse 3D Roblox avatar or clothing creation.',
      complianceKitMentions: ['@customuseapp', 'customuse.io'],
      complianceKitHashtags: [
        '#ad',
        '#Customuse',
        '#robloxdev',
        '#roblox',
        '#ROBLOX',
        '#customuse',
      ],
    },
    {
      campaignTitle: 'Customuse Clipping',
      promotedEntities: ['Customuse'],
      mandatoryHashtags: ['#ad', '#Customuse', '#robloxdev', '#roblox'],
      requiredHandles: ['@customuseapp', 'customuse.com'],
    }
  );

  assert.deepEqual(strategy.cleanSearchQueries, ['Customuse', 'Customuse Roblox']);
  assert.deepEqual(strategy.cleanHashtags, ['customuse']);
  assert.deepEqual(strategy.validHandles, ['customuseapp']);
  assert.deepEqual(strategy.complianceKitMentions, ['@customuseapp']);
  assert.deepEqual(strategy.complianceKitHashtags, [
    '#ad',
    '#Customuse',
    '#robloxdev',
    '#roblox',
  ]);

  const campaign: Campaign = {
    id: 'camp-customuse',
    userId: 'u1',
    crCampaignId: 'customuse-clipping',
    url: 'https://contentrewards.com/c/campaigns/customuse-clipping',
    title: 'Customuse Clipping',
    summary: 'Clip Customuse Roblox skin tutorials.',
    status: 'done',
    startDateIsApprox: false,
    materialsLocked: false,
    diagnostics: [],
    allowedPlatforms: ['tiktok', 'youtube', 'instagram'],
    rules: {
      ...EMPTY_RULES,
      mandatoryHashtags: ['#ad', '#Customuse', '#robloxdev', '#roblox', '#ROBLOX'],
      requiredHandles: ['@customuseapp', 'customuse.com'],
    },
    searchStrategy: strategy,
    materials: [],
    platformStats: [],
    videos: [],
    kpis: {
      viewsToBeat5th: 0,
      medianViews: 0,
      bestVideoViews: 0,
      avgEngagement: 0,
    },
    updatedAt: '2026-06-10T00:00:00.000Z',
  };

  const ttKit = buildReadyToPostCaption(campaign, 'TikTok');
  assert.equal(ttKit.caption.includes('@customuseapp'), true);
  assert.equal(ttKit.caption.includes('#ad'), true);
  assert.equal(ttKit.caption.includes('#Customuse'), true);
  assert.equal(ttKit.caption.includes('#robloxdev'), true);
  // Ensure #roblox only appears once in caption
  assert.equal((ttKit.caption.match(/#roblox\b/gi) || []).length, 1);
  assert.equal(ttKit.caption.includes('customuse.com'), false);
  assert.equal(/\p{Extended_Pictographic}/u.test(ttKit.caption), false);

  const ytKit = buildReadyToPostCaption(campaign, 'YouTube Shorts');
  assert.equal((ytKit.caption.match(/#shorts\b/gi) || []).length, 1);
});

test('Stage 2 & Stage 3: Single batched Apify calls use verbatim cleanSearchQueries + all validHandles, Judge rejects tag-hijackers, preserves historical clips, and sorts strictly by views descending', async () => {
  const apifyCalls: Array<{ actorId: string; input: Record<string, unknown> }> = [];

  const mockApifyRunner = async (params: {
    actorId: string;
    token: string;
    input: Record<string, unknown>;
  }) => {
    apifyCalls.push({ actorId: params.actorId, input: params.input });

    if (params.actorId === 'clockworks~tiktok-scraper') {
      return {
        items: [
          {
            webVideoUrl: 'https://www.tiktok.com/@car_edit_spam/video/7000000000000000001',
            id: '7000000000000000001',
            text: 'BMW M4 drift edit #tradever #trading #bmwedits',
            authorMeta: { name: 'car_edit_spam' },
            playCount: 4_200_000,
            diggCount: 180_000,
            commentCount: 1200,
            createTimeISO: '2026-06-05T10:00:00.000Z',
          },
          {
            webVideoUrl: 'https://www.tiktok.com/@funded_clips_1/video/7000000000000000002',
            id: '7000000000000000002',
            text: 'Layth Banks explains Tradever funded payout scaling #tradever',
            authorMeta: { name: 'funded_clips_1' },
            playCount: 310_000,
            diggCount: 14_000,
            commentCount: 320,
            createTimeISO: '2026-06-04T10:00:00.000Z',
          },
          {
            // Repeat upload by same creator with lower views -> deduplicated cleanly
            webVideoUrl: 'https://www.tiktok.com/@funded_clips_1/video/7000000000000000003',
            id: '7000000000000000003',
            text: 'Layth Banks explains Tradever funded payout scaling #tradever',
            authorMeta: { name: 'funded_clips_1' },
            playCount: 45_000,
            diggCount: 1200,
            commentCount: 40,
            createTimeISO: '2026-06-04T12:00:00.000Z',
          },
        ],
      };
    }

    if (params.actorId === 'apify~instagram-scraper') {
      return {
        items: [
          {
            shortCode: 'IGVALID999',
            type: 'Video',
            productType: 'clips',
            caption: 'Historical Tradever funding recap with @tradeverfunding',
            ownerUsername: 'prop_clipper_ig',
            videoPlayCount: 890_000,
            likesCount: 22_000,
            commentsCount: 410,
            timestamp: '2026-06-06T09:00:00.000Z',
            url: 'https://www.instagram.com/reel/IGVALID999/',
          },
        ],
      };
    }

    if (params.actorId === 'streamers~youtube-scraper') {
      return {
        items: [
          {
            url: 'https://www.youtube.com/shorts/ytValid0011',
            id: 'ytValid0011',
            title: 'Tradever Challenge Payout Breakdown',
            description: 'How Tradever funding rules work for scalpers',
            channelUsername: 'shorts_trader',
            viewCount: 1_550_000,
            likes: 41_000,
            commentsCount: 620,
            date: '2026-06-07T08:00:00.000Z',
          },
        ],
      };
    }

    return { items: [] };
  };

  let judgeCalls = 0;
  let capturedTopicFingerprint = '';
  const mockGeminiJudge = async (params: {
    candidates: Array<{
      id: string;
      platform: string;
      authorHandle: string;
      caption: string;
      hashtags: string[];
      views: number;
      publishedAt: string;
    }>;
    campaignTitle: string;
    topicFingerprint: string;
    prohibitedRules?: string[];
  }) => {
    judgeCalls += 1;
    capturedTopicFingerprint = params.topicFingerprint;
    const decisions = new Map<
      string,
      { id: string; keep: boolean; reason: string }
    >();
    for (const c of params.candidates) {
      if (c.authorHandle.includes('car_edit_spam')) {
        decisions.set(c.id, {
          id: c.id,
          keep: false,
          reason: 'Off-topic car edit hijacking hashtag',
        });
      } else {
        decisions.set(c.id, {
          id: c.id,
          keep: true,
          reason: 'Authentic Tradever prop firm clip',
        });
      }
    }
    return { decisions, calledGemini: true };
  };

  const configWithApify: SystemConfig = {
    ...BASE_SYSTEM_CONFIG,
    apifyApiTokenEncrypted: encryptSecret('apify_test_token_123456'),
  };

  const result = await runCompetitorDiscovery({
    campaignId: 'camp-tradever-stage23',
    searchQueries: ['Tradever', 'Tradever funding'],
    strictMatchTerms: ['Tradever', 'Layth Banks'],
    promotedEntities: ['Tradever'],
    entitySearchTerms: ['Tradever', 'Tradever funding'],
    entityHashtags: ['tradever'],
    searchStrategy: {
      cleanSearchQueries: ['Tradever', 'Tradever funding'],
      cleanHashtags: ['tradever'],
      validHandles: ['tradeverfunding', 'laythbanks'],
      topicFingerprint:
        'Clips must showcase Tradever prop firm trading, funded accounts, or Layth Banks commentary.',
      complianceKitMentions: ['@tradeverfunding', '@laythbanks'],
      complianceKitHashtags: ['#ad', '#tradever'],
      primaryHashtags: ['tradever'],
      fallbackKeywords: ['Tradever', 'Tradever funding'],
      excludedNoiseTerms: ['trading'],
    },
    rules: {
      ...EMPTY_RULES,
      mandatoryHashtags: ['#ad', '#tradever'],
      requiredHandles: ['@tradeverfunding', '@laythbanks'],
      bioRule: {
        requiredBioText: 'Tradever Official Partner',
      },
      prohibitedContent: [{ text: 'No unrelated automotive car edits', source: 'brief' }],
    },
    allowedPlatforms: ['tiktok', 'instagram', 'youtube'],
    startDate: '2026-06-01',
    systemConfig: configWithApify,
    campaignContext: {
      title: 'Tradever Clipping',
      summary: 'Clip Layth Banks and Tradever prop firm insights.',
    },
    apifyRunner: mockApifyRunner as any,
    geminiJudgeRunner: mockGeminiJudge,
  });

  // Verify Stage 2 batching: 1 call per platform with verbatim queries & limits = 45
  const ttCalls = apifyCalls.filter((c) => c.actorId === 'clockworks~tiktok-scraper');
  const igCalls = apifyCalls.filter((c) => c.actorId === 'apify~instagram-scraper');
  const ytCalls = apifyCalls.filter((c) => c.actorId === 'streamers~youtube-scraper');
  assert.equal(ttCalls.length, 1);
  assert.equal(igCalls.length, 1);
  assert.equal(ytCalls.length, 1);

  assert.deepEqual(ttCalls[0].input.searchQueries, [
    'Tradever',
    'Tradever funding',
  ]);
  assert.deepEqual(ttCalls[0].input.hashtags, ['tradever']);
  assert.equal(ttCalls[0].input.resultsPerPage, 45);

  assert.deepEqual(igCalls[0].input.directUrls, [
    'https://www.instagram.com/explore/tags/tradever/',
    'https://www.instagram.com/tradeverfunding/tagged/',
    'https://www.instagram.com/laythbanks/tagged/',
  ]);
  assert.equal(igCalls[0].input.resultsLimit, 45);

  assert.deepEqual(ytCalls[0].input.searchQueries, [
    'Tradever',
    'Tradever funding',
  ]);

  // Verify Stage 3 judge executed once with topicFingerprint
  assert.equal(judgeCalls, 1);
  assert.equal(result.geminiCallCount, 1);
  assert.ok(capturedTopicFingerprint.includes('Tradever'));

  // Car edit spam (4.2M) must be rejected; historical IG clip without bio text must survive; repeat upload deduplicated; strictly sorted desc by views
  assert.equal(result.videos.length, 3);
  assert.equal(
    result.videos.some((v) => v.authorHandle === '@car_edit_spam'),
    false
  );
  assert.deepEqual(
    result.videos.map((v) => v.views),
    [1_550_000, 890_000, 310_000]
  );
  assert.equal(/\p{Extended_Pictographic}/u.test(JSON.stringify(result)), false);
});

test('Stage 2 YouTube public fallback & Hard Zero-View Gate remain intact', async () => {
  // 1. Public YouTube search fallback works when neither YOUTUBE_API_KEY nor Apify token is set
  let fallbackQueried: string[] = [];
  const ytFallbackResult = await runCompetitorDiscovery({
    campaignId: 'camp-yt-public-fallback',
    searchQueries: ['Customuse Roblox'],
    strictMatchTerms: ['Customuse'],
    promotedEntities: ['Customuse'],
    entitySearchTerms: ['Customuse', 'Customuse Roblox'],
    searchStrategy: {
      cleanSearchQueries: ['Customuse', 'Customuse Roblox'],
      cleanHashtags: ['customuse'],
      validHandles: ['customuseapp'],
      topicFingerprint: 'Videos showcasing Customuse Roblox outfits.',
      complianceKitMentions: ['@customuseapp'],
      complianceKitHashtags: ['#Customuse'],
      primaryHashtags: ['customuse'],
      fallbackKeywords: ['Customuse', 'Customuse Roblox'],
      excludedNoiseTerms: [],
    },
    rules: EMPTY_RULES,
    allowedPlatforms: ['youtube'],
    startDate: '2026-06-01',
    systemConfig: BASE_SYSTEM_CONFIG,
    campaignContext: {
      title: 'Customuse Clipping',
      summary: 'Customuse Roblox skins.',
    },
    ytWebFallbackRunner: async ({ queries }) => {
      fallbackQueried = queries;
      return [
        {
          id: 'yt_fallback_1',
          campaignId: 'camp-yt-public-fallback',
          platform: 'YouTube Shorts',
          authorHandle: '@roblox_creator',
          channelName: 'roblox_creator',
          videoUrl: 'https://www.youtube.com/shorts/abcDEF12345',
          title: 'Customuse Roblox skin tutorial #customuse',
          description: 'Made with Customuse Roblox',
          caption: 'Customuse Roblox skin tutorial #customuse',
          hashtags: ['#customuse'],
          publishedAt: '2026-06-08T00:00:00.000Z',
          views: 225_000,
          likes: 5400,
          comments: 110,
        },
      ];
    },
  });

  assert.deepEqual(fallbackQueried, ['Customuse', 'Customuse Roblox']);
  assert.equal(ytFallbackResult.videos.length, 1);
  assert.equal(ytFallbackResult.videos[0].views, 225_000);

  // 2. Hard Zero-View Gate: campaignTotalViews === 0 -> 0 clips & 0 scraper calls
  let scraperCalled = false;
  const zeroGateRes = await runCompetitorDiscovery({
    campaignId: 'camp-zero-gate',
    searchQueries: ['Customuse'],
    strictMatchTerms: ['Customuse'],
    campaignTotalViews: 0,
    rules: EMPTY_RULES,
    allowedPlatforms: ['tiktok', 'instagram', 'youtube'],
    systemConfig: {
      ...BASE_SYSTEM_CONFIG,
      apifyApiTokenEncrypted: encryptSecret('apify_test_token_123456'),
    },
    apifyRunner: async () => {
      scraperCalled = true;
      return { items: [] };
    },
  });

  assert.equal(scraperCalled, false);
  assert.equal(zeroGateRes.videos.length, 0);
});

test('Sanitize helpers exclude generic noise tags and non-social domains cleanly', () => {
  assert.deepEqual(
    sanitizeComplianceKitMentions([
      '@ValidUser',
      'https://customuse.com/app',
      'tradever.io',
      'layth.banks',
      '@validuser',
    ]),
    ['@ValidUser', '@layth.banks']
  );
  assert.deepEqual(
    sanitizeComplianceKitHashtags([
      '#ad',
      'Customuse',
      '#ROBLOX',
      '#roblox',
      '#AD',
    ]),
    ['#ad', '#Customuse', '#ROBLOX']
  );
});
