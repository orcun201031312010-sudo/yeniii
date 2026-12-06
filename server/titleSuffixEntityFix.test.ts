import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractCleanEntityTermsFromTitle,
  formatCampaignDisplayEntityTerms,
  hasStripWorthyTitleSuffix,
  stripAgencyNoiseFromTitle,
} from '../shared/engine';
import type { Campaign, CampaignRules, SystemConfig } from '../shared/types';
import { normalizeGeminiCampaignAnalysis } from './gemini';
import {
  applyUniversalVideoGate,
  buildPriorityDiscoveryQueries,
  runCompetitorDiscovery,
  type RawCandidate,
} from './services/discovery';
import { findFreshCachedCampaignForSlug } from './routes/campaignsAndCopilot';
import type { ClipfyDatabase } from './db';
import { encryptSecret } from './vault';

const SYSTEM_CFG: SystemConfig = {
  auto_join_enabled: false,
  apifyApiTokenEncrypted: encryptSecret('test_apify_token'),
  botPool: [],
  botStatus: 'not_configured',
  researchCooldownSeconds: 0,
};

test('1. Strips descriptive campaign title suffixes while preserving clean entities', () => {
  assert.equal(stripAgencyNoiseFromTitle('Jo Koy: Comedy Special'), 'Jo Koy');
  assert.equal(
    stripAgencyNoiseFromTitle('Roblox App Clipping | Rig Directors'),
    'Rig Directors'
  );
  assert.equal(stripAgencyNoiseFromTitle('Acme Studio | Wave 1'), 'Acme Studio');
  assert.equal(stripAgencyNoiseFromTitle('Brand Bounty'), 'Brand');
  assert.equal(stripAgencyNoiseFromTitle('Ninja X ViralClips®'), 'Ninja');

  assert.equal(hasStripWorthyTitleSuffix('Jo Koy: Comedy Special'), true);
  assert.equal(hasStripWorthyTitleSuffix('Roblox App Clipping | Rig Directors'), true);
  assert.deepEqual(extractCleanEntityTermsFromTitle('Jo Koy: Comedy Special'), ['Jo Koy']);
});

