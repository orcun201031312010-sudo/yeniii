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

    if (params.actorId === 'apify~instagram-hashtag-scraper') {
      // Simulate Apify hashtag scraper returning a hashtag container with nested latestPosts
      return {
        items: [
          {
            id: 'tag_container_1',
            name: 'crawfordlegacygroup',
            topPosts: [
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
                takenAtTimestamp: 1717243200, // Unix epoch seconds
                videoUrl: 'https://cdn.instagram.com/o1/v.mp4',
              },
            ],
            latestPosts: [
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
              },
              {
                // Image item with 0 views - must be filtered out
                id: 'latest_pic_3',
                shortCode: 'DC111222333',
                type: 'Image',
                caption: 'Photo banner',
                ownerUsername: 'someone',
                playCount: 0,
              },
            ],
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

  // Verify scraper was called with resultsLimit: 12 and clean hashtag slugs
  const igCall = apifyCalls.find((c) => c.actorId === 'apify~instagram-hashtag-scraper');
  assert.ok(igCall);
  assert.equal(igCall.input.resultsLimit, 12);
  assert.deepEqual(igCall.input.hashtags, [
    'crawfordlegacygroup',
    'cashonlyjon',
    'jonathancrawford',
  ]);

  // Verify nested posts were parsed
  assert.equal(res.videos.length, 2);
  const v1 = res.videos[0];
  assert.equal(v1.platform, 'Instagram Reels');
  assert.equal(v1.views, 85000);
  assert.equal(v1.authorHandle, '@clipper_alpha');
  assert.equal(v1.videoUrl, 'https://www.instagram.com/reel/DA123456789/');
  assert.ok(v1.publishedAt.startsWith('2024-06-01')); // 1717243200 seconds converted to ISO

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

test('2-Stage Cascading Discovery: triggers Stage 2 fallbackKeywords slugs when Stage 1 returns < 2 valid post-cutoff clips', async () => {
  const { runCompetitorDiscovery } = await import('./services/discovery');
  const { encryptSecret } = await import('./vault');

  const apifyCalls: Array<{ actorId: string; input: Record<string, unknown> }> = [];
  const mockApifyRunner = async (params: {
    actorId: string;
    token: string;
    input: Record<string, unknown>;
  }) => {
    apifyCalls.push({ actorId: params.actorId, input: params.input });

    if (params.actorId === 'apify~instagram-hashtag-scraper') {
      const tags = (params.input.hashtags as string[]) || [];
      if (tags.includes('brandnewtag')) {
        // Stage 1 yields 1 pre-cutoff clip (invalid) and 0 post-cutoff clips -> < 2 valid!
        return {
          items: [
            {
              shortCode: 'OLDREEL001',
              type: 'Video',
              productType: 'clips',
              caption: 'Old test #brandnewtag',
              ownerUsername: 'early_clipper',
              videoPlayCount: 90000,
              timestamp: '2026-01-01T00:00:00.000Z',
            },
          ],
        };
      }
      if (tags.includes('jonathancrawford') || tags.includes('sukilee')) {
        // Stage 2 yields 2 valid post-cutoff clips via fallbackKeywords slugs
        return {
          items: [
            {
              shortCode: 'STAGE2IG1',
              type: 'Video',
              productType: 'clips',
              caption: 'Jonathan Crawford wealth advice',
              ownerUsername: 'wealth_ig_1',
              videoPlayCount: 51000,
              timestamp: '2026-06-05T10:00:00.000Z',
            },
            {
              shortCode: 'STAGE2IG2',
              type: 'Video',
              productType: 'clips',
              caption: 'Suki Lee podcast breakdown',
              ownerUsername: 'wealth_ig_2',
              videoPlayCount: 38000,
              timestamp: '2026-06-06T12:00:00.000Z',
            },
          ],
        };
      }
    }

    if (params.actorId === 'clockworks~tiktok-scraper') {
      const tags = (params.input.hashtags as string[]) || [];
      if (tags.includes('brandnewtag')) {
        // Stage 1 returns 0 valid TikTok items -> triggers Stage 2
        return { items: [] };
      }
      // Stage 2 returns valid creator clip matching fallbackKeywords
      return {
        items: [
          {
            webVideoUrl: 'https://www.tiktok.com/@creator_clip/video/7555111222333444555',
            id: '7555111222333444555',
            text: 'Jonathan Crawford on Suki Lee podcast',
            authorMeta: { name: 'creator_clip' },
            playCount: 74000,
            diggCount: 3100,
            commentCount: 95,
            createTimeISO: '2026-06-06T15:00:00.000Z',
          },
        ],
      };
    }

    return { items: [] };
  };

  const result = await runCompetitorDiscovery({
    campaignId: 'camp-cascade-test',
    searchQueries: ['#brandnewtag'],
    strictMatchTerms: ['brandnewtag', 'Jonathan Crawford', 'Suki Lee'],
    searchStrategy: {
      primaryHashtags: ['brandnewtag'],
      fallbackKeywords: ['Jonathan Crawford', 'Suki Lee'],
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
    allowedPlatforms: ['tiktok', 'instagram'],
    startDate: '2026-06-01',
    systemConfig: {
      ...({} as any),
      apifyApiTokenEncrypted: encryptSecret('test_apify_cascade_token'),
    },
    apifyRunner: mockApifyRunner,
  });

  const igCalls = apifyCalls.filter((c) => c.actorId === 'apify~instagram-hashtag-scraper');
  const ttCalls = apifyCalls.filter((c) => c.actorId === 'clockworks~tiktok-scraper');

  assert.equal(igCalls.length, 2, 'Instagram should execute Stage 1 and Stage 2 fallback');
  assert.deepEqual(igCalls[0].input.hashtags, ['brandnewtag']);
  assert.deepEqual(igCalls[1].input.hashtags, ['jonathancrawford', 'sukilee']);
  assert.equal(igCalls[1].input.resultsLimit, 12);

  assert.equal(ttCalls.length, 2, 'TikTok should execute Stage 1 and Stage 2 fallback');
  assert.deepEqual(ttCalls[0].input.hashtags, ['brandnewtag']);
  assert.deepEqual(ttCalls[1].input.hashtags, ['jonathancrawford', 'sukilee']);
  assert.equal(ttCalls[1].input.resultsLimit, 12);

  assert.equal(result.videos.length, 3);
  assert.ok(result.videos.some((v) => v.platform === 'TikTok' && v.views === 74000));
  assert.ok(result.videos.some((v) => v.platform === 'Instagram Reels' && v.views === 51000));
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

