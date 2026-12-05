import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeGeminiCampaignAnalysis,
  parseCpmRateNumber,
} from './gemini';
import { applyUniversalVideoGate, type RawCandidate } from './services/discovery';

test('normalizeGeminiCampaignAnalysis cleans entities, stop-words, HTML entities, UI noise, CPM rate, and sourceAssets', () => {
  assert.equal(parseCpmRateNumber('$1.00 / 1K views'), 1);
  assert.equal(parseCpmRateNumber('$2.50 per 1,000'), 2.5);
  assert.equal(parseCpmRateNumber('N/A'), undefined);

  const normalized = normalizeGeminiCampaignAnalysis(
    {
      campaignTitle: 'ForgeGUI&#x27;s MCP Showcase &amp; Clipping Bounty',
      startDate: '2026-11-28',
      cpmRate: '$1.00 / 1K views',
      subjectEntities: [
        'ForgeGUI',
        'ForgeGUI MCP',
        'Showcase',
        'Clipping',
        'Bounty',
        'Mindset',
        'Motivation',
        'Viral',
        'Clips',
      ],
      searchQueries: [
        'ForgeGUI MCP',
        'ForgeGUI showcase',
        '#ForgeGUI',
        'Clips',
        '#viral',
      ],
      strictMatchTerms: [
        'ForgeGUI',
        'ForgeGUI MCP',
        '#ForgeGUI',
        'Showcase',
        'Viral',
        'Clipping',
      ],
      mandatoryHashtags: ['#ForgeGUI', '#x27', '#TikTok', '#MCP&#x27;'],
      requiredCaptionPhrases: [
        '"Try ForgeGUI MCP free" - Google Doc',
      ],
      accountMentionsAndLinks: [
        '@ForgeGUI',
        'https://forgegui.com/mcp',
      ],
      cleanRules: [
        'Google Doc',
        'See video',
        'Must demonstrate ForgeGUI MCP workflow clearly - Google Doc',
        'Must demonstrate ForgeGUI MCP workflow clearly',
        'Minimum 20 seconds runtime — See video',
      ],
      prohibited: [
        'Google Doc',
        'No misleading UI benchmarks — Campaign page',
      ],
      sourceAssets: [
        'https://drive.google.com/drive/folders/1ForgeGuiAssets',
        'https://youtu.be/abc123Forge',
      ],
    },
    {
      fallbackTitle: 'ForgeGUI Showcase',
      fallbackStartDate: '2026-11-20',
      rawUrlsInPageAndDocs: [
        'https://www.dropbox.com/sh/forgegui/raw-broll',
        'https://mega.nz/folder/ForgeMega123',
        'https://docs.google.com/document/d/1SomeBriefDoc/edit',
      ],
    }
  );

  assert.equal(normalized.campaignTitle, "ForgeGUI's MCP Showcase & Clipping Bounty");
  assert.equal(normalized.startDate, '2026-11-28');
  assert.equal(normalized.cpmRateText, '$1.00 / 1K views');
  assert.equal(normalized.cpmRateNumber, 1);

  // Stop-listed generic words must NEVER remain in subjectEntities or strictMatchTerms
  assert.deepEqual(normalized.subjectEntities, ['ForgeGUI', 'ForgeGUI MCP']);
  for (const banned of ['Showcase', 'Clipping', 'Bounty', 'Mindset', 'Motivation', 'Viral', 'Clips']) {
    assert.ok(
      !normalized.subjectEntities.some((e) => e.toLowerCase() === banned.toLowerCase()),
      `Generic word "${banned}" leaked into subjectEntities`
    );
    assert.ok(
      !normalized.strictMatchTerms.some((t) => t.toLowerCase() === banned.toLowerCase()),
      `Generic word "${banned}" leaked into strictMatchTerms`
    );
  }

  assert.ok(normalized.searchQueries.includes('ForgeGUI MCP'));
  assert.ok(!normalized.searchQueries.some((q) => q.toLowerCase() === 'clips'));
  assert.deepEqual(normalized.mandatoryHashtags, ['#ForgeGUI', '#MCP']);
  assert.deepEqual(normalized.requiredHandles, ['@ForgeGUI']);
  assert.equal(normalized.requiredBioUrls[0]?.url, 'https://forgegui.com/mcp');
  assert.equal(normalized.requiredPhrases[0]?.text, 'Try ForgeGUI MCP free');

  // UI noise ("Google Doc", "See video") must be stripped and deduplicated
  assert.deepEqual(
    normalized.cleanRules.map((r) => r.text),
    [
      'Must demonstrate ForgeGUI MCP workflow clearly',
      'Minimum 20 seconds runtime',
    ]
  );
  assert.deepEqual(
    normalized.prohibited.map((r) => r.text),
    ['No misleading UI benchmarks']
  );

  // Drive, YouTube watch/youtu.be, Dropbox, MEGA included; Google Doc excluded from sourceAssets
  const assetUrls = normalized.sourceAssets.map((a) => a.url);
  assert.ok(assetUrls.some((u) => u.includes('drive.google.com')));
  assert.ok(assetUrls.some((u) => u.includes('youtu.be')));
  assert.ok(assetUrls.some((u) => u.includes('dropbox.com')));
  assert.ok(assetUrls.some((u) => u.includes('mega.nz')));
  assert.ok(!assetUrls.some((u) => u.includes('docs.google.com')));
});

