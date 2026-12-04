import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDiscoveryQueries,
  classifyMaterialUrl,
  decodeHtmlAndEscapes,
  extractCampaignAnchorTerms,
  extractCampaignSubjects,
  extractRulesDeterministically,
  filterRelevantCandidateVideos,
  isBlacklistedHashtag,
  isGenericBroadHashtag,
  isQueryAnchoredToTerms,
  mergeRules,
  normalizeCampaignSlug,
  sanitizeHashtagList,
  selectTop5CompliantVideos,
} from '../shared/engine';
import {
  BOT_AUTH_OR_GATED_ERROR,
  extractNotionPageUuid,
  getEnvContentRewardsCookie,
  isGenericSiteShellCopy,
  isolateTargetCampaignContent,
  parseNotionLoadPageChunkText,
  stripHtmlToText,
  validateCampaignBriefState,
} from './services/contentRewards';
import {
  isApifyQuotaOrBillingError,
  parseInstagramEmbedDetails,
  parseTikTokSnowflakeIso,
  parseViewCountFromText,
  parseWebSearchHtmlLinks,
  sanitizeProviderError,
} from './services/discovery';
import type { CampaignRules, CandidateVideo } from '../shared/types';

test('HTML entity and RSC escape decoding prevents #x27 hashtag pollution', () => {
  const rawHtml = `
    <main>
      <h1>Don&#x27;t Miss Tom Segura&#39;s Preposterous Tour</h1>
      <p>Use #TomSegura and #Preposterous in your caption — don&amp;#x27;t use &quot;fake clips&quot; or #TikTok \u0027noise\u0027.</p>
    </main>
  `;
  const plain = stripHtmlToText(rawHtml);
  assert.ok(plain.includes("Don't Miss Tom Segura's"));
  assert.ok(plain.includes("don't use"));
  assert.ok(!plain.includes('#x27'));
  assert.ok(!plain.includes('#39'));

  const rules = extractRulesDeterministically(
    'It&#x27;s mandatory to include #Preposterous &amp;#x27;live&#x27; and #fff color codes #1234',
    'Campaign page'
  );
  assert.deepEqual(rules.mandatoryHashtags, ['#Preposterous']);
  assert.equal(isBlacklistedHashtag('#x27'), true);
  assert.equal(isBlacklistedHashtag('#X27'), true);
  assert.equal(isBlacklistedHashtag('#39'), true);
  assert.equal(isBlacklistedHashtag('#TikTok'), true);
  assert.deepEqual(
    sanitizeHashtagList(['#x27', '#39', '#TikTok', '#clips', '#AutoBarista']),
    ['#AutoBarista']
  );

  assert.equal(
    decodeHtmlAndEscapes('Tom\\u0027s &amp;#x27;Clip&quot;'),
    'Tom\'s \'Clip"'
  );
});

