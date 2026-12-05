import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

test('Activation Checklist: 5-step $5 Studio Credit rewards (idempotent, server-verified, JSON-only)', async () => {
  const originalCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-activation-test-'));

  try {
    process.chdir(tmpDir);
    fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });

    const { authRouter } = await import('./routes/authAndSettings');
    const { creditsRouter } = await import('./routes/credits');
    const { campaignsRouter } = await import('./routes/campaignsAndCopilot');
    const { channelsRouter } = await import('./routes/channels');
    const { trackerRouter } = await import('./routes/tracker');
    const { createAnalyzeRawRouter } = await import('./routes/analyzeRaw');

    const stubAnalyzeRaw = async () => ({
      campaignTitle: 'Stub Activation Campaign',
      summary: 'Extracted brief for activation test',
      cpmRateNumber: 2.5,
      maxPayoutPerClip: 500,
      budgetRemaining: 5000,
      budgetRemainingPercent: 50,
      allowedPlatforms: ['TikTok', 'YouTube Shorts', 'Instagram Reels'] as Array<
        'TikTok' | 'YouTube Shorts' | 'Instagram Reels'
      >,
      startDate: '2026-01-01',
      modelUsed: 'stub-test',
      subjectEntities: ['Clipfy'],
      searchQueries: [],
      strictMatchTerms: ['#clipfy'],
      searchStrategy: {
        primaryHashtags: [],
        fallbackKeywords: [],
      },
      sourceAssets: [],
      rules: {
        aiBanned: false,
        aiBanReasons: [],
        mandatoryHashtags: ['#clipfy'],
        requiredPhrases: [],
        requiredHandles: [],
        requiredBioUrls: [],
        contentRules: [],
        prohibitedContent: [],
        otherRequirements: [],
      },
    });

    const app = express();
    app.use(express.json({ limit: '2mb' }));
    app.use('/api/auth', authRouter);
    app.use('/api/credits', creditsRouter);
    app.use('/api/campaigns/analyze-raw', createAnalyzeRawRouter(stubAnalyzeRaw as any));
    app.use('/api/campaigns', campaignsRouter);
    app.use('/api/channels', channelsRouter);
    app.use('/api/tracker', trackerRouter);

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. Register user #1 (first user is admin, gets 40 credits starting balance)
      const regAdmin = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'founder@clipfy.test',
          password: 'Password123!',
          name: 'Founder',
        }),
      });
      assert.equal(regAdmin.status, 201);

      // Register regular member user #2 (starts with 25 credits + seeded sample campaigns)
      const regMember = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'clipper@clipfy.test',
          password: 'Password123!',
          name: 'Clipper',
        }),
      });
      assert.equal(regMember.status, 201);
      const memberJson = (await regMember.json()) as {
        token: string;
        user: { id: string; credits: number };
      };
      const token = memberJson.token;
      const startCredits = memberJson.user.credits;
      assert.equal(startCredits, 25);

      const authHeaders = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      };

      // 2. Verify GET /api/credits and GET /api/credits/activation start at 0/5 ($0 / $5)
      const creditsRes1 = await fetch(`${baseUrl}/api/credits`, { headers: authHeaders });
      assert.equal(creditsRes1.status, 200);
      assert.match(creditsRes1.headers.get('content-type') || '', /application\/json/i);
      const creditsJson1 = (await creditsRes1.json()) as any;
      assert.equal(creditsJson1.activationSummary.completedCount, 0);
      assert.equal(creditsJson1.activationSummary.totalSteps, 5);
      assert.equal(creditsJson1.activationSummary.earnedUsd, 0);
      assert.equal(creditsJson1.activationSummary.maxUsd, 5);
      assert.equal(creditsJson1.credits.balance, 25);

      const actRes1 = await fetch(`${baseUrl}/api/credits/activation`, { headers: authHeaders });
      assert.equal(actRes1.status, 200);
      const actJson1 = (await actRes1.json()) as any;
      assert.equal(actJson1.summary.completedCount, 0);
      assert.equal(actJson1.user.credits, 25);

      // Reject arbitrary client step completion before campaign exists
      const badStepRes = await fetch(`${baseUrl}/api/credits/activation/step`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ stepId: 'audit_first_brief' }),
      });
      assert.equal(badStepRes.status, 400);
      assert.match(badStepRes.headers.get('content-type') || '', /application\/json/i);

      // 3. Step 1: audit_first_brief via POST /api/campaigns/analyze-raw (+5 Cr)
      const step1Res = await fetch(`${baseUrl}/api/campaigns/analyze-raw`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          rawText: 'Campaign brief rules: use #clipfy hashtag, $2.50 CPM, original clips only.',
          sourceUrl: 'https://contentrewards.com/c/campaigns/activation-test',
          runDiscovery: false,
        }),
      });
      assert.equal(step1Res.status, 201);
      const step1Json = (await step1Res.json()) as any;
      assert.ok(step1Json.campaign?.id);
      assert.equal(step1Json.user.credits, 30);
      assert.ok(step1Json.user.activationChecklist.completedSteps.audit_first_brief);

      // 4. Step 2: connect_channel via POST /api/channels/pages (+5 Cr)
      const step2Res = await fetch(`${baseUrl}/api/channels/pages`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          platform: 'tiktok',
          handle: '@clipper_studio',
          name: 'Clipper Studio',
          bioUrl: 'https://clipfy.app/demo',
        }),
      });
      assert.equal(step2Res.status, 201);
      const step2Json = (await step2Res.json()) as any;
      assert.equal(step2Json.user.credits, 35);
      assert.ok(step2Json.user.activationChecklist.completedSteps.connect_channel);

      // Repeat Step 2 to guarantee idempotency (must NOT double-credit)
      const step2RepeatRes = await fetch(`${baseUrl}/api/channels/pages`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          platform: 'instagram',
          handle: '@clipper_reels',
          name: 'Clipper Reels',
        }),
      });
      assert.equal(step2RepeatRes.status, 201);
      const step2RepeatJson = (await step2RepeatRes.json()) as any;
      assert.equal(step2RepeatJson.user.credits, 35);

      // 5. Step 3: verify_rejection_shield via POST /api/campaigns/:id/preflight-check (+5 Cr)
      const step3Res = await fetch(
        `${baseUrl}/api/campaigns/${step1Json.campaign.id}/preflight-check`,
        {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            draftCaption: 'Checking compliance with #clipfy',
            bioUrl: 'https://clipfy.app/demo',
            clipDurationSeconds: 28,
            usesOriginalFootageOnly: true,
          }),
        }
      );
      assert.equal(step3Res.status, 200);
      const step3Json = (await step3Res.json()) as any;
      assert.equal(step3Json.user.credits, 40);
      assert.ok(step3Json.user.activationChecklist.completedSteps.verify_rejection_shield);

      // 6. Step 4: generate_hooks_or_srt via POST /api/credits/activation/step (+5 Cr)
      const step4Res = await fetch(`${baseUrl}/api/credits/activation/step`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ stepId: 'generate_hooks_or_srt' }),
      });
      assert.equal(step4Res.status, 200);
      const step4Json = (await step4Res.json()) as any;
      assert.equal(step4Json.user.credits, 45);
      assert.ok(step4Json.user.activationChecklist.completedSteps.generate_hooks_or_srt);

      // 7. Step 5: log_first_clip via POST /api/tracker/clips (+5 Cr -> total 50 Cr)
      const step5Res = await fetch(`${baseUrl}/api/tracker/clips`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          campaignId: step1Json.campaign.id,
          postUrl: 'https://www.tiktok.com/@clipper_studio/video/1234567890',
          initialViews: 4200,
          status: 'Pending Review',
        }),
      });
      assert.equal(step5Res.status, 201);
      const step5Json = (await step5Res.json()) as any;
      assert.equal(step5Json.user.credits, 50);
      assert.ok(step5Json.user.activationChecklist.completedSteps.log_first_clip);

      // 8. Final activation summary check: 5/5 steps, 25/25 credits ($5/$5)
      const actFinalRes = await fetch(`${baseUrl}/api/credits/activation`, { headers: authHeaders });
      assert.equal(actFinalRes.status, 200);
      const actFinalJson = (await actFinalRes.json()) as any;
      assert.equal(actFinalJson.summary.completedCount, 5);
      assert.equal(actFinalJson.summary.earnedCredits, 25);
      assert.equal(actFinalJson.summary.earnedUsd, 5);
      assert.equal(actFinalJson.user.credits, 50);

      // 9. Dismiss checklist persists cleanly
      const dismissRes = await fetch(`${baseUrl}/api/credits/activation/dismiss`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ dismissed: true }),
      });
      assert.equal(dismissRes.status, 200);
      const dismissJson = (await dismissRes.json()) as any;
      assert.equal(dismissJson.checklist.dismissed, true);
      assert.equal(dismissJson.user.activationChecklist.dismissed, true);
    } finally {
      server.close();
    }
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