test('2. Gemini normalization extracts entitySearchTerms & entityHashtags and strips literal suffixed campaign titles', () => {
  const jokoy = normalizeGeminiCampaignAnalysis(
    {
      campaignTitle: 'Jo Koy: Comedy Special',
      startDate: '2026-10-01',
      cpmRate: '$1.75 / 1K views',
      allowedPlatforms: ['instagram'],
      promotedEntities: ['Jo Koy: Comedy Special', 'Jo Koy', 'Blue in the Face'],
      entitySearchTerms: [
        'Jo Koy: Comedy Special',
        'Jo Koy',
        'Blue in the Face',
        'Jo Koy Netflix',
        'Jo Koy Blue in the Face',
      ],
      entityHashtags: ['jokoy', 'blueintheface', 'jokoycomedy'],
      broadCategories: ['comedy'],
      subjectEntities: ['Jo Koy: Comedy Special', 'Jo Koy', 'Blue in the Face'],
      searchQueries: [
        'Jo Koy: Comedy Special',
        'Jo Koy',
        'Blue in the Face',
        'Jo Koy Netflix',
      ],
      strictMatchTerms: ['Jo Koy: Comedy Special', 'Jo Koy', 'Blue in the Face'],
      mandatoryHashtags: [],
      requiredCaptionPhrases: ['Blue in the Face'],
      accountMentionsAndLinks: [],
      cleanRules: ['No hashtags or tags needed', 'Instagram Reels only'],
      prohibited: ['No "reupload" without commentary'],
      sourceAssets: [],
      searchStrategy: {
        primaryHashtags: ['jokoy', 'blueintheface', 'jokoycomedy'],
        fallbackKeywords: ['Jo Koy: Comedy Special', 'Jo Koy', 'Blue in the Face'],
        excludedNoiseTerms: ['comedy', 'special', 'clipping'],
      },
    },
    { fallbackTitle: 'Jo Koy: Comedy Special' }
  );

  assert.equal(
    jokoy.entitySearchTerms.some((t) => /jo koy:\s*comedy special/i.test(t)),
    false,
    'Raw suffixed title must never appear in entitySearchTerms'
  );
  assert.ok(jokoy.entitySearchTerms.includes('Jo Koy'));
  assert.ok(jokoy.entitySearchTerms.includes('Blue in the Face'));
  assert.ok(jokoy.entitySearchTerms.includes('Jo Koy Netflix'));
  assert.ok(jokoy.entitySearchTerms.includes('Jo Koy Blue in the Face'));
  assert.deepEqual(jokoy.entityHashtags, ['jokoy', 'blueintheface', 'jokoycomedy']);
  assert.equal(
    jokoy.searchQueries.some((q) => /jo koy:\s*comedy special/i.test(q)),
    false
  );
  assert.equal(
    jokoy.strictMatchTerms.some((t) => /jo koy:\s*comedy special/i.test(t)),
    false
  );

  const rig = normalizeGeminiCampaignAnalysis(
    {
      campaignTitle: 'Roblox App Clipping | Rig Directors',
      cpmRate: '$1.00',
      allowedPlatforms: ['tiktok', 'instagram'],
      promotedEntities: ['RigDirectors', 'Rig Directors'],
      entitySearchTerms: ['RigDirectors', 'Rig Directors'],
      entityHashtags: ['rigdirectors'],
      broadCategories: ['roblox', 'gaming'],
      subjectEntities: ['RigDirectors', 'Rig Directors'],
      searchQueries: ['Roblox App Clipping | Rig Directors', 'RigDirectors', 'Rig Directors'],
      strictMatchTerms: ['Roblox App Clipping | Rig Directors', 'RigDirectors', 'Rig Directors'],
      mandatoryHashtags: [],
      requiredCaptionPhrases: [],
      accountMentionsAndLinks: [],
      cleanRules: [],
      prohibited: [],
      sourceAssets: [],
    },
    { fallbackTitle: 'Roblox App Clipping | Rig Directors' }
  );

  assert.deepEqual(rig.entitySearchTerms, ['RigDirectors', 'Rig Directors']);
  assert.deepEqual(rig.entityHashtags, ['rigdirectors']);
  assert.equal(
    rig.searchQueries.some((q) => /roblox app clipping/i.test(q)),
    false
  );
});

