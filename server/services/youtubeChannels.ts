import type {
  Campaign,
  ConnectedYouTubeChannel,
  SystemConfig,
  YouTubeShortVideo,
} from '../../shared/types';
import { extractYouTubeVideoId } from '../../shared/engine';
import { decryptSecret } from '../vault';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function resolveYouTubeApiKey(systemConfig: SystemConfig): string | null {
  const key =
    decryptSecret(systemConfig.youtubeApiKeyEncrypted) ||
    process.env.YOUTUBE_API_KEY;
  const trimmed = (key || '').trim();
  return trimmed ? trimmed : null;
}

export function parseIso8601DurationSeconds(iso?: string): number {
  if (!iso || typeof iso !== 'string') return 0;
  const match = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return 0;
  const hrs = parseInt(match[1] || '0', 10) || 0;
  const mins = parseInt(match[2] || '0', 10) || 0;
  const secs = parseInt(match[3] || '0', 10) || 0;
  return hrs * 3600 + mins * 60 + secs;
}

export function parseYouTubeChannelInput(rawInput: string): {
  channelId?: string;
  handle?: string;
  query?: string;
} {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    throw new Error('Enter a YouTube @handle or channel URL.');
  }

  // Direct UC... channel ID
  if (/^UC[A-Za-z0-9_-]{18,}$/.test(trimmed)) {
    return { channelId: trimmed };
  }

  // Direct @handle
  if (/^@[A-Za-z0-9._-]{2,}$/.test(trimmed)) {
    return { handle: trimmed };
  }

  // URL parsing
  if (/^https?:\/\//i.test(trimmed) || /youtube\.com|youtu\.be/i.test(trimmed)) {
    const withProto = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    let parsed: URL;
    try {
      parsed = new URL(withProto);
    } catch {
      throw new Error('Invalid YouTube channel URL.');
    }
    const host = parsed.hostname.replace(/^www\./, '').replace(/^m\./, '').toLowerCase();
    if (!host.includes('youtube.com')) {
      throw new Error('Enter a valid youtube.com/@handle or youtube.com/channel/UC... URL.');
    }
    const pathname = parsed.pathname.replace(/\/+$/, '');
    const channelMatch = pathname.match(/\/channel\/(UC[A-Za-z0-9_-]+)/i);
    if (channelMatch?.[1]) {
      return { channelId: channelMatch[1] };
    }
    const handleMatch = pathname.match(/\/(@[A-Za-z0-9._-]+)/);
    if (handleMatch?.[1]) {
      return { handle: handleMatch[1] };
    }
    const customMatch = pathname.match(/\/(?:c|user)\/([A-Za-z0-9._-]+)/i);
    if (customMatch?.[1]) {
      return { handle: `@${customMatch[1]}`, query: customMatch[1] };
    }
    const bareSegment = pathname.replace(/^\//, '').split('/')[0];
    if (bareSegment) {
      return {
        handle: bareSegment.startsWith('@') ? bareSegment : `@${bareSegment}`,
        query: bareSegment,
      };
    }
  }

  // Bare handle without @
  const cleanHandle = trimmed.replace(/^@+/, '');
  if (!/^[A-Za-z0-9._-]{2,}$/.test(cleanHandle)) {
    throw new Error('Enter a valid YouTube @handle (e.g. @creator) or channel URL.');
  }
  return { handle: `@${cleanHandle}`, query: cleanHandle };
}

interface YouTubeChannelApiItem {
  id?: string;
  snippet?: {
    title?: string;
    description?: string;
    customUrl?: string;
    thumbnails?: {
      high?: { url?: string };
      medium?: { url?: string };
      default?: { url?: string };
    };
  };
  statistics?: {
    subscriberCount?: string;
  };
  contentDetails?: {
    relatedPlaylists?: {
      uploads?: string;
    };
  };
}

