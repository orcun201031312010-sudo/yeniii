import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPriorityDiscoveryQueries,
  applyUniversalVideoGate,
  type RawCandidate,
} from './services/discovery';
import type { CampaignRules } from '../shared/types';

test('Discovery V5: Priority-first query builder prioritizes #tags, @mentions, and creator names while stripping bio noise', () => {
  const rules: CampaignRules = {
    aiBanned: false,
    aiBanReasons: [],
    mandatoryHashtags: ['#CrawfordLegacyGroup'],
    requiredHandles: ['@cashonlyjon'],
    requiredPhrases: [{ text: 'check bio for enrollment link', source: 'brief' }],
    requiredBioUrls: [{ url: 'https://university-enroll.com', source: 'brief' }],
    contentRules: [
      { text: 'Tag @cashonlyjon in caption and use #CrawfordLegacyGroup', source: 'brief' },
      { text: 'Must include enrollment link in their bio: university-enroll.com', source: 'brief' },
    ],
    prohibitedContent: [],
    otherRequirements: [],
  };

  const queries = buildPriorityDiscoveryQueries({
    rules,
    searchQueries: [
      '#CrawfordLegacyGroup',
      '@cashonlyjon',
      'Jonathan Crawford',
      'enrollment link in their bio',
      'university-enroll',
      'crawford university',
    ],
    strictMatchTerms: [
      'CrawfordLegacyGroup',
      'cashonlyjon',
      'Jonathan Crawford',
      'university',
      'enrollment link',
    ],
    campaignContext: {
      title: 'Millionaire Viral Clipping',
      summary: 'Host Jonathan Crawford teaches wealth building. Put enrollment link in their bio.',
    },
  });

  // 1. Mandatory #hashtags first
  assert.equal(queries.hashtagSlugs[0], 'crawfordlegacygroup');

  // 2. Mandatory @mentions second
  assert.equal(queries.handleSlugs[0], 'cashonlyjon');

  // 3. Exact host/creator name third
  assert.equal(queries.creatorNames[0], 'Jonathan Crawford');

  // Clean alphanumeric slugs without # or spaces for Instagram hashtag scraper
  assert.deepEqual(queries.igHashtagSlugs, [
    'crawfordlegacygroup',
    'cashonlyjon',
    'jonathancrawford',
  ]);

  // Priority ordered queries
  assert.equal(queries.orderedSearchQueries[0], '#crawfordlegacygroup');
  assert.equal(queries.orderedSearchQueries[1], '@cashonlyjon');
  assert.equal(queries.orderedSearchQueries[2], 'Jonathan Crawford');

  // Noisy words and bio link sentences must be completely stripped
  assert.equal(
    queries.orderedSearchQueries.some((q) =>
      /university|enrollment|in\s+their\s+bio|link/i.test(q)
    ),
    false
  );
  assert.equal(
    queries.igHashtagSlugs.some((s) => s.includes('university') || s.includes('enroll')),
    false
  );
});

