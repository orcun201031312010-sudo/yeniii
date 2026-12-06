import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  buildCapCutTimedSrt,
  buildHookCapCutSrt,
  formatSrtTimecode,
} from '../shared/engine';
import type { AdminSystemHealthResponse, Campaign } from '../shared/types';

const EMOJI_RE = /\p{Extended_Pictographic}/u;

test('buildCapCutTimedSrt and buildHookCapCutSrt emit 0-3s hook followed by 4s timed beat cues with zero emojis', () => {
  assert.equal(formatSrtTimecode(0), '00:00:00,000');
  assert.equal(formatSrtTimecode(3), '00:00:03,000');
  assert.equal(formatSrtTimecode(7), '00:00:07,000');

  const bpSrt = buildCapCutTimedSrt({
    id: 'bp_test',
    title: 'Viral Cut Blueprint',
    targetFormat: '9:16 Vertical Short',
    timeline: {
      hook: 'Stop scrolling right now! 🔥',
      pacingAndBroll: 'Cut every 1.2 seconds; zoom on reaction.',
      payoffAndLoop: 'Show final result and loop cleanly.',
    },
    captionSuggestion: 'Try this workflow today #clipping',
  });

  assert.equal(EMOJI_RE.test(bpSrt), false, 'Blueprint .SRT must contain zero emojis');
  assert.ok(bpSrt.includes('1\n00:00:00,000 --> 00:00:03,000\nStop scrolling right now!'));
  assert.ok(bpSrt.includes('2\n00:00:03,000 --> 00:00:07,000\nCut every 1.2 seconds'));
  assert.ok(bpSrt.includes('3\n00:00:07,000 --> 00:00:11,000\nzoom on reaction.'));
  assert.ok(bpSrt.includes('4\n00:00:11,000 --> 00:00:15,000\nShow final result and loop cleanly.'));

  const hookSrt = buildHookCapCutSrt({
    hookText: 'Nobody talks about this creator loophole 🚀',
    pacingBeat: 'Show dashboard proof. Cut to B-roll!',
    payoffBeat: 'Reveal $2.50 CPM payout tier.',
  });

  assert.equal(EMOJI_RE.test(hookSrt), false, 'Hook .SRT must contain zero emojis');
  assert.ok(
    hookSrt.includes('1\n00:00:00,000 --> 00:00:03,000\nNobody talks about this creator loophole')
  );
  assert.ok(hookSrt.includes('2\n00:00:03,000 --> 00:00:07,000\nShow dashboard proof.'));
  assert.ok(hookSrt.includes('3\n00:00:07,000 --> 00:00:11,000\nCut to B-roll!'));
  assert.ok(hookSrt.includes('4\n00:00:11,000 --> 00:00:15,000\nReveal $2.50 CPM payout tier.'));
});

