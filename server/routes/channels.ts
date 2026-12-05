import { Router } from 'express';
import type { SocialThemePage } from '../../shared/types';
import {
  appendActivity,
  completeActivationStep,
  getDbSnapshot,
  mutateDb,
  toPublicUser,
} from '../db';
import { type AuthedRequest, requireAuth } from '../middleware/auth';
import {
  buildClipperDnaWithGemini,
  generateCaptionVariationsWithGemini,
} from '../gemini';
import {
  fetchYouTubeChannelAndShorts,
  resolveYouTubeApiKey,
} from '../services/youtubeChannels';
import { assertSafeExternalUrl } from '../security/ssrf';

export const channelsRouter = Router();
channelsRouter.use(requireAuth);

channelsRouter.get('/', (req: AuthedRequest, res) => {
  const db = getDbSnapshot();
  const user = db.users.find((u) => u.id === req.user!.id);
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  res.json({
    connectedYouTubeChannels: user.connectedYouTubeChannels || [],
    socialThemePages: user.socialThemePages || [],
    hasYoutubeKey: Boolean(resolveYouTubeApiKey(db.systemConfig)),
  });
});

channelsRouter.post('/connect-youtube', async (req: AuthedRequest, res) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    handleOrUrl?: string;
    input?: string;
    handle?: string;
    url?: string;
  };
  const rawInput = (
    body.handleOrUrl ||
    body.input ||
    body.url ||
    body.handle ||
    ''
  ).trim();

  if (!rawInput) {
    res.status(400).json({ error: 'Enter a YouTube @handle or channel URL.' });
    return;
  }

  if (/^[a-z][a-z0-9+.-]*:/i.test(rawInput) || rawInput.includes('://')) {
    try {
      assertSafeExternalUrl(rawInput);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Enter a valid YouTube channel URL.',
      });
      return;
    }
  }

  try {
    const snap = getDbSnapshot();
    const currentUser = snap.users.find((u) => u.id === req.user!.id);
    const existingChannels = currentUser?.connectedYouTubeChannels || [];

    const channel = await fetchYouTubeChannelAndShorts({
      input: rawInput,
      systemConfig: snap.systemConfig,
    });

    const updated = await mutateDb((db) => {
      const user = db.users.find((u) => u.id === req.user!.id);
      if (!user) throw new Error('User not found.');
      if (!Array.isArray(user.connectedYouTubeChannels)) {
        user.connectedYouTubeChannels = [];
      }

      const existing = user.connectedYouTubeChannels.find(
        (c) => c.channelId === channel.channelId
      );
      if (existing) {
        channel.connectedAt = existing.connectedAt || channel.connectedAt;
      }

      user.connectedYouTubeChannels = [
        channel,
        ...user.connectedYouTubeChannels.filter(
          (c) => c.channelId !== channel.channelId
        ),
      ].slice(0, 10);

      appendActivity(db, {
        userId: user.id,
        type: 'video_scan',
        title: `Connected YouTube Channel (${channel.handle})`,
        detail: `Synced ${channel.recentShorts.length} Shorts (${channel.subscriberCount.toLocaleString()} subscribers).`,
        creditsDelta: 0,
      });

      completeActivationStep(db, user.id, 'connect_channel');

      return {
        channel,
        connectedYouTubeChannels: user.connectedYouTubeChannels,
        user: toPublicUser(user, db),
      };
    });

    // Ensure existingChannels ref isn't flagged unused
    void existingChannels;
    res.status(201).json(updated);
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error
          ? err.message
          : 'Unable to connect YouTube channel.',
    });
  }
});