test('isolateTargetCampaignContent stops ClipLaunch/meta/sidebar bleed and extracts RSC target campaign', () => {
  const rscPayload = JSON.stringify({
    campaign: {
      slug: 'foltyn-family-challenge',
      title: 'Foltyn Family Challenge',
      description:
        'Clip the funniest Foltyn gaming challenges and include #FoltynClips in your caption.',
      rules: 'Must feature Foltyn gameplay\nNo AI voiceovers allowed',
      hashtags: ['#FoltynClips', '#x27'],
    },
  });
  const escapedRsc = JSON.stringify(`5:${rscPayload}`);

  const html = `
    <html>
      <head>
        <meta property="og:description" content="ClipLaunch campaign on TikTok, Instagram, YouTube - earn money clipping!" />
        <meta name="description" content="ClipLaunch campaign on TikTok, Instagram, YouTube" />
      </head>
      <body>
        <nav><a href="/c/campaigns/other-unrelated-camp">Other Campaign #OtherTag</a></nav>
        <aside>
          <a href="/c/campaigns/cliplaunch-promo">ClipLaunch Campaign #ClipLaunch</a>
          <a href="https://instagram.com/@cliplaunch">ClipLaunch IG</a>
        </aside>
        <main>
          <h1>Foltyn Family Challenge</h1>
          <p>Clip the funniest Foltyn&#x27;s gaming moments and include #FoltynClips.</p>
        </main>
        <script>self.__next_f.push([1,${escapedRsc}])</script>
      </body>
    </html>
  `;

  const isolated = isolateTargetCampaignContent(html, 'foltyn-family-challenge');
  assert.equal(isolated.matchedTargetNode, true);
  assert.equal(isolated.title, 'Foltyn Family Challenge');
  assert.ok(isolated.summary?.includes('Foltyn'));
  assert.ok(!isolated.summary?.toLowerCase().includes('cliplaunch'));
  assert.deepEqual(isolated.hashtags, ['#FoltynClips']);
  assert.ok(!isolated.isolatedHtml.includes('#OtherTag'));
  assert.ok(!isolated.isolatedHtml.includes('#ClipLaunch'));

  assert.equal(
    isGenericSiteShellCopy(
      'ClipLaunch campaign on TikTok, Instagram, YouTube',
      'foltyn-family-challenge',
      'Foltyn Family Challenge'
    ),
    true
  );
});

test('validateCampaignBriefState rejects login walls and gated/shell-only responses with clear bot error', () => {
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

  const gatedHtml = `
    <html>
      <head><meta name="description" content="ClipLaunch campaign on TikTok, Instagram, YouTube" /></head>
      <body><main><button>Sign in to continue</button></main></body>
    </html>
  `;
  const isolated = isolateTargetCampaignContent(gatedHtml, 'secret-slug-123');

  assert.throws(
    () =>
      validateCampaignBriefState({
        html: gatedHtml,
        crCampaignId: 'secret-slug-123',
        sawAuthGate: false,
        isolated,
        metaTitle: 'Campaign secret-slug-123',
        metaSummary: '',
        rules: emptyRules,
        docMaterials: [],
        materialsLocked: true,
      }),
    (err: unknown) => err instanceof Error && err.message === BOT_AUTH_OR_GATED_ERROR
  );
});

test('buildDiscoveryQueries and filterRelevantCandidateVideos prevent irrelevant and cross-campaign video bleed', () => {
  const rules: CampaignRules = {
    aiBanned: false,
    aiBanReasons: [],
    mandatoryHashtags: ['#x27', '#TikTok', '#TomSegura'],
    requiredPhrases: [],
    requiredBioUrls: [],
    contentRules: [],
    prohibitedContent: [],
    otherRequirements: [],
  };

  const queries = buildDiscoveryQueries(
    'Tom Segura Preposterous',
    rules,
    [],
    'Best clips from Tom Segura comedy tour'
  );
  assert.ok(queries.includes('#TomSegura'));
  assert.ok(queries.some((q) => /Tom Segura/i.test(q)));
  assert.ok(!queries.some((q) => /#x27|#tiktok|cliplaunch/i.test(q)));

  const candidates: CandidateVideo[] = [
    {
      id: 'rel_1',
      campaignId: 'c_segura',
      platform: 'TikTok',
      authorHandle: '@comedyclips',
      videoUrl: 'https://www.tiktok.com/@comedyclips/video/744000000000001',
      caption: 'Tom Segura crowd work bit #TomSegura',
      hashtags: ['#TomSegura'],
      publishedAt: '2026-11-28T12:00:00Z',
      views: 250000,
      likes: 12000,
      comments: 300,
      engagementRate: 4.9,
      verificationTier: 'full_brief_match',
      matchExplanation: 'Matches brief',
    },
    {
      id: 'unrelated_1',
      campaignId: 'c_other',
      platform: 'YouTube Shorts',
      authorHandle: '@randomtech',
      videoUrl: 'https://www.youtube.com/shorts/unrelated01',
      caption: 'Building a $5000 gaming PC setup #pcbuild',
      hashtags: ['#pcbuild'],
      publishedAt: '2026-11-28T12:00:00Z',
      views: 900000,
      likes: 40000,
      comments: 800,
      engagementRate: 4.5,
      verificationTier: 'full_brief_match',
      matchExplanation: 'Noise',
    },
  ];

  const filtered = filterRelevantCandidateVideos(candidates, {
    title: 'Tom Segura Preposterous',
    summary: 'Tom Segura standup special clips',
    rules: { ...rules, mandatoryHashtags: ['#TomSegura'] },
    materials: [],
  });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].id, 'rel_1');
  assert.equal(normalizeCampaignSlug('Tom-Segura_Preposterous/'), 'tom-segura_preposterous');
});

