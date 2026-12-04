import type { Campaign, SystemConfig, YouTubeTimestampsResult } from '../../shared/types';
import { decodeHtmlAndEscapes, extractYouTubeVideoId } from '../../shared/engine';
import { findViralYouTubeTimestamps } from '../gemini';
import { decryptSecret } from '../vault';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function validateYouTubeUrl(rawUrl: string): { videoId: string; canonicalUrl: string } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    throw new Error('Enter a YouTube video or livestream URL.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Enter a valid https://youtube.com or https://youtu.be URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('YouTube URL must start with http:// or https://.');
  }

  const host = parsed.hostname.replace(/^www\./, '').replace(/^m\./, '').toLowerCase();
  if (
    host !== 'youtube.com' &&
    host !== 'youtu.be' &&
    host !== 'youtube-nocookie.com'
  ) {
    throw new Error('Only YouTube URLs (youtube.com or youtu.be) are supported.');
  }

  const videoId = extractYouTubeVideoId(trimmed);
  if (!videoId || !/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) {
    throw new Error('Could not find a valid YouTube video ID in that URL.');
  }

  return {
    videoId,
    canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
  };
}

export function formatSecondsAsTimestamp(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export function extractChaptersFromDescription(description: string): string {
  const lines = (description || '').split(/\r?\n/);
  const matched: string[] = [];
  for (const line of lines) {
    const clean = line.trim();
    if (!clean) continue;
    if (/(?:^|\s)\d{1,2}:\d{2}(?::\d{2})?(?:\s|$)/.test(clean)) {
      matched.push(clean);
    }
  }
  return matched.slice(0, 60).join('\n');
}

export function parseTimedtextXmlToLines(xml: string): string {
  const lines: string[] = [];
  const regex = /<text\s+[^>]*start="([^"]+)"[^>]*>([\s\S]*?)<\/text>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(xml || '')) !== null) {
    const startSec = parseFloat(match[1]);
    const text = decodeHtmlAndEscapes(match[2].replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) continue;
    lines.push(`[${formatSecondsAsTimestamp(Number.isFinite(startSec) ? startSec : 0)}] ${text}`);
    if (lines.join('\n').length >= 18000) break;
  }
  return lines.join('\n');
}

export function parseJson3CaptionsToLines(rawJson: string): string {
  try {
    const data = JSON.parse(rawJson) as {
      events?: Array<{ tStartMs?: number; segs?: Array<{ utf8?: string }> }>;
    };
    const lines: string[] = [];
    for (const ev of data.events || []) {
      if (!Array.isArray(ev.segs)) continue;
      const text = ev.segs
        .map((s) => s.utf8 || '')
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
      if (!text) continue;
      const sec = Math.floor((ev.tStartMs || 0) / 1000);
      lines.push(`[${formatSecondsAsTimestamp(sec)}] ${text}`);
      if (lines.join('\n').length >= 18000) break;
    }
    return lines.join('\n');
  } catch {
    return '';
  }
}

function extractPlayerResponseFromWatchHtml(html: string): {
  title?: string;
  channelTitle?: string;
  description?: string;
  captionUrls: string[];
} {
  const captionUrls: string[] = [];
  let title: string | undefined;
  let channelTitle: string | undefined;
  let description: string | undefined;

  const marker = 'var ytInitialPlayerResponse = ';
  const idx = html.indexOf(marker);
  if (idx >= 0) {
    const after = html.slice(idx + marker.length);
    let depth = 0;
    let inString = false;
    let escaped = false;
    let endIdx = -1;
    for (let i = 0; i < Math.min(after.length, 450000); i++) {
      const ch = after[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\' && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (!inString) {
        if (ch === '{') depth += 1;
        else if (ch === '}') {
          depth -= 1;
          if (depth === 0) {
            endIdx = i + 1;
            break;
          }
        }
      }
    }
    if (endIdx > 0) {
      try {
        const player = JSON.parse(after.slice(0, endIdx)) as {
          videoDetails?: {
            title?: string;
            author?: string;
            shortDescription?: string;
          };
          captions?: {
            playerCaptionsTracklistRenderer?: {
              captionTracks?: Array<{
                baseUrl?: string;
                languageCode?: string;
                kind?: string;
              }>;
            };
          };
        };
        title = player.videoDetails?.title;
        channelTitle = player.videoDetails?.author;
        description = player.videoDetails?.shortDescription;
        const tracks = player.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
        const sortedTracks = [...tracks].sort((a, b) => {
          const aEn = a.languageCode?.startsWith('en') ? 0 : 1;
          const bEn = b.languageCode?.startsWith('en') ? 0 : 1;
          if (aEn !== bEn) return aEn - bEn;
          const aManual = a.kind === 'asr' ? 1 : 0;
          const bManual = b.kind === 'asr' ? 1 : 0;
          return aManual - bManual;
        });
        for (const t of sortedTracks) {
          if (t.baseUrl && /^https:\/\//i.test(t.baseUrl)) {
            captionUrls.push(t.baseUrl);
          }
        }
      } catch {
        // Fallback to regex extraction below
      }
    }
  }

  if (!title) {
    const titleMatch = html.match(/<meta\s+name="title"\s+content="([^"]+)"/i);
    if (titleMatch?.[1]) title = decodeHtmlAndEscapes(titleMatch[1]);
  }
  if (!description) {
    const descMatch = html.match(/<meta\s+name="description"\s+content="([^"]+)"/i);
    if (descMatch?.[1]) description = decodeHtmlAndEscapes(descMatch[1]);
  }

  return { title, channelTitle, description, captionUrls };
}