channelsRouter.post('/youtube/:channelId/sync', async (req: AuthedRequest, res) => {
  const channelId = (req.params.channelId || '').trim();
  const snap = getDbSnapshot();
  const user = snap.users.find((u) => u.id === req.user!.id);
  const existing = (user?.connectedYouTubeChannels || []).find(
    (c) => c.channelId === channelId || c.id === channelId
  );

  if (!existing) {
    res.status(404).json({ error: 'Connected YouTube channel not found.' });
    return;
  }

  try {
    const refreshed = await fetchYouTubeChannelAndShorts({
      input: existing.channelId,
      systemConfig: snap.systemConfig,
      existingConnectedAt: existing.connectedAt,
    });

    const updated = await mutateDb((db) => {
      const targetUser = db.users.find((u) => u.id === req.user!.id);
      if (!targetUser) throw new Error('User not found.');
      const list = targetUser.connectedYouTubeChannels || [];
      targetUser.connectedYouTubeChannels = list.map((c) =>
        c.channelId === refreshed.channelId ? refreshed : c
      );
      return {
        channel: refreshed,
        connectedYouTubeChannels: targetUser.connectedYouTubeChannels,
        user: toPublicUser(targetUser, db),
      };
    });

    res.json(updated);
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error ? err.message : 'Unable to sync YouTube channel.',
    });
  }
});

channelsRouter.delete('/youtube/:channelId', async (req: AuthedRequest, res) => {
  const channelId = (req.params.channelId || '').trim();
  const updated = await mutateDb((db) => {
    const user = db.users.find((u) => u.id === req.user!.id);
    if (!user) throw new Error('User not found.');
    user.connectedYouTubeChannels = (user.connectedYouTubeChannels || []).filter(
      (c) => c.channelId !== channelId && c.id !== channelId
    );
    return {
      connectedYouTubeChannels: user.connectedYouTubeChannels,
      user: toPublicUser(user, db),
    };
  });
  res.json(updated);
});

