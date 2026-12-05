import test from 'node:test';
import assert from 'node:assert/strict';
import type { PublicAuditFeedItem } from '../../shared/types';
import {
  buildCuratedAuditFallback,
  getShowcaseDetailForItem,
  hasHexHashToken,
} from './landingShowcase';

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;

function assertZeroEmojiAndHex(value: string, context: string) {
  assert.equal(EMOJI_REGEX.test(value), false, `Found emoji in ${context}: ${value}`);
  assert.equal(hasHexHashToken(value), false, `Found hex-hash token in ${context}: ${value}`);
}

test('UUID-slugged live campaigns resolve cleanly without hex hashes or emojis', () => {
  const liveSamples: PublicAuditFeedItem[] = [
    {
      id: 'aud_biz2gig',
      campaignSlug: '068fa456-02b8-43ba-a982-f24f479fbe03',
      campaignTitle: 'Biz2Gig UGC Campaign',
      campaignUrl: 'https://contentrewards.com/c/campaigns/068fa456-02b8-43ba-a982-f24f479fbe03',
      cpmRate: 2.0,
      rulesCount: 20,
      analyzedAt: new Date().toISOString(),
      isFeatured: false,
      maskedUser: 'd****',
      actionType: 'audited',
    },
    {
      id: 'aud_foltyn',
      campaignSlug: 'ec9a0d02-4ff0-4d0d-a85f-9b5bcf699388',
      campaignTitle: 'GTA 6 x Foltyn',
      campaignUrl: 'https://contentrewards.com/c/campaigns/ec9a0d02-4ff0-4d0d-a85f-9b5bcf699388',
      cpmRate: 1.5,
      rulesCount: 20,
      analyzedAt: new Date().toISOString(),
      isFeatured: false,
      maskedUser: 'o****',
      actionType: 'audited',
    },
    {
      id: 'aud_unknown_uuid',
      campaignSlug: 'a1b2c3d4-9988-4f01-a9e1-778899aabbcc',
      campaignTitle: 'Midnight Fitness Sprint',
      campaignUrl: 'https://contentrewards.com/c/campaigns/a1b2c3d4-9988-4f01-a9e1-778899aabbcc',
      cpmRate: 1.85,
      rulesCount: 11,
      analyzedAt: new Date().toISOString(),
      isFeatured: false,
      maskedUser: 'm****',
      actionType: 'audited',
    },
  ];

  for (const item of liveSamples) {
    const detail = getShowcaseDetailForItem(item);
    assertZeroEmojiAndHex(detail.requiredMention, `${item.campaignTitle} requiredMention`);
    assertZeroEmojiAndHex(detail.mandatoryHashtags, `${item.campaignTitle} mandatoryHashtags`);
    assertZeroEmojiAndHex(detail.shieldSampleCaption, `${item.campaignTitle} shieldSampleCaption`);
    assert.equal(detail.velocityChart.length, 7);
    assert.equal(detail.topClips.length, 5);

    for (const clip of detail.topClips) {
      assertZeroEmojiAndHex(clip.handle, `${item.campaignTitle} clip handle`);
      assertZeroEmojiAndHex(clip.xray.hookFormula, `${item.campaignTitle} xray hookFormula`);
      assertZeroEmojiAndHex(clip.xray.cutCadence, `${item.campaignTitle} xray cutCadence`);
      assertZeroEmojiAndHex(clip.xray.captionPlacement, `${item.campaignTitle} xray captionPlacement`);
    }
  }

  const bizDetail = getShowcaseDetailForItem(liveSamples[0]);
  assert.equal(bizDetail.requiredMention, '@biz2gig');
  assert.equal(bizDetail.mandatoryHashtags, '#biz2gig #ugc #sidehustle');

  const foltynDetail = getShowcaseDetailForItem(liveSamples[1]);
  assert.equal(foltynDetail.requiredMention, '@foltyn');
  assert.equal(foltynDetail.mandatoryHashtags, '#gta6 #foltyn #gaming');
});

test('curated presets provide genuinely distinct 7-day curves and full preview data with zero emojis', () => {
  const curated = buildCuratedAuditFallback().filter((item) => item.actionType !== 'tracked_payout');
  const curveSignatures = new Set<string>();

  for (const item of curated) {
    const detail = getShowcaseDetailForItem(item);
    assert.equal(detail.velocityChart.length, 7);
    assert.equal(detail.topClips.length, 5);
    assert.equal(detail.hooksPreview.length, 3);
    assert.equal(detail.shieldChecks.length, 4);

    const normalizedShape = detail.velocityChart.map((pt) => pt.value).join(',');
    curveSignatures.add(normalizedShape);

    assertZeroEmojiAndHex(detail.requiredMention, item.campaignSlug);
    assertZeroEmojiAndHex(detail.mandatoryHashtags, item.campaignSlug);
    for (const hook of detail.hooksPreview) {
      assertZeroEmojiAndHex(hook.hookScript, item.campaignSlug);
      assertZeroEmojiAndHex(hook.angle, item.campaignSlug);
    }
    for (const check of detail.shieldChecks) {
      assertZeroEmojiAndHex(check.detail, item.campaignSlug);
    }
  }

  assert.equal(curveSignatures.size, curated.length, 'Each curated campaign should have a distinct 7-day curve');
});