export async function fetchYouTubeChannelAndShorts(params: {
  input: string;
  systemConfig: SystemConfig;
  existingConnectedAt?: string;
}): Promise<ConnectedYouTubeChannel> {
  const apiKey = resolveYouTubeApiKey(params.systemConfig);
  if (!apiKey) {
    throw new Error(
      'YOUTUBE_API_KEY is not configured. Add it in Admin Integrations or environment variables.'
    );
  }

  const parsedInput = parseYouTubeChannelInput(params.input);

  let channelItem: YouTubeChannelApiItem | undefined;

  async function queryChannelsEndpoint(queryParams: Record<string, string>) {
    const url = new URL('https://www.googleapis.com/youtube/v3/channels');
    url.searchParams.set('part', 'snippet,statistics,contentDetails');
    for (const [k, v] of Object.entries(queryParams)) {
      url.searchParams.set(k, v);
    }
    url.searchParams.set('key', apiKey!);
    const resp = await fetch(url.toString(), { signal: AbortSignal.timeout(12000) });
    if (!resp.ok) {
      const errJson = (await resp.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      throw new Error(
        errJson.error?.message || `YouTube API returned HTTP ${resp.status}.`
      );
    }
    const data = (await resp.json()) as { items?: YouTubeChannelApiItem[] };
    return data.items?.[0];
  }

  if (parsedInput.channelId) {
    channelItem = await queryChannelsEndpoint({ id: parsedInput.channelId });
  } else if (parsedInput.handle) {
    channelItem = await queryChannelsEndpoint({ forHandle: parsedInput.handle });
    if (!channelItem && parsedInput.query) {
      channelItem = await queryChannelsEndpoint({ forUsername: parsedInput.query });
    }
  }

  // Fallback to channel search if direct lookup didn't find it
  if (!channelItem && (parsedInput.handle || parsedInput.query)) {
    const searchUrl = new URL('https://www.googleapis.com/youtube/v3/search');
    searchUrl.searchParams.set('part', 'snippet');
    searchUrl.searchParams.set('type', 'channel');
    searchUrl.searchParams.set('maxResults', '1');
    searchUrl.searchParams.set(
      'q',
      parsedInput.handle || parsedInput.query || params.input
    );
    searchUrl.searchParams.set('key', apiKey);
    const searchResp = await fetch(searchUrl.toString(), {
      signal: AbortSignal.timeout(12000),
    });
    if (searchResp.ok) {
      const searchJson = (await searchResp.json()) as {
        items?: Array<{ id?: { channelId?: string } }>;
      };
      const foundId = searchJson.items?.[0]?.id?.channelId;
      if (foundId) {
        channelItem = await queryChannelsEndpoint({ id: foundId });
      }
    }
  }

  if (!channelItem?.id) {
    throw new Error('Could not find that YouTube channel. Check the @handle or channel URL.');
  }

  const channelId = channelItem.id;
  const snippet = channelItem.snippet || {};
  const uploadsPlaylistId =
    channelItem.contentDetails?.relatedPlaylists?.uploads ||
    (channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : '');

  const avatarUrl =
    snippet.thumbnails?.high?.url ||
    snippet.thumbnails?.medium?.url ||
    snippet.thumbnails?.default?.url ||
    '';

  const rawHandle = snippet.customUrl || parsedInput.handle || `@${channelId}`;
  const normalizedHandle = rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`;
  const subscriberCount = Math.max(
    0,
    parseInt(channelItem.statistics?.subscriberCount || '0', 10) || 0
  );

  // Fetch latest uploaded videos from uploads playlist (UU...)
  const playlistVideoIds: string[] = [];
  if (uploadsPlaylistId) {
    const plUrl = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
    plUrl.searchParams.set('part', 'snippet,contentDetails');
    plUrl.searchParams.set('playlistId', uploadsPlaylistId);
    plUrl.searchParams.set('maxResults', '20');
    plUrl.searchParams.set('key', apiKey);

    const plResp = await fetch(plUrl.toString(), { signal: AbortSignal.timeout(12000) });
    if (plResp.ok) {
      const plData = (await plResp.json()) as {
        items?: Array<{
          contentDetails?: { videoId?: string };
          snippet?: { resourceId?: { videoId?: string } };
        }>;
      };
      for (const item of plData.items || []) {
        const vid =
          item.contentDetails?.videoId || item.snippet?.resourceId?.videoId;
        if (vid && !playlistVideoIds.includes(vid)) {
          playlistVideoIds.push(vid);
        }
      }
    }
  }

  const recentShorts: YouTubeShortVideo[] = [];
  if (playlistVideoIds.length > 0) {
    const vidsUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
    vidsUrl.searchParams.set('part', 'snippet,statistics,contentDetails');
    vidsUrl.searchParams.set('id', playlistVideoIds.slice(0, 20).join(','));
    vidsUrl.searchParams.set('key', apiKey);

    const vidsResp = await fetch(vidsUrl.toString(), {
      signal: AbortSignal.timeout(12000),
    });
    if (vidsResp.ok) {
      const vidsData = (await vidsResp.json()) as {
        items?: Array<{
          id?: string;
          snippet?: {
            title?: string;
            description?: string;
            publishedAt?: string;
            thumbnails?: {
              high?: { url?: string };
              medium?: { url?: string };
              default?: { url?: string };
            };
          };
          statistics?: {
            viewCount?: string;
            likeCount?: string;
          };
          contentDetails?: {
            duration?: string;
          };
        }>;
      };

      const allVideos: YouTubeShortVideo[] = (vidsData.items || [])
        .filter((v) => Boolean(v.id))
        .map((v) => {
          const videoId = v.id!;
          const durationSeconds = parseIso8601DurationSeconds(
            v.contentDetails?.duration
          );
          const thumb =
            v.snippet?.thumbnails?.high?.url ||
            v.snippet?.thumbnails?.medium?.url ||
            v.snippet?.thumbnails?.default?.url ||
            `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
          return {
            videoId,
            title: (v.snippet?.title || 'Untitled Short').trim(),
            description: (v.snippet?.description || '').trim(),
            url: `https://www.youtube.com/shorts/${videoId}`,
            thumbnailUrl: thumb,
            views: Math.max(0, parseInt(v.statistics?.viewCount || '0', 10) || 0),
            likes: Math.max(0, parseInt(v.statistics?.likeCount || '0', 10) || 0),
            publishedAt: v.snippet?.publishedAt || new Date().toISOString(),
            durationSeconds,
          };
        });

      // Prioritize Shorts (<= 180s or tagged #shorts), fallback to latest uploads if channel has longer vids
      const shortsFiltered = allVideos.filter(
        (v) =>
          (v.durationSeconds && v.durationSeconds > 0 && v.durationSeconds <= 185) ||
          /#shorts\b/i.test(`${v.title} ${v.description}`)
      );

      const selected =
        shortsFiltered.length > 0
          ? shortsFiltered.slice(0, 12)
          : allVideos.slice(0, 12);
      recentShorts.push(...selected);
    }
  }

  const nowIso = new Date().toISOString();
  return {
    id: `yt_${channelId}`,
    channelId,
    title: (snippet.title || normalizedHandle).trim(),
    handle: normalizedHandle,
    avatarUrl,
    subscriberCount,
    description: (snippet.description || '').trim(),
    uploadsPlaylistId,
    recentShorts,
    lastSyncedAt: nowIso,
    connectedAt: params.existingConnectedAt || nowIso,
  };
}

