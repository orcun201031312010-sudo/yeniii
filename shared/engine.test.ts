import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCapCutSrt,
  buildCrayoProjectPayload,
  buildDiscoveryQueries,
  buildReadyToPostCaption,
  buildStudioReferralUrl,
  checkPrimaryBioUrlCompliance,
  classifyMaterialUrl,
  cleanDiscoveryKeyword,
  computeCampaignChannelFit,
  computeCampaignRulesCount,
  computeEnhancedOpportunityScore,
  computeLeaderboardStanding,
  computeMonthlyPayoutSummary,
  computeVideoViewsPerDay,
  dedupeNormalizedHandles,
  DEFAULT_CRAYO_BASE_URL,
  extractCampaignEconomicsFromHtml,
  extractInstagramEmbedMp4Url,
  extractInstagramShortcode,
  extractMaterialsFromHtml,
  extractOfficialBrandSlugs,
  extractRulesDeterministically,
  extractYouTubeVideoId,
  findSourceFootageAssets,
  formatSeasonCountdown,
  getCampaignPoolStatus,
  getNextSundayResetIso,
  getRejectionShieldPlatformSpec,
  inferRecurringHashtagsFromClips,
  inspectCrJwtExpiry,
  isOfficialBrandCreatorHandle,
  isSecondaryStoreOrSocialUrl,
  isShortPostCutoffEligible,
  isSocialWebpageUrl,
  isValidVideoPostUrl,
  maskLeaderboardHandle,
  normalizeApifyActorId,
  normalizeClipPayoutStage,
  normalizeContentRewardsUrl,
  normalizeCrayoBaseUrl,
  parseCampaignStartDate,
  parseCookieInput,
  parseCrayoApiError,
  pickBestApifyMp4Url,
  pickProgressiveMp4FromYoutubePlayer,
  pickTikwmMp4Url,
  resolveCampaignBioRequirement,
  resolveStudioReferralCode,
  resolveVideoThumbnailUrl,
  runPreflightCheck,
  sanitizeComplianceKitMentions,
  selectPrimaryRequiredBioUrl,
  shouldUseCrayoAutoClip,
  sortLeaderboardEntries,
  stripAgencyNoiseFromTitle,
  unwrapGoogleRedirectUrl,
  verifyAndRankVideos,
} from './engine';
import type { Campaign, CampaignRules, ClipperDNA, LeaderboardEntry } from './types';

test('normalizeContentRewardsUrl enforces apex host and extracts campaign ID', () => {
  const res = normalizeContentRewardsUrl('https://www.contentrewards.com/c/campaigns/abc_123?ref=1');
  assert.equal(res.normalizedUrl, 'https://contentrewards.com/c/campaigns/abc_123');
  assert.equal(res.crCampaignId, 'abc_123');
});

test('parseCookieInput supports Cookie-Editor JSON and raw Cookie headers while preserving __Host- cookies and filtering empty values', () => {
  const jsonCookies = JSON.stringify([
    { name: '__Host-cr-access-token', value: 'header.eyJleHAiOjk5OTk5OTk5OTl9.sig', domain: 'contentrewards.com' },
    { name: 'empty_cookie', value: '', domain: 'contentrewards.com' },
    { name: '__Secure-cr-session', value: 'sess_123', domain: '.contentrewards.com' },
  ]);
  const parsedJson = parseCookieInput(jsonCookies);
  assert.equal(parsedJson.count, 2);
  assert.ok(parsedJson.cookieHeader.includes('__Host-cr-access-token='));
  assert.equal(parsedJson.cookieHeader.includes('empty_cookie'), false);
  assert.equal(inspectCrJwtExpiry(parsedJson.cookieMap).status, 'active');

  const rawParsed = parseCookieInput('Cookie: cr_aid=abc; empty_raw=; __Host-cr-device=xyz');
  assert.equal(rawParsed.cookieMap.cr_aid, 'abc');
  assert.equal(rawParsed.cookieMap['__Host-cr-device'], 'xyz');
  assert.equal('empty_raw' in rawParsed.cookieMap, false);
});

test('inspectCrJwtExpiry detects expired __Host-cr-access-token JWT', () => {
  const expiredPayload = Buffer.from(JSON.stringify({ exp: 1600000000 })).toString('base64url');
  const res = inspectCrJwtExpiry({
    '__Host-cr-access-token': `aaa.${expiredPayload}.bbb`,
  });
  assert.equal(res.status, 'expired');
  assert.ok(res.message?.includes('Access token expired'));
});

test('classifyMaterialUrl and extractMaterialsFromHtml strip global nav and produce unique IDs for all https links', () => {
  const html = `
    <header><a href="https://instagram.com/@contentrewards">Global IG</a></header>
    <main>
      <a href="https://docs.google.com/document/d/1AbCdEfGhIjK/edit\\">Brief Doc</a>
      <a href="https://www.tiktok.com/@foltynclips">Example TikTok</a>
      <a href="https://www.instagram.com/reel/C8xYz/">Ref Reel 1</a>
      <a href="https://www.instagram.com/reel/D9aBc/">Ref Reel 2</a>
      <a href="https://www.dropbox.com/sh/12345/clips">Dropbox 1</a>
      <a href="https://www.dropbox.com/sh/67890/clips">Dropbox 2</a>
    </main>
    <footer><a href="https://tiktok.com/@contentrewards">Footer TT</a></footer>
  `;
  const materials = extractMaterialsFromHtml(html, 'Campaign page (after join)');
  assert.equal(materials.length, 6);
  const uniqueIds = new Set(materials.map((m) => m.id));
  assert.equal(uniqueIds.size, 6);
  assert.equal(materials[0].type, 'Doc');
  assert.ok(!materials[0].url.endsWith('\\'));
  assert.equal(materials[1].type, 'Example Account');
  assert.equal(materials[2].type, 'Video');
  assert.equal(materials[4].type, 'Video');
  assert.equal(classifyMaterialUrl('https://youtube.com/@TomSegura', 'Google Doc')?.type, 'Example Channel');
});

test('buildDiscoveryQueries supports both hashtag and hashtag-less campaigns', () => {
  const withTags: CampaignRules = {
    aiBanned: false,
    aiBanReasons: [],
    mandatoryHashtags: ['#TomSegura', '#Preposterous'],
    requiredPhrases: [],
    requiredBioUrls: [],
    contentRules: [],
    prohibitedContent: [],
    otherRequirements: [],
  };
  const tagQueries = buildDiscoveryQueries('Tom Segura Special', withTags, []);
  assert.ok(tagQueries.includes('#TomSegura'));
  assert.ok(tagQueries.includes('#Preposterous'));

  const noTags: CampaignRules = { ...withTags, mandatoryHashtags: [] };
  const noTagQueries = buildDiscoveryQueries('GTA 6 x Foltyn', noTags, []);
  assert.ok(noTagQueries.some((q) => q.includes('Foltyn')));
});

