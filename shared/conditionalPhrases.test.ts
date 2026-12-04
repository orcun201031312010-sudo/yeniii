import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAppliesWhenKeywords,
  extractInstagramMetaMp4Url,
  extractRulesDeterministically,
  findRawFootageFolderMaterials,
  mergeRules,
  parseRequiredPhraseLine,
  phraseRuleApplies,
  pickInstagramGraphqlMp4Url,
  runPreflightCheck,
  selectApplicablePhrases,
  verifyAndRankVideos,
} from './engine';
import type { Campaign, CampaignRules, ProvidedMaterial } from './types';

function emptyRules(): CampaignRules {
  return {
    aiBanned: false,
    aiBanReasons: [],
    mandatoryHashtags: [],
    requiredPhrases: [],
    requiredBioUrls: [],
    contentRules: [],
    prohibitedContent: [],
    otherRequirements: [],
  };
}

const CE_PHRASE = 'Certifié Dispositif Médical (CE)';

test('buildAppliesWhenKeywords emits full product key + distinguishing suffix, never the bare brand', () => {
  assert.deepEqual(buildAppliesWhenKeywords('Shark CryoGlow'), ['sharkcryoglow', 'cryoglow']);
  assert.deepEqual(buildAppliesWhenKeywords('#SharkCryoGlow'), ['sharkcryoglow', 'cryoglow']);
  const multi = buildAppliesWhenKeywords('Shark CryoGlow & AutoBarista');
  assert.ok(multi.includes('cryoglow'));
  assert.ok(multi.includes('autobarista'));
  assert.ok(!multi.includes('shark'));
});

test('parseRequiredPhraseLine detects the French "Product : « phrase » obligatoire" rule', () => {
  const parsed = parseRequiredPhraseLine(
    `Shark CryoGlow : « ${CE_PHRASE} » obligatoire dans la légende`
  );
  assert.equal(parsed?.text, CE_PHRASE);
  assert.deepEqual(parsed?.appliesWhenKeywords, ['sharkcryoglow', 'cryoglow']);
});

test('parseRequiredPhraseLine detects "For <Product>, ..." and trailing "only for <Product>" scopes', () => {
  const forRule = parseRequiredPhraseLine(
    'For Shark CryoGlow, caption must include "Medical Device (CE)"'
  );
  assert.equal(forRule?.text, 'Medical Device (CE)');
  assert.ok(forRule?.appliesWhenKeywords?.includes('cryoglow'));

  const trailing = parseRequiredPhraseLine(
    'Caption must include "Medical Device (CE)" only for Shark CryoGlow'
  );
  assert.equal(trailing?.text, 'Medical Device (CE)');
  assert.ok(trailing?.appliesWhenKeywords?.includes('sharkcryoglow'));
});

test('generic prefixes stay unconditional', () => {
  const generic = parseRequiredPhraseLine('Required caption: "Watch the full launch"');
  assert.equal(generic?.text, 'Watch the full launch');
  assert.equal(generic?.appliesWhenKeywords, undefined);

  const note = parseRequiredPhraseLine('Note: caption must include "Link in bio"');
  assert.equal(note?.text, 'Link in bio');
  assert.equal(note?.appliesWhenKeywords, undefined);

  assert.equal(parseRequiredPhraseLine('Videos must be vertical 9:16'), null);
});

test('extractRulesDeterministically stores appliesWhenKeywords only for scoped phrases', () => {
  const rules = extractRulesDeterministically(
    [
      `Shark CryoGlow : « ${CE_PHRASE} » obligatoire dans la légende`,
      'Required caption: "Watch the full launch"',
    ].join('\n'),
    'Google Doc'
  );
  assert.equal(rules.requiredPhrases?.length, 2);
  assert.deepEqual(rules.requiredPhrases?.[0].appliesWhenKeywords, ['sharkcryoglow', 'cryoglow']);
  assert.equal(rules.requiredPhrases?.[1].appliesWhenKeywords, undefined);
});

