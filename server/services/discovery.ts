import crypto from 'node:crypto';
import type {
  AllowedPlatform,
  CampaignKPIs,
  CampaignRules,
  CampaignSearchStrategy,
  CandidateVideo,
  PlatformStats,
  SystemConfig,
} from '../../shared/types';
import {
  canonicalizeVideoUrl,
  cleanPhraseForCaption,
  computeCreatorCaptionFingerprint,
  decodeHtmlAndEscapes,
  extractInstagramShortcode,
  extractOfficialBrandSlugs,
  extractYouTubeVideoId,
  hasStripWorthyTitleSuffix,
  isDomainLikeHandle,
  isGenericBroadHashtag,
  isOfficialBrandCreatorHandle,
  isValidVideoPostUrl,
  normalizeAllowedPlatforms,
  normalizeApifyActorId,
  sanitizeCampaignSearchStrategy,
  sanitizeHashtagList,
  selectApplicablePhrases,
  stripAgencyNoiseFromTitle,
} from '../../shared/engine';
import { judgeCandidateClipsWithGemini } from '../gemini';
import { decryptSecret } from '../vault';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export type RawCandidate = Omit<
  CandidateVideo,
  'engagementRate' | 'verificationTier' | 'matchExplanation'
>;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isApifyQuotaOrBillingError(message?: string): boolean {
  if (!message) return false;
  return /\b(402|monthly\s+usage|usage\s+limit|usage\s+cycle|platform-feature-disabled|quota|exceeded|insufficient|billing|payment|upgrade\s+your\s+plan|subscription)\b/i.test(
    message
  );
}

export function sanitizeProviderError(message?: string): string | undefined {
  if (!message) return undefined;
  const trimmed = message.trim();
  if (!trimmed) return undefined;
  if (isApifyQuotaOrBillingError(trimmed)) {
    return 'Web Fallback Active';
  }
  if (trimmed.startsWith('{') && trimmed.includes('"error"')) {
    try {
      const parsed = JSON.parse(trimmed) as { error?: { message?: string } };
      if (parsed.error?.message) {
        return isApifyQuotaOrBillingError(parsed.error.message)
          ? 'Web Fallback Active'
          : parsed.error.message.slice(0, 140);
      }
    } catch {
      // Ignore JSON parse error
    }
  }
  return trimmed.slice(0, 160);
}

export function parseTikTokSnowflakeIso(videoUrlOrId: string): string | null {
  const idMatch = videoUrlOrId.match(/(\d{16,22})/);
  if (!idMatch?.[1]) return null;
  try {
    const idBig = BigInt(idMatch[1]);
    const unixSec = Number(idBig >> 32n);
    if (unixSec >= 1451606400 && unixSec <= 2051222400) {
      return new Date(unixSec * 1000).toISOString();
    }
  } catch {
    // Ignore BigInt parse failure
  }
  return null;
}

export function parseViewCountFromText(text: string): number {
  const cleaned = decodeHtmlAndEscapes(text || '');
  const match = cleaned.match(
    /(\d{1,3}(?:[,\s]\d{3})+|\d+(?:\.\d+)?)\s*([kmb])?\s*(?:views?|plays?|likes?|vues?)/i
  );
  if (!match) return 0;
  const num = parseFloat(match[1].replace(/[,\s]/g, ''));
  if (!Number.isFinite(num) || num <= 0) return 0;
  const suffix = (match[2] || '').toLowerCase();
  if (suffix === 'k') return Math.round(num * 1_000);
  if (suffix === 'm') return Math.round(num * 1_000_000);
  if (suffix === 'b') return Math.round(num * 1_000_000_000);
  return Math.round(num);
}

export function parseDateFromSnippet(text: string): string | null {
  const cleaned = decodeHtmlAndEscapes(text || '');
  const isoMatch = cleaned.match(/\b(202[0-9]-\d{2}-\d{2})\b/);
  if (isoMatch?.[1]) {
    const ts = Date.parse(`${isoMatch[1]}T12:00:00Z`);
    if (Number.isFinite(ts)) return new Date(ts).toISOString();
  }
  const monthDateMatch = cleaned.match(
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2}),?\s+(202[0-9])\b/i
  );
  if (monthDateMatch) {
    const parsed = Date.parse(
      `${monthDateMatch[1]} ${monthDateMatch[2]}, ${monthDateMatch[3]} UTC`
    );
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  const relMatch = cleaned.match(
    /\b(\d+)\s+(day|days|week|weeks|hour|hours)\s+ago\b/i
  );
  if (relMatch) {
    const qty = parseInt(relMatch[1], 10);
    const unit = relMatch[2].toLowerCase();
    const now = Date.now();
    const delta = unit.startsWith('hour')
      ? qty * 3_600_000
      : unit.startsWith('day')
      ? qty * 86_400_000
      : qty * 7 * 86_400_000;
    return new Date(now - delta).toISOString();
  }
  return null;
}

export interface SearchHit {
  url: string;
  title: string;
  snippet: string;
}

function unwrapSearchResultUrl(rawHref: string): string {
  const decoded = decodeHtmlAndEscapes(rawHref || '').trim();
  if (!decoded) return '';
  try {
    if (decoded.startsWith('//')) {
      const u = new URL(`https:${decoded}`);
      const uddg = u.searchParams.get('uddg');
      if (uddg) return decodeURIComponent(uddg);
      return u.toString();
    }
    if (decoded.startsWith('/l/?') || decoded.startsWith('/l?')) {
      const u = new URL(`https://duckduckgo.com${decoded}`);
      const uddg = u.searchParams.get('uddg');
      if (uddg) return decodeURIComponent(uddg);
    }
    if (decoded.startsWith('http://') || decoded.startsWith('https://')) {
      const u = new URL(decoded);
      const uddg = u.searchParams.get('uddg') || u.searchParams.get('u');
      if (uddg && uddg.startsWith('http')) return uddg;
      return decoded;
    }
  } catch {
    return decoded;
  }
  return decoded;
}

export function parseWebSearchHtmlLinks(
  html: string,
  platform: 'TikTok' | 'Instagram Reels'
): SearchHit[] {
  const hits: SearchHit[] = [];
  const seen = new Set<string>();
  const cleanHtml = html || '';

  const pushIfValid = (rawUrl: string, rawTitle: string, rawSnippet: string) => {
    let url = unwrapSearchResultUrl(rawUrl).split('?')[0].split('#')[0].trim();
    if (platform === 'Instagram Reels') {
      const sc = extractInstagramShortcode(url);
      if (sc) {
        url = `https://www.instagram.com/reel/${sc}/`;
      }
    }
    if (!isValidVideoPostUrl(url, platform)) return;
    if (seen.has(url)) return;
    seen.add(url);
    const stripTags = (s: string) =>
      decodeHtmlAndEscapes(s.replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
    hits.push({
      url,
      title: stripTags(rawTitle),
      snippet: stripTags(rawSnippet),
    });
  };

  const ddgBlockRx =
    /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>([\s\S]{0,900}?)(?=<div[^>]+class="[^"]*result\b|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = ddgBlockRx.exec(cleanHtml)) !== null) {
    const snippetMatch = m[3].match(
      /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/i
    );
    pushIfValid(m[1], m[2], snippetMatch?.[1] || m[3]);
  }

  const bingBlockRx =
    /<li[^>]+class="[^"]*b_algo[^"]*"[^>]*>[\s\S]*?<h2[^>]*>[\s\S]*?<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/h2>([\s\S]{0,1000}?)<\/li>/gi;
  while ((m = bingBlockRx.exec(cleanHtml)) !== null) {
    const pMatch = m[3].match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    pushIfValid(m[1], m[2], pMatch?.[1] || m[3]);
  }

  if (hits.length === 0) {
    const rawPattern =
      platform === 'TikTok'
        ? /https?:\/\/(?:www\.|m\.)?tiktok\.com\/@[A-Za-z0-9._-]+\/video\/\d{6,}/gi
        : /https?:\/\/(?:www\.)?instagram\.com\/(?:reel|reels)\/[A-Za-z0-9_-]{4,}\/?/gi;
    const rawMatches = decodeHtmlAndEscapes(cleanHtml).match(rawPattern) || [];
    for (const rawUrl of rawMatches) {
      pushIfValid(rawUrl, '', '');
    }
  }

  return hits.slice(0, 20);
}