test('Discovery V5: Instagram parser extracts from nested latestPosts/topPosts, maps fields, and rejects non-video items', async () => {
  const { runCompetitorDiscovery } = await import('./services/discovery');
  const { encryptSecret } = await import('./vault');

  const apifyCalls: Array<{ actorId: string; input: Record<string, unknown> }> = [];

  const mockApifyRunner = async (params: {
    actorId: string;
    token: string;
    input: Record<string, unknown>;
  }) => {
    apifyCalls.push({ actorId: params.actorId, input: params.input });

    if (params.actorId === 'apify~instagram-scraper') {
      return {
        items: [
          {
            id: 'top_reel_1',
            shortCode: 'DA123456789',
            type: 'Video',
            productType: 'clips',
            caption: 'How Jonathan Crawford scaled #CrawfordLegacyGroup @cashonlyjon',
            ownerUsername: 'clipper_alpha',
            videoPlayCount: 85000,
            likesCount: 3200,
            commentsCount: 140,
            timestamp: '2026-06-03T14:30:00.000Z',
            url: 'https://www.instagram.com/reel/DA123456789/',
          },
          {
            id: 'latest_reel_2',
            shortCode: 'DB987654321',
            type: 'Video',
            productType: 'clips',
            caption: 'Watch @cashonlyjon breakdown wealth #CrawfordLegacyGroup',
            ownerUsername: 'clipper_beta',
            playCount: 45000,
            likesCount: 1900,
            commentsCount: 60,
            timestamp: '2026-06-03T14:30:00.000Z',
            url: 'https://www.instagram.com/reel/DB987654321/',
          },
        ],
      };
    }

    return { items: [] };
  };

  const rules: CampaignRules = {
    aiBanned: false,
    aiBanReasons: [],
    mandatoryHashtags: ['#CrawfordLegacyGroup'],
    requiredHandles: ['@cashonlyjon'],
    requiredPhrases: [],
    requiredBioUrls: [],
    contentRules: [],
    prohibitedContent: [],
    otherRequirements: [],
  };

  const res = await runCompetitorDiscovery({
    campaignId: 'camp-crawford-test',
    searchQueries: ['#CrawfordLegacyGroup', '@cashonlyjon'],
    strictMatchTerms: ['crawfordlegacygroup', 'cashonlyjon', 'Jonathan Crawford'],
    rules,
    allowedPlatforms: ['instagram'],
    systemConfig: {
      ...({} as any),
      apifyApiTokenEncrypted: encryptSecret('test_token'),
    },
    apifyRunner: mockApifyRunner,
  });

  // Verify scraper was called with resultsLimit: 45 and directUrls
  const igCall = apifyCalls.find((c) => c.actorId === 'apify~instagram-scraper');
  assert.ok(igCall);
  assert.equal(igCall.input.resultsLimit, 45);
  assert.ok(
    (igCall.input.directUrls as string[]).some((u) => u.includes('crawfordlegacygroup'))
  );

  // Verify nested posts were parsed
  assert.equal(res.videos.length, 2);
  const v1 = res.videos[0];
  assert.equal(v1.platform, 'Instagram Reels');
  assert.equal(v1.views, 85000);
  assert.equal(v1.authorHandle, '@clipper_alpha');
  assert.equal(v1.videoUrl, 'https://www.instagram.com/reel/DA123456789/');
  assert.ok(v1.publishedAt.startsWith('2026-06-03'));

  const v2 = res.videos[1];
  assert.equal(v2.views, 45000);
  assert.equal(v2.authorHandle, '@clipper_beta');
  assert.equal(v2.videoUrl, 'https://www.instagram.com/reel/DB987654321/');
});

test('Discovery V5: Campaign signal scoring boosts #CrawfordLegacyGroup/@cashonlyjon and discards @crawforduniversity false positive', () => {
  const rules: CampaignRules = {
    aiBanned: false,
    aiBanReasons: [],
    mandatoryHashtags: ['#CrawfordLegacyGroup'],
    requiredHandles: ['@cashonlyjon'],
    requiredPhrases: [],
    requiredBioUrls: [],
    contentRules: [],
    prohibitedContent: [],
    otherRequirements: [],
  };

  const rawCandidates: RawCandidate[] = [
    {
      // False positive: campus video with high views but NO campaign signals
      id: 'tt_campus_fake',
      campaignId: 'crawford-camp',
      platform: 'TikTok',
      videoUrl: 'https://www.tiktok.com/@crawforduniversity/video/1234567890123456789',
      authorHandle: '@crawforduniversity',
      channelName: 'Crawford University Official',
      title: 'Graduation ceremony highlights at Crawford University',
      description: 'Campus life at crawford university',
      caption: 'Graduation day at Crawford University #campus #university',
      tags: ['crawford', 'university', 'campus'],
      hashtags: ['#campus', '#university'],
      publishedAt: '2026-06-02T10:00:00.000Z',
      views: 750000,
      likes: 50000,
      comments: 1200,
    },
    {
      // Real clipper video with campaign handle and hashtag
      id: 'tt_real_clipper',
      campaignId: 'crawford-camp',
      platform: 'TikTok',
      videoUrl: 'https://www.tiktok.com/@moneymindset/video/9876543210987654321',
      authorHandle: '@moneymindset',
      channelName: 'Money Mindset Clips',
      title: 'Jonathan Crawford shares secret wealth rule',
      description: 'Check @cashonlyjon #CrawfordLegacyGroup',
      caption: 'Wealth wisdom from @cashonlyjon #CrawfordLegacyGroup',
      tags: ['wealth', 'money'],
      hashtags: ['#CrawfordLegacyGroup'],
      publishedAt: '2026-06-02T12:00:00.000Z',
      views: 32000,
      likes: 2400,
      comments: 80,
    },
    {
      // Real clipper on Instagram
      id: 'ig_real_clipper',
      campaignId: 'crawford-camp',
      platform: 'Instagram Reels',
      videoUrl: 'https://www.instagram.com/reel/DXYZ1234567/',
      authorHandle: '@dailywealth',
      channelName: 'Daily Wealth',
      title: 'How to scale your business with Jonathan Crawford',
      description: 'Follow @cashonlyjon',
      caption: 'Scaling tips with @cashonlyjon #CrawfordLegacyGroup',
      tags: ['business'],
      hashtags: ['#CrawfordLegacyGroup'],
      publishedAt: '2026-06-02T14:00:00.000Z',
      views: 28000,
      likes: 1800,
      comments: 45,
    },
  ];

  const gated = applyUniversalVideoGate({
    candidates: rawCandidates,
    startDate: '2026-06-01',
    strictMatchTerms: ['CrawfordLegacyGroup', 'cashonlyjon', 'Jonathan Crawford'],
    rules,
    campaignContext: {
      title: 'Millionaire Viral Clipping',
      summary: 'Jonathan Crawford wealth clips',
    },
  });

  // Verify false-positive campus video was discarded
  assert.equal(
    gated.videos.some((v) => v.authorHandle === '@crawforduniversity'),
    false,
    '@crawforduniversity must be discarded because it has zero campaign signals'
  );

  // Verify real clipper videos were matched
  assert.equal(gated.videos.length, 2);
  assert.equal(gated.videos[0].authorHandle, '@moneymindset');
  assert.equal(gated.videos[1].authorHandle, '@dailywealth');

  // Verify match explanation has ZERO emojis
  for (const v of gated.videos) {
    const hasEmoji = /[\u{1F300}-\u{1F9FF}]/u.test(v.matchExplanation);
    assert.equal(hasEmoji, false, `matchExplanation must contain ZERO emojis: ${v.matchExplanation}`);
    assert.ok(v.matchExplanation.includes('Matched "'));
  }
});