channelsRouter.post('/pages', async (req: AuthedRequest, res) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    platform?: string;
    handle?: string;
    name?: string;
    bioUrl?: string;
  };

  const rawHandle = (body.handle || '').trim();
  if (!rawHandle) {
    res.status(400).json({ error: 'Enter a @handle for the page.' });
    return;
  }

  const normalizedHandle = rawHandle.startsWith('@')
    ? rawHandle
    : `@${rawHandle}`;
  const platform: SocialThemePage['platform'] =
    body.platform === 'instagram'
      ? 'instagram'
      : body.platform === 'youtube'
      ? 'youtube'
      : 'tiktok';

  const updated = await mutateDb((db) => {
    const user = db.users.find((u) => u.id === req.user!.id);
    if (!user) throw new Error('User not found.');
    if (!Array.isArray(user.socialThemePages)) user.socialThemePages = [];

    const existing = user.socialThemePages.find(
      (p) =>
        p.platform === platform &&
        p.handle.toLowerCase() === normalizedHandle.toLowerCase()
    );
    if (existing) {
      throw new Error(`${normalizedHandle} is already linked on ${platform}.`);
    }

    const page: SocialThemePage = {
      id: `page_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      platform,
      handle: normalizedHandle.slice(0, 60),
      name: (body.name || '').trim().slice(0, 60) || undefined,
      bioUrl: (body.bioUrl || '').trim().slice(0, 200) || undefined,
      postedCampaignIds: [],
      createdAt: new Date().toISOString(),
    };
    user.socialThemePages.unshift(page);
    completeActivationStep(db, user.id, 'connect_channel');

    return {
      page,
      socialThemePages: user.socialThemePages,
      user: toPublicUser(user, db),
    };
  }).catch((err: unknown) => {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to link theme page.',
    });
    return null;
  });

  if (updated) {
    res.status(201).json(updated);
  }
});

channelsRouter.patch('/pages/:id/toggle-posted', async (req: AuthedRequest, res) => {
  const { campaignId } = (req.body && typeof req.body === 'object'
    ? req.body
    : {}) as { campaignId?: string };

  if (!campaignId || !campaignId.trim()) {
    res.status(400).json({ error: 'campaignId is required.' });
    return;
  }

  const targetCampId = campaignId.trim();

  try {
    const updated = await mutateDb((db) => {
      const user = db.users.find((u) => u.id === req.user!.id);
      if (!user) throw new Error('User not found.');
      const page = (user.socialThemePages || []).find(
        (p) => p.id === req.params.id
      );
      if (!page) throw new Error('Theme page not found.');

      const current = Array.isArray(page.postedCampaignIds)
        ? page.postedCampaignIds
        : [];
      const alreadyPosted = current.includes(targetCampId);
      page.postedCampaignIds = alreadyPosted
        ? current.filter((id) => id !== targetCampId)
        : [...current, targetCampId];

      return {
        page,
        posted: !alreadyPosted,
        socialThemePages: user.socialThemePages || [],
        user: toPublicUser(user, db),
      };
    });
    res.json(updated);
  } catch (err) {
    res.status(404).json({
      error: err instanceof Error ? err.message : 'Theme page not found.',
    });
  }
});

channelsRouter.delete('/pages/:id', async (req: AuthedRequest, res) => {
  const updated = await mutateDb((db) => {
    const user = db.users.find((u) => u.id === req.user!.id);
    if (!user) throw new Error('User not found.');
    user.socialThemePages = (user.socialThemePages || []).filter(
      (p) => p.id !== req.params.id
    );
    return {
      socialThemePages: user.socialThemePages,
      user: toPublicUser(user, db),
    };
  });
  res.json(updated);
});

export const captionVariationsRouter = Router();
captionVariationsRouter.use(requireAuth);

captionVariationsRouter.post('/', async (req: AuthedRequest, res) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    campaignId?: string;
    baseCaption?: string;
    platform?: string;
  };

  const snap = getDbSnapshot();
  const campaign = body.campaignId
    ? snap.campaigns.find(
        (c) =>
          c.id === body.campaignId &&
          (c.userId === req.user!.id || req.user!.is_admin)
      ) || null
    : null;

  const baseCaption = (body.baseCaption || '').trim();
  if (!campaign && !baseCaption) {
    res.status(400).json({
      error: 'Provide a draft caption or load an active campaign first.',
    });
    return;
  }

  try {
    const out = await generateCaptionVariationsWithGemini({
      campaign,
      baseCaption,
      platform: body.platform,
    });

    await mutateDb((db) => {
      if (!db.systemConfig.telemetry) {
        db.systemConfig.telemetry = { geminiCalls: 0, crayoJobs: 0, cacheHits: 0 };
      }
      db.systemConfig.telemetry.geminiCalls += 1;
    });

    res.json(out);
  } catch (err) {
    res.status(502).json({
      error:
        err instanceof Error
          ? err.message
          : 'Failed to generate caption variations.',
    });
  }
});

export const clipperDnaRouter = Router();
clipperDnaRouter.use(requireAuth);

clipperDnaRouter.post('/', async (req: AuthedRequest, res) => {
  const snap = getDbSnapshot();
  const user = snap.users.find((u) => u.id === req.user!.id);
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  const connectedYouTubeChannels = user.connectedYouTubeChannels || [];
  const socialThemePages = user.socialThemePages || [];
  const channelKits = user.channelKits || [];
  const publishedClips = (snap.publishedClips || []).filter(
    (c) => c.userId === user.id
  );

  if (
    connectedYouTubeChannels.length === 0 &&
    socialThemePages.length === 0 &&
    channelKits.length === 0 &&
    publishedClips.length === 0
  ) {
    res.status(400).json({
      error:
        'Connect a YouTube channel, add a TikTok/IG theme page, or log at least one clip first so Clipfy can analyze your Clipper DNA.',
    });
    return;
  }

  try {
    const clipperDna = await buildClipperDnaWithGemini({
      connectedYouTubeChannels,
      socialThemePages,
      channelKits,
      publishedClips,
    });

    const result = await mutateDb((db) => {
      const targetUser = db.users.find((u) => u.id === req.user!.id);
      if (!targetUser) throw new Error('User not found.');
      targetUser.clipperDna = clipperDna;

      if (!db.systemConfig.telemetry) {
        db.systemConfig.telemetry = { geminiCalls: 0, crayoJobs: 0, cacheHits: 0 };
      }
      db.systemConfig.telemetry.geminiCalls += 1;

      appendActivity(db, {
        userId: targetUser.id,
        type: 'gemini_analysis',
        title: 'Built Personal Clipper DNA Profile',
        detail: `Extracted pillars: ${clipperDna.primaryPillars.join(', ')} (${clipperDna.sourceSignalsCount} signals).`,
        creditsDelta: 0,
      });

      return {
        clipperDna,
        user: toPublicUser(targetUser, db),
      };
    });

    res.json(result);
  } catch (err) {
    res.status(502).json({
      error:
        err instanceof Error
          ? err.message
          : 'Failed to analyze Clipper DNA.',
    });
  }
});
