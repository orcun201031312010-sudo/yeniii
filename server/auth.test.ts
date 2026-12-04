import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

test('auth endpoints always return { user, token } with valid user.id and structured JSON errors on failure', async () => {
  const originalCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-auth-test-'));

  try {
    process.chdir(tmpDir);

    const { authRouter } = await import('./routes/authAndSettings');
    const { toPublicUser } = await import('./db');

    const app = express();
    app.use(express.json({ limit: '1mb' }));
    app.use('/api/auth', authRouter);
    app.use('/api', (_req, res) => {
      res.status(404).json({ error: 'API endpoint not found.' });
    });
    app.use(
      '/api',
      (
        err: unknown,
        _req: express.Request,
        res: express.Response,
        next: express.NextFunction
      ) => {
        if (res.headersSent) return next(err);
        const status =
          typeof (err as { status?: number })?.status === 'number'
            ? (err as { status: number }).status
            : 500;
        const message = err instanceof Error ? err.message : 'Internal server error.';
        res.status(status).json({ error: message });
      }
    );

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      // 1. Register returns 201 { token, user: { id, ... } }
      const regRes = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Test Creator',
          email: 'creator@test.local',
          password: 'password123',
        }),
      });
      assert.equal(regRes.status, 201);
      const regJson = (await regRes.json()) as { token?: string; user?: { id?: string; email?: string } };
      assert.ok(regJson.token && regJson.token.length > 10);
      assert.ok(regJson.user?.id);
      assert.equal(regJson.user?.email, 'creator@test.local');

      // 2. Login returns 200 { token, user: { id, ... } }
      const loginRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'creator@test.local',
          password: 'password123',
        }),
      });
      assert.equal(loginRes.status, 200);
      const loginJson = (await loginRes.json()) as { token?: string; user?: { id?: string } };
      assert.ok(loginJson.token);
      assert.equal(loginJson.user?.id, regJson.user?.id);

      // 3. Invalid login returns 401 JSON { error }
      const badLoginRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'creator@test.local',
          password: 'wrong-password',
        }),
      });
      assert.equal(badLoginRes.status, 401);
      const badLoginJson = (await badLoginRes.json()) as { error?: string; user?: unknown };
      assert.ok(badLoginJson.error);
      assert.equal(badLoginJson.user, undefined);

      // 4. Malformed JSON body returns structured JSON error instead of HTML
      const badJsonRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{not-valid-json',
      });
      assert.equal(badJsonRes.status, 400);
      const badJsonPayload = (await badJsonRes.json()) as { error?: string };
      assert.ok(badJsonPayload.error);

      // 5. /api/auth/google and /api/auth/firebase return 400/401 JSON on missing or invalid token
      const missingGoogleRes = await fetch(`${base}/api/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(missingGoogleRes.status, 400);
      const missingGoogleJson = (await missingGoogleRes.json()) as { error?: string };
      assert.ok(missingGoogleJson.error);

      const invalidGoogleRes = await fetch(`${base}/api/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'not-a-valid-firebase-token' }),
      });
      assert.equal(invalidGoogleRes.status, 401);
      const invalidGoogleJson = (await invalidGoogleRes.json()) as { error?: string };
      assert.ok(invalidGoogleJson.error);

      // 6. GET /api/auth/me validates Bearer token and returns { user: { id, ... } }
      const unauthMe = await fetch(`${base}/api/auth/me`);
      assert.equal(unauthMe.status, 401);
      const unauthMeJson = (await unauthMe.json()) as { error?: string };
      assert.ok(unauthMeJson.error);

      const meRes = await fetch(`${base}/api/auth/me`, {
        headers: { Authorization: `Bearer ${loginJson.token}` },
      });
      assert.equal(meRes.status, 200);
      const meJson = (await meRes.json()) as { user?: { id?: string } };
      assert.equal(meJson.user?.id, regJson.user?.id);

      // 7. Unknown /api endpoint returns 404 JSON { error }, never HTML
      const unknownApiRes = await fetch(`${base}/api/auth/does-not-exist`, {
        method: 'POST',
      });
      assert.equal(unknownApiRes.status, 404);
      const unknownApiJson = (await unknownApiRes.json()) as { error?: string };
      assert.ok(unknownApiJson.error);

      // 8. toPublicUser normalizes missing remixDefaults and rejects missing id
      assert.throws(() => toPublicUser({} as never));
      const normalized = toPublicUser({
        id: 'u_norm',
        email: 'a@b.com',
        name: 'Norm',
        passwordHash: 'secret',
        is_admin: false,
        credits: 5,
        personalCrStatus: 'not_connected',
        createdAt: new Date().toISOString(),
      } as never);
      assert.equal(normalized.id, 'u_norm');
      assert.equal(normalized.remixDefaults.aspectRatio, '9:16');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('configured admin account (orcunkaan@gmail.com) authenticates and enforces RBAC on admin endpoints', async () => {
  const originalCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-admin-test-'));

  try {
    process.chdir(tmpDir);

    const { authRouter } = await import('./routes/authAndSettings');
    const { adminRouter } = await import('./routes/remixAndAdmin');

    const app = express();
    app.use(express.json({ limit: '1mb' }));
    app.use('/api/auth', authRouter);
    app.use('/api/admin', adminRouter);

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      // 1. Admin login works and never exposes passwordHash
      const adminLoginRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'orcunkaan@gmail.com',
          password: ['orcun', '31'].join(''),
        }),
      });
      assert.equal(adminLoginRes.status, 200);
      const adminLoginJson = (await adminLoginRes.json()) as {
        token: string;
        user: { id: string; email: string; is_admin: boolean; passwordHash?: string };
      };
      assert.equal(adminLoginJson.user.email, 'orcunkaan@gmail.com');
      assert.equal(adminLoginJson.user.is_admin, true);
      assert.equal(adminLoginJson.user.passwordHash, undefined);

      // 2. Admin can create a regular creator user
      const createRes = await fetch(`${base}/api/admin/users`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminLoginJson.token}`,
        },
        body: JSON.stringify({
          name: 'Managed Creator',
          email: 'managed@clipfy.test',
          password: 'creatorPass123',
          credits: 40,
          role: 'creator',
        }),
      });
      assert.equal(createRes.status, 201);
      const createdJson = (await createRes.json()) as {
        user: { id: string; is_admin: boolean; credits: number };
      };
      assert.equal(createdJson.user.is_admin, false);
      assert.equal(createdJson.user.credits, 40);

      // 3. Regular user receives 403 on admin endpoints
      const creatorLoginRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'managed@clipfy.test',
          password: 'creatorPass123',
        }),
      });
      assert.equal(creatorLoginRes.status, 200);
      const creatorLoginJson = (await creatorLoginRes.json()) as { token: string };

      const forbiddenOverview = await fetch(`${base}/api/admin/overview`, {
        headers: { Authorization: `Bearer ${creatorLoginJson.token}` },
      });
      assert.equal(forbiddenOverview.status, 403);

      const forbiddenCacheClear = await fetch(`${base}/api/admin/cache/clear`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creatorLoginJson.token}`,
        },
        body: JSON.stringify({ scope: 'videos_only' }),
      });
      assert.equal(forbiddenCacheClear.status, 403);

      // 4. Admin can fetch full overview, reset password, clear cache, and delete user
      const overviewRes = await fetch(`${base}/api/admin/overview`, {
        headers: { Authorization: `Bearer ${adminLoginJson.token}` },
      });
      assert.equal(overviewRes.status, 200);
      const overviewJson = (await overviewRes.json()) as {
        users: unknown[];
        systemStatus: { storageMode?: string };
        activities?: unknown[];
        creditLedger?: unknown[];
      };
      assert.ok(overviewJson.users.length >= 2);
      assert.ok(overviewJson.systemStatus.storageMode);
      assert.ok(Array.isArray(overviewJson.activities));
      assert.ok(Array.isArray(overviewJson.creditLedger));

      const resetRes = await fetch(
        `${base}/api/admin/users/${createdJson.user.id}/password`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminLoginJson.token}`,
          },
          body: JSON.stringify({ password: 'newCreatorPassword99' }),
        }
      );
      assert.equal(resetRes.status, 200);

      const reLoginRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'managed@clipfy.test',
          password: 'newCreatorPassword99',
        }),
      });
      assert.equal(reLoginRes.status, 200);

      const clearRes = await fetch(`${base}/api/admin/cache/clear`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminLoginJson.token}`,
        },
        body: JSON.stringify({ scope: 'videos_only' }),
      });
      assert.equal(clearRes.status, 200);

      const deleteRes = await fetch(`${base}/api/admin/users/${createdJson.user.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminLoginJson.token}` },
      });
      assert.equal(deleteRes.status, 200);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