test('Search Query Architect: normalizeGeminiCampaignAnalysis builds clean searchStrategy and strips bio-link noise & emojis', async () => {
  const { normalizeGeminiCampaignAnalysis } = await import('./gemini');

  const normalized = normalizeGeminiCampaignAnalysis(
    {
      campaignTitle: 'Millionaire Viral Clipping',
      startDate: '2026-06-01',
      cpmRate: '$1.50 / 1K views',
      allowedPlatforms: ['tiktok', 'instagram', 'youtube'],
      subjectEntities: ['Jonathan Crawford', 'Suki Lee', 'University', 'Enrollment Link'],
      searchQueries: ['#CrawfordLegacyGroup', '@cashonlyjon', 'university-enroll'],
      strictMatchTerms: ['CrawfordLegacyGroup', 'cashonlyjon', 'Jonathan Crawford', 'bio'],
      mandatoryHashtags: ['#CrawfordLegacyGroup'],
      requiredCaptionPhrases: [],
      accountMentionsAndLinks: ['@cashonlyjon', 'https://university-enroll.com'],
      cleanRules: ['Include enrollment link in their bio'],
      prohibited: ['No AI voiceovers'],
      sourceAssets: [],
      searchStrategy: {
        primaryHashtags: ['#CrawfordLegacyGroup', '@cashonlyjon', 'Jonathan Crawford', 'university'],
        fallbackKeywords: ['Jonathan Crawford', 'Suki Lee', 'enrollment link'],
        excludedNoiseTerms: ['university', 'enroll', 'bio', 'link', 'clipping', 'viral'],
      },
    },
    { fallbackTitle: 'Millionaire Viral Clipping' }
  );

  assert.deepEqual(normalized.searchStrategy?.primaryHashtags, [
    'crawfordlegacygroup',
    'cashonlyjon',
    'jonathancrawford',
  ]);
  assert.deepEqual(normalized.searchStrategy?.fallbackKeywords, [
    'Jonathan Crawford',
    'Suki Lee',
  ]);
  assert.ok(normalized.searchStrategy?.excludedNoiseTerms.includes('university'));
  assert.ok(normalized.searchStrategy?.excludedNoiseTerms.includes('enroll'));
  assert.equal(
    normalized.subjectEntities.some((e) => /university|enroll/i.test(e)),
    false
  );
  assert.equal(
    /\p{Extended_Pictographic}/u.test(JSON.stringify(normalized.searchStrategy)),
    false
  );
});