test('phraseRuleApplies is accent/spacing/case insensitive and unscoped rules always apply', () => {
  const scoped = { text: CE_PHRASE, source: 'Brief', appliesWhenKeywords: ['sharkcryoglow', 'cryoglow'] };
  assert.equal(phraseRuleApplies(scoped, 'Mask test #SharkCryoGlow'), true);
  assert.equal(phraseRuleApplies(scoped, 'Shark Cryo-Glow review'), true);
  assert.equal(phraseRuleApplies(scoped, 'Espresso #AutoBarista'), false);
  assert.equal(phraseRuleApplies({ text: 'x y z', source: 'Brief' }, 'anything'), true);
  assert.equal(selectApplicablePhrases([scoped], '#AutoBarista').length, 0);
});

test('Ninja scenario: CE phrase is only enforced on Shark CryoGlow videos', () => {
  const rules: CampaignRules = {
    ...emptyRules(),
    mandatoryHashtags: ['#SharkCryoGlow', '#AutoBarista', '#LuxeCafeMiniPlus', '#SharkPowerDetectSpeed'],
    requiredPhrases: [
      { text: CE_PHRASE, source: 'Google Doc', appliesWhenKeywords: ['sharkcryoglow', 'cryoglow'] },
    ],
  };
  const base = { campaignId: 'c_ninja', likes: 100, comments: 10, publishedAt: '2026-11-28T10:00:00Z' };

  const result = verifyAndRankVideos(
    [
      {
        ...base,
        id: 'cryo_ok',
        platform: 'TikTok',
        authorHandle: '@a',
        videoUrl: 'https://www.tiktok.com/@a/video/7440123456789012301',
        caption: `Mask routine ${CE_PHRASE} #SharkCryoGlow`,
        hashtags: ['#SharkCryoGlow'],
        views: 400000,
      },
      {
        ...base,
        id: 'cryo_missing',
        platform: 'TikTok',
        authorHandle: '@b',
        videoUrl: 'https://www.tiktok.com/@b/video/7440123456789012302',
        caption: 'Trying the mask #SharkCryoGlow',
        hashtags: ['#SharkCryoGlow'],
        views: 300000,
      },
      {
        ...base,
        id: 'barista',
        platform: 'TikTok',
        authorHandle: '@c',
        videoUrl: 'https://www.tiktok.com/@c/video/7440123456789012303',
        caption: 'Espresso at home #AutoBarista',
        hashtags: ['#AutoBarista'],
        views: 250000,
      },
      {
        ...base,
        id: 'power',
        platform: 'TikTok',
        authorHandle: '@d',
        videoUrl: 'https://www.tiktok.com/@d/video/7440123456789012304',
        caption: 'Hair dryer test #SharkPowerDetectSpeed',
        hashtags: ['#SharkPowerDetectSpeed'],
        views: 200000,
      },
    ],
    rules,
    '2026-11-26',
    true
  );

  const tier = (id: string) => result.videos.find((v) => v.id === id)?.verificationTier;
  assert.equal(tier('cryo_ok'), 'full_brief_match');
  assert.equal(tier('cryo_missing'), 'tag_date_near_match');
  assert.equal(tier('barista'), 'full_brief_match');
  assert.equal(tier('power'), 'full_brief_match');
});

test('mergeRules keeps a phrase scoped when any source scopes it', () => {
  const base: CampaignRules = {
    ...emptyRules(),
    requiredPhrases: [{ text: CE_PHRASE, source: 'Campaign page' }],
  };
  const merged = mergeRules(base, {
    requiredPhrases: [
      { text: CE_PHRASE, source: 'Google Doc', appliesWhenKeywords: ['cryoglow'] },
    ],
  });
  assert.equal(merged.requiredPhrases.length, 1);
  assert.deepEqual(merged.requiredPhrases[0].appliesWhenKeywords, ['cryoglow']);
});