test('Notion doc URL classification, UUID extraction, loadPageChunk parsing, and CONTENTREWARDS_COOKIE env parsing', () => {
  const mat1 = classifyMaterialUrl(
    'https://creator.notion.site/Campaign-Rules-a1b2c3d4e5f61234567890abcdef1234',
    'Campaign page (after join)'
  );
  assert.equal(mat1?.type, 'Doc');
  assert.equal(mat1?.label, 'Notion Rules Doc');
  assert.equal(
    extractNotionPageUuid(
      'https://www.notion.so/workspace/Rules-a1b2c3d4e5f61234567890abcdef1234'
    ),
    'a1b2c3d4-e5f6-1234-5678-90abcdef1234'
  );

  const parsedNotion = parseNotionLoadPageChunkText({
    recordMap: {
      block: {
        b1: {
          value: {
            properties: {
              title: [['Campaign Rules: Use #ClipfyRules and tag '], ['@ClipfyOfficial']],
            },
          },
        },
        b2: {
          value: {
            properties: {
              title: [['Must stay under 60 seconds']],
            },
          },
        },
      },
    },
  });
  assert.ok(parsedNotion.includes('#ClipfyRules'));
  assert.ok(parsedNotion.includes('@ClipfyOfficial'));
  assert.ok(parsedNotion.includes('Must stay under 60 seconds'));

  const prevEnv = process.env.CONTENTREWARDS_COOKIE;
  try {
    process.env.CONTENTREWARDS_COOKIE =
      '__Host-cr-access-token=header.eyJleHAiOjk5OTk5OTk5OTl9.sig; __Secure-cr-session=abc123';
    const envBot = getEnvContentRewardsCookie();
    assert.ok(envBot);
    assert.equal(envBot.status, 'active');
    assert.ok(envBot.cookieHeader.includes('__Host-cr-access-token='));
  } finally {
    if (prevEnv === undefined) delete process.env.CONTENTREWARDS_COOKIE;
    else process.env.CONTENTREWARDS_COOKIE = prevEnv;
  }
});

