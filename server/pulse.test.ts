import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { PulseFeedResponse } from '../shared/types';

const EMOJI_PATTERN = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;

test('GET /api/pulse returns 18 anonymized, emoji-free JSON studio events', async () => {
  const originalCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-pulse-test-'));

  try {
    process.chdir(tmpDir);

    const { mutateDb, appendActivity, DEFAULT_REMIX_DEFAULTS } = await import('./db');
    const { pulseRouter } = await import('./routes/pulse');

    await mutateDb((db) => {
      db.users.push({
        id: 'usr_secret_123',
        email: 'private.clipper@secretdomain.com',
        passwordHash: 'hash',
        name: 'Private Clipper',
        handle: '@real_private_handle',
        createdAt: new Date().toISOString(),
        credits: 25,
        totalSpentCredits: 0,
        personalCrStatus: 'not_connected',
        remixDefaults: { ...DEFAULT_REMIX_DEFAULTS },
        planTier: 'pro',
        is_admin: false,
        suspended: false,
      });

      if (!db.publicAuditFeed) db.publicAuditFeed = [];
      db.publicAuditFeed.unshift(
        {
          id: 'pub_feed_secret',
          actionType: 'tracked_payout',
          maskedUser: 'private.clipper@secretdomain.com',
          campaignTitle: 'Summer Shorts Sprint 🚀🔥',
          campaignSlug: 'summer-shorts-sprint',
          campaignUrl: 'https://whop.com/content-rewards/campaigns/summer-shorts-sprint',
          cpmRate: 3.75,
          payoutAmount: 512.5,
          rulesCount: 8,
          isFeatured: false,
          hidden: false,
          source: 'user_audit',
          analyzedAt: new Date().toISOString(),
        },
        {
          id: 'pub_feed_audit',
          actionType: 'audited',
          maskedUser: '@alpha_editor',
          campaignTitle: 'Podcast Clips 💎',
          campaignSlug: 'podcast-clips',
          campaignUrl: 'https://whop.com/content-rewards/campaigns/podcast-clips',
          cpmRate: 4.1,
          rulesCount: 11,
          isFeatured: false,
          hidden: false,
          source: 'user_audit',
          analyzedAt: new Date(Date.now() - 30_000).toISOString(),
        }
      );

      if (!db.telemetryEvents) db.telemetryEvents = [];
      db.telemetryEvents.unshift({
        id: 'tel_shield_1',
        eventName: 'rejection_shield_run',
        sessionId: 'sess_pulse_test_1',
        timestamp: new Date(Date.now() - 15_000).toISOString(),
        page: '/workspace/shield',
        userId: 'usr_secret_123',
      });

      appendActivity(db, {
        userId: 'usr_secret_123',
        type: 'gemini_analysis',
        title: 'AI Hook Studio Pack Generated',
        detail: 'Generated 3 angles',
        creditsDelta: -2,
      });
    });

    const app = express();
    app.use('/api/pulse', pulseRouter);

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const res = await fetch(`http://127.0.0.1:${port}/api/pulse`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') || '', /application\/json/i);

      const json = (await res.json()) as PulseFeedResponse;
      assert.equal(json.ok, true);
      assert.ok(Array.isArray(json.events));
      assert.equal(json.events.length, 18);
      assert.ok(typeof json.generatedAt === 'string' && json.generatedAt.length > 0);

      const serialized = JSON.stringify(json.events);
      assert.equal(
        EMAIL_PATTERN.test(serialized),
        false,
        'Pulse feed must never leak email addresses'
      );
      assert.equal(
        serialized.includes('usr_secret_123'),
        false,
        'Pulse feed must never expose private user IDs'
      );
      assert.equal(
        serialized.includes('real_private_handle'),
        false,
        'Pulse feed must mask user handles'
      );
      assert.equal(
        EMOJI_PATTERN.test(serialized),
        false,
        'Pulse feed must strictly remain emoji-free'
      );

      const payoutEvent = json.events.find((e) => e.id === 'feed_pub_feed_secret');
      assert.ok(payoutEvent, 'Real anonymized payout event should appear in pulse feed');
      assert.equal(payoutEvent.kind, 'payout');
      assert.equal(payoutEvent.highlightText, '+$512.50 Verified Payout');
      assert.equal(payoutEvent.suffixText, 'on Summer Shorts Sprint');

      const auditEvent = json.events.find((e) => e.id === 'feed_pub_feed_audit');
      assert.ok(auditEvent, 'Real anonymized audit event should appear in pulse feed');
      assert.equal(auditEvent.actorLabel, 'a****');
      assert.equal(auditEvent.highlightText, '$4.10 CPM');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