test('runPreflightCheck only demands scoped phrases when the caption mentions that product', () => {
  const campaign: Campaign = {
    id: 'camp_1',
    userId: 'u1',
    crCampaignId: 'cr1',
    url: 'https://contentrewards.com/c/campaigns/cr1',
    title: 'Ninja',
    summary: 'Summary',
    status: 'done',
    startDateIsApprox: false,
    materialsLocked: false,
    diagnostics: [],
    rules: {
      ...emptyRules(),
      requiredPhrases: [
        { text: 'Watch full episode', source: 'Brief' },
        { text: CE_PHRASE, source: 'Brief', appliesWhenKeywords: ['sharkcryoglow', 'cryoglow'] },
      ],
    },
    materials: [],
    platformStats: [],
    videos: [],
    kpis: { viewsToBeat5th: 0, medianViews: 0, bestVideoViews: 0, avgEngagement: 0 },
    updatedAt: new Date().toISOString(),
  };

  const barista = runPreflightCheck(campaign, {
    draftCaption: 'Great clip Watch full episode #AutoBarista',
    bioUrl: '',
    clipDurationSeconds: 30,
    usesOriginalFootageOnly: true,
  });
  assert.equal(barista.overallPassed, true);

  const cryo = runPreflightCheck(campaign, {
    draftCaption: 'Great clip Watch full episode #SharkCryoGlow',
    bioUrl: '',
    clipDurationSeconds: 30,
    usesOriginalFootageOnly: true,
  });
  assert.equal(cryo.overallPassed, false);
  assert.ok(cryo.suggestedCompliantCaption.includes(CE_PHRASE));
});

test('pickInstagramGraphqlMp4Url reads video_url, video_versions and carousel children', () => {
  assert.equal(
    pickInstagramGraphqlMp4Url({
      data: { xdt_shortcode_media: { is_video: true, video_url: 'https://scontent.cdninstagram.com/v/t50.mp4?x=1' } },
    }),
    'https://scontent.cdninstagram.com/v/t50.mp4?x=1'
  );
  assert.equal(
    pickInstagramGraphqlMp4Url({
      data: { xdt_shortcode_media: { video_versions: [{ url: 'https://cdn.example.com/v.mp4' }] } },
    }),
    'https://cdn.example.com/v.mp4'
  );
  assert.equal(
    pickInstagramGraphqlMp4Url({
      data: {
        xdt_shortcode_media: {
          edge_sidecar_to_children: {
            edges: [{ node: { video_url: 'https://cdn.example.com/child.mp4' } }],
          },
        },
      },
    }),
    'https://cdn.example.com/child.mp4'
  );
  assert.equal(
    pickInstagramGraphqlMp4Url({ data: { xdt_shortcode_media: { video_url: 'https://www.instagram.com/reel/abc/' } } }),
    null
  );
  assert.equal(pickInstagramGraphqlMp4Url({ data: { xdt_shortcode_media: null } }), null);
});

test('extractInstagramMetaMp4Url reads og:video / twitter:player:stream in either attribute order', () => {
  assert.equal(
    extractInstagramMetaMp4Url(
      '<head><meta property="og:image" content="https://cdn.example.com/a.jpg"><meta content="https://cdn.example.com/reel.mp4?a=1&amp;b=2" property="og:video"></head>'
    ),
    'https://cdn.example.com/reel.mp4?a=1&b=2'
  );
  assert.equal(
    extractInstagramMetaMp4Url(
      '<meta name="twitter:player:stream" content="https://cdn.example.com/stream.mp4">'
    ),
    'https://cdn.example.com/stream.mp4'
  );
  assert.equal(
    extractInstagramMetaMp4Url(
      '<meta property="og:video" content="/videos/ABC123/1">',
      'https://www.ddinstagram.com/reel/ABC123/'
    ),
    'https://www.ddinstagram.com/videos/ABC123/1'
  );
  assert.equal(
    extractInstagramMetaMp4Url('<meta property="og:image" content="https://cdn.example.com/a.jpg">'),
    null
  );
});

test('findRawFootageFolderMaterials returns only Drive/Dropbox folder links', () => {
  const materials: ProvidedMaterial[] = [
    { id: '1', type: 'Doc', label: 'Brief', url: 'https://docs.google.com/document/d/abc', source: 'Campaign page' },
    { id: '2', type: 'Video', label: 'Drive', url: 'https://drive.google.com/drive/folders/xyz', source: 'Campaign page' },
    { id: '3', type: 'Video', label: 'Ref Reel', url: 'https://www.instagram.com/reel/C8xYz/', source: 'Campaign page' },
    { id: '4', type: 'Video', label: 'Dropbox', url: 'https://www.dropbox.com/sh/123/clips', source: 'Campaign page' },
  ];
  assert.deepEqual(
    findRawFootageFolderMaterials(materials).map((m) => m.id),
    ['2', '4']
  );
});