test('POST /api/analyze-raw and GET /api/admin/health enforce auth, validate input, extract raw briefs, and check all 5 subsystems', async () => {
  const originalCwd = process.cwd();
  const originalGeminiKey = process.env.GEMINI_API_KEY;
  const originalYoutubeKey = process.env.YOUTUBE_API_KEY;
  const originalApifyToken = process.env.APIFY_API_TOKEN;
  const originalWhopKey = process.env.WHOP_API_KEY;
  const originalWhopSecret = process.env.WHOP_WEBHOOK_SECRET;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-prelaunch-test-'));

  try {
    process.chdir(tmpDir);
    fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
    process.env.GEMINI_API_KEY = 'test-secret-gemini-value';
    process.env.YOUTUBE_API_KEY = 'test-secret-youtube-value';
    process.env.APIFY_API_TOKEN = 'test-secret-apify-value';
    process.env.WHOP_API_KEY = 'test-secret-whop-key';
    process.env.WHOP_WEBHOOK_SECRET = 'test-secret-whop-webhook';

    const { ensureDefaultAdminAccount, flushDbWrites, initDb, mutateDb } = await import(
      './db'
    );
    const { signSessionToken } = await import('./vault');
    const { createAnalyzeRawRouter } = await import('./routes/analyzeRaw');
    const { adminRouter } = await import('./routes/remixAndAdmin');

    await initDb();
    await ensureDefaultAdminAccount();

    let adminId = '';
    let adminEmail = '';
    let creatorId = '';
    let modId = '';

    await mutateDb((db) => {
      const admin = db.users.find((u) => u.is_admin);
      assert.ok(admin);
      adminId = admin.id;
      adminEmail = admin.email;
      db.cacheHitsSaved = 7;

      const now = new Date().toISOString();
      creatorId = `u_creator_${Date.now()}`;
      modId = `u_mod_${Date.now()}`;
      db.users.push(
        {
          id: creatorId,
          email: 'creator@clipfy.test',
          name: 'Creator User',
          passwordHash: 'hash',
          is_admin: false,
          credits: 10,
          personalCrStatus: 'not_connected',
          remixDefaults: {
            aspectRatio: '9:16',
            captionStyle: 'bold_hormozi',
            autoIncludeMandatoryHashtags: true,
            autoIncludeRequiredCaption: true,
          },
          createdAt: now,
        },
        {
          id: modId,
          email: 'mod@clipfy.test',
          name: 'Mod User',
          passwordHash: 'hash',
          is_admin: false,
          isModerator: true,
          credits: 10,
          personalCrStatus: 'not_connected',
          remixDefaults: {
            aspectRatio: '9:16',
            captionStyle: 'bold_hormozi',
            autoIncludeMandatoryHashtags: true,
            autoIncludeRequiredCaption: true,
          },
          createdAt: now,
        }
      );
    });

    const adminToken = signSessionToken({
      userId: adminId,
      email: adminEmail,
      is_admin: true,
    });
    const creatorToken = signSessionToken({
      userId: creatorId,
      email: 'creator@clipfy.test',
      is_admin: false,
    });
    const modToken = signSessionToken({
      userId: modId,
      email: 'mod@clipfy.test',
      is_admin: false,
    });

    const mockAnalyzeRaw = async () => ({
      campaignTitle: 'Apex Focus UGC',
      summary: 'Clip honest productivity app screen recordings on TikTok and Shorts.',
      startDate: '2026-12-01',
      cpmRateText: '$2.25 / 1K views',
      cpmRateNumber: 2.25,
      allowedPlatforms: ['tiktok', 'youtube'] as Array<'tiktok' | 'youtube' | 'instagram'>,
      subjectEntities: ['Apex Focus'],
      entitySearchTerms: ['Apex Focus'],
      entityHashtags: ['apexfocus'],
      searchQueries: ['Apex Focus app review'],
      strictMatchTerms: ['Apex Focus', '#apexfocus'],
      mandatoryHashtags: ['#apexfocus'],
      requiredPhrases: [{ text: 'Try Apex Focus free', source: 'Gemini brief audit' }],
      requiredHandles: ['@apexfocusapp'],
      requiredBioUrls: [{ url: 'https://apexfocus.app', source: 'Gemini brief audit' }],
      cleanRules: [{ text: '1080p vertical 15-45s clips', source: 'Gemini brief audit' }],
      prohibited: [{ text: 'No generative AI video', source: 'Gemini brief audit' }],
      sourceAssets: [],
      aiBanned: true,
      aiBanReasons: ['No generative AI video'],
      budgetRemaining: 4200,
      budgetRemainingPercent: 80,
      maxPayoutPerClip: 500,
      modelUsed: 'gemini-3.5-flash-lite',
    });

    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use('/api/analyze-raw', createAnalyzeRawRouter(mockAnalyzeRaw));
    app.use('/api/admin', adminRouter);

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      // 1. POST /api/analyze-raw auth & validation
      const unauthRaw = await fetch(`${base}/api/analyze-raw`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: 'Must use #clipfy and $2 CPM' }),
      });
      assert.equal(unauthRaw.status, 401);

      const emptyRaw = await fetch(`${base}/api/analyze-raw`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creatorToken}`,
        },
        body: JSON.stringify({ rawText: 'hi' }),
      });
      assert.equal(emptyRaw.status, 400);

      const badMimeRaw = await fetch(`${base}/api/analyze-raw`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creatorToken}`,
        },
        body: JSON.stringify({
          imageBase64: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
        }),
      });
      assert.equal(badMimeRaw.status, 400);

      // 1x1 valid PNG pixel
      const tinyPngBase64 =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

      const validRaw = await fetch(`${base}/api/analyze-raw`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creatorToken}`,
        },
        body: JSON.stringify({
          rawText: 'Apex Focus UGC $2.25 CPM TikTok & YouTube Shorts only #apexfocus',
          imageBase64: tinyPngBase64,
          runDiscovery: false,
        }),
      });
      assert.equal(validRaw.status, 201);
      const validRawJson = (await validRaw.json()) as {
        ok: boolean;
        sourceMode: string;
        campaign: Campaign;
      };
      assert.equal(validRawJson.ok, true);
      assert.equal(validRawJson.sourceMode, 'screenshot + text');
      assert.equal(validRawJson.campaign.title, 'Apex Focus UGC');
      assert.deepEqual(validRawJson.campaign.allowedPlatforms, ['tiktok', 'youtube']);
      assert.equal(validRawJson.campaign.rules.aiBanned, true);
      assert.ok(validRawJson.campaign.rules.mandatoryHashtags.includes('#apexfocus'));

      // 2. GET /api/admin/health RBAC & subsystem diagnostics
      const unauthHealth = await fetch(`${base}/api/admin/health`);
      assert.equal(unauthHealth.status, 401);

      const modHealth = await fetch(`${base}/api/admin/health`, {
        headers: { Authorization: `Bearer ${modToken}` },
      });
      assert.equal(modHealth.status, 403);

      const adminHealth = await fetch(`${base}/api/admin/health`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(adminHealth.status, 200);
      const healthBody = (await adminHealth.json()) as AdminSystemHealthResponse;
      assert.equal(healthBody.ok, true);
      assert.equal(healthBody.cacheHitsSaved, 7);
      assert.equal(healthBody.checks.length, 5);

      const byId = new Map(healthBody.checks.map((c) => [c.id, c]));
      assert.equal(byId.get('supabase')?.status, 'missing');
      assert.equal(byId.get('gemini')?.status, 'connected');
      assert.equal(byId.get('youtube')?.status, 'connected');
      assert.equal(byId.get('apify')?.status, 'connected');
      assert.equal(byId.get('whop')?.status, 'connected');

      // Ensure zero secrets leak in /api/admin/health JSON
      const serializedHealth = JSON.stringify(healthBody);
      for (const secretVal of [
        'test-secret-gemini-value',
        'test-secret-youtube-value',
        'test-secret-apify-value',
        'test-secret-whop-key',
        'test-secret-whop-webhook',
      ]) {
        assert.equal(
          serializedHealth.includes(secretVal),
          false,
          `Health response must never expose ${secretVal}`
        );
      }
      assert.equal(EMOJI_RE.test(serializedHealth), false, 'Health response must contain zero emojis');
    } finally {
      server.close();
      await flushDbWrites();
    }
  } finally {
    process.chdir(originalCwd);
    if (originalGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalGeminiKey;
    if (originalYoutubeKey === undefined) delete process.env.YOUTUBE_API_KEY;
    else process.env.YOUTUBE_API_KEY = originalYoutubeKey;
    if (originalApifyToken === undefined) delete process.env.APIFY_API_TOKEN;
    else process.env.APIFY_API_TOKEN = originalApifyToken;
    if (originalWhopKey === undefined) delete process.env.WHOP_API_KEY;
    else process.env.WHOP_API_KEY = originalWhopKey;
    if (originalWhopSecret === undefined) delete process.env.WHOP_WEBHOOK_SECRET;
    else process.env.WHOP_WEBHOOK_SECRET = originalWhopSecret;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
