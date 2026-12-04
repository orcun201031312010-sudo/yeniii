import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  type ClipfyDatabase,
  computeCampaignRulesCount,
  createDbController,
  defaultDb,
  maskActorHandle,
  normalizeLoadedDb,
  recordTrackedPayoutAuditFeedEntry,
  sortPublicAuditFeed,
  type SupabaseStateClient,
  toSanitizedPublicAuditItem,
  upsertPublicAuditFeedEntry,
} from './db';

test('local JSON fallback mode emits single startup log and persists atomically', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-db-local-'));
  const dbPath = path.join(tmpDir, 'clipfy-db.json');
  const logs: string[] = [];

  try {
    const controller = createDbController({
      forceMode: 'local_json',
      dbPath,
      logger: {
        log: (msg: unknown) => logs.push(String(msg)),
        error: () => {},
      },
    });

    await controller.initDb();
    assert.equal(controller.getStorageMode(), 'local_json');
    assert.deepEqual(logs, ['[DB] Running in local JSON fallback mode']);

    // Repeated reads do not emit duplicate fallback logs
    controller.getDbSnapshot();
    controller.getDbSnapshot();
    assert.equal(logs.length, 1);

    await controller.mutateDb((db) => {
      db.users.push({
        id: 'u_local_1',
        name: 'Local Tester',
        email: 'local@clipfy.test',
        passwordHash: 'hash',
        credits: 25,
        is_admin: true,
        isModerator: false,
        totalSpentCredits: 0,
        channelKits: [],
        remixBlueprints: [],
        personalCrStatus: 'not_connected',
        remixDefaults: {
          aspectRatio: '9:16',
          captionStyle: 'bold_hormozi',
          autoIncludeMandatoryHashtags: true,
          autoIncludeRequiredCaption: true,
        },
        createdAt: new Date().toISOString(),
      });
    });

    const onDisk = JSON.parse(fs.readFileSync(dbPath, 'utf8')) as ClipfyDatabase;
    assert.equal(onDisk.users.length, 1);
    assert.equal(onDisk.users[0].email, 'local@clipfy.test');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Supabase mode hydrates state, supports optimistic reads, debounces rapid writes, and rolls back failed mutators', async () => {
  const savedWrites: { rowId: string; payload: ClipfyDatabase; updatedAtIso: string }[] = [];
  const logs: string[] = [];

  const seed = defaultDb();
  seed.users.push({
    id: 'u_supa_1',
    name: 'Supabase Owner',
    email: 'supa@clipfy.test',
    passwordHash: 'hash',
    credits: 100,
    is_admin: true,
    isModerator: false,
    totalSpentCredits: 0,
    channelKits: [],
    remixBlueprints: [],
    personalCrStatus: 'not_connected',
    remixDefaults: {
      aspectRatio: '9:16',
      captionStyle: 'bold_hormozi',
      autoIncludeMandatoryHashtags: true,
      autoIncludeRequiredCaption: true,
    },
    createdAt: new Date().toISOString(),
  });

  const mockSupabase: SupabaseStateClient = {
    async loadState(rowId) {
      assert.equal(rowId, 'primary');
      return { data: seed };
    },
    async saveState(rowId, payload, updatedAtIso) {
      savedWrites.push({ rowId, payload, updatedAtIso });
      return {};
    },
  };

  const controller = createDbController({
    forceMode: 'supabase',
    supabaseClient: mockSupabase,
    debounceMs: 30,
    logger: {
      log: (msg: unknown) => logs.push(String(msg)),
      error: () => {},
    },
  });

  await controller.initDb();
  assert.equal(controller.getStorageMode(), 'supabase');
  assert.equal(controller.getDbSnapshot().users[0].credits, 100);
  assert.deepEqual(logs, ['[DB] Connected to Supabase Postgres (clipfy_state)']);

  // Trigger a rapid burst of 4 mutations
  await Promise.all([
    controller.mutateDb((db) => {
      db.users[0].credits += 10;
    }),
    controller.mutateDb((db) => {
      db.users[0].credits += 20;
    }),
    controller.mutateDb((db) => {
      db.users[0].credits += 30;
    }),
    controller.mutateDb((db) => {
      db.creditLedger.unshift({
        id: 'led_1',
        userId: 'u_supa_1',
        delta: 60,
        reason: 'Burst reward',
        createdAt: new Date().toISOString(),
      });
    }),
  ]);

  // Optimistic in-memory cache reflects all 4 writes immediately before debounce fires
  assert.equal(controller.getDbSnapshot().users[0].credits, 160);
  assert.equal(controller.getDbSnapshot().creditLedger.length, 1);
  assert.equal(savedWrites.length, 0);

  // Wait for debounced write to flush once
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(savedWrites.length, 1);
  assert.equal(savedWrites[0].rowId, 'primary');
  assert.equal(savedWrites[0].payload.users[0].credits, 160);

  // Thrown mutator rolls back cleanly without corrupting memoryCache
  await assert.rejects(() =>
    controller.mutateDb((db) => {
      db.users[0].credits = 9999;
      throw new Error('Simulated business error');
    })
  );
  assert.equal(controller.getDbSnapshot().users[0].credits, 160);

  // Explicit flushDbWrites persists cleanly
  await controller.mutateDb((db) => {
    db.publishedClips.push({
      id: 'clip_1',
      userId: 'u_supa_1',
      campaignId: 'c1',
      campaignTitle: 'Test',
      platform: 'tiktok',
      postUrl: 'https://www.tiktok.com/@a/video/123456',
      views: 5000,
      likes: 200,
      estimatedEarnings: 10,
      cpmRate: 2,
      maxPayoutPerClip: 500,
      lastSyncedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    });
  });
  await controller.flushDbWrites();
  assert.equal(savedWrites.length, 2);
  assert.equal(savedWrites[1].payload.publishedClips.length, 1);
});