test('selectTop5CompliantVideos drops pre-start-date and non-matching videos and returns strictly Top 5 sorted by views', () => {
  const rules: CampaignRules = {
    aiBanned: false,
    aiBanReasons: [],
    mandatoryHashtags: ['#ApexClip'],
    requiredPhrases: [],
    requiredHandles: ['@apexcreator'],
    requiredBioUrls: [],
    contentRules: [],
    prohibitedContent: [],
    otherRequirements: [],
  };

  const candidates = [
    // Pre-start-date (even with huge views, must be dropped)
    {
      id: 'pre_start',
      campaignId: 'c_apex',
      platform: 'TikTok' as const,
      authorHandle: '@clipper_old',
      videoUrl: 'https://www.tiktok.com/@clipper_old/video/100',
      caption: 'Huge old clip #ApexClip',
      hashtags: ['#ApexClip'],
      publishedAt: '2026-11-29T23:59:00Z',
      views: 9_000_000,
      likes: 100_000,
      comments: 1000,
    },
    // Non-matching (post-start-date, no mandatory hashtag/handle, huge views -> must be dropped)
    {
      id: 'wrong_tags',
      campaignId: 'c_apex',
      platform: 'YouTube Shorts' as const,
      authorHandle: '@unrelated',
      videoUrl: 'https://www.youtube.com/shorts/wrongtags11',
      caption: 'Cooking pasta #food',
      hashtags: ['#food'],
      publishedAt: '2026-12-01T12:00:00Z',
      views: 5_000_000,
      likes: 50_000,
      comments: 500,
    },
    // 7 valid post-start-date compliant videos with varying views
    ...[120_000, 850_000, 410_000, 1_500_000, 620_000, 300_000, 990_000].map(
      (views, idx) => ({
        id: `valid_${idx}`,
        campaignId: 'c_apex',
        platform: (idx % 3 === 0
          ? 'TikTok'
          : idx % 3 === 1
          ? 'YouTube Shorts'
          : 'Instagram Reels') as 'TikTok' | 'YouTube Shorts' | 'Instagram Reels',
        authorHandle: `@clipper_${idx}`,
        videoUrl:
          idx % 3 === 0
            ? `https://www.tiktok.com/@clipper_${idx}/video/74400000000000${idx}`
            : idx % 3 === 1
            ? `https://www.youtube.com/shorts/validVid00${idx}`
            : `https://www.instagram.com/reel/DCxValid00${idx}/`,
        caption: `Apex highlight #ApexClip ${idx}`,
        hashtags: ['#ApexClip'],
        publishedAt: '2026-12-01T10:00:00Z',
        views,
        likes: Math.round(views * 0.04),
        comments: 100,
      })
    ),
  ];

  const result = selectTop5CompliantVideos(candidates, rules, '2026-11-30', {
    title: 'Apex Creator Campaign',
    summary: 'Clip Apex highlights',
    materials: [],
  });

  assert.equal(result.videos.length, 5);
  assert.deepEqual(
    result.videos.map((v) => v.views),
    [1_500_000, 990_000, 850_000, 620_000, 410_000]
  );
  assert.ok(!result.videos.some((v) => v.id === 'pre_start' || v.id === 'wrong_tags'));
  assert.equal(result.kpis.bestVideoViews, 1_500_000);
  assert.equal(result.kpis.viewsToBeat5th, 410_000);
});