export async function analyzeYouTubeTimestampsPipeline(params: {
  rawUrl: string;
  systemConfig: SystemConfig;
  campaign?: Campaign | null;
}): Promise<YouTubeTimestampsResult> {
  const { videoId, canonicalUrl } = validateYouTubeUrl(params.rawUrl);
  const ytKey = (
    decryptSecret(params.systemConfig.youtubeApiKeyEncrypted) ||
    process.env.YOUTUBE_API_KEY ||
    ''
  ).trim();

  let title = '';
  let channelTitle = '';
  let description = '';
  let transcriptText = '';
  const captionUrls: string[] = [];

  // 1) YouTube Data API for reliable title, channelTitle, full description & chapters
  if (ytKey) {
    try {
      const apiResp = await fetch(
        `https://www.googleapis.com/youtube/v3/videos?part=snippet&id=${encodeURIComponent(
          videoId
        )}&key=${encodeURIComponent(ytKey)}`,
        { signal: AbortSignal.timeout(7000) }
      );
      if (apiResp.ok) {
        const apiJson = (await apiResp.json()) as {
          items?: Array<{
            snippet?: {
              title?: string;
              channelTitle?: string;
              description?: string;
            };
          }>;
        };
        const snippet = apiJson.items?.[0]?.snippet;
        if (snippet) {
          title = snippet.title || title;
          channelTitle = snippet.channelTitle || channelTitle;
          description = snippet.description || description;
        }
      }
    } catch {
      // Fallback to watch page + oEmbed
    }
  }

  // 2) Watch page scrape for playerResponse captionTracks & fallback metadata
  try {
    const watchResp = await fetch(canonicalUrl, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (watchResp.ok) {
      const html = await watchResp.text();
      const extracted = extractPlayerResponseFromWatchHtml(html);
      if (!title && extracted.title) title = extracted.title;
      if (!channelTitle && extracted.channelTitle) channelTitle = extracted.channelTitle;
      if (!description && extracted.description) description = extracted.description;
      captionUrls.push(...extracted.captionUrls);
    }
  } catch {
    // Continue to oEmbed & timedtext fallback
  }

  // 3) oEmbed fallback if title is still missing
  if (!title) {
    try {
      const oembedResp = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`,
        { signal: AbortSignal.timeout(5000) }
      );
      if (oembedResp.ok) {
        const oembed = (await oembedResp.json()) as {
          title?: string;
          author_name?: string;
        };
        title = oembed.title || title;
        channelTitle = oembed.author_name || channelTitle;
      }
    } catch {
      // Ignore oEmbed failure
    }
  }

  // 4) Fetch captions from playerResponse captionTracks or timedtext XML fallback
  const candidateTrackUrls = [
    ...captionUrls.slice(0, 2),
    `https://video.google.com/timedtext?lang=en&v=${encodeURIComponent(videoId)}`,
    `https://www.youtube.com/api/timedtext?lang=en&v=${encodeURIComponent(videoId)}`,
  ];

  for (const trackUrl of candidateTrackUrls) {
    if (transcriptText) break;
    try {
      const json3Url = trackUrl.includes('fmt=')
        ? trackUrl
        : `${trackUrl}${trackUrl.includes('?') ? '&' : '?'}fmt=json3`;
      const jsonResp = await fetch(json3Url, {
        headers: { 'User-Agent': BROWSER_UA },
        signal: AbortSignal.timeout(6000),
      });
      if (jsonResp.ok) {
        const body = await jsonResp.text();
        if (body.trim().startsWith('{')) {
          transcriptText = parseJson3CaptionsToLines(body);
        } else if (body.includes('<text')) {
          transcriptText = parseTimedtextXmlToLines(body);
        }
      }
      if (!transcriptText) {
        const xmlResp = await fetch(trackUrl, {
          headers: { 'User-Agent': BROWSER_UA },
          signal: AbortSignal.timeout(6000),
        });
        if (xmlResp.ok) {
          const xml = await xmlResp.text();
          if (xml.includes('<text')) {
            transcriptText = parseTimedtextXmlToLines(xml);
          }
        }
      }
    } catch {
      // Try next caption fallback
    }
  }

  const resolvedTitle = (title || `YouTube Video (${videoId})`).trim();
  const chaptersText = extractChaptersFromDescription(description);

  const geminiResult = await findViralYouTubeTimestamps({
    videoId,
    videoUrl: canonicalUrl,
    title: resolvedTitle,
    channelTitle: channelTitle || undefined,
    description,
    chaptersText,
    transcriptText,
    campaign: params.campaign,
  });

  return {
    videoId,
    videoUrl: canonicalUrl,
    title: resolvedTitle,
    channelTitle: channelTitle || undefined,
    clips: geminiResult.clips,
    transcriptSource: transcriptText ? 'youtube_captions' : 'chapters_and_description',
    modelUsed: geminiResult.modelUsed,
    cached: false,
    cachedAt: new Date().toISOString(),
  };
}

export interface YouTubeClipContext {
  videoId: string;
  canonicalUrl: string;
  title: string;
  channelTitle?: string;
  description: string;
  tags: string[];
  transcriptSnippet: string;
}

export async function fetchYouTubeClipContext(
  rawUrl: string,
  systemConfig: SystemConfig
): Promise<YouTubeClipContext | null> {
  const videoId = extractYouTubeVideoId((rawUrl || '').trim());
  if (!videoId || !/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) {
    return null;
  }

  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const ytKey = (
    decryptSecret(systemConfig.youtubeApiKeyEncrypted) ||
    process.env.YOUTUBE_API_KEY ||
    ''
  ).trim();

  let title = '';
  let channelTitle = '';
  let description = '';
  let tags: string[] = [];
  let transcriptText = '';
  const captionUrls: string[] = [];

  if (ytKey) {
    try {
      const apiResp = await fetch(
        `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics&id=${encodeURIComponent(
          videoId
        )}&key=${encodeURIComponent(ytKey)}`,
        { signal: AbortSignal.timeout(7000) }
      );
      if (apiResp.ok) {
        const apiJson = (await apiResp.json()) as {
          items?: Array<{
            snippet?: {
              title?: string;
              channelTitle?: string;
              description?: string;
              tags?: string[];
            };
          }>;
        };
        const snippet = apiJson.items?.[0]?.snippet;
        if (snippet) {
          title = snippet.title || title;
          channelTitle = snippet.channelTitle || channelTitle;
          description = snippet.description || description;
          if (Array.isArray(snippet.tags)) {
            tags = snippet.tags.filter((t) => typeof t === 'string' && t.trim()).slice(0, 20);
          }
        }
      }
    } catch {
      // Fallback to watch page + oEmbed
    }
  }

  try {
    const watchResp = await fetch(canonicalUrl, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (watchResp.ok) {
      const html = await watchResp.text();
      const extracted = extractPlayerResponseFromWatchHtml(html);
      if (!title && extracted.title) title = extracted.title;
      if (!channelTitle && extracted.channelTitle) channelTitle = extracted.channelTitle;
      if (!description && extracted.description) description = extracted.description;
      captionUrls.push(...extracted.captionUrls);
    }
  } catch {
    // Continue to oEmbed & timedtext fallback
  }

  if (!title) {
    try {
      const oembedResp = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`,
        { signal: AbortSignal.timeout(5000) }
      );
      if (oembedResp.ok) {
        const oembed = (await oembedResp.json()) as {
          title?: string;
          author_name?: string;
        };
        title = oembed.title || title;
        channelTitle = oembed.author_name || channelTitle;
      }
    } catch {
      // Ignore oEmbed failure
    }
  }

  const candidateTrackUrls = [
    ...captionUrls.slice(0, 2),
    `https://video.google.com/timedtext?lang=en&v=${encodeURIComponent(videoId)}`,
    `https://www.youtube.com/api/timedtext?lang=en&v=${encodeURIComponent(videoId)}`,
  ];

  for (const trackUrl of candidateTrackUrls) {
    if (transcriptText) break;
    try {
      const json3Url = trackUrl.includes('fmt=')
        ? trackUrl
        : `${trackUrl}${trackUrl.includes('?') ? '&' : '?'}fmt=json3`;
      const jsonResp = await fetch(json3Url, {
        headers: { 'User-Agent': BROWSER_UA },
        signal: AbortSignal.timeout(6000),
      });
      if (jsonResp.ok) {
        const body = await jsonResp.text();
        if (body.trim().startsWith('{')) {
          transcriptText = parseJson3CaptionsToLines(body);
        } else if (body.includes('<text')) {
          transcriptText = parseTimedtextXmlToLines(body);
        }
      }
      if (!transcriptText) {
        const xmlResp = await fetch(trackUrl, {
          headers: { 'User-Agent': BROWSER_UA },
          signal: AbortSignal.timeout(6000),
        });
        if (xmlResp.ok) {
          const xml = await xmlResp.text();
          if (xml.includes('<text')) {
            transcriptText = parseTimedtextXmlToLines(xml);
          }
        }
      }
    } catch {
      // Try next caption track
    }
  }

  return {
    videoId,
    canonicalUrl,
    title: (title || '').trim(),
    channelTitle: channelTitle ? channelTitle.trim() : undefined,
    description: (description || '').trim().slice(0, 2000),
    tags,
    transcriptSnippet: (transcriptText || '').trim().slice(0, 6000),
  };
}