export function parseInstagramEmbedDetails(html: string): {
  views: number;
  likes: number;
  caption: string;
  authorHandle: string;
  publishedAt: string | null;
  thumbnailUrl?: string;
} {
  const decoded = decodeHtmlAndEscapes(html || '');
  const playMatch = decoded.match(/"video_play_count"\s*:\s*(\d+)/);
  const viewMatch = decoded.match(/"video_view_count"\s*:\s*(\d+)/);
  const snippetViews = parseViewCountFromText(decoded);
  const views = Math.max(
    Number(playMatch?.[1] || 0),
    Number(viewMatch?.[1] || 0),
    snippetViews
  );

  const likeMatch = decoded.match(
    /"edge_media_preview_like"\s*:\s*\{\s*"count"\s*:\s*(\d+)/
  );
  const likes = Number(likeMatch?.[1] || 0);

  const ownerMatch =
    decoded.match(/"owner"\s*:\s*\{[^}]*"username"\s*:\s*"([A-Za-z0-9._-]+)"/) ||
    decoded.match(/"username"\s*:\s*"([A-Za-z0-9._-]+)"/);
  const authorHandle = ownerMatch?.[1] ? `@${ownerMatch[1]}` : '@creator';

  const captionJsonMatch = decoded.match(
    /"edge_media_to_caption"\s*:\s*\{\s*"edges"\s*:\s*\[\s*\{\s*"node"\s*:\s*\{\s*"text"\s*:\s*"((?:\\.|[^"\\])*)"/
  );
  let caption = '';
  if (captionJsonMatch?.[1]) {
    try {
      caption = JSON.parse(`"${captionJsonMatch[1]}"`) as string;
    } catch {
      caption = captionJsonMatch[1];
    }
  } else {
    const divCapMatch = decoded.match(/class="Caption"[^>]*>([\s\S]*?)<\/div>/i);
    if (divCapMatch?.[1]) {
      caption = divCapMatch[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    }
  }

  let publishedAt: string | null = null;
  const tsMatch = decoded.match(/"taken_at_timestamp"\s*:\s*(\d{9,12})/);
  if (tsMatch?.[1]) {
    const sec = Number(tsMatch[1]);
    if (sec >= 1400000000 && sec <= 2100000000) {
      publishedAt = new Date(sec * 1000).toISOString();
    }
  } else {
    const dtMatch = decoded.match(/datetime="([^"]+)"/i);
    if (dtMatch?.[1]) {
      const ms = Date.parse(dtMatch[1]);
      if (Number.isFinite(ms)) publishedAt = new Date(ms).toISOString();
    }
  }

  const thumbMatch =
    decoded.match(/"display_url"\s*:\s*"(https?:\/\/[^"]+)"/) ||
    decoded.match(/"thumbnail_src"\s*:\s*"(https?:\/\/[^"]+)"/) ||
    decoded.match(/<meta[^>]+property=["']og:image["'][^>]+content=["'](https?:\/\/[^"']+)["']/i);
  const thumbnailUrl = thumbMatch?.[1] || undefined;

  return {
    views: Number.isFinite(views) ? views : 0,
    likes: Number.isFinite(likes) ? likes : 0,
    caption: caption.trim(),
    authorHandle,
    publishedAt,
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
  };
}

async function fetchSearchEngineHits(
  searchQuery: string,
  platform: 'TikTok' | 'Instagram Reels'
): Promise<SearchHit[]> {
  const endpoints = [
    `https://html.duckduckgo.com/html/?q=${encodeURIComponent(searchQuery)}`,
    `https://www.bing.com/search?q=${encodeURIComponent(searchQuery)}&count=20`,
  ];

  const collected: SearchHit[] = [];
  const seen = new Set<string>();

  for (const url of endpoints) {
    try {
      const resp = await fetch(url, {
        headers: {
          'User-Agent': BROWSER_UA,
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        signal: AbortSignal.timeout(9000),
      });
      if (!resp.ok) continue;
      const html = await resp.text();
      for (const hit of parseWebSearchHtmlLinks(html, platform)) {
        if (!seen.has(hit.url)) {
          seen.add(hit.url);
          collected.push(hit);
        }
      }
      if (collected.length >= 12) break;
    } catch {
      // Try next search engine
    }
  }

  return collected;
}

async function discoverTikTokWebFallback(params: {
  campaignId: string;
  queries: string[];
}): Promise<RawCandidate[]> {
  const queryList = params.queries.map((q) => q.trim()).filter(Boolean).slice(0, 5);
  if (queryList.length === 0) return [];

  const candidates: RawCandidate[] = [];
  const seenUrls = new Set<string>();

  const pushCandidate = (cand: RawCandidate) => {
    if (!isValidVideoPostUrl(cand.videoUrl, 'TikTok')) return;
    if (seenUrls.has(cand.videoUrl)) return;
    seenUrls.add(cand.videoUrl);
    candidates.push(cand);
  };

  // Source 1: TikWM public search using ONLY Gemini searchQueries
  for (const kw of queryList) {
    try {
      const searchUrl = `https://www.tikwm.com/api/feed/search?keywords=${encodeURIComponent(
        kw
      )}&count=25&cursor=0&web=1&hd=1`;
      const resp = await fetch(searchUrl, {
        headers: {
          'User-Agent': BROWSER_UA,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(9000),
      });
      if (!resp.ok) continue;
      const json = (await resp.json().catch(() => null)) as {
        code?: number;
        data?: {
          videos?: {
            video_id?: string;
            title?: string;
            play_count?: number;
            digg_count?: number;
            comment_count?: number;
            create_time?: number;
            cover?: string;
            play?: string;
            author?: { unique_id?: string; nickname?: string };
          }[];
        };
      } | null;

      for (const v of json?.data?.videos || []) {
        const videoId = String(v.video_id || '').trim();
        const uniqueId = String(v.author?.unique_id || 'creator')
          .replace(/^@+/, '')
          .trim();
        if (!videoId || !uniqueId) continue;
        const videoUrl = `https://www.tiktok.com/@${uniqueId}/video/${videoId}`;
        const rawTitle = decodeHtmlAndEscapes(String(v.title || '')).trim();
        const channelName = decodeHtmlAndEscapes(
          String(v.author?.nickname || uniqueId)
        ).trim();
        const hashtags = sanitizeHashtagList(
          rawTitle.match(/#[A-Za-z][A-Za-z0-9_]{1,40}/g) || []
        );
        const publishedAt =
          typeof v.create_time === 'number' && v.create_time > 1450000000
            ? new Date(v.create_time * 1000).toISOString()
            : parseTikTokSnowflakeIso(videoId) || '';
        const digest = crypto
          .createHash('sha256')
          .update(videoUrl)
          .digest('hex')
          .slice(0, 16);

        pushCandidate({
          id: `tt_fb_${digest}`,
          campaignId: params.campaignId,
          platform: 'TikTok',
          authorHandle: `@${uniqueId}`,
          channelName,
          videoUrl,
          thumbnailUrl: typeof v.cover === 'string' ? v.cover : undefined,
          title: rawTitle,
          description: rawTitle,
          tags: hashtags,
          caption: rawTitle.slice(0, 600),
          hashtags,
          publishedAt,
          views: Math.max(0, Number(v.play_count) || 0),
          likes: Math.max(0, Number(v.digg_count) || 0),
          comments: Math.max(0, Number(v.comment_count) || 0),
        });
      }
    } catch {
      // Continue to next query / web search fallback
    }
  }

  // Source 2: Targeted site:tiktok.com web search strictly from Gemini searchQueries
  if (candidates.length < 5) {
    const webQueries = queryList.slice(0, 4).map((q) => `site:tiktok.com ${q}`);
    const hitMap = new Map<string, SearchHit>();
    for (const wq of webQueries) {
      const hits = await fetchSearchEngineHits(wq, 'TikTok');
      for (const h of hits) {
        if (!hitMap.has(h.url)) hitMap.set(h.url, h);
      }
      if (hitMap.size >= 15) break;
    }

    const hitList = Array.from(hitMap.values()).slice(0, 12);
    for (let i = 0; i < hitList.length; i += 4) {
      const batch = hitList.slice(i, i + 4);
      const enriched = await Promise.all(
        batch.map(async (hit): Promise<RawCandidate | null> => {
          const urlHandle =
            hit.url.match(/tiktok\.com\/@([A-Za-z0-9._-]+)/i)?.[1] || 'creator';
          let authorHandle = `@${urlHandle}`;
          let channelName = urlHandle;
          let title = hit.title;
          let description = hit.snippet;
          let caption = `${hit.title} ${hit.snippet}`.trim();
          let views = parseViewCountFromText(`${hit.title} ${hit.snippet}`);
          let likes = 0;
          let comments = 0;
          let publishedAt =
            parseTikTokSnowflakeIso(hit.url) ||
            parseDateFromSnippet(hit.snippet) ||
            '';
          let thumbnailUrl: string | undefined;

          try {
            const infoResp = await fetch(
              `https://www.tikwm.com/api/?url=${encodeURIComponent(hit.url)}`,
              {
                headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
                signal: AbortSignal.timeout(7000),
              }
            );
            if (infoResp.ok) {
              const infoJson = (await infoResp.json().catch(() => null)) as {
                code?: number;
                data?: {
                  title?: string;
                  play_count?: number;
                  digg_count?: number;
                  comment_count?: number;
                  create_time?: number;
                  cover?: string;
                  author?: { unique_id?: string; nickname?: string };
                };
              } | null;
              if (infoJson?.code === 0 && infoJson.data) {
                if (infoJson.data.title) {
                  caption = decodeHtmlAndEscapes(infoJson.data.title);
                  title = caption;
                  description = caption;
                }
                if (infoJson.data.author?.unique_id) {
                  authorHandle = `@${infoJson.data.author.unique_id.replace(/^@+/, '')}`;
                  channelName =
                    infoJson.data.author.nickname ||
                    infoJson.data.author.unique_id;
                }
                if (typeof infoJson.data.play_count === 'number') {
                  views = Math.max(views, infoJson.data.play_count);
                }
                if (typeof infoJson.data.digg_count === 'number') {
                  likes = infoJson.data.digg_count;
                }
                if (typeof infoJson.data.comment_count === 'number') {
                  comments = infoJson.data.comment_count;
                }
                if (
                  typeof infoJson.data.create_time === 'number' &&
                  infoJson.data.create_time > 1450000000
                ) {
                  publishedAt = new Date(
                    infoJson.data.create_time * 1000
                  ).toISOString();
                }
                if (infoJson.data.cover) thumbnailUrl = infoJson.data.cover;
              }
            }
          } catch {
            // Fall through to oEmbed check
          }

          if (!caption) {
            try {
              const oeResp = await fetch(
                `https://www.tiktok.com/oembed?url=${encodeURIComponent(hit.url)}`,
                { signal: AbortSignal.timeout(5000) }
              );
              if (oeResp.ok) {
                const oe = (await oeResp.json().catch(() => null)) as {
                  title?: string;
                  author_name?: string;
                  thumbnail_url?: string;
                } | null;
                if (oe?.title) {
                  caption = decodeHtmlAndEscapes(oe.title);
                  title = caption;
                }
                if (oe?.author_name && authorHandle === '@creator') {
                  channelName = oe.author_name;
                  authorHandle = `@${oe.author_name.replace(/^@+/, '').replace(/\s+/g, '')}`;
                }
                if (oe?.thumbnail_url) thumbnailUrl = oe.thumbnail_url;
              }
            } catch {
              // Ignore oEmbed failure
            }
          }

          const hashtags = sanitizeHashtagList(
            caption.match(/#[A-Za-z][A-Za-z0-9_]{1,40}/g) || []
          );
          const digest = crypto
            .createHash('sha256')
            .update(hit.url)
            .digest('hex')
            .slice(0, 16);

          return {
            id: `tt_web_${digest}`,
            campaignId: params.campaignId,
            platform: 'TikTok',
            authorHandle,
            channelName,
            videoUrl: hit.url,
            thumbnailUrl,
            title,
            description,
            tags: hashtags,
            caption: caption.slice(0, 600),
            hashtags,
            publishedAt,
            views,
            likes,
            comments,
          };
        })
      );
      for (const item of enriched) {
        if (item) pushCandidate(item);
      }
    }
  }

  return candidates;
}

async function discoverInstagramWebFallback(params: {
  campaignId: string;
  queries: string[];
}): Promise<RawCandidate[]> {
  const queryList = params.queries.map((q) => q.trim()).filter(Boolean).slice(0, 6);
  if (queryList.length === 0) return [];

  const webQueries = Array.from(
    new Set(
      queryList.flatMap((q) => {
        const cleanQ = q.replace(/^["']+|["']+$/g, '').trim();
        if (!cleanQ) return [];
        if (cleanQ.includes(' ') && !cleanQ.startsWith('#') && !cleanQ.startsWith('@')) {
          return [
            `site:instagram.com/reel "${cleanQ}"`,
            `site:instagram.com/reels "${cleanQ}"`,
            `site:instagram.com/reel ${cleanQ}`,
          ];
        }
        return [
          `site:instagram.com/reel ${cleanQ}`,
          `site:instagram.com/reels ${cleanQ}`,
        ];
      })
    )
  ).slice(0, 8);

  const hitMap = new Map<string, SearchHit>();
  for (const wq of webQueries) {
    const hits = await fetchSearchEngineHits(wq, 'Instagram Reels');
    for (const h of hits) {
      if (!hitMap.has(h.url)) hitMap.set(h.url, h);
    }
    if (hitMap.size >= 25) break;
  }

  const hitList = Array.from(hitMap.values()).slice(0, 20);
  const candidates: RawCandidate[] = [];

  for (let i = 0; i < hitList.length; i += 4) {
    const batch = hitList.slice(i, i + 4);
    const enriched = await Promise.all(
      batch.map(async (hit): Promise<RawCandidate | null> => {
        const shortcode = extractInstagramShortcode(hit.url);
        if (!shortcode) return null;

        let views = parseViewCountFromText(`${hit.title} ${hit.snippet}`);
        let likes = 0;
        let title = hit.title;
        let description = hit.snippet;
        let caption = `${hit.title} ${hit.snippet}`.trim();
        let authorHandle = '@creator';
        let channelName = '';
        let publishedAt = parseDateFromSnippet(`${hit.title} ${hit.snippet}`) || '';
        let thumbnailUrl: string | undefined;

        const titleHandle = hit.title.match(/@([A-Za-z0-9._-]+)/)?.[1];
        if (titleHandle) {
          authorHandle = `@${titleHandle}`;
          channelName = titleHandle;
        }

        try {
          const embedResp = await fetch(
            `https://www.instagram.com/reel/${shortcode}/embed/captioned/`,
            {
              headers: {
                'User-Agent': BROWSER_UA,
                Accept: 'text/html,application/xhtml+xml',
              },
              signal: AbortSignal.timeout(7500),
            }
          );
          if (embedResp.ok) {
            const embedHtml = await embedResp.text();
            const parsed = parseInstagramEmbedDetails(embedHtml);
            if (parsed.views > views) views = parsed.views;
            if (parsed.likes > likes) likes = parsed.likes;
            if (parsed.caption) {
              caption = parsed.caption;
              description = parsed.caption;
            }
            if (parsed.authorHandle !== '@creator') {
              authorHandle = parsed.authorHandle;
              channelName = parsed.authorHandle.replace(/^@/, '');
            }
            if (parsed.publishedAt) publishedAt = parsed.publishedAt;
            if (parsed.thumbnailUrl) thumbnailUrl = parsed.thumbnailUrl;
          }
        } catch {
          // Keep snippet metadata
        }

        const hashtags = sanitizeHashtagList(
          caption.match(/#[A-Za-z][A-Za-z0-9_]{1,40}/g) || []
        );
        const digest = crypto
          .createHash('sha256')
          .update(hit.url)
          .digest('hex')
          .slice(0, 16);

        return {
          id: `ig_web_${digest}`,
          campaignId: params.campaignId,
          platform: 'Instagram Reels',
          authorHandle,
          channelName,
          videoUrl: hit.url,
          thumbnailUrl,
          title,
          description,
          tags: hashtags,
          caption: caption.slice(0, 600),
          hashtags,
          publishedAt,
          views,
          likes,
          comments: 0,
        };
      })
    );

    for (const item of enriched) {
      if (item) candidates.push(item);
    }
  }

  return candidates;
}

function parseCompactYouTubeViews(rawText: string): number {
  const clean = decodeHtmlAndEscapes(rawText || '').toLowerCase().replace(/,/g, '').trim();
  const match = clean.match(/(\d+(?:\.\d+)?)\s*([kmb])?/);
  if (!match) return 0;
  const num = Number(match[1]);
  if (!Number.isFinite(num)) return 0;
  const suffix = match[2];
  if (suffix === 'b') return Math.round(num * 1_000_000_000);
  if (suffix === 'm') return Math.round(num * 1_000_000);
  if (suffix === 'k') return Math.round(num * 1_000);
  return Math.round(num);
}

function parseRelativeYouTubeTime(rawText: string): string {
  const clean = decodeHtmlAndEscapes(rawText || '').toLowerCase().trim();
  const now = Date.now();
  const m = clean.match(/(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago/);
  if (!m) return new Date(now).toISOString();
  const val = Number(m[1]) || 0;
  const unit = m[2];
  const multMs: Record<string, number> = {
    second: 1000,
    minute: 60_000,
    hour: 3_600_000,
    day: 86_400_000,
    week: 7 * 86_400_000,
    month: 30 * 86_400_000,
    year: 365 * 86_400_000,
  };
  return new Date(now - val * (multMs[unit] || 86_400_000)).toISOString();
}

export type YouTubeWebFallbackRunnerFn = (params: {
  campaignId: string;
  queries: string[];
  publishedAfter?: string;
  directYouTubeUrls?: string[];
}) => Promise<RawCandidate[]>;

function collectYouTubeInitialRenderers(
  node: unknown,
  campaignId: string,
  out: RawCandidate[],
  seenIds: Set<string>
): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) {
      collectYouTubeInitialRenderers(item, campaignId, out, seenIds);
    }
    return;
  }
  const obj = node as Record<string, unknown>;
  const videoRenderer = obj.videoRenderer as Record<string, unknown> | undefined;
  if (videoRenderer && typeof videoRenderer.videoId === 'string') {
    const vid = videoRenderer.videoId.trim();
    if (vid && !seenIds.has(vid)) {
      seenIds.add(vid);
      const titleRuns = (videoRenderer.title as { runs?: Array<{ text?: string }> } | undefined)?.runs;
      const title = decodeHtmlAndEscapes(
        (titleRuns || []).map((r) => r.text || '').join('') ||
          String((videoRenderer.title as { simpleText?: string } | undefined)?.simpleText || '')
      ).trim();
      const ownerRuns = (
        (videoRenderer.ownerText || videoRenderer.shortBylineText) as
          | { runs?: Array<{ text?: string }> }
          | undefined
      )?.runs;
      const channelName = decodeHtmlAndEscapes(
        (ownerRuns || []).map((r) => r.text || '').join('') || 'creator'
      ).trim();
      const viewText =
        String((videoRenderer.viewCountText as { simpleText?: string } | undefined)?.simpleText || '') ||
        ((videoRenderer.viewCountText as { runs?: Array<{ text?: string }> } | undefined)?.runs || [])
          .map((r) => r.text || '')
          .join('');
      const views = parseCompactYouTubeViews(viewText);
      const publishedText = String(
        (videoRenderer.publishedTimeText as { simpleText?: string } | undefined)?.simpleText || ''
      );
      const publishedAt = parseRelativeYouTubeTime(publishedText);
      const thumbs = (videoRenderer.thumbnail as { thumbnails?: Array<{ url?: string }> } | undefined)
        ?.thumbnails;
      const thumbnailUrl = thumbs?.[thumbs.length - 1]?.url;
      const hashtags = sanitizeHashtagList(
        title.match(/#[A-Za-z][A-Za-z0-9_]{1,40}/g) || []
      );
      out.push({
        id: `yt_${vid}`,
        campaignId,
        platform: 'YouTube Shorts',
        authorHandle: `@${channelName.replace(/\s+/g, '') || 'creator'}`,
        channelName,
        videoUrl: `https://www.youtube.com/shorts/${vid}`,
        ...(thumbnailUrl ? { thumbnailUrl } : {}),
        title,
        description: title,
        tags: hashtags,
        caption: title.slice(0, 600),
        hashtags,
        publishedAt,
        views,
        likes: 0,
        comments: 0,
      });
    }
  }
  const shortsLockup = obj.shortsLockupViewModel as Record<string, unknown> | undefined;
  if (shortsLockup) {
    const onTap = shortsLockup.onTap as Record<string, unknown> | undefined;
    const innertube = onTap?.innertubeCommand as Record<string, unknown> | undefined;
    const reelWatch = innertube?.reelWatchEndpoint as Record<string, unknown> | undefined;
    const vid = typeof reelWatch?.videoId === 'string' ? reelWatch.videoId.trim() : '';
    if (vid && !seenIds.has(vid)) {
      seenIds.add(vid);
      const overlay = shortsLockup.overlayMetadata as Record<string, unknown> | undefined;
      const title = decodeHtmlAndEscapes(
        String((overlay?.primaryText as { content?: string } | undefined)?.content || '')
      ).trim();
      const viewText = String(
        (overlay?.secondaryText as { content?: string } | undefined)?.content || ''
      );
      const views = parseCompactYouTubeViews(viewText);
      const hashtags = sanitizeHashtagList(
        title.match(/#[A-Za-z][A-Za-z0-9_]{1,40}/g) || []
      );
      out.push({
        id: `yt_${vid}`,
        campaignId,
        platform: 'YouTube Shorts',
        authorHandle: '@creator',
        channelName: 'creator',
        videoUrl: `https://www.youtube.com/shorts/${vid}`,
        title,
        description: title,
        tags: hashtags,
        caption: title.slice(0, 600),
        hashtags,
        publishedAt: new Date().toISOString(),
        views,
        likes: 0,
        comments: 0,
      });
    }
  }
  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      collectYouTubeInitialRenderers(val, campaignId, out, seenIds);
    }
  }
}

async function discoverYouTubePublicSearchFallback(params: {
  campaignId: string;
  queries: string[];
  publishedAfter?: string;
  directYouTubeUrls?: string[];
}): Promise<RawCandidate[]> {
  const out: RawCandidate[] = [];
  const seenIds = new Set<string>();
  const queryList = params.queries.map((q) => q.trim()).filter(Boolean).slice(0, 3);

  for (const q of queryList) {
    if (out.length >= 45) break;
    try {
      const searchUrl = new URL('https://www.youtube.com/results');
      searchUrl.searchParams.set('search_query', `${q} #shorts`);
      searchUrl.searchParams.set('sp', 'CAMSAhAB');
      const resp = await fetch(searchUrl.toString(), {
        headers: {
          'User-Agent': BROWSER_UA,
          'Accept-Language': 'en-US,en;q=0.9',
        },
        signal: AbortSignal.timeout(6000),
      });
      if (!resp.ok) continue;
      const html = await resp.text();
      const match = html.match(/var\s+ytInitialData\s*=\s*(\{[\s\S]*?\});\s*(?:<\/script>|var\s)/);
      if (match?.[1]) {
        const parsed = JSON.parse(match[1]) as unknown;
        collectYouTubeInitialRenderers(parsed, params.campaignId, out, seenIds);
      }
    } catch {
      // Ignore network/parse errors on public fallback
    }
  }

  return out.slice(0, 45);
}

async function discoverYouTubeShorts(params: {
  campaignId: string;
  queries: string[];
  youtubeApiKey?: string;
  publishedAfter?: string;
  directYouTubeUrls?: string[];
  apifyToken?: string;
  apifyRunner?: ApifyRunnerFn;
  ytWebFallbackRunner?: YouTubeWebFallbackRunnerFn;
}): Promise<{
  candidates: RawCandidate[];
  status: PlatformStats['status'];
  discoverySource: PlatformStats['discoverySource'];
  fallbackReason?: string;
  errorMessage?: string;
}> {
  const apiKey = params.youtubeApiKey || process.env.YOUTUBE_API_KEY;

  let formattedPublishedAfter: string | undefined;
  if (params.publishedAfter) {
    const parsedDate = new Date(params.publishedAfter);
    if (!Number.isNaN(parsedDate.getTime())) {
      formattedPublishedAfter = `${parsedDate.toISOString().slice(0, 10)}T00:00:00Z`;
    }
  }

  const queryList = params.queries.map((q) => q.trim()).filter(Boolean).slice(0, 3);
  const directYtIds = (params.directYouTubeUrls || [])
    .map((url) => extractYouTubeVideoId(url))
    .filter((id): id is string => Boolean(id));

  if (queryList.length === 0 && directYtIds.length === 0) {
    return {
      candidates: [],
      status: 'done',
      discoverySource: apiKey ? 'youtube_api' : params.apifyToken ? 'apify' : 'web_fallback',
    };
  }

  if (apiKey) {
    const videoIds = new Set<string>(directYtIds);
    let lastError: string | undefined;

    for (const q of queryList) {
      if (videoIds.size >= 45) break;
      try {
        const searchUrl = new URL('https://www.googleapis.com/youtube/v3/search');
        searchUrl.searchParams.set('part', 'snippet');
        searchUrl.searchParams.set('q', q);
        searchUrl.searchParams.set('type', 'video');
        searchUrl.searchParams.set('videoDuration', 'short');
        searchUrl.searchParams.set('order', 'viewCount');
        searchUrl.searchParams.set('maxResults', '45');
        if (formattedPublishedAfter) {
          searchUrl.searchParams.set('publishedAfter', formattedPublishedAfter);
        }
        searchUrl.searchParams.set('key', apiKey);

        const resp = await fetch(searchUrl.toString(), {
          signal: AbortSignal.timeout(15000),
        });
        if (!resp.ok) {
          const errJson = (await resp.json().catch(() => ({}))) as {
            error?: { message?: string };
          };
          lastError = errJson.error?.message || `YouTube API HTTP ${resp.status}`;
          continue;
        }
        const data = (await resp.json()) as {
          items?: { id?: { videoId?: string } }[];
        };
        for (const item of data.items || []) {
          if (item.id?.videoId) videoIds.add(item.id.videoId);
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'YouTube search error';
      }
    }

    if (videoIds.size > 0) {
      try {
        const ids = Array.from(videoIds).slice(0, 50);
        const videosUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
        videosUrl.searchParams.set('part', 'snippet,statistics,contentDetails');
        videosUrl.searchParams.set('id', ids.join(','));
        videosUrl.searchParams.set('key', apiKey);

        const vResp = await fetch(videosUrl.toString(), {
          signal: AbortSignal.timeout(15000),
        });
        if (vResp.ok) {
          const vData = (await vResp.json()) as {
            items?: {
              id: string;
              snippet?: {
                title?: string;
                description?: string;
                channelTitle?: string;
                publishedAt?: string;
                tags?: string[];
                thumbnails?: {
                  high?: { url?: string };
                  medium?: { url?: string };
                  default?: { url?: string };
                };
              };
              statistics?: {
                viewCount?: string;
                likeCount?: string;
                commentCount?: string;
              };
            }[];
          };

          const candidates: RawCandidate[] = (vData.items || []).map((item) => {
            const title = decodeHtmlAndEscapes(item.snippet?.title || '').trim();
            const description = decodeHtmlAndEscapes(
              item.snippet?.description || ''
            ).trim();
            const channelName = decodeHtmlAndEscapes(
              item.snippet?.channelTitle || ''
            ).trim();
            const rawTags = (item.snippet?.tags || [])
              .map((t) => decodeHtmlAndEscapes(String(t)).trim())
              .filter(Boolean);
            const caption = `${title} ${description}`.trim();
            const snippetTags = rawTags
              .map((t) => `#${t.replace(/^#+/, '').replace(/\s+/g, '')}`)
              .filter((t) => /^#[A-Za-z][A-Za-z0-9_]{1,40}$/.test(t));
            const hashtags = sanitizeHashtagList([
              ...(caption.match(/#[A-Za-z][A-Za-z0-9_]{1,40}/g) || []),
              ...snippetTags,
            ]);

            return {
              id: `yt_${item.id}`,
              campaignId: params.campaignId,
              platform: 'YouTube Shorts',
              authorHandle: `@${(channelName || 'creator').replace(/\s+/g, '')}`,
              channelName,
              videoUrl: `https://www.youtube.com/shorts/${item.id}`,
              thumbnailUrl:
                item.snippet?.thumbnails?.high?.url ||
                item.snippet?.thumbnails?.medium?.url ||
                item.snippet?.thumbnails?.default?.url,
              title,
              description,
              tags: rawTags,
              caption: caption.slice(0, 600),
              hashtags,
              publishedAt: item.snippet?.publishedAt || '',
              views: parseInt(item.statistics?.viewCount || '0', 10) || 0,
              likes: parseInt(item.statistics?.likeCount || '0', 10) || 0,
              comments: parseInt(item.statistics?.commentCount || '0', 10) || 0,
            };
          });

          return { candidates, status: 'done', discoverySource: 'youtube_api' };
        }
        lastError = `YouTube videos detail error HTTP ${vResp.status}`;
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'YouTube detail error';
      }
    }

    if (lastError && !params.apifyToken && !params.ytWebFallbackRunner) {
      return {
        candidates: [],
        status: 'blocked',
        discoverySource: 'youtube_api',
        errorMessage: lastError,
      };
    }
  }

  // Fallback 1: Batched Apify YouTube scraper when YOUTUBE_API_KEY is unset
  if (params.apifyToken) {
    const runApify = params.apifyRunner || runApifyActorAsyncWithPolling;
    try {
      const apifyRes = await runApify({
        actorId: 'streamers~youtube-scraper',
        token: params.apifyToken,
        datasetLimit: 45,
        maxWaitMs: 50_000,
        input: {
          searchQueries: queryList,
          maxResults: 45,
          maxResultsShorts: 45,
          maxResultStreams: 0,
          sortingOrder: 'views',
          ...(formattedPublishedAfter ? { publishedAfter: formattedPublishedAfter } : {}),
          ...(params.directYouTubeUrls?.length
            ? { startUrls: params.directYouTubeUrls.map((url) => ({ url })) }
            : {}),
        },
      });

      const mapped: RawCandidate[] = [];
      const seenYtKeys = new Set<string>();
      for (const item of apifyRes.items || []) {
        const rawUrl = String(item.url || item.videoUrl || '').trim();
        const vid =
          (typeof item.id === 'string' && /^[a-zA-Z0-9_-]{8,15}$/.test(item.id)
            ? item.id
            : extractYouTubeVideoId(rawUrl)) || '';
        const candidateUrl = rawUrl || (vid ? `https://www.youtube.com/shorts/${vid}` : '');
        if (!isValidVideoPostUrl(candidateUrl, 'YouTube Shorts')) continue;
        const dedupeKey = normalizeCandidateDedupeKey(candidateUrl, 'YouTube Shorts');
        if (!dedupeKey || seenYtKeys.has(dedupeKey)) continue;
        seenYtKeys.add(dedupeKey);

        const title = decodeHtmlAndEscapes(String(item.title || '')).trim();
        const desc = decodeHtmlAndEscapes(String(item.text || item.description || '')).trim();
        const caption = `${title} ${desc}`.trim();
        const channelName = decodeHtmlAndEscapes(
          String(item.channelName || item.channelUsername || item.author || 'creator')
        ).trim();
        const authorHandle = `@${channelName.replace(/^@+/, '').replace(/\s+/g, '') || 'creator'}`;
        const views = Math.max(0, Number(item.viewCount ?? item.views ?? 0) || 0);
        const likes = Math.max(0, Number(item.likes ?? item.likeCount ?? 0) || 0);
        const comments = Math.max(0, Number(item.commentsCount ?? item.commentCount ?? 0) || 0);
        const publishedAt = parsePublishedAt(item.date ?? item.publishedAt ?? item.uploadDate);
        const hashtags = sanitizeHashtagList(
          caption.match(/#[A-Za-z][A-Za-z0-9_]{1,40}/g) || []
        );

        mapped.push({
          id: `yt_${vid || crypto.createHash('sha256').update(candidateUrl).digest('hex').slice(0, 12)}`,
          campaignId: params.campaignId,
          platform: 'YouTube Shorts',
          authorHandle,
          channelName,
          videoUrl: candidateUrl,
          thumbnailUrl: typeof item.thumbnailUrl === 'string' ? item.thumbnailUrl : undefined,
          title,
          description: desc,
          tags: hashtags,
          caption: caption.slice(0, 600),
          hashtags,
          publishedAt,
          views,
          likes,
          comments,
        });
      }

      if (mapped.length > 0) {
        return {
          candidates: mapped,
          status: 'done',
          discoverySource: 'apify',
          fallbackReason: 'YOUTUBE_API_KEY unset - used Apify YouTube scraper',
        };
      }
    } catch {
      // Fall through to public search fallback below
    }
  }

  // Fallback 2: Public YouTube search fallback (skipped only when a test injects apifyRunner without ytWebFallbackRunner)
  if (!params.apifyRunner || params.ytWebFallbackRunner) {
    const publicCandidates = await (
      params.ytWebFallbackRunner || discoverYouTubePublicSearchFallback
    )({
      campaignId: params.campaignId,
      queries: queryList,
      publishedAfter: formattedPublishedAfter,
      directYouTubeUrls: params.directYouTubeUrls,
    }).catch(() => [] as RawCandidate[]);

    return {
      candidates: publicCandidates,
      status: 'done',
      discoverySource: 'web_fallback',
      fallbackReason: 'YouTube public search fallback active',
    };
  }

  return {
    candidates: [],
    status: 'done',
    discoverySource: 'web_fallback',
    fallbackReason: 'YOUTUBE_API_KEY not configured',
  };
}

async function runApifyActorAsyncWithPolling(params: {
  actorId: string;
  token: string;
  input: Record<string, unknown>;
  maxWaitMs?: number;
  datasetLimit?: number;
}): Promise<{
  items: Record<string, unknown>[];
  errorMessage?: string;
  quotaExceeded?: boolean;
}> {
  const actorId = normalizeApifyActorId(params.actorId);
  const maxWaitMs = params.maxWaitMs ?? 55_000;
  const datasetLimit = Math.max(12, Math.min(80, params.datasetLimit ?? 35));
  const startedAt = Date.now();

  const startResp = await fetch(
    `https://api.apify.com/v2/acts/${encodeURIComponent(
      actorId
    )}/runs?token=${encodeURIComponent(params.token)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params.input),
      signal: AbortSignal.timeout(60_000),
    }
  );

  if (!startResp.ok) {
    const errBody = await startResp.text().catch(() => '');
    let message = `Apify ${actorId} HTTP ${startResp.status}`;
    try {
      const parsed = JSON.parse(errBody) as { error?: { message?: string } };
      if (parsed.error?.message) message = parsed.error.message;
    } catch {
      if (errBody) message = errBody.slice(0, 180);
    }
    return {
      items: [],
      errorMessage: sanitizeProviderError(message),
      quotaExceeded:
        startResp.status === 402 || isApifyQuotaOrBillingError(message),
    };
  }

  const startJson = (await startResp.json()) as {
    data?: {
      id?: string;
      defaultDatasetId?: string;
      status?: string;
      statusMessage?: string;
    };
  };

  const runId = startJson.data?.id;
  let datasetId = startJson.data?.defaultDatasetId;
  let status = startJson.data?.status || 'RUNNING';
  let statusMessage = startJson.data?.statusMessage;

  if (!runId || !datasetId) {
    return {
      items: [],
      errorMessage: `Apify actor ${actorId} did not return a run or dataset ID.`,
    };
  }

  while (
    (status === 'READY' || status === 'RUNNING') &&
    Date.now() - startedAt < maxWaitMs
  ) {
    await sleep(3000);
    const pollResp = await fetch(
      `https://api.apify.com/v2/actor-runs/${encodeURIComponent(
        runId
      )}?token=${encodeURIComponent(params.token)}`,
      { signal: AbortSignal.timeout(60_000) }
    );
    if (!pollResp.ok) break;
    const pollJson = (await pollResp.json()) as {
      data?: {
        defaultDatasetId?: string;
        status?: string;
        statusMessage?: string;
      };
    };
    if (pollJson.data?.defaultDatasetId)
      datasetId = pollJson.data.defaultDatasetId;
    status = pollJson.data?.status || status;
    statusMessage = pollJson.data?.statusMessage || statusMessage;
  }

  const itemsResp = await fetch(
    `https://api.apify.com/v2/datasets/${encodeURIComponent(
      datasetId
    )}/items?token=${encodeURIComponent(params.token)}&limit=${datasetLimit}&clean=true`,
    { signal: AbortSignal.timeout(60_000) }
  );

  if (!itemsResp.ok) {
    return {
      items: [],
      errorMessage: sanitizeProviderError(
        statusMessage || `Apify dataset fetch failed (HTTP ${itemsResp.status})`
      ),
      quotaExceeded: isApifyQuotaOrBillingError(statusMessage),
    };
  }

  const items = (await itemsResp.json()) as Record<string, unknown>[];
  if (!Array.isArray(items) || items.length === 0) {
    if (status === 'FAILED' || status === 'ABORTED' || status === 'TIMED-OUT') {
      return {
        items: [],
        errorMessage: sanitizeProviderError(
          statusMessage || `Apify actor ${actorId} ${status.toLowerCase()}`
        ),
        quotaExceeded: isApifyQuotaOrBillingError(statusMessage),
      };
    }
    if (status === 'RUNNING' || status === 'READY') {
      return {
        items: [],
        errorMessage: `Apify actor ${actorId} timed out`,
      };
    }
  }

  return { items: Array.isArray(items) ? items : [] };
}

const DISCOVERY_NOISY_STOPWORDS = new Set([
  'university',
  'enrollment',
  'enroll',
  'link',
  'bio',
  'campaign',
  'viral',
  'clipping',
  'clips',
  'clip',
  'shorts',
  'reels',
  'reel',
  'bounty',
  'rewards',
  'contentrewards',
  'official',
  'video',
  'videos',
  'foryou',
  'fyp',
  'trend',
  'trending',
]);

const BIO_URL_PHRASE_REGEX =
  /\b(?:enroll(?:ment)?\s+link|in\s+(?:their\s+)?bio|link\s+in\s+(?:the\s+)?bio|bio\s+link|university[\s-]enroll|click\s+(?:the\s+)?link|website\s+in\s+bio|profile\s+link|check\s+bio|link\s+below|apply\s+link|registration\s+link|course\s+link)\b/i;

function stripEmojis(raw: string): string {
  return decodeHtmlAndEscapes(raw || '')
    .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface PriorityDiscoveryQueries {
  cleanSearchQueries: string[];
  cleanHashtags: string[];
  validHandles: string[];
  topicFingerprint: string;
  hashtagSlugs: string[];
  handleSlugs: string[];
  creatorNames: string[];
  creatorNameSlugs: string[];
  primaryHashtags: string[];
  entityHashtagSlugs: string[];
  fallbackKeywords: string[];
  fallbackKeywordSlugs: string[];
  excludedNoiseTerms: string[];
  orderedSearchQueries: string[];
  igHashtagSlugs: string[];
  igSearchTerms: string[];
  hashtagQueries: string[];
  captionPhraseQueries: string[];
  clipperHandleQueries: string[];
  secondPassPhrases: string[];
  tiktokSearchQueries: string[];
  tiktokHashtags: string[];
  tiktokProfiles: string[];
  primaryTags: string[];
  creatorInstagramHandle?: string;
}

export function buildPriorityDiscoveryQueries(params: {
  rules?: CampaignRules;
  searchQueries?: string[];
  strictMatchTerms?: string[];
  searchStrategy?: CampaignSearchStrategy;
  campaignContext?: { title?: string; summary?: string };
  promotedEntities?: string[];
  entitySearchTerms?: string[];
  entityHashtags?: string[];
  broadCategories?: string[];
}): PriorityDiscoveryQueries {
  const hashtagSlugs: string[] = [];
  const handleSlugs: string[] = [];
  const creatorNames: string[] = [];
  const creatorNameSlugs: string[] = [];

  const seenHashtagSlugs = new Set<string>();
  const seenHandleSlugs = new Set<string>();
  const seenCreatorNames = new Set<string>();

  const rawTitleStr = stripEmojis(params.campaignContext?.title || '');
  const cleanedContextTitle = stripAgencyNoiseFromTitle(rawTitleStr);
  const rawSuffixedTitleSet = new Set<string>();
  if (
    rawTitleStr &&
    hasStripWorthyTitleSuffix(rawTitleStr) &&
    cleanedContextTitle &&
    cleanedContextTitle.toLowerCase() !== rawTitleStr.toLowerCase()
  ) {
    rawSuffixedTitleSet.add(rawTitleStr.toLowerCase());
    rawSuffixedTitleSet.add(rawTitleStr.toLowerCase().replace(/[^a-z0-9]/g, ''));
  }

  const normalizeSuffixTerm = (raw: string): string => {
    const clean = stripEmojis(raw);
    if (!clean) return '';
    if (
      rawSuffixedTitleSet.has(clean.toLowerCase()) ||
      hasStripWorthyTitleSuffix(clean)
    ) {
      const stripped = stripAgencyNoiseFromTitle(clean);
      return stripped || clean;
    }
    return clean;
  };

  const promotedEntities = (params.promotedEntities || [])
    .map(normalizeSuffixTerm)
    .filter((e) => e.length >= 2 && !rawSuffixedTitleSet.has(e.toLowerCase()));
  const entitySearchTerms = Array.from(
    new Set(
      (params.entitySearchTerms || [])
        .map(normalizeSuffixTerm)
        .filter((e) => e.length >= 2 && !rawSuffixedTitleSet.has(e.toLowerCase()))
    )
  );
  const entityHashtags = Array.from(
    new Set(
      (params.entityHashtags || [])
        .map((h) => stripEmojis(h).toLowerCase().replace(/[^a-z0-9]/g, ''))
        .filter((s) => s.length >= 3 && !rawSuffixedTitleSet.has(s))
    )
  );

  const promotedSlugs = Array.from(
    new Set([
      ...promotedEntities
        .map((e) => e.toLowerCase().replace(/[^a-z0-9]/g, ''))
        .filter((s) => s.length >= 3),
      ...entitySearchTerms
        .map((e) => e.toLowerCase().replace(/[^a-z0-9]/g, ''))
        .filter((s) => s.length >= 3),
      ...entityHashtags,
    ])
  );

  const broadCategories = (params.broadCategories || [])
    .map((c) => stripEmojis(c).replace(/^[#@]+/, '').trim())
    .filter((c) => c.length >= 2);
  const broadCategorySlugs = Array.from(
    new Set(
      broadCategories
        .map((c) => c.toLowerCase().replace(/[^a-z0-9]/g, ''))
        .filter((s) => s.length >= 3 && !promotedSlugs.some((p) => p.includes(s)))
    )
  );
  const broadCategorySlugSet = new Set(broadCategorySlugs);

  const isStandaloneBroadCategory = (raw: string): boolean => {
    if (promotedSlugs.length === 0 || broadCategorySlugSet.size === 0) return false;
    const compact = stripEmojis(raw).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!compact) return false;
    if (promotedSlugs.some((ps) => compact.includes(ps))) return false;
    if (broadCategorySlugSet.has(compact)) return true;
    if (
      broadCategorySlugs.some(
        (cat) => compact.startsWith(cat) && compact.length <= cat.length + 8
      )
    ) {
      return true;
    }
    const tokens = stripEmojis(raw)
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2);
    return (
      tokens.length > 0 &&
      tokens.every(
        (t) => broadCategorySlugSet.has(t) || DISCOVERY_NOISY_STOPWORDS.has(t)
      )
    );
  };

  const dynamicStopwords = new Set<string>([
    ...DISCOVERY_NOISY_STOPWORDS,
    ...broadCategorySlugs,
  ]);
  const protectedSignals = new Set<string>([
    ...promotedSlugs,
    ...(params.rules?.mandatoryHashtags || [])
      .filter((t) => !isStandaloneBroadCategory(t))
      .map((t) => t.toLowerCase().replace(/[^a-z0-9]/g, '')),
    ...(params.rules?.requiredHandles || []).map((h) =>
      h.toLowerCase().replace(/[^a-z0-9]/g, '')
    ),
    ...(params.searchStrategy?.primaryHashtags || [])
      .filter((t) => !isStandaloneBroadCategory(t))
      .map((t) => t.toLowerCase().replace(/[^a-z0-9]/g, '')),
  ]);

  const excludedNoiseTerms: string[] = [];
  const seenNoise = new Set<string>();
  for (const rawNoise of [
    ...(params.searchStrategy?.excludedNoiseTerms || []),
    ...broadCategorySlugs,
    ...Array.from(DISCOVERY_NOISY_STOPWORDS),
  ]) {
    const cleanNoise = stripEmojis(rawNoise)
      .toLowerCase()
      .replace(/^[#@]+/, '');
    if (!cleanNoise || cleanNoise.length < 2) continue;
    const compact = cleanNoise.replace(/[^a-z0-9]/g, '');
    if (compact && protectedSignals.has(compact)) continue;
    dynamicStopwords.add(cleanNoise);
    if (compact && compact.length >= 2) dynamicStopwords.add(compact);
    if (!seenNoise.has(cleanNoise)) {
      seenNoise.add(cleanNoise);
      excludedNoiseTerms.push(cleanNoise);
    }
  }

  const isNoisyToken = (token: string): boolean => {
    const clean = stripEmojis(token).toLowerCase();
    if (!clean || clean.length < 2) return true;
    if (isStandaloneBroadCategory(clean)) return true;
    if (BIO_URL_PHRASE_REGEX.test(clean)) return true;
    if (
      clean.includes('university') ||
      clean.includes('enrollment') ||
      clean.includes('university-enroll')
    ) {
      return true;
    }
    const bare = clean.replace(/^[#@]+/, '').trim();
    const compact = clean.replace(/[^a-z0-9]/g, '');
    if (
      (dynamicStopwords.has(clean) ||
        dynamicStopwords.has(bare) ||
        dynamicStopwords.has(compact)) &&
      !protectedSignals.has(compact)
    ) {
      return true;
    }
    if (isGenericBroadHashtag(clean)) return true;
    return false;
  };

  const addHashtag = (rawTag: string) => {
    const stripped = stripEmojis(rawTag);
    if (!stripped || isNoisyToken(stripped)) return;
    const slug = stripped.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (
      slug.length < 3 ||
      (dynamicStopwords.has(slug) && !protectedSignals.has(slug))
    ) {
      return;
    }
    if (!seenHashtagSlugs.has(slug)) {
      seenHashtagSlugs.add(slug);
      hashtagSlugs.push(slug);
    }
  };

  const addHandle = (rawHandle: string) => {
    const stripped = stripEmojis(rawHandle);
    if (!stripped || isNoisyToken(stripped)) return;
    const slug = stripped
      .toLowerCase()
      .replace(/[^a-z0-9._]/g, '')
      .replace(/^[._]+|[._]+$/g, '');
    const cleanSlug = slug.replace(/[^a-z0-9]/g, '');
    if (
      cleanSlug.length < 2 ||
      (dynamicStopwords.has(cleanSlug) && !protectedSignals.has(cleanSlug))
    ) {
      return;
    }
    if (!seenHandleSlugs.has(slug)) {
      seenHandleSlugs.add(slug);
      handleSlugs.push(slug);
    }
  };

  const addCreatorName = (rawName: string) => {
    const trimmed = stripEmojis(rawName);
    if (!trimmed || isNoisyToken(trimmed)) return;
    const lower = trimmed.toLowerCase();
    if (
      lower.includes('university') ||
      lower.includes('enroll') ||
      lower.includes('link') ||
      lower.includes('bio') ||
      lower.includes('campaign') ||
      lower.includes('clipping') ||
      lower.includes('viral')
    ) {
      return;
    }
    const slug = lower.replace(/[^a-z0-9]/g, '');
    if (slug.length < 3 || (dynamicStopwords.has(slug) && !protectedSignals.has(slug))) return;
    if (!seenCreatorNames.has(lower)) {
      seenCreatorNames.add(lower);
      creatorNames.push(trimmed);
      if (!creatorNameSlugs.includes(slug)) {
        creatorNameSlugs.push(slug);
      }
    }
  };

  // 0. Promoted product/creator/entity terms take highest priority when explicitly extracted
  for (const entity of [...entitySearchTerms, ...promotedEntities]) {
    addCreatorName(entity);
    if (entity.replace(/[^a-zA-Z0-9]/g, '').length <= 24) {
      addHashtag(entity);
    }
  }
  for (const tagSlug of entityHashtags) {
    addHashtag(tagSlug);
  }

  // 1. Exact Mandatory #Hashtags first (e.g. #CrawfordLegacyGroup -> crawfordlegacygroup)
  for (const tag of params.rules?.mandatoryHashtags || []) {
    addHashtag(tag);
  }
  for (const q of params.searchQueries || []) {
    if (q.trim().startsWith('#')) addHashtag(q);
  }
  for (const t of params.strictMatchTerms || []) {
    if (t.trim().startsWith('#')) addHashtag(t);
  }

  // 2. Exact Mandatory @Mentions second (e.g. @cashonlyjon -> cashonlyjon)
  for (const h of params.rules?.requiredHandles || []) {
    addHandle(h);
  }
  for (const q of params.searchQueries || []) {
    if (q.trim().startsWith('@')) addHandle(q);
  }
  for (const t of params.strictMatchTerms || []) {
    if (t.trim().startsWith('@')) addHandle(t);
  }
  for (const r of [
    ...(params.rules?.contentRules || []),
    ...(params.rules?.otherRequirements || []),
  ]) {
    const matches = r.text.match(/@[A-Za-z0-9][A-Za-z0-9._]{1,30}/g);
    if (matches) {
      for (const m of matches) addHandle(m);
    }
  }

  // 3. Exact Host / Creator / Special Names & Gemini fallbackKeywords third
  for (const kw of params.searchStrategy?.fallbackKeywords || []) {
    addCreatorName(normalizeSuffixTerm(kw));
  }
  for (const term of [
    ...(params.strictMatchTerms || []),
    ...(params.searchQueries || []),
  ]) {
    const clean = normalizeSuffixTerm(term).replace(/^[#@]+/, '').trim();
    if (
      clean.includes(' ') &&
      clean.split(/\s+/).length >= 2 &&
      clean.split(/\s+/).length <= 5 &&
      !rawSuffixedTitleSet.has(clean.toLowerCase())
    ) {
      addCreatorName(clean);
    }
  }

  const contextCorpus = `${cleanedContextTitle} ${stripEmojis(
    params.campaignContext?.summary || ''
  )}`;
  const properPairs =
    contextCorpus.match(/\b[A-Z][a-zA-Z0-9]+\s+[A-Z0-9][a-zA-Z0-9]*\b/g) || [];
  for (const pair of properPairs) {
    if (
      /^(?:Comedy Special|Standup Special|Netflix Special|App Clipping|Clipping Campaign|Podcast Clips)$/i.test(
        pair
      )
    ) {
      continue;
    }
    addCreatorName(pair);
  }

  // AI-generated primaryHashtags (clean [a-z0-9]+ slugs, max 3)
  const strategyPrimarySlugs: string[] = [];
  const seenStrategyPrimary = new Set<string>();
  for (const rawSlug of [
    ...entityHashtags,
    ...(params.searchStrategy?.primaryHashtags || []),
  ]) {
    const clean = stripEmojis(rawSlug);
    if (!clean || isNoisyToken(clean)) continue;
    const slug = clean.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (slug.length < 3 || (dynamicStopwords.has(slug) && !protectedSignals.has(slug))) continue;
    if (!seenStrategyPrimary.has(slug)) {
      seenStrategyPrimary.add(slug);
      strategyPrimarySlugs.push(slug);
      if (strategyPrimarySlugs.length >= 5) break;
    }
  }

  const primaryHashtags =
    strategyPrimarySlugs.length > 0
      ? strategyPrimarySlugs
      : Array.from(
          new Set([
            ...promotedSlugs,
            ...hashtagSlugs,
            ...handleSlugs
              .map((h) => h.replace(/[^a-z0-9]/g, ''))
              .filter((s) => s.length >= 3),
            ...creatorNameSlugs,
          ])
        )
          .filter(
            (s) =>
              s.length >= 3 &&
              (!dynamicStopwords.has(s) || protectedSignals.has(s)) &&
              !isStandaloneBroadCategory(s)
          )
          .slice(0, 3);

  // Explicit fallbackKeywords from AI strategy (or sanitized creatorNames)
  const strategyFallbackKeywords: string[] = [];
  const seenFallbackKw = new Set<string>();
  const strategyFallbackSlugs: string[] = [];
  const seenFallbackSlug = new Set<string>();
  for (const rawKw of params.searchStrategy?.fallbackKeywords || []) {
    const clean = stripEmojis(rawKw).replace(/^[#@]+/, '').trim();
    if (!clean || clean.length < 3 || isNoisyToken(clean)) continue;
    const lower = clean.toLowerCase();
    const slug = lower.replace(/[^a-z0-9]/g, '');
    if (slug.length < 3 || (dynamicStopwords.has(slug) && !protectedSignals.has(slug))) continue;
    if (!seenFallbackKw.has(lower)) {
      seenFallbackKw.add(lower);
      strategyFallbackKeywords.push(clean);
    }
    if (!seenFallbackSlug.has(slug)) {
      seenFallbackSlug.add(slug);
      strategyFallbackSlugs.push(slug);
    }
  }

  const fallbackKeywords =
    strategyFallbackKeywords.length > 0
      ? strategyFallbackKeywords.slice(0, 4)
      : creatorNames.slice(0, 4);
  const fallbackKeywordSlugs =
    strategyFallbackSlugs.length > 0
      ? strategyFallbackSlugs.slice(0, 4)
      : creatorNameSlugs.slice(0, 4);

  // Clean hashtag slugs without # or spaces: ["jokoy", "blueintheface", "jokoycomedy"]
  const igHashtagSlugs =
    strategyPrimarySlugs.length > 0
      ? strategyPrimarySlugs.slice(0, 5)
      : Array.from(
          new Set([
            ...entityHashtags,
            ...promotedSlugs,
            ...hashtagSlugs,
            ...handleSlugs
              .map((h) => h.replace(/[^a-z0-9]/g, ''))
              .filter((s) => s.length >= 3),
            ...creatorNameSlugs,
          ])
        )
          .filter(
            (s) =>
              s.length >= 3 &&
              (!dynamicStopwords.has(s) || protectedSignals.has(s)) &&
              !isStandaloneBroadCategory(s)
          )
          .slice(0, 5);

  const primaryKeywordSeed = entitySearchTerms[0] || promotedEntities[0];
  const compositePromotedCategoryQueries =
    primaryKeywordSeed && broadCategories.length > 0
      ? [`${primaryKeywordSeed} ${broadCategories[0]}`]
      : [];

  const igSearchTerms = Array.from(
    new Set(
      [
        ...entitySearchTerms,
        ...promotedEntities,
        ...fallbackKeywords,
        ...creatorNames,
      ]
        .map((t) => stripEmojis(t).replace(/^[#@]+/, '').trim())
        .filter(
          (t) =>
            t.length >= 3 &&
            !rawSuffixedTitleSet.has(t.toLowerCase()) &&
            !isNoisyToken(t) &&
            !isStandaloneBroadCategory(t)
        )
    )
  ).slice(0, 6);

  const hasPromotedOrEntities =
    entitySearchTerms.length > 0 || promotedEntities.length > 0;

  const orderedSearchQueries = hasPromotedOrEntities
    ? Array.from(
        new Set([
          ...entitySearchTerms,
          ...promotedEntities,
          ...primaryHashtags,
          ...compositePromotedCategoryQueries,
          ...fallbackKeywords,
          ...handleSlugs.map((s) => `@${s}`),
        ])
      )
        .filter(
          (q) =>
            !rawSuffixedTitleSet.has(q.toLowerCase()) &&
            !isStandaloneBroadCategory(q)
        )
        .slice(0, 6)
    : strategyPrimarySlugs.length > 0 || strategyFallbackKeywords.length > 0
    ? Array.from(
        new Set([
          ...primaryHashtags,
          ...fallbackKeywords,
          ...handleSlugs.map((s) => `@${s}`),
        ])
      ).slice(0, 5)
    : [
        ...hashtagSlugs.map((s) => `#${s}`),
        ...handleSlugs.map((s) => `@${s}`),
        ...creatorNames,
      ].slice(0, 5);

  const tiktokSearchQueries = hasPromotedOrEntities
    ? Array.from(
        new Set([
          ...entitySearchTerms,
          ...promotedEntities,
          ...primaryHashtags,
          ...compositePromotedCategoryQueries,
          ...fallbackKeywords,
        ])
      )
        .filter(
          (q) =>
            !rawSuffixedTitleSet.has(q.toLowerCase()) &&
            !isStandaloneBroadCategory(q)
        )
        .slice(0, 6)
    : strategyPrimarySlugs.length > 0 || strategyFallbackKeywords.length > 0
    ? Array.from(new Set([...primaryHashtags, ...fallbackKeywords])).slice(0, 5)
    : [
        ...hashtagSlugs.map((s) => `#${s}`),
        ...handleSlugs.map((s) => `@${s}`),
        ...creatorNames,
      ].slice(0, 5);

  const tiktokHashtags =
    strategyPrimarySlugs.length > 0
      ? strategyPrimarySlugs.slice(0, 5)
      : hashtagSlugs.length > 0
      ? hashtagSlugs.slice(0, 5)
      : promotedSlugs.slice(0, 5);

  const hashtagQueries = Array.from(
    new Set(
      [
        ...(params.searchStrategy?.hashtagQueries || []),
        ...entityHashtags,
        ...primaryHashtags,
        ...hashtagSlugs,
      ]
        .map((s) => stripEmojis(s).toLowerCase().replace(/[^a-z0-9]/g, ''))
        .filter(
          (s) =>
            s.length >= 3 &&
            !rawSuffixedTitleSet.has(s) &&
            (!dynamicStopwords.has(s) || protectedSignals.has(s)) &&
            !isStandaloneBroadCategory(s)
        )
    )
  ).slice(0, 5);

  const requiredCaptionPhrases = (params.rules?.requiredPhrases || [])
    .map((p) => cleanPhraseForCaption(stripEmojis(p.text)))
    .filter(
      (t) =>
        t.length >= 4 &&
        t.length <= 64 &&
        !rawSuffixedTitleSet.has(t.toLowerCase()) &&
        !isNoisyToken(t) &&
        !isStandaloneBroadCategory(t)
    );

  const captionPhraseQueries = Array.from(
    new Set(
      [
        ...(params.searchStrategy?.captionPhraseQueries || []),
        ...requiredCaptionPhrases,
        ...entitySearchTerms,
        ...promotedEntities,
        ...fallbackKeywords,
      ]
        .map((t) => stripEmojis(t).replace(/^[#@]+/, '').trim())
        .filter(
          (t) =>
            t.length >= 3 &&
            !rawSuffixedTitleSet.has(t.toLowerCase()) &&
            !isNoisyToken(t) &&
            !isStandaloneBroadCategory(t)
        )
    )
  ).slice(0, 6);

  const clipperHandleQueries = Array.from(
    new Set(
      [
        ...(params.searchStrategy?.clipperHandleQueries || []),
        ...entityHashtags.slice(0, 3),
        ...primaryHashtags.slice(0, 2),
        ...entitySearchTerms
          .slice(0, 3)
          .filter((t) => t.replace(/[^a-zA-Z0-9]/g, '').length <= 20),
        ...handleSlugs,
      ]
        .map((raw) =>
          stripEmojis(raw)
            .replace(/^@+/, '')
            .toLowerCase()
            .replace(/[^a-z0-9._]/g, '')
            .replace(/^[._]+|[._]+$/g, '')
        )
        .filter((h) => {
          const compact = h.replace(/[^a-z0-9]/g, '');
          return (
            compact.length >= 3 &&
            !rawSuffixedTitleSet.has(compact) &&
            (!dynamicStopwords.has(compact) || protectedSignals.has(compact)) &&
            !isStandaloneBroadCategory(h)
          );
        })
    )
  ).slice(0, 4);

  const secondPassPhrases = Array.from(
    new Set(
      [
        ...requiredCaptionPhrases,
        ...(params.searchStrategy?.captionPhraseQueries || []),
        ...fallbackKeywords,
        ...creatorNames,
        ...(params.strictMatchTerms || [])
          .map((t) => normalizeSuffixTerm(t).replace(/^[#@]+/, '').trim())
          .filter((t) => t.length >= 3),
      ]
        .map((t) => stripEmojis(t).trim())
        .filter(
          (t) =>
            t.length >= 3 &&
            !rawSuffixedTitleSet.has(t.toLowerCase()) &&
            !isNoisyToken(t) &&
            !isStandaloneBroadCategory(t)
        )
    )
  ).slice(0, 8);

  const primaryTags = Array.from(
    new Set([
      ...(params.searchStrategy?.primaryTags || []),
      ...entityHashtags,
      ...primaryHashtags,
      ...hashtagQueries,
    ])
  )
    .map((t: string) => t.replace(/^[#@]+/, '').trim())
    .filter(Boolean)
    .slice(0, 2);

  const creatorInstagramHandle =
    params.searchStrategy?.creatorInstagramHandle || handleSlugs[0] || '';

  const sanitizedStrategy = sanitizeCampaignSearchStrategy(
    {
      ...params.searchStrategy,
      primaryHashtags:
        params.searchStrategy?.primaryHashtags?.length
          ? params.searchStrategy.primaryHashtags
          : primaryHashtags,
      fallbackKeywords:
        params.searchStrategy?.fallbackKeywords?.length
          ? params.searchStrategy.fallbackKeywords
          : fallbackKeywords,
      captionPhraseQueries:
        params.searchStrategy?.captionPhraseQueries?.length
          ? params.searchStrategy.captionPhraseQueries
          : captionPhraseQueries,
      primaryTags:
        params.searchStrategy?.primaryTags?.length
          ? params.searchStrategy.primaryTags
          : primaryTags,
      creatorInstagramHandle: creatorInstagramHandle || undefined,
    },
    {
      campaignTitle: params.campaignContext?.title,
      summary: params.campaignContext?.summary,
      promotedEntities,
      entitySearchTerms:
        entitySearchTerms.length > 0
          ? entitySearchTerms
          : tiktokSearchQueries.filter((q) => !q.startsWith('#') && !q.startsWith('@')),
      entityHashtags:
        entityHashtags.length > 0 ? entityHashtags : tiktokHashtags,
      broadCategories,
      mandatoryHashtags: params.rules?.mandatoryHashtags,
      requiredHandles: [
        ...(params.rules?.requiredHandles || []),
        ...handleSlugs.map((s) => `@${s}`),
      ],
      excludedNoiseTerms,
    }
  );

  return {
    cleanSearchQueries: sanitizedStrategy.cleanSearchQueries || [],
    cleanHashtags: sanitizedStrategy.cleanHashtags || [],
    validHandles: sanitizedStrategy.validHandles || [],
    topicFingerprint: sanitizedStrategy.topicFingerprint || '',
    hashtagSlugs,
    handleSlugs,
    creatorNames,
    creatorNameSlugs,
    primaryHashtags,
    entityHashtagSlugs: entityHashtags,
    fallbackKeywords,
    fallbackKeywordSlugs,
    excludedNoiseTerms,
    orderedSearchQueries,
    igHashtagSlugs,
    igSearchTerms,
    hashtagQueries,
    captionPhraseQueries,
    clipperHandleQueries,
    secondPassPhrases,
    tiktokSearchQueries,
    tiktokHashtags,
    tiktokProfiles: handleSlugs.slice(0, 5),
    primaryTags,
    creatorInstagramHandle: creatorInstagramHandle || undefined,
  };
}

function parsePublishedAt(raw: unknown): string {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const ms = raw < 10_000_000_000 ? raw * 1000 : raw;
    return new Date(ms).toISOString();
  }
  if (typeof raw === 'string' && raw.trim()) {
    const str = raw.trim();
    if (/^\d{9,12}$/.test(str)) {
      return new Date(Number(str) * 1000).toISOString();
    }
    const parsed = Date.parse(str);
    if (Number.isFinite(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return new Date().toISOString();
}

export function normalizeCandidateDedupeKey(
  videoUrl: string,
  platform?: PlatformStats['platform'] | string
): string {
  const cleanUrl = (videoUrl || '').trim();
  if (!cleanUrl) return '';
  if (platform === 'Instagram Reels' || /instagram\.com/i.test(cleanUrl)) {
    const shortcode = extractInstagramShortcode(cleanUrl);
    if (shortcode) return `ig:${shortcode.toLowerCase()}`;
  }
  if (platform === 'TikTok' || /tiktok\.com/i.test(cleanUrl)) {
    const ttMatch = cleanUrl.match(/\/video\/(\d{6,24})/i);
    if (ttMatch?.[1]) return `tt:${ttMatch[1]}`;
  }
  if (platform === 'YouTube Shorts' || /youtu\.?be/i.test(cleanUrl)) {
    const ytId = extractYouTubeVideoId(cleanUrl);
    if (ytId) return `yt:${ytId}`;
  }
  return cleanUrl.replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();
}

function mapApifyItemsToCandidates(
  rawItems: Record<string, unknown>[],
  campaignId: string,
  platform: 'TikTok' | 'Instagram Reels'
): RawCandidate[] {
  const candidates: RawCandidate[] = [];
  const items: Record<string, unknown>[] = [];
  const seenKeys = new Set<string>();

  // Extract from both top-level items AND nested latestPosts / topPosts / posts / reels arrays
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    let foundNested = false;
    const parentUsername =
      typeof raw.username === 'string' && raw.username.trim()
        ? raw.username.trim()
        : typeof raw.ownerUsername === 'string' && raw.ownerUsername.trim()
        ? raw.ownerUsername.trim()
        : '';
    const parentFullName =
      typeof raw.fullName === 'string' && raw.fullName.trim()
        ? raw.fullName.trim()
        : typeof raw.ownerFullName === 'string' && raw.ownerFullName.trim()
        ? raw.ownerFullName.trim()
        : '';
    const parentBio =
      typeof raw.biography === 'string' && raw.biography.trim()
        ? raw.biography.trim()
        : typeof raw.bio === 'string' && raw.bio.trim()
        ? raw.bio.trim()
        : typeof raw.ownerBio === 'string' && raw.ownerBio.trim()
        ? raw.ownerBio.trim()
        : '';

    for (const nestedKey of ['latestPosts', 'topPosts', 'posts', 'reels']) {
      const nestedArray = raw[nestedKey];
      if (Array.isArray(nestedArray) && nestedArray.length > 0) {
        foundNested = true;
        for (const post of nestedArray) {
          if (post && typeof post === 'object') {
            const p = post as Record<string, unknown>;
            items.push({
              ...p,
              ...(parentUsername && !p.ownerUsername ? { ownerUsername: parentUsername } : {}),
              ...(parentFullName && !p.ownerFullName ? { ownerFullName: parentFullName } : {}),
              ...(parentBio && !p.ownerBio && !p.biography ? { ownerBio: parentBio } : {}),
            });
          }
        }
      }
    }

    const isDirectPost = Boolean(
      raw.shortCode ||
      raw.code ||
      raw.videoUrl ||
      raw.webVideoUrl ||
      raw.url ||
      raw.videoPlayCount ||
      raw.videoViewCount ||
      raw.playCount ||
      raw.viewsCount ||
      raw.ownerUsername
    );

    if (!foundNested || isDirectPost) {
      items.push(raw);
    }
  }

  for (const item of items.slice(0, 100)) {
    if (item.error || item.errorDescription) continue;

    let videoUrl = String(
      item.webVideoUrl || item.url || item.postUrl || ''
    ).trim();

    const shortCode = String(item.shortCode || item.code || '').trim();
    if (
      platform === 'Instagram Reels' &&
      shortCode &&
      /^[a-zA-Z0-9_-]{4,40}$/.test(shortCode) &&
      (!videoUrl || !/\/reel\//i.test(videoUrl))
    ) {
      videoUrl = `https://www.instagram.com/reel/${shortCode}/`;
    }

    const itemType = String(item.type || item.__typename || '').toLowerCase();
    const productType = String(item.productType || '').toLowerCase();
    const statsObj = item.stats as Record<string, unknown> | undefined;
    const rawViews = Number(
      item.videoPlayCount ??
      item.playCount ??
      statsObj?.playCount ??
      item.videoViewCount ??
      item.viewCount ??
      statsObj?.viewCount ??
      item.viewsCount ??
      item.views ??
      0
    );
    const hasVideoStream =
      typeof item.videoUrl === 'string' && item.videoUrl.trim().length > 0;
    const isVideoItem =
      item.type === 'Video' ||
      itemType === 'video' ||
      itemType === 'graphvideo' ||
      productType === 'clips' ||
      item.productType === 'clips' ||
      item.isVideo === true ||
      item.is_video === true ||
      hasVideoStream ||
      rawViews > 0;

    if (platform === 'Instagram Reels') {
      if (
        !isVideoItem ||
        (itemType === 'image' && rawViews <= 0 && !hasVideoStream && item.isVideo !== true)
      ) {
        continue;
      }
    }

    if (!isValidVideoPostUrl(videoUrl, platform)) {
      continue;
    }

    const dedupeKey = normalizeCandidateDedupeKey(videoUrl, platform);
    if (!dedupeKey || seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const rawText = decodeHtmlAndEscapes(
      String(item.text || item.caption || item.description || '')
    ).trim();
    const authorMeta = item.authorMeta as Record<string, unknown> | undefined;
    const ownerObj = (item.owner || item.ownerMeta) as Record<string, unknown> | undefined;
    const authorBio = decodeHtmlAndEscapes(
      String(
        authorMeta?.signature ??
          authorMeta?.bio ??
          ownerObj?.biography ??
          ownerObj?.bio ??
          item.ownerBio ??
          item.biography ??
          item.authorBio ??
          item.bio ??
          ''
      )
    ).trim();
    const rawChannelName = String(
      authorMeta?.nickName ||
        authorMeta?.name ||
        item.ownerFullName ||
        item.ownerUsername ||
        ownerObj?.username ||
        item.author ||
        ''
    ).trim();
    const urlHandleMatch = videoUrl.match(/\/@([A-Za-z0-9._-]{2,40})(?:\/|$)/);
    const rawAuthor = String(
      authorMeta?.name ||
        authorMeta?.nickName ||
        item.ownerUsername ||
        ownerObj?.username ||
        item.author ||
        urlHandleMatch?.[1] ||
        'creator'
    )
      .replace(/^@+/, '')
      .replace(/\s+/g, '');
    const authorHandle = `@${rawAuthor || 'creator'}`;

    const views = Number.isFinite(rawViews) ? rawViews : 0;
    const likes = Number(item.diggCount || item.likesCount || item.likeCount || 0);
    const comments = Number(item.commentCount || item.commentsCount || 0);

    const rawTimestamp =
      item.takenAtTimestamp ??
      item.timestamp ??
      item.takenAt ??
      item.taken_at_timestamp ??
      item.createTimeISO ??
      item.createTime;
    const publishedAt = rawTimestamp
      ? parsePublishedAt(rawTimestamp)
      : platform === 'TikTok'
      ? parseTikTokSnowflakeIso(videoUrl) || new Date().toISOString()
      : new Date().toISOString();

    const videoMeta = item.videoMeta as Record<string, unknown> | undefined;
    const directMp4Url =
      typeof item.videoUrl === 'string' &&
      item.videoUrl.startsWith('http') &&
      !item.videoUrl.includes('instagram.com/') &&
      !item.videoUrl.includes('tiktok.com/')
        ? item.videoUrl
        : typeof videoMeta?.downloadAddr === 'string' &&
          videoMeta.downloadAddr.startsWith('http')
        ? videoMeta.downloadAddr
        : undefined;

    const thumbnailUrl =
      typeof item.displayUrl === 'string'
        ? item.displayUrl
        : typeof item.thumbnailUrl === 'string'
        ? item.thumbnailUrl
        : typeof videoMeta?.coverUrl === 'string'
        ? videoMeta.coverUrl
        : Array.isArray(item.covers) && typeof item.covers[0] === 'string'
        ? item.covers[0]
        : undefined;

    const rawItemTags = Array.isArray(item.hashtags)
      ? item.hashtags
          .map((t) => {
            if (typeof t === 'string') return t;
            if (
              t &&
              typeof t === 'object' &&
              typeof (t as { name?: unknown }).name === 'string'
            ) {
              return String((t as { name: string }).name);
            }
            return '';
          })
          .filter(Boolean)
      : [];

    const hashtags = sanitizeHashtagList([
      ...rawItemTags.map((t) => (t.startsWith('#') ? t : `#${t}`)),
      ...(rawText.match(/#[A-Za-z][A-Za-z0-9_]{1,40}/g) || []),
    ]);

    const urlDigest = crypto
      .createHash('sha256')
      .update(videoUrl)
      .digest('hex')
      .slice(0, 16);

    candidates.push({
      id: `${platform === 'TikTok' ? 'tt' : 'ig'}_${urlDigest}`,
      campaignId,
      platform,
      authorHandle,
      ...(authorBio ? { authorBio } : {}),
      channelName: rawChannelName || rawAuthor,
      videoUrl,
      directMp4Url,
      thumbnailUrl,
      title: rawText,
      description: rawText,
      tags: rawItemTags,
      caption: rawText.slice(0, 320),
      hashtags,
      publishedAt,
      views,
      likes,
      comments,
    });
  }

  return candidates;
}

export type ApifyRunnerFn = typeof runApifyActorAsyncWithPolling;

function mergeUniqueCandidates(
  existing: RawCandidate[],
  incoming: RawCandidate[]
): RawCandidate[] {
  const byKey = new Map<string, number>();
  const out: RawCandidate[] = [];
  for (const item of existing) {
    const key = normalizeCandidateDedupeKey(item.videoUrl, item.platform);
    if (!key || byKey.has(key)) continue;
    byKey.set(key, out.length);
    out.push(item);
  }
  for (const item of incoming) {
    const key = normalizeCandidateDedupeKey(item.videoUrl, item.platform);
    if (!key) continue;
    const existingIdx = byKey.get(key);
    if (existingIdx !== undefined) {
      if ((item.views || 0) > (out[existingIdx].views || 0)) {
        out[existingIdx] = item;
      }
      continue;
    }
    byKey.set(key, out.length);
    out.push(item);
  }
  return out;
}

export function resolveApifyToken(
  systemConfig?: SystemConfig,
  explicitToken?: string
): string | undefined {
  if (explicitToken && explicitToken.trim()) {
    return explicitToken.trim();
  }
  if (systemConfig?.apifyApiTokenEncrypted) {
    const decrypted = decryptSecret(systemConfig.apifyApiTokenEncrypted);
    if (decrypted && decrypted.trim()) {
      return decrypted.trim();
    }
  }
  const envToken = process.env.APIFY_TOKEN || process.env.APIFY_API_TOKEN;
  if (envToken && envToken.trim()) {
    return envToken.trim();
  }
  return undefined;
}

export type IgWebFallbackRunnerFn = (params: {
  campaignId: string;
  queries: string[];
}) => Promise<RawCandidate[]>;

async function discoverApifyPlatform(params: {
  campaignId: string;
  platform: 'TikTok' | 'Instagram Reels';
  queries: string[];
  rules?: CampaignRules;
  strictMatchTerms?: string[];
  searchStrategy?: CampaignSearchStrategy;
  startDate?: string;
  campaignContext?: { title?: string; summary?: string };
  promotedEntities?: string[];
  entitySearchTerms?: string[];
  entityHashtags?: string[];
  broadCategories?: string[];
  spentBudget?: number;
  campaignTotalViews?: number;
  impliedTopClipViews?: number;
  directPlatformUrls?: string[];
  harvestedClipperHandles?: string[];
  apifyToken?: string;
  apifyRunner?: ApifyRunnerFn;
  igWebFallbackRunner?: IgWebFallbackRunnerFn;
}): Promise<{
  candidates: RawCandidate[];
  status: PlatformStats['status'];
  discoverySource: PlatformStats['discoverySource'];
  quotaLimited?: boolean;
  fallbackReason?: string;
  errorMessage?: string;
}> {
  const token = resolveApifyToken(undefined, params.apifyToken);
  const runApify = params.apifyRunner || runApifyActorAsyncWithPolling;

  const isProvenSpend =
    (typeof params.spentBudget === 'number' && params.spentBudget > 0) ||
    (typeof params.campaignTotalViews === 'number' && params.campaignTotalViews > 10_000);
  const hasProvenActivity =
    (typeof params.campaignTotalViews === 'number' && params.campaignTotalViews >= 10_000) ||
    (typeof params.spentBudget === 'number' && params.spentBudget >= 250);
  const retrievalLimit = isProvenSpend ? 35 : 12;
  const targetValidClips = hasProvenActivity ? 5 : 1;
  const hasMandatoryHashtags = (params.rules?.mandatoryHashtags || []).some(
    (t) => !isGenericBroadHashtag(t)
  );

  const priority = buildPriorityDiscoveryQueries({
    rules: params.rules,
    searchQueries: params.queries,
    strictMatchTerms: params.strictMatchTerms,
    searchStrategy: params.searchStrategy,
    campaignContext: params.campaignContext,
    promotedEntities: params.promotedEntities,
    entitySearchTerms: params.entitySearchTerms,
    entityHashtags: params.entityHashtags,
    broadCategories: params.broadCategories,
  });

  const queryList = (
    priority.orderedSearchQueries.length > 0
      ? priority.orderedSearchQueries
      : params.queries
  )
    .map((q) => stripEmojis(q))
    .filter(Boolean)
    .slice(0, 6);

  if (
    queryList.length === 0 &&
    priority.igHashtagSlugs.length === 0 &&
    priority.igSearchTerms.length === 0 &&
    priority.captionPhraseQueries.length === 0 &&
    priority.clipperHandleQueries.length === 0 &&
    priority.primaryHashtags.length === 0 &&
    priority.fallbackKeywordSlugs.length === 0 &&
    !(params.directPlatformUrls && params.directPlatformUrls.length > 0) &&
    !(params.harvestedClipperHandles && params.harvestedClipperHandles.length > 0)
  ) {
    return {
      candidates: [],
      status: 'done',
      discoverySource: token ? 'apify' : 'web_fallback',
    };
  }

  let lastError: string | undefined;
  let quotaHit = false;
  let collectedCandidates: RawCandidate[] = [];
  let igKeywordWebRan = false;
  const searchedIgWebQueries = new Set<string>();

  const countValidPostCutoff = (list: RawCandidate[]): number => {
    if (list.length === 0) return 0;
    const gated = applyUniversalVideoGate({
      candidates: list,
      startDate: params.startDate,
      strictMatchTerms: params.strictMatchTerms || [],
      searchStrategy: params.searchStrategy,
      rules: params.rules,
      campaignContext: params.campaignContext,
      promotedEntities: params.promotedEntities,
      entitySearchTerms: params.entitySearchTerms,
      entityHashtags: params.entityHashtags,
      broadCategories: params.broadCategories,
      campaignTotalViews: params.campaignTotalViews,
      impliedTopClipViews: params.impliedTopClipViews,
    });
    return gated.videos.length;
  };

  const runAttempt = async (attempt: {
    actorId: string;
    input: Record<string, unknown>;
    datasetLimit?: number;
  }) => {
    try {
      const res = await runApify({
        actorId: attempt.actorId,
        token: token!,
        input: attempt.input,
        maxWaitMs: 50_000,
        datasetLimit: attempt.datasetLimit ?? retrievalLimit,
      });

      const candidates = mapApifyItemsToCandidates(
        res.items,
        params.campaignId,
        params.platform
      );
      if (candidates.length > 0) {
        collectedCandidates = mergeUniqueCandidates(collectedCandidates, candidates);
      }
      if (res.quotaExceeded) {
        quotaHit = true;
        lastError = 'Quota Limit';
        return;
      }
      if (res.errorMessage) {
        if (isApifyQuotaOrBillingError(res.errorMessage)) {
          quotaHit = true;
          lastError = 'Quota Limit';
          return;
        }
        lastError = res.errorMessage;
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : `Apify ${params.platform} error`;
      if (isApifyQuotaOrBillingError(msg)) {
        quotaHit = true;
        lastError = 'Quota Limit';
        return;
      }
      lastError = sanitizeProviderError(msg);
    }
  };

  if (token) {
    const harvestedClipperHandles = Array.from(
      new Set(
        (params.harvestedClipperHandles || [])
          .map((h) => h.replace(/^@+/, '').trim())
          .filter((h) => h.length >= 2 && !isDomainLikeHandle(h))
      )
    ).slice(0, 6);

    if (params.platform === 'TikTok') {
      const searchQueries = (
        priority.cleanSearchQueries.length > 0
          ? priority.cleanSearchQueries
          : priority.tiktokSearchQueries.filter((q) => !q.startsWith('#') && !q.startsWith('@'))
      )
        .map((q) => stripEmojis(q).replace(/#/g, ' ').replace(/\s+/g, ' ').trim())
        .filter((q) => q.length >= 2 && !isDomainLikeHandle(q))
        .slice(0, 3);

      const hashtags = (
        priority.cleanHashtags.length > 0
          ? priority.cleanHashtags
          : priority.tiktokHashtags
      )
        .map((t) => t.replace(/^[#@]+/, '').toLowerCase().replace(/[^a-z0-9_]/g, ''))
        .filter((t) => t.length >= 3)
        .slice(0, 2);

      const directTikTokUrls = (params.directPlatformUrls || []).filter((u) =>
        /tiktok\.com/i.test(u)
      );

      if (
        searchQueries.length > 0 ||
        hashtags.length > 0 ||
        directTikTokUrls.length > 0 ||
        harvestedClipperHandles.length > 0
      ) {
        await runAttempt({
          actorId: 'clockworks~tiktok-scraper',
          datasetLimit: 45,
          input: {
            ...(searchQueries.length > 0 ? { searchQueries } : {}),
            ...(hashtags.length > 0 ? { hashtags } : {}),
            ...(harvestedClipperHandles.length > 0 ? { profiles: harvestedClipperHandles } : {}),
            ...(directTikTokUrls.length > 0 ? { postURLs: directTikTokUrls } : {}),
            resultsPerPage: 45,
            resultsLimit: 45,
            maxItems: 45,
            shouldDownloadVideos: false,
            shouldDownloadCovers: false,
          },
        });
      }
    } else {
      // Instagram Reels: Single batched Apify run (resultsLimit: 45) querying cleanHashtags + validHandles /tagged/ + harvested clipper profiles + direct Reel URLs
      const primaryTags = (
        priority.cleanHashtags.length > 0
          ? priority.cleanHashtags
          : priority.primaryTags.length > 0
          ? priority.primaryTags
          : priority.hashtagQueries.length > 0
          ? priority.hashtagQueries
          : priority.igHashtagSlugs || []
      )
        .map((t) => t.replace(/^[#@]+/, '').toLowerCase().replace(/[^a-z0-9_]/g, ''))
        .filter((t) => t.length >= 3)
        .slice(0, 2);

      const validHandles = (
        priority.validHandles.length > 0
          ? priority.validHandles
          : priority.creatorInstagramHandle
          ? [priority.creatorInstagramHandle]
          : []
      )
        .map((h) => h.replace(/^@+/, '').trim())
        .filter((h) => h.length >= 2 && !isDomainLikeHandle(h));

      const directInstagramUrls = (params.directPlatformUrls || []).filter((u) =>
        /instagram\.com/i.test(u)
      );

      const directUrls: string[] = [];
      for (const tag of primaryTags) {
        const tagUrl = `https://www.instagram.com/explore/tags/${tag}/`;
        if (!directUrls.includes(tagUrl)) {
          directUrls.push(tagUrl);
        }
      }
      for (const handle of validHandles) {
        const taggedUrl = `https://www.instagram.com/${handle}/tagged/`;
        if (!directUrls.includes(taggedUrl)) {
          directUrls.push(taggedUrl);
        }
      }
      const validHandleLower = new Set(validHandles.map((h) => h.toLowerCase()));
      for (const clipperHandle of harvestedClipperHandles.slice(0, 4)) {
        if (validHandleLower.has(clipperHandle.toLowerCase())) continue;
        const profileUrl = `https://www.instagram.com/${clipperHandle}/`;
        if (!directUrls.includes(profileUrl)) {
          directUrls.push(profileUrl);
        }
      }
      for (const reelUrl of directInstagramUrls) {
        if (!directUrls.includes(reelUrl)) {
          directUrls.push(reelUrl);
        }
      }
      if (directUrls.length === 0 && priority.cleanSearchQueries[0]) {
        const fallbackSlug = priority.cleanSearchQueries[0]
          .toLowerCase()
          .replace(/[^a-z0-9]/g, '');
        if (fallbackSlug.length >= 3) {
          directUrls.push(`https://www.instagram.com/explore/tags/${fallbackSlug}/`);
        }
      }

      if (directUrls.length > 0) {
        await runAttempt({
          actorId: 'apify~instagram-scraper',
          datasetLimit: 45,
          input: {
            directUrls,
            resultsType: 'posts',
            resultsLimit: 45,
            maxItems: 45,
          },
        });
      }
    }

    if (collectedCandidates.length > 0) {
      return {
        candidates: collectedCandidates,
        status: 'done',
        discoverySource: 'apify',
      };
    }
  }

  const igFallbackQueries = Array.from(
    new Set([
      ...priority.captionPhraseQueries,
      ...priority.igSearchTerms,
      ...queryList,
    ])
  ).slice(0, 6);

  let fallbackCandidates =
    params.platform === 'TikTok'
      ? await discoverTikTokWebFallback({
          campaignId: params.campaignId,
          queries: queryList,
        })
      : igKeywordWebRan
      ? []
      : await (params.igWebFallbackRunner || discoverInstagramWebFallback)({
          campaignId: params.campaignId,
          queries: igFallbackQueries.length > 0 ? igFallbackQueries : queryList,
        });

  if (
    params.platform === 'Instagram Reels' &&
    countValidPostCutoff(fallbackCandidates) < targetValidClips
  ) {
    const fallbackSeen = new Set(
      (igFallbackQueries.length > 0 ? igFallbackQueries : queryList).map((q) =>
        q.toLowerCase()
      )
    );
    const pass2FallbackQueries = priority.secondPassPhrases
      .filter((q) => !fallbackSeen.has(q.toLowerCase()))
      .slice(0, 6);
    if (pass2FallbackQueries.length > 0) {
      const pass2Extra = await (
        params.igWebFallbackRunner || discoverInstagramWebFallback
      )({
        campaignId: params.campaignId,
        queries: pass2FallbackQueries,
      }).catch(() => [] as RawCandidate[]);
      if (pass2Extra.length > 0) {
        fallbackCandidates = mergeUniqueCandidates(fallbackCandidates, pass2Extra);
      }
    }
  }

  return {
    candidates: fallbackCandidates,
    status: 'done',
    discoverySource: 'web_fallback',
    ...(quotaHit ? { quotaLimited: true } : {}),
    fallbackReason: quotaHit
      ? 'Quota Limit'
      : !token
      ? 'Web Fallback Active'
      : lastError || 'Web Fallback Active',
  };
}

/**
 * Universal Gate:
 * Keep a video ONLY IF:
 *   1. publishedAt >= startDate (strict UTC day boundary)
 *   2. It has campaign signals (primaryHashtags, mandatory mentions, or fallbackKeywords/creator names)
 *      and NEVER matches ONLY excludedNoiseTerms.
 * Sorts valid matches by relevance tier then viewCount descending and returns up to Top 5.
 */
export function applyUniversalVideoGate(params: {
  candidates: RawCandidate[];
  startDate?: string;
  strictMatchTerms: string[];
  searchStrategy?: CampaignSearchStrategy;
  rules?: CampaignRules;
  campaignContext?: { title?: string; summary?: string };
  promotedEntities?: string[];
  entitySearchTerms?: string[];
  entityHashtags?: string[];
  broadCategories?: string[];
  campaignTotalViews?: number;
  impliedTopClipViews?: number;
  maxResults?: number;
}): {
  videos: CandidateVideo[];
  platformStats: PlatformStats[];
  kpis: CampaignKPIs;
} {
  const platforms: PlatformStats['platform'][] = [
    'TikTok',
    'YouTube Shorts',
    'Instagram Reels',
  ];

  // If the campaign itself explicitly has 0 total views, return Top 5 = [] immediately.
  if (params.campaignTotalViews === 0) {
    return {
      videos: [],
      platformStats: platforms.map((platform) => ({
        platform,
        status: 'done',
        foundCount: 0,
        matchedTagsDateCount: 0,
        passedFullBriefCount: 0,
      })),
      kpis: {
        viewsToBeat5th: 0,
        medianViews: 0,
        bestVideoViews: 0,
        avgEngagement: 0,
      },
    };
  }

  let strictStartMs: number | null = null;
  if (params.startDate && /^\d{4}-\d{2}-\d{2}/.test(params.startDate.trim())) {
    const parsed = Date.parse(`${params.startDate.trim().slice(0, 10)}T00:00:00Z`);
    if (Number.isFinite(parsed)) {
      strictStartMs = parsed;
    }
  }

  const priority = buildPriorityDiscoveryQueries({
    rules: params.rules,
    strictMatchTerms: params.strictMatchTerms,
    searchStrategy: params.searchStrategy,
    campaignContext: params.campaignContext,
    promotedEntities: params.promotedEntities,
    entitySearchTerms: params.entitySearchTerms,
    entityHashtags: params.entityHashtags,
    broadCategories: params.broadCategories,
  });

  const excludedNoiseSet = new Set<string>([
    ...Array.from(DISCOVERY_NOISY_STOPWORDS),
    ...priority.excludedNoiseTerms.map((t) => t.toLowerCase().trim()),
    ...priority.excludedNoiseTerms.map((t) => t.toLowerCase().replace(/[^a-z0-9]/g, '')),
  ]);

  const rawTitleStr = stripEmojis(params.campaignContext?.title || '');
  const strippedContextTitle = stripAgencyNoiseFromTitle(rawTitleStr);
  const rawSuffixedTitleCompact =
    rawTitleStr &&
    hasStripWorthyTitleSuffix(rawTitleStr) &&
    strippedContextTitle &&
    strippedContextTitle.toLowerCase() !== rawTitleStr.toLowerCase()
      ? rawTitleStr.toLowerCase().replace(/[^a-z0-9]/g, '')
      : '';

  const mandatoryHashtagSlugs = Array.from(
    new Set([
      ...priority.cleanHashtags,
      ...priority.primaryHashtags,
      ...priority.hashtagSlugs,
      ...priority.entityHashtagSlugs,
      ...priority.hashtagQueries,
    ])
  ).filter((s) => s.length >= 3);
  const mandatoryHandleSlugs = Array.from(
    new Set([...priority.validHandles, ...priority.handleSlugs])
  )
    .map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''))
    .filter((h) => h.length >= 2);

  const combinedFallbackNames = Array.from(
    new Set([
      ...(params.entitySearchTerms || []),
      ...priority.cleanSearchQueries,
      ...priority.captionPhraseQueries,
      ...priority.fallbackKeywords,
      ...priority.creatorNames,
    ])
  )
    .map((n) => stripEmojis(n))
    .filter((n) => {
      const lower = n.toLowerCase();
      const compact = lower.replace(/[^a-z0-9]/g, '');
      if (rawSuffixedTitleCompact && compact === rawSuffixedTitleCompact) {
        return false;
      }
      return (
        n.length >= 3 &&
        !excludedNoiseSet.has(lower) &&
        !excludedNoiseSet.has(compact)
      );
    });
  const creatorFullNames = combinedFallbackNames.map((n) => n.toLowerCase());
  const creatorNameSlugs = creatorFullNames.map((n) => n.replace(/[^a-z0-9]/g, ''));
  const clipperHandlePrefixes = priority.clipperHandleQueries
    .map((h) => h.replace(/[^a-z0-9]/g, ''))
    .filter((h) => h.length >= 4);

  const hasPrimaryCampaignSignals =
    mandatoryHashtagSlugs.length > 0 ||
    mandatoryHandleSlugs.length > 0 ||
    creatorFullNames.length > 0 ||
    clipperHandlePrefixes.length > 0;

  const normalizeEntitySlug = (raw: string): string => {
    const clean = stripEmojis(raw);
    const cleanedSuffix = hasStripWorthyTitleSuffix(clean)
      ? stripAgencyNoiseFromTitle(clean)
      : clean;
    return (cleanedSuffix || clean).toLowerCase().replace(/[^a-z0-9]/g, '');
  };

  const promotedBrandSlugs = Array.from(
    new Set([
      ...(params.promotedEntities || []).map(normalizeEntitySlug),
      ...(params.entitySearchTerms || []).map(normalizeEntitySlug),
      ...priority.captionPhraseQueries
        .filter((q) => q.length <= 36)
        .map(normalizeEntitySlug),
      ...clipperHandlePrefixes,
      ...priority.entityHashtagSlugs,
      ...(params.rules?.requiredBioUrls || [])
        .map((b) => {
          try {
            const host = new URL(b.url).hostname.toLowerCase().replace(/^www\./, '');
            return host.split('.')[0].replace(/[^a-z0-9]/g, '');
          } catch {
            return '';
          }
        })
        .filter((s) => s.length >= 4),
    ])
  ).filter(
    (s) =>
      s.length >= 3 &&
      (!rawSuffixedTitleCompact || s !== rawSuffixedTitleCompact)
  );
  const requirePromotedMention =
    ((params.promotedEntities || []).length > 0 ||
      (params.entitySearchTerms || []).length > 0) &&
    promotedBrandSlugs.length > 0;

  const requiredBioTextRaw = stripEmojis(params.rules?.bioRule?.requiredBioText || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  const requiredBioMeaningfulTokens = requiredBioTextRaw
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !['this', 'that', 'with', 'from', 'best', 'tool', 'must', 'your'].includes(w));

  const prohibitedQuotedTerms: string[] = [];
  for (const p of params.rules?.prohibitedContent || []) {
    const quoted = p.text.match(/["“]([^"”]{2,40})["”]/g) || [];
    for (const q of quoted) {
      const cleanBad = stripEmojis(q.replace(/["“”]/g, '')).toLowerCase().trim();
      if (cleanBad && !excludedNoiseSet.has(cleanBad)) {
        prohibitedQuotedTerms.push(cleanBad);
      }
    }
  }

  const nonGenericTerms = Array.from(
    new Set(
      (params.strictMatchTerms || [])
        .map((t) => stripEmojis(t).toLowerCase())
        .filter((t) => {
          const bare = t.replace(/^[#@]+/, '');
          const compact = t.replace(/[^a-z0-9]/g, '');
          if (rawSuffixedTitleCompact && compact === rawSuffixedTitleCompact) {
            return false;
          }
          return (
            t.length >= 2 &&
            !excludedNoiseSet.has(t) &&
            !excludedNoiseSet.has(bare) &&
            !excludedNoiseSet.has(compact)
          );
        })
    )
  );

  const officialBrandSlugs = extractOfficialBrandSlugs(
    params.rules,
    params.campaignContext
  );

  const foundCountByPlatform = new Map<PlatformStats['platform'], number>();
  for (const p of platforms) {
    foundCountByPlatform.set(
      p,
      params.candidates.filter((c) => c.platform === p).length
    );
  }

  const validMatches: (CandidateVideo & { relevanceScore: number })[] = [];

  for (const v of params.candidates) {
    if (!v.isManualLink && !isValidVideoPostUrl(v.videoUrl, v.platform)) {
      continue;
    }

    // Rule 0: Exclude brand's own official account so only genuine third-party clippers appear in Top 5
    if (!v.isManualLink && isOfficialBrandCreatorHandle(v, officialBrandSlugs)) {
      continue;
    }

    // Rule 0b: Strict views > 0 and view-ceiling gates against campaignTotalViews & impliedTopClipViews
    const views = Math.max(0, Number(v.views) || 0);
    if (views <= 0) {
      continue;
    }
    if (
      typeof params.campaignTotalViews === 'number' &&
      params.campaignTotalViews > 0 &&
      views > params.campaignTotalViews
    ) {
      continue;
    }

    // Rule 1: publishedAt >= startDate
    if (strictStartMs !== null) {
      const pubMs = v.publishedAt ? Date.parse(v.publishedAt) : NaN;
      if (!Number.isFinite(pubMs) || pubMs < strictStartMs) {
        continue;
      }
    }

    // Rule 2: Campaign Signal Check & Relevance Scoring (including creator bio)
    const searchableHaystack = stripEmojis(
      [
        v.title || '',
        v.description || '',
        v.caption || '',
        v.channelName || '',
        v.authorHandle || '',
        v.authorBio || '',
        ...(v.tags || []),
        ...(v.hashtags || []),
      ].join('\n')
    ).toLowerCase();

    const compactHaystack = searchableHaystack.replace(/[^a-z0-9]/g, '');

    if (
      !v.isManualLink &&
      prohibitedQuotedTerms.some((bad) => searchableHaystack.includes(bad))
    ) {
      continue;
    }

    // Hard Product/Creator Mention Gate: discard clips that fail to mention any extracted entity term/hashtag/domain
    if (
      requirePromotedMention &&
      !v.isManualLink &&
      !promotedBrandSlugs.some((slug) => compactHaystack.includes(slug))
    ) {
      continue;
    }

    // Off-topic automotive tag-hijacking filter on finance/prop-firm/trading campaigns
    const isFinanceOrPropFirm =
      /\b(trading|prop\s*firm|tradever|funded|forex|crypto|stocks|payouts?|financial|broker)\b/i.test(
        [
          params.campaignContext?.title || '',
          params.campaignContext?.summary || '',
          ...(params.rules?.contentRules || []).map((r) => r.text),
          ...(params.promotedEntities || []),
          ...(params.entitySearchTerms || []),
          ...(params.broadCategories || []),
        ].join(' ')
      );

    if (isFinanceOrPropFirm && !v.isManualLink) {
      const isCarEdit =
        /#?(?:bmw(?:edit|car)?|carhub|caredit|drift|supercar|hypercar|jdm|amg|mercedes|audi|porsche|ferrari|lamborghini|cars|caredits|carsofinstagram|cartok|cartiktok|fastcars|exhaust)\b/i.test(
          searchableHaystack
        );
      const hasCoreFinanceTopic =
        /\b(trading|tradever|prop\s*firm|funded|forex|payout|broker|charts?|candlestick|futures|layth|day\s*trading|market|trader|account)\b/i.test(
          searchableHaystack
        );
      if (isCarEdit && !hasCoreFinanceTopic) {
        continue;
      }
    }

    let hasSignal = false;
    let relevanceScore = 0;
    const matchedSignals: string[] = [];

    // Mandatory / Primary Hashtags (+1000 points per match)
    for (const tagSlug of mandatoryHashtagSlugs) {
      if (
        searchableHaystack.includes(`#${tagSlug}`) ||
        searchableHaystack.includes(tagSlug) ||
        compactHaystack.includes(tagSlug)
      ) {
        hasSignal = true;
        relevanceScore += 1000;
        matchedSignals.push(`#${tagSlug}`);
      }
    }

    // Mandatory Handles (+1000 points per match)
    for (const handleSlug of mandatoryHandleSlugs) {
      if (
        searchableHaystack.includes(`@${handleSlug}`) ||
        searchableHaystack.includes(handleSlug) ||
        compactHaystack.includes(handleSlug)
      ) {
        hasSignal = true;
        relevanceScore += 1000;
        matchedSignals.push(`@${handleSlug}`);
      }
    }

    // FallbackKeywords, CaptionPhraseQueries & Creator Full Names (+500 points per match)
    for (let i = 0; i < creatorFullNames.length; i++) {
      const fullName = creatorFullNames[i];
      const nameSlug = creatorNameSlugs[i];
      if (
        searchableHaystack.includes(fullName) ||
        (nameSlug && nameSlug.length >= 5 && compactHaystack.includes(nameSlug))
      ) {
        hasSignal = true;
        relevanceScore += 500;
        matchedSignals.push(fullName);
      }
    }

    // Dedicated Clipper Handle Prefixes (+500 points when authorHandle matches entity/special prefix)
    if (!hasSignal && clipperHandlePrefixes.length > 0) {
      const handleCompact = stripEmojis(v.authorHandle || '')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');
      const matchedPrefix = clipperHandlePrefixes.find((prefix) =>
        handleCompact.includes(prefix)
      );
      if (matchedPrefix) {
        hasSignal = true;
        relevanceScore += 500;
        matchedSignals.push(`@${matchedPrefix}`);
      }
    }

    if (v.isManualLink) {
      hasSignal = true;
      relevanceScore += 5000;
      matchedSignals.push('manual reference link');
    }

    // Check required profile bio text match when available
    let bioVerified = false;
    if (requiredBioTextRaw && v.authorBio) {
      const bioNorm = stripEmojis(v.authorBio).toLowerCase().replace(/\s+/g, ' ').trim();
      const bioCompact = bioNorm.replace(/[^a-z0-9]/g, '');
      const reqBioCompact = requiredBioTextRaw.replace(/[^a-z0-9]/g, '');
      const tokenHits = requiredBioMeaningfulTokens.filter((tok) => bioNorm.includes(tok)).length;
      if (
        (reqBioCompact.length >= 6 && bioCompact.includes(reqBioCompact)) ||
        (requiredBioMeaningfulTokens.length >= 2 &&
          tokenHits >= Math.ceil(requiredBioMeaningfulTokens.length * 0.75))
      ) {
        bioVerified = true;
        hasSignal = true;
        relevanceScore += 800;
        if (!matchedSignals.includes('verified bio')) {
          matchedSignals.push('verified bio');
        }
      }
    }

    // Relevance Guard: Discard any clip that matches ONLY excludedNoiseTerms without any primary/fallback signal
    if (!hasSignal) {
      if (hasPrimaryCampaignSignals) {
        continue;
      }

      const matchedFallback = nonGenericTerms.find((term) =>
        searchableHaystack.includes(term)
      );

      if (!matchedFallback) {
        continue;
      }
      relevanceScore += 50;
      matchedSignals.push(matchedFallback);
    }

    const likes = Math.max(0, Number(v.likes) || 0);
    const comments = Math.max(0, Number(v.comments) || 0);
    const engagementRate =
      views > 0 ? Number((((likes + comments) / views) * 100).toFixed(1)) : 0;

    const applicablePhrases = selectApplicablePhrases(
      params.rules?.requiredPhrases || [],
      searchableHaystack
    );
    const missingPhrases = applicablePhrases.filter((phrase) => {
      const clean = cleanPhraseForCaption(phrase.text).toLowerCase();
      return clean && !searchableHaystack.includes(clean);
    });

    const cleanMatchLabel = stripEmojis(matchedSignals[0] || 'campaign signal');

    validMatches.push({
      ...v,
      views,
      likes,
      comments,
      engagementRate,
      relevanceScore,
      verificationTier:
        missingPhrases.length === 0 ? 'full_brief_match' : 'tag_date_near_match',
      matchExplanation: v.isManualLink
        ? 'Manually linked reference clip'
        : `Matched "${cleanMatchLabel}"${
            bioVerified ? ' - Verified bio rule' : ''
          }${params.startDate ? ` - published ${v.publishedAt.slice(0, 10)}` : ''}`,
    });
  }

  // Strict Final Ranking: Sort all surviving rule-compliant clips strictly by views descending
  const sortedMatches = validMatches.sort((a, b) => {
    if (b.views !== a.views) return b.views - a.views;
    const manualDiff = Number(Boolean(b.isManualLink)) - Number(Boolean(a.isManualLink));
    if (manualDiff !== 0) return manualDiff;
    if (b.relevanceScore !== a.relevanceScore) return b.relevanceScore - a.relevanceScore;
    return b.likes - a.likes;
  });

  const seenFingerprints = new Set<string>();
  const deduplicatedMatches: typeof validMatches = [];
  for (const match of sortedMatches) {
    const fp = computeCreatorCaptionFingerprint(match);
    if (!seenFingerprints.has(fp)) {
      seenFingerprints.add(fp);
      deduplicatedMatches.push(match);
    }
  }

  const limit =
    typeof params.maxResults === 'number' && params.maxResults > 0
      ? params.maxResults
      : 5;

  const top5 = deduplicatedMatches
    .slice(0, limit)
    .map(({ relevanceScore: _s, ...rest }) => rest);

  const platformStats: PlatformStats[] = platforms.map((platform) => {
    const matchedSubset = top5.filter((v) => v.platform === platform);
    return {
      platform,
      status: 'done',
      foundCount: foundCountByPlatform.get(platform) || 0,
      matchedTagsDateCount: matchedSubset.length,
      passedFullBriefCount: matchedSubset.filter(
        (v) => v.verificationTier === 'full_brief_match'
      ).length,
    };
  });

  const bestVideoViews = top5[0]?.views ?? 0;
  const viewsToBeat5th =
    top5.length >= 5 ? top5[4].views : top5[top5.length - 1]?.views ?? 0;

  let medianViews = 0;
  if (top5.length > 0) {
    const mid = Math.floor(top5.length / 2);
    medianViews =
      top5.length % 2 === 1
        ? top5[mid].views
        : Math.round((top5[mid - 1].views + top5[mid].views) / 2);
  }

  const withPositiveViews = top5.filter((v) => v.views > 0);
  const avgEngagement =
    withPositiveViews.length > 0
      ? Number(
          (
            withPositiveViews.reduce((acc, v) => acc + v.engagementRate, 0) /
            withPositiveViews.length
          ).toFixed(1)
        )
      : 0;

  return {
    videos: top5,
    platformStats,
    kpis: {
      viewsToBeat5th,
      medianViews,
      bestVideoViews,
      avgEngagement,
    },
  };
}

export async function runCompetitorDiscovery(params: {
  campaignId: string;
  campaignSlug?: string;
  searchQueries: string[];
  strictMatchTerms: string[];
  searchStrategy?: CampaignSearchStrategy;
  rules: CampaignRules;
  allowedPlatforms?: AllowedPlatform[];
  startDate?: string;
  systemConfig: SystemConfig;
  existingVideos?: CandidateVideo[];
  campaignContext?: { title?: string; summary?: string };
  promotedEntities?: string[];
  entitySearchTerms?: string[];
  entityHashtags?: string[];
  broadCategories?: string[];
  spentBudget?: number;
  campaignTotalViews?: number;
  impliedTopClipViews?: number;
  embeddedTopVideoUrls?: string[];
  harvestedCreatorHandles?: string[];
  apifyRunner?: ApifyRunnerFn;
  igWebFallbackRunner?: IgWebFallbackRunnerFn;
  ytWebFallbackRunner?: YouTubeWebFallbackRunnerFn;
  geminiJudgeRunner?: typeof judgeCandidateClipsWithGemini;
}): Promise<{
  videos: CandidateVideo[];
  platformStats: PlatformStats[];
  kpis: CampaignKPIs;
  queriesUsed: string[];
  geminiCallCount: number;
  platformDiagnostics: { tiktok?: string; youtube?: string; instagram?: string };
}> {
  const priority = buildPriorityDiscoveryQueries({
    rules: params.rules,
    searchQueries: params.searchQueries,
    strictMatchTerms: params.strictMatchTerms,
    searchStrategy: params.searchStrategy,
    campaignContext: params.campaignContext,
    promotedEntities: params.promotedEntities,
    entitySearchTerms: params.entitySearchTerms,
    entityHashtags: params.entityHashtags,
    broadCategories: params.broadCategories,
  });

  // Run searches anchored on Stage 1 cleanSearchQueries
  const queries = Array.from(
    new Set(
      (
        priority.cleanSearchQueries.length > 0
          ? priority.cleanSearchQueries
          : priority.captionPhraseQueries.length > 0 || priority.orderedSearchQueries.length > 0
          ? [...priority.captionPhraseQueries, ...priority.orderedSearchQueries]
          : params.searchQueries || []
      )
        .map((q) => stripEmojis(q))
        .filter(Boolean)
    )
  ).slice(0, 6);

  const allowed = normalizeAllowedPlatforms(params.allowedPlatforms);
  const allowYoutube = allowed.includes('youtube');
  const allowTikTok = allowed.includes('tiktok');
  const allowInstagram = allowed.includes('instagram');

  // If the campaign itself explicitly reports 0 total views, return Top 5 = [] immediately without scraping.
  if (params.campaignTotalViews === 0) {
    return {
      videos: [],
      platformStats: [
        {
          platform: 'TikTok',
          status: allowTikTok ? 'done' : 'skipped',
          foundCount: 0,
          matchedTagsDateCount: 0,
          passedFullBriefCount: 0,
          ...(allowTikTok ? {} : { fallbackReason: 'Excluded by campaign brief' }),
        },
        {
          platform: 'YouTube Shorts',
          status: allowYoutube ? 'done' : 'skipped',
          foundCount: 0,
          matchedTagsDateCount: 0,
          passedFullBriefCount: 0,
          ...(allowYoutube ? {} : { fallbackReason: 'Excluded by campaign brief' }),
        },
        {
          platform: 'Instagram Reels',
          status: allowInstagram ? 'done' : 'skipped',
          foundCount: 0,
          matchedTagsDateCount: 0,
          passedFullBriefCount: 0,
          ...(allowInstagram ? {} : { fallbackReason: 'Excluded by campaign brief' }),
        },
      ],
      kpis: {
        viewsToBeat5th: 0,
        medianViews: 0,
        bestVideoViews: 0,
        avgEngagement: 0,
      },
      queriesUsed: queries,
      geminiCallCount: 0,
      platformDiagnostics: {},
    };
  }

  const ytKey =
    decryptSecret(params.systemConfig.youtubeApiKeyEncrypted) || undefined;
  const apifyToken = resolveApifyToken(params.systemConfig);

  const embeddedUrls = (params.embeddedTopVideoUrls || []).map((u) => canonicalizeVideoUrl(u));
  const embeddedYtUrls = embeddedUrls.filter((u) => /youtube\.com|youtu\.be/i.test(u));
  const embeddedTtUrls = embeddedUrls.filter((u) => /tiktok\.com/i.test(u));
  const embeddedIgUrls = embeddedUrls.filter((u) => /instagram\.com/i.test(u));

  const officialBrandSlugs = extractOfficialBrandSlugs(
    params.rules,
    params.campaignContext
  );
  const harvestedHandleMap = new Map<string, string>();
  for (const rawH of [
    ...(params.harvestedCreatorHandles || []),
    ...extractHandlesFromVideoUrls(embeddedUrls),
  ]) {
    const bare = rawH.replace(/^@+/, '').trim();
    const compact = bare.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (
      bare.length < 2 ||
      compact.length < 2 ||
      bare.toLowerCase() === 'creator' ||
      bare.toLowerCase() === 'user' ||
      bare.toLowerCase() === 'cliplaunch' ||
      isDomainLikeHandle(bare) ||
      officialBrandSlugs.has(compact)
    ) {
      continue;
    }
    if (!harvestedHandleMap.has(bare.toLowerCase())) {
      harvestedHandleMap.set(bare.toLowerCase(), bare);
    }
  }
  const harvestedClipperHandles = Array.from(harvestedHandleMap.values()).slice(0, 6);

  const ytCleanQueries =
    priority.cleanSearchQueries.length > 0 ? priority.cleanSearchQueries : queries;

  const [ytRes, ttRes, igRes] = await Promise.all([
    allowYoutube
      ? discoverYouTubeShorts({
          campaignId: params.campaignId,
          queries: ytCleanQueries,
          youtubeApiKey: ytKey,
          publishedAfter: params.startDate,
          directYouTubeUrls: embeddedYtUrls,
          apifyToken,
          apifyRunner: params.apifyRunner,
          ytWebFallbackRunner: params.ytWebFallbackRunner,
        })
      : Promise.resolve({
          candidates: [] as RawCandidate[],
          status: 'skipped' as const,
          discoverySource: 'youtube_api' as const,
          fallbackReason: undefined,
          errorMessage: undefined,
        }),
    allowTikTok
      ? discoverApifyPlatform({
          campaignId: params.campaignId,
          platform: 'TikTok',
          queries,
          rules: params.rules,
          strictMatchTerms: params.strictMatchTerms,
          searchStrategy: params.searchStrategy,
          startDate: params.startDate,
          campaignContext: params.campaignContext,
          promotedEntities: params.promotedEntities,
          entitySearchTerms: params.entitySearchTerms,
          entityHashtags: params.entityHashtags,
          broadCategories: params.broadCategories,
          spentBudget: params.spentBudget,
          campaignTotalViews: params.campaignTotalViews,
          impliedTopClipViews: params.impliedTopClipViews,
          directPlatformUrls: embeddedTtUrls,
          harvestedClipperHandles,
          apifyToken,
          apifyRunner: params.apifyRunner,
        })
      : Promise.resolve({
          candidates: [] as RawCandidate[],
          status: 'skipped' as const,
          discoverySource: 'apify' as const,
          quotaLimited: undefined,
          fallbackReason: 'Excluded by campaign brief',
          errorMessage: undefined,
        }),
    allowInstagram
      ? discoverApifyPlatform({
          campaignId: params.campaignId,
          platform: 'Instagram Reels',
          queries,
          rules: params.rules,
          strictMatchTerms: params.strictMatchTerms,
          searchStrategy: params.searchStrategy,
          startDate: params.startDate,
          campaignContext: params.campaignContext,
          promotedEntities: params.promotedEntities,
          entitySearchTerms: params.entitySearchTerms,
          entityHashtags: params.entityHashtags,
          broadCategories: params.broadCategories,
          spentBudget: params.spentBudget,
          campaignTotalViews: params.campaignTotalViews,
          impliedTopClipViews: params.impliedTopClipViews,
          directPlatformUrls: embeddedIgUrls,
          harvestedClipperHandles,
          apifyToken,
          apifyRunner: params.apifyRunner,
          igWebFallbackRunner: params.igWebFallbackRunner,
        })
      : Promise.resolve({
          candidates: [] as RawCandidate[],
          status: 'skipped' as const,
          discoverySource: 'apify' as const,
          quotaLimited: undefined,
          fallbackReason: 'Excluded by campaign brief',
          errorMessage: undefined,
        }),
  ]);

  const returnedVideoKeys = new Set([
    ...ytRes.candidates.map((c) => normalizeCandidateDedupeKey(c.videoUrl, c.platform)),
    ...ttRes.candidates.map((c) => normalizeCandidateDedupeKey(c.videoUrl, c.platform)),
    ...igRes.candidates.map((c) => normalizeCandidateDedupeKey(c.videoUrl, c.platform)),
  ]);

  const missingEmbeddedCandidates: RawCandidate[] = [];
  for (const url of embeddedUrls) {
    const dedupeKey = normalizeCandidateDedupeKey(url);
    if (!returnedVideoKeys.has(dedupeKey)) {
      try {
        const meta = await fetchManualVideoMetadata(url, params.campaignId, params.systemConfig);
        if (meta.views <= 0) {
          try {
            const liveMetrics = await fetchLivePostMetrics(url, params.systemConfig);
            if (liveMetrics && liveMetrics.views > 0) {
              meta.views = liveMetrics.views;
              meta.likes = liveMetrics.likes;
            }
          } catch {
            // ignore metrics sync failure
          }
        }
        missingEmbeddedCandidates.push(meta);
      } catch {
        // ignore fetch failures
      }
    }
  }

  const manualExisting: RawCandidate[] = (params.existingVideos || [])
    .filter(
      (v) => v.isManualLink && (!v.campaignId || v.campaignId === params.campaignId)
    )
    .map(
      ({
        engagementRate: _e,
        verificationTier: _t,
        matchExplanation: _m,
        ...rest
      }) => ({
        ...rest,
        campaignId: params.campaignId,
      })
    );

  const seenKeys = new Map<string, number>();
  const seenIds = new Set<string>();
  const combined: RawCandidate[] = [];
  for (const item of [
    ...manualExisting,
    ...missingEmbeddedCandidates,
    ...ytRes.candidates,
    ...ttRes.candidates,
    ...igRes.candidates,
  ]) {
    const dedupeKey = normalizeCandidateDedupeKey(item.videoUrl, item.platform);
    if (!dedupeKey) continue;
    const existingIdx = seenKeys.get(dedupeKey);
    if (existingIdx !== undefined) {
      if (!combined[existingIdx].isManualLink && (item.views || 0) > (combined[existingIdx].views || 0)) {
        combined[existingIdx] = item;
      }
      continue;
    }
    seenKeys.set(dedupeKey, combined.length);
    if (seenIds.has(item.id)) {
      const suffix = crypto
        .createHash('sha256')
        .update(item.videoUrl)
        .digest('hex')
        .slice(0, 8);
      item.id = `${item.id}_${suffix}`;
    }
    seenIds.add(item.id);
    combined.push(item);
  }

  // Structural pre-gate across all deduplicated candidates before Stage 3 AI Judge
  const preGated = applyUniversalVideoGate({
    candidates: combined,
    startDate: params.startDate,
    strictMatchTerms: params.strictMatchTerms,
    searchStrategy: params.searchStrategy,
    rules: params.rules,
    campaignContext: params.campaignContext,
    promotedEntities: params.promotedEntities,
    entitySearchTerms: params.entitySearchTerms,
    entityHashtags: params.entityHashtags,
    broadCategories: params.broadCategories,
    campaignTotalViews: params.campaignTotalViews,
    impliedTopClipViews: params.impliedTopClipViews,
    maxResults: 60,
  });

  let geminiCallCount = 0;
  let survivingVideos = preGated.videos;
  const judgeCandidates = survivingVideos.filter((v) => !v.isManualLink);

  if (judgeCandidates.length > 0 && priority.topicFingerprint) {
    const runJudge = params.geminiJudgeRunner || judgeCandidateClipsWithGemini;
    const judgeResult = await runJudge({
      candidates: judgeCandidates.map((c) => ({
        id: c.id,
        platform: c.platform,
        authorHandle: c.authorHandle,
        ...(c.channelName ? { channelName: c.channelName } : {}),
        ...(c.title ? { title: c.title } : {}),
        ...(c.authorBio ? { authorBio: c.authorBio } : {}),
        caption: c.caption,
        hashtags: c.hashtags,
        views: c.views,
        publishedAt: c.publishedAt,
      })),
      campaignTitle: params.campaignContext?.title || params.campaignId,
      campaignSummary: params.campaignContext?.summary,
      topicFingerprint: priority.topicFingerprint,
      cleanSearchQueries: priority.cleanSearchQueries,
      validHandles: priority.validHandles,
      prohibitedRules: (params.rules?.prohibitedContent || []).map((p) => p.text),
    }).catch(() => ({ decisions: new Map(), calledGemini: false }));

    if (judgeResult.calledGemini) {
      geminiCallCount += 1;
      survivingVideos = survivingVideos
        .filter((v) => {
          if (v.isManualLink) return true;
          const decision = judgeResult.decisions.get(v.id);
          return !decision || decision.keep;
        })
        .map((v) => {
          const decision = judgeResult.decisions.get(v.id);
          if (decision && decision.reason && !v.isManualLink) {
            return {
              ...v,
              matchExplanation: `${v.matchExplanation} | AI Judge: ${decision.reason}`,
            };
          }
          return v;
        });
    }
  }

  // Strict final ranking by views descending + repeat creator upload deduplication -> Top 5
  const seenFinalFingerprints = new Set<string>();
  const finalSorted = [...survivingVideos]
    .sort((a, b) => {
      if (b.views !== a.views) return b.views - a.views;
      return Number(Boolean(b.isManualLink)) - Number(Boolean(a.isManualLink));
    })
    .filter((v) => {
      const fp = computeCreatorCaptionFingerprint(v);
      if (seenFinalFingerprints.has(fp)) return false;
      seenFinalFingerprints.add(fp);
      return true;
    });

  const finalTop5 = finalSorted.slice(0, 5);
  const allPlatformsList: PlatformStats['platform'][] = [
    'TikTok',
    'YouTube Shorts',
    'Instagram Reels',
  ];

  const finalBestViews = finalTop5[0]?.views ?? 0;
  const finalViewsToBeat5th =
    finalTop5.length >= 5
      ? finalTop5[4].views
      : finalTop5[finalTop5.length - 1]?.views ?? 0;
  let finalMedianViews = 0;
  if (finalTop5.length > 0) {
    const mid = Math.floor(finalTop5.length / 2);
    finalMedianViews =
      finalTop5.length % 2 === 1
        ? finalTop5[mid].views
        : Math.round((finalTop5[mid - 1].views + finalTop5[mid].views) / 2);
  }
  const finalPositive = finalTop5.filter((v) => v.views > 0);
  const finalAvgEngagement =
    finalPositive.length > 0
      ? Number(
          (
            finalPositive.reduce((acc, v) => acc + v.engagementRate, 0) /
            finalPositive.length
          ).toFixed(1)
        )
      : 0;

  const providerMap = new Map<
    PlatformStats['platform'],
    {
      status: PlatformStats['status'];
      discoverySource?: PlatformStats['discoverySource'];
      quotaLimited?: boolean;
      fallbackReason?: string;
      errorMessage?: string;
      rawFoundCount: number;
    }
  >([
    [
      'YouTube Shorts',
      {
        status: ytRes.status,
        discoverySource: ytRes.discoverySource,
        fallbackReason: ytRes.fallbackReason,
        errorMessage: sanitizeProviderError(ytRes.errorMessage),
        rawFoundCount: ytRes.candidates.length,
      },
    ],
    [
      'TikTok',
      {
        status: ttRes.status,
        discoverySource: ttRes.discoverySource,
        quotaLimited: ttRes.quotaLimited,
        fallbackReason: ttRes.fallbackReason,
        errorMessage: sanitizeProviderError(ttRes.errorMessage),
        rawFoundCount: ttRes.candidates.length,
      },
    ],
    [
      'Instagram Reels',
      {
        status: igRes.status,
        discoverySource: igRes.discoverySource,
        quotaLimited: igRes.quotaLimited,
        fallbackReason: igRes.fallbackReason,
        errorMessage: sanitizeProviderError(igRes.errorMessage),
        rawFoundCount: igRes.candidates.length,
      },
    ],
  ]);

  const syncedStats: PlatformStats[] = allPlatformsList.map((platform) => {
    const matchedSubset = finalTop5.filter((v) => v.platform === platform);
    const baseFound = combined.filter((c) => c.platform === platform).length;
    const info = providerMap.get(platform);
    if (!info) {
      return {
        platform,
        status: 'done',
        foundCount: baseFound,
        matchedTagsDateCount: matchedSubset.length,
        passedFullBriefCount: matchedSubset.filter(
          (v) => v.verificationTier === 'full_brief_match'
        ).length,
      };
    }
    if (info.status === 'skipped') {
      return {
        platform,
        status: 'skipped',
        foundCount: 0,
        matchedTagsDateCount: 0,
        passedFullBriefCount: 0,
        discoverySource: info.discoverySource,
        ...(info.fallbackReason ? { fallbackReason: info.fallbackReason } : {}),
      };
    }
    const foundCount = Math.max(baseFound, info.rawFoundCount);
    return {
      platform,
      status: info.status,
      foundCount,
      matchedTagsDateCount: matchedSubset.length,
      passedFullBriefCount: matchedSubset.filter(
        (v) => v.verificationTier === 'full_brief_match'
      ).length,
      discoverySource: info.discoverySource,
      ...(info.quotaLimited ? { quotaLimited: true } : {}),
      ...(info.fallbackReason ? { fallbackReason: info.fallbackReason } : {}),
      ...(foundCount === 0 && info.status !== 'done' && info.errorMessage
        ? { errorMessage: info.errorMessage }
        : {}),
    };
  });

  const platformDiagnostics: { tiktok?: string; youtube?: string; instagram?: string } = {};
  if (allowTikTok) {
    if (!apifyToken) platformDiagnostics.tiktok = 'Missing APIFY_TOKEN active webhook fallback';
    else if (ttRes.candidates.length === 0) platformDiagnostics.tiktok = ttRes.fallbackReason || 'No matching TikTok posts found';
  }
  if (allowInstagram) {
    if (!apifyToken) platformDiagnostics.instagram = 'Missing APIFY_TOKEN active webhook fallback';
    else if (igRes.candidates.length === 0) platformDiagnostics.instagram = igRes.fallbackReason || 'No matching Instagram Reels posts found';
  }
  if (allowYoutube) {
    if (ytRes.candidates.length === 0) {
      platformDiagnostics.youtube =
        ytRes.errorMessage || ytRes.fallbackReason || 'No matching YouTube Shorts found';
    }
  }

  return {
    videos: finalTop5,
    platformStats: syncedStats,
    kpis: {
      viewsToBeat5th: finalViewsToBeat5th,
      medianViews: finalMedianViews,
      bestVideoViews: finalBestViews,
      avgEngagement: finalAvgEngagement,
    },
    queriesUsed: queries,
    geminiCallCount,
    platformDiagnostics,
  };
}

export function extractHandlesFromVideoUrls(urls: string[]): string[] {
  const seen = new Set<string>();
  const handles: string[] = [];
  for (const raw of urls) {
    if (!raw || typeof raw !== 'string') continue;
    try {
      const parsed = new URL(raw.trim());
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
      const ttOrYtMatch = parsed.pathname.match(/\/@([A-Za-z0-9._-]{2,40})(?:\/|$)/);
      if (ttOrYtMatch?.[1] && (host.includes('tiktok.com') || host.includes('youtube.com'))) {
        const bare = ttOrYtMatch[1].replace(/^@+/, '').trim();
        const lower = bare.toLowerCase();
        if (
          bare.length >= 2 &&
          lower !== 'creator' &&
          lower !== 'user' &&
          lower !== 'username' &&
          !isDomainLikeHandle(bare) &&
          !seen.has(lower)
        ) {
          seen.add(lower);
          handles.push(bare);
        }
      }
      if (host.includes('instagram.com')) {
        const igMatch = parsed.pathname.match(/^\/([A-Za-z0-9._-]{2,40})\/(?:reel|reels|p)\//i);
        if (igMatch?.[1]) {
          const bare = igMatch[1].replace(/^@+/, '').trim();
          const lower = bare.toLowerCase();
          if (
            bare.length >= 2 &&
            !['reel', 'reels', 'p', 'explore', 'stories', 'accounts'].includes(lower) &&
            !isDomainLikeHandle(bare) &&
            !seen.has(lower)
          ) {
            seen.add(lower);
            handles.push(bare);
          }
        }
      }
    } catch {
      // Ignore invalid URL
    }
  }
  return handles;
}

export async function fetchManualVideoMetadata(
  videoUrl: string,
  campaignId: string,
  systemConfig?: SystemConfig
): Promise<RawCandidate> {
  const cleanUrl = videoUrl.trim();
  const parsed = new URL(cleanUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http/https video URLs are supported.');
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  let platform: CandidateVideo['platform'] = 'YouTube Shorts';
  if (host.includes('tiktok.com')) platform = 'TikTok';
  else if (host.includes('instagram.com')) platform = 'Instagram Reels';

  // Immediately extract @handle from URL path so it never falls back to @creator even if oEmbed fails
  const pathHandleMatch = parsed.pathname.match(/\/@([A-Za-z0-9._-]{2,40})(?:\/|$)/);
  const igPathHandleMatch =
    platform === 'Instagram Reels'
      ? parsed.pathname.match(/^\/([A-Za-z0-9._-]{2,40})\/(?:reel|reels|p)\//i)
      : null;
  const igHandleCandidate =
    igPathHandleMatch?.[1] &&
    !['reel', 'reels', 'p', 'explore', 'stories', 'accounts'].includes(
      igPathHandleMatch[1].toLowerCase()
    )
      ? igPathHandleMatch[1]
      : '';
  const initialHandleBare = pathHandleMatch?.[1] || igHandleCandidate;

  let authorHandle = initialHandleBare ? `@${initialHandleBare}` : '@creator';
  let channelName = initialHandleBare || '';
  let caption = '';
  let thumbnailUrl: string | undefined;
  let publishedAt: string | undefined =
    platform === 'TikTok' ? parseTikTokSnowflakeIso(cleanUrl) || undefined : undefined;
  let views = 0;
  let likes = 0;
  let comments = 0;

  if (platform === 'TikTok') {
    // 1. Try TikWM first for full caption, exact views/likes/comments, create_time, and author unique_id
    try {
      const tikwmResp = await fetch(
        `https://www.tikwm.com/api/?url=${encodeURIComponent(cleanUrl)}`,
        {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        }
      );
      if (tikwmResp.ok) {
        const json = (await tikwmResp.json()) as {
          code?: number;
          data?: {
            title?: string;
            play_count?: number;
            digg_count?: number;
            comment_count?: number;
            create_time?: number;
            cover?: string;
            origin_cover?: string;
            author?: {
              unique_id?: string;
              nickname?: string;
            };
          };
        };
        if (json.code === 0 && json.data) {
          const d = json.data;
          if (typeof d.title === 'string' && d.title.trim()) {
            caption = decodeHtmlAndEscapes(d.title).trim();
          }
          if (d.author?.unique_id && authorHandle === '@creator') {
            authorHandle = `@${d.author.unique_id.replace(/^@+/, '')}`;
          }
          if (d.author?.nickname) {
            channelName = decodeHtmlAndEscapes(d.author.nickname).trim();
          } else if (d.author?.unique_id && !channelName) {
            channelName = d.author.unique_id.replace(/^@+/, '');
          }
          if (typeof d.create_time === 'number' && d.create_time > 1_400_000_000) {
            publishedAt = new Date(d.create_time * 1000).toISOString();
          }
          if (typeof d.play_count === 'number' && d.play_count > views) {
            views = Math.round(d.play_count);
          }
          if (typeof d.digg_count === 'number' && d.digg_count > likes) {
            likes = Math.round(d.digg_count);
          }
          if (typeof d.comment_count === 'number' && d.comment_count > comments) {
            comments = Math.round(d.comment_count);
          }
          thumbnailUrl = d.cover || d.origin_cover || thumbnailUrl;
        }
      }
    } catch {
      // Fallback to TikTok oEmbed below
    }

    // 2. Fallback to TikTok oEmbed if caption or thumbnail or handle still missing
    if (!caption || !thumbnailUrl || authorHandle === '@creator') {
      try {
        const resp = await fetch(
          `https://www.tiktok.com/oembed?url=${encodeURIComponent(cleanUrl)}`,
          {
            headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
            signal: AbortSignal.timeout(8000),
          }
        );
        if (resp.ok) {
          const json = (await resp.json()) as {
            title?: string;
            author_name?: string;
            author_unique_id?: string;
            author_url?: string;
            thumbnail_url?: string;
          };
          if (!caption && typeof json.title === 'string' && json.title.trim()) {
            caption = decodeHtmlAndEscapes(json.title).trim();
          }
          const oembedHandleMatch = json.author_url?.match(/\/@([A-Za-z0-9._-]{2,40})/);
          const resolvedHandle =
            json.author_unique_id?.replace(/^@+/, '') || oembedHandleMatch?.[1] || '';
          if (authorHandle === '@creator' && resolvedHandle) {
            authorHandle = `@${resolvedHandle}`;
          } else if (authorHandle === '@creator' && json.author_name) {
            authorHandle = json.author_name.startsWith('@')
              ? json.author_name
              : `@${json.author_name.replace(/\s+/g, '')}`;
          }
          if (!channelName && json.author_name) {
            channelName = decodeHtmlAndEscapes(json.author_name).trim();
          }
          if (!thumbnailUrl && json.thumbnail_url) {
            thumbnailUrl = json.thumbnail_url;
          }
        }
      } catch {
        // Keep parsed URL handle and snowflake timestamp
      }
    }
  } else if (platform === 'Instagram Reels') {
    const shortcode = extractInstagramShortcode(cleanUrl);
    if (shortcode) {
      try {
        const resp = await fetch(
          `https://www.instagram.com/reel/${shortcode}/embed/captioned/`,
          {
            headers: { 'User-Agent': BROWSER_UA },
            signal: AbortSignal.timeout(8000),
          }
        );
        if (resp.ok) {
          const html = await resp.text();
          const details = parseInstagramEmbedDetails(html);
          if (details.caption) caption = details.caption;
          if (details.authorHandle && details.authorHandle !== '@creator') {
            authorHandle = details.authorHandle;
            if (!channelName) channelName = details.authorHandle.replace(/^@+/, '');
          }
          if (details.publishedAt) publishedAt = details.publishedAt;
          if (details.views > views) views = details.views;
          if (details.likes > likes) likes = details.likes;
          if (details.thumbnailUrl) thumbnailUrl = details.thumbnailUrl;
        }
      } catch {
        // Ignore network failure
      }
    }
  } else {
    // YouTube Shorts: try YouTube Data API v3 first if key available, then oEmbed + watch HTML
    const videoId = extractYouTubeVideoId(cleanUrl);
    const ytKey =
      decryptSecret(systemConfig?.youtubeApiKeyEncrypted) || process.env.YOUTUBE_API_KEY;
    if (videoId && ytKey) {
      try {
        const apiUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
        apiUrl.searchParams.set('part', 'snippet,statistics');
        apiUrl.searchParams.set('id', videoId);
        apiUrl.searchParams.set('key', ytKey);
        const resp = await fetch(apiUrl.toString(), { signal: AbortSignal.timeout(8000) });
        if (resp.ok) {
          const data = (await resp.json()) as {
            items?: {
              snippet?: {
                title?: string;
                description?: string;
                channelTitle?: string;
                publishedAt?: string;
                thumbnails?: { high?: { url?: string }; medium?: { url?: string } };
              };
              statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
            }[];
          };
          const item = data.items?.[0];
          if (item?.snippet) {
            const snippetTitle = item.snippet.title?.trim() || '';
            const snippetDesc = item.snippet.description?.trim() || '';
            caption = [snippetTitle, snippetDesc].filter(Boolean).join(' ').slice(0, 320);
            if (item.snippet.channelTitle) {
              channelName = item.snippet.channelTitle.trim();
              if (authorHandle === '@creator') {
                authorHandle = `@${channelName.replace(/\s+/g, '')}`;
              }
            }
            if (item.snippet.publishedAt) publishedAt = item.snippet.publishedAt;
            thumbnailUrl =
              item.snippet.thumbnails?.high?.url || item.snippet.thumbnails?.medium?.url;
          }
          if (item?.statistics) {
            views = Math.max(views, parseInt(item.statistics.viewCount || '0', 10) || 0);
            likes = Math.max(likes, parseInt(item.statistics.likeCount || '0', 10) || 0);
            comments = Math.max(comments, parseInt(item.statistics.commentCount || '0', 10) || 0);
          }
        }
      } catch {
        // Fallback to oEmbed + watch page
      }
    }

    if (!caption || !thumbnailUrl || authorHandle === '@creator') {
      try {
        const resp = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(cleanUrl)}&format=json`,
          { signal: AbortSignal.timeout(8000) }
        );
        if (resp.ok) {
          const json = (await resp.json()) as {
            title?: string;
            author_name?: string;
            author_url?: string;
            thumbnail_url?: string;
          };
          if (!caption && json.title) caption = decodeHtmlAndEscapes(json.title).trim();
          const urlAt = json.author_url?.match(/\/@([A-Za-z0-9._-]{2,40})/);
          if (authorHandle === '@creator') {
            if (urlAt?.[1]) {
              authorHandle = `@${urlAt[1]}`;
            } else if (json.author_name) {
              authorHandle = json.author_name.startsWith('@')
                ? json.author_name
                : `@${json.author_name.replace(/\s+/g, '')}`;
            }
          }
          if (!channelName && json.author_name) {
            channelName = decodeHtmlAndEscapes(json.author_name).trim();
          }
          if (!thumbnailUrl && json.thumbnail_url) thumbnailUrl = json.thumbnail_url;
        }
      } catch {
        // Ignore oEmbed failure
      }
    }

    if (videoId && (views <= 0 || !publishedAt)) {
      try {
        const watchResp = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
          headers: { 'User-Agent': BROWSER_UA },
          signal: AbortSignal.timeout(8000),
        });
        if (watchResp.ok) {
          const html = await watchResp.text();
          if (views <= 0) {
            const viewMatch = html.match(/"viewCount"\s*:\s*"?(\d+)"?/);
            if (viewMatch?.[1]) views = Math.max(0, parseInt(viewMatch[1], 10) || 0);
          }
          if (!publishedAt) {
            const dateMatch =
              html.match(/"publishDate"\s*:\s*"([^"]+)"/) ||
              html.match(/"uploadDate"\s*:\s*"([^"]+)"/);
            if (dateMatch?.[1]) {
              const ms = Date.parse(dateMatch[1]);
              if (Number.isFinite(ms)) publishedAt = new Date(ms).toISOString();
            }
          }
        }
      } catch {
        // Ignore watch page failure
      }
    }
  }

  const finalCaption =
    caption.trim() ||
    (authorHandle !== '@creator'
      ? `${platform} clip by ${authorHandle}`
      : `${platform} reference clip`);
  const hashtags = Array.from(new Set(finalCaption.match(/#[A-Za-z0-9_]+/g) || []));

  return {
    id: `man_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    campaignId,
    platform,
    authorHandle,
    channelName,
    videoUrl: cleanUrl,
    thumbnailUrl,
    title: finalCaption,
    description: finalCaption,
    tags: hashtags,
    caption: finalCaption,
    hashtags,
    publishedAt: publishedAt || new Date().toISOString(),
    views,
    likes,
    comments,
    isManualLink: true,
  };
}

export async function fetchLivePostMetrics(
  postUrl: string,
  systemConfig: SystemConfig
): Promise<{
  platform: 'tiktok' | 'youtube' | 'instagram';
  views: number;
  likes: number;
  syncedLive: boolean;
  authorHandle?: string;
  channelId?: string;
}> {
  const parsed = new URL(postUrl.trim());
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  let platform: 'tiktok' | 'youtube' | 'instagram' = 'tiktok';
  if (host.includes('youtube.com') || host === 'youtu.be') {
    platform = 'youtube';
  } else if (host.includes('instagram.com') || host === 'instagr.am') {
    platform = 'instagram';
  }

  if (platform === 'youtube') {
    const videoId = extractYouTubeVideoId(postUrl);
    const ytKey =
      decryptSecret(systemConfig.youtubeApiKeyEncrypted) ||
      process.env.YOUTUBE_API_KEY;
    if (videoId && ytKey) {
      try {
        const apiUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
        apiUrl.searchParams.set('part', 'snippet,statistics');
        apiUrl.searchParams.set('id', videoId);
        apiUrl.searchParams.set('key', ytKey);
        const resp = await fetch(apiUrl.toString(), {
          signal: AbortSignal.timeout(8000),
        });
        if (resp.ok) {
          const data = (await resp.json()) as {
            items?: {
              snippet?: { channelId?: string; channelTitle?: string };
              statistics?: { viewCount?: string; likeCount?: string };
            }[];
          };
          const item = data.items?.[0];
          const stats = item?.statistics;
          const channelId = item?.snippet?.channelId;
          let authorHandle: string | undefined;
          if (channelId) {
            try {
              const chUrl = new URL('https://www.googleapis.com/youtube/v3/channels');
              chUrl.searchParams.set('part', 'snippet');
              chUrl.searchParams.set('id', channelId);
              chUrl.searchParams.set('key', ytKey);
              const chResp = await fetch(chUrl.toString(), {
                signal: AbortSignal.timeout(5000),
              });
              if (chResp.ok) {
                const chData = (await chResp.json()) as {
                  items?: { snippet?: { customUrl?: string } }[];
                };
                const customUrl = chData.items?.[0]?.snippet?.customUrl;
                if (customUrl) {
                  authorHandle = customUrl.replace(/^@+/, '').toLowerCase();
                }
              }
            } catch {
              // Best-effort customUrl lookup
            }
          }
          if (stats) {
            return {
              platform,
              views: Math.max(0, parseInt(stats.viewCount || '0', 10) || 0),
              likes: Math.max(0, parseInt(stats.likeCount || '0', 10) || 0),
              syncedLive: true,
              ...(authorHandle ? { authorHandle } : {}),
              ...(channelId ? { channelId } : {}),
            };
          }
        }
      } catch {
        // Fallback to watch page scrape below
      }
    }

    if (videoId) {
      try {
        const resp = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
          headers: {
            'User-Agent': BROWSER_UA,
          },
          signal: AbortSignal.timeout(8000),
        });
        if (resp.ok) {
          const html = await resp.text();
          const viewMatch = html.match(/"viewCount"\s*:\s*"?(\d+)"?/);
          const handleMatch =
            html.match(/"canonicalBaseUrl"\s*:\s*"\/@([a-zA-Z0-9_.-]+)"/i) ||
            html.match(/"ownerProfileUrl"\s*:\s*"https?:\/\/(?:www\.)?youtube\.com\/@([a-zA-Z0-9_.-]+)"/i);
          const channelIdMatch =
            html.match(/"channelId"\s*:\s*"(UC[a-zA-Z0-9_-]+)"/) ||
            html.match(/"externalChannelId"\s*:\s*"(UC[a-zA-Z0-9_-]+)"/);
          const authorHandle = handleMatch?.[1]?.toLowerCase();
          const channelId = channelIdMatch?.[1];
          if (viewMatch?.[1]) {
            return {
              platform,
              views: Math.max(0, parseInt(viewMatch[1], 10) || 0),
              likes: 0,
              syncedLive: true,
              ...(authorHandle ? { authorHandle } : {}),
              ...(channelId ? { channelId } : {}),
            };
          }
        }
      } catch {
        // Ignore network failure
      }
    }
  } else if (platform === 'tiktok') {
    try {
      const resp = await fetch(
        `https://www.tikwm.com/api/?url=${encodeURIComponent(postUrl)}`,
        {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        }
      );
      if (resp.ok) {
        const json = (await resp.json()) as {
          code?: number;
          data?: {
            play_count?: number;
            digg_count?: number;
            author?: { unique_id?: string };
          };
        };
        if (json.code === 0 && json.data) {
          const authorHandle = json.data.author?.unique_id
            ?.trim()
            .replace(/^@+/, '')
            .toLowerCase();
          return {
            platform,
            views: Math.max(0, Number(json.data.play_count) || 0),
            likes: Math.max(0, Number(json.data.digg_count) || 0),
            syncedLive: true,
            ...(authorHandle ? { authorHandle } : {}),
          };
        }
      }
    } catch {
      // Ignore network failure
    }
  } else if (platform === 'instagram') {
    const shortcode = extractInstagramShortcode(postUrl);
    if (shortcode) {
      try {
        const resp = await fetch(
          `https://www.instagram.com/reel/${shortcode}/embed/captioned/`,
          {
            headers: {
              'User-Agent': BROWSER_UA,
            },
            signal: AbortSignal.timeout(8000),
          }
        );
        if (resp.ok) {
          const html = await resp.text();
          const playMatch = html.match(/"video_play_count"\s*:\s*(\d+)/);
          const viewMatch = html.match(/"video_view_count"\s*:\s*(\d+)/);
          const likeMatch = html.match(
            /"edge_media_preview_like"\s*:\s*\{\s*"count"\s*:\s*(\d+)/
          );
          const userMatch =
            html.match(/"owner"\s*:\s*\{[^}]*"username"\s*:\s*"([a-zA-Z0-9_.-]+)"/i) ||
            html.match(/class="UsernameText"[^>]*>@?([a-zA-Z0-9_.-]+)</i) ||
            html.match(/"username"\s*:\s*"([a-zA-Z0-9_.-]+)"/i);
          const authorHandle = userMatch?.[1]?.trim().replace(/^@+/, '').toLowerCase();
          const views = Number(playMatch?.[1] || viewMatch?.[1] || 0);
          const likes = Number(likeMatch?.[1] || 0);
          if (views > 0 || likes > 0 || authorHandle) {
            return {
              platform,
              views,
              likes,
              syncedLive: views > 0 || likes > 0,
              ...(authorHandle ? { authorHandle } : {}),
            };
          }
        }
      } catch {
        // Ignore network failure
      }
    }
  }

  return {
    platform,
    views: 0,
    likes: 0,
    syncedLive: false,
  };
}

export interface BatchSyncMetricResult {
  platform: 'tiktok' | 'youtube' | 'instagram';
  views: number;
  likes: number;
  syncedLive: boolean;
}

function classifyPostUrlPlatform(
  postUrl: string
): 'tiktok' | 'youtube' | 'instagram' {
  try {
    const host = new URL(postUrl.trim()).hostname.toLowerCase().replace(/^www\./, '');
    if (host.includes('youtube.com') || host === 'youtu.be') return 'youtube';
    if (host.includes('instagram.com') || host === 'instagr.am') return 'instagram';
  } catch {
    // Fallback to tiktok if malformed
  }
  return 'tiktok';
}

function extractTikTokVideoId(rawUrl: string): string | null {
  const match = rawUrl.match(/\/video\/(\d{6,})/i);
  return match?.[1] || null;
}

/**
 * Batches view/like sync across user clips by platform:
 * - YouTube: free YouTube Data API v3 batched (50 IDs per request)
 * - TikTok: single Apify run per batch (clockworks~tiktok-scraper postURLs) with TikWM fallback
 * - Instagram: single Apify run per batch (apify~instagram-reel-scraper directUrls) with embed fallback
 */
export async function batchSyncPostMetrics(
  postUrls: string[],
  systemConfig: SystemConfig,
  options?: { apifyRunner?: ApifyRunnerFn }
): Promise<Map<string, BatchSyncMetricResult>> {
  const results = new Map<string, BatchSyncMetricResult>();
  const uniqueUrls = Array.from(
    new Set(postUrls.map((u) => u.trim()).filter(Boolean))
  );
  if (uniqueUrls.length === 0) return results;

  const youtubeUrls: string[] = [];
  const tiktokUrls: string[] = [];
  const instagramUrls: string[] = [];

  for (const url of uniqueUrls) {
    const p = classifyPostUrlPlatform(url);
    if (p === 'youtube') youtubeUrls.push(url);
    else if (p === 'instagram') instagramUrls.push(url);
    else tiktokUrls.push(url);
  }

  const apifyToken =
    decryptSecret(systemConfig.apifyApiTokenEncrypted) ||
    process.env.APIFY_API_TOKEN;
  const ytKey =
    decryptSecret(systemConfig.youtubeApiKeyEncrypted) ||
    process.env.YOUTUBE_API_KEY;
  const runApify = options?.apifyRunner || runApifyActorAsyncWithPolling;

  // 1. YouTube Batch (free YouTube Data API v3)
  if (youtubeUrls.length > 0) {
    const urlByVideoId = new Map<string, string[]>();
    for (const u of youtubeUrls) {
      const vid = extractYouTubeVideoId(u);
      if (vid) {
        const list = urlByVideoId.get(vid) || [];
        list.push(u);
        urlByVideoId.set(vid, list);
      }
    }
    const allIds = Array.from(urlByVideoId.keys());
    if (ytKey && allIds.length > 0) {
      for (let i = 0; i < allIds.length; i += 50) {
        const chunk = allIds.slice(i, i + 50);
        try {
          const apiUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
          apiUrl.searchParams.set('part', 'statistics');
          apiUrl.searchParams.set('id', chunk.join(','));
          apiUrl.searchParams.set('key', ytKey);
          const resp = await fetch(apiUrl.toString(), {
            signal: AbortSignal.timeout(10000),
          });
          if (resp.ok) {
            const data = (await resp.json()) as {
              items?: { id?: string; statistics?: { viewCount?: string; likeCount?: string } }[];
            };
            for (const item of data.items || []) {
              if (!item.id || !item.statistics) continue;
              const views = Math.max(0, parseInt(item.statistics.viewCount || '0', 10) || 0);
              const likes = Math.max(0, parseInt(item.statistics.likeCount || '0', 10) || 0);
              for (const u of urlByVideoId.get(item.id) || []) {
                results.set(u, {
                  platform: 'youtube',
                  views,
                  likes,
                  syncedLive: true,
                });
              }
            }
          }
        } catch {
          // Fall through to individual watch-page fallback
        }
      }
    }

    for (const u of youtubeUrls) {
      if (!results.has(u)) {
        try {
          results.set(u, await fetchLivePostMetrics(u, systemConfig));
        } catch {
          results.set(u, { platform: 'youtube', views: 0, likes: 0, syncedLive: false });
        }
      }
    }
  }

  // 2. TikTok Batch (1 Apify run for all TikTok URLs, fallback to TikWM)
  if (tiktokUrls.length > 0) {
    if (apifyToken) {
      try {
        const apifyRes = await runApify({
          actorId: 'clockworks~tiktok-scraper',
          token: apifyToken,
          input: {
            postURLs: tiktokUrls,
            resultsPerPage: Math.min(50, Math.max(tiktokUrls.length, 1)),
            resultsLimit: Math.min(50, Math.max(tiktokUrls.length, 1)),
            maxItems: Math.min(50, Math.max(tiktokUrls.length, 1)),
            shouldDownloadVideos: false,
          },
          maxWaitMs: 50_000,
        });

        for (const item of apifyRes.items) {
          const itemUrl = String(item.webVideoUrl || item.url || '').trim();
          const itemVid =
            String(item.id || '').trim() || extractTikTokVideoId(itemUrl) || '';
          const views = Math.max(
            0,
            Number(item.playCount || item.videoPlayCount || item.viewsCount || 0)
          );
          const likes = Math.max(
            0,
            Number(item.diggCount || item.likesCount || 0)
          );

          for (const targetUrl of tiktokUrls) {
            const targetVid = extractTikTokVideoId(targetUrl);
            const isMatch =
              (itemUrl &&
                itemUrl.split('?')[0].toLowerCase() ===
                  targetUrl.split('?')[0].toLowerCase()) ||
              (itemVid && targetVid && itemVid === targetVid);
            if (isMatch && (views > 0 || likes > 0)) {
              results.set(targetUrl, {
                platform: 'tiktok',
                views,
                likes,
                syncedLive: true,
              });
            }
          }
        }
      } catch {
        // Fall through to TikWM fallback
      }
    }

    for (const u of tiktokUrls) {
      if (!results.has(u)) {
        try {
          results.set(u, await fetchLivePostMetrics(u, systemConfig));
        } catch {
          results.set(u, { platform: 'tiktok', views: 0, likes: 0, syncedLive: false });
        }
      }
    }
  }

  // 3. Instagram Batch (1 Apify run for all IG URLs, fallback to Instagram embed)
  if (instagramUrls.length > 0) {
    if (apifyToken) {
      try {
        const apifyRes = await runApify({
          actorId: 'apify~instagram-reel-scraper',
          token: apifyToken,
          input: {
            directUrls: instagramUrls,
            resultsLimit: Math.min(50, Math.max(instagramUrls.length, 1)),
            maxItems: Math.min(50, Math.max(instagramUrls.length, 1)),
          },
          maxWaitMs: 50_000,
        });

        for (const item of apifyRes.items) {
          const itemUrl = String(item.url || item.postUrl || '').trim();
          const itemShortcode =
            String(item.shortCode || '').trim() ||
            extractInstagramShortcode(itemUrl) ||
            '';
          const views = Math.max(
            0,
            Number(
              item.videoPlayCount ??
                item.playCount ??
                item.videoViewCount ??
                item.viewCount ??
                item.viewsCount ??
                0
            )
          );
          const likes = Math.max(0, Number(item.likesCount || item.diggCount || 0));

          for (const targetUrl of instagramUrls) {
            const targetShortcode = extractInstagramShortcode(targetUrl);
            const isMatch =
              (itemUrl &&
                itemUrl.split('?')[0].toLowerCase() ===
                  targetUrl.split('?')[0].toLowerCase()) ||
              (itemShortcode && targetShortcode && itemShortcode === targetShortcode);
            if (isMatch && (views > 0 || likes > 0)) {
              results.set(targetUrl, {
                platform: 'instagram',
                views,
                likes,
                syncedLive: true,
              });
            }
          }
        }
      } catch {
        // Fall through to IG embed fallback
      }
    }

    for (const u of instagramUrls) {
      if (!results.has(u)) {
        try {
          results.set(u, await fetchLivePostMetrics(u, systemConfig));
        } catch {
          results.set(u, { platform: 'instagram', views: 0, likes: 0, syncedLive: false });
        }
      }
    }
  }

  return results;
}