test('subject-anchored search & strict relevance gate block generic #mindset/#motivation clips while keeping creator clips', () => {
  const rules: CampaignRules = {
    aiBanned: false,
    aiBanReasons: [],
    mandatoryHashtags: ['#mindset', '#motivation', '#success', '#business', '#entrepreneur'],
    requiredPhrases: [],
    requiredHandles: ['@JasonWojoOfficial'],
    requiredBioUrls: [],
    contentRules: [{ text: 'Must feature Jason Wojo speaking on camera', source: 'Google Doc' }],
    prohibitedContent: [],
    otherRequirements: [],
  };

  assert.equal(isGenericBroadHashtag('#mindset'), true);
  assert.equal(isGenericBroadHashtag('#JasonWojo'), false);

  const subjects = extractCampaignSubjects({
    title: 'Jason Wojo Clipping Campaign',
    summary: 'Clip Jason Wojo business and agency moments',
    rules,
    materials: [],
  });
  assert.equal(subjects.primarySubject, 'Jason Wojo');
  assert.ok(subjects.subjectTerms.includes('jason wojo'));
  assert.ok(subjects.subjectTerms.includes('jasonwojo'));

  const queries = buildDiscoveryQueries(
    'Jason Wojo Clipping Campaign',
    rules,
    [],
    'Clip Jason Wojo business and agency moments'
  );
  assert.ok(queries.some((q) => /jason wojo/i.test(q)));
  assert.ok(queries.some((q) => /@JasonWojoOfficial/i.test(q)));
  // Generic hashtags must NEVER appear as bare standalone queries
  for (const bareGeneric of ['#mindset', '#motivation', '#success', '#business', '#entrepreneur']) {
    assert.ok(
      !queries.some((q) => q.trim().toLowerCase() === bareGeneric),
      `Bare generic hashtag ${bareGeneric} must not be queried alone`
    );
  }

  const candidates: CandidateVideo[] = [
    {
      id: 'wojo_real_1',
      campaignId: 'c_wojo',
      platform: 'TikTok',
      authorHandle: '@wojoclips_daily',
      videoUrl: 'https://www.tiktok.com/@wojoclips_daily/video/7440123456789012345',
      caption: 'Jason Wojo explains scaling an agency to $100k/mo #mindset',
      hashtags: ['#mindset'],
      publishedAt: '2026-12-01T10:00:00Z',
      views: 420_000,
      likes: 18_000,
      comments: 310,
      engagementRate: 4.3,
      verificationTier: 'full_brief_match',
      matchExplanation: 'Subject match',
    },
    {
      id: 'wojo_no_tag_2',
      campaignId: 'c_wojo',
      platform: 'YouTube Shorts',
      authorHandle: '@JasonWojoOfficial',
      videoUrl: 'https://www.youtube.com/shorts/wojoClip002',
      caption: 'Why most agency owners stay broke',
      hashtags: [],
      publishedAt: '2026-12-01T14:00:00Z',
      views: 880_000,
      likes: 35_000,
      comments: 620,
      engagementRate: 4.0,
      verificationTier: 'tag_date_near_match',
      matchExplanation: 'Handle match',
    },
    {
      id: 'unrelated_mindset_viral',
      campaignId: 'c_wojo',
      platform: 'TikTok',
      authorHandle: '@genericquotes',
      videoUrl: 'https://www.tiktok.com/@genericquotes/video/7440999999999999999',
      caption: 'Wake up at 4am and hustle every day #mindset #motivation #success #business #entrepreneur',
      hashtags: ['#mindset', '#motivation', '#success', '#business', '#entrepreneur'],
      publishedAt: '2026-12-01T15:00:00Z',
      views: 5_400_000,
      likes: 250_000,
      comments: 4000,
      engagementRate: 4.7,
      verificationTier: 'full_brief_match',
      matchExplanation: 'Generic viral noise',
    },
  ];

  const relevant = filterRelevantCandidateVideos(candidates, {
    title: 'Jason Wojo Clipping Campaign',
    summary: 'Clip Jason Wojo business and agency moments',
    rules,
    materials: [],
  });
  assert.deepEqual(
    relevant.map((v) => v.id).sort(),
    ['wojo_no_tag_2', 'wojo_real_1']
  );

  const ranked = selectTop5CompliantVideos(candidates, rules, '2026-11-30', {
    title: 'Jason Wojo Clipping Campaign',
    summary: 'Clip Jason Wojo business and agency moments',
    materials: [],
  });
  assert.equal(ranked.videos.length, 2);
  assert.ok(!ranked.videos.some((v) => v.id === 'unrelated_mindset_viral'));
  assert.deepEqual(
    ranked.videos.map((v) => v.id),
    ['wojo_no_tag_2', 'wojo_real_1']
  );
});

test('extractRulesDeterministically and mergeRules strip Google Doc source-label noise', () => {
  const rawRules = [
    '- Google Doc',
    'Google Doc',
    'Notion',
    'Campaign page',
    '- Must clip original creator footage under 60 seconds - Google Doc',
    '- No AI voiceovers or re-uploads — Google Doc',
  ].join('\n');

  const extracted = extractRulesDeterministically(rawRules, 'Google Doc');
  const merged = mergeRules(extracted, {
    contentRules: [
      { text: 'Google Doc', source: 'Google Doc' },
      { text: '- Google Doc', source: 'Google Doc' },
    ],
    prohibitedContent: [{ text: 'Google Doc', source: 'Google Doc' }],
    otherRequirements: [{ text: 'Campaign page', source: 'Campaign page' }],
  });

  const allTexts = [
    ...merged.contentRules.map((r) => r.text),
    ...merged.prohibitedContent.map((r) => r.text),
    ...merged.otherRequirements.map((r) => r.text),
  ];

  assert.ok(allTexts.length >= 2);
  for (const t of allTexts) {
    assert.ok(!/^(?:-\s*)?(?:google\s+doc|notion|campaign\s+page)$/i.test(t), `Noise left in rules: ${t}`);
    assert.ok(!/(?:-|–|—)\s*google\s+doc$/i.test(t), `Trailing Google Doc suffix left in rule: ${t}`);
  }
});

