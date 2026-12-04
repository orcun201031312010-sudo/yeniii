import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { FolderInspectResult, PromoCode, User } from '../shared/types';

test('Promo engine, trial gating, SSRF folder validation, high-intent radar, and admin revenue routes', async () => {
  const originalCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-growth-test-'));

  try {
    process.chdir(tmpDir);
    fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });

    const { defaultDb, resolveEffectivePlanTier } = await import('./db');
    const {
      calculatePromoPricing,
      validatePromoCodeRecord,
      billingRouter,
    } = await import('./routes/billing');
    const {
      applyFolderInspectorProGate,
      validateRawFolderUrl,
    } = await import('./services/folderInspector');
    const { adminRouter, buildHighIntentFreeUsers } = await import(
      './routes/remixAndAdmin'
    );
    const { authRouter } = await import('./routes/authAndSettings');

    // 1. Promo code math & validation rules
    const promoList: PromoCode[] = [
      {
        code: 'FOUNDING50',
        discountPercent: 50,
        maxUses: 1000,
        usedCount: 0,
        active: true,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        code: 'CLIP25',
        discountPercent: 25,
        maxUses: 10,
        usedCount: 2,
        active: true,
        createdAt: '2026-01-02T00:00:00.000Z',
      },
      {
        code: 'PAUSED10',
        discountPercent: 10,
        maxUses: 10,
        usedCount: 0,
        active: false,
        createdAt: '2026-01-03T00:00:00.000Z',
      },
      {
        code: 'MAXEDOUT',
        discountPercent: 40,
        maxUses: 5,
        usedCount: 5,
        active: true,
        createdAt: '2026-01-04T00:00:00.000Z',
      },
    ];

    const foundingMonthly = validatePromoCodeRecord({
      promoCodes: promoList,
      rawCode: 'founding50',
      plan: 'pro',
      billingCycle: 'monthly',
    });
    assert.equal(foundingMonthly.result.valid, true);
    assert.equal(foundingMonthly.result.originalPrice, 19);
    assert.equal(foundingMonthly.result.discountedPrice, 9);

    const foundingAgency = calculatePromoPricing({
      plan: 'agency',
      billingCycle: 'monthly',
      discountPercent: 50,
      code: 'FOUNDING50',
    });
    assert.equal(foundingAgency.originalPrice, 59);
    assert.equal(foundingAgency.discountedPrice, 29);

    const customPromo = validatePromoCodeRecord({
      promoCodes: promoList,
      rawCode: 'clip25',
      plan: 'pro',
      billingCycle: 'monthly',
    });
    assert.equal(customPromo.result.valid, true);
    assert.equal(customPromo.result.discountedPrice, 14.25);

    const pausedPromo = validatePromoCodeRecord({
      promoCodes: promoList,
      rawCode: 'PAUSED10',
      plan: 'pro',
      billingCycle: 'monthly',
    });
    assert.equal(pausedPromo.result.valid, false);
    assert.match(pausedPromo.result.message, /inactive/i);

    const maxedPromo = validatePromoCodeRecord({
      promoCodes: promoList,
      rawCode: 'MAXEDOUT',
      plan: 'pro',
      billingCycle: 'monthly',
    });
    assert.equal(maxedPromo.result.valid, false);
    assert.match(maxedPromo.result.message, /limit/i);

    // 2. Active vs expired proTrialExpiresAt resolution
    const nowMs = Date.parse('2026-12-04T12:00:00.000Z');
    const mockDb = defaultDb();
    const baseUser: User = {
      id: 'u_trial',
      email: 'trial@clipfy.test',
      name: 'Trial User',
      passwordHash: 'hash',
      is_admin: false,
      planTier: 'free',
      credits: 10,
      totalSpentCredits: 0,
      personalCrStatus: 'not_connected',
      remixDefaults: {
        aspectRatio: '9:16',
        captionStyle: 'bold_hormozi',
        autoIncludeMandatoryHashtags: true,
        autoIncludeRequiredCaption: true,
      },
      createdAt: '2026-12-01T00:00:00.000Z',
    };

    assert.equal(
      resolveEffectivePlanTier(
        mockDb,
        { ...baseUser, proTrialExpiresAt: '2026-12-10T12:00:00.000Z' },
        nowMs
      ).planTier,
      'pro'
    );
    assert.equal(
      resolveEffectivePlanTier(
        mockDb,
        { ...baseUser, proTrialExpiresAt: '2026-12-01T12:00:00.000Z' },
        nowMs
      ).planTier,
      'free'
    );

    // 3. SSRF validation & Pro gate on folder inspector
    assert.throws(() => validateRawFolderUrl('http://drive.google.com/drive/folders/1234567890'));
    assert.throws(() => validateRawFolderUrl('https://localhost:3000/admin'));
    assert.throws(() => validateRawFolderUrl('https://169.254.169.254/latest/meta-data/'));
    assert.throws(() => validateRawFolderUrl('https://evil.com/folder'));

    const validDrive = validateRawFolderUrl(
      'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp'
    );
    assert.equal(validDrive.provider, 'Google Drive');
    assert.equal(validDrive.driveFolderId, '1AbCdEfGhIjKlMnOp');

    const validDropbox = validateRawFolderUrl('https://www.dropbox.com/sh/abc123/xyz?dl=0');
    assert.equal(validDropbox.provider, 'Dropbox');

    const sampleInspect: FolderInspectResult = {
      folderUrl: validDrive.url,
      provider: 'Google Drive',
      folderTitle: 'Raw Podcast Cuts',
      totalFilesDetected: 3,
      items: [
        {
          rank: 1,
          fileName: 'clip_viral_moment.mp4',
          fileType: 'mp4',
          viralHookScore: 94,
          editRecommendation: 'Lead with 0:12 reaction shot',
        },
        {
          rank: 2,
          fileName: 'clip_broll_close.mov',
          fileType: 'mov',
          viralHookScore: 86,
          editRecommendation: 'Use fast J-cut pacing',
        },
        {
          rank: 3,
          fileName: 'clip_backup.mp4',
          fileType: 'mp4',
          viralHookScore: 71,
          editRecommendation: 'Trim intro silence',
        },
      ],
      modelUsed: 'gemini-3.5-flash-lite',
      cached: false,
      cachedAt: '2026-12-04T00:00:00.000Z',
      proLockedCount: 0,
    };

    const freeGated = applyFolderInspectorProGate(sampleInspect, false);
    assert.equal(freeGated.proLockedCount, 2);
    assert.equal(freeGated.items[0].fileName, 'clip_viral_moment.mp4');
    assert.equal(freeGated.items[0].locked, false);
    assert.equal(freeGated.items[1].locked, true);
    assert.equal(freeGated.items[1].fileName, 'Locked Raw Clip #2');

    const proUnGated = applyFolderInspectorProGate(sampleInspect, true);
    assert.equal(proUnGated.proLockedCount, 0);
    assert.equal(proUnGated.items[1].locked, false);
    assert.equal(proUnGated.items[1].fileName, 'clip_broll_close.mov');

    // 4. High-intent free user filtering
    const hiDb = defaultDb();
    hiDb.users = [
      { ...baseUser, id: 'u_hi', email: 'hi@clipfy.test', campaignsAnalyzedCount: 3 },
      { ...baseUser, id: 'u_low', email: 'low@clipfy.test', campaignsAnalyzedCount: 1 },
      { ...baseUser, id: 'u_pro', email: 'pro@clipfy.test', planTier: 'pro', campaignsAnalyzedCount: 5 },
      { ...baseUser, id: 'u_admin', email: 'adm@clipfy.test', is_admin: true, campaignsAnalyzedCount: 5 },
      { ...baseUser, id: 'u_susp', email: 'susp@clipfy.test', suspended: true, campaignsAnalyzedCount: 5 },
    ];
    const highIntent = buildHighIntentFreeUsers(hiDb, nowMs);
    assert.equal(highIntent.length, 1);
    assert.equal(highIntent[0].id, 'u_hi');

    // 5. End-to-end HTTP checks for billing promo & admin trial/promo routes
    const app = express();
    app.use(express.json({ limit: '1mb' }));
    app.use('/api/auth', authRouter);
    app.use('/api/billing', billingRouter);
    app.use('/api/admin', adminRouter);

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      const adminReg = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Admin Revenue',
          email: 'rev-admin@clipfy.test',
          password: 'password123',
        }),
      });
      const adminAuth = (await adminReg.json()) as { token: string };

      const freeReg = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Free Clipper',
          email: 'rev-free@clipfy.test',
          password: 'password123',
        }),
      });
      const freeAuth = (await freeReg.json()) as {
        token: string;
        user: { id: string; planTier: string };
      };
      assert.equal(freeAuth.user.planTier, 'free');

      // Validate seeded FOUNDING50 promo
      const validateRes = await fetch(`${base}/api/billing/validate-promo`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${freeAuth.token}`,
        },
        body: JSON.stringify({
          code: 'FOUNDING50',
          plan: 'pro',
          billingCycle: 'monthly',
        }),
      });
      assert.equal(validateRes.status, 200);
      const validateJson = (await validateRes.json()) as {
        valid: boolean;
        discountedPrice: number;
      };
      assert.equal(validateJson.valid, true);
      assert.equal(validateJson.discountedPrice, 9);

      // Admin grants 7-day Pro Trial
      const trialRes = await fetch(
        `${base}/api/admin/users/${freeAuth.user.id}/grant-trial`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminAuth.token}` },
        }
      );
      assert.equal(trialRes.status, 200);
      const trialJson = (await trialRes.json()) as {
        user: { planTier: string; proTrialExpiresAt?: string };
      };
      assert.equal(trialJson.user.planTier, 'pro');
      assert.ok(trialJson.user.proTrialExpiresAt);

      // Admin creates, toggles, and deletes promo code
      const createPromoRes = await fetch(`${base}/api/admin/promo-codes`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminAuth.token}`,
        },
        body: JSON.stringify({
          code: 'SUMMER30',
          discountPercent: 30,
          maxUses: 50,
        }),
      });
      assert.equal(createPromoRes.status, 201);

      const togglePromoRes = await fetch(`${base}/api/admin/promo-codes/SUMMER30`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminAuth.token}`,
        },
        body: JSON.stringify({ active: false }),
      });
      assert.equal(togglePromoRes.status, 200);

      const deletePromoRes = await fetch(`${base}/api/admin/promo-codes/SUMMER30`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminAuth.token}` },
      });
      assert.equal(deletePromoRes.status, 200);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