test('normalizeLoadedDb accepts canonical and alias fields cleanly', () => {
  const normalized = normalizeLoadedDb({
    settings: { auto_join_enabled: false, researchCooldownSeconds: 20 },
    botPool: [
      {
        id: 'bot_1',
        label: 'Bot 1',
        cookiesEncrypted: 'enc',
        cookieSummary: 'ok',
        status: 'active',
        successCount: 2,
      },
    ],
    ledger: [
      {
        id: 'l1',
        userId: 'u1',
        delta: 10,
        reason: 'Bonus',
        createdAt: new Date().toISOString(),
      },
    ],
    trackedClips: [
      {
        id: 'tc1',
        userId: 'u1',
        campaignId: 'c1',
        campaignTitle: 'Camp',
        platform: 'tiktok',
        postUrl: 'https://www.tiktok.com/@x/video/1',
        views: 100,
        likes: 10,
        estimatedEarnings: 0.2,
        cpmRate: 2,
        maxPayoutPerClip: 500,
        lastSyncedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      },
    ],
  });

  assert.equal(normalized.systemConfig.auto_join_enabled, false);
  assert.equal(normalized.systemConfig.botPool?.length, 1);
  assert.equal(normalized.creditLedger.length, 1);
  assert.equal(normalized.publishedClips.length, 1);
});