test('verifyAndRankVideos sorts by views first, enforces ANY brief hashtag + strict startDate, and falls back to near-matches only when phrases miss', () => {
  const rules: CampaignRules = {
    ...extractRulesDeterministically('Must use #TomSegura or #Preposterous\nOriginal Creator Footage Required (No AI Video)', 'Brief'),
    aiBanned: true,
    aiBanReasons: ['Original Creator Footage Required (No AI Video)'],
    mandatoryHashtags: ['#TomSegura', '#Preposterous'],
    requiredPhrases: [{ text: 'Watch Special', source: 'Brief' }],
    requiredBioUrls: [],
    contentRules: [],
    prohibitedContent: [],
    otherRequirements: [],
  };

  const result = verifyAndRankVideos(
    [
      {
        id: 'v_full',
        campaignId: 'c1',
        platform: 'TikTok',
        authorHandle: '@topclipper',
        videoUrl: 'https://tiktok.com/@topclipper/video/999',
        caption: 'Watch Special now! #TomSegura',
        hashtags: ['#TomSegura'],
        publishedAt: '2026-11-15T12:00:00Z',
        views: 500000,
        likes: 25000,
        comments: 500,
      },
      {
        id: 'v1',
        campaignId: 'c1',
        platform: 'YouTube Shorts',
        authorHandle: '@clipmaster',
        videoUrl: 'https://youtube.com/shorts/111',
        caption: 'Funniest moment ever #TomSegura',
        hashtags: ['#TomSegura'],
        publishedAt: '2026-11-15T12:00:00Z',
        views: 420000,
        likes: 21000,
        comments: 450,
      },
      {
        id: 'v2',
        campaignId: 'c1',
        platform: 'TikTok',
        authorHandle: '@dailycomedy',
        videoUrl: 'https://tiktok.com/@dailycomedy/video/222',
        caption: 'Unrelated clip Watch Special #comedy',
        hashtags: ['#comedy'],
        publishedAt: '2026-11-16T12:00:00Z',
        views: 150000,
        likes: 5000,
        comments: 80,
      },
      {
        id: 'v_old',
        campaignId: 'c1',
        platform: 'YouTube Shorts',
        authorHandle: '@oldclipper',
        videoUrl: 'https://youtube.com/shorts/333',
        caption: 'Watch Special throwback #TomSegura',
        hashtags: ['#TomSegura'],
        publishedAt: '2024-06-01T12:00:00Z',
        views: 900000,
        likes: 40000,
        comments: 900,
      },
    ],
    rules,
    '2026-11-01',
    true
  );

  // Sorted by views desc: v_old (900k rejected) is first, followed by v_full (500k), v1 (420k), v2 (150k)
  const vOld = result.videos.find((v) => v.id === 'v_old');
  const vFull = result.videos.find((v) => v.id === 'v_full');
  const vNear = result.videos.find((v) => v.id === 'v1');
  const vRejected = result.videos.find((v) => v.id === 'v2');

  assert.equal(vOld?.verificationTier, 'rejected');
  assert.equal(vFull?.verificationTier, 'full_brief_match');
  assert.equal(vNear?.verificationTier, 'tag_date_near_match');
  assert.equal(vRejected?.verificationTier, 'rejected');

  const ytStats = result.platformStats.find((s) => s.platform === 'YouTube Shorts');
  assert.equal(ytStats?.foundCount, 2);
  assert.equal(ytStats?.matchedTagsDateCount, 1);
  // KPIs ignore v_old (900k rejected) and reflect best qualifying video (500k)
  assert.equal(result.kpis.bestVideoViews, 500000);
});

test('runPreflightCheck validates hashtags, bio url, duration, and AI footage policy', () => {
  const campaign: Campaign = {
    id: 'camp_1',
    userId: 'u1',
    crCampaignId: 'cr1',
    url: 'https://contentrewards.com/c/campaigns/cr1',
    title: 'Test Campaign',
    summary: 'Summary',
    status: 'done',
    startDateIsApprox: false,
    materialsLocked: false,
    diagnostics: [],
    rules: {
      aiBanned: true,
      aiBanReasons: ['No AI Video'],
      mandatoryHashtags: ['#ClipfyTest'],
      requiredPhrases: [{ text: 'Watch full episode', source: 'Brief' }],
      requiredBioUrls: [{ url: 'https://creator.link/promo', source: 'Brief' }],
      contentRules: [],
      prohibitedContent: [],
      otherRequirements: [],
      minClipSeconds: 15,
      maxClipSeconds: 60,
    },
    materials: [],
    platformStats: [],
    videos: [],
    kpis: { viewsToBeat5th: 0, medianViews: 0, bestVideoViews: 0, avgEngagement: 0 },
    updatedAt: new Date().toISOString(),
  };

  const failRes = runPreflightCheck(campaign, {
    draftCaption: 'Funny clip',
    bioUrl: 'https://wrong.com',
    clipDurationSeconds: 10,
    usesOriginalFootageOnly: false,
  });
  assert.equal(failRes.overallPassed, false);
  assert.ok(failRes.suggestedCompliantCaption.includes('#ClipfyTest'));

  const passRes = runPreflightCheck(campaign, {
    draftCaption: 'Funny clip Watch full episode #ClipfyTest',
    bioUrl: 'https://creator.link/promo',
    clipDurationSeconds: 30,
    usesOriginalFootageOnly: true,
  });
  assert.equal(passRes.overallPassed, true);
});

