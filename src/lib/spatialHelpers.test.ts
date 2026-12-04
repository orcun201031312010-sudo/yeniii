import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSparklinePoints,
  derivePipelineStages,
  formatCompactNumber,
  parseCompliantCaptionSegments,
} from './spatialHelpers.ts';

describe('spatialHelpers', () => {
  it('highlights mandatory hashtags and product-scoped conditional phrases accurately', () => {
    const rules = {
      mandatoryHashtags: ['#SharkCryoGlow', '#AutoBarista'],
      requiredPhrases: [
        {
          text: 'Certifié Dispositif Médical (CE)',
          source: 'Google Doc',
          appliesWhenKeywords: ['sharkcryoglow', 'cryoglow'],
        },
        {
          text: 'Sponsored by Shark',
          source: 'Campaign page',
        },
      ],
    };

    const cryoCaption =
      'Mon avis honnête Certifié Dispositif Médical (CE) Sponsored by Shark #SharkCryoGlow #viral';
    const cryoResult = parseCompliantCaptionSegments(cryoCaption, rules);
    assert.equal(cryoResult.allCompliant, true);
    assert.equal(cryoResult.applicablePhrasesCount, 2);
    assert.equal(cryoResult.skippedPhrasesCount, 0);
    assert.ok(cryoResult.segments.some((s) => s.kind === 'phrase_ok'));
    assert.ok(cryoResult.segments.some((s) => s.kind === 'hashtag_ok' && s.text === '#SharkCryoGlow'));
    assert.ok(cryoResult.segments.some((s) => s.kind === 'hashtag_extra' && s.text === '#viral'));

    // AutoBarista clip should skip the Shark CryoGlow-only CE phrase!
    const baristaCaption = 'Best morning espresso! Sponsored by Shark #AutoBarista';
    const baristaResult = parseCompliantCaptionSegments(baristaCaption, rules);
    assert.equal(baristaResult.allCompliant, true);
    assert.equal(baristaResult.applicablePhrasesCount, 1);
    assert.equal(baristaResult.skippedPhrasesCount, 1);
  });

  it('builds bounded SVG sparkline coordinates without NaN', () => {
    const empty = buildSparklinePoints([], 120, 36);
    assert.ok(empty.path.startsWith('M '));
    assert.ok(empty.areaPath.endsWith('Z'));

    const real = buildSparklinePoints([1000, 4500, 12000, 32000], 120, 36);
    assert.equal(real.points.length, 4);
    assert.equal(real.points[0].x, 0);
    assert.equal(real.points[3].x, 120);
  });

  it('derives 5-stage pipeline progression cleanly', () => {
    const queued = derivePipelineStages({ mode: 'remix', progress: 40, jobStatus: 'queued' });
    assert.equal(queued.length, 5);
    assert.equal(queued[0].status, 'done');
    assert.equal(queued[1].status, 'done');
    assert.equal(queued[2].status, 'active');
    assert.equal(queued[3].status, 'pending');

    const completed = derivePipelineStages({ mode: 'remix', progress: 100, jobStatus: 'completed' });
    assert.ok(completed.every((s) => s.status === 'done'));
  });

  it('formats compact metric numbers consistently', () => {
    assert.equal(formatCompactNumber(1_460_000), '1.5M');
    assert.equal(formatCompactNumber(84_200), '84.2K');
    assert.equal(formatCompactNumber(920), '920');
  });
});