test('3. Instagram Reels runs single batched directUrls lookup with primaryTags', async () => {
  const directUrlCalls: string[][] = [];
  const keywordQueriesCalled: string[][] = [];

  const mockApifyRunner = async (params: {
    actorId: string;
    input: Record<string, unknown>;
  }) => {
    if (params.actorId === 'apify~instagram-scraper') {
      directUrlCalls.push((params.input.directUrls as string[]) || []);
    }
    return { items: [] };
  };

  const mockIgKeywordFallback = async (params: {
    campaignId: string;
    queries: string[];
  }): Promise<RawCandidate[]> => {
    keywordQueriesCalled.push(params.queries);
    return [
      {
        id: 'ig_kw_1',
        campaignId: params.campaignId,
        platform: 'Instagram Reels',
        videoUrl: 'https://www.instagram.com/reel/JokoyStandup1/',
        authorHandle: '@standupdaily',
        caption: 'Jo Koy crowd work clip that broke the room',
        hashtags: [],
        views: 1_250_000,
        likes: 64_000,
        comments: 920,
        publishedAt: '2026-10-15T12:00:00.000Z',
      },
      {
        id: 'ig_kw_2',
        campaignId: params.campaignId,
        platform: 'Instagram Reels',
        videoUrl: 'https://www.instagram.com/reel/BlueFaceClip2/',
        authorHandle: '@netflixlaughs',
        caption: 'Blue in the Face joke from the new Netflix special',
        hashtags: [],
        views: 890_000,
        likes: 41_000,
        comments: 530,
        publishedAt: '2026-10-18T14:00:00.000Z',
      },
      {
        id: 'ig_kw_prohibited',
        campaignId: params.campaignId,
        platform: 'Instagram Reels',
        videoUrl: 'https://www.instagram.com/reel/BadReupload3/',
        authorHandle: '@spamclipper',
        caption: 'Jo Koy full reupload copy paste',
        hashtags: [],
        views: 999_000,
        likes: 100,
        comments: 5,
        publishedAt: '2026-10-19T14:00:00.000Z',
      },
    ];
  };

  const rules: CampaignRules = {
    aiBanned: false,
    aiBanReasons: [],
    mandatoryHashtags: [],
    requiredPhrases: [{ text: 'Blue in the Face', source: 'Campaign brief' }],
    requiredHandles: [],
    requiredBioUrls: [],
    contentRules: [{ text: 'No hashtags or tags needed', source: 'Campaign brief' }],
    prohibitedContent: [{ text: 'No "reupload" clips allowed', source: 'Campaign brief' }],
    otherRequirements: [],
  };

  const res = await runCompetitorDiscovery({
    campaignId: 'camp_jokoy_test',
    searchQueries: ['Jo Koy', 'Blue in the Face', 'Jo Koy Netflix'],
    strictMatchTerms: ['Jo Koy', 'Blue in the Face', 'jokoy', 'blueintheface'],
    promotedEntities: ['Jo Koy', 'Blue in the Face'],
    entitySearchTerms: ['Jo Koy', 'Blue in the Face', 'Jo Koy Netflix', 'Jo Koy Blue in the Face'],
    entityHashtags: ['jokoy', 'blueintheface', 'jokoycomedy'],
    campaignTotalViews: 10_100_000,
    rules,
    allowedPlatforms: ['instagram'],
    startDate: '2026-10-01',
    systemConfig: SYSTEM_CFG,
    campaignContext: {
      title: 'Jo Koy: Comedy Special',
      summary: 'Clip Jo Koy Blue in the Face standup moments on Instagram Reels. No hashtags or tags needed.',
    },
    apifyRunner: mockApifyRunner as never,
    igWebFallbackRunner: mockIgKeywordFallback,
  });

  assert.ok(directUrlCalls.length >= 1, 'Instagram Apify scraper should run with directUrls');
  assert.ok(directUrlCalls[0].some((u) => u.includes('jokoy')));
  assert.ok(directUrlCalls[0].some((u) => u.includes('blueintheface')));

  // Should return the 2 valid Reels (excluding the "reupload" prohibited clip),
  // even though neither Reel contains the literal string "Jo Koy: Comedy Special"
  assert.equal(res.videos.length, 2);
  assert.equal(res.videos[0].authorHandle, '@standupdaily');
  assert.equal(res.videos[1].authorHandle, '@netflixlaughs');
  assert.equal(res.videos[1].verificationTier, 'full_brief_match');
  assert.equal(res.videos[0].verificationTier, 'tag_date_near_match');

  // Verify zero emojis in matchExplanation
  for (const v of res.videos) {
    assert.equal(/\p{Extended_Pictographic}/u.test(v.matchExplanation), false);
  }
});