test('pure MP4 extraction helpers handle YouTube Shorts IDs, Apify items, and YouTubei progressive streams', () => {
  assert.equal(
    extractYouTubeVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ?feature=share'),
    'dQw4w9WgXcQ'
  );
  assert.equal(extractYouTubeVideoId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('https://tiktok.com/@user/video/123'), null);

  assert.equal(isSocialWebpageUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ'), true);
  assert.equal(isSocialWebpageUrl('https://cdn.example.com/clip.mp4'), false);

  assert.equal(
    normalizeApifyActorId('apify/social-media-video-downloader'),
    'apify~social-media-video-downloader'
  );
  assert.throws(() => normalizeApifyActorId('bad actor?foo=1'));

  const picked = pickBestApifyMp4Url([
    {
      url: 'https://www.tiktok.com/@creator/video/123',
      medias: [
        { url: 'https://cdn.example.com/sd.webm', extension: 'webm', quality: 'sd' },
        {
          url: 'https://cdn.example.com/hd-nowm.mp4',
          extension: 'mp4',
          quality: 'hd_no_watermark',
        },
      ],
    },
  ]);
  assert.equal(picked, 'https://cdn.example.com/hd-nowm.mp4');

  const ytMp4 = pickProgressiveMp4FromYoutubePlayer({
    streamingData: {
      formats: [
        {
          url: 'https://rr1.googlevideo.com/videoplayback?itag=18',
          mimeType: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"',
          bitrate: 450000,
        },
        {
          url: 'https://rr1.googlevideo.com/videoplayback?itag=22',
          mimeType: 'video/mp4; codecs="avc1.64001F, mp4a.40.2"',
          bitrate: 1200000,
        },
      ],
    },
  });
  assert.equal(ytMp4, 'https://rr1.googlevideo.com/videoplayback?itag=22');
});

test('parseCampaignStartDate resolves relative launch dates and escaped Next.js timestamps', () => {
  const ref = new Date('2026-12-03T15:00:00Z');
  assert.deepEqual(parseCampaignStartDate('<div><span>Launched 1 week ago</span></div>', ref), {
    startDate: '2026-11-26',
    startDateIsApprox: true,
  });
  assert.deepEqual(parseCampaignStartDate('<div>Launched 3 days ago</div>', ref), {
    startDate: '2026-11-30',
    startDateIsApprox: true,
  });
  assert.deepEqual(parseCampaignStartDate('<div>Launched yesterday</div>', ref), {
    startDate: '2026-12-02',
    startDateIsApprox: true,
  });
  assert.deepEqual(
    parseCampaignStartDate('<script>self.__next_f.push([1,"{\\"createdAt\\":\\"2026-11-23T15:23:19.000Z\\"}"])</script>', ref),
    {
      startDate: '2026-11-23',
      startDateIsApprox: false,
    }
  );
});

test('stripAgencyNoiseFromTitle and buildDiscoveryQueries extract multi-word brand/subject queries and support multi-product ANY hashtags', () => {
  assert.equal(stripAgencyNoiseFromTitle('Ninja X ViralClips®'), 'Ninja');
  const emptyRules: CampaignRules = {
    aiBanned: false,
    aiBanReasons: [],
    mandatoryHashtags: [],
    requiredPhrases: [],
    requiredBioUrls: [],
    contentRules: [],
    prohibitedContent: [],
    otherRequirements: [],
  };
  const fallbackWithContext = buildDiscoveryQueries(
    'Ninja X ViralClips®',
    emptyRules,
    [],
    'Shark Ninja kitchen and beauty appliances clipping campaign'
  );
  assert.ok(fallbackWithContext.some((q) => /Shark Ninja/i.test(q)));
  assert.ok(!fallbackWithContext.some((q) => /viralclips/i.test(q)));

  const fallbackGeneric = buildDiscoveryQueries('Ninja X ViralClips®', emptyRules, []);
  assert.ok(fallbackGeneric.includes('Ninja review'));
  assert.ok(!fallbackGeneric.some((q) => /viralclips/i.test(q)));

  const multiTagRules: CampaignRules = {
    ...emptyRules,
    mandatoryHashtags: [
      '#SharkCryoGlow',
      '#AutoBarista',
      '#LuxeCafeMiniPlus',
      '#SharkPowerDetectSpeed',
    ],
  };
  const verified = verifyAndRankVideos(
    [
      {
        id: 'prod_1',
        campaignId: 'c_ninja',
        platform: 'TikTok',
        authorHandle: '@sharkclipper',
        videoUrl: 'https://www.tiktok.com/@sharkclipper/video/7440123456789012345',
        caption: 'Unboxing the espresso machine #AutoBarista',
        hashtags: ['#AutoBarista'],
        publishedAt: '2026-11-28T10:00:00Z',
        views: 210000,
        likes: 9000,
        comments: 120,
      },
      {
        id: 'old_2023',
        campaignId: 'c_ninja',
        platform: 'YouTube Shorts',
        authorHandle: '@archiver',
        videoUrl: 'https://www.youtube.com/shorts/abcdefghijk',
        caption: 'Old video #SharkCryoGlow',
        hashtags: ['#SharkCryoGlow'],
        publishedAt: '2023-08-12T10:00:00Z',
        views: 800000,
        likes: 20000,
        comments: 400,
      },
    ],
    multiTagRules,
    '2026-11-26',
    true
  );

  const prod1 = verified.videos.find((v) => v.id === 'prod_1');
  const oldVid = verified.videos.find((v) => v.id === 'old_2023');
  assert.equal(prod1?.verificationTier, 'full_brief_match');
  assert.equal(oldVid?.verificationTier, 'rejected');
});

test('verifyAndRankVideos prevents 0-view engagement division spikes and filters off-topic categories', () => {
  const emptyRules: CampaignRules = {
    aiBanned: false,
    aiBanReasons: [],
    mandatoryHashtags: [],
    requiredPhrases: [],
    requiredBioUrls: [],
    contentRules: [{ text: 'Showcase Shark Ninja kitchen and beauty products', source: 'Brief' }],
    prohibitedContent: [],
    otherRequirements: [],
  };

  const res = verifyAndRankVideos(
    [
      {
        id: 'zero_views_ig',
        campaignId: 'c_ninja',
        platform: 'Instagram Reels',
        authorHandle: '@beautyclipper',
        videoUrl: 'https://www.instagram.com/reel/DCxZeroView1/',
        caption: 'Ninja Creami recipe test!',
        hashtags: ['#NinjaCreami'],
        publishedAt: '2026-11-29T10:00:00Z',
        views: 0,
        likes: 2052,
        comments: 1,
      },
      {
        id: 'real_views_tt',
        campaignId: 'c_ninja',
        platform: 'TikTok',
        authorHandle: '@kitchenhacks',
        videoUrl: 'https://www.tiktok.com/@kitchenhacks/video/7440123456789012345',
        caption: 'Ninja Luxe Cafe unboxing review',
        hashtags: ['#Ninja'],
        publishedAt: '2026-11-29T10:00:00Z',
        views: 100000,
        likes: 5000,
        comments: 100,
      },
      {
        id: 'moto_noise',
        campaignId: 'c_ninja',
        platform: 'YouTube Shorts',
        authorHandle: '@bikelife',
        videoUrl: 'https://www.youtube.com/shorts/zx6rMotoVid',
        caption: 'Kawasaki Ninja ZX6R top speed highway pull #motorcycle',
        hashtags: ['#kawasaki'],
        publishedAt: '2026-11-29T10:00:00Z',
        views: 500000,
        likes: 30000,
        comments: 500,
      },
      {
        id: 'anime_noise',
        campaignId: 'c_ninja',
        platform: 'YouTube Shorts',
        authorHandle: '@animecuts',
        videoUrl: 'https://www.youtube.com/shorts/narutoShinobi',
        caption: 'Naruto shinobi ninja fight edit #anime',
        hashtags: ['#naruto'],
        publishedAt: '2026-11-29T10:00:00Z',
        views: 450000,
        likes: 20000,
        comments: 300,
      },
    ],
    emptyRules,
    '2026-11-26',
    true,
    { title: 'Ninja X ViralClips®', summary: 'Shark Ninja kitchen and beauty appliances' }
  );

  const zeroView = res.videos.find((v) => v.id === 'zero_views_ig');
  const realView = res.videos.find((v) => v.id === 'real_views_tt');
  const moto = res.videos.find((v) => v.id === 'moto_noise');
  const anime = res.videos.find((v) => v.id === 'anime_noise');

  assert.equal(zeroView?.engagementRate, 0);
  assert.equal(realView?.engagementRate, 5.1);
  assert.equal(res.kpis.avgEngagement, 5.1);
  assert.equal(moto?.verificationTier, 'rejected');
  assert.equal(anime?.verificationTier, 'rejected');
});

test('isValidVideoPostUrl rejects profile/space URLs and accepts genuine video post URLs', () => {
  assert.equal(isValidVideoPostUrl('https://www.instagram.com/Ninja ViralClips/', 'Instagram Reels'), false);
  assert.equal(isValidVideoPostUrl('https://www.instagram.com/ninja/', 'Instagram Reels'), false);
  assert.equal(isValidVideoPostUrl('https://www.instagram.com/reel/DCxAbC12345/', 'Instagram Reels'), true);
  assert.equal(isValidVideoPostUrl('https://www.tiktok.com/@ninja', 'TikTok'), false);
  assert.equal(isValidVideoPostUrl('https://www.tiktok.com/@ninja/video/7440123456789012345', 'TikTok'), true);
  assert.equal(isValidVideoPostUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ', 'YouTube Shorts'), true);
});

test('Crayo helpers normalize base URL, parse error payloads, and build schema-valid project payloads', () => {
  assert.equal(normalizeCrayoBaseUrl(), DEFAULT_CRAYO_BASE_URL);
  assert.equal(normalizeCrayoBaseUrl('https://api.crayo.ai/v1/'), 'https://api.crayo.ai');
  assert.equal(normalizeCrayoBaseUrl('http://127.0.0.1:4100/'), 'http://127.0.0.1:4100');
  assert.throws(() => normalizeCrayoBaseUrl('ftp://invalid.host'));

  assert.deepEqual(
    parseCrayoApiError(
      { success: false, error: { code: 'UNAUTHORIZED', message: 'Invalid API key' } },
      401
    ),
    { code: 'UNAUTHORIZED', message: 'UNAUTHORIZED: Invalid API key' }
  );
  assert.deepEqual(parseCrayoApiError(null, 404), {
    message: 'Crayo API responded HTTP 404.',
  });

  assert.equal(shouldUseCrayoAutoClip(18.5), false);
  assert.equal(shouldUseCrayoAutoClip(59.9), false);
  assert.equal(shouldUseCrayoAutoClip(120), true);
  assert.equal(shouldUseCrayoAutoClip(12000), false);

  const proj = buildCrayoProjectPayload({
    title: 'Ninja CryoGlow Remix',
    assetId: 'cm7x1k2p40001abcd',
    durationSeconds: 12.4,
    aspectRatio: '9:16',
    hookText: 'Wait until you see this cooling mask!',
    captionStyle: 'bold_hormozi',
  });
  assert.equal(proj.scenes[0].start_ms, 0);
  assert.equal(proj.scenes[0].end_ms, 12400);
  assert.equal(proj.scenes[0].fit, 'cover');
  assert.equal(proj.texts?.[0].start_ms, 0);
  assert.equal(proj.texts?.[0].end_ms, 3500);
  assert.equal('subtitles' in proj, false);

  const landscapeProj = buildCrayoProjectPayload({
    title: 'Short',
    assetId: 'asset_1',
    durationSeconds: 2.1,
    aspectRatio: '16:9',
    hookText: 'Quick hook',
  });
  assert.equal(landscapeProj.scenes[0].fit, 'contain');
  assert.equal(landscapeProj.texts?.[0].end_ms, 2100);
});

test('free TikWM and Instagram embed MP4 extractors parse direct stream URLs', () => {
  assert.equal(
    pickTikwmMp4Url({
      code: 0,
      data: { play: 'https://v16m.tiktokcdn.com/video/no-wm.mp4', wmplay: 'https://wm.mp4' },
    }),
    'https://v16m.tiktokcdn.com/video/no-wm.mp4'
  );
  assert.equal(
    pickTikwmMp4Url({
      code: 0,
      data: { play: '/video/media/play/123.mp4' },
    }),
    'https://www.tikwm.com/video/media/play/123.mp4'
  );

  assert.equal(
    extractInstagramShortcode('https://www.instagram.com/reel/DCxAbC12345/?igsh=foo'),
    'DCxAbC12345'
  );
  assert.equal(
    extractInstagramEmbedMp4Url(
      '<script>window.__data={"video_url":"https:\\/\\/scontent.cdninstagram.com\\/v\\/t50.mp4?_nc_ht=scontent\\u0026oe=123"};</script>'
    ),
    'https://scontent.cdninstagram.com/v/t50.mp4?_nc_ht=scontent&oe=123'
  );
  assert.equal(
    extractInstagramEmbedMp4Url('<video src="https://cdn.example.com/reel.mp4?token=abc"></video>'),
    'https://cdn.example.com/reel.mp4?token=abc'
  );
});

test('boilerplate words like googledoc, google, doc, sent, apply, join, viralclips, brief are excluded from fallback queries', () => {
  assert.equal(cleanDiscoveryKeyword('Apply GoogleDoc Sent Brief Ninja'), 'Ninja');

  const emptyRules: CampaignRules = {
    aiBanned: false,
    aiBanReasons: [],
    mandatoryHashtags: [],
    requiredPhrases: [],
    requiredBioUrls: [],
    contentRules: [
      { text: 'Google Doc sent after you Apply and Join ViralClips Brief', source: 'Campaign page' },
    ],
    prohibitedContent: [],
    otherRequirements: [],
  };

  const queries = buildDiscoveryQueries(
    'Ninja X ViralClips®',
    emptyRules,
    [],
    'Apply to join to unlock Google Doc brief sent in dashboard'
  );
  const joined = queries.join(' ').toLowerCase();
  for (const banned of ['googledoc', 'google', 'doc', 'sent', 'apply', 'join', 'viralclips', 'brief']) {
    assert.ok(!joined.includes(banned), `Unexpected boilerplate "${banned}" in queries: ${joined}`);
  }
  assert.ok(queries.some((q) => /ninja/i.test(q)));
});

test('unwrapGoogleRedirectUrl, MEGA classification, findSourceFootageAssets, and resolveVideoThumbnailUrl', () => {
  assert.equal(
    unwrapGoogleRedirectUrl(
      'https://www.google.com/url?q=https%3A%2F%2Fdrive.google.com%2Fdrive%2Ffolders%2F1abcXYZ&sa=D'
    ),
    'https://drive.google.com/drive/folders/1abcXYZ'
  );

  const html = `
    <a href="https://www.google.com/url?q=https%3A%2F%2Fdrive.google.com%2Fdrive%2Ffolders%2F1abcXYZ&sa=D">Drive</a>
    <a href="https://www.dropbox.com/sh/abc123/raw?dl=0">Dropbox</a>
    <a href="https://mega.nz/folder/AbCdEf#12345">MEGA</a>
    <a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ">YT Source</a>
    <a href="https://youtu.be/oHg5SJYRHA0">YT Short Link</a>
    <a href="https://www.tiktok.com/@creator">Profile Only</a>
    <a href="https://docs.google.com/document/d/1AbCdEfGhIjK/edit">Brief Doc</a>
  `;
  const materials = extractMaterialsFromHtml(html, 'Google Doc');
  const assets = findSourceFootageAssets(materials);
  assert.equal(assets.length, 5);
  assert.ok(assets.some((a) => a.url.includes('drive.google.com/drive/folders/1abcXYZ')));
  assert.ok(assets.some((a) => a.url.includes('dropbox.com/sh/abc123')));
  assert.ok(assets.some((a) => a.label === 'MEGA Footage Folder'));
  assert.ok(assets.some((a) => a.url.includes('youtube.com/watch?v=dQw4w9WgXcQ')));
  assert.ok(assets.some((a) => a.url.includes('youtu.be/oHg5SJYRHA0')));

  assert.equal(
    resolveVideoThumbnailUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ'),
    'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'
  );
  assert.equal(
    resolveVideoThumbnailUrl('https://www.tiktok.com/@user/video/123', 'https://cdn.example.com/thumb.jpg'),
    'https://cdn.example.com/thumb.jpg'
  );
  assert.equal(
    resolveVideoThumbnailUrl('https://www.tiktok.com/@user/video/123'),
    undefined
  );
});

test('computeVideoViewsPerDay, computeEnhancedOpportunityScore, and buildReadyToPostCaption', () => {
  const nowMs = Date.parse('2026-12-04T00:00:00.000Z');
  const perDay = computeVideoViewsPerDay(
    { views: 100_000, publishedAt: '2026-11-30T00:00:00.000Z' },
    nowMs
  );
  assert.equal(perDay, 25_000);

  const highOpp = computeEnhancedOpportunityScore(
    {
      budgetRemaining: 5000,
      budgetRemainingPercent: 85,
      cpmRate: 2.5,
      startDate: '2026-12-01',
      videos: [{ views: 100_000, publishedAt: '2026-11-30T00:00:00.000Z' }],
      viewsToBeatTop5: 15_000,
      aiBanned: false,
    },
    nowMs
  );
  assert.equal(highOpp.tier, 'High Opportunity');
  assert.ok(highOpp.score >= 70);
  assert.equal(highOpp.avgViewsPerDay, 25_000);

  const lowBudget = computeEnhancedOpportunityScore(
    {
      budgetRemaining: 150,
      budgetRemainingPercent: 10,
      cpmRate: 1.0,
      startDate: '2026-10-01',
      videos: [],
    },
    nowMs
  );
  assert.equal(lowBudget.tier, 'Low Budget');
  assert.ok(lowBudget.score <= 44);

  const mockCampaign: Campaign = {
    id: 'c_kit',
    userId: 'u_1',
    crCampaignId: 'kit-test',
    url: 'https://contentrewards.com/c/campaigns/kit-test',
    title: 'ForgeGUI Showcase',
    summary: 'Showcase ForgeGUI MCP',
    status: 'done',
    startDateIsApprox: false,
    materialsLocked: false,
    diagnostics: [],
    rules: {
      aiBanned: true,
      aiBanReasons: ['Original footage only'],
      mandatoryHashtags: ['#forgegui', '#ai'],
      requiredPhrases: [{ text: 'Built with ForgeGUI MCP', source: 'Brief' }],
      requiredHandles: ['@forgegui'],
      requiredBioUrls: [{ url: 'https://forgegui.com', source: 'Brief' }],
      contentRules: [],
      prohibitedContent: [],
      otherRequirements: [],
    },
    materials: [],
    platformStats: [],
    videos: [],
    kpis: { viewsToBeat5th: 0, medianViews: 0, bestVideoViews: 0, avgEngagement: 0 },
    updatedAt: '2026-12-01T00:00:00.000Z',
  };

  const shortsKit = buildReadyToPostCaption(mockCampaign, 'YouTube Shorts');
  assert.ok(shortsKit.caption.includes('Built with ForgeGUI MCP'));
  assert.ok(shortsKit.caption.includes('@forgegui'));
  assert.ok(shortsKit.caption.includes('#forgegui'));
  assert.ok(shortsKit.caption.includes('#shorts'));
  assert.equal(shortsKit.bioUrl, 'https://forgegui.com');
  assert.ok(shortsKit.missingNotes.some((n) => n.includes('https://forgegui.com')));
  assert.ok(shortsKit.missingNotes.some((n) => /original footage/i.test(n)));
});

test('computeCampaignRulesCount and buildCapCutSrt generate accurate rule counts and valid SRT timecodes', () => {
  const count = computeCampaignRulesCount({
    rules: {
      aiBanned: true,
      aiBanReasons: ['Original footage only'],
      mandatoryHashtags: ['#clipfy', '#viral'],
      requiredPhrases: [{ text: 'Link in bio', source: 'Brief' }],
      requiredHandles: ['@clipfy'],
      requiredBioUrls: [{ url: 'https://clipfy.studio', source: 'Brief' }],
      contentRules: [{ text: '1080p vertical', source: 'Brief' }],
      prohibitedContent: [{ text: 'No watermarks', source: 'Brief' }],
      otherRequirements: [],
      minClipSeconds: 15,
    },
  });
  // 2 hashtags + 1 phrase + 1 handle + 1 bio + 1 contentRule + 1 prohibited + 1 aiBanned + 1 duration = 9
  assert.equal(count, 9);

  const srt = buildCapCutSrt({
    id: 'bp_1',
    title: 'Curiosity Hook',
    targetFormat: '9:16 Vertical Short',
    timeline: {
      hook: 'Open with high-contrast split screen\nLine 2',
      pacingAndBroll: 'Fast 1.2s J-cuts with zoom punch',
      payoffAndLoop: 'Reveal result and loop back seamlessly',
    },
    captionSuggestion: 'Follow for part 2',
  });

  assert.ok(srt.includes('1\n00:00:00,000 --> 00:00:03,000\nOpen with high-contrast split screen Line 2'));
  assert.ok(srt.includes('2\n00:00:03,000 --> 00:00:15,000\nFast 1.2s J-cuts with zoom punch'));
  assert.ok(srt.includes('3\n00:00:15,000 --> 00:00:35,000\nReveal result and loop back seamlessly'));
});

test('normalizeClipPayoutStage and computeMonthlyPayoutSummary compute stage totals, goal %, and platform split', () => {
  assert.equal(normalizeClipPayoutStage('Paid'), 'Paid');
  assert.equal(normalizeClipPayoutStage('Approved'), 'Approved');
  assert.equal(normalizeClipPayoutStage('Pending Review'), 'Pending Review');
  assert.equal(normalizeClipPayoutStage('Posted'), 'Pending Review');
  assert.equal(normalizeClipPayoutStage('Drafting'), 'Pending Review');
  assert.equal(normalizeClipPayoutStage('Submitted'), 'Pending Review');
  assert.equal(normalizeClipPayoutStage(undefined), 'Pending Review');

  const defaultSummary = computeMonthlyPayoutSummary(
    [
      { platform: 'tiktok', views: 100_000, estimatedEarnings: 300, status: 'Paid' },
      { platform: 'youtube', views: 50_000, estimatedEarnings: 150, status: 'Approved' },
      { platform: 'instagram', views: 25_000, estimatedEarnings: 50, status: 'Pending Review' },
      { platform: 'tiktok', views: 10_000, estimatedEarnings: 100, status: 'Posted' },
    ],
    undefined
  );

  assert.equal(defaultSummary.monthlyGoalUsd, 1500);
  assert.equal(defaultSummary.verifiedPaidTotal, 300);
  assert.equal(defaultSummary.approvedTotal, 150);
  assert.equal(defaultSummary.pendingReviewTotal, 150);
  assert.equal(defaultSummary.approvedPendingTotal, 300);
  assert.equal(defaultSummary.totalEstimatedEarnings, 600);
  assert.equal(defaultSummary.progressPercent, 20);
  assert.equal(defaultSummary.pipelineProgressPercent, 40);

  const tt = defaultSummary.platformBreakdown.find((p) => p.platform === 'tiktok');
  const yt = defaultSummary.platformBreakdown.find((p) => p.platform === 'youtube');
  const ig = defaultSummary.platformBreakdown.find((p) => p.platform === 'instagram');
  assert.equal(tt?.earnings, 400);
  assert.equal(tt?.sharePercent, 67);
  assert.equal(yt?.earnings, 150);
  assert.equal(yt?.sharePercent, 25);
  assert.equal(ig?.earnings, 50);
  assert.equal(ig?.sharePercent, 8);

  const customGoalSummary = computeMonthlyPayoutSummary(
    [{ platform: 'youtube', views: 200_000, estimatedEarnings: 800, status: 'Paid' }],
    500
  );
  assert.equal(customGoalSummary.monthlyGoalUsd, 500);
  assert.equal(customGoalSummary.progressPercent, 100);
});

test('computeCampaignChannelFit scores matching Clipper DNA higher than unrelated campaigns with zero emojis', () => {
  const comedyDna: ClipperDNA = {
    primaryPillars: ['Podcast Comedy', 'Standup Clips'],
    editingTone: 'Fast-paced 1.2s J-cuts with clean white subtitles',
    hookStyle: 'Contrarian cold-open quote hook',
    audienceSummary: 'Comedy podcast and reaction fans aged 18-34',
    recommendedCampaignTypes: ['Podcasts', 'Comedy Specials', 'Reactions'],
    sourceSignalsCount: 4,
    updatedAt: '2026-12-04T00:00:00.000Z',
  };

  const highFit = computeCampaignChannelFit(comedyDna, {
    title: 'Tom Segura Standup Podcast Special',
    summary: 'Clip funniest standup comedy and podcast interview moments',
    subjectEntities: ['Tom Segura', 'Comedy Podcast'],
    cpmRate: 2.5,
    rules: {
      aiBanned: true,
      aiBanReasons: ['Original footage only'],
      mandatoryHashtags: ['#podcast', '#comedy'],
      requiredPhrases: [],
      requiredBioUrls: [],
      contentRules: [],
      prohibitedContent: [],
      otherRequirements: [],
    },
  });

  const lowFit = computeCampaignChannelFit(comedyDna, {
    title: 'Enterprise B2B Accounting Cloud ERP',
    summary: 'Demonstrate enterprise payroll software dashboards',
    subjectEntities: ['ERP Cloud'],
    cpmRate: 1.0,
    rules: {
      aiBanned: false,
      aiBanReasons: [],
      mandatoryHashtags: ['#accounting'],
      requiredPhrases: [],
      requiredBioUrls: [],
      contentRules: [],
      prohibitedContent: [],
      otherRequirements: [],
    },
  });

  assert.equal(highFit.tier, 'High Fit');
  assert.ok(highFit.score >= 80);
  assert.ok(highFit.score > lowFit.score);
  assert.ok(!/\p{Extended_Pictographic}/u.test(highFit.reason));
  assert.ok(!/\p{Extended_Pictographic}/u.test(lowFit.reason));
});

test('dedupeNormalizedHandles, official brand exclusion helpers, clean caption assembly, and top-clip hashtag fallback work for ApexHabits UGC', () => {
  assert.deepEqual(
    dedupeNormalizedHandles([
      '@apexhabitsapp',
      '@apexhabitsapp (Instagram)',
      '@ApexHabitsApp',
      '@creator',
    ]),
    ['@apexhabitsapp']
  );

  const slugs = extractOfficialBrandSlugs(
    {
      requiredHandles: ['@apexhabitsapp'],
      requiredBioUrls: [{ url: 'https://apexhabits.app', source: 'Campaign page' }],
    },
    { title: 'ApexHabits UGC', summary: 'Promote apexhabits.app habits tracker' }
  );
  assert.equal(
    isOfficialBrandCreatorHandle(
      { authorHandle: '@apexhabitsapp', channelName: 'ApexHabits Official' },
      slugs
    ),
    true
  );
  assert.equal(
    isOfficialBrandCreatorHandle(
      { authorHandle: '@apexhabits_clipper', channelName: 'Habit Clips Daily' },
      slugs
    ),
    false
  );

  const apexCampaign: Campaign = {
    id: 'c_apex_ugc',
    userId: 'u_1',
    crCampaignId: 'apexhabits-ugc',
    url: 'https://contentrewards.com/c/campaigns/apexhabits-ugc',
    title: 'ApexHabits UGC',
    summary: 'Create UGC clips for ApexHabits app.',
    status: 'done',
    startDateIsApprox: false,
    materialsLocked: false,
    cookieBlocked: false,
    diagnostics: [],
    rules: {
      aiBanned: false,
      aiBanReasons: [],
      mandatoryHashtags: [],
      requiredPhrases: [
        { text: '- · Add https://apexhabits.app to your bio', source: 'Campaign page' },
        { text: 'Track every habit in 60 seconds', source: 'Campaign page' },
      ],
      requiredHandles: ['@apexhabitsapp', '@apexhabitsapp (Instagram)'],
      requiredBioUrls: [{ url: 'https://apexhabits.app', source: 'Campaign page' }],
      contentRules: [],
      prohibitedContent: [],
      otherRequirements: [],
    },
    materials: [],
    platformStats: [],
    videos: [],
    topVideos: [
      {
        id: 't1',
        campaignId: 'c_apex_ugc',
        platform: 'TikTok',
        authorHandle: '@dailyhabits',
        videoUrl: 'https://www.tiktok.com/@dailyhabits/video/7440000001',
        caption: 'Morning routine reset #useapexhabits #apexhabits #viral',
        hashtags: ['#useapexhabits', '#apexhabits', '#viral'],
        publishedAt: '2026-12-01T10:00:00Z',
        views: 42_000,
        likes: 2100,
        comments: 45,
        engagementRate: 5.1,
        verificationTier: 'full_brief_match',
        matchExplanation: 'Matched',
      },
      {
        id: 't2',
        campaignId: 'c_apex_ugc',
        platform: 'Instagram Reels',
        authorHandle: '@lockin_clipper',
        videoUrl: 'https://www.instagram.com/reel/DCxApex1/',
        caption: 'How I stopped procrastinating #useapexhabits #apexhabits #fyp',
        hashtags: ['#useapexhabits', '#apexhabits', '#fyp'],
        publishedAt: '2026-12-02T10:00:00Z',
        views: 19_000,
        likes: 900,
        comments: 20,
        engagementRate: 4.8,
        verificationTier: 'full_brief_match',
        matchExplanation: 'Matched',
      },
    ],
    kpis: { viewsToBeat5th: 19_000, medianViews: 30_500, bestVideoViews: 42_000, avgEngagement: 5.0 },
    updatedAt: '2026-12-04T00:00:00.000Z',
  };

  assert.deepEqual(
    inferRecurringHashtagsFromClips(apexCampaign.topVideos || [], 2),
    ['#useapexhabits', '#apexhabits']
  );

  const kit = buildReadyToPostCaption(apexCampaign, 'TikTok');
  assert.ok(!kit.caption.includes('Add https://apexhabits.app'));
  assert.ok(!kit.caption.includes('- ·'));
  assert.ok(kit.caption.includes('Track every habit in 60 seconds'));
  assert.ok(kit.caption.includes('@apexhabitsapp'));
  assert.ok(!kit.caption.includes('(Instagram)'));
  // Hashtags from clips are NOT copied into Ready-to-Post Compliance Kit caption
  assert.ok(!kit.caption.includes('#useapexhabits'));
  assert.ok(!kit.caption.includes('#apexhabits'));

  const campaignWithTags = {
    ...apexCampaign,
    rules: { ...apexCampaign.rules, mandatoryHashtags: ['#apexhabits'] },
  };
  const kitWithTags = buildReadyToPostCaption(campaignWithTags, 'TikTok');
  assert.ok(kitWithTags.caption.includes('#apexhabits'));
});

test('selectPrimaryRequiredBioUrl and checkPrimaryBioUrlCompliance verify only the primary website URL', () => {
  const mixedUrls = [
    { url: 'https://apps.apple.com/app/apexhabits/id123456', source: 'Campaign page' },
    { url: 'https://play.google.com/store/apps/details?id=app.apex', source: 'Campaign page' },
    { url: 'https://www.tiktok.com/@apexhabitsapp', source: 'Campaign page' },
    { url: 'https://www.instagram.com/apexhabitsapp', source: 'Campaign page' },
    { url: 'https://www.apexhabits.app/', source: 'Campaign page' },
  ];

  assert.equal(isSecondaryStoreOrSocialUrl('https://apps.apple.com/app/x'), true);
  assert.equal(isSecondaryStoreOrSocialUrl('https://www.apexhabits.app/'), false);
  assert.equal(selectPrimaryRequiredBioUrl(mixedUrls), 'https://www.apexhabits.app/');

  const compliantRes = checkPrimaryBioUrlCompliance('Check out apexhabits.app for daily habit streaks.', {
    rules: {
      aiBanned: false,
      aiBanReasons: [],
      mandatoryHashtags: [],
      requiredPhrases: [],
      requiredBioUrls: mixedUrls,
      contentRules: [],
      prohibitedContent: [],
      otherRequirements: [],
    },
  });
  assert.equal(compliantRes.status, 'compliant');
  assert.deepEqual(compliantRes.requiredUrls, ['https://www.apexhabits.app/']);
  assert.deepEqual(compliantRes.missingUrls, []);

  const missingRes = checkPrimaryBioUrlCompliance('Daily self-improvement clips.', {
    rules: {
      aiBanned: false,
      aiBanReasons: [],
      mandatoryHashtags: [],
      requiredPhrases: [],
      requiredBioUrls: mixedUrls,
      contentRules: [],
      prohibitedContent: [],
      otherRequirements: [],
    },
  });
  assert.equal(missingRes.status, 'missing');
  assert.deepEqual(missingRes.missingUrls, ['https://www.apexhabits.app/']);

  const linkHubMissing = checkPrimaryBioUrlCompliance('See my linktr.ee/othercreator', {
    rules: {
      aiBanned: false,
      aiBanReasons: [],
      mandatoryHashtags: [],
      requiredPhrases: [],
      requiredBioUrls: [{ url: 'https://linktr.ee/apexhabits', source: 'Brief' }],
      contentRules: [],
      prohibitedContent: [],
      otherRequirements: [],
    },
  });
  assert.equal(linkHubMissing.status, 'missing');
});

test('isShortPostCutoffEligible enforces UTC startDate cutoff and getRejectionShieldPlatformSpec returns platform specs', () => {
  assert.equal(isShortPostCutoffEligible('2026-12-01T00:00:00.000Z', '2026-12-01'), true);
  assert.equal(isShortPostCutoffEligible('2026-12-03T15:30:00.000Z', '2026-12-01'), true);
  assert.equal(isShortPostCutoffEligible('2026-11-30T23:59:59.000Z', '2026-12-01'), false);
  assert.equal(isShortPostCutoffEligible(undefined, '2026-12-01'), false);
  assert.equal(isShortPostCutoffEligible('2026-12-03T15:30:00.000Z', undefined), false);

  const tt = getRejectionShieldPlatformSpec('TikTok');
  assert.equal(tt.captionCharLimit, 2200);
  assert.equal(tt.titleCharLimit, undefined);

  const yt = getRejectionShieldPlatformSpec('YouTube Shorts');
  assert.equal(yt.captionCharLimit, 5000);
  assert.equal(yt.titleCharLimit, 100);
  assert.equal(yt.recommendedTag, '#shorts');

  const ig = getRejectionShieldPlatformSpec('Instagram Reels');
  assert.equal(ig.captionCharLimit, 2200);
  assert.equal(ig.recommendedTag, '#reels');

  for (const spec of [tt, yt, ig]) {
    assert.ok(!/\p{Extended_Pictographic}/u.test(spec.bioRuleSummary));
    assert.ok(!/\p{Extended_Pictographic}/u.test(spec.captionRuleSummary));
  }
});

test('leaderboard helpers compute Sunday 23:59 UTC countdown, mask handles, sort 3 leagues, and calculate overtake progress', () => {
  // Saturday 2026-12-05T09:07:59Z -> Sunday 2026-12-06T23:59:59Z = 1d 14h 52m
  const sat = new Date('2026-12-05T09:07:59Z');
  const resetIso = getNextSundayResetIso(sat);
  assert.equal(resetIso, '2026-12-06T23:59:59.000Z');
  assert.equal(formatSeasonCountdown(resetIso, sat.getTime()), '1d 14h 52m');

  assert.equal(maskLeaderboardHandle('Orcun'), 'o****');
  assert.equal(maskLeaderboardHandle('@ClipMaster'), 'c****');
  assert.equal(maskLeaderboardHandle('orco4604@gmail.com'), 'o****');
  assert.equal(maskLeaderboardHandle(''), 'u****');

  const entries: LeaderboardEntry[] = [
    {
      id: 'u1',
      name: 'Alpha Clips',
      planTier: 'pro',
      primaryPlatform: 'TikTok',
      niche: 'Podcasts',
      weeklyViews: 500_000,
      weeklyEarnings: 900,
      totalViews: 1_200_000,
      estimatedEarnings: 2400,
      clipsCount: 20,
      referredCount: 2,
      referralRewardsUsd: 30,
      avgCpm: 2.0,
      rankDelta: 1,
    },
    {
      id: 'u2',
      name: 'Beta Shorts',
      planTier: 'agency',
      primaryPlatform: 'YouTube Shorts',
      niche: 'UGC Apps',
      weeklyViews: 300_000,
      weeklyEarnings: 650,
      totalViews: 3_000_000,
      estimatedEarnings: 6000,
      clipsCount: 42,
      referredCount: 10,
      referralRewardsUsd: 150,
      avgCpm: 2.0,
      rankDelta: 2,
    },
    {
      id: 'me',
      name: 'o****',
      isCurrentUser: true,
      isMasked: true,
      planTier: 'pro',
      primaryPlatform: 'TikTok',
      niche: 'Comedy',
      weeklyViews: 200_000,
      weeklyEarnings: 400,
      totalViews: 400_000,
      estimatedEarnings: 800,
      clipsCount: 8,
      referredCount: 5,
      referralRewardsUsd: 75,
      avgCpm: 2.0,
      rankDelta: 0,
    },
  ];

  assert.deepEqual(
    sortLeaderboardEntries(entries, 'weekly').map((e) => e.id),
    ['u1', 'u2', 'me']
  );
  assert.deepEqual(
    sortLeaderboardEntries(entries, 'all_time').map((e) => e.id),
    ['u2', 'u1', 'me']
  );
  assert.deepEqual(
    sortLeaderboardEntries(entries, 'referrers').map((e) => e.id),
    ['u2', 'me', 'u1']
  );

  const weeklyStanding = computeLeaderboardStanding({
    entries,
    currentUserId: 'me',
    league: 'weekly',
  });
  assert.equal(weeklyStanding?.rank, 3);
  assert.equal(weeklyStanding?.overtakeTargetRank, 2);
  assert.equal(weeklyStanding?.viewsToOvertake, 100_001);
  assert.equal(weeklyStanding?.progressPercent, 67);

  const refStanding = computeLeaderboardStanding({
    entries,
    currentUserId: 'me',
    league: 'referrers',
  });
  assert.equal(refStanding?.rank, 2);
  assert.equal(refStanding?.overtakeTargetRank, 1);
  assert.equal(refStanding?.referralsToOvertake, 6);
  assert.equal(refStanding?.progressPercent, 50);
});

test('trailing underscores in @handles are preserved across rules, compliance kit sanitization, and ready-to-post captions', () => {
  const rulesText = 'Tag @ismailvali_ in every caption and put @ismailvali_ in your profile bio.';
  const extracted = extractRulesDeterministically(rulesText, 'Campaign page');
  assert.ok(extracted.requiredHandles?.includes('@ismailvali_'));
  assert.equal(extracted.requiredHandles?.includes('@ismailvali'), false);

  const sanitized = sanitizeComplianceKitMentions(['@ismailvali_', '@ismailvali']);
  assert.deepEqual(sanitized, ['@ismailvali_']);

  const kit = buildReadyToPostCaption(
    {
      id: 'cmp_handle_underscore',
      userId: 'u_1',
      crCampaignId: 'handle-underscore',
      url: 'https://contentrewards.com/c/campaigns/handle-underscore',
      title: 'Handle Underscore Test',
      summary: rulesText,
      status: 'done',
      startDateIsApprox: false,
      materialsLocked: false,
      diagnostics: [],
      materials: [],
      platformStats: [],
      videos: [],
      kpis: { viewsToBeat5th: 0, medianViews: 0, bestVideoViews: 0, avgEngagement: 0 },
      updatedAt: '2026-12-01T00:00:00.000Z',
      rules: {
        aiBanned: false,
        aiBanReasons: [],
        mandatoryHashtags: extracted.mandatoryHashtags || [],
        requiredHandles: extracted.requiredHandles || [],
        requiredBioUrls: extracted.requiredBioUrls || [],
        requiredPhrases: extracted.requiredPhrases || [],
        contentRules: extracted.contentRules || [],
        prohibitedContent: extracted.prohibitedContent || [],
        otherRequirements: extracted.otherRequirements || [],
      },
    },
    'TikTok'
  );
  assert.ok(kit.caption.includes('@ismailvali_'));
  assert.equal(/\B@ismailvali(?!_)\b/.test(kit.caption), false);
});

test('getCampaignPoolStatus and extractCampaignEconomicsFromHtml never invent 65% or fake totals', () => {
  const econ = extractCampaignEconomicsFromHtml('<div>CPM $2.50 | Remaining Pool $42</div>');
  assert.equal(econ.budgetRemaining, 42);
  assert.equal(econ.totalBudget, undefined);
  assert.equal(econ.budgetRemainingPercent, undefined);

  const lowPool = getCampaignPoolStatus({ budgetRemaining: 42 });
  assert.equal(lowPool.percent, null);
  assert.equal(lowPool.isLowPool, true);
  assert.equal(lowPool.label, 'Low Pool');

  const activePool = getCampaignPoolStatus({ budgetRemaining: 320 });
  assert.equal(activePool.percent, null);
  assert.equal(activePool.isLowPool, false);
  assert.equal(activePool.label, 'Pool Active');

  const exactRatio = getCampaignPoolStatus({ budgetRemaining: 250, totalBudget: 1000 });
  assert.equal(exactRatio.percent, 25);
  assert.equal(exactRatio.label, '25% left');
});

test('resolveCampaignBioRequirement distinguishes bio @mention vs bio URL vs none and checks bio compliance', () => {
  const baseMeta = {
    userId: 'u_1',
    url: 'https://contentrewards.com/c/campaigns/bio-check',
    crCampaignId: 'bio-check',
    status: 'done' as const,
    startDateIsApprox: false,
    materialsLocked: false,
    diagnostics: [],
    materials: [],
    platformStats: [],
    videos: [],
    kpis: { viewsToBeat5th: 0, medianViews: 0, bestVideoViews: 0, avgEngagement: 0 },
    updatedAt: '2026-12-01T00:00:00.000Z',
  };

  const mentionCampaign: Campaign = {
    ...baseMeta,
    id: 'cmp_bio_mention',
    title: 'Bio Mention Campaign',
    summary: 'Add @ismailvali_ in your profile bio. No URL required.',
    rules: {
      mandatoryHashtags: ['#clip'],
      requiredHandles: ['@ismailvali_'],
      requiredBioUrls: [],
      requiredPhrases: [],
      contentRules: [],
      prohibitedContent: [],
      otherRequirements: [],
      aiBanned: false,
      aiBanReasons: [],
    },
  };
  const mentionReq = resolveCampaignBioRequirement(mentionCampaign);
  assert.equal(mentionReq.mode, 'mention');
  assert.deepEqual(mentionReq.bioMentions, ['@ismailvali_']);
  assert.equal(mentionReq.bioUrl, null);
  assert.equal(checkPrimaryBioUrlCompliance('@ismailvali_ clipping page', mentionCampaign).status, 'compliant');
  assert.equal(checkPrimaryBioUrlCompliance('@ismailvali clipping page', mentionCampaign).status, 'missing');

  const urlCampaign: Campaign = {
    ...baseMeta,
    id: 'cmp_bio_url',
    title: 'Bio URL Campaign',
    summary: 'Must put link in bio: https://example.com/offer',
    rules: {
      mandatoryHashtags: [],
      requiredHandles: [],
      requiredBioUrls: [{ url: 'https://example.com/offer', source: 'Brief' }],
      requiredPhrases: [],
      contentRules: [],
      prohibitedContent: [],
      otherRequirements: [],
      aiBanned: false,
      aiBanReasons: [],
    },
  };
  const urlReq = resolveCampaignBioRequirement(urlCampaign);
  assert.equal(urlReq.mode, 'url');
  assert.equal(urlReq.bioUrl, 'https://example.com/offer');

  const noneCampaign: Campaign = {
    ...baseMeta,
    id: 'cmp_bio_none',
    title: 'No Bio Campaign',
    summary: 'Post a 15s clip with #test.',
    rules: {
      mandatoryHashtags: ['#test'],
      requiredHandles: [],
      requiredBioUrls: [],
      requiredPhrases: [],
      contentRules: [],
      prohibitedContent: [],
      otherRequirements: [],
      aiBanned: false,
      aiBanReasons: [],
    },
  };
  assert.equal(resolveCampaignBioRequirement(noneCampaign).mode, 'none');
});

test('maskLeaderboardHandle and buildStudioReferralUrl produce consistent dynamic masking and clipfy.app links', () => {
  assert.equal(maskLeaderboardHandle('@viral_clipping_pro'), 'v****');
  assert.equal(maskLeaderboardHandle('Agency Owner'), 'a****');
  const code = resolveStudioReferralCode('Clipper_42');
  assert.equal(code, 'CLIPPER_42');
  assert.equal(buildStudioReferralUrl('Clipper_42').url, 'https://clipfy.app/?ref=CLIPPER_42');
  assert.equal(buildStudioReferralUrl('Clipper_42').displayUrl, 'clipfy.app/?ref=CLIPPER_42');
});