test('normalizeGeminiCampaignAnalysis handles multi-entity podcast & creator campaigns (Jason Wojo / HardScope)', () => {
  const hardScope = normalizeGeminiCampaignAnalysis(
    {
      campaignTitle: 'HardScope — Love & Justice Podcast Clipping',
      startDate: '2026-11-15',
      cpmRate: '$1.50 / 1K views',
      subjectEntities: ['Zach Justice', 'HardScope', 'Love & Justice', 'Podcast', 'Clips'],
      searchQueries: ['Zach Justice podcast clip', 'HardScope clip', 'Love & Justice clip'],
      strictMatchTerms: ['Zach Justice', 'HardScope', 'Love & Justice', '@zachjustice'],
      mandatoryHashtags: ['#HardScope'],
      requiredCaptionPhrases: [],
      accountMentionsAndLinks: ['@zachjustice', 'https://hardscope.tv'],
      cleanRules: ['Clip engaging Love & Justice podcast moments'],
      prohibited: ['No AI voiceovers'],
      sourceAssets: [],
    },
    { fallbackTitle: 'HardScope' }
  );

  assert.ok(hardScope.subjectEntities.includes('Zach Justice'));
  assert.ok(hardScope.subjectEntities.includes('HardScope'));
  assert.ok(hardScope.subjectEntities.includes('Love & Justice'));
  assert.equal(hardScope.aiBanned, true);
  assert.ok(hardScope.strictMatchTerms.includes('@zachjustice'));
});

test('applyUniversalVideoGate enforces publishedAt >= startDate and strictMatchTerms across title, description, channelName, tags with zero padding', () => {
  const strictMatchTerms = ['ForgeGUI', 'ForgeGUI MCP', '#ForgeGUI', '@ForgeGUI'];
  const startDate = '2026-12-01';

  const candidates: RawCandidate[] = [
    // Valid via title
    {
      id: 'v_title',
      campaignId: 'c_forge',
      platform: 'YouTube Shorts',
      authorHandle: '@devbuilder',
      channelName: 'Dev Builder',
      videoUrl: 'https://www.youtube.com/shorts/forgeTitle1',
      title: 'Building a React UI in 30s with ForgeGUI MCP',
      description: 'Tutorial demo',
      tags: ['coding', 'react'],
      caption: 'Building a React UI in 30s with ForgeGUI MCP',
      hashtags: [],
      publishedAt: '2026-12-01T08:00:00Z',
      views: 185_000,
      likes: 8_500,
      comments: 140,
    },
    // Valid via channelName (even without keyword in title/description)
    {
      id: 'v_channel',
      campaignId: 'c_forge',
      platform: 'TikTok',
      authorHandle: '@forgegui',
      channelName: 'ForgeGUI Official',
      videoUrl: 'https://www.tiktok.com/@forgegui/video/7441000000000000001',
      title: 'Watch this visual editor workflow',
      description: 'Drag and drop components live',
      tags: ['ui'],
      caption: 'Watch this visual editor workflow',
      hashtags: [],
      publishedAt: '2026-12-02T12:00:00Z',
      views: 420_000,
      likes: 21_000,
      comments: 410,
    },
    // Valid via tags only
    {
      id: 'v_tags',
      campaignId: 'c_forge',
      platform: 'Instagram Reels',
      authorHandle: '@frontend_tricks',
      channelName: 'Frontend Tricks',
      videoUrl: 'https://www.instagram.com/reel/DCxForgeTags1/',
      title: 'Fastest way to ship components',
      description: 'Save this workflow for later',
      tags: ['forgegui', 'devtools'],
      caption: 'Fastest way to ship components',
      hashtags: [],
      publishedAt: '2026-12-03T15:30:00Z',
      views: 92_000,
      likes: 3_400,
      comments: 65,
    },
    // Rejected: published BEFORE startDate (even though high views & matches term)
    {
      id: 'v_too_old',
      campaignId: 'c_forge',
      platform: 'YouTube Shorts',
      authorHandle: '@oldreview',
      channelName: 'Old Review',
      videoUrl: 'https://www.youtube.com/shorts/forgeOld999',
      title: 'ForgeGUI early preview',
      description: 'Early beta',
      tags: ['ForgeGUI'],
      caption: 'ForgeGUI early preview',
      hashtags: [],
      publishedAt: '2026-11-30T23:59:59Z',
      views: 2_500_000,
      likes: 100_000,
      comments: 2_000,
    },
    // Rejected: huge viral views after startDate, but does NOT match any strictMatchTerms
    {
      id: 'v_unrelated_viral',
      campaignId: 'c_forge',
      platform: 'TikTok',
      authorHandle: '@viral_showcase',
      channelName: 'Viral Showcase',
      videoUrl: 'https://www.tiktok.com/@viral_showcase/video/7441999999999999999',
      title: 'Top 5 AI coding tools showcase #viral #clipping #bounty',
      description: 'Amazing mindset and coding motivation',
      tags: ['showcase', 'viral', 'coding'],
      caption: 'Top 5 AI coding tools showcase #viral #clipping #bounty',
      hashtags: ['#viral', '#clipping', '#bounty'],
      publishedAt: '2026-12-02T10:00:00Z',
      views: 9_800_000,
      likes: 400_000,
      comments: 9_000,
    },
  ];

  const gated = applyUniversalVideoGate({
    candidates,
    startDate,
    strictMatchTerms,
  });

  // Must strictly return the 3 real matches sorted by viewCount descending, with ZERO padding
  assert.equal(gated.videos.length, 3);
  assert.deepEqual(
    gated.videos.map((v) => v.id),
    ['v_channel', 'v_title', 'v_tags']
  );
  assert.deepEqual(
    gated.videos.map((v) => v.views),
    [420_000, 185_000, 92_000]
  );
  assert.equal(gated.kpis.bestVideoViews, 420_000);
  assert.equal(gated.kpis.viewsToBeat5th, 92_000);
});