export async function batchFetchYouTubeVideoStats(
  videoIds: string[],
  systemConfig: SystemConfig
): Promise<Map<string, { views: number; likes: number }>> {
  const result = new Map<string, { views: number; likes: number }>();
  const uniqueIds = Array.from(new Set(videoIds.filter(Boolean)));
  if (uniqueIds.length === 0) return result;

  const apiKey = resolveYouTubeApiKey(systemConfig);
  if (apiKey) {
    for (let i = 0; i < uniqueIds.length; i += 50) {
      const chunk = uniqueIds.slice(i, i + 50);
      try {
        const url = new URL('https://www.googleapis.com/youtube/v3/videos');
        url.searchParams.set('part', 'statistics');
        url.searchParams.set('id', chunk.join(','));
        url.searchParams.set('key', apiKey);
        const resp = await fetch(url.toString(), { signal: AbortSignal.timeout(10000) });
        if (resp.ok) {
          const data = (await resp.json()) as {
            items?: Array<{
              id?: string;
              statistics?: { viewCount?: string; likeCount?: string };
            }>;
          };
          for (const item of data.items || []) {
            if (!item.id || !item.statistics) continue;
            result.set(item.id, {
              views: Math.max(0, parseInt(item.statistics.viewCount || '0', 10) || 0),
              likes: Math.max(0, parseInt(item.statistics.likeCount || '0', 10) || 0),
            });
          }
        }
      } catch {
        // Ignore chunk failure and allow fallback below
      }
    }
  }

  // Fallback watch-page fetch for any missing IDs
  const missingIds = uniqueIds.filter((id) => !result.has(id));
  await Promise.all(
    missingIds.slice(0, 10).map(async (videoId) => {
      try {
        const resp = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
          headers: { 'User-Agent': BROWSER_UA },
          signal: AbortSignal.timeout(8000),
        });
        if (resp.ok) {
          const html = await resp.text();
          const viewMatch = html.match(/"viewCount"\s*:\s*"?(\d+)"?/);
          if (viewMatch?.[1]) {
            result.set(videoId, {
              views: Math.max(0, parseInt(viewMatch[1], 10) || 0),
              likes: 0,
            });
          }
        }
      } catch {
        // Ignore network failure
      }
    })
  );

  return result;
}