test('zero-cost web fallback helpers detect Apify 402 limits and parse TikTok/IG fallback fixtures', () => {
  const rawApify402 =
    '{"error":{"type":"platform-feature-disabled","message":"You have exceeded your monthly usage limit of $5.00 for your current monthly usage cycle"}}';
  assert.equal(isApifyQuotaOrBillingError(rawApify402), true);
  assert.equal(sanitizeProviderError(rawApify402), 'Web Fallback Active');

  // 2026-12-01T00:00:00Z = 1796083200s -> (1796083200n << 32n) = 7714118678791454720
  const syntheticSnowflake = ((1796083200n << 32n) | 123456n).toString();
  const decodedIso = parseTikTokSnowflakeIso(
    `https://www.tiktok.com/@wojoclips/video/${syntheticSnowflake}`
  );
  assert.equal(decodedIso, '2026-12-01T00:00:00.000Z');

  assert.equal(parseViewCountFromText('1.4M views on TikTok'), 1_400_000);
  assert.equal(parseViewCountFromText('245K plays'), 245_000);
  assert.equal(parseViewCountFromText('12,345 views'), 12_345);

  const ddgTikTokHtml = `
    <div class="result">
      <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.tiktok.com%2F%40wojoclips%2Fvideo%2F${syntheticSnowflake}">Jason Wojo Sales Tip</a>
      <a class="result__snippet">Jason Wojo breaks down cold calling · 420K views · Dec 1, 2026</a>
    </div>
  `;
  const ttHits = parseWebSearchHtmlLinks(ddgTikTokHtml, 'TikTok');
  assert.equal(ttHits.length, 1);
  assert.equal(
    ttHits[0].url,
    `https://www.tiktok.com/@wojoclips/video/${syntheticSnowflake}`
  );
  assert.ok(ttHits[0].snippet.includes('420K views'));

  const bingReelsHtml = `
    <li class="b_algo">
      <h2><a href="https://www.instagram.com/reels/DCxWojo1234/?igsh=abc">Jason Wojo Reel</a></h2>
      <p>Jason Wojo scaling blueprint · 910K views</p>
    </li>
  `;
  const igHits = parseWebSearchHtmlLinks(bingReelsHtml, 'Instagram Reels');
  assert.equal(igHits.length, 1);
  assert.equal(igHits[0].url, 'https://www.instagram.com/reel/DCxWojo1234/');

  const embedHtml = `
    <script>
      window.__data = {
        "video_play_count": 315000,
        "edge_media_preview_like": {"count": 14200},
        "taken_at_timestamp": 1796169600,
        "owner": {"username": "JasonWojoOfficial"},
        "edge_media_to_caption": {"edges": [{"node": {"text": "Jason Wojo agency scaling secret"}}]}
      };
    </script>
  `;
  const embedDetails = parseInstagramEmbedDetails(embedHtml);
  assert.equal(embedDetails.views, 315_000);
  assert.equal(embedDetails.likes, 14_200);
  assert.equal(embedDetails.authorHandle, '@JasonWojoOfficial');
  assert.equal(embedDetails.caption, 'Jason Wojo agency scaling secret');
  assert.equal(embedDetails.publishedAt, '2026-12-02T00:00:00.000Z');
});

