import assert from 'node:assert/strict';
import test from 'node:test';
import type { Campaign } from '../shared/types';
import { normalizeLoadedDb } from './db';
import {
  enforceRequiredTokensOnCaption,
  extractMandatoryCaptionTokens,
} from './gemini';
import {
  checkChannelBioCompliance,
  parseIso8601DurationSeconds,
  parseYouTubeChannelInput,
  shortMatchesCampaign,
} from './services/youtubeChannels';

function makeSampleCampaign(overrides: Partial<Campaign> = {}): Campaign {
  return {
    id: 'camp_sample_1',
    userId: 'user_1',
    url: 'https://contentrewards.com/c/campaigns/whop-clippers',
    crCampaignId: 'whop-clippers',
    campaignSlug: 'whop-clippers',
    title: 'Whop Clipper Bounty',
    summary: 'Clip top moments and drive traffic to Whop.',
    status: 'done',
    startDateIsApprox: false,
    materialsLocked: false,
    diagnostics: [],
    cpmRate: 2.5,
    maxPayoutPerClip: 500,
    budgetRemaining: 4200,
    budgetRemainingPercent: 75,
    rules: {
      aiBanned: false,
      aiBanReasons: [],
      mandatoryHashtags: ['#whop', '#clipfy'],
      requiredPhrases: [
        { text: 'Link in bio to join', source: 'Campaign Brief' },
      ],
      requiredHandles: ['@whop'],
      requiredBioUrls: [
        { url: 'https://whop.com/clippers', source: 'Campaign Brief' },
      ],
      contentRules: [],
      prohibitedContent: [],
      otherRequirements: [],
    },
    materials: [],
    platformStats: [],
    videos: [],
    kpis: {
      bestVideoViews: 100000,
      medianViews: 45000,
      viewsToBeat5th: 25000,
      avgEngagement: 5.2,
    },
    strictMatchTerms: ['whop clipper'],
    subjectEntities: ['whop'],
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

test('parseYouTubeChannelInput parses @handles, channel URLs, and bare IDs', () => {
  assert.deepEqual(parseYouTubeChannelInput('@clipmaster'), {
    handle: '@clipmaster',
  });
  assert.deepEqual(
    parseYouTubeChannelInput('https://www.youtube.com/@ClipVaultDaily/shorts'),
    { handle: '@ClipVaultDaily' }
  );
  assert.deepEqual(
    parseYouTubeChannelInput('https://youtube.com/channel/UC1234567890abcdef12345'),
    { channelId: 'UC1234567890abcdef12345' }
  );
  assert.deepEqual(parseYouTubeChannelInput('UC1234567890abcdef12345'), {
    channelId: 'UC1234567890abcdef12345',
  });
});

test('parseIso8601DurationSeconds converts ISO 8601 durations accurately', () => {
  assert.equal(parseIso8601DurationSeconds('PT42S'), 42);
  assert.equal(parseIso8601DurationSeconds('PT1M15S'), 75);
  assert.equal(parseIso8601DurationSeconds('PT1H2M3S'), 3723);
  assert.equal(parseIso8601DurationSeconds('invalid'), 0);
});

test('shortMatchesCampaign detects campaign matches via hashtags or subject terms', () => {
  const campaign = makeSampleCampaign();
  assert.equal(
    shortMatchesCampaign(
      {
        title: 'How creators scale faster #whop',
        description: 'Full breakdown for clippers',
      },
      campaign
    ),
    true
  );
  assert.equal(
    shortMatchesCampaign(
      {
        title: 'Cooking pasta at midnight',
        description: 'Italian recipe vlog',
      },
      campaign
    ),
    false
  );
});

test('checkChannelBioCompliance verifies required campaign bio URLs', () => {
  const campaign = makeSampleCampaign();
  const ok = checkChannelBioCompliance(
    'Official clips channel. Join at whop.com/clippers today.',
    campaign
  );
  assert.equal(ok.status, 'compliant');
  assert.equal(ok.missingUrls.length, 0);

  const missing = checkChannelBioCompliance(
    'Daily finance clips and highlights.',
    campaign
  );
  assert.equal(missing.status, 'missing');
  assert.deepEqual(missing.missingUrls, ['https://whop.com/clippers']);

  const noneRequired = checkChannelBioCompliance(
    'Daily clips.',
    makeSampleCampaign({
      rules: {
        ...makeSampleCampaign().rules,
        requiredBioUrls: [],
      },
    })
  );
  assert.equal(noneRequired.status, 'not_required');

  const multiUrlCampaign = makeSampleCampaign({
    rules: {
      ...makeSampleCampaign().rules,
      requiredBioUrls: [
        { url: 'https://apps.apple.com/app/apexhabits/id123', source: 'Campaign page' },
        { url: 'https://www.tiktok.com/@apexhabitsapp', source: 'Campaign page' },
        { url: 'https://www.apexhabits.app/', source: 'Campaign page' },
      ],
    },
  });
  const primaryOnlyCompliant = checkChannelBioCompliance(
    'Habit clips daily — try apexhabits.app',
    multiUrlCampaign
  );
  assert.equal(primaryOnlyCompliant.status, 'compliant');
  assert.deepEqual(primaryOnlyCompliant.requiredUrls, ['https://www.apexhabits.app/']);
  assert.deepEqual(primaryOnlyCompliant.missingUrls, []);
});

test('extractMandatoryCaptionTokens and enforceRequiredTokensOnCaption strip emojis and enforce tokens', () => {
  const campaign = makeSampleCampaign();
  const tokens = extractMandatoryCaptionTokens(
    campaign,
    'Custom draft #extra @myhandle'
  );
  assert.ok(tokens.hashtags.includes('#whop'));
  assert.ok(tokens.hashtags.includes('#extra'));
  assert.ok(tokens.mentions.includes('@whop'));
  assert.ok(tokens.mentions.includes('@myhandle'));
  assert.ok(tokens.requiredPhrases.includes('Link in bio to join'));

  const enforced = enforceRequiredTokensOnCaption(
    'Wait until the ending 🔥🚀',
    tokens
  );
  assert.ok(!/[\u{1F300}-\u{1FAFF}]/u.test(enforced.caption));
  assert.ok(enforced.caption.includes('Link in bio to join'));
  assert.ok(enforced.caption.includes('@whop'));
  assert.ok(enforced.caption.includes('#whop'));
  assert.ok(enforced.caption.includes('#clipfy'));
});

test('normalizeLoadedDb preserves connectedYouTubeChannels and socialThemePages', () => {
  const normalized = normalizeLoadedDb({
    users: [
      {
        id: 'u_test',
        name: 'Test Creator',
        email: 'test@clipfy.io',
        credits: 20,
        connectedYouTubeChannels: [
          {
            id: 'yt_UC123',
            channelId: 'UC123',
            title: 'Test Clips',
            handle: '@testclips',
            avatarUrl: 'https://example.com/avatar.jpg',
            subscriberCount: 1500,
            description: 'Clips channel',
            uploadsPlaylistId: 'UU123',
            recentShorts: [],
            lastSyncedAt: '2026-12-04T00:00:00.000Z',
            connectedAt: '2026-12-04T00:00:00.000Z',
          },
        ],
        socialThemePages: [
          {
            id: 'page_1',
            platform: 'tiktok',
            handle: '@clipvault_tt',
            postedCampaignIds: ['camp_sample_1'],
            createdAt: '2026-12-04T00:00:00.000Z',
          },
        ],
      },
    ],
  });

  assert.equal(normalized.users[0].connectedYouTubeChannels?.length, 1);
  assert.equal(normalized.users[0].connectedYouTubeChannels?.[0].handle, '@testclips');
  assert.equal(normalized.users[0].socialThemePages?.length, 1);
  assert.equal(
    normalized.users[0].socialThemePages?.[0].postedCampaignIds[0],
    'camp_sample_1'
  );
});