test('applyUniversalVideoGate excludes official brand handle and domain-slug accounts from Top 5 and Top-5 Entry Bar', () => {
  const gated = applyUniversalVideoGate({
    candidates: [
      {
        id: 'brand_official_1',
        campaignId: 'c_apex',
        platform: 'TikTok',
        authorHandle: '@apexhabitsapp',
        channelName: 'apexhabits.app',
        videoUrl: 'https://www.tiktok.com/@apexhabitsapp/video/7445000000001',
        title: 'ApexHabits official launch demo',
        description: 'Official ApexHabits app overview #useapexhabits #apexhabits',
        tags: ['#useapexhabits', '#apexhabits'],
        caption: 'Official ApexHabits app overview #useapexhabits #apexhabits',
        hashtags: ['#useapexhabits', '#apexhabits'],
        publishedAt: '2026-12-02T10:00:00Z',
        views: 1_500_000,
        likes: 90_000,
        comments: 1_200,
      },
      {
        id: 'clipper_third_party_1',
        campaignId: 'c_apex',
        platform: 'TikTok',
        authorHandle: '@productivity_clips',
        channelName: 'Productivity Clips',
        videoUrl: 'https://www.tiktok.com/@productivity_clips/video/7445000000002',
        title: '3 daily habits that stuck with ApexHabits',
        description: 'Built my routine with #useapexhabits #apexhabits',
        tags: ['#useapexhabits', '#apexhabits'],
        caption: '3 daily habits that stuck with ApexHabits #useapexhabits #apexhabits',
        hashtags: ['#useapexhabits', '#apexhabits'],
        publishedAt: '2026-12-03T10:00:00Z',
        views: 84_000,
        likes: 3_100,
        comments: 65,
      },
    ],
    startDate: '2026-12-01',
    strictMatchTerms: ['ApexHabits', '#useapexhabits', '#apexhabits'],
    rules: {
      aiBanned: false,
      aiBanReasons: [],
      mandatoryHashtags: ['#useapexhabits'],
      requiredPhrases: [],
      requiredHandles: ['@apexhabitsapp'],
      requiredBioUrls: [{ url: 'https://apexhabits.app', source: 'Campaign page' }],
      contentRules: [],
      prohibitedContent: [],
      otherRequirements: [],
    },
    campaignContext: {
      title: 'ApexHabits UGC',
      summary: 'Clip UGC reactions for apexhabits.app',
    },
  });

  assert.equal(gated.videos.length, 1);
  assert.equal(gated.videos[0].id, 'clipper_third_party_1');
  assert.equal(gated.kpis.bestVideoViews, 84_000);
  assert.equal(gated.kpis.viewsToBeat5th, 84_000);
});

