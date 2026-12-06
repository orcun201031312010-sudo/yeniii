import test from 'node:test';
import assert from 'node:assert/strict';
import type { CampaignRules, SystemConfig } from '../shared/types';
import {
  extractHarvestedCreatorHandles,
  isolateTargetCampaignContent,
  stripHtmlToText,
} from './services/contentRewards';
import {
  extractHandlesFromVideoUrls,
  fetchManualVideoMetadata,
  runCompetitorDiscovery,
} from './services/discovery';
import { judgeCandidateClipsWithGemini } from './gemini';
import { encryptSecret } from './vault';

const BASE_SYSTEM_CONFIG: SystemConfig = {
  botStatus: 'not_configured',
  auto_join_enabled: false,
  telemetry: { geminiCalls: 0, crayoJobs: 0, cacheHits: 0 },
};

const EMPTY_RULES: CampaignRules = {
  aiBanned: false,
  aiBanReasons: [],
  mandatoryHashtags: [],
  requiredPhrases: [],
  requiredHandles: [],
  requiredBioUrls: [],
  contentRules: [],
  prohibitedContent: [],
  otherRequirements: [],
};

test('Fix 1a: fetchManualVideoMetadata immediately parses @handle from URL path, decodes TikTok snowflake timestamp, hydrates via TikWM, and never leaves raw "Manual reference clip from" copy', async () => {
  const originalFetch = globalThis.fetch;
  try {
    // Case 1: Network fails -> still parses @lvtikai, valid ISO publishedAt from snowflake, and clean non-URL fallback caption
    globalThis.fetch = (async () =>
      new Response('Service Unavailable', { status: 503 })) as typeof fetch;

    const offlineMeta = await fetchManualVideoMetadata(
      'https://www.tiktok.com/@lvtikai/video/7714341958688214294',
      'camp-lvbet-offline'
    );
    assert.equal(offlineMeta.authorHandle, '@lvtikai');
    assert.equal(offlineMeta.channelName, 'lvtikai');
    assert.equal(offlineMeta.caption.includes('Manual reference clip from'), false);
    assert.ok(Date.parse(offlineMeta.publishedAt) > Date.parse('2025-01-01T00:00:00.000Z'));

    // Case 2: TikWM returns full live metadata -> populates real caption, views, likes, comments, publishedAt, and @lvtikai
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (urlStr.includes('tikwm.com/api')) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              title: 'LVBET Latvijas sporta likmes klips #lvbet #latvija',
              play_count: 142500,
              digg_count: 6800,
              comment_count: 190,
              create_time: 1780617600,
              cover: 'https://cdn.example.com/lvtikai-cover.jpg',
              author: {
                unique_id: 'lvtikai',
                nickname: 'LV Tikai Klipi',
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const hydratedMeta = await fetchManualVideoMetadata(
      'https://www.tiktok.com/@lvtikai/video/7714341958688214294',
      'camp-lvbet-live'
    );
    assert.equal(hydratedMeta.authorHandle, '@lvtikai');
    assert.equal(hydratedMeta.channelName, 'LV Tikai Klipi');
    assert.equal(
      hydratedMeta.caption,
      'LVBET Latvijas sporta likmes klips #lvbet #latvija'
    );
    assert.equal(hydratedMeta.views, 142500);
    assert.equal(hydratedMeta.likes, 6800);
    assert.equal(hydratedMeta.comments, 190);
    assert.equal(hydratedMeta.publishedAt, new Date(1780617600 * 1000).toISOString());
    assert.equal(hydratedMeta.thumbnailUrl, 'https://cdn.example.com/lvtikai-cover.jpg');
    assert.equal(/\p{Extended_Pictographic}/u.test(JSON.stringify(hydratedMeta)), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Fix 1b & Fix 3: Harvests @lvtikai into single batched TikTok/IG Apify runs, retrieves active clipper viral clips, and Stage 3 Judge rejects Polish @lvbett DOTMC.PL', async () => {
  const embeddedUrls = [
    'https://www.tiktok.com/@lvtikai/video/7714341958688214294',
  ];
  assert.deepEqual(extractHandlesFromVideoUrls(embeddedUrls), ['lvtikai']);

  const apifyCalls: Array<{ actorId: string; input: Record<string, unknown> }> = [];
  const mockApifyRunner = async (params: {
    actorId: string;
    token: string;
    input: Record<string, unknown>;
  }) => {
    apifyCalls.push({ actorId: params.actorId, input: params.input });

    if (params.actorId === 'clockworks~tiktok-scraper') {
      return {
        items: [
          // Hydrated embedded Top Video from @lvtikai via postURLs
          {
            webVideoUrl: 'https://www.tiktok.com/@lvtikai/video/7714341958688214294',
            id: '7714341958688214294',
            text: 'LVBET hokeja prognozes Latvija #lvbet',
            authorMeta: { name: 'lvtikai', nickName: 'LV Tikai' },
            playCount: 142_500,
            diggCount: 5_200,
            commentCount: 110,
            createTimeISO: '2026-06-05T12:00:00.000Z',
          },
          // Additional viral LVBET clip discovered from @lvtikai profile scrape
          {
            webVideoUrl: 'https://www.tiktok.com/@lvtikai/video/7714999999999999999',
            id: '7714999999999999999',
            text: 'LVBET bonusa akcija shodien #lvbet #latvija',
            authorMeta: { name: 'lvtikai', nickName: 'LV Tikai' },
            playCount: 320_000,
            diggCount: 11_400,
            commentCount: 245,
            createTimeISO: '2026-06-07T15:00:00.000Z',
          },
          // Unrelated Polish Minecraft account sharing "lvbet" substring -> must be rejected by AI Judge
          {
            webVideoUrl: 'https://www.tiktok.com/@lvbett/video/7714111111111111111',
            id: '7714111111111111111',
            text: 'DOTMC.PL Najlepszy serwer Minecraft w Polsce! Wbijajcie na dotmc.pl',
            authorMeta: { name: 'lvbett', nickName: 'LVBETT Gaming PL' },
            playCount: 1_850_000,
            diggCount: 65_000,
            commentCount: 980,
            createTimeISO: '2026-06-06T18:00:00.000Z',
          },
        ],
      };
    }

    if (params.actorId === 'apify~instagram-scraper') {
      return {
        items: [
          {
            shortCode: 'IGLVBET001',
            type: 'Video',
            productType: 'clips',
            caption: 'Latvijas futbola likmes ar LVBET #lvbet #latvija',
            ownerUsername: 'rigaclips_lv',
            videoPlayCount: 95_000,
            likesCount: 3_100,
            commentsCount: 42,
            timestamp: '2026-06-08T10:00:00.000Z',
            url: 'https://www.instagram.com/reel/IGLVBET001/',
          },
        ],
      };
    }

    return { items: [] };
  };

  let capturedJudgePrompt = '';
  let capturedJudgeSystem = '';
  const fakeGeminiClient = {
    models: {
      generateContent: async (req: {
        contents: string;
        config?: { systemInstruction?: string };
      }) => {
        capturedJudgePrompt = req.contents;
        capturedJudgeSystem = req.config?.systemInstruction || '';
        return {
          text: JSON.stringify([
            {
              id: 'tt_b4a0', // matched dynamically below via real run? No, use mock judge on first check or parse IDs from prompt!
            },
          ]),
        };
      },
    },
  };

  // Use mockGeminiJudgeRunner that also inspects real judgeCandidateClipsWithGemini prompt formatting via fakeGeminiClient
  let judgeSawChannelName = false;
  let judgeSawSummary = false;
  const mockJudgeRunner: typeof judgeCandidateClipsWithGemini = async (judgeParams) => {
    judgeSawSummary = Boolean(judgeParams.campaignSummary?.includes('Latvian'));
    judgeSawChannelName = judgeParams.candidates.some(
      (c) => c.channelName === 'LVBETT Gaming PL'
    );

    // Also run real judgeCandidateClipsWithGemini against a mock GoogleGenAI client to verify systemInstruction & prompt payload
    await judgeCandidateClipsWithGemini({
      ...judgeParams,
      geminiClientOverride: fakeGeminiClient as any,
    });

    const decisions = new Map<
      string,
      { id: string; keep: boolean; reason: string }
    >();
    for (const c of judgeParams.candidates) {
      if (c.authorHandle === '@lvbett' || /DOTMC\.PL/i.test(c.caption)) {
        decisions.set(c.id, {
          id: c.id,
          keep: false,
          reason: 'Unrelated Polish gaming account promoting DOTMC.PL',
        });
      } else {
        decisions.set(c.id, {
          id: c.id,
          keep: true,
          reason: 'Authentic Latvian LVBET clipping content',
        });
      }
    }
    return { decisions, calledGemini: true };
  };

  const configWithApify: SystemConfig = {
    ...BASE_SYSTEM_CONFIG,
    apifyApiTokenEncrypted: encryptSecret('apify_test_token_lvbet'),
  };

  const result = await runCompetitorDiscovery({
    campaignId: 'camp-lvbet-kliping',
    searchQueries: ['LVBET', 'LVBET Latvija'],
    strictMatchTerms: ['LVBET', 'lvbet'],
    promotedEntities: ['LVBET'],
    entitySearchTerms: ['LVBET', 'LVBET Latvija'],
    entityHashtags: ['lvbet'],
    searchStrategy: {
      cleanSearchQueries: ['LVBET', 'LVBET Latvija'],
      cleanHashtags: ['lvbet'],
      validHandles: ['lvbet_lv'],
      topicFingerprint:
        'Latvian-language short-form clips promoting LVBET sports betting or casino in Latvia.',
      complianceKitMentions: ['@lvbet_lv'],
      complianceKitHashtags: ['#lvbet'],
      primaryHashtags: ['lvbet'],
      fallbackKeywords: ['LVBET', 'LVBET Latvija'],
      excludedNoiseTerms: [],
    },
    rules: {
      ...EMPTY_RULES,
      mandatoryHashtags: ['#lvbet'],
      requiredHandles: ['@lvbet_lv'],
    },
    allowedPlatforms: ['tiktok', 'instagram'],
    startDate: '2026-06-01',
    systemConfig: configWithApify,
    campaignContext: {
      title: 'LVBET Kliping',
      summary: 'Latvian clipping campaign for LVBET sportsbook and casino.',
    },
    embeddedTopVideoUrls: embeddedUrls,
    apifyRunner: mockApifyRunner as any,
    geminiJudgeRunner: mockJudgeRunner,
  });

  // 1. Single batched Apify call per platform
  const ttCalls = apifyCalls.filter((c) => c.actorId === 'clockworks~tiktok-scraper');
  const igCalls = apifyCalls.filter((c) => c.actorId === 'apify~instagram-scraper');
  assert.equal(ttCalls.length, 1);
  assert.equal(igCalls.length, 1);

  // 2. Harvested @lvtikai fed into TikTok profiles & postURLs and Instagram directUrls
  assert.deepEqual(ttCalls[0].input.profiles, ['lvtikai']);
  assert.deepEqual(ttCalls[0].input.postURLs, [
    'https://www.tiktok.com/@lvtikai/video/7714341958688214294',
  ]);
  assert.ok(
    (igCalls[0].input.directUrls as string[]).includes('https://www.instagram.com/lvtikai/')
  );

  // 3. Stage 3 Judge received summary + channelName + Polish/Latvian language guard in systemInstruction
  assert.equal(judgeSawSummary, true);
  assert.equal(judgeSawChannelName, true);
  assert.ok(capturedJudgeSystem.includes('MARKET & LANGUAGE RELEVANCE'));
  assert.ok(capturedJudgeSystem.includes('@lvbett'));
  assert.ok(capturedJudgePrompt.includes('LVBETT Gaming PL'));

  // 4. @lvbett (DOTMC.PL) rejected; both @lvtikai clips + @rigaclips_lv survive sorted desc
  assert.equal(
    result.videos.some((v) => v.authorHandle === '@lvbett'),
    false
  );
  assert.equal(result.videos.length, 3);
  assert.deepEqual(
    result.videos.map((v) => v.views),
    [320_000, 142_500, 95_000]
  );
  assert.equal(result.videos[0].authorHandle, '@lvtikai');
  assert.equal(
    result.videos.some((v) => v.caption.includes('Manual reference clip from')),
    false
  );
  assert.equal(/\p{Extended_Pictographic}/u.test(JSON.stringify(result)), false);
});

test('Fix 2: isolateTargetCampaignContent captures collapsed accordions, line-clamp divs, outside-main dialogs, multi-chunk Latvian RSC brief data, and Top Video clipper handles', () => {
  const headerChunk = JSON.stringify({
    campaign: {
      slug: 'lvbet-kliping',
      title: 'LVBET Kliping',
      description: 'Izveido īsus LVBET sporta un kazino klipus Latvijas auditorijai.',
      hashtags: ['#lvbet'],
    },
  });
  const rulesAndLeaderboardChunk = JSON.stringify({
    slug: 'lvbet-kliping',
    expandedBrief: {
      requirements: [
        'Video garums vismaz 8 sekundes un HD kvalitāte',
        'Aprakstā jāiekļauj #lvbet un jāatzīmē @lvbet_lv',
      ],
      prohibited: ['Aizliegts izmantot citu valstu vai Polijas spēļu kanālu saturu'],
    },
    topVideos: [
      {
        videoUrl: 'https://www.tiktok.com/@lvtikai/video/7714341958688214294',
        authorHandle: 'lvtikai',
      },
      {
        videoUrl: 'https://www.instagram.com/reel/IGLV12345/',
        username: 'latvia_clipper',
      },
    ],
  });

  const html = `
    <html>
      <body>
        <nav><a href="/c/campaigns/other-camp">Other Campaign #IgnoreMe</a></nav>
        <main>
          <h1>LVBET Kliping</h1>
          <div class="line-clamp-3">
            <p>Klipi latviešu valodā par LVBET sporta likmēm.</p>
            <div data-state="closed" class="accordion-content">
              <h3>Campaign Requirements</h3>
              <ul>
                <li>Lieto #lvbet katrā video</li>
              </ul>
            </div>
          </div>
          <button>Rādīt vairāk</button>
          <a href="https://www.tiktok.com/@lvtikai/video/7714341958688214294">Top Video</a>
        </main>
        <div role="dialog" aria-modal="true">
          <div class="modal-inner">
            <h2>Noteikumi un prasības</h2>
            <p>Aizliegts AI balss ieraksts bez LVBET logo.</p>
          </div>
        </div>
        <script>self.__next_f.push([1,${JSON.stringify(`4:${headerChunk}`)}])</script>
        <script>self.__next_f.push([1,${JSON.stringify(`9:${rulesAndLeaderboardChunk}`)}])</script>
      </body>
    </html>
  `;

  const isolated = isolateTargetCampaignContent(html, 'lvbet-kliping');
  assert.equal(isolated.matchedTargetNode, true);
  assert.equal(isolated.title, 'LVBET Kliping');

  const visibleText = stripHtmlToText(isolated.isolatedHtml);
  assert.ok(visibleText.includes('Campaign Requirements'));
  assert.ok(visibleText.includes('#lvbet'));
  assert.ok(visibleText.includes('Aizliegts AI balss ieraksts bez LVBET logo'));
  assert.equal(visibleText.includes('#IgnoreMe'), false);

  // Secondary RSC chunk rules aggregated cleanly
  assert.ok(isolated.rulesText?.includes('Video garums vismaz 8 sekundes'));
  assert.ok(isolated.rulesText?.includes('Polijas spēļu kanālu'));

  // Handles harvested from both embedded Top Video URLs and leaderboard JSON objects
  const harvested = extractHarvestedCreatorHandles(
    ['https://www.tiktok.com/@lvtikai/video/7714341958688214294'],
    [
      ...(isolated.matchedNodeObj ? [isolated.matchedNodeObj] : []),
      ...(isolated.parsedJsonObjects || []),
    ]
  );
  assert.deepEqual(harvested, ['lvtikai', 'latvia_clipper']);
});