export function extractYouTubeVideoIdSafe(url: string): string | null {
  return extractYouTubeVideoId(url);
}

export function shortMatchesCampaign(
  short: Pick<YouTubeShortVideo, 'title' | 'description'>,
  campaign: Campaign
): boolean {
  const haystack = `${short.title || ''} ${short.description || ''}`.toLowerCase();
  if (!haystack.trim()) return false;

  const hashtags = [
    ...(campaign.rules?.mandatoryHashtags || []),
    ...(campaign.adminOverrideHashtags || []),
  ]
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);

  for (const tag of hashtags) {
    const cleanTag = tag.startsWith('#') ? tag : `#${tag}`;
    const bare = cleanTag.slice(1);
    if (haystack.includes(cleanTag) || (bare.length >= 4 && haystack.includes(bare))) {
      return true;
    }
  }

  const strictTerms = (campaign.strictMatchTerms || [])
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length >= 3);
  for (const term of strictTerms) {
    if (haystack.includes(term)) return true;
  }

  const subjects = (campaign.subjectEntities || [])
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length >= 3);
  for (const subj of subjects) {
    if (haystack.includes(subj)) return true;
  }

  // Fallback significant title tokens
  const stopWords = new Set([
    'campaign',
    'clipping',
    'clips',
    'clip',
    'official',
    'rewards',
    'content',
    'video',
    'shorts',
    'tiktok',
    'reels',
    'with',
    'from',
    'your',
    'that',
    'this',
  ]);
  const titleTokens = (campaign.title || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !stopWords.has(w));

  return titleTokens.some((tok) => haystack.includes(tok));
}

export function checkChannelBioCompliance(
  channelDescription: string,
  campaign: Campaign | null
): {
  status: 'compliant' | 'missing' | 'not_required';
  requiredUrls: string[];
  missingUrls: string[];
} {
  if (!campaign) {
    return { status: 'not_required', requiredUrls: [], missingUrls: [] };
  }
  const requiredUrls = (campaign.rules?.requiredBioUrls || [])
    .map((b) => (b?.url || '').trim())
    .filter(Boolean);

  if (requiredUrls.length === 0) {
    return { status: 'not_required', requiredUrls: [], missingUrls: [] };
  }

  const descLower = (channelDescription || '').toLowerCase();
  const missingUrls: string[] = [];

  for (const rawUrl of requiredUrls) {
    const normalized = rawUrl
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .replace(/\/+$/, '');
    const domainOnly = normalized.split('/')[0];
    if (
      !descLower.includes(normalized) &&
      !(domainOnly && domainOnly.length >= 4 && descLower.includes(domainOnly))
    ) {
      missingUrls.push(rawUrl);
    }
  }

  return {
    status: missingUrls.length === 0 ? 'compliant' : 'missing',
    requiredUrls,
    missingUrls,
  };
}
