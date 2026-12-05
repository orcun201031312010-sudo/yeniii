import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDiscordReferralInvite,
  buildDiscordRulesSummary,
  buildSponsorPitchMessage,
  calculateCpmViewTarget,
  captureReferralCodeFromUrl,
  formatLaunchCountdown,
  parseRequiredTagTokens,
  runQuickCaptionPreCheck,
  sanitizeReferralCode,
} from './growthPack';

test('growthPack referral helpers sanitize codes, capture query params, and enforce zero-emoji Discord & Sponsor copy', () => {
  assert.equal(sanitizeReferralCode('  clip-abc123 '), 'CLIP-ABC123');
  assert.equal(sanitizeReferralCode('ab'), null);
  assert.equal(sanitizeReferralCode('invalid code!'), null);
  assert.equal(captureReferralCodeFromUrl('?ref=clip-vip99&utm=discord'), 'CLIP-VIP99');
  assert.equal(captureReferralCodeFromUrl('?utm_source=x'), null);

  const discordMsg = buildDiscordReferralInvite('https://clipfy.app/?ref=CLIP-VIP99');
  assert.ok(discordMsg.includes('https://clipfy.app/?ref=CLIP-VIP99'));
  assert.ok(discordMsg.includes('+15 Free Credits'));
  assert.equal(/\p{Extended_Pictographic}/u.test(discordMsg), false);

  const sponsorMsg = buildSponsorPitchMessage('https://clipfy.app/?ref=CLIP-VIP99');
  assert.ok(sponsorMsg.includes('https://clipfy.app/?ref=CLIP-VIP99'));
  assert.ok(sponsorMsg.includes('Content Rewards'));
  assert.equal(/\p{Extended_Pictographic}/u.test(sponsorMsg), false);
});

test('buildDiscordRulesSummary formats clean zero-emoji Discord Markdown brief export', () => {
  const summary = buildDiscordRulesSummary({
    title: 'Millionaire Viral Clipping',
    cpmRate: 2.5,
    cutoffDate: '2026-11-15',
    requiredBioUrl: 'https://crawfordlegacygroup.com',
    requiredMentions: ['@cashonlyjon'],
    mandatoryHashtags: ['#CrawfordLegacyGroup'],
    publicBriefUrl: 'https://clipfy.app/?brief=abc123XYZ',
  });
  assert.ok(summary.includes('**Millionaire Viral Clipping — Brief Rules**'));
  assert.ok(summary.includes('**CPM Rate:** $2.50 / 1,000 views'));
  assert.ok(summary.includes('**Cutoff Date:** 2026-11-15'));
  assert.ok(summary.includes('**Required Bio Link:** https://crawfordlegacygroup.com'));
  assert.ok(summary.includes('**Mandatory @mentions:** @cashonlyjon'));
  assert.ok(summary.includes('**Mandatory #hashtags:** #CrawfordLegacyGroup'));
  assert.ok(summary.includes('**Public Brief Link:** https://clipfy.app/?brief=abc123XYZ'));
  assert.equal(/\p{Extended_Pictographic}/u.test(summary), false);
});

test('formatLaunchCountdown renders clean tabular remaining time string', () => {
  assert.equal(formatLaunchCountdown(14 * 3600 + 38 * 60 + 22), 'Ends in 14h 38m 22s');
  assert.equal(formatLaunchCountdown(65), 'Ends in 00h 01m 05s');
  assert.equal(formatLaunchCountdown(-10), 'Ends in 00h 00m 00s');
});

test('calculateCpmViewTarget computes exact views and daily clip pace for target payout and CPM', () => {
  const res = calculateCpmViewTarget({
    targetPayoutUsd: 500,
    cpmUsd: 2.5,
    assumedAvgViewsPerClip: 10000,
  });
  assert.equal(res.valid, true);
  assert.equal(res.requiredViews, 200_000);
  assert.equal(res.dailyViews30d, 6667);
  assert.equal(res.clipsNeededAtAvg, 20);
  assert.equal(res.dailyClips30d, 0.7);

  const invalid = calculateCpmViewTarget({ targetPayoutUsd: 0, cpmUsd: 2 });
  assert.equal(invalid.valid, false);
  assert.equal(invalid.requiredViews, 0);
});

test('runQuickCaptionPreCheck verifies required @mentions and #hashtags accurately', () => {
  assert.deepEqual(parseRequiredTagTokens('@cashonlyjon, #CrawfordLegacyGroup'), [
    '@cashonlyjon',
    '#CrawfordLegacyGroup',
  ]);

  const passing = runQuickCaptionPreCheck({
    draftCaption: 'Watch how this mindset shift works @cashonlyjon #CrawfordLegacyGroup #viral',
    requiredTagsInput: '@cashonlyjon #CrawfordLegacyGroup',
  });
  assert.equal(passing.status, 'pass');
  assert.deepEqual(passing.matchedTokens, ['@cashonlyjon', '#CrawfordLegacyGroup']);
  assert.deepEqual(passing.missingTokens, []);
  assert.equal(passing.mentionsCount, 1);
  assert.equal(passing.hashtagsCount, 2);

  const missing = runQuickCaptionPreCheck({
    draftCaption: 'Great breakdown here #CrawfordLegacyGroup',
    requiredTagsInput: '@cashonlyjon #CrawfordLegacyGroup',
  });
  assert.equal(missing.status, 'needs_fixes');
  assert.deepEqual(missing.matchedTokens, ['#CrawfordLegacyGroup']);
  assert.deepEqual(missing.missingTokens, ['@cashonlyjon']);
});