test('4. Priority queries never emit raw "Jo Koy: Comedy Special" & applyUniversalVideoGate enforces rules without literal title match', () => {
  const priority = buildPriorityDiscoveryQueries({
    campaignContext: {
      title: 'Jo Koy: Comedy Special',
      summary: 'Promote Jo Koy Blue in the Face',
    },
    entitySearchTerms: ['Jo Koy', 'Blue in the Face', 'Jo Koy Netflix'],
    entityHashtags: ['jokoy', 'blueintheface', 'jokoycomedy'],
    promotedEntities: ['Jo Koy'],
  });

  assert.equal(
    priority.orderedSearchQueries.some((q) => /comedy special/i.test(q)),
    false
  );
  assert.equal(
    priority.igSearchTerms.some((q) => /comedy special/i.test(q)),
    false
  );
  assert.ok(priority.igSearchTerms.includes('Jo Koy'));
  assert.ok(priority.igSearchTerms.includes('Blue in the Face'));

  const gated = applyUniversalVideoGate({
    candidates: [
      {
        id: 'reel_ok',
        campaignId: 'c_jk',
        platform: 'Instagram Reels',
        videoUrl: 'https://www.instagram.com/reel/ValidJokoy1/',
        authorHandle: '@clip_acct',
        caption: 'Jo Koy talking about Blue in the Face on Netflix',
        hashtags: [],
        views: 420_000,
        likes: 19_000,
        comments: 310,
        publishedAt: '2026-10-12T10:00:00.000Z',
      },
      {
        id: 'reel_over_cap',
        campaignId: 'c_jk',
        platform: 'Instagram Reels',
        videoUrl: 'https://www.instagram.com/reel/OverCap2/',
        authorHandle: '@giant_acct',
        caption: 'Jo Koy Blue in the Face',
        hashtags: [],
        views: 15_000_000,
        likes: 400_000,
        comments: 5_000,
        publishedAt: '2026-10-12T10:00:00.000Z',
      },
      {
        id: 'reel_pre_cutoff',
        campaignId: 'c_jk',
        platform: 'Instagram Reels',
        videoUrl: 'https://www.instagram.com/reel/OldClip3/',
        authorHandle: '@old_acct',
        caption: 'Jo Koy Blue in the Face',
        hashtags: [],
        views: 250_000,
        likes: 5_000,
        comments: 50,
        publishedAt: '2026-08-01T10:00:00.000Z',
      },
    ],
    startDate: '2026-10-01',
    strictMatchTerms: ['Jo Koy', 'Blue in the Face'],
    promotedEntities: ['Jo Koy', 'Blue in the Face'],
    entitySearchTerms: ['Jo Koy', 'Blue in the Face'],
    entityHashtags: ['jokoy', 'blueintheface'],
    campaignTotalViews: 10_100_000,
    campaignContext: { title: 'Jo Koy: Comedy Special' },
  });

  assert.equal(gated.videos.length, 1);
  assert.equal(gated.videos[0].id, 'reel_ok');
});

test('5. Empty-state display text shows entity search terms & stale 0-clip suffixed-title cache is invalidated', () => {
  const emptyStateLabel = formatCampaignDisplayEntityTerms({
    title: 'Jo Koy: Comedy Special',
    entitySearchTerms: [
      'Jo Koy',
      'Blue in the Face',
      'Jo Koy Netflix',
      'Jo Koy Blue in the Face',
    ],
    promotedEntities: ['Jo Koy'],
    subjectEntities: ['Jo Koy'],
  });
  assert.equal(emptyStateLabel, 'Jo Koy, Blue in the Face');
  assert.equal(/\p{Extended_Pictographic}/u.test(emptyStateLabel), false);

  const nowIso = new Date().toISOString();
  const oldBrokenCached: Campaign = {
    id: 'camp_old_jokoy',
    userId: 'u1',
    crCampaignId: 'jo-koy-comedy-special',
    campaignSlug: 'jo-koy-comedy-special',
    url: 'https://contentrewards.com/c/campaigns/jo-koy-comedy-special',
    title: 'Jo Koy: Comedy Special',
    summary: 'Clip Jo Koy Blue in the Face standup special on Instagram Reels.',
    status: 'done',
    startDateIsApprox: false,
    materialsLocked: false,
    cookieBlocked: false,
    diagnostics: [],
    campaignTotalViews: 10_100_000,
    strictMatchTerms: ['Jo Koy: Comedy Special'],
    searchQueries: ['Jo Koy: Comedy Special'],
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
    videos: [],
    kpis: { viewsToBeat5th: 0, medianViews: 0, bestVideoViews: 0, avgEngagement: 0 },
    cachedAt: nowIso,
    updatedAt: nowIso,
  };

  const fakeDb = {
    campaigns: [oldBrokenCached],
    campaignCache: {
      'jo-koy-comedy-special': {
        campaignSlug: 'jo-koy-comedy-special',
        crCampaignId: 'jo-koy-comedy-special',
        url: oldBrokenCached.url,
        title: oldBrokenCached.title,
        summary: oldBrokenCached.summary,
        allowedPlatforms: ['instagram'],
        campaign: oldBrokenCached,
        cachedAt: nowIso,
      },
    },
  } as unknown as ClipfyDatabase;

  const hit = findFreshCachedCampaignForSlug(fakeDb, 'jo-koy-comedy-special', Date.now());
  assert.equal(
    hit,
    undefined,
    'Old 0-clip suffixed-title cache lacking entitySearchTerms must be invalidated'
  );
});
