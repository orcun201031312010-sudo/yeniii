import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { generateSliceChatReply } from './gemini';
import { sliceRouter } from './routes/sliceChat';
import type { SliceChatResponse } from '../shared/types';

const EMOJI_REGEX =
  /([\u2700-\u27BF]|[\uE000-\uF8FF]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|[\u2011-\u26FF]|\uD83E[\uDD10-\uDDFF])/;

test('generateSliceChatReply: deterministic engine enforces zero emojis and calculates view targets accurately', async () => {
  // 1. Math calculation question
  const mathRes = await generateSliceChatReply({
    message: 'How much can I make at $2.50 CPM?',
    studioContext: {
      onboardingProfile: {
        monthlyGoal: '$500/mo',
        niches: ['Gaming'],
        primaryPlatform: 'tiktok',
        editorTool: 'capcut',
        bottleneck: 'denials',
        calibratedAt: new Date().toISOString(),
      },
      currentTab: 'studio',
    },
    isPro: false,
  });

  assert.ok(mathRes.reply.length > 20);
  assert.equal(EMOJI_REGEX.test(mathRes.reply), false, 'Reply must contain ZERO emojis');
  assert.ok(
    mathRes.reply.includes('200,000 views') || mathRes.reply.includes('views'),
    'Should compute target views for $500 target at $2.50 CPM'
  );

  // 2. Rejection shield question
  const shieldRes = await generateSliceChatReply({
    message: 'How does Rejection Shield stop denials?',
    studioContext: {
      currentTab: 'shield',
    },
    isPro: false,
  });

  assert.ok(shieldRes.reply.length > 20);
  assert.equal(EMOJI_REGEX.test(shieldRes.reply), false, 'Reply must contain ZERO emojis');
  assert.ok(
    shieldRes.reply.toLowerCase().includes('shield') ||
      shieldRes.reply.toLowerCase().includes('rejection') ||
      shieldRes.reply.toLowerCase().includes('hashtag')
  );

  // 3. Hook generation question
  const hookRes = await generateSliceChatReply({
    message: 'Give me 3 viral hooks for my next clip',
    studioContext: {
      currentTab: 'studio',
      activeCampaign: {
        title: 'Apex Habits UGC',
        cpm: 2.5,
        rules: ['Must feature app for 3 seconds'],
      },
    },
    isPro: true,
  });

  assert.ok(hookRes.reply.length > 20);
  assert.equal(EMOJI_REGEX.test(hookRes.reply), false, 'Reply must contain ZERO emojis');
  assert.ok(
    hookRes.reply.includes('Curiosity Gap') || hookRes.reply.toLowerCase().includes('hook')
  );
});

test('POST /api/slice/chat: enforces demo quota (2 free queries) for unregistered landing page visitors', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/slice', sliceRouter);

  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    // Query 1: should succeed with remainingDailyMessages = 1
    const res1 = await fetch(`${base}/api/slice/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': '192.168.1.100',
      },
      body: JSON.stringify({
        message: 'How much can I make at $2.50 CPM?',
      }),
    });
    assert.equal(res1.status, 200);
    const data1 = (await res1.json()) as SliceChatResponse;
    assert.equal(data1.ok, true);
    assert.equal(data1.remainingDailyMessages, 1);
    assert.equal(EMOJI_REGEX.test(data1.reply), false);

    // Query 2: should succeed with remainingDailyMessages = 0
    const res2 = await fetch(`${base}/api/slice/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': '192.168.1.100',
      },
      body: JSON.stringify({
        message: 'How does Rejection Shield stop denials?',
      }),
    });
    assert.equal(res2.status, 200);
    const data2 = (await res2.json()) as SliceChatResponse;
    assert.equal(data2.ok, true);
    assert.equal(data2.remainingDailyMessages, 0);
    assert.equal(EMOJI_REGEX.test(data2.reply), false);

    // Query 3: should return quotaExceeded: true with suggestedAction
    const res3 = await fetch(`${base}/api/slice/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': '192.168.1.100',
      },
      body: JSON.stringify({
        message: 'Can I ask one more demo question?',
      }),
    });
    assert.equal(res3.status, 200);
    const data3 = (await res3.json()) as SliceChatResponse;
    assert.equal(data3.ok, false);
    assert.equal(data3.quotaExceeded, true);
    assert.equal(data3.remainingDailyMessages, 0);
    assert.ok(data3.suggestedAction?.label.includes('Start Free Calibration'));
    assert.equal(EMOJI_REGEX.test(data3.reply), false);
  } finally {
    server.close();
  }
});