test('extractCampaignAnchorTerms excludes generic stop-list words and enforces hard AND gate with zero padding', () => {
  const genericTagRules: CampaignRules = {
    aiBanned: false,
    aiBanReasons: [],
    mandatoryHashtags: [
      '#mindset',
      '#motivation',
      '#success',
      '#business',
      '#entrepreneur',
      '#comedy',
      '#funny',
      '#gaming',
      '#clips',
      '#clipping',
      '#viral',
      '#fyp',
      '#shorts',
      '#reels',
      '#edit',
      '#Boeshi',
    ],
    requiredPhrases: [{ text: 'Link in bio', source: 'Google Doc' }],
    requiredHandles: ['@BoeshiOfficial'],
    requiredBioUrls: [],
    contentRules: [{ text: 'Clip Boeshi or GTA 6 gameplay moments', source: 'Google Doc' }],
    prohibitedContent: [],
    otherRequirements: [],
  };

  const anchorTerms = extractCampaignAnchorTerms({
    title: 'Boeshi Clipping Campaign',
    summary: 'Clip Boeshi and GTA 6 funny gaming clips',
    rules: genericTagRules,
    materials: [],
  });

  assert.ok(anchorTerms.includes('boeshi'));
  assert.ok(anchorTerms.includes('@boeshiofficial'));
  assert.ok(anchorTerms.includes('gta 6'));

  for (const banned of [
    'mindset',
    '#mindset',
    'motivation',
    'success',
    'business',
    'entrepreneur',
    'comedy',
    'funny',
    'gaming',
    'clips',
    'clipping',
    'viral',
    'fyp',
    'shorts',
    'reels',
    'edit',
    'link in bio',
  ]) {
    assert.ok(!anchorTerms.includes(banned), `Stop-listed term "${banned}" leaked into anchorTerms`);
  }

  const queries = buildDiscoveryQueries(
    'Boeshi Clipping Campaign',
    genericTagRules,
    [],
    'Clip Boeshi and GTA 6 funny gaming clips'
  );
  assert.ok(queries.length > 0);
  for (const q of queries) {
    assert.equal(
      isQueryAnchoredToTerms(q, anchorTerms),
      true,
      `Query "${q}" is not anchored to campaignAnchorTerms`
    );
  }

  // Only 1 qualifying video exists; generic phrase + generic hashtag viral video must be discarded with NO padding
  const candidates: CandidateVideo[] = [
    {
      id: 'valid_boeshi_1',
      campaignId: 'c_boeshi',
      platform: 'YouTube Shorts',
      authorHandle: '@boeshiclips',
      videoUrl: 'https://www.youtube.com/shorts/boeshiValid1',
      caption: 'Boeshi clutches the final round! Link in bio #Boeshi #gaming',
      hashtags: ['#Boeshi'],
      publishedAt: '2026-12-01T10:00:00Z',
      views: 95_000,
      likes: 4_000,
      comments: 90,
      engagementRate: 4.3,
      verificationTier: 'full_brief_match',
      matchExplanation: 'Valid',
    },
    {
      id: 'unrelated_generic_phrase_viral',
      campaignId: 'c_boeshi',
      platform: 'TikTok',
      authorHandle: '@hustle_mindset',
      videoUrl: 'https://www.tiktok.com/@hustle_mindset/video/7440999888777666555',
      caption: 'Link in bio! Wake up and hustle #mindset #motivation #success #gaming #comedy',
      hashtags: ['#mindset', '#motivation', '#success', '#gaming', '#comedy'],
      publishedAt: '2026-12-01T12:00:00Z',
      views: 8_200_000,
      likes: 300_000,
      comments: 5_000,
      engagementRate: 3.7,
      verificationTier: 'full_brief_match',
      matchExplanation: 'Noise',
    },
  ];

  const ranked = selectTop5CompliantVideos(candidates, genericTagRules, '2026-11-30', {
    title: 'Boeshi Clipping Campaign',
    summary: 'Clip Boeshi and GTA 6 funny gaming clips',
    materials: [],
  });

  // Strictly returns 1 valid video — never pads with unrelated viral video
  assert.equal(ranked.videos.length, 1);
  assert.equal(ranked.videos[0].id, 'valid_boeshi_1');
});