test('Supabase permission denied falls back cleanly to local JSON without logging error text', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-db-perm-'));
  const dbPath = path.join(tmpDir, 'clipfy-db.json');
  const logs: string[] = [];
  const errors: string[] = [];

  try {
    const mockSupabase: SupabaseStateClient = {
      async loadState() {
        return { data: null, error: 'permission denied for table clipfy_state' };
      },
      async saveState() {
        return { error: 'permission denied for table clipfy_state' };
      },
    };

    const controller = createDbController({
      forceMode: 'supabase',
      supabaseClient: mockSupabase,
      dbPath,
      logger: {
        log: (msg: unknown) => logs.push(String(msg)),
        error: (msg: unknown) => errors.push(String(msg)),
      },
    });

    await controller.initDb();
    assert.equal(controller.getStorageMode(), 'local_json');
    assert.equal(controller.getFallbackReason(), 'permission denied for table clipfy_state');
    assert.equal(errors.length, 0);
    assert.deepEqual(logs, ['[DB] Running in local JSON fallback mode']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('non-service Supabase key (anon JWT or publishable key) skips doomed PostgREST call and runs cleanly in local JSON', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipfy-db-anon-'));
  const dbPath = path.join(tmpDir, 'clipfy-db.json');
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const logs: string[] = [];
  const errors: string[] = [];

  try {
    const anonPayload = Buffer.from(JSON.stringify({ role: 'anon' })).toString('base64url');
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = `header.${anonPayload}.sig`;

    const controller = createDbController({
      dbPath,
      logger: {
        log: (msg: unknown) => logs.push(String(msg)),
        error: (msg: unknown) => errors.push(String(msg)),
      },
    });

    await controller.initDb();
    assert.equal(controller.getStorageMode(), 'local_json');
    assert.match(controller.getFallbackReason() || '', /JWT role "anon"/);
    assert.equal(errors.length, 0);
    assert.deepEqual(logs, ['[DB] Running in local JSON fallback mode']);
  } finally {
    if (prevUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('publicAuditFeed upsert preserves admin isFeatured/hidden, caps at 30 entries, sorts featured first, and sanitizes public output', () => {
  const db = defaultDb();
  const baseRules = {
    aiBanned: true,
    aiBanReasons: ['No AI voice'],
    mandatoryHashtags: ['#clipfy', '#viral'],
    requiredPhrases: [{ text: 'link in bio', source: 'Campaign page' as const }],
    requiredHandles: ['@creator'],
    requiredBioUrls: [],
    contentRules: [{ text: 'Must show face', source: 'Campaign page' as const }],
    prohibitedContent: [{ text: 'No static images', source: 'Campaign page' as const }],
    otherRequirements: [],
    minClipSeconds: 15,
    maxClipSeconds: 60,
  };

  assert.equal(computeCampaignRulesCount({ rules: baseRules }), 8);

  // Admin showcase pins campaign A
  const pinned = upsertPublicAuditFeedEntry(
    db,
    {
      id: 'c_a',
      crCampaignId: 'camp-a',
      campaignSlug: 'camp-a',
      title: 'Campaign A Showcase',
      url: 'https://contentrewards.com/c/campaigns/camp-a',
      cpmRate: 3.25,
      rules: baseRules,
    },
    { source: 'admin_showcase', isFeatured: true }
  );
  assert.equal(pinned.isFeatured, true);
  assert.equal(pinned.source, 'admin_showcase');

  // Subsequent regular user audit on same slug preserves isFeatured: true
  const reAudited = upsertPublicAuditFeedEntry(
    db,
    {
      id: 'c_a_2',
      crCampaignId: 'camp-a',
      campaignSlug: 'camp-a',
      title: 'Campaign A Updated',
      url: 'https://contentrewards.com/c/campaigns/camp-a',
      cpmRate: 3.5,
      rules: baseRules,
    },
    { source: 'user_audit', actorNameOrEmail: 'Orcun' }
  );
  assert.equal(reAudited.isFeatured, true);
  assert.equal(reAudited.cpmRate, 3.5);
  assert.equal(reAudited.maskedUser, 'o****');
  assert.equal(reAudited.actionType, 'audited');
  assert.equal(db.publicAuditFeed?.length, 1);

  // Fill past 30 entries and verify cap at 30 while preserving featured item
  for (let i = 1; i <= 35; i += 1) {
    upsertPublicAuditFeedEntry(
      db,
      {
        id: `c_${i}`,
        crCampaignId: `camp-${i}`,
        campaignSlug: `camp-${i}`,
        title: `Campaign ${i}`,
        url: `https://contentrewards.com/c/campaigns/camp-${i}`,
        cpmRate: 1.5,
        rules: baseRules,
      },
      { source: 'user_audit' }
    );
  }
  assert.equal(db.publicAuditFeed?.length, 30);
  const sorted = sortPublicAuditFeed(db.publicAuditFeed || []);
  assert.equal(sorted[0].campaignSlug, 'camp-a');
  assert.equal(sorted[0].isFeatured, true);

  // Public sanitization strips hidden, source, and any unexpected fields
  const sanitized = toSanitizedPublicAuditItem(sorted[0]) as unknown as Record<string, unknown>;
  assert.equal('hidden' in sanitized, false);
  assert.equal('source' in sanitized, false);
  assert.equal('userId' in sanitized, false);
  assert.equal('userEmail' in sanitized, false);
  assert.equal(sanitized.campaignTitle, 'Campaign A Updated');
  assert.equal(sanitized.maskedUser, 'o****');
  assert.equal(sanitized.actionType, 'audited');
});

test('maskActorHandle and recordTrackedPayoutAuditFeedEntry store privacy-masked payout events', () => {
  assert.equal(maskActorHandle('Orcun'), 'o****');
  assert.equal(maskActorHandle('orcun@clipfy.app'), 'o****');
  assert.equal(maskActorHandle('  Mert_Clips '), 'm****');
  assert.equal(maskActorHandle(''), 'c****');

  const db = defaultDb();
  const payoutItem = recordTrackedPayoutAuditFeedEntry(db, {
    campaign: {
      id: 'c_segura',
      crCampaignId: 'tom-segura-preposterous',
      campaignSlug: 'tom-segura-preposterous',
      title: 'Tom Segura Preposterous',
      url: 'https://contentrewards.com/c/campaigns/tom-segura-preposterous',
      cpmRate: 2.0,
      rules: {
        aiBanned: false,
        aiBanReasons: [],
        mandatoryHashtags: ['#TomSegura'],
        requiredPhrases: [],
        requiredBioUrls: [],
        contentRules: [],
        prohibitedContent: [],
        otherRequirements: [],
      },
    },
    clip: {
      id: 'clip_payout_1',
      campaignId: 'c_segura',
      campaignTitle: 'Tom Segura Preposterous',
      cpmRate: 2.0,
      estimatedEarnings: 142.5,
    },
    actorNameOrEmail: 'mert@clipfy.app',
  });

  assert.ok(payoutItem);
  assert.equal(payoutItem.maskedUser, 'm****');
  assert.equal(payoutItem.actionType, 'tracked_payout');
  assert.equal(payoutItem.payoutAmount, 142.5);

  const sanitizedPayout = toSanitizedPublicAuditItem(payoutItem);
  assert.equal(sanitizedPayout.maskedUser, 'm****');
  assert.equal(sanitizedPayout.actionType, 'tracked_payout');
  assert.equal(sanitizedPayout.payoutAmount, 142.5);
});
