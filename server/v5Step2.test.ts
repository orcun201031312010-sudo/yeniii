import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

test('Step 2 persistence: Supabase accepts SUPABASE_ANON_KEY fallback and local_json works without keys', async () => {
  const { createDbController } = await import('./db');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-supa-anon-'));
  const prevUrl = process.env.SUPABASE_URL;
  const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevAnon = process.env.SUPABASE_ANON_KEY;

  try {
    // 1. No env keys -> local_json fallback
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_ANON_KEY;

    const dbPath = path.join(tmpDir, 'clipfy-db.json');
    const localCtrl = createDbController({ dbPath });
    await localCtrl.initDb();
    assert.equal(localCtrl.getStorageMode(), 'local_json');
    assert.equal(localCtrl.getSupabaseKeyMode(), null);

    // 2. SUPABASE_URL + SUPABASE_ANON_KEY -> supabase mode with anon key mode
    process.env.SUPABASE_URL = 'https://example-clipfy.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key-for-test';
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    let savedState = false;
    const anonCtrl = createDbController({
      dbPath,
      supabaseClient: {
        async loadState() {
          return { data: null };
        },
        async saveState() {
          savedState = true;
          return {};
        },
      },
    });

    await anonCtrl.initDb();
    assert.equal(anonCtrl.getStorageMode(), 'supabase');
    assert.equal(anonCtrl.getSupabaseKeyMode(), 'anon');
    await anonCtrl.mutateDb((db) => {
      db.cacheHitsSaved = (db.cacheHitsSaved || 0) + 1;
    });
    await anonCtrl.flushDbWrites();
    assert.equal(savedState, true);
  } finally {
    if (prevUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevUrl;
    if (prevService === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
    if (prevAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = prevAnon;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Step 2 Whop webhooks, Free quota shield, Support Tickets queue, and Admin Audit Ledger', async () => {
  const originalCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-v5-step2-'));
  const prevWebhookSecret = process.env.WHOP_WEBHOOK_SECRET;
  const prevSupaUrl = process.env.SUPABASE_URL;
  const prevSupaSvc = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevSupaAnon = process.env.SUPABASE_ANON_KEY;

  try {
    process.chdir(tmpDir);
    fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
    process.env.WHOP_WEBHOOK_SECRET = 'whsec_test_secret_step2';
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_ANON_KEY;

    const { initDb, getDbSnapshot, mutateDb } = await import('./db');
    await initDb();

    const { authRouter, supportRouter } = await import('./routes/authAndSettings');
    const { whopWebhookRouter } = await import('./routes/billing');
    const { adminRouter } = await import('./routes/remixAndAdmin');
    const { createAnalyzeRawRouter } = await import('./routes/analyzeRaw');

    const app = express();
    app.use(
      express.json({
        limit: '1mb',
        verify: (req, _res, buf) => {
          (req as { rawBody?: string }).rawBody = buf.toString('utf8');
        },
      })
    );
    app.use('/api/auth', authRouter);
    app.use('/api/support', supportRouter);
    app.use('/api/webhooks', whopWebhookRouter);
    app.use('/api/admin', adminRouter);
    app.use(
      '/api/analyze-raw',
      createAnalyzeRawRouter(async () => ({
        campaignTitle: 'Quota Shield Test Brief',
        summary: 'Rules extracted locally.',
        cpmRateText: '$2.00',
        cpmRateNumber: 2,
        allowedPlatforms: ['tiktok', 'youtube', 'instagram'],
        aiBanned: false,
        aiBanReasons: [],
        cleanRules: [{ text: 'Minimum 15s clip', source: 'Campaign page' }],
        prohibited: [],
        mandatoryHashtags: ['#clipfy'],
        requiredPhrases: [],
        requiredHandles: [],
        requiredBioUrls: [],
        sourceAssets: [],
        subjectEntities: ['Clipfy'],
        promotedEntities: ['Clipfy'],
        entitySearchTerms: [],
        entityHashtags: ['#clipfy'],
        broadCategories: ['Creator'],
        searchQueries: [],
        strictMatchTerms: [],
        modelUsed: 'test-stub',
      }))
    );

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      // 1. Register Admin, Moderator, Creator A, and Creator B (same IP as Creator A)
      const adminRes = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Admin User',
          email: 'admin@clipfy.test',
          password: 'password123',
        }),
      });
      const adminJson = (await adminRes.json()) as { token: string; user: { id: string } };

      const modRes = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '198.51.100.40',
        },
        body: JSON.stringify({
          name: 'Mod User',
          email: 'mod@clipfy.test',
          password: 'password123',
        }),
      });
      const modJson = (await modRes.json()) as { token: string; user: { id: string } };

      await mutateDb((db) => {
        const modUser = db.users.find((u) => u.id === modJson.user.id);
        if (modUser) {
          modUser.isModerator = true;
          modUser.role = 'moderator';
        }
      });

      const creatorARes = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '198.51.100.77',
        },
        body: JSON.stringify({
          name: 'Creator A',
          email: 'creator-a@clipfy.test',
          password: 'password123',
        }),
      });
      const creatorAJson = (await creatorARes.json()) as {
        token: string;
        user: { id: string; credits: number };
      };

      const creatorBRes = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '198.51.100.77',
        },
        body: JSON.stringify({
          name: 'Creator B',
          email: 'creator-b@clipfy.test',
          password: 'password123',
        }),
      });
      const creatorBJson = (await creatorBRes.json()) as {
        token: string;
        user: { id: string };
      };

      // Give Creator A a saved campaign and tracked clip to ensure Whop downgrade preserves them
      await mutateDb((db) => {
        db.campaigns.push({
          id: 'camp_preserve_1',
          userId: creatorAJson.user.id,
          crCampaignId: 'cr_preserve_1',
          url: 'https://contentrewards.com/campaigns/preserve-test',
          title: 'Preserve Campaign',
          summary: 'Must survive Whop downgrade.',
          status: 'done',
          startDateIsApprox: true,
          materialsLocked: false,
          diagnostics: [],
          rules: {
            aiBanned: false,
            aiBanReasons: [],
            requiredPhrases: [],
            contentRules: [{ text: 'Rule 1', source: 'Campaign page' }],
            prohibitedContent: [],
            otherRequirements: [],
            mandatoryHashtags: ['#preserve'],
            requiredBioUrls: [],
            requiredHandles: [],
          },
          materials: [],
          platformStats: [],
          videos: [],
          kpis: {
            viewsToBeat5th: 0,
            medianViews: 0,
            bestVideoViews: 0,
            avgEngagement: 0,
          },
          updatedAt: new Date().toISOString(),
        });
        db.publishedClips.push({
          id: 'clip_preserve_1',
          userId: creatorAJson.user.id,
          campaignId: 'camp_preserve_1',
          campaignTitle: 'Preserve Campaign',
          postUrl: 'https://www.tiktok.com/@creator/video/123456789',
          platform: 'tiktok',
          views: 1500,
          likes: 90,
          cpmRate: 2.0,
          maxPayoutPerClip: 500,
          estimatedEarnings: 3.0,
          status: 'Posted',
          createdAt: new Date().toISOString(),
          lastSyncedAt: new Date().toISOString(),
        });
      });

      // 2. Server-side Free Daily Scan Quota (2 free scans/day across same IP or account -> 3rd returns 429)
      const scan1 = await fetch(`${base}/api/analyze-raw`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creatorAJson.token}`,
          'x-forwarded-for': '198.51.100.77',
        },
        body: JSON.stringify({
          rawText: 'Scan 1 brief text with #clipfy and $2 CPM.',
          runDiscovery: false,
        }),
      });
      assert.equal(scan1.status, 201);

      const scan2 = await fetch(`${base}/api/analyze-raw`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creatorAJson.token}`,
          'x-forwarded-for': '198.51.100.77',
        },
        body: JSON.stringify({
          rawText: 'Scan 2 brief text with #clipfy and $3 CPM.',
          runDiscovery: false,
        }),
      });
      assert.equal(scan2.status, 201);

      // Same IP multi-account attempt on Free account B is blocked with 429 FREE_QUOTA_EXCEEDED
      const scan3QuotaBlocked = await fetch(`${base}/api/analyze-raw`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creatorBJson.token}`,
          'x-forwarded-for': '198.51.100.77',
        },
        body: JSON.stringify({
          rawText: 'Scan 3 bypass attempt on free account B.',
          runDiscovery: false,
        }),
      });
      assert.equal(scan3QuotaBlocked.status, 429);
      const quotaErr = (await scan3QuotaBlocked.json()) as {
        code?: string;
        error?: string;
      };
      assert.equal(quotaErr.code, 'FREE_QUOTA_EXCEEDED');

      // 3. Whop Billing Webhook: payment.succeeded upgrades Creator A to Pro + logs WHOP_PRO_ACTIVATED
      const whopUpgradePayload = JSON.stringify({
        id: 'evt_whop_pay_ok_1',
        event: 'payment.succeeded',
        data: {
          email: 'creator-a@clipfy.test',
          plan_name: 'Clipfy Pro Monthly',
          membership_id: 'mem_whop_1',
        },
      });
      const whopSig1 = crypto
        .createHmac('sha256', process.env.WHOP_WEBHOOK_SECRET!)
        .update(whopUpgradePayload)
        .digest('hex');

      const whopUpRes = await fetch(`${base}/api/webhooks/whop`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'whop-signature': `sha256=${whopSig1}`,
        },
        body: whopUpgradePayload,
      });
      assert.equal(whopUpRes.status, 200);
      const whopUpJson = (await whopUpRes.json()) as {
        received: boolean;
        matched: boolean;
        action: string;
        tier: string;
      };
      assert.equal(whopUpJson.received, true);
      assert.equal(whopUpJson.matched, true);
      assert.equal(whopUpJson.action, 'upgraded');
      assert.equal(whopUpJson.tier, 'pro');

      const snapAfterWhop = getDbSnapshot();
      const upgradedCreatorA = snapAfterWhop.users.find((u) => u.id === creatorAJson.user.id)!;
      assert.equal(upgradedCreatorA.planTier, 'pro');
      assert.ok(
        (snapAfterWhop.creditLedger || []).some(
          (l) =>
            l.userId === creatorAJson.user.id &&
            l.type === 'WHOP_PRO_ACTIVATED' &&
            l.delta > 0
        )
      );

      // Admin Health check shows Whop Billing & Webhook Connected
      const healthRes = await fetch(`${base}/api/admin/health`, {
        headers: { Authorization: `Bearer ${adminJson.token}` },
      });
      assert.equal(healthRes.status, 200);
      const healthJson = (await healthRes.json()) as {
        checks: Array<{ id: string; label: string; status: string }>;
      };
      const whopHealth = healthJson.checks.find((c) => c.id === 'whop');
      assert.equal(whopHealth?.label, 'Whop Billing & Webhook');
      assert.equal(whopHealth?.status, 'connected');

      // Whop payment.failed downgrades Creator A back to Free WITHOUT deleting saved campaign or clip
      const whopFailPayload = JSON.stringify({
        id: 'evt_whop_pay_fail_1',
        event: 'payment.failed',
        data: {
          email: 'creator-a@clipfy.test',
          membership_id: 'mem_whop_1',
        },
      });
      const whopSig2 = crypto
        .createHmac('sha256', process.env.WHOP_WEBHOOK_SECRET!)
        .update(whopFailPayload)
        .digest('hex');

      const whopDownRes = await fetch(`${base}/api/webhooks/whop`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'whop-signature': whopSig2,
        },
        body: whopFailPayload,
      });
      assert.equal(whopDownRes.status, 200);
      const snapAfterDowngrade = getDbSnapshot();
      const downgradedCreatorA = snapAfterDowngrade.users.find(
        (u) => u.id === creatorAJson.user.id
      )!;
      assert.equal(downgradedCreatorA.planTier, 'free');
      assert.ok(snapAfterDowngrade.campaigns.some((c) => c.id === 'camp_preserve_1'));
      assert.ok(snapAfterDowngrade.publishedClips.some((c) => c.id === 'clip_preserve_1'));

      // 4. Support Ticket submission (SSRF check + emoji stripping) & Admin Actions & Audit Ledger
      const badTicketRes = await fetch(`${base}/api/support/tickets`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creatorAJson.token}`,
        },
        body: JSON.stringify({
          subject: 'SSRF Test',
          category: 'Campaign URL Issue',
          campaignUrl: 'http://127.0.0.1:8080/internal',
          message: 'Bad URL test',
        }),
      });
      assert.equal(badTicketRes.status, 400);

      const submitTicketRes = await fetch(`${base}/api/support/tickets`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creatorAJson.token}`,
        },
        body: JSON.stringify({
          subject: 'Rules extraction missing bio rule',
          category: 'Campaign URL Issue',
          campaignUrl: 'https://contentrewards.com/campaigns/preserve-test',
          message: 'Please review campaign rules extraction.',
        }),
      });
      assert.equal(submitTicketRes.status, 201);
      const submitTicketJson = (await submitTicketRes.json()) as {
        ok: boolean;
        ticket: { id: string; status: string; subject: string };
      };
      assert.equal(submitTicketJson.ok, true);
      assert.equal(submitTicketJson.ticket.status, 'open');

      // Moderator cannot grant credits (403), Admin can reply + grant +25 Cr and Mark Resolved
      const modCreditAttempt = await fetch(
        `${base}/api/admin/support-tickets/${submitTicketJson.ticket.id}/action`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${modJson.token}`,
          },
          body: JSON.stringify({
            action: 'reply_and_adjust',
            replyText: 'Trying credit grant',
            creditDelta: 25,
          }),
        }
      );
      assert.equal(modCreditAttempt.status, 403);

      const adminCreditAction = await fetch(
        `${base}/api/admin/support-tickets/${submitTicketJson.ticket.id}/action`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminJson.token}`,
          },
          body: JSON.stringify({
            action: 'resolve',
            replyText: 'Verified rules and credited +25 goodwill credits.',
            creditDelta: 25,
            creditReason: 'Support goodwill adjustment',
          }),
        }
      );
      assert.equal(adminCreditAction.status, 200);
      const adminActionJson = (await adminCreditAction.json()) as {
        ok: boolean;
        ticket: { status: string; adminReply: string; creditAdjustmentDelta: number };
      };
      assert.equal(adminActionJson.ok, true);
      assert.equal(adminActionJson.ticket.status, 'resolved');
      assert.equal(adminActionJson.ticket.creditAdjustmentDelta, 25);

      // Creator sees resolved status + adminReply + creditAdjustmentDelta on GET /api/support/tickets
      const myTicketsRes = await fetch(`${base}/api/support/tickets`, {
        headers: { Authorization: `Bearer ${creatorAJson.token}` },
      });
      assert.equal(myTicketsRes.status, 200);
      const myTicketsJson = (await myTicketsRes.json()) as {
        tickets: Array<{ id: string; status: string; adminReply?: string }>;
      };
      assert.equal(myTicketsJson.tickets[0]?.status, 'resolved');
      assert.ok(myTicketsJson.tickets[0]?.adminReply?.includes('goodwill credits'));

      // Filterable Audit & Ledger endpoint (/api/admin/ledger?type=whop)
      const whopLedgerRes = await fetch(`${base}/api/admin/ledger?type=whop`, {
        headers: { Authorization: `Bearer ${adminJson.token}` },
      });
      assert.equal(whopLedgerRes.status, 200);
      const whopLedgerJson = (await whopLedgerRes.json()) as {
        ok: boolean;
        ledger: Array<{ type: string; userEmail?: string }>;
        counts: { whop: number; admin: number };
      };
      assert.equal(whopLedgerJson.ok, true);
      assert.ok(whopLedgerJson.counts.whop >= 1);
      assert.ok(whopLedgerJson.ledger.every((l) => l.type === 'WHOP_PRO_ACTIVATED'));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    process.chdir(originalCwd);
    if (prevWebhookSecret === undefined) delete process.env.WHOP_WEBHOOK_SECRET;
    else process.env.WHOP_WEBHOOK_SECRET = prevWebhookSecret;
    if (prevSupaUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevSupaUrl;
    if (prevSupaSvc === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevSupaSvc;
    if (prevSupaAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = prevSupaAnon;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
