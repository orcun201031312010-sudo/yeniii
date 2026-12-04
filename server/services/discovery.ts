import crypto from 'node:crypto';
import type {
  CampaignRules,
  CandidateVideo,
  PlatformStats,
  ProvidedMaterial,
  SystemConfig,
} from '../../shared/types';
import {
  buildDiscoveryQueries,
  cleanDiscoveryKeyword,
  decodeHtmlAndEscapes,
  extractCampaignSubjects,
  extractInstagramShortcode,
  extractYouTubeVideoId,
  filterRelevantCandidateVideos,
  isGenericBroadHashtag,
  isQueryAnchoredToTerms,
  isValidVideoPostUrl,
  normalizeApifyActorId,
  sanitizeHashtagList,
  selectTop5CompliantVideos,
} from '../../shared/engine';
import { decryptSecret } from '../vault';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

type RawCandidate = Omit<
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
    // Valid TikTok timestamps: 2016-01-01 to 2035-01-01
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
    const parsed = Date.parse(`${monthDateMatch[1]} ${monthDateMatch[2]}, ${monthDateMatch[3]} UTC`);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  const relMatch = cleaned.match(/\b(\d+)\s+(day|days|week|weeks|hour|hours)\s+ago\b/i);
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

  // DuckDuckGo HTML result blocks
  const ddgBlockRx =
    /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>([\s\S]{0,900}?)(?=<div[^>]+class="[^"]*result\b|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = ddgBlockRx.exec(cleanHtml)) !== null) {
    const snippetMatch = m[3].match(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/i);
    pushIfValid(m[1], m[2], snippetMatch?.[1] || m[3]);
  }

  // Bing HTML result blocks
  const bingBlockRx =
    /<li[^>]+class="[^"]*b_algo[^"]*"[^>]*>[\s\S]*?<h2[^>]*>[\s\S]*?<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/h2>([\s\S]{0,1000}?)<\/li>/gi;
  while ((m = bingBlockRx.exec(cleanHtml)) !== null) {
    const pMatch = m[3].match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    pushIfValid(m[1], m[2], pMatch?.[1] || m[3]);
  }

  // Fallback raw URL scan across anchor tags / text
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

  return {
    views: Number.isFinite(views) ? views : 0,
    likes: Number.isFinite(likes) ? likes : 0,
    caption: caption.trim(),
    authorHandle,
    publishedAt,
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
  primarySubject: string;
  anchorTerms: string[];
  queries: string[];
  handles: string[];
}): Promise<RawCandidate[]> {
  const subject =
    params.primarySubject ||
    params.queries.find((q) => isQueryAnchoredToTerms(q, params.anchorTerms)) ||
    '';
  const searchTerms = Array.from(
    new Set(
      [
        subject,
        subject ? `${subject} clips` : '',
        ...params.queries.filter((q) =>
          params.anchorTerms.length > 0
            ? isQueryAnchoredToTerms(q, params.anchorTerms)
            : !q.startsWith('#') || !isGenericBroadHashtag(q)
        ),
        ...params.handles,
      ].filter((s) => s && s.trim().length >= 2)
    )
  ).slice(0, 4);
  if (searchTerms.length === 0) return [];

  const candidates: RawCandidate[] = [];
  const seenUrls = new Set<string>();

  const pushCandidate = (cand: RawCandidate) => {
    if (!isValidVideoPostUrl(cand.videoUrl, 'TikTok')) return;
    if (seenUrls.has(cand.videoUrl)) return;
    seenUrls.add(cand.videoUrl);
    candidates.push(cand);
  };

  // Source 1: TikWM public search endpoint (returns real play_count, create_time, caption, author)
  for (const kw of searchTerms.slice(0, 3)) {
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
            author?: { unique_id?: string };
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
        const caption = decodeHtmlAndEscapes(String(v.title || '')).trim();
        const hashtags = sanitizeHashtagList(
          caption.match(/#[A-Za-z][A-Za-z0-9_]{1,40}/g) || []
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
          videoUrl,
          thumbnailUrl: typeof v.cover === 'string' ? v.cover : undefined,
          caption: caption.slice(0, 600),
          hashtags,
          publishedAt,
          views: Math.max(0, Number(v.play_count) || 0),
          likes: Math.max(0, Number(v.digg_count) || 0),
          comments: Math.max(0, Number(v.comment_count) || 0),
        });
      }
      if (candidates.length >= 15) break;
    } catch {
      // Continue to web search fallback
    }
  }

  // Source 2: Targeted site:tiktok.com web search + TikWM/oEmbed enrichment
  if (candidates.length < 5 && subject) {
    const webQueries = [
      `site:tiktok.com "${subject}" video`,
      ...params.handles.slice(0, 2).map((h) => `site:tiktok.com/${h} "${subject}"`),
    ];
    const hitMap = new Map<string, SearchHit>();
    for (const wq of webQueries) {
      const hits = await fetchSearchEngineHits(wq, 'TikTok');
      for (const h of hits) {
        if (!hitMap.has(h.url)) hitMap.set(h.url, h);
      }
      if (hitMap.size >= 12) break;
    }

    const hitList = Array.from(hitMap.values()).slice(0, 12);
    for (let i = 0; i < hitList.length; i += 4) {
      const batch = hitList.slice(i, i + 4);
      const enriched = await Promise.all(
        batch.map(async (hit): Promise<RawCandidate | null> => {
          const urlHandle =
            hit.url.match(/tiktok\.com\/@([A-Za-z0-9._-]+)/i)?.[1] || 'creator';
          let authorHandle = `@${urlHandle}`;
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
                  author?: { unique_id?: string };
                };
              } | null;
              if (infoJson?.code === 0 && infoJson.data) {
                if (infoJson.data.title) caption = decodeHtmlAndEscapes(infoJson.data.title);
                if (infoJson.data.author?.unique_id) {
                  authorHandle = `@${infoJson.data.author.unique_id.replace(/^@+/, '')}`;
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
                  publishedAt = new Date(infoJson.data.create_time * 1000).toISOString();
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
                if (oe?.title) caption = decodeHtmlAndEscapes(oe.title);
                if (oe?.author_name && authorHandle === '@creator') {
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
            videoUrl: hit.url,
            thumbnailUrl,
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
  primarySubject: string;
  anchorTerms: string[];
  queries: string[];
  handles: string[];
}): Promise<RawCandidate[]> {
  const subject =
    params.primarySubject ||
    params.queries.find((q) => isQueryAnchoredToTerms(q, params.anchorTerms)) ||
    '';
  if (!subject && params.handles.length === 0) return [];

  const webQueries = Array.from(
    new Set(
      [
        subject ? `site:instagram.com/reel "${subject}"` : '',
        subject ? `site:instagram.com/reels "${subject}"` : '',
        ...params.handles
          .slice(0, 2)
          .map((h) => `site:instagram.com "${h.replace(/^@/, '')}" reel`),
      ].filter(Boolean)
    )
  );

  const hitMap = new Map<string, SearchHit>();
  for (const wq of webQueries) {
    const hits = await fetchSearchEngineHits(wq, 'Instagram Reels');
    for (const h of hits) {
      if (!hitMap.has(h.url)) hitMap.set(h.url, h);
    }
    if (hitMap.size >= 14) break;
  }

  const hitList = Array.from(hitMap.values()).slice(0, 14);
  const candidates: RawCandidate[] = [];

  for (let i = 0; i < hitList.length; i += 4) {
    const batch = hitList.slice(i, i + 4);
    const enriched = await Promise.all(
      batch.map(async (hit): Promise<RawCandidate | null> => {
        const shortcode = extractInstagramShortcode(hit.url);
        if (!shortcode) return null;

        let views = parseViewCountFromText(`${hit.title} ${hit.snippet}`);
        let likes = 0;
        let caption = `${hit.title} ${hit.snippet}`.trim();
        let authorHandle = '@creator';
        let publishedAt = parseDateFromSnippet(`${hit.title} ${hit.snippet}`) || '';

        const titleHandle = hit.title.match(/@([A-Za-z0-9._-]+)/)?.[1];
        if (titleHandle) authorHandle = `@${titleHandle}`;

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
            if (parsed.caption) caption = parsed.caption;
            if (parsed.authorHandle !== '@creator') authorHandle = parsed.authorHandle;
            if (parsed.publishedAt) publishedAt = parsed.publishedAt;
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
          videoUrl: hit.url,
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

async function discoverYouTubeShorts(params: {
  campaignId: string;
  anchorTerms: string[];
  queries: string[];
  youtubeApiKey?: string;
  publishedAfter?: string;
}): Promise<{
  candidates: RawCandidate[];
  status: PlatformStats['status'];
  discoverySource: PlatformStats['discoverySource'];
  errorMessage?: string;
}> {
  const apiKey = params.youtubeApiKey || process.env.YOUTUBE_API_KEY;
  if (!apiKey) {
    return {
      candidates: [],
      status: 'skipped',
      discoverySource: 'youtube_api',
      errorMessage: 'YOUTUBE_API_KEY not configured.',
    };
  }

  let formattedPublishedAfter: string | undefined;
  if (params.publishedAfter) {
    const parsedDate = new Date(params.publishedAfter);
    if (!Number.isNaN(parsedDate.getTime())) {
      formattedPublishedAfter = `${parsedDate.toISOString().slice(0, 10)}T00:00:00Z`;
    }
  }

  const videoIds = new Set<string>();
  const anchoredQueries =
    params.anchorTerms.length > 0
      ? params.queries.filter((q) => isQueryAnchoredToTerms(q, params.anchorTerms))
      : params.queries;
  const queryList = anchoredQueries.slice(0, 4);
  if (queryList.length === 0) {
    return {
      candidates: [],
      status: 'done',
      discoverySource: 'youtube_api',
    };
  }
  let lastError: string | undefined;

  for (const q of queryList) {
    try {
      const searchUrl = new URL('https://www.googleapis.com/youtube/v3/search');
      searchUrl.searchParams.set('part', 'snippet');
      searchUrl.searchParams.set('q', q);
      searchUrl.searchParams.set('type', 'video');
      searchUrl.searchParams.set('videoDuration', 'short');
      searchUrl.searchParams.set('order', 'viewCount');
      searchUrl.searchParams.set('maxResults', '35');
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

  if (videoIds.size === 0) {
    return {
      candidates: [],
      status: lastError ? 'blocked' : 'done',
      discoverySource: 'youtube_api',
      errorMessage: lastError,
    };
  }

  try {
    const ids = Array.from(videoIds).slice(0, 45);
    const videosUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
    videosUrl.searchParams.set('part', 'snippet,statistics,contentDetails');
    videosUrl.searchParams.set('id', ids.join(','));
    videosUrl.searchParams.set('key', apiKey);

    const vResp = await fetch(videosUrl.toString(), {
      signal: AbortSignal.timeout(15000),
    });
    if (!vResp.ok) {
      return {
        candidates: [],
        status: 'blocked',
        discoverySource: 'youtube_api',
        errorMessage: `YouTube videos detail error HTTP ${vResp.status}`,
      };
    }

    const vData = (await vResp.json()) as {
      items?: {
        id: string;
        snippet?: {
          title?: string;
          description?: string;
          channelTitle?: string;
          publishedAt?: string;
          tags?: string[];
          thumbnails?: { high?: { url?: string }; default?: { url?: string } };
        };
        statistics?: {
          viewCount?: string;
          likeCount?: string;
          commentCount?: string;
        };
      }[];
    };

    const candidates: RawCandidate[] = (vData.items || []).map((item) => {
      const caption = decodeHtmlAndEscapes(
        `${item.snippet?.title || ''} ${item.snippet?.description || ''}`
      ).trim();
      const snippetTags = (item.snippet?.tags || [])
        .map((t) => `#${String(t).trim().replace(/^#+/, '').replace(/\s+/g, '')}`)
        .filter((t) => /^#[A-Za-z][A-Za-z0-9_]{1,40}$/.test(t));
      const hashtags = sanitizeHashtagList([
        ...(caption.match(/#[A-Za-z][A-Za-z0-9_]{1,40}/g) || []),
        ...snippetTags,
      ]);
      return {
        id: `yt_${item.id}`,
        campaignId: params.campaignId,
        platform: 'YouTube Shorts',
        authorHandle: `@${(item.snippet?.channelTitle || 'creator').replace(/\s+/g, '')}`,
        videoUrl: `https://www.youtube.com/shorts/${item.id}`,
        thumbnailUrl:
          item.snippet?.thumbnails?.high?.url || item.snippet?.thumbnails?.default?.url,
        caption: caption.slice(0, 600),
        hashtags,
        publishedAt: item.snippet?.publishedAt || '',
        views: parseInt(item.statistics?.viewCount || '0', 10),
        likes: parseInt(item.statistics?.likeCount || '0', 10),
        comments: parseInt(item.statistics?.commentCount || '0', 10),
      };
    });

    return { candidates, status: 'done', discoverySource: 'youtube_api' };
  } catch (err) {
    return {
      candidates: [],
      status: 'blocked',
      discoverySource: 'youtube_api',
      errorMessage: err instanceof Error ? err.message : 'YouTube detail error',
    };
  }
}

async function runApifyActorAsyncWithPolling(params: {
  actorId: string;
  token: string;
  input: Record<string, unknown>;
  maxWaitMs?: number;
}): Promise<{
  items: Record<string, unknown>[];
  errorMessage?: string;
  quotaExceeded?: boolean;
}> {
  const actorId = normalizeApifyActorId(params.actorId);
  const maxWaitMs = params.maxWaitMs ?? 55_000;
  const startedAt = Date.now();

  const startResp = await fetch(
    `https://api.apify.com/v2/acts/${encodeURIComponent(actorId)}/runs?token=${encodeURIComponent(
      params.token
    )}`,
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
      quotaExceeded: startResp.status === 402 || isApifyQuotaOrBillingError(message),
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
      `https://api.apify.com/v2/actor-runs/${encodeURIComponent(runId)}?token=${encodeURIComponent(
        params.token
      )}`,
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
    if (pollJson.data?.defaultDatasetId) datasetId = pollJson.data.defaultDatasetId;
    status = pollJson.data?.status || status;
    statusMessage = pollJson.data?.statusMessage || statusMessage;
  }

  const itemsResp = await fetch(
    `https://api.apify.com/v2/datasets/${encodeURIComponent(
      datasetId
    )}/items?token=${encodeURIComponent(params.token)}&limit=60&clean=true`,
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

function mapApifyItemsToCandidates(
  items: Record<string, unknown>[],
  campaignId: string,
  platform: 'TikTok' | 'Instagram Reels'
): RawCandidate[] {
  const candidates: RawCandidate[] = [];

  for (const item of items.slice(0, 50)) {
    if (item.error || item.errorDescription) continue;

    let videoUrl = String(
      item.webVideoUrl || item.url || item.postUrl || ''
    ).trim();

    const itemType = String(item.type || '').toLowerCase();
    const rawViews = Number(
      item.playCount ||
        item.videoPlayCount ||
        item.videoViewCount ||
        item.viewsCount ||
        0
    );
    const hasVideoStream =
      typeof item.videoUrl === 'string' && item.videoUrl.trim().length > 0;
    const isVideoItem =
      item.isVideo === true ||
      itemType === 'video' ||
      item.productType === 'clips' ||
      hasVideoStream ||
      rawViews > 0;

    if (platform === 'Instagram Reels') {
      if (
        itemType === 'image' ||
        ((!videoUrl || /\/p\//i.test(videoUrl)) &&
          rawViews <= 0 &&
          !hasVideoStream &&
          item.isVideo !== true)
      ) {
        continue;
      }

      const shortCode = typeof item.shortCode === 'string' ? item.shortCode.trim() : '';
      if (
        shortCode &&
        /^[a-zA-Z0-9_-]{4,30}$/.test(shortCode) &&
        isVideoItem &&
        (!videoUrl || !/\/reel\//i.test(videoUrl))
      ) {
        if (
          !videoUrl ||
          item.productType === 'clips' ||
          itemType === 'video' ||
          !isValidVideoPostUrl(videoUrl, 'Instagram Reels')
        ) {
          videoUrl = `https://www.instagram.com/reel/${shortCode}/`;
        }
      }
    }

    if (!isValidVideoPostUrl(videoUrl, platform)) {
      continue;
    }

    const caption = decodeHtmlAndEscapes(
      String(item.text || item.caption || item.description || '')
    ).trim();
    const authorMeta = item.authorMeta as Record<string, unknown> | undefined;
    const rawAuthor = String(
      authorMeta?.name ||
        item.ownerUsername ||
        item.author ||
        'creator'
    )
      .replace(/^@+/, '')
      .replace(/\s+/g, '');
    const authorHandle = `@${rawAuthor || 'creator'}`;

    const views = rawViews;
    const likes = Number(item.diggCount || item.likesCount || 0);
    const comments = Number(item.commentCount || item.commentsCount || 0);
    const publishedAt = String(
      item.createTimeISO ||
        item.timestamp ||
        item.takenAt ||
        new Date().toISOString()
    );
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
        : typeof videoMeta?.coverUrl === 'string'
        ? videoMeta.coverUrl
        : Array.isArray(item.covers) && typeof item.covers[0] === 'string'
        ? item.covers[0]
        : undefined;

    const rawItemTags = Array.isArray(item.hashtags)
      ? item.hashtags
          .map((t) => {
            if (typeof t === 'string') return t;
            if (t && typeof t === 'object' && typeof (t as { name?: unknown }).name === 'string') {
              return String((t as { name: string }).name);
            }
            return '';
          })
          .filter(Boolean)
          .map((t) => (t.startsWith('#') ? t : `#${t}`))
      : [];

    const hashtags = sanitizeHashtagList([
      ...rawItemTags,
      ...(caption.match(/#[A-Za-z][A-Za-z0-9_]{1,40}/g) || []),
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
      videoUrl,
      directMp4Url,
      thumbnailUrl,
      caption: caption.slice(0, 320),
      hashtags,
      publishedAt,
      views: Number.isFinite(views) ? views : 0,
      likes: Number.isFinite(likes) ? likes : 0,
      comments: Number.isFinite(comments) ? comments : 0,
    });
  }

  return candidates;
}

async function discoverApifyPlatform(params: {
  campaignId: string;
  platform: 'TikTok' | 'Instagram Reels';
  title: string;
  primarySubject: string;
  anchorTerms: string[];
  hashtags: string[];
  queries: string[];
  handles: string[];
  apifyToken?: string;
}): Promise<{
  candidates: RawCandidate[];
  status: PlatformStats['status'];
  discoverySource: PlatformStats['discoverySource'];
  quotaLimited?: boolean;
  fallbackReason?: string;
  errorMessage?: string;
}> {
  const token = params.apifyToken || process.env.APIFY_API_TOKEN;

  // Never send bare generic hashtags (#mindset, #motivation, #business, etc.) to Apify hashtag scrapers
  const uniqueHashtags = sanitizeHashtagList(params.hashtags)
    .filter((h) => !isGenericBroadHashtag(h))
    .map((h) => h.replace(/^#/, '').trim())
    .filter(Boolean)
    .slice(0, 5);

  const cleanBrand =
    params.primarySubject || cleanDiscoveryKeyword(params.title);
  const cleanKeywords = Array.from(
    new Set(
      [
        cleanBrand,
        ...params.queries
          .filter(
            (q) =>
              !q.startsWith('#') &&
              !q.startsWith('@') &&
              (params.anchorTerms.length === 0 ||
                isQueryAnchoredToTerms(q, params.anchorTerms))
          )
          .map((q) => cleanDiscoveryKeyword(q)),
      ].filter(Boolean)
    )
  ).slice(0, 4);

  const cleanHandles = Array.from(
    new Set(
      params.handles
        .map((h) => h.replace(/^@/, '').trim())
        .filter((h) => /^[a-zA-Z0-9._]{2,40}$/.test(h))
    )
  ).slice(0, 4);

  let lastError: string | undefined;
  let quotaHit = false;

  if (token) {
    const attempts: { actorId: string; input: Record<string, unknown> }[] = [];

    if (params.platform === 'TikTok') {
      if (cleanKeywords.length > 0 || uniqueHashtags.length > 0 || cleanHandles.length > 0) {
        attempts.push({
          actorId: 'clockworks~tiktok-scraper',
          input: {
            ...(uniqueHashtags.length > 0 ? { hashtags: uniqueHashtags } : {}),
            ...(cleanKeywords.length > 0 ? { searchQueries: cleanKeywords } : {}),
            ...(cleanHandles.length > 0 ? { profiles: cleanHandles } : {}),
            resultsPerPage: 25,
            shouldDownloadVideos: false,
          },
        });
      }
      if (uniqueHashtags.length > 0) {
        attempts.push({
          actorId: 'clockworks~tiktok-hashtag-scraper',
          input: {
            hashtags: uniqueHashtags,
            resultsPerPage: 25,
          },
        });
      }
    } else {
      if (uniqueHashtags.length > 0) {
        attempts.push({
          actorId: 'apify~instagram-hashtag-scraper',
          input: {
            hashtags: uniqueHashtags,
            resultsLimit: 25,
            resultsType: 'reels',
          },
        });
      }
      if (cleanHandles.length > 0) {
        attempts.push({
          actorId: 'apify~instagram-reel-scraper',
          input: {
            username: cleanHandles,
            resultsLimit: 25,
          },
        });
      } else if (uniqueHashtags.length === 0 && cleanBrand) {
        const compactSubject = cleanBrand
          .replace(/[^a-zA-Z0-9]/g, '')
          .toLowerCase();
        if (compactSubject.length >= 4) {
          attempts.push({
            actorId: 'apify~instagram-hashtag-scraper',
            input: {
              hashtags: [compactSubject],
              resultsLimit: 25,
              resultsType: 'reels',
            },
          });
        }
      }
    }

    for (const attempt of attempts) {
      try {
        const res = await runApifyActorAsyncWithPolling({
          actorId: attempt.actorId,
          token,
          input: attempt.input,
          maxWaitMs: 50_000,
        });

        const candidates = mapApifyItemsToCandidates(
          res.items,
          params.campaignId,
          params.platform
        );
        if (candidates.length > 0) {
          return {
            candidates,
            status: 'done',
            discoverySource: 'apify',
          };
        }
        if (res.quotaExceeded) {
          quotaHit = true;
          lastError = 'Quota Limit';
          break;
        }
        if (res.errorMessage) {
          if (isApifyQuotaOrBillingError(res.errorMessage)) {
            quotaHit = true;
            lastError = 'Quota Limit';
            break;
          }
          lastError = res.errorMessage;
        }
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : `Apify ${params.platform} error`;
        if (isApifyQuotaOrBillingError(msg)) {
          quotaHit = true;
          lastError = 'Quota Limit';
          break;
        }
        lastError = sanitizeProviderError(msg);
      }
    }
  }

  // Zero-Cost Web/Search Fallback whenever Apify hits $5 free quota, is missing, or returns no items
  const fallbackCandidates =
    params.platform === 'TikTok'
      ? await discoverTikTokWebFallback({
          campaignId: params.campaignId,
          primarySubject: cleanBrand,
          anchorTerms: params.anchorTerms,
          queries: params.queries,
          handles: cleanHandles,
        })
      : await discoverInstagramWebFallback({
          campaignId: params.campaignId,
          primarySubject: cleanBrand,
          anchorTerms: params.anchorTerms,
          queries: params.queries,
          handles: cleanHandles,
        });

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

export async function runCompetitorDiscovery(params: {
  campaignId: string;
  campaignSlug?: string;
  title: string;
  summary?: string;
  rules: CampaignRules;
  materials: ProvidedMaterial[];
  startDate?: string;
  startDateIsApprox: boolean;
  systemConfig: SystemConfig;
  existingVideos?: CandidateVideo[];
}): Promise<{
  videos: CandidateVideo[];
  platformStats: PlatformStats[];
  kpis: ReturnType<typeof selectTop5CompliantVideos>['kpis'];
  queriesUsed: string[];
}> {
  const sanitizedRules: CampaignRules = {
    ...params.rules,
    mandatoryHashtags: sanitizeHashtagList(params.rules.mandatoryHashtags || []),
  };

  const subjects = extractCampaignSubjects({
    title: params.title,
    summary: params.summary,
    rules: sanitizedRules,
    materials: params.materials,
  });

  const queries = buildDiscoveryQueries(
    params.title,
    sanitizedRules,
    params.materials,
    params.summary || ''
  );

  const handles = Array.from(
    new Set([
      ...(sanitizedRules.requiredHandles || []),
      ...subjects.subjectHandles,
    ])
  );

  const ytKey = decryptSecret(params.systemConfig.youtubeApiKeyEncrypted) || undefined;
  const apifyToken = decryptSecret(params.systemConfig.apifyApiTokenEncrypted) || undefined;

  const [ytRes, ttRes, igRes] = await Promise.all([
    discoverYouTubeShorts({
      campaignId: params.campaignId,
      anchorTerms: subjects.anchorTerms,
      queries,
      youtubeApiKey: ytKey,
      publishedAfter: params.startDate,
    }),
    discoverApifyPlatform({
      campaignId: params.campaignId,
      platform: 'TikTok',
      title: params.title,
      primarySubject: subjects.primarySubject,
      anchorTerms: subjects.anchorTerms,
      hashtags: sanitizedRules.mandatoryHashtags,
      queries,
      handles,
      apifyToken,
    }),
    discoverApifyPlatform({
      campaignId: params.campaignId,
      platform: 'Instagram Reels',
      title: params.title,
      primarySubject: subjects.primarySubject,
      anchorTerms: subjects.anchorTerms,
      hashtags: sanitizedRules.mandatoryHashtags,
      queries,
      handles,
      apifyToken,
    }),
  ]);

  const manualExisting: RawCandidate[] = (params.existingVideos || [])
    .filter((v) => v.isManualLink && (!v.campaignId || v.campaignId === params.campaignId))
    .map(({ engagementRate: _e, verificationTier: _t, matchExplanation: _m, ...rest }) => ({
      ...rest,
      campaignId: params.campaignId,
    }));

  const seenUrls = new Set<string>();
  const seenIds = new Set<string>();
  const combined: RawCandidate[] = [];
  for (const item of [
    ...manualExisting,
    ...ytRes.candidates,
    ...ttRes.candidates,
    ...igRes.candidates,
  ]) {
    if (seenUrls.has(item.videoUrl)) continue;
    seenUrls.add(item.videoUrl);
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

  // Strict start-date cutoff, hard AND anchor-term gate, view-desc sort, and Top 5 cap (zero padding)
  const relevantCandidates = filterRelevantCandidateVideos(combined, {
    title: params.title,
    summary: params.summary,
    rules: sanitizedRules,
    materials: params.materials,
  });

  const verified = selectTop5CompliantVideos(
    relevantCandidates,
    sanitizedRules,
    params.startDate,
    {
      title: params.title,
      summary: params.summary,
      materials: params.materials,
    }
  );

  // Merge provider source & quota/fallback statuses cleanly onto platformStats (never exposing raw Apify billing errors)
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

  const syncedStats: PlatformStats[] = verified.platformStats.map((stat) => {
    const info = providerMap.get(stat.platform);
    if (!info) return stat;
    return {
      ...stat,
      status: info.status,
      foundCount: Math.max(stat.foundCount, info.rawFoundCount),
      discoverySource: info.discoverySource,
      ...(info.quotaLimited ? { quotaLimited: true } : {}),
      ...(info.fallbackReason ? { fallbackReason: info.fallbackReason } : {}),
      ...(stat.foundCount === 0 && info.status !== 'done' && info.errorMessage
        ? { errorMessage: info.errorMessage }
        : {}),
    };
  });

  return {
    videos: verified.videos,
    platformStats: syncedStats,
    kpis: verified.kpis,
    queriesUsed: queries,
  };
}

export async function fetchManualVideoMetadata(
  videoUrl: string,
  campaignId: string
): Promise<RawCandidate> {
  const parsed = new URL(videoUrl.trim());
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http/https video URLs are supported.');
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  let platform: CandidateVideo['platform'] = 'YouTube Shorts';
  if (host.includes('tiktok.com')) platform = 'TikTok';
  else if (host.includes('instagram.com')) platform = 'Instagram Reels';

  let authorHandle = '@creator';
  let caption = `Manual reference clip from ${videoUrl}`;
  let thumbnailUrl: string | undefined;

  // Free oEmbed metadata check (YouTube / TikTok)
  try {
    const oembedEndpoint =
      platform === 'YouTube Shorts'
        ? `https://www.youtube.com/oembed?url=${encodeURIComponent(videoUrl)}&format=json`
        : platform === 'TikTok'
        ? `https://www.tiktok.com/oembed?url=${encodeURIComponent(videoUrl)}`
        : null;

    if (oembedEndpoint) {
      const resp = await fetch(oembedEndpoint, {
        signal: AbortSignal.timeout(8000),
      });
      if (resp.ok) {
        const json = (await resp.json()) as {
          title?: string;
          author_name?: string;
          thumbnail_url?: string;
        };
        if (json.title) caption = json.title;
        if (json.author_name) {
          authorHandle = json.author_name.startsWith('@')
            ? json.author_name
            : `@${json.author_name.replace(/\s+/g, '')}`;
        }
        if (json.thumbnail_url) thumbnailUrl = json.thumbnail_url;
      }
    }
  } catch {
    // Fallback to URL handle extraction
    const handleMatch = parsed.pathname.match(/\/@([a-zA-Z0-9._-]+)/);
    if (handleMatch?.[1]) authorHandle = `@${handleMatch[1]}`;
  }

  const hashtags = Array.from(new Set(caption.match(/#[A-Za-z0-9_]+/g) || []));

  return {
    id: `man_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    campaignId,
    platform,
    authorHandle,
    videoUrl: videoUrl.trim(),
    thumbnailUrl,
    caption,
    hashtags,
    publishedAt: new Date().toISOString(),
    views: 0,
    likes: 0,
    comments: 0,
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
    const ytKey = decryptSecret(systemConfig.youtubeApiKeyEncrypted) || process.env.YOUTUBE_API_KEY;
    if (videoId && ytKey) {
      try {
        const apiUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
        apiUrl.searchParams.set('part', 'statistics');
        apiUrl.searchParams.set('id', videoId);
        apiUrl.searchParams.set('key', ytKey);
        const resp = await fetch(apiUrl.toString(), {
          signal: AbortSignal.timeout(8000),
        });
        if (resp.ok) {
          const data = (await resp.json()) as {
            items?: { statistics?: { viewCount?: string; likeCount?: string } }[];
          };
          const stats = data.items?.[0]?.statistics;
          if (stats) {
            return {
              platform,
              views: Math.max(0, parseInt(stats.viewCount || '0', 10) || 0),
              likes: Math.max(0, parseInt(stats.likeCount || '0', 10) || 0),
              syncedLive: true,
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
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          },
          signal: AbortSignal.timeout(8000),
        });
        if (resp.ok) {
          const html = await resp.text();
          const viewMatch = html.match(/"viewCount"\s*:\s*"?(\d+)"?/);
          if (viewMatch?.[1]) {
            return {
              platform,
              views: Math.max(0, parseInt(viewMatch[1], 10) || 0),
              likes: 0,
              syncedLive: true,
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
          data?: { play_count?: number; digg_count?: number };
        };
        if (json.code === 0 && json.data) {
          return {
            platform,
            views: Math.max(0, Number(json.data.play_count) || 0),
            likes: Math.max(0, Number(json.data.digg_count) || 0),
            syncedLive: true,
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
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            },
            signal: AbortSignal.timeout(8000),
          }
        );
        if (resp.ok) {
          const html = await resp.text();
          const playMatch = html.match(/"video_play_count"\s*:\s*(\d+)/);
          const viewMatch = html.match(/"video_view_count"\s*:\s*(\d+)/);
          const likeMatch = html.match(/"edge_media_preview_like"\s*:\s*\{\s*"count"\s*:\s*(\d+)/);
          const views = Number(playMatch?.[1] || viewMatch?.[1] || 0);
          const likes = Number(likeMatch?.[1] || 0);
          if (views > 0 || likes > 0) {
            return { platform, views, likes, syncedLive: true };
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

