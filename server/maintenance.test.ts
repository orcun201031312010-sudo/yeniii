import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

test('maintenance mode persistence, public status, notify capture, admin controls, and full-lock gate', async () => {
  const originalCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-maint-test-'));

  try {
    process.chdir(tmpDir);

    const {
      DEFAULT_REMIX_DEFAULTS,
      defaultDb,
      ensureDefaultAdminAccount,
      flushDbWrites,
      getDbSnapshot,
      initDb,
      mutateDb,
      normalizeLoadedDb,
    } = await import('./db');
    const { adminRouter } = await import('./routes/remixAndAdmin');
    const { authRouter } = await import('./routes/authAndSettings');
    const {
      maintenanceGateMiddleware,
      maintenancePublicRouter,
    } = await import('./routes/maintenance');
    const { hashPassword, signSessionToken } = await import('./vault');

    await initDb();
    await ensureDefaultAdminAccount();

    // Seed one admin and one regular creator user
    const seeded = await mutateDb((db) => {
      const admin = db.users.find((u) => u.is_admin);
      const creatorId = 'user_maint_creator_1';
      db.users.push({
        id: creatorId,
        email: 'creator-maint@test.local',
        name: 'Creator Maint',
        passwordHash: hashPassword('password123'),
        is_admin: false,
        credits: 25,
        personalCrStatus: 'not_connected',
        remixDefaults: { ...DEFAULT_REMIX_DEFAULTS },
        createdAt: new Date().toISOString(),
      });
      return { adminId: admin!.id, adminEmail: admin!.email, creatorId };
    });

    const adminToken = signSessionToken({
      userId: seeded.adminId,
      email: seeded.adminEmail,
      is_admin: true,
    });
    const creatorToken = signSessionToken({
      userId: seeded.creatorId,
      email: 'creator-maint@test.local',
      is_admin: false,
    });

    // Verify normalizeLoadedDb defaults & migration
    const def = defaultDb();
    assert.equal(def.systemConfig.maintenanceConfig?.mode, 'off');
    assert.equal(
      def.systemConfig.maintenanceConfig?.headline,
      'SLICE is calibrating studio engines'
    );
    const migrated = normalizeLoadedDb({
      systemConfig: {
        maintenanceConfig: {
          mode: 'banner',
          headline: '  Custom Banner  ',
          notifyEmails: [
            { email: 'A@Example.com', createdAt: '2026-01-01T00:00:00.000Z' },
            { email: 'a@example.com', createdAt: '2026-01-02T00:00:00.000Z' },
            { email: 'not-an-email', createdAt: '2026-01-02T00:00:00.000Z' },
          ],
        },
      },
    });
    assert.equal(migrated.systemConfig.maintenanceConfig?.mode, 'banner');
    assert.equal(migrated.systemConfig.maintenanceConfig?.headline, 'Custom Banner');
    assert.equal(migrated.systemConfig.maintenanceConfig?.notifyEmails.length, 1);
    assert.equal(
      migrated.systemConfig.maintenanceConfig?.notifyEmails[0].email,
      'a@example.com'
    );

    const app = express();
    app.use(express.json());
    app.get('/api/health', (_req, res) => res.json({ ok: true }));
    app.use('/api', maintenancePublicRouter);
    app.use('/api', maintenanceGateMiddleware);
    app.use('/api/auth', authRouter);
    app.use('/api/admin', adminRouter);
    app.post('/api/webhooks/whop', (_req, res) => res.json({ ok: true, webhook: true }));
    app.get('/api/campaigns', (_req, res) => res.json({ ok: true, campaigns: [] }));

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      // 1. Non-admin cannot call /api/admin/maintenance
      const forbiddenRes = await fetch(`${base}/api/admin/maintenance`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creatorToken}`,
        },
        body: JSON.stringify({ mode: 'full' }),
      });
      assert.equal(forbiddenRes.status, 403);

      // 2. Admin sets Full Studio Lock + custom copy + ETA
      const etaFuture = new Date(Date.now() + 30 * 60 * 1000).toISOString();
      const setFullRes = await fetch(`${base}/api/admin/maintenance`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          mode: 'full',
          headline: 'Engine Upgrade In Progress',
          message: 'Calibrating scrapers for higher throughput.',
          etaIso: etaFuture,
        }),
      });
      assert.equal(setFullRes.status, 200);
      const setFullJson = (await setFullRes.json()) as {
        ok: boolean;
        maintenanceConfig: { mode: string; headline: string; etaIso: string | null };
      };
      assert.equal(setFullJson.ok, true);
      assert.equal(setFullJson.maintenanceConfig.mode, 'full');
      assert.equal(setFullJson.maintenanceConfig.headline, 'Engine Upgrade In Progress');
      assert.equal(setFullJson.maintenanceConfig.etaIso, etaFuture);

      // 3. Public GET /api/status returns public fields and omits notifyEmails
      const statusRes = await fetch(`${base}/api/status`);
      assert.equal(statusRes.status, 200);
      const statusJson = (await statusRes.json()) as Record<string, unknown>;
      assert.equal(statusJson.ok, true);
      assert.equal(statusJson.mode, 'full');
      assert.equal(statusJson.headline, 'Engine Upgrade In Progress');
      assert.equal(statusJson.etaIso, etaFuture);
      assert.equal(statusJson.notifyEmails, undefined);

      // 4. Visitor notify email capture (validation + dedupe)
      const badEmailRes = await fetch(`${base}/api/maintenance/notify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'invalid-email' }),
      });
      assert.equal(badEmailRes.status, 400);

      const goodEmailRes = await fetch(`${base}/api/maintenance/notify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: '  VIP@Studio.io  ' }),
      });
      assert.equal(goodEmailRes.status, 200);
      const goodEmailJson = (await goodEmailRes.json()) as {
        ok: boolean;
        alreadyRegistered: boolean;
        count: number;
      };
      assert.equal(goodEmailJson.ok, true);
      assert.equal(goodEmailJson.alreadyRegistered, false);
      assert.equal(goodEmailJson.count, 1);

      const dupEmailRes = await fetch(`${base}/api/maintenance/notify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'vip@studio.io' }),
      });
      assert.equal(dupEmailRes.status, 200);
      const dupEmailJson = (await dupEmailRes.json()) as {
        alreadyRegistered: boolean;
        count: number;
      };
      assert.equal(dupEmailJson.alreadyRegistered, true);
      assert.equal(dupEmailJson.count, 1);

      // 5. Full Studio Lock blocks non-admin /api/campaigns with 503, allows webhooks/auth/admin & admin bypass
      const blockedCreator = await fetch(`${base}/api/campaigns`, {
        headers: { Authorization: `Bearer ${creatorToken}` },
      });
      assert.equal(blockedCreator.status, 503);
      const blockedJson = (await blockedCreator.json()) as { maintenance?: boolean };
      assert.equal(blockedJson.maintenance, true);

      const blockedAnon = await fetch(`${base}/api/campaigns`);
      assert.equal(blockedAnon.status, 503);

      const webhookAllowed = await fetch(`${base}/api/webhooks/whop`, {
        method: 'POST',
      });
      assert.equal(webhookAllowed.status, 200);

      const authAllowed = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'creator-maint@test.local',
          password: 'password123',
        }),
      });
      assert.equal(authAllowed.status, 200);

      const adminBypassRes = await fetch(`${base}/api/campaigns`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(adminBypassRes.status, 200);

      // 6. Switching to 'off' restores non-admin /api/campaigns access
      const offRes = await fetch(`${base}/api/admin/maintenance`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ mode: 'off', etaIso: null }),
      });
      assert.equal(offRes.status, 200);

      const unblockedCreator = await fetch(`${base}/api/campaigns`, {
        headers: { Authorization: `Bearer ${creatorToken}` },
      });
      assert.equal(unblockedCreator.status, 200);

      const finalSnapshot = getDbSnapshot();
      assert.equal(finalSnapshot.systemConfig.maintenanceConfig?.notifyEmails.length, 1);
    } finally {
      server.close();
      await flushDbWrites();
    }
  } finally {
    process.chdir(originalCwd);
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors on tmpdir
    }
  }
});