test('Single-Call Discovery: executes strictly 1 Apify actor call per platform with resultsLimit: 45 and no retry loops', async () => {
  const { runCompetitorDiscovery } = await import('./services/discovery');
  const { encryptSecret } = await import('./vault');

  const apifyCalls: Array<{ actorId: string; input: Record<string, unknown> }> = [];
  const mockApifyRunner = async (params: {
    actorId: string;
    token: string;
    input: Record<string, unknown>;
  }) => {
    apifyCalls.push({ actorId: params.actorId, input: params.input });
    return {
      items: [
        {
          shortCode: 'SINGLECALL1',
          type: 'Video',
          productType: 'clips',
          caption: 'Jonathan Crawford wealth advice #brandnewtag',
          ownerUsername: 'wealth_ig_1',
          videoPlayCount: 51000,
          timestamp: '2026-06-05T10:00:00.000Z',
          url: 'https://www.instagram.com/reel/SINGLECALL1/',
        },
      ],
    };
  };

  const result = await runCompetitorDiscovery({
    campaignId: 'camp-single-call-test',
    searchQueries: ['#brandnewtag'],
    strictMatchTerms: ['brandnewtag', 'Jonathan Crawford'],
    searchStrategy: {
      primaryHashtags: ['brandnewtag'],
      fallbackKeywords: ['Jonathan Crawford'],
      excludedNoiseTerms: ['university', 'enroll', 'bio', 'link', 'clipping', 'viral'],
    },
    rules: {
      aiBanned: false,
      aiBanReasons: [],
      mandatoryHashtags: ['#brandnewtag'],
      requiredPhrases: [],
      requiredHandles: [],
      requiredBioUrls: [],
      contentRules: [],
      prohibitedContent: [],
      otherRequirements: [],
    },
    allowedPlatforms: ['instagram'],
    startDate: '2026-06-01',
    systemConfig: {
      ...({} as any),
      apifyApiTokenEncrypted: encryptSecret('test_apify_token'),
    },
    apifyRunner: mockApifyRunner,
  });

  const igCalls = apifyCalls.filter((c) => c.actorId === 'apify~instagram-scraper');
  assert.equal(igCalls.length, 1, 'Instagram should execute strictly 1 Apify call (no 2nd-pass loops)');
  assert.equal(igCalls[0].input.resultsLimit, 45);
  assert.equal(igCalls[0].input.maxItems, 45);
  assert.equal(result.videos.length, 1);
});

test('Relevance Guard: discards clips matching ONLY excludedNoiseTerms without primaryHashtags or fallbackKeywords', () => {
  const gated = applyUniversalVideoGate({
    candidates: [
      {
        id: 'noise_only_1',
        campaignId: 'c_guard',
        platform: 'TikTok',
        videoUrl: 'https://www.tiktok.com/@uni_portal/video/7400000000000000001',
        authorHandle: '@uni_portal',
        channelName: 'University Enrollment Hub',
        title: 'Best university enrollment link in bio clipping viral tips',
        description: 'Check link in bio for university enroll details',
        tags: ['university', 'enroll', 'bio', 'viral'],
        caption: 'University enroll link in bio',
        hashtags: ['#university', '#viral'],
        publishedAt: '2026-06-05T12:00:00.000Z',
        views: 990000,
        likes: 40000,
        comments: 500,
      },
      {
        id: 'valid_app_1',
        campaignId: 'c_guard',
        platform: 'Instagram Reels',
        videoUrl: 'https://www.instagram.com/reel/DGUARDVALID1/',
        authorHandle: '@productivity_clipper',
        channelName: 'Productivity Clipper',
        title: 'Testing ForgeGUI workflow live',
        description: 'Built using #forgeguiapp',
        tags: ['forgegui'],
        caption: 'Testing #forgeguiapp',
        hashtags: ['#forgeguiapp'],
        publishedAt: '2026-06-05T13:00:00.000Z',
        views: 24000,
        likes: 900,
        comments: 30,
      },
    ],
    startDate: '2026-06-01',
    strictMatchTerms: ['ForgeGUI', 'university', 'enroll', 'bio', 'viral'],
    searchStrategy: {
      primaryHashtags: ['forgeguiapp'],
      fallbackKeywords: ['ForgeGUI'],
      excludedNoiseTerms: ['university', 'enroll', 'bio', 'link', 'clipping', 'viral'],
    },
  });

  assert.equal(gated.videos.length, 1);
  assert.equal(gated.videos[0].authorHandle, '@productivity_clipper');
  assert.equal(/\p{Extended_Pictographic}/u.test(gated.videos[0].matchExplanation), false);
});

