
import type {
  AllowedPlatform,
  BudgetBurnMetrics,
  BudgetSnapshot,
  Campaign,
  CampaignChannelFit,
  CampaignKPIs,
  CampaignRules,
  CampaignSearchStrategy,
  CandidateVideo,
  CapCutBlueprintItem,
  ClipperDNA,
  LeaderboardEntry,
  LeaderboardLeague,
  LeaderboardStanding,
  PlatformStats,
  PreflightCheckInput,
  PreflightChecklistItem,
  PreflightResult,
  ProvidedMaterial,
  PublishedClip,
  PublishedClipStatus,
  RuleEntry,
  SliceOnboardingProfile,
} from './types';

export interface ParsedCookieSet {
  cookieHeader: string;
  cookieMap: Record<string, string>;
  summary: string;
  count: number;
}

export function stableUrlHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 = Math.imul(h2 ^ ch, 0x85ebca6b);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, '0') +
    (h2 >>> 0).toString(16).padStart(8, '0')
  );
}

const GLOBAL_NOISE_HANDLES = new Set([
  'contentrewards',
  'contentrewardscom',
  'whop',
  'discord',
  'twitter',
  'x',
  'privacy',
  'terms',
  'login',
  'signup',
  'auth',
  'support',
  'help',
  'pricing',
  'about',
  'careers',
  'share',
  'sharer',
  'intent',
]);

export function normalizeCampaignSlug(rawSlug: string): string {
  return (rawSlug || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  nbsp: ' ',
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
  ndash: '–',
  mdash: '—',
  hellip: '…',
};

/**
 * Decodes HTML named/numeric entities (e.g. &#x27;, &#39;, &quot;, &amp;, &amp;#x27;)
 * and Next.js RSC / JSON unicode escapes (\u0027, \u0026, \x27) BEFORE parsing hashtags or rules.
 */
export function decodeHtmlAndEscapes(input: string): string {
  if (!input) return '';
  let text = input
    .replace(/\\\//g, '/')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCharCode(code) : _m;
    })
    .replace(/\\x([0-9a-fA-F]{2})/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCharCode(code) : _m;
    });

  // Up to 2 passes to cleanly handle double-encoded entities like &amp;#x27;
  for (let pass = 0; pass < 2; pass++) {
    const prev = text;
    text = text
      .replace(/&#x([0-9a-fA-F]{1,6});?/gi, (_m, hex) => {
        const cp = parseInt(hex, 16);
        return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      })
      .replace(/&#(\d{1,7});?/g, (_m, dec) => {
        const cp = parseInt(dec, 10);
        return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      })
      .replace(/&([a-zA-Z]{2,10});/g, (full, name) => {
        const mapped = NAMED_HTML_ENTITIES[name.toLowerCase()];
        return mapped !== undefined ? mapped : full;
      });
    if (text === prev) break;
  }

  return text;
}

const GENERIC_PLATFORM_HASHTAGS = new Set([
  '#tiktok',
  '#instagram',
  '#youtube',
  '#youtubeshorts',
  '#shorts',
  '#reels',
  '#reel',
  '#clip',
  '#clips',
  '#clipping',
  '#viral',
  '#fyp',
  '#foryou',
  '#foryoupage',
  '#trending',
  '#explore',
  '#video',
  '#videos',
  '#ad',
  '#include',
  '#amp',
  '#quot',
  '#apos',
  '#nbsp',
  '#lt',
  '#gt',
]);

const GENERIC_BROAD_HASHTAGS = new Set([
  ...GENERIC_PLATFORM_HASHTAGS,
  '#sharktank',
  '#sharktankindia',
  '#sharktankus',
  '#smallbusiness',
  '#podcastclips',
  '#mindset',
  '#motivation',
  '#motivational',
  '#success',
  '#business',
  '#entrepreneur',
  '#entrepreneurs',
  '#entrepreneurship',
  '#hustle',
  '#grind',
  '#grindset',
  '#wealth',
  '#money',
  '#finance',
  '#financialfreedom',
  '#marketing',
  '#sales',
  '#selfimprovement',
  '#discipline',
  '#lifestyle',
  '#quotes',
  '#quote',
  '#inspire',
  '#inspiration',
  '#podcast',
  '#podcasts',
  '#interview',
  '#comedy',
  '#funny',
  '#gaming',
  '#fitness',
  '#gym',
  '#workout',
  '#health',
  '#rich',
  '#millionaire',
  '#luxurylifestyle',
  '#growth',
  '#focus',
  '#wisdom',
  '#content',
  '#creator',
  '#edit',
  '#edits',
]);

const GENERIC_BROAD_WORDS = new Set([
  ...Array.from(GENERIC_BROAD_HASHTAGS).map((t) => t.replace(/^#/, '')),
  'family',
  'challenge',
  'special',
  'tour',
  'episode',
  'episodes',
  'official',
  'daily',
  'show',
  'channel',
  'media',
  'studio',
  'agency',
  'club',
  'team',
  'world',
  'life',
  'coaching',
  'course',
  'program',
  'mastermind',
  'live',
  'crypto',
  'trading',
  'news',
  'tech',
  'sports',
  'music',
  'review',
  'reviews',
  'moments',
  'highlights',
  'highlight',
  'university',
  'enrollment',
  'enroll',
  'link',
  'bio',
]);

/**
 * Broad topical or platform hashtags (#mindset, #motivation, #success, #business,
 * #entrepreneur, #viral, #fyp, #shorts, #reels, #clips) must NEVER be used alone
 * to search or validate candidate videos.
 */
export function isGenericBroadHashtag(rawTag: string): boolean {
  const normalized = (rawTag.startsWith('#') ? rawTag : `#${rawTag}`)
    .trim()
    .toLowerCase();
  return GENERIC_BROAD_HASHTAGS.has(normalized);
}

/**
 * Explicitly rejects HTML entity fragments (#x27, #39), hex colors (#fff, #121216),
 * unicode fragments (#u0027), and pure numeric hashtags (#1, #123).
 */
export function isBlacklistedHashtag(rawTag: string): boolean {
  const normalized = (rawTag.startsWith('#') ? rawTag : `#${rawTag}`).trim();
  if (normalized.length < 3) return true;
  if (/^#x[0-9a-f]{2,4}$/i.test(normalized)) return true;
  if (/^#u[0-9a-f]{4}$/i.test(normalized)) return true;
  if (/^#\d+$/.test(normalized)) return true;
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(normalized)) return true;
  if (GENERIC_PLATFORM_HASHTAGS.has(normalized.toLowerCase())) return true;
  return false;
}

export function sanitizeHashtagList(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    if (typeof raw !== 'string') continue;
    const clean = raw.trim().replace(/[^#A-Za-z0-9_]/g, '');
    if (!clean) continue;
    const withHash = clean.startsWith('#') ? clean : `#${clean}`;
    if (isBlacklistedHashtag(withHash)) continue;
    const lower = withHash.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(withHash);
  }
  return out;
}

const STANDALONE_SOURCE_LABEL_RX =
  /^(?:[-–—•*·:\s]*)?(?:google\s*docs?|notion(?:\s+(?:rules\s+)?doc)?|campaign\s+page(?:\s*\(after\s+join\))?|(?:open|view|read|see|check|access)\s+(?:the\s+)?(?:google\s*docs?|notion(?:\s+doc)?|brief\s+doc|rules\s+doc)|brief\s+doc|rules\s+doc|external\s+doc|source\s*:\s*(?:google\s*docs?|notion|campaign\s+page)|click\s+here|read\s+more)(?:[\s.:–—-]*)$/i;

const TRAILING_SOURCE_LABEL_RX =
  /\s*(?:[-–—|·]\s*|\(\s*)(?:google\s*docs?|notion(?:\s+rules\s+doc)?|campaign\s+page(?:\s*\(after\s+join\))?)\)?\s*$/i;

export function isStandaloneSourceLabelNoise(text: string): boolean {
  const cleaned = decodeHtmlAndEscapes(text || '').trim();
  if (!cleaned) return true;
  return STANDALONE_SOURCE_LABEL_RX.test(cleaned);
}

export function stripTrailingSourceLabel(text: string): string {
  return decodeHtmlAndEscapes(text || '')
    .replace(TRAILING_SOURCE_LABEL_RX, '')
    .trim();
}

export function normalizeContentRewardsUrl(rawUrl: string): {
  normalizedUrl: string;
  crCampaignId: string;
} {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
  } catch {
    throw new Error('Please enter a valid contentrewards.com campaign URL.');
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (host !== 'contentrewards.com') {
    throw new Error('Only contentrewards.com campaign URLs are supported.');
  }

  const match = parsed.pathname.match(/\/c\/campaigns\/([a-zA-Z0-9_-]+)/);
  if (!match) {
    // Allow fallback /campaigns/{id} or query param if encountered
    const alt = parsed.pathname.match(/\/campaigns\/([a-zA-Z0-9_-]+)/);
    if (!alt) {
      throw new Error(
        'Campaign URL must follow https://contentrewards.com/c/campaigns/{campaignId}'
      );
    }
    const id = alt[1];
    return {
      normalizedUrl: `https://contentrewards.com/c/campaigns/${id}`,
      crCampaignId: id,
    };
  }

  const crCampaignId = match[1];
  return {
    normalizedUrl: `https://contentrewards.com/c/campaigns/${crCampaignId}`,
    crCampaignId,
  };
}

export function parseCookieInput(rawInput: string): ParsedCookieSet {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('Cookie input cannot be empty.');
  }

  const cookieMap: Record<string, string> = {};

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('Invalid JSON cookie export. Paste a Cookie-Editor JSON array or raw Cookie header.');
    }

    const list = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of list) {
      if (item && typeof item === 'object') {
        const record = item as Record<string, unknown>;
        const name = typeof record.name === 'string' ? record.name.trim() : '';
        const value = typeof record.value === 'string' ? record.value : '';
        if (name && value !== '') {
          cookieMap[name] = value;
        }
      }
    }
  } else {
    const cleanHeader = trimmed.replace(/^cookie:\s*/i, '');
    const parts = cleanHeader.split(';');
    for (const part of parts) {
      const idx = part.indexOf('=');
      if (idx > 0) {
        const name = part.slice(0, idx).trim();
        const value = part.slice(idx + 1).trim();
        if (name && value !== '') {
          cookieMap[name] = value;
        }
      }
    }
  }

  const keys = Object.keys(cookieMap);
  if (keys.length === 0) {
    throw new Error('No valid cookies were detected in the provided input.');
  }

  const cookieHeader = keys.map((k) => `${k}=${cookieMap[k]}`).join('; ');
  const prioritized = keys.sort((a, b) => {
    const score = (k: string) =>
      k.startsWith('__Host-') ? 0 : k.startsWith('__Secure-') ? 1 : 2;
    return score(a) - score(b);
  });
  const previewNames = prioritized.slice(0, 4).join(', ');
  const suffix = prioritized.length > 4 ? ` (+${prioritized.length - 4} more)` : '';

  return {
    cookieHeader,
    cookieMap,
    summary: `${previewNames}${suffix}`,
    count: keys.length,
  };
}

export function inspectCrJwtExpiry(cookieMap: Record<string, string>): {
  status: 'active' | 'expired' | 'missing_jwt';
  message?: string;
  expiresAtIso?: string;
} {
  const token =
    cookieMap['__Host-cr-access-token'] ||
    cookieMap['cr-access-token'] ||
    cookieMap['__Secure-cr-access-token'];

  if (!token) {
    return { status: 'missing_jwt' };
  }

  const segments = token.split('.');
  if (segments.length < 2) {
    return { status: 'missing_jwt' };
  }

  try {
    const base64 = segments[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = base64.length % 4 === 0 ? '' : '='.repeat(4 - (base64.length % 4));
    const jsonStr = Buffer.from(base64 + pad, 'base64').toString('utf8');
    const payload = JSON.parse(jsonStr) as { exp?: number };
    if (typeof payload.exp === 'number') {
      const expMs = payload.exp * 1000;
      const expiresAtIso = new Date(expMs).toISOString();
      if (expMs < Date.now()) {
        return {
          status: 'expired',
          expiresAtIso,
          message:
            'Access token expired — refresh contentrewards.com in your browser and re-export JSON cookies.',
        };
      }
      return { status: 'active', expiresAtIso };
    }
  } catch {
    return { status: 'missing_jwt' };
  }

  return { status: 'active' };
}

export function unwrapGoogleRedirectUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'google.com' && parsed.pathname === '/url') {
      const target = parsed.searchParams.get('q') || parsed.searchParams.get('url');
      if (target && /^https?:\/\//i.test(target)) {
        return target;
      }
    }
  } catch {
    // Ignore invalid URL
  }
  return rawUrl;
}

export function cleanExtractedUrl(rawUrl: string): string {
  const trimmed = rawUrl
    .trim()
    .replace(/\\+$/g, '')
    .replace(/["'`,;)\]>]+$/g, '')
    .replace(/^["'<(\[]+/g, '');
  return unwrapGoogleRedirectUrl(trimmed);
}

export function classifyMaterialUrl(
  rawUrl: string,
  source: ProvidedMaterial['source']
): ProvidedMaterial | null {
  const cleaned = cleanExtractedUrl(rawUrl);
  if (!cleaned.startsWith('http://') && !cleaned.startsWith('https://')) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const path = parsed.pathname.replace(/\/+$/, '');
  const lowerPath = path.toLowerCase();

  // Filter contentrewards internal navigation/assets
  if (host === 'contentrewards.com' || host.endsWith('.contentrewards.com')) {
    return null;
  }

  // Google Docs
  if (host === 'docs.google.com' && /\/document\/d\/[a-zA-Z0-9_-]+/.test(path)) {
    const docIdMatch = path.match(/\/document\/d\/([a-zA-Z0-9_-]+)/);
    return {
      id: `mat_${docIdMatch?.[1] || stableUrlHash(cleaned)}`,
      type: 'Doc',
      label: `Campaign Brief Doc (${docIdMatch?.[1]?.slice(0, 8) || 'Google Doc'})`,
      url: cleaned,
      source,
      docReadStatus: 'pending',
    };
  }

  // Notion Docs (notion.so / *.notion.site)
  if (
    (host === 'notion.so' || host.endsWith('.notion.so') || host.endsWith('.notion.site')) &&
    path.length > 1 &&
    !/^\/(login|signup|pricing|product|templates|blog|about|security|privacy|terms)\b/i.test(
      lowerPath
    )
  ) {
    return {
      id: `mat_notion_${stableUrlHash(cleaned)}`,
      type: 'Doc',
      label: 'Notion Rules Doc',
      url: cleaned,
      source,
      docReadStatus: 'pending',
    };
  }

  // Google Drive / Dropbox / MEGA Raw Footage Folders & Files
  if (
    ((host === 'dropbox.com' || host.endsWith('.dropbox.com')) &&
      path.length > 1 &&
      !/^\/(login|register|signup|plans|pricing|features|about|help|terms|privacy)\b/i.test(lowerPath)) ||
    (host === 'drive.google.com' &&
      (/\/(drive|file|folders|open|uc)/.test(lowerPath) || parsed.searchParams.has('id'))) ||
    host === 'mega.nz' ||
    host === 'mega.co.nz'
  ) {
    const label =
      host.includes('dropbox')
        ? 'Dropbox Footage Folder'
        : host.includes('mega.')
        ? lowerPath.includes('/folder')
          ? 'MEGA Footage Folder'
          : 'MEGA Source Asset'
        : 'Google Drive Clips Folder';
    return {
      id: `mat_${stableUrlHash(cleaned)}`,
      type: 'Video',
      label,
      url: cleaned,
      source,
    };
  }

  // Instagram
  if (host === 'instagram.com' || host === 'instagr.am') {
    if (/^\/(reel|reels|p|tv)\//.test(lowerPath)) {
      return {
        id: `mat_${stableUrlHash(cleaned)}`,
        type: 'Video',
        label: `Instagram Reference Reel`,
        url: cleaned,
        source,
      };
    }
    const handleMatch = path.match(/^\/@?([a-zA-Z0-9._]{2,40})$/);
    if (handleMatch) {
      const handle = handleMatch[1].toLowerCase();
      if (GLOBAL_NOISE_HANDLES.has(handle)) return null;
      return {
        id: `mat_ig_${handle}`,
        type: 'Example Account',
        label: `@${handle} (Instagram)`,
        url: `https://www.instagram.com/${handle}/`,
        source,
      };
    }
    return null;
  }

  // TikTok
  if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
    if (/\/video\/\d+/.test(lowerPath)) {
      return {
        id: `mat_${stableUrlHash(cleaned)}`,
        type: 'Video',
        label: 'TikTok Reference Clip',
        url: cleaned,
        source,
      };
    }
    const handleMatch = path.match(/^\/@([a-zA-Z0-9._]{2,40})$/);
    if (handleMatch) {
      const handle = handleMatch[1].toLowerCase();
      if (GLOBAL_NOISE_HANDLES.has(handle)) return null;
      return {
        id: `mat_tt_${handle}`,
        type: 'Example Account',
        label: `@${handle} (TikTok)`,
        url: `https://www.tiktok.com/@${handle}`,
        source,
      };
    }
    return null;
  }

  // YouTube
  if (host === 'youtube.com' || host === 'youtu.be' || host === 'm.youtube.com') {
    if (
      host === 'youtu.be' ||
      lowerPath.startsWith('/watch') ||
      lowerPath.startsWith('/shorts/')
    ) {
      return {
        id: `mat_${stableUrlHash(cleaned)}`,
        type: 'Video',
        label: 'YouTube Reference Video',
        url: cleaned,
        source,
      };
    }
    if (lowerPath.startsWith('/@') || lowerPath.startsWith('/channel/') || lowerPath.startsWith('/c/')) {
      const channelName = path.split('/').filter(Boolean)[0] || 'YouTube Channel';
      if (GLOBAL_NOISE_HANDLES.has(channelName.replace(/^@/, '').toLowerCase())) {
        return null;
      }
      return {
        id: `mat_yt_${channelName.replace(/[^a-zA-Z0-9_-]/g, '')}`,
        type: 'Example Channel',
        label: `${channelName} (YouTube)`,
        url: cleaned,
        source,
      };
    }
    return null;
  }

  return null;
}

export function extractMaterialsFromHtml(
  rawHtml: string,
  source: ProvidedMaterial['source']
): ProvidedMaterial[] {
  // Strip site-wide navigation, header, footer, and decode HTML entities/escapes before URL extraction
  const decoded = decodeHtmlAndEscapes(rawHtml);
  const stripped = decoded
    .replace(/<header[\s\S]*?<\/header>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ');

  const urlRegex = /https?:\/\/[^\s"'<>\\`)\]]+/gi;
  const matches = stripped.match(urlRegex) || [];
  const dedupByUrl = new Map<string, ProvidedMaterial>();
  const seenIds = new Set<string>();

  for (const rawUrl of matches) {
    const classified = classifyMaterialUrl(rawUrl, source);
    if (!classified || dedupByUrl.has(classified.url)) continue;
    if (seenIds.has(classified.id)) {
      classified.id = `${classified.id}_${stableUrlHash(classified.url).slice(0, 6)}`;
    }
    seenIds.add(classified.id);
    dedupByUrl.set(classified.url, classified);
  }

  return Array.from(dedupByUrl.values());
}

/**
 * Returns unlocked Google Drive / Dropbox raw-footage links from Provided Materials
 * (used by the Remix modal when automated .mp4 extraction fails).
 */
export function findRawFootageFolderMaterials(
  materials: ProvidedMaterial[]
): ProvidedMaterial[] {
  return materials.filter((m) => {
    if (m.type !== 'Video') return false;
    try {
      const host = new URL(m.url).hostname.toLowerCase().replace(/^www\./, '');
      return (
        host === 'dropbox.com' ||
        host.endsWith('.dropbox.com') ||
        host === 'drive.google.com' ||
        host === 'mega.nz' ||
        host === 'mega.co.nz'
      );
    } catch {
      return false;
    }
  });
}

export function isSourceFootageAssetUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const lowerPath = parsed.pathname.toLowerCase();
    if (host === 'drive.google.com') {
      return /\/(drive|file|folders|open|uc)/.test(lowerPath) || parsed.searchParams.has('id');
    }
    if (host === 'dropbox.com' || host.endsWith('.dropbox.com')) {
      return (
        lowerPath.length > 1 &&
        !/^\/(login|register|signup|plans|pricing|features|about|help|terms|privacy)\b/i.test(lowerPath)
      );
    }
    if (host === 'mega.nz' || host === 'mega.co.nz') {
      return lowerPath.length > 1;
    }
    if (host === 'youtu.be') {
      return lowerPath.length > 1;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com') {
      return lowerPath.startsWith('/watch') && Boolean(parsed.searchParams.get('v'));
    }
    return false;
  } catch {
    return false;
  }
}

export function findSourceFootageAssets(
  materials: ProvidedMaterial[]
): ProvidedMaterial[] {
  const seen = new Set<string>();
  const out: ProvidedMaterial[] = [];
  for (const m of materials || []) {
    if (!m?.url || !isSourceFootageAssetUrl(m.url)) continue;
    const key = m.url.trim();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(m);
  }
  return out;
}

export function resolveVideoThumbnailUrl(
  videoUrl: string,
  explicitThumbnailUrl?: string
): string | undefined {
  const trimmed = explicitThumbnailUrl?.trim();
  if (trimmed && /^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(videoUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be') {
      const shortsMatch = parsed.pathname.match(/\/shorts\/([a-zA-Z0-9_-]{6,})/);
      const watchId = parsed.searchParams.get('v');
      const shortHostId = host === 'youtu.be' ? parsed.pathname.slice(1).split('/')[0] : null;
      const ytId = shortsMatch?.[1] || watchId || shortHostId;
      if (ytId && /^[a-zA-Z0-9_-]{6,}$/.test(ytId)) {
        return `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
      }
    }
  } catch {
    // Ignore invalid URL
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Product-scoped conditional required phrases
// ---------------------------------------------------------------------------

export interface ParsedPhraseRule {
  text: string;
  appliesWhenKeywords?: string[];
}

function stripDiacritics(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/** Lowercase, accent-free, letters+digits only. "#Shark Cryo-Glow" -> "sharkcryoglow". */
export function compactForMatch(value: string): string {
  return stripDiacritics(value)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function collapseWhitespaceLower(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Trims wrapping quotes/guillemets only (keeps inner apostrophes such as French "l'appareil"). */
export function cleanPhraseForCaption(text: string): string {
  return text.replace(/^["“”'‘’«»\s]+|["“”'‘’«»\s]+$/g, '').trim();
}

const GENERIC_TOPIC_TOKENS = new Set([
  'caption', 'captions', 'required', 'mandatory', 'phrase', 'phrases', 'mention', 'mentions',
  'note', 'notes', 'rule', 'rules', 'hashtag', 'hashtags', 'description', 'legend', 'legende',
  'important', 'reminder', 'requirement', 'requirements', 'obligatoire', 'obligatoires',
  'requis', 'texte', 'text', 'all', 'every', 'each', 'video', 'videos', 'clip', 'clips',
  'post', 'posts', 'must', 'include', 'the', 'a', 'le', 'la', 'les', 'des', 'tous', 'toutes',
  'legal', 'disclaimer', 'example', 'examples', 'instance', 'tiktok', 'instagram', 'youtube',
  'shorts', 'reels', 'reel', 'everyone', 'creator', 'creators', 'clipper', 'clippers',
  'cta', 'bio', 'link',
]);

function isSpecificTopic(topic: string): boolean {
  const tokens = stripDiacritics(topic)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  if (tokens.length === 0 || tokens.length > 6) return false;
  return tokens.some((t) => !GENERIC_TOPIC_TOKENS.has(t));
}

function tokenizeTopic(subTopic: string): string[] {
  return stripDiacritics(
    subTopic.replace(/^[#@]+/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  )
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/**
 * Turns a product/topic label into match keywords.
 * "Shark CryoGlow" -> ["sharkcryoglow", "cryoglow"]  (the bare brand "shark" is intentionally
 * NOT emitted so sibling products like #SharkPowerDetectSpeed are not caught).
 * Several products can be listed with "/", "&", "+", ",", "and", "et", "or", "ou".
 */
export function buildAppliesWhenKeywords(topic: string): string[] {
  const keywords = new Set<string>();
  const subTopics = topic
    .split(/\s*[\/&+;|,]\s*|\s+(?:and|et|or|ou)\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const sub of subTopics) {
    const tokens = tokenizeTopic(sub);
    if (tokens.length === 0) continue;
    const full = tokens.join('');
    if (full.length < 3) continue;
    keywords.add(full);
    for (let i = 1; i < tokens.length; i++) {
      const suffix = tokens.slice(i).join('');
      if (suffix.length >= 5) keywords.add(suffix);
    }
  }
  return Array.from(keywords);
}

/** True when the rule has no scope, or when the candidate text mentions one of its keywords. */
export function phraseRuleApplies(rule: RuleEntry, candidateText: string): boolean {
  const keywords = (rule.appliesWhenKeywords || [])
    .map((k) => compactForMatch(k))
    .filter(Boolean);
  if (keywords.length === 0) return true;
  const compact = compactForMatch(candidateText);
  return keywords.some((k) => compact.includes(k));
}

export function selectApplicablePhrases(
  rules: RuleEntry[],
  candidateText: string
): RuleEntry[] {
  return rules.filter((rule) => phraseRuleApplies(rule, candidateText));
}

const REQUIRED_PHRASE_CUE =
  /caption\s+(?:must|should)\s+(?:include|contain|mention)|(?:must|should)\s+(?:include|contain)\s+(?:the\s+)?(?:phrase|mention|text|line)|required\s+(?:caption|phrase|mention|text)|include\s+in\s+(?:the\s+)?(?:caption|description)|required\s+in\s+(?:the\s+)?(?:caption|description)|obligatoires?|l[ée]gende\s+doit|doit\s+(?:contenir|inclure|mentionner|figurer)|dans\s+la\s+l[ée]gende|mention\s+obligatoire/i;

const UNQUOTED_FALLBACK_CUE =
  /caption\s+(?:must|should)\s+include|required\s+caption|must\s+include\s+phrase|include\s+in\s+(?:the\s+)?caption/i;

const BIO_RULE_LINE_CUE =
  /\b(?:bio\s+must\s+(?:say|include|contain|read|have|state)|bio\s+should\s+(?:say|include|contain|read|have|state)|(?:in|to)\s+(?:your|the)\s+(?:profile\s+)?bio\b|profile\s+bio\s+(?:must|should)|set\s+(?:your\s+)?bio\s+to|bio\s+text\s*[:\-–])\b/i;

const EXAMPLE_CAPTION_HEADER_CUE =
  /^(?:example\s+captions?|sample\s+captions?|caption\s+examples?|suggested\s+captions?)\s*[:\-–]?/i;

const PINNED_COMMENT_LINE_CUE =
  /\b(?:pin(?:ned)?\s+(?:a\s+|the\s+)?comment|comment\s+(?:must|should)\s+be\s+pinned|leave\s+a\s+pinned\s+comment)\b/i;

export function isBioTextRuleLine(line: string): boolean {
  const cleaned = decodeHtmlAndEscapes(line || '').trim();
  return Boolean(cleaned && BIO_RULE_LINE_CUE.test(cleaned));
}

export function isExampleCaptionHeaderLine(line: string): boolean {
  const cleaned = decodeHtmlAndEscapes(line || '')
    .replace(/^[\s\-–—•*·#]+/, '')
    .trim();
  return Boolean(cleaned && EXAMPLE_CAPTION_HEADER_CUE.test(cleaned));
}

export function extractBioRequiredTextFromLine(line: string): string | undefined {
  const cleaned = decodeHtmlAndEscapes(line || '')
    .replace(/^[\s\-–—•*·]+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .trim();
  if (!cleaned || !BIO_RULE_LINE_CUE.test(cleaned)) return undefined;

  // Reject pure URL bio-link instructions without text copy
  const withoutUrls = cleaned.replace(/https?:\/\/[^\s"'<>\\`)\]]+/gi, '').trim();
  if (!withoutUrls) return undefined;

  const quoted = QUOTE_PATTERN.exec(cleaned);
  if (quoted) {
    const candidate = cleanPhraseForCaption((quoted[1] ?? quoted[2] ?? quoted[3] ?? '').trim());
    if (
      candidate.length >= 3 &&
      !/^https?:\/\//i.test(candidate) &&
      !/\b(?:link\s+in\s+bio|bio\s+link)\b/i.test(candidate)
    ) {
      return candidate.slice(0, 180);
    }
  }

  const trailingMatch = cleaned.match(
    /\b(?:bio\s+(?:must|should)\s+(?:say|include|contain|read|state)|set\s+(?:your\s+)?bio\s+to|bio\s+text\s*[:\-–])\s*[:\-–]?\s*(.+)$/i
  );
  if (trailingMatch?.[1]) {
    const candidate = cleanPhraseForCaption(
      trailingMatch[1].replace(/https?:\/\/\S+/gi, '').trim()
    );
    if (
      candidate.length >= 4 &&
      !/^(?:this|the|your|a|an)?\s*(?:link|url)\b/i.test(candidate)
    ) {
      return candidate.slice(0, 180);
    }
  }

  return undefined;
}

const QUOTE_PATTERN =
  /«\s*([^»]{3,160}?)\s*»|[“"]\s*([^”"]{3,160}?)\s*[”"]|(?<!\w)'([^']{3,140})'(?!\w)/;

const CONDITION_FOR_PREFIX =
  /^(?:for|pour|when\s+(?:promoting|posting\s+about|featuring|showing)|if\s+(?:you\s+)?(?:promote|promoting|post(?:ing)?\s+about|feature|featuring)|si\s+(?:vous\s+)?(?:promouvez|pr[ée]sentez|parlez\s+de))\s+(?:the\s+|le\s+|la\s+|les\s+|l['’]\s*)?(.{2,60}?)\s*(?:[,:：]|\s+(?:include|must|should|caption|add|use|mention|la\s+l[ée]gende|doit|ajouter|utiliser)\b).*$/i;

const TRAILING_SCOPE =
  /(?:only\s+(?:for|on|when\s+(?:promoting|posting\s+about|featuring))|uniquement\s+(?:pour|sur|avec|si)|seulement\s+(?:pour|sur))\s+(?:the\s+|le\s+|la\s+|les\s+|l['’]\s*)?([^,.;()«»“”"]{2,60})/i;

function extractQuotedPhrase(
  line: string
): { phrase: string; start: number; end: number } | null {
  const m = QUOTE_PATTERN.exec(line);
  if (!m || m.index === undefined) return null;
  const phrase = (m[1] ?? m[2] ?? m[3] ?? '').trim();
  if (phrase.length < 3) return null;
  return { phrase, start: m.index, end: m.index + m[0].length };
}

function extractConditionTopic(prefix: string): string | null {
  const p = prefix.trim();
  if (!p) return null;

  let topic: string | null = null;
  const forMatch = p.match(CONDITION_FOR_PREFIX);
  if (forMatch) {
    topic = forMatch[1];
  } else {
    const colonMatch = p.match(/^(.{2,60}?)\s*[:：]\s*$/);
    if (colonMatch) topic = colonMatch[1];
  }

  if (!topic) return null;
  const trimmed = topic.trim();
  return isSpecificTopic(trimmed) ? trimmed : null;
}

function extractTrailingScopeTopic(suffix: string): string | null {
  const m = suffix.match(TRAILING_SCOPE);
  if (!m) return null;
  const topic = m[1].trim();
  return isSpecificTopic(topic) ? topic : null;
}

/**
 * Parses one brief line into a required caption phrase, detecting product-scoped prefixes:
 *   Shark CryoGlow : « Certifié Dispositif Médical (CE) » obligatoire dans la légende
 *   For Shark CryoGlow, caption must include "Medical Device (CE)"
 *   Caption must include "Medical Device (CE)" only for Shark CryoGlow
 * Returns null when the line is not a required-phrase rule, or when it is a bio/example-caption rule.
 */
export function parseRequiredPhraseLine(line: string): ParsedPhraseRule | null {
  const cleaned = line
    .replace(/^[\s\-–—•*·]+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .trim();
  if (!cleaned) return null;
  if (isBioTextRuleLine(cleaned) || isExampleCaptionHeaderLine(cleaned)) return null;
  if (!REQUIRED_PHRASE_CUE.test(cleaned)) return null;

  const quoted = extractQuotedPhrase(cleaned);
  if (!quoted) {
    if (!UNQUOTED_FALLBACK_CUE.test(cleaned) || !cleaned.includes(':')) return null;
    const phrase = cleaned.replace(/^.*?:\s*/, '').trim();
    return phrase.length >= 3 ? { text: phrase.slice(0, 140) } : null;
  }

  const prefix = cleaned.slice(0, quoted.start);
  const suffix = cleaned.slice(quoted.end);
  const topic = extractConditionTopic(prefix) ?? extractTrailingScopeTopic(suffix);
  const keywords = topic ? buildAppliesWhenKeywords(topic) : [];

  return keywords.length > 0
    ? { text: quoted.phrase, appliesWhenKeywords: keywords }
    : { text: quoted.phrase };
}

export function extractRulesDeterministically(
  text: string,
  sourceLabel: string,
  docUrl?: string
): Partial<CampaignRules> {
  // Decode HTML entities (&#x27;, &quot;, &amp;, etc.) and unicode escapes BEFORE parsing hashtags or rules
  const decoded = decodeHtmlAndEscapes(text);
  const normalized = decoded.replace(/\r\n/g, '\n');
  const lines = normalized
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  // Hashtags (boundary-aware + explicit blacklist for #x27 / numeric / hex colors / platform words)
  const hashtagMatches: string[] = [];
  const tagRx = /(?:^|[\s(>\[,"'«»:;])(#[A-Za-z][A-Za-z0-9_]{1,40})/g;
  let tagHit: RegExpExecArray | null;
  while ((tagHit = tagRx.exec(normalized)) !== null) {
    if (tagHit[1]) hashtagMatches.push(tagHit[1]);
  }
  const mandatoryHashtags = sanitizeHashtagList(hashtagMatches).slice(0, 20);

  // AI ban detection
  const aiBanPatterns = [
    /no\s+(generative\s+)?ai(\s+video|\s+content|\s+generated|\s+voice)?/i,
    /original\s+creator\s+footage\s+required/i,
    /no\s+deepfakes?/i,
    /ai[\s-]generated\s+(videos?|clips?|avatars?)\s+(are\s+)?(prohibited|not\s+allowed|banned)/i,
    /must\s+not\s+use\s+ai/i,
  ];
  const aiBanReasons: string[] = [];
  for (const line of lines) {
    if (aiBanPatterns.some((rx) => rx.test(line))) {
      aiBanReasons.push(line.slice(0, 180));
    }
  }

  // Separate Example Captions block from mandatory Required Caption Phrases and Bio Text Rules
  const requiredPhrases: RuleEntry[] = [];
  const seenPhraseKeys = new Set<string>();
  const exampleCaptions: string[] = [];
  const seenExamples = new Set<string>();
  let requiredBioText: string | undefined;
  let pinnedCommentRule: string | undefined;
  let inExampleCaptionsSection = false;

  const isSectionBoundary = (line: string): boolean => {
    const stripped = line.replace(/^[\s\-–—•*·#]+/, '').trim();
    if (/^(?:rules|requirements|bio\s+rules?|pinned\s+comment|prohibited|hashtags?|mentions?|links?|do\s+not|how\s+to\s+submit|must\s+include)\b/i.test(stripped) && /[:：]$/.test(stripped)) {
      return true;
    }
    return isBioTextRuleLine(stripped) || PINNED_COMMENT_LINE_CUE.test(stripped);
  };

  for (const line of lines) {
    if (isExampleCaptionHeaderLine(line)) {
      inExampleCaptionsSection = true;
      const inlineExample = cleanPhraseForCaption(
        line
          .replace(/^[\s\-–—•*·#]+/, '')
          .replace(EXAMPLE_CAPTION_HEADER_CUE, '')
          .trim()
      );
      if (inlineExample.length >= 4 && !seenExamples.has(inlineExample.toLowerCase())) {
        seenExamples.add(inlineExample.toLowerCase());
        exampleCaptions.push(inlineExample);
      }
      continue;
    }

    if (inExampleCaptionsSection) {
      if (isSectionBoundary(line)) {
        inExampleCaptionsSection = false;
      } else {
        const cleanedEx = cleanPhraseForCaption(
          line.replace(/^[\s\-–—•*·]+/, '').replace(/^\d+[.)]\s+/, '').trim()
        );
        if (cleanedEx.length >= 4 && !seenExamples.has(cleanedEx.toLowerCase())) {
          seenExamples.add(cleanedEx.toLowerCase());
          exampleCaptions.push(cleanedEx);
        }
        continue;
      }
    }

    if (!requiredBioText && isBioTextRuleLine(line)) {
      const extractedBio = extractBioRequiredTextFromLine(line);
      if (extractedBio) {
        requiredBioText = extractedBio;
      }
    }

    if (!pinnedCommentRule && PINNED_COMMENT_LINE_CUE.test(line)) {
      pinnedCommentRule = stripTrailingSourceLabel(
        line.replace(/^[\s\-–—•*·]+/, '').replace(/^\d+[.)]\s+/, '').trim()
      ).slice(0, 200);
    }

    const parsed = parseRequiredPhraseLine(line);
    if (!parsed) continue;
    const key = collapseWhitespaceLower(cleanPhraseForCaption(parsed.text));
    if (!key || seenPhraseKeys.has(key)) continue;
    seenPhraseKeys.add(key);
    requiredPhrases.push({
      text: parsed.text,
      source: sourceLabel,
      ...(docUrl ? { docUrl } : {}),
      ...(parsed.appliesWhenKeywords?.length
        ? { appliesWhenKeywords: parsed.appliesWhenKeywords }
        : {}),
    });
  }

  // Required bio URLs
  const requiredBioUrls: { url: string; source: string; docUrl?: string }[] = [];
  const seenBioUrls = new Set<string>();
  for (const line of lines) {
    if (!/\b(bio|link\s+in\s+bio|profile\s+link|bio\s+url)\b/i.test(line)) continue;
    const urls = line.match(/https?:\/\/[^\s"'<>\\`)\]]+/gi) || [];
    for (const raw of urls) {
      const cleaned = cleanExtractedUrl(raw);
      if (!cleaned || seenBioUrls.has(cleaned.toLowerCase())) continue;
      seenBioUrls.add(cleaned.toLowerCase());
      requiredBioUrls.push({
        url: cleaned,
        source: sourceLabel,
        ...(docUrl ? { docUrl } : {}),
      });
    }
  }

  // Whop / Discord community group links
  const groupLinks: string[] = [];
  const seenGroupLinks = new Set<string>();
  for (const raw of normalized.match(/https?:\/\/[^\s"'<>\\`)\]]+/gi) || []) {
    const cleaned = cleanExtractedUrl(raw);
    if (!cleaned) continue;
    try {
      const parsed = new URL(cleaned);
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
      const isDiscordGroup =
        host === 'discord.gg' ||
        ((host === 'discord.com' || host === 'discordapp.com') &&
          /^\/invite\//i.test(parsed.pathname));
      const isWhopGroup =
        host === 'whop.com' || host.endsWith('.whop.com');
      if (!isDiscordGroup && !isWhopGroup) continue;
      const lower = cleaned.toLowerCase();
      if (!seenGroupLinks.has(lower)) {
        seenGroupLinks.add(lower);
        groupLinks.push(cleaned);
      }
    } catch {
      // Ignore invalid URL
    }
  }

  // Duration bounds
  let minClipSeconds: number | undefined;
  let maxClipSeconds: number | undefined;
  const rangeMatch = normalized.match(
    /(?:between|min(?:imum)?)\s+(\d{1,3})\s*(?:s|sec|seconds?)\s+(?:and|to|-|–)\s+(?:max(?:imum)?\s+)?(\d{1,3})\s*(?:s|sec|seconds?)/i
  );
  if (rangeMatch) {
    minClipSeconds = Number(rangeMatch[1]);
    maxClipSeconds = Number(rangeMatch[2]);
  } else {
    const minM = normalized.match(/(?:min(?:imum)?|at\s+least)\s+(\d{1,3})\s*(?:s|sec|seconds?)/i);
    const maxM = normalized.match(/(?:max(?:imum)?|up\s+to|under)\s+(\d{1,3})\s*(?:s|sec|seconds?)/i);
    if (minM) minClipSeconds = Number(minM[1]);
    if (maxM) maxClipSeconds = Number(maxM[1]);
  }

  // Required @account / @channel mentions inside rules lines
  const requiredHandles: string[] = [];
  const seenHandles = new Set<string>();
  const handleCueRx =
    /\b(tag|mention|credit|account|channel|follow|collab|collaborate|page|handle|profile|repost|shoutout|@)\b/i;
  for (const line of lines) {
    if (!line.includes('@') || !handleCueRx.test(line)) continue;
    const handleRx =
      /(?:^|[\s(>\[,"'«»:;])(@[A-Za-z0-9][A-Za-z0-9._-]{1,49})(?=$|[\s.,;:!?)\]"'»<>])/g;
    let hMatch: RegExpExecArray | null;
    while ((hMatch = handleRx.exec(line)) !== null) {
      const handle = hMatch[1].replace(/\.+$/, '');
      const bare = handle.slice(1).toLowerCase();
      if (bare.length < 2 || GLOBAL_NOISE_HANDLES.has(bare) || bare === 'cliplaunch') continue;
      if (!seenHandles.has(bare)) {
        seenHandles.add(bare);
        requiredHandles.push(handle);
      }
    }
  }

  // Prohibited & content rules (verbatim lines, skipping navigation/auth chrome and standalone source labels)
  const prohibitedContent: RuleEntry[] = [];
  const contentRules: RuleEntry[] = [];
  const otherRequirements: RuleEntry[] = [];
  const seenRuleLines = new Set<string>();
  const chromeNoiseRx =
    /^(?:sign\s+in|log\s+in|apply\s+to\s+join|join\s+campaign|visible\s+after\s+joining|privacy\s+policy|terms\s+of\s+service|cookie\s+policy)/i;

  for (const rawLine of lines) {
    if (isStandaloneSourceLabelNoise(rawLine)) continue;
    const line = stripTrailingSourceLabel(rawLine.replace(/^[\s\-–—•*·]+/, '').trim());
    if (line.length < 10 || line.length > 260) continue;
    if (chromeNoiseRx.test(line) || isStandaloneSourceLabelNoise(line)) continue;
    const lineKey = line.toLowerCase();
    if (seenRuleLines.has(lineKey)) continue;

    if (
      /\b(prohibited|banned|do\s+not|don't|must\s+not|never\s+include|no\s+watermarks?|no\s+slurs|not\s+allowed|strictly\s+forbidden|disqualified)\b/i.test(
        line
      )
    ) {
      if (prohibitedContent.length < 15) {
        seenRuleLines.add(lineKey);
        prohibitedContent.push({
          text: line,
          source: sourceLabel,
          ...(docUrl ? { docUrl } : {}),
        });
      }
    } else if (
      /^[\-–—•*]/.test(rawLine) ||
      /^\d+[.)]\s+/.test(rawLine) ||
      PINNED_COMMENT_LINE_CUE.test(line) ||
      /\b(9:16|vertical|captions?|subtitles?|audio|quality|seconds?|showcase|feature|clip\s+duration|resolution|must\s+(?:use|include|have|be|post|tag|mention|credit|link|add|show|say)|required|mandatory|obligatoire|watermark|original\s+footage|voiceover|credit\s+@|tag\s+@|mention\s+@|minimum|maximum|discord|whop)\b/i.test(
        line
      )
    ) {
      if (contentRules.length < 20) {
        seenRuleLines.add(lineKey);
        contentRules.push({
          text: line,
          source: sourceLabel,
          ...(docUrl ? { docUrl } : {}),
        });
      }
    }
  }

  const primaryBioUrl = selectPrimaryRequiredBioUrl(requiredBioUrls) || requiredBioUrls[0]?.url;
  const bioRule =
    requiredBioText || primaryBioUrl
      ? {
          ...(requiredBioText ? { requiredBioText } : {}),
          ...(primaryBioUrl ? { requiredBioUrl: primaryBioUrl } : {}),
        }
      : undefined;

  return {
    aiBanned: aiBanReasons.length > 0,
    aiBanReasons,
    mandatoryHashtags,
    requiredPhrases,
    requiredHandles,
    requiredBioUrls,
    ...(bioRule ? { bioRule } : {}),
    ...(pinnedCommentRule ? { pinnedCommentRule } : {}),
    ...(groupLinks.length > 0 ? { groupLinks } : {}),
    ...(exampleCaptions.length > 0 ? { exampleCaptions } : {}),
    contentRules,
    prohibitedContent,
    otherRequirements,
    ...(typeof minClipSeconds === 'number' ? { minClipSeconds } : {}),
    ...(typeof maxClipSeconds === 'number' ? { maxClipSeconds } : {}),
  };
}

const EXTRA_GENERIC_HANDLE_NOISE = new Set([
  'creator',
  'user',
  'username',
  'cliplaunch',
]);

const DOMAIN_OR_URL_HANDLE_RE =
  /(?:\.(?:com|net|org|io|ai|co|gg|tv|me|xyz|app|online|tech|dev|info|biz)\b|https?:)/i;

export const STRATEGY_HIGH_NOISE_TAGS = new Set([
  'ad',
  'fyp',
  'foryou',
  'foryoupage',
  'viral',
  'reels',
  'reel',
  'shorts',
  'short',
  'tiktok',
  'youtube',
  'instagram',
  'roblox',
  'robloxdev',
  'trading',
  'daytrading',
  'podcast',
  'podcasts',
  'clip',
  'clips',
  'clipping',
  'trending',
  'explore',
  'video',
  'videos',
  'mindset',
  'motivation',
  'motivational',
  'success',
  'business',
  'entrepreneur',
  'finance',
  'gaming',
  'comedy',
  'car',
  'cars',
]);

export function isDomainLikeHandle(raw: string): boolean {
  const cleaned = decodeHtmlAndEscapes(raw || '').trim();
  if (!cleaned) return true;
  if (DOMAIN_OR_URL_HANDLE_RE.test(cleaned)) return true;
  if (cleaned.includes('/')) return true;
  return false;
}

export function sanitizeComplianceKitMentions(rawHandles: string[]): string[] {
  const handleMap = new Map<string, string>();
  for (const raw of rawHandles) {
    if (typeof raw !== 'string') continue;
    const strippedPlatformSuffix = decodeHtmlAndEscapes(raw)
      .replace(
        /\s*\((?:Instagram|TikTok|YouTube|YouTube\s*Shorts|Instagram\s*Reels|X|Twitter|IG|TT|YT)[^)]*\)\s*$/i,
        ''
      )
      .trim();
    if (!strippedPlatformSuffix || isDomainLikeHandle(strippedPlatformSuffix)) {
      continue;
    }
    const atMatch = strippedPlatformSuffix.match(/@([A-Za-z0-9._-]{2,50})/);
    const candidate = atMatch
      ? `@${atMatch[1]}`
      : /^[A-Za-z0-9._-]{2,40}$/.test(strippedPlatformSuffix)
      ? `@${strippedPlatformSuffix}`
      : '';
    const clean = candidate.replace(/[,;:!?]+$/, '').replace(/\.+$/, '').trim();
    if (!clean.startsWith('@') || clean.length < 3) continue;
    if (isDomainLikeHandle(clean)) continue;
    // Preserve leading/trailing underscores verbatim (e.g. @ismailvali_); only strip accidental dots.
    const body = clean.slice(1).replace(/^\.+|\.+$/g, '');
    const bare = body.toLowerCase();
    if (bare.length < 2) continue;
    if (GLOBAL_NOISE_HANDLES.has(bare) || EXTRA_GENERIC_HANDLE_NOISE.has(bare)) continue;
    const truncatedByUnderscore = Array.from(handleMap.keys()).some(
      (existing) => existing !== bare && existing.replace(/_+$/, '') === bare
    );
    if (truncatedByUnderscore) continue;
    if (!handleMap.has(bare)) {
      handleMap.set(bare, `@${body}`);
    }
  }
  return Array.from(handleMap.values());
}

export function sanitizeComplianceKitHashtags(rawTags: string[]): string[] {
  const seen = new Map<string, string>();
  for (const raw of rawTags) {
    if (typeof raw !== 'string') continue;
    const decoded = decodeHtmlAndEscapes(raw)
      .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '')
      .trim();
    if (!decoded) continue;
    const parts = decoded.split(/[\s,]+/).filter(Boolean);
    for (const part of parts) {
      const clean = part.replace(/[^#A-Za-z0-9_]/g, '');
      if (!clean) continue;
      const withHash = clean.startsWith('#') ? clean : `#${clean}`;
      const body = withHash.slice(1);
      if (body.length < 2) continue;
      if (/^x[0-9a-f]{2,4}$/i.test(body)) continue;
      if (/^u[0-9a-f]{4}$/i.test(body)) continue;
      if (/^\d+$/.test(body)) continue;
      if (/^(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(body)) continue;
      const lower = withHash.toLowerCase();
      if (
        lower === '#fyp' ||
        lower === '#foryou' ||
        lower === '#viral' ||
        lower === '#tiktok' ||
        lower === '#instagram' ||
        lower === '#youtube'
      ) {
        continue;
      }
      if (!seen.has(lower)) {
        seen.set(lower, withHash);
      }
    }
  }
  return Array.from(seen.values());
}

export function sanitizeCampaignSearchStrategy(
  raw: Partial<CampaignSearchStrategy> | undefined,
  context: {
    campaignTitle?: string;
    summary?: string;
    promotedEntities?: string[];
    entitySearchTerms?: string[];
    entityHashtags?: string[];
    broadCategories?: string[];
    mandatoryHashtags?: string[];
    requiredHandles?: string[];
    excludedNoiseTerms?: string[];
  } = {}
): CampaignSearchStrategy {
  const cleanText = (s: string): string =>
    decodeHtmlAndEscapes(s || '')
      .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '')
      .replace(/\s+/g, ' ')
      .trim();

  const rawTitle = cleanText(context.campaignTitle || '');
  const strippedTitle = hasStripWorthyTitleSuffix(rawTitle)
    ? stripAgencyNoiseFromTitle(rawTitle)
    : rawTitle;
  const rawTitleLower =
    rawTitle && strippedTitle && rawTitle.toLowerCase() !== strippedTitle.toLowerCase()
      ? rawTitle.toLowerCase()
      : '';

  const noiseSet = new Set<string>([
    ...Array.from(STRATEGY_HIGH_NOISE_TAGS),
    ...(context.excludedNoiseTerms || []).map((t) => cleanText(t).toLowerCase().replace(/^[#@]+/, '')),
    ...(raw?.excludedNoiseTerms || []).map((t) => cleanText(t).toLowerCase().replace(/^[#@]+/, '')),
  ]);

  const promotedSlugs = (context.promotedEntities || [])
    .map((e) => cleanText(e).toLowerCase().replace(/[^a-z0-9]/g, ''))
    .filter((s) => s.length >= 3);

  const broadSlugs = new Set(
    (context.broadCategories || [])
      .map((c) => cleanText(c).toLowerCase().replace(/[^a-z0-9]/g, ''))
      .filter((s) => s.length >= 3 && !promotedSlugs.some((p) => p.includes(s)))
  );

  // 1. cleanSearchQueries: 2-3 short brand+niche queries, NO '#', <= 3 words, never compound multi-hashtag strings
  const querySeen = new Set<string>();
  const cleanSearchQueries: string[] = [];
  const rawQueryCandidates = [
    ...(Array.isArray(raw?.cleanSearchQueries) ? raw!.cleanSearchQueries : []),
    ...(Array.isArray(raw?.fallbackKeywords) ? raw!.fallbackKeywords : []),
    ...(Array.isArray(raw?.captionPhraseQueries) ? raw!.captionPhraseQueries : []),
    ...(context.entitySearchTerms || []),
    ...(context.promotedEntities || []),
  ];
  const pushCleanQuery = (item: string) => {
    const t = cleanText(item);
    if (!t) return;
    // Reject any query containing hashtags, URLs/domains, or > 3 words
    if (t.includes('#')) return;
    if (isDomainLikeHandle(t)) return;
    if (rawTitleLower && t.toLowerCase() === rawTitleLower) return;
    const noAt = t.replace(/^@+/, '').replace(/\s+/g, ' ').trim();
    if (!noAt) return;
    const words = noAt.split(/\s+/).filter(Boolean);
    if (words.length === 0 || words.length > 3) return;
    const bounded = words.join(' ');
    if (bounded.length < 3) return;
    const compact = bounded.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (compact.length < 3) return;
    if (
      noiseSet.has(bounded.toLowerCase()) ||
      noiseSet.has(compact) ||
      (broadSlugs.has(compact) && !promotedSlugs.some((p) => compact.includes(p)))
    ) {
      return;
    }
    const key = bounded.toLowerCase();
    if (!querySeen.has(key) && cleanSearchQueries.length < 3) {
      querySeen.add(key);
      cleanSearchQueries.push(bounded);
    }
  };
  for (const item of rawQueryCandidates) {
    pushCleanQuery(item);
    if (cleanSearchQueries.length >= 3) break;
  }
  if (cleanSearchQueries.length === 0 && strippedTitle) {
    pushCleanQuery(strippedTitle);
  }

  // 2. cleanHashtags: 1-2 unique brand-specific tags WITHOUT '#', excluding high-noise generic tags
  const hashtagSeen = new Set<string>();
  const cleanHashtags: string[] = [];
  const rawTagCandidates = [
    ...(Array.isArray(raw?.cleanHashtags) ? raw!.cleanHashtags : []),
    ...(Array.isArray(raw?.primaryHashtags) ? raw!.primaryHashtags : []),
    ...(context.entityHashtags || []),
    ...(context.promotedEntities || []),
    ...(context.mandatoryHashtags || []),
  ];
  for (const item of rawTagCandidates) {
    const t = cleanText(item);
    if (!t || isDomainLikeHandle(t)) continue;
    const slug = t.toLowerCase().replace(/^#+/, '').replace(/[^a-z0-9_]/g, '');
    if (slug.length < 3) continue;
    if (STRATEGY_HIGH_NOISE_TAGS.has(slug)) continue;
    if (broadSlugs.has(slug) && !promotedSlugs.some((p) => slug.includes(p))) continue;
    if (
      noiseSet.has(slug) &&
      !promotedSlugs.some((p) => slug.includes(p) || p.includes(slug))
    ) {
      continue;
    }
    if (!hashtagSeen.has(slug)) {
      hashtagSeen.add(slug);
      cleanHashtags.push(slug);
      if (cleanHashtags.length >= 2) break;
    }
  }

  // 3. validHandles: real social handles WITHOUT '@', strictly excluding domain names & URLs
  // Prioritize deterministic context.requiredHandles so exact punctuation/trailing underscores (e.g. @ismailvali_) take precedence.
  const sanitizedMentions = sanitizeComplianceKitMentions([
    ...(context.requiredHandles || []),
    ...(Array.isArray(raw?.complianceKitMentions) ? raw!.complianceKitMentions : []),
    ...(Array.isArray(raw?.validHandles) ? raw!.validHandles : []),
    ...(raw?.creatorInstagramHandle ? [raw.creatorInstagramHandle] : []),
  ]);
  const validHandles = sanitizedMentions.map((h) => h.replace(/^@+/, ''));

  // 4. complianceKitMentions: deduplicated @handle list (never domains)
  const kitMentionInput = [
    ...(context.requiredHandles || []),
    ...(Array.isArray(raw?.complianceKitMentions) ? raw!.complianceKitMentions : []),
  ];
  const complianceKitMentions = sanitizeComplianceKitMentions(kitMentionInput);

  // 5. complianceKitHashtags: case-insensitively deduplicated #tag list
  const kitTagInput =
    Array.isArray(raw?.complianceKitHashtags) && raw!.complianceKitHashtags.length > 0
      ? raw!.complianceKitHashtags
      : context.mandatoryHashtags || [];
  const complianceKitHashtags = sanitizeComplianceKitHashtags(kitTagInput);

  // 6. topicFingerprint: 1-sentence description of what an authentic campaign video must show/mention
  const rawFingerprint = cleanText(raw?.topicFingerprint || '');
  const brandLabel =
    cleanSearchQueries[0] ||
    (context.promotedEntities || [])[0] ||
    strippedTitle ||
    rawTitle ||
    'the promoted brand';
  const topicFingerprint =
    rawFingerprint.length >= 16
      ? rawFingerprint
      : cleanText(
          `Videos must authentically showcase, discuss, or promote ${brandLabel}${
            context.summary ? ` (${cleanText(context.summary).slice(0, 140)})` : ''
          }.`
        );

  const primaryHashtags = Array.from(
    new Set([
      ...cleanHashtags,
      ...((Array.isArray(raw?.primaryHashtags) ? raw!.primaryHashtags : [])
        .map((t) => cleanText(t).toLowerCase().replace(/[^a-z0-9]/g, ''))
        .filter((s) => s.length >= 3 && !STRATEGY_HIGH_NOISE_TAGS.has(s))),
    ])
  ).slice(0, 3);

  const rawFallbackCleaned = (Array.isArray(raw?.fallbackKeywords) ? raw!.fallbackKeywords : [])
    .map((k) => cleanText(k))
    .filter((k) => k.length >= 3 && !isDomainLikeHandle(k));
  const fallbackKeywords = Array.from(
    new Set(
      rawFallbackCleaned.length > 0 ? rawFallbackCleaned : cleanSearchQueries
    )
  ).slice(0, 4);

  const excludedNoiseTerms = Array.from(
    new Set([
      ...(raw?.excludedNoiseTerms || []).map((t) => cleanText(t).toLowerCase()),
      ...(context.excludedNoiseTerms || []).map((t) => cleanText(t).toLowerCase()),
    ].filter(Boolean))
  ).slice(0, 24);

  const hashtagQueries = Array.from(
    new Set([
      ...cleanHashtags,
      ...primaryHashtags,
      ...((Array.isArray(raw?.hashtagQueries) ? raw!.hashtagQueries : [])
        .map((t) => cleanText(t).toLowerCase().replace(/[^a-z0-9]/g, ''))
        .filter((s) => s.length >= 3 && !STRATEGY_HIGH_NOISE_TAGS.has(s))),
    ])
  ).slice(0, 5);

  const captionPhraseQueries = Array.from(
    new Set([
      ...cleanSearchQueries,
      ...((Array.isArray(raw?.captionPhraseQueries) ? raw!.captionPhraseQueries : [])
        .map((q) => cleanText(q))
        .filter((q) => q.length >= 3 && !isDomainLikeHandle(q))),
    ])
  ).slice(0, 6);

  const clipperHandleQueries = Array.from(
    new Set([
      ...validHandles.map((h) => h.toLowerCase()),
      ...((Array.isArray(raw?.clipperHandleQueries) ? raw!.clipperHandleQueries : [])
        .map((h) => cleanText(h).replace(/^@+/, '').toLowerCase())
        .filter((h) => h.length >= 3 && !isDomainLikeHandle(h))),
    ])
  ).slice(0, 4);

  const primaryTags = Array.from(
    new Set([
      ...cleanHashtags,
      ...((Array.isArray(raw?.primaryTags) ? raw!.primaryTags : [])
        .map((t) => cleanText(t).toLowerCase().replace(/[^a-z0-9]/g, ''))
        .filter((s) => s.length >= 3 && !STRATEGY_HIGH_NOISE_TAGS.has(s))),
    ])
  ).slice(0, 2);

  const creatorInstagramHandle =
    validHandles[0] ||
    (raw?.creatorInstagramHandle && !isDomainLikeHandle(raw.creatorInstagramHandle)
      ? cleanText(raw.creatorInstagramHandle).replace(/^@+/, '').toLowerCase()
      : undefined);

  return {
    cleanSearchQueries,
    cleanHashtags,
    validHandles,
    topicFingerprint,
    complianceKitMentions,
    complianceKitHashtags,
    primaryHashtags,
    fallbackKeywords,
    excludedNoiseTerms,
    hashtagQueries,
    captionPhraseQueries,
    clipperHandleQueries,
    primaryTags,
    ...(creatorInstagramHandle ? { creatorInstagramHandle } : {}),
  };
}

export function dedupeNormalizedHandles(rawHandles: string[]): string[] {
  const handleMap = new Map<string, string>();
  for (const raw of rawHandles) {
    if (typeof raw !== 'string') continue;
    const strippedPlatformSuffix = decodeHtmlAndEscapes(raw)
      .replace(
        /\s*\((?:Instagram|TikTok|YouTube|YouTube\s*Shorts|Instagram\s*Reels|X|Twitter|IG|TT|YT)[^)]*\)\s*$/i,
        ''
      )
      .trim();
    const match = strippedPlatformSuffix.match(/@([A-Za-z0-9._-]{2,50})/);
    const candidate = match ? `@${match[1]}` : strippedPlatformSuffix;
    const clean = candidate.replace(/[.,;:!?]+$/, '').trim();
    if (!clean.startsWith('@') || clean.length < 3) continue;

    if (isDomainLikeHandle(clean)) {
      continue;
    }

    const bare = clean.slice(1).toLowerCase();
    if (GLOBAL_NOISE_HANDLES.has(bare) || EXTRA_GENERIC_HANDLE_NOISE.has(bare)) continue;
    if (!handleMap.has(bare)) {
      handleMap.set(bare, clean);
    }
  }
  return Array.from(handleMap.values());
}

const EXCLUDED_PLATFORM_DOMAIN_ROOTS = new Set([
  'tiktok',
  'youtube',
  'youtu',
  'instagram',
  'instagr',
  'google',
  'dropbox',
  'mega',
  'notion',
  'contentrewards',
  'whop',
  'bit',
  'linktr',
  'beacons',
  'twitter',
  'x',
  'discord',
  'facebook',
  'fb',
  'apple',
  'spotify',
]);

function normalizeCreatorSlug(raw: string): string {
  return decodeHtmlAndEscapes(raw || '')
    .replace(/^@/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function extractOfficialBrandSlugs(
  rules?: Partial<CampaignRules>,
  context?: { title?: string; summary?: string }
): Set<string> {
  const slugs = new Set<string>();

  for (const h of dedupeNormalizedHandles(rules?.requiredHandles || [])) {
    const norm = normalizeCreatorSlug(h);
    if (norm.length >= 3) {
      slugs.add(norm);
    }
  }

  const textSources = [
    ...(rules?.requiredBioUrls || []).map((b) => b.url),
    context?.title || '',
    context?.summary || '',
    ...(rules?.contentRules || []).map((r) => r.text),
  ]
    .filter(Boolean)
    .join('\n');

  const urlMatches = textSources.match(/https?:\/\/[^\s"'<>)]+/gi) || [];
  const bareDomainMatches =
    textSources.match(/\b[a-z0-9][a-z0-9-]{2,}\.(?:app|com|io|co|ai|gg|xyz|org|net)\b/gi) || [];

  const candidateDomains = [...urlMatches, ...bareDomainMatches];
  for (const rawDomain of candidateDomains) {
    let host = '';
    try {
      const normalizedUrl = rawDomain.startsWith('http')
        ? rawDomain
        : `https://${rawDomain}`;
      host = new URL(normalizedUrl).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      continue;
    }
    if (!host || !host.includes('.')) continue;

    const parts = host.split('.').filter(Boolean);
    const primaryLabel = parts.length >= 2 ? parts[0] : '';
    if (!primaryLabel || EXCLUDED_PLATFORM_DOMAIN_ROOTS.has(primaryLabel)) continue;

    const collapsedHost = host.replace(/[^a-z0-9]/g, '');
    if (collapsedHost.length >= 4) {
      slugs.add(collapsedHost);
    }
    if (primaryLabel.length >= 4) {
      slugs.add(primaryLabel);
      slugs.add(`${primaryLabel}app`);
      slugs.add(`${primaryLabel}official`);
      slugs.add(`official${primaryLabel}`);
    }
  }

  return slugs;
}

export function isOfficialBrandCreatorHandle(
  video: Pick<CandidateVideo, 'authorHandle' | 'channelName'>,
  officialSlugs: Set<string>
): boolean {
  if (officialSlugs.size === 0) return false;
  const rawHandle = (video.authorHandle || '').trim();
  if (rawHandle && rawHandle.toLowerCase() !== '@creator') {
    const normHandle = normalizeCreatorSlug(rawHandle);
    if (normHandle.length >= 3 && officialSlugs.has(normHandle)) {
      return true;
    }
  }
  const rawChannel = (video.channelName || '').trim();
  if (rawChannel) {
    const normChannel = normalizeCreatorSlug(rawChannel);
    if (normChannel.length >= 3 && officialSlugs.has(normChannel)) {
      return true;
    }
  }
  return false;
}

export function computeCreatorCaptionFingerprint(v: {
  authorHandle?: string;
  caption?: string;
  title?: string;
}): string {
  const normAuthor = (v.authorHandle || '')
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9]/g, '');

  const normCaption = (v.caption || v.title || '')
    .toLowerCase()
    .replace(/#[a-z0-9_]+/gi, '')
    .replace(/@[a-z0-9_]+/gi, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 40);

  if (normAuthor && normCaption) {
    return `${normAuthor}::${normCaption}`;
  }
  if (normAuthor) {
    const rawFallback = (v.caption || v.title || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 25);
    return `${normAuthor}::${rawFallback}`;
  }
  return `unknown::${normCaption}`;
}

export function isDirectSocialVideoUrl(url: string): boolean {
  if (!url || typeof url !== 'string') return false;
  return (
    /https?:\/\/(?:www\.|m\.)?tiktok\.com\/@[a-zA-Z0-9_.]+\/video\/\d+/i.test(url) ||
    /https?:\/\/(?:vt|vm)\.tiktok\.com\/[a-zA-Z0-9]+/i.test(url) ||
    /https?:\/\/(?:www\.)?instagram\.com\/(?:reel|reels|p)\/[a-zA-Z0-9_-]+/i.test(url) ||
    /https?:\/\/(?:www\.)?youtube\.com\/shorts\/[a-zA-Z0-9_-]+/i.test(url) ||
    /https?:\/\/(?:www\.)?youtube\.com\/watch\?v=[a-zA-Z0-9_-]+/i.test(url) ||
    /https?:\/\/youtu\.be\/[a-zA-Z0-9_-]+/i.test(url)
  );
}

export function canonicalizeVideoUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    // TikTok
    const ttMatch = u.pathname.match(/\/(@[a-zA-Z0-9_.]+\/video\/\d+)/i);
    if (ttMatch) {
      return `https://www.tiktok.com/${ttMatch[1]}`;
    }
    // Instagram
    const igMatch = u.pathname.match(/\/(reel|reels|p)\/([a-zA-Z0-9_-]+)/i);
    if (igMatch) {
      return `https://www.instagram.com/${igMatch[1].toLowerCase()}/${igMatch[2]}/`;
    }
    // YouTube Shorts
    const ytShortMatch = u.pathname.match(/\/shorts\/([a-zA-Z0-9_-]+)/i);
    if (ytShortMatch) {
      return `https://www.youtube.com/shorts/${ytShortMatch[1]}`;
    }
    // YouTube Watch / youtu.be
    const vParam = u.searchParams.get('v');
    if (vParam) {
      return `https://www.youtube.com/watch?v=${vParam}`;
    }
    if (u.hostname === 'youtu.be') {
      const id = u.pathname.replace(/^\/+/, '');
      if (id) return `https://www.youtube.com/watch?v=${id}`;
    }
    return rawUrl.trim();
  } catch {
    return rawUrl.trim();
  }
}

export function inferRecurringHashtagsFromClips(
  clips: Pick<
    CandidateVideo,
    'caption' | 'hashtags' | 'title' | 'description' | 'views' | 'verificationTier'
  >[],
  minClipCount = 2
): string[] {
  const qualifying = (clips || [])
    .filter((c) => c.verificationTier !== 'rejected')
    .sort((a, b) => (b.views || 0) - (a.views || 0))
    .slice(0, 5);
  if (qualifying.length < minClipCount) return [];

  const counts = new Map<
    string,
    { canonical: string; clipCount: number; totalViews: number }
  >();

  for (const clip of qualifying) {
    const corpus = `${clip.title || ''} ${clip.caption || ''} ${clip.description || ''}`;
    const rawTags = [
      ...(clip.hashtags || []),
      ...(corpus.match(/#[A-Za-z][A-Za-z0-9_]{1,40}/g) || []),
    ];
    const cleanPerClip = sanitizeHashtagList(rawTags).filter(
      (tag) => !isGenericBroadHashtag(tag) && !isBlacklistedHashtag(tag)
    );
    const seenLower = new Set<string>();
    for (const tag of cleanPerClip) {
      const lower = tag.toLowerCase();
      if (seenLower.has(lower)) continue;
      seenLower.add(lower);
      const prev = counts.get(lower);
      if (prev) {
        prev.clipCount += 1;
        prev.totalViews += Math.max(0, Number(clip.views) || 0);
      } else {
        counts.set(lower, {
          canonical: tag,
          clipCount: 1,
          totalViews: Math.max(0, Number(clip.views) || 0),
        });
      }
    }
  }

  return Array.from(counts.values())
    .filter((entry) => entry.clipCount >= minClipCount)
    .sort(
      (a, b) =>
        b.clipCount - a.clipCount || b.totalViews - a.totalViews
    )
    .slice(0, 5)
    .map((entry) => entry.canonical);
}

export function mergeRules(
  base: Partial<CampaignRules>,
  incoming: Partial<CampaignRules> = {}
): CampaignRules {
  const aiBanReasons = Array.from(
    new Set([...(base.aiBanReasons || []), ...(incoming.aiBanReasons || [])])
  );

  const tagMap = new Map<string, string>();
  for (const cleanTag of sanitizeHashtagList([
    ...(base.mandatoryHashtags || []),
    ...(incoming.mandatoryHashtags || []),
  ])) {
    const lower = cleanTag.toLowerCase();
    if (!tagMap.has(lower)) tagMap.set(lower, cleanTag);
  }

  const dedupedHandles = dedupeNormalizedHandles([
    ...(base.requiredHandles || []),
    ...(incoming.requiredHandles || []),
  ]);

  const bioMap = new Map<string, { url: string; source: string; docUrl?: string }>();
  for (const b of [...(base.requiredBioUrls || []), ...(incoming.requiredBioUrls || [])]) {
    const key = b.url.trim().toLowerCase();
    if (key && !bioMap.has(key)) bioMap.set(key, b);
  }
  const mergedBioUrls = Array.from(bioMap.values());
  const primaryBioUrl =
    incoming.bioRule?.requiredBioUrl?.trim() ||
    base.bioRule?.requiredBioUrl?.trim() ||
    selectPrimaryRequiredBioUrl(mergedBioUrls) ||
    mergedBioUrls[0]?.url;

  const rawBioText =
    incoming.bioRule?.requiredBioText?.trim() ||
    base.bioRule?.requiredBioText?.trim();
  const requiredBioText = rawBioText
    ? cleanPhraseForCaption(stripTrailingSourceLabel(rawBioText))
    : undefined;

  const exampleSet = new Set<string>();
  const exampleCaptions: string[] = [];
  for (const ex of [...(base.exampleCaptions || []), ...(incoming.exampleCaptions || [])]) {
    const cleanEx = cleanPhraseForCaption(stripTrailingSourceLabel(ex || ''));
    if (!cleanEx) continue;
    const key = collapseWhitespaceLower(cleanEx);
    if (!key || exampleSet.has(key)) continue;
    exampleSet.add(key);
    exampleCaptions.push(cleanEx);
  }

  const bioTextKey = requiredBioText ? collapseWhitespaceLower(requiredBioText) : '';
  const phraseMap = new Map<string, RuleEntry>();
  for (const entry of [
    ...(base.requiredPhrases || []),
    ...(incoming.requiredPhrases || []),
  ]) {
    const cleanText = stripTrailingSourceLabel(cleanPhraseForCaption(entry.text));
    if (!cleanText || isStandaloneSourceLabelNoise(cleanText)) continue;
    if (isBioTextRuleLine(cleanText) || isExampleCaptionHeaderLine(cleanText)) continue;
    const key = collapseWhitespaceLower(cleanText);
    if (!key) continue;
    if (bioTextKey && key === bioTextKey) continue;
    if (exampleSet.has(key)) continue;
    const prev = phraseMap.get(key);
    const incomingKeywords = (entry.appliesWhenKeywords || []).filter(Boolean);
    if (!prev) {
      phraseMap.set(key, {
        ...entry,
        text: cleanText,
        ...(incomingKeywords.length > 0 ? { appliesWhenKeywords: Array.from(new Set(incomingKeywords)) } : {}),
      });
    } else {
      const mergedKeywords = Array.from(
        new Set([...(prev.appliesWhenKeywords || []), ...incomingKeywords])
      );
      phraseMap.set(key, {
        ...prev,
        docUrl: prev.docUrl || entry.docUrl,
        ...(mergedKeywords.length > 0 ? { appliesWhenKeywords: mergedKeywords } : {}),
      });
    }
  }

  const mergeEntryList = (a: RuleEntry[] = [], b: RuleEntry[] = []): RuleEntry[] => {
    const map = new Map<string, RuleEntry>();
    for (const item of [...a, ...b]) {
      const cleanedText = stripTrailingSourceLabel(item.text);
      if (!cleanedText || isStandaloneSourceLabelNoise(cleanedText)) continue;
      const k = collapseWhitespaceLower(cleanedText);
      if (k && !map.has(k)) {
        map.set(k, { ...item, text: cleanedText });
      }
    }
    return Array.from(map.values());
  };

  const mergedGroupLinks = Array.from(
    new Set(
      [...(base.groupLinks || []), ...(incoming.groupLinks || [])]
        .map((u) => (typeof u === 'string' ? u.trim() : ''))
        .filter(Boolean)
    )
  );

  const pinnedCommentRule =
    (incoming.pinnedCommentRule || base.pinnedCommentRule || '').trim() || undefined;

  const bioRule =
    requiredBioText || primaryBioUrl
      ? {
          ...(requiredBioText ? { requiredBioText } : {}),
          ...(primaryBioUrl ? { requiredBioUrl: primaryBioUrl } : {}),
        }
      : undefined;

  return {
    aiBanned: Boolean(base.aiBanned || incoming.aiBanned),
    aiBanReasons,
    mandatoryHashtags: Array.from(tagMap.values()),
    requiredPhrases: Array.from(phraseMap.values()),
    requiredHandles: dedupedHandles,
    requiredBioUrls: mergedBioUrls,
    ...(bioRule ? { bioRule } : {}),
    ...(pinnedCommentRule ? { pinnedCommentRule } : {}),
    ...(mergedGroupLinks.length > 0 ? { groupLinks: mergedGroupLinks } : {}),
    ...(exampleCaptions.length > 0 ? { exampleCaptions } : {}),
    contentRules: mergeEntryList(base.contentRules, incoming.contentRules),
    prohibitedContent: mergeEntryList(base.prohibitedContent, incoming.prohibitedContent),
    otherRequirements: mergeEntryList(base.otherRequirements, incoming.otherRequirements),
    minEngagementRate: incoming.minEngagementRate ?? base.minEngagementRate,
    minClipSeconds: incoming.minClipSeconds ?? base.minClipSeconds,
    maxClipSeconds: incoming.maxClipSeconds ?? base.maxClipSeconds,
    audienceGeoRequirement: incoming.audienceGeoRequirement ?? base.audienceGeoRequirement,
  };
}

export function parseCampaignStartDate(
  html: string,
  refDate: Date = new Date()
): { startDate?: string; startDateIsApprox: boolean } {
  // 1. Exact escaped or unescaped JSON timestamp inside Next.js hydration payloads
  const jsonTsMatch = html.match(
    /(?:\\?"|")(?:createdAt|startDate|launchedAt|publishedAt|startsAt)(?:\\?"|")\s*:\s*(?:\\?"|")(\d{4}-\d{2}-\d{2})T[^"\\]+(?:\\?"|")/i
  );
  if (jsonTsMatch?.[1]) {
    return { startDate: jsonTsMatch[1], startDateIsApprox: false };
  }

  // 2. Visible relative launch dates ("Launched 1 week ago", "Launched 3 days ago", "Launched yesterday")
  const textOnly = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

  const refUtc = new Date(
    Date.UTC(refDate.getUTCFullYear(), refDate.getUTCMonth(), refDate.getUTCDate())
  );

  if (/\b(?:launched|created|started|posted)\s+yesterday\b/i.test(textOnly)) {
    refUtc.setUTCDate(refUtc.getUTCDate() - 1);
    return { startDate: refUtc.toISOString().slice(0, 10), startDateIsApprox: true };
  }
  if (/\b(?:launched|created|started|posted)\s+today\b/i.test(textOnly)) {
    return { startDate: refUtc.toISOString().slice(0, 10), startDateIsApprox: true };
  }

  const relMatch = textOnly.match(
    /\b(?:launched|created|started|posted)?\s*(\d+|a|an)\s+(day|days|week|weeks|month|months|hour|hours)\s+ago\b/i
  );
  if (relMatch) {
    const qty = /^a|an$/i.test(relMatch[1]) ? 1 : parseInt(relMatch[1], 10);
    const unit = relMatch[2].toLowerCase();
    if (Number.isFinite(qty) && qty >= 0) {
      if (unit.startsWith('hour')) {
        refUtc.setUTCDate(refUtc.getUTCDate() - (qty >= 12 ? 1 : 0));
      } else if (unit.startsWith('day')) {
        refUtc.setUTCDate(refUtc.getUTCDate() - qty);
      } else if (unit.startsWith('week')) {
        refUtc.setUTCDate(refUtc.getUTCDate() - qty * 7);
      } else if (unit.startsWith('month')) {
        refUtc.setUTCDate(refUtc.getUTCDate() - qty * 30);
      }
      return { startDate: refUtc.toISOString().slice(0, 10), startDateIsApprox: true };
    }
  }

  return { startDateIsApprox: true };
}

const DISCOVERY_BOILERPLATE = new Set([
  'googledoc',
  'google',
  'doc',
  'docs',
  'sent',
  'apply',
  'join',
  'joining',
  'viralclips',
  'brief',
  'briefs',
  'campaign',
  'campaigns',
  'contentrewards',
  'content',
  'rewards',
  'cliplaunch',
  'bounty',
  'materials',
  'material',
  'reference',
  'visible',
  'once',
  'after',
  'dashboard',
  'unlock',
  'unlocked',
  'video',
  'videos',
  'clip',
  'clips',
  'clipping',
  'clippers',
  'creator',
  'creators',
  'tiktok',
  'instagram',
  'youtube',
  'shorts',
  'reels',
  'reel',
  'viral',
  'university',
  'enrollment',
  'enroll',
  'link',
  'bio',
  'university-enroll',
  'x27',
  'kitchen',
  'appliances',
  'x',
  'for',
  'the',
  'and',
  'with',
  'from',
  'your',
  'this',
  'that',
  'into',
  'you',
  'to',
  'in',
  'on',
  'of',
  'a',
  'an',
]);

const TITLE_DESCRIPTOR_SEGMENT_RE =
  /(?:^|\b)(?:app\s+clipping|clipping\s+campaign|clips?\s+bounty|clipping\s+bounty|comedy\s+special|stand[\s-]?up\s+special|netflix\s+special|podcast\s+clips?|official\s+campaign|wave\s*\d+|clipping|bounty|campaign)\s*$/i;

const TITLE_COLON_OR_DASH_SUFFIX_RE =
  /\s*(?::|\s[-–—])\s*(?:comedy\s+special|stand[\s-]?up\s+special|netflix\s+special|podcast\s+clips?|app\s+clipping|clipping\s+campaign|clips?\s+bounty|clipping\s+bounty|official\s+campaign|wave\s*\d+|clipping|bounty|campaign)\b.*$/i;

function cleanSingleTitleSegment(raw: string): string {
  return decodeHtmlAndEscapes(raw)
    .replace(/[®™©]/g, '')
    .replace(/\s+[x×]\s+viral\s*clips\b.*$/i, '')
    .replace(/\s+[x×]\s+[a-z0-9._-]*clips?\b.*$/i, '')
    .replace(TITLE_COLON_OR_DASH_SUFFIX_RE, '')
    .replace(/\s+(?:app\s+clipping|clipping\s+campaign|clips?\s+bounty|clipping\s+bounty|official\s+campaign|wave\s*\d+|bounty|campaign)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripAgencyNoiseFromTitle(title: string): string {
  const decoded = decodeHtmlAndEscapes(title || '')
    .replace(/[®™©]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!decoded) return '';

  if (decoded.includes('|')) {
    const rawParts = decoded
      .split('|')
      .map((p) => p.trim())
      .filter(Boolean);
    const nonDescriptorParts = rawParts.filter(
      (p) => !TITLE_DESCRIPTOR_SEGMENT_RE.test(p)
    );
    const chosenParts =
      nonDescriptorParts.length > 0 ? nonDescriptorParts : rawParts;
    const cleanedParts = chosenParts
      .map((p) => cleanSingleTitleSegment(p))
      .filter(Boolean);
    if (cleanedParts.length > 0) {
      return cleanedParts.join(' ').replace(/\s+/g, ' ').trim();
    }
  }

  return cleanSingleTitleSegment(decoded);
}

export function hasStripWorthyTitleSuffix(title: string): boolean {
  const raw = decodeHtmlAndEscapes(title || '')
    .replace(/[®™©]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) return false;
  const stripped = stripAgencyNoiseFromTitle(raw);
  if (stripped && stripped.toLowerCase() !== raw.toLowerCase()) {
    return true;
  }
  return (
    TITLE_COLON_OR_DASH_SUFFIX_RE.test(raw) ||
    /\|\s*/.test(raw) ||
    /\b(?:app\s+clipping|clipping\s+campaign|clips?\s+bounty|comedy\s+special|wave\s*\d+)\b/i.test(
      raw
    )
  );
}

export function extractCleanEntityTermsFromTitle(rawTitle: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (val: string) => {
    const clean = val.replace(/\s+/g, ' ').trim();
    if (!clean || clean.length < 2) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };

  const stripped = stripAgencyNoiseFromTitle(rawTitle);
  if (stripped) {
    push(stripped);
    const spacedCamel = stripped.replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim();
    if (spacedCamel && spacedCamel.toLowerCase() !== stripped.toLowerCase()) {
      push(spacedCamel);
    }
  }
  return out;
}

export function formatCampaignDisplayEntityTerms(campaign: {
  title?: string;
  entitySearchTerms?: string[];
  promotedEntities?: string[];
  subjectEntities?: string[];
}): string {
  const rawEntityList = (
    campaign.entitySearchTerms?.length
      ? campaign.entitySearchTerms
      : campaign.promotedEntities?.length
      ? campaign.promotedEntities
      : campaign.subjectEntities || []
  )
    .map((t) => stripAgencyNoiseFromTitle(t) || t.trim())
    .map((t) => t.replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '').trim())
    .filter(Boolean);

  const displayEntityTerms: string[] = [];
  const seenEntityLower = new Set<string>();
  for (const term of rawEntityList) {
    const lower = term.toLowerCase();
    if (seenEntityLower.has(lower)) continue;
    if (
      displayEntityTerms.length >= 2 &&
      displayEntityTerms.some((existing) => lower.includes(existing.toLowerCase()))
    ) {
      continue;
    }
    seenEntityLower.add(lower);
    displayEntityTerms.push(term);
    if (displayEntityTerms.length >= 3) break;
  }

  return (
    displayEntityTerms.join(', ') ||
    stripAgencyNoiseFromTitle(campaign.title || '') ||
    (campaign.title || '').replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '').trim() ||
    'this campaign'
  );
}

export function cleanDiscoveryKeyword(raw: string): string {
  const tokens = decodeHtmlAndEscapes(raw)
    .replace(/[®™©]/g, ' ')
    .replace(/[#@][A-Za-z0-9_.-]+/g, ' ')
    .replace(/[^A-Za-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean);
  const kept: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const w = tokens[i];
    const lower = w.toLowerCase();
    if (DISCOVERY_BOILERPLATE.has(lower)) continue;
    if (w.length >= 2 || (kept.length > 0 && /^\d+$/.test(w))) {
      kept.push(w);
    }
  }
  return kept.join(' ').trim();
}

const COMMON_FIRST_NAMES = new Set([
  'alex', 'andrew', 'anthony', 'ben', 'brandon', 'brian', 'chris', 'daniel', 'david',
  'dylan', 'ethan', 'ryan', 'jason', 'jake', 'james', 'john', 'jordan', 'josh', 'justin',
  'kevin', 'kyle', 'liam', 'logan', 'lucas', 'luke', 'mark', 'matt', 'matthew', 'michael',
  'mike', 'nathan', 'nick', 'noah', 'oliver', 'paul', 'peter', 'sam', 'sarah', 'emily',
  'emma', 'sophia', 'olivia', 'mia', 'chloe', 'taylor', 'tyler', 'william', 'zach', 'tom',
]);

const NON_SUBJECT_PROPER_PHRASES = new Set([
  'google doc', 'google docs', 'youtube shorts', 'instagram reels', 'content rewards',
  'join campaign', 'campaign page', 'social media', 'united states', 'terms service',
  'privacy policy', 'original footage', 'required caption', 'no ai',
]);

export interface CampaignSubjectSignals {
  primarySubject: string;
  anchorTerms: string[];
  subjectTerms: string[];
  uniqueHashtags: string[];
  genericHashtags: string[];
  subjectHandles: string[];
}

export function extractCampaignSubjects(context: {
  title: string;
  summary?: string;
  rules: CampaignRules;
  materials: ProvidedMaterial[];
}): CampaignSubjectSignals {
  const allHashtags = sanitizeHashtagList(context.rules.mandatoryHashtags || []);
  const uniqueHashtags = allHashtags.filter((t) => !isGenericBroadHashtag(t));
  const genericHashtags = allHashtags.filter((t) => isGenericBroadHashtag(t));

  const handleSet = new Set<string>();
  for (const h of context.rules.requiredHandles || []) {
    const norm = h.trim().toLowerCase();
    const bare = norm.replace(/^@/, '');
    if (bare && !GLOBAL_NOISE_HANDLES.has(bare) && bare !== 'cliplaunch') {
      handleSet.add(norm.startsWith('@') ? norm : `@${norm}`);
    }
  }
  for (const m of context.materials || []) {
    if (m.type === 'Example Account' || m.type === 'Example Channel') {
      const norm = (m.url.match(/@[A-Za-z0-9._-]+/)?.[0] || m.label.match(/@[A-Za-z0-9._-]+/)?.[0] || '').toLowerCase();
      const bare = norm.replace(/^@/, '');
      if (bare && !GLOBAL_NOISE_HANDLES.has(bare) && bare !== 'cliplaunch') {
        handleSet.add(norm);
      }
    }
  }
  const subjectHandles = Array.from(handleSet);

  const subjectTerms = new Set<string>();
  const addSubjectPhrase = (raw: string, allowSingleWords: boolean) => {
    const cleaned = cleanDiscoveryKeyword(raw);
    if (!cleaned || cleaned.length < 3) return;
    const lower = cleaned.toLowerCase();
    if (NON_SUBJECT_PROPER_PHRASES.has(lower) || GENERIC_BROAD_WORDS.has(lower)) return;
    const words = cleaned.split(/\s+/).filter(Boolean);
    if (words.length >= 2) {
      // Drop pure generic multi-word combinations like "Motivation Mindset"
      const nonGenericWords = words.filter(
        (w) =>
          !GENERIC_BROAD_WORDS.has(w.toLowerCase()) &&
          !DISCOVERY_BOILERPLATE.has(w.toLowerCase())
      );
      if (nonGenericWords.length === 0) return;
      subjectTerms.add(lower);
      const compact = words.join('').toLowerCase();
      if (compact.length >= 5 && !GENERIC_BROAD_WORDS.has(compact)) {
        subjectTerms.add(compact);
      }
      // For multi-word creator/brand names (e.g. "Jason Wojo", "Tom Segura"), include distinctive surname/tokens
      // while skipping common first names and generic dictionary words.
      for (let i = 0; i < words.length; i++) {
        const wLower = words[i].toLowerCase();
        const isFirstCommon = i === 0 && COMMON_FIRST_NAMES.has(wLower);
        if (
          !isFirstCommon &&
          wLower.length >= 4 &&
          !DISCOVERY_BOILERPLATE.has(wLower) &&
          !GENERIC_BROAD_WORDS.has(wLower)
        ) {
          subjectTerms.add(wLower);
        }
      }
    } else if (allowSingleWords) {
      const wLower = words[0].toLowerCase();
      if (
        wLower.length >= 3 &&
        !COMMON_FIRST_NAMES.has(wLower) &&
        !DISCOVERY_BOILERPLATE.has(wLower) &&
        !GENERIC_BROAD_WORDS.has(wLower)
      ) {
        subjectTerms.add(wLower);
      }
    }
  };

  const titleSubject = cleanDiscoveryKeyword(stripAgencyNoiseFromTitle(context.title || ''));
  let primarySubject =
    titleSubject && !GENERIC_BROAD_WORDS.has(titleSubject.toLowerCase()) ? titleSubject : '';
  if (primarySubject) {
    addSubjectPhrase(primarySubject, true);
  }

  // Extract from handles (e.g. @JasonWojoOfficial -> jasonwojo, @tomsegura -> tomsegura)
  for (const h of subjectHandles) {
    const bare = h.replace(/^@/, '').toLowerCase();
    const stripped = bare
      .replace(/(?:official|clips?|hq|real|media|podcast|daily|tv|shorts|reels)$/i, '')
      .replace(/[._-]+/g, ' ')
      .trim();
    if (stripped.length >= 4 && !GENERIC_BROAD_WORDS.has(stripped)) {
      subjectTerms.add(stripped);
      subjectTerms.add(stripped.replace(/\s+/g, ''));
      if (!primarySubject) primarySubject = stripped;
    }
    if (bare.length >= 4 && !GENERIC_BROAD_WORDS.has(bare)) {
      subjectTerms.add(bare);
    }
  }

  // Extract from bio URLs (e.g. https://jasonwojo.com -> jasonwojo)
  for (const bio of context.rules.requiredBioUrls || []) {
    try {
      const u = new URL(bio.url);
      const host = u.hostname.toLowerCase().replace(/^www\./, '');
      const brandPart = host.split('.')[0];
      if (
        brandPart &&
        brandPart.length >= 4 &&
        !DISCOVERY_BOILERPLATE.has(brandPart) &&
        !GENERIC_BROAD_WORDS.has(brandPart) &&
        !brandPart.includes('enroll') &&
        !brandPart.includes('university') &&
        !brandPart.includes('link') &&
        !brandPart.includes('bio')
      ) {
        subjectTerms.add(brandPart);
        if (!primarySubject) primarySubject = brandPart;
      }
    } catch {
      // Ignore malformed bio URL
    }
  }

  // Extract multi-word Proper Noun subject/brand pairs from summary & rules (e.g., "Jason Wojo", "Shark Ninja")
  const briefCorpus = decodeHtmlAndEscapes(
    [
      context.summary || '',
      ...(context.rules.contentRules || []).map((r) => r.text),
      ...(context.rules.otherRequirements || []).map((r) => r.text),
    ].join(' ')
  );
  const properPairs =
    briefCorpus.match(/\b[A-Z][a-zA-Z0-9]+\s+[A-Z0-9][a-zA-Z0-9]*\b/g) || [];
  for (const pair of properPairs) {
    const cleanedPair = cleanDiscoveryKeyword(pair);
    if (!cleanedPair) continue;
    const lowerPair = cleanedPair.toLowerCase();
    if (NON_SUBJECT_PROPER_PHRASES.has(lowerPair)) continue;
    if (
      lowerPair.includes('university') ||
      lowerPair.includes('enrollment') ||
      lowerPair.includes('enroll') ||
      lowerPair.includes('bio') ||
      lowerPair.includes('link') ||
      lowerPair.includes('campaign') ||
      lowerPair.includes('clipping') ||
      lowerPair.includes('viral')
    ) {
      continue;
    }
    if (cleanedPair.split(/\s+/).length >= 2) {
      addSubjectPhrase(cleanedPair, false);
      if (!primarySubject && subjectTerms.size > 0) primarySubject = cleanedPair;
    }
  }

  if (!primarySubject && uniqueHashtags.length > 0) {
    primarySubject = uniqueHashtags[0].replace(/^#/, '');
  }

  // Build unified strict campaignAnchorTerms list (Creator/Brand names, @handles, unique #hashtags)
  const anchorSet = new Set<string>();
  const addAnchor = (raw: string) => {
    const t = raw.trim().toLowerCase();
    if (!t) return;
    const bare = t.replace(/^[#@]/, '');
    if (
      bare.length < 3 ||
      DISCOVERY_BOILERPLATE.has(bare) ||
      GENERIC_BROAD_WORDS.has(bare) ||
      isGenericBroadHashtag(t)
    ) {
      return;
    }
    anchorSet.add(t);
  };

  for (const term of subjectTerms) addAnchor(term);
  for (const handle of subjectHandles) addAnchor(handle);
  for (const tag of uniqueHashtags) {
    addAnchor(tag);
    addAnchor(tag.replace(/^#/, ''));
  }

  return {
    primarySubject: primarySubject || '',
    anchorTerms: Array.from(anchorSet),
    subjectTerms: Array.from(subjectTerms),
    uniqueHashtags: uniqueHashtags.map((t) => t.toLowerCase()),
    genericHashtags: genericHashtags.map((t) => t.toLowerCase()),
    subjectHandles,
  };
}

export function extractCampaignAnchorTerms(context: {
  title: string;
  summary?: string;
  rules: CampaignRules;
  materials: ProvidedMaterial[];
}): string[] {
  return extractCampaignSubjects(context).anchorTerms;
}

export function isQueryAnchoredToTerms(query: string, anchorTerms: string[]): boolean {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return false;
  if (trimmed.startsWith('#') && isGenericBroadHashtag(trimmed)) return false;
  if (GENERIC_BROAD_WORDS.has(trimmed.replace(/^[#@]/, ''))) return false;
  if (anchorTerms.length === 0) return false;
  const compactQ = compactForMatch(trimmed);
  return anchorTerms.some((term) => {
    const cleanT = term.toLowerCase().trim();
    const compT = compactForMatch(cleanT);
    return (
      trimmed.includes(cleanT) ||
      (compT.length >= 4 && compactQ.includes(compT))
    );
  });
}

export function buildDiscoveryQueries(
  title: string,
  rules: CampaignRules,
  materials: ProvidedMaterial[],
  summary = ''
): string[] {
  const queries: string[] = [];
  const seen = new Set<string>();
  const subject = extractCampaignSubjects({
    title,
    summary,
    rules,
    materials,
  });

  const pushQuery = (q: string) => {
    const trimmed = q.replace(/\s+/g, ' ').trim();
    if (!trimmed) return;
    if (trimmed.startsWith('#') && isGenericBroadHashtag(trimmed)) return;
    if (GENERIC_BROAD_WORDS.has(trimmed.replace(/^[#@]/, '').toLowerCase())) return;
    if (subject.anchorTerms.length > 0 && !isQueryAnchoredToTerms(trimmed, subject.anchorTerms)) {
      return;
    }
    const lower = trimmed.toLowerCase();
    if (seen.has(lower)) return;
    seen.add(lower);
    queries.push(trimmed);
  };

  // 1. Unique campaign-specific hashtags (never generic broad tags like #mindset or #motivation)
  for (const tag of sanitizeHashtagList(rules.mandatoryHashtags || [])) {
    if (!isGenericBroadHashtag(tag)) {
      pushQuery(tag);
    }
  }

  // 2. Primary Subject / Creator / Brand queries (always anchored to campaignAnchorTerms)
  if (subject.primarySubject) {
    pushQuery(subject.primarySubject);
    for (const term of subject.subjectTerms) {
      if (term.includes(' ') && term !== subject.primarySubject.toLowerCase()) {
        pushQuery(term);
        if (queries.length >= 4) break;
      }
    }
    pushQuery(`${subject.primarySubject} clips`);
    pushQuery(`${subject.primarySubject} shorts`);
    if (subject.uniqueHashtags.length === 0) {
      pushQuery(`${subject.primarySubject} review`);
    }
  }

  // 3. Required / Example Handles
  for (const handle of subject.subjectHandles) {
    pushQuery(handle);
  }

  // 4. Subject-anchored generic hashtags (e.g. "Jason Wojo #mindset") — NEVER bare #mindset
  if (subject.primarySubject && subject.genericHashtags.length > 0) {
    for (const genericTag of subject.genericHashtags.slice(0, 2)) {
      pushQuery(`${subject.primarySubject} ${genericTag}`);
    }
  }

  // 5. Required caption phrases anchored with primarySubject (never standalone generic phrases)
  for (const phrase of rules.requiredPhrases || []) {
    const cleanedPhrase = cleanDiscoveryKeyword(cleanPhraseForCaption(phrase.text));
    if (cleanedPhrase.length >= 3 && !GENERIC_BROAD_WORDS.has(cleanedPhrase.toLowerCase())) {
      const compactWords = cleanedPhrase.split(/\s+/).slice(0, 4).join(' ');
      if (compactWords.length >= 3 && subject.primarySubject) {
        if (!compactForMatch(compactWords).includes(compactForMatch(subject.primarySubject))) {
          pushQuery(`${subject.primarySubject} ${compactWords}`);
        } else {
          pushQuery(compactWords);
        }
      }
    }
  }

  // 6. Multi-word proper noun / single anchor term fallback if queries still empty
  if (queries.length === 0) {
    for (const term of subject.subjectTerms) {
      if (term.includes(' ')) pushQuery(term);
    }
    if (queries.length === 0 && subject.anchorTerms[0]) {
      pushQuery(subject.anchorTerms[0]);
    }
  }

  return queries.slice(0, 8);
}

export function buildCampaignCoreKeywords(context: {
  title: string;
  summary?: string;
  rules: CampaignRules;
  materials: ProvidedMaterial[];
}): {
  hashtags: string[];
  keywords: string[];
  handles: string[];
} {
  const subjects = extractCampaignSubjects(context);
  return {
    hashtags: subjects.uniqueHashtags,
    keywords: subjects.subjectTerms,
    handles: subjects.subjectHandles,
  };
}

export function videoMatchesCampaignAnchorTerms(
  video: Pick<CandidateVideo, 'caption' | 'hashtags' | 'authorHandle' | 'isManualLink'>,
  subject: CampaignSubjectSignals
): boolean {
  if (video.isManualLink) return true;
  if (subject.anchorTerms.length === 0) {
    return subject.genericHashtags.length === 0;
  }

  const rawText = decodeHtmlAndEscapes(
    `${video.caption || ''} ${(video.hashtags || []).join(' ')} ${video.authorHandle || ''}`
  );
  const lowerText = rawText.toLowerCase();
  const compactText = compactForMatch(rawText);

  const videoTags = new Set([
    ...(video.hashtags || []).map((t) => (t.startsWith('#') ? t : `#${t}`).toLowerCase()),
    ...(lowerText.match(/#[a-z0-9_]+/g) || []),
  ]);

  if (
    subject.uniqueHashtags.some(
      (tag) => !isGenericBroadHashtag(tag) && (videoTags.has(tag) || lowerText.includes(tag))
    )
  ) {
    return true;
  }

  const authorLower = (video.authorHandle || '').toLowerCase();
  if (
    subject.subjectHandles.some(
      (h) => authorLower === h || authorLower.includes(h.replace(/^@/, ''))
    )
  ) {
    return true;
  }

  return subject.anchorTerms.some((term) => {
    if (term.startsWith('#') || term.startsWith('@')) {
      return lowerText.includes(term);
    }
    if (GENERIC_BROAD_WORDS.has(term) || DISCOVERY_BOILERPLATE.has(term)) return false;
    const compTerm = compactForMatch(term);
    if (compTerm.length < 3) return false;
    if (term.includes(' ')) {
      return lowerText.includes(term) || compactText.includes(compTerm);
    }
    const wordRx = new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    return wordRx.test(rawText) || (compTerm.length >= 5 && compactText.includes(compTerm));
  });
}

/**
 * Hard AND relevance gate: keeps manual user-added links, and removes any candidate video
 * whose title/caption/description, channel handle, or tags do NOT contain at least one exact
 * `campaignAnchorTerm`. Generic hashtags (#mindset, #motivation, #success, #business,
 * #entrepreneur, #comedy, #funny, #gaming, #clips, #clipping, #viral, #fyp, #shorts, #reels, #edit)
 * NEVER bypass this check.
 */
export function filterRelevantCandidateVideos<
  T extends Pick<CandidateVideo, 'caption' | 'hashtags' | 'authorHandle' | 'isManualLink'>
>(
  videos: T[],
  context: {
    title: string;
    summary?: string;
    rules: CampaignRules;
    materials: ProvidedMaterial[];
  }
): T[] {
  const subject = extractCampaignSubjects(context);
  return videos.filter((video) => videoMatchesCampaignAnchorTerms(video, subject));
}

export function isValidVideoPostUrl(
  rawUrl: string,
  platform?: CandidateVideo['platform']
): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const p = parsed.pathname;

  if (platform === 'Instagram Reels' || host === 'instagram.com' || host === 'instagr.am') {
    return /^\/(?:reel|reels|p|tv)\/[a-zA-Z0-9_-]{4,}/i.test(p);
  }
  if (platform === 'TikTok' || host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
    return /\/video\/\d{6,}/.test(p);
  }
  if (
    platform === 'YouTube Shorts' ||
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'youtu.be'
  ) {
    if (host === 'youtu.be') return /^\/[a-zA-Z0-9_-]{6,}/.test(p);
    return /^\/shorts\/[a-zA-Z0-9_-]{6,}/.test(p) || p.startsWith('/watch');
  }

  return false;
}

type RawCandidate = Omit<
  CandidateVideo,
  'engagementRate' | 'verificationTier' | 'matchExplanation'
>;

export function verifyAndRankVideos(
  rawVideos: RawCandidate[],
  rules: CampaignRules,
  startDate?: string,
  startDateIsApprox = true,
  campaignContext?: { title?: string; summary?: string; materials?: ProvidedMaterial[] }
): {
  videos: CandidateVideo[];
  platformStats: PlatformStats[];
  kpis: CampaignKPIs;
} {
  const sorted = [...rawVideos].sort((a, b) => {
    if (b.views !== a.views) return b.views - a.views;
    return b.likes - a.likes;
  });

  const subjectSignals = extractCampaignSubjects({
    title: campaignContext?.title || '',
    summary: campaignContext?.summary || '',
    rules,
    materials: campaignContext?.materials || [],
  });

  const mandatoryLower = (rules.mandatoryHashtags || []).map((t) =>
    (t.startsWith('#') ? t : `#${t}`).toLowerCase()
  );
  const uniqueMandatoryLower = mandatoryLower.filter(
    (t) => !isGenericBroadHashtag(t)
  );

  const prohibitedTerms: string[] = [];
  for (const p of rules.prohibitedContent || []) {
    const quoted = p.text.match(/["“]([^"”]{2,40})["”]/g) || [];
    for (const q of quoted) {
      prohibitedTerms.push(q.replace(/["“”]/g, '').toLowerCase());
    }
  }

  const contextStr = [
    campaignContext?.title || '',
    campaignContext?.summary || '',
    ...(rules.contentRules || []).map((r) => r.text),
  ]
    .join(' ')
    .toLowerCase();
  const isKitchenBeautyNinja =
    /\bninja\b/.test(contextStr) &&
    /\b(shark|kitchen|beauty|appliance|appliances|cafe|creami|barista|cryoglow)\b/.test(
      contextStr
    );

  let startMs: number | null = null;
  if (startDate) {
    const parsed = Date.parse(`${startDate.slice(0, 10)}T00:00:00Z`);
    if (Number.isFinite(parsed)) {
      startMs = startDateIsApprox ? parsed - 2 * 86_400_000 : parsed;
    }
  }

  const videos: CandidateVideo[] = sorted.map((v) => {
    const views = Math.max(0, Number(v.views) || 0);
    const likes = Math.max(0, Number(v.likes) || 0);
    const comments = Math.max(0, Number(v.comments) || 0);
    const engagementRate =
      views > 0 ? Number((((likes + comments) / views) * 100).toFixed(1)) : 0;

    const candidateText = `${v.caption || ''} ${(v.hashtags || []).join(' ')}`;
    const lowerText = candidateText.toLowerCase();

    const rejectionReasons: string[] = [];

    // 1. Strict Date check
    if (startMs !== null) {
      const pubMs = v.publishedAt ? Date.parse(v.publishedAt) : NaN;
      if (!Number.isFinite(pubMs)) {
        rejectionReasons.push('Missing publish date for campaign start cutoff');
      } else if (pubMs < startMs) {
        rejectionReasons.push(`Posted before campaign launch (${v.publishedAt.slice(0, 10)})`);
      }
    }

    // 2. Hard AND anchor gate (must match at least one campaignAnchorTerm; generic hashtags never bypass)
    if (!videoMatchesCampaignAnchorTerms(v, subjectSignals)) {
      rejectionReasons.push('Missing required campaign creator/brand/subject anchor term');
    }

    // 3. Off-topic homonym filter (e.g., Kawasaki Ninja motorcycles or Naruto anime vs Shark Ninja appliances)
    if (
      isKitchenBeautyNinja &&
      /\b(kawasaki|zx6r|zx10r|motorcycle|highway\s+pull|naruto|shinobi|anime|manga)\b/i.test(
        lowerText
      ) &&
      !/\b(shark|kitchen|beauty|creami|barista|cafe|cryoglow|appliance)\b/i.test(lowerText)
    ) {
      rejectionReasons.push('Off-topic homonym mismatch (non-brand category)');
    }

    // 3b. Off-topic automotive tag-hijacking filter on finance/prop-firm/trading campaigns
    const isFinanceOrPropFirm =
      /\b(trading|prop\s*firm|tradever|funded|forex|crypto|stocks|payouts?|financial|broker)\b/i.test(
        contextStr
      );
    if (
      isFinanceOrPropFirm &&
      /#?(?:bmw(?:edit|car)?|carhub|caredit|drift|supercar|hypercar|jdm|amg|mercedes|audi|porsche|ferrari|lamborghini|cars|caredits|carsofinstagram|cartok|cartiktok|fastcars|exhaust)\b/i.test(
        lowerText
      ) &&
      !/\b(trading|tradever|prop\s*firm|funded|forex|payout|broker|charts?|candlestick|futures|layth|day\s*trading|market|trader|account)\b/i.test(
        lowerText
      )
    ) {
      rejectionReasons.push('Off-topic tag-hijacking clip (automotive car edit on finance campaign)');
    }

    // 4. Prohibited quoted terms
    for (const bad of prohibitedTerms) {
      if (bad && lowerText.includes(bad)) {
        rejectionReasons.push(`Contains prohibited term "${bad}"`);
      }
    }

    // 5. Mandatory hashtags — only require campaign-specific unique hashtags
    if (uniqueMandatoryLower.length > 0) {
      const vidTags = new Set([
        ...(v.hashtags || []).map((t) => (t.startsWith('#') ? t : `#${t}`).toLowerCase()),
        ...(lowerText.match(/#[a-z0-9_]+/g) || []),
      ]);
      const hasAnyTag = uniqueMandatoryLower.some(
        (tag) => vidTags.has(tag) || lowerText.includes(tag)
      );
      if (!hasAnyTag) {
        rejectionReasons.push('Missing mandatory campaign hashtag');
      }
    }

    if (rejectionReasons.length > 0) {
      return {
        ...v,
        views,
        likes,
        comments,
        engagementRate,
        verificationTier: 'rejected',
        matchExplanation: rejectionReasons.join('; '),
        rejectionReason: rejectionReasons.join('; '),
      };
    }

    // 5. Product-scoped conditional required phrases
    const applicablePhrases = selectApplicablePhrases(
      rules.requiredPhrases || [],
      candidateText
    );
    const normalizedCandidate = collapseWhitespaceLower(stripDiacritics(candidateText));
    const compactCandidate = compactForMatch(candidateText);
    const missingPhrases: string[] = [];

    for (const phrase of applicablePhrases) {
      const cleanPhrase = cleanPhraseForCaption(phrase.text);
      const normPhrase = collapseWhitespaceLower(stripDiacritics(cleanPhrase));
      const compPhrase = compactForMatch(cleanPhrase);
      const matched =
        (normPhrase.length > 0 && normalizedCandidate.includes(normPhrase)) ||
        (compPhrase.length > 0 && compactCandidate.includes(compPhrase));
      if (!matched) {
        missingPhrases.push(cleanPhrase);
      }
    }

    if (missingPhrases.length > 0) {
      return {
        ...v,
        views,
        likes,
        comments,
        engagementRate,
        verificationTier: 'tag_date_near_match',
        matchExplanation: `Matches campaign tags & launch date; missing required caption phrase: ${missingPhrases.join(', ')}`,
      };
    }

    return {
      ...v,
      views,
      likes,
      comments,
      engagementRate,
      verificationTier: 'full_brief_match',
      matchExplanation:
        applicablePhrases.length > 0
          ? 'Matches campaign tags, launch window, and all applicable brief phrases'
          : 'Matches campaign tags, launch window, and brief rules',
    };
  });

  const platforms: PlatformStats['platform'][] = [
    'TikTok',
    'YouTube Shorts',
    'Instagram Reels',
  ];
  const platformStats: PlatformStats[] = platforms.map((platform) => {
    const subset = videos.filter((v) => v.platform === platform);
    const matchedTagsDateCount = subset.filter(
      (v) => v.verificationTier !== 'rejected'
    ).length;
    const passedFullBriefCount = subset.filter(
      (v) => v.verificationTier === 'full_brief_match'
    ).length;
    return {
      platform,
      status: 'done',
      foundCount: subset.length,
      matchedTagsDateCount,
      passedFullBriefCount,
    };
  });

  const rawQualifying = videos
    .filter((v) => v.verificationTier !== 'rejected')
    .sort((a, b) => b.views - a.views);

  const seenQualifyingFingerprints = new Set<string>();
  const qualifying: CandidateVideo[] = [];
  for (const q of rawQualifying) {
    const fp = computeCreatorCaptionFingerprint(q);
    if (!seenQualifyingFingerprints.has(fp)) {
      seenQualifyingFingerprints.add(fp);
      qualifying.push(q);
    }
  }

  const bestVideoViews = qualifying[0]?.views ?? 0;
  const viewsToBeat5th =
    qualifying.length >= 5
      ? qualifying[4].views
      : qualifying[qualifying.length - 1]?.views ?? 0;

  let medianViews = 0;
  if (qualifying.length > 0) {
    const mid = Math.floor(qualifying.length / 2);
    medianViews =
      qualifying.length % 2 === 1
        ? qualifying[mid].views
        : Math.round((qualifying[mid - 1].views + qualifying[mid].views) / 2);
  }

  const withPositiveViews = qualifying.filter((v) => v.views > 0);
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
    videos,
    platformStats,
    kpis: {
      viewsToBeat5th,
      medianViews,
      bestVideoViews,
      avgEngagement,
    },
  };
}

/**
 * Strict rule-driven Top-5 selector:
 * 1. Immediately discards any video published before campaign `startDate` (exact day UTC 00:00:00Z).
 * 2. Keeps ONLY videos matching mandatory hashtags, required keywords/phrases, required @handles,
 *    or campaign core keywords (never unrelated fallback clips).
 * 3. Sorts valid post-start-date matching videos descending by view count and returns the Top 5.
 */
export function selectTop5CompliantVideos(
  rawVideos: RawCandidate[],
  rules: CampaignRules,
  startDate?: string,
  campaignContext?: {
    title?: string;
    summary?: string;
    materials?: ProvidedMaterial[];
  }
): {
  videos: CandidateVideo[];
  platformStats: PlatformStats[];
  kpis: CampaignKPIs;
} {
  let strictStartMs: number | null = null;
  if (startDate && /^\d{4}-\d{2}-\d{2}/.test(startDate.trim())) {
    const parsed = Date.parse(`${startDate.trim().slice(0, 10)}T00:00:00Z`);
    if (Number.isFinite(parsed)) {
      strictStartMs = parsed;
    }
  }

  // 1. Strict Date Cutoff Filter
  const postStartDateVideos = rawVideos.filter((v) => {
    if (strictStartMs === null) return true;
    if (!v.publishedAt) return false;
    const pubMs = Date.parse(v.publishedAt);
    return Number.isFinite(pubMs) && pubMs >= strictStartMs;
  });

  // 2. Strict Rule-Driven Relevance Filter
  const relevantVideos = filterRelevantCandidateVideos(postStartDateVideos, {
    title: campaignContext?.title || '',
    summary: campaignContext?.summary,
    rules,
    materials: campaignContext?.materials || [],
  });

  // 3. Verify rules (startDateIsApprox = false so zero pre-start slack)
  const verified = verifyAndRankVideos(
    relevantVideos,
    rules,
    startDate,
    false,
    campaignContext
  );

  // Keep ONLY non-rejected rule-compliant videos, sorted descending by views
  const compliantSorted = verified.videos
    .filter((v) => v.verificationTier !== 'rejected')
    .sort((a, b) => {
      if (b.views !== a.views) return b.views - a.views;
      return b.likes - a.likes;
    });

  // 4. Return strictly Top 5 most-viewed compliant videos
  const top5 = compliantSorted.slice(0, 5);

  const platforms: PlatformStats['platform'][] = [
    'TikTok',
    'YouTube Shorts',
    'Instagram Reels',
  ];
  const platformStats: PlatformStats[] = platforms.map((platform) => {
    const subset = verified.videos.filter((v) => v.platform === platform);
    const matchedSubset = top5.filter((v) => v.platform === platform);
    return {
      platform,
      status: 'done',
      foundCount: subset.length,
      matchedTagsDateCount: matchedSubset.length,
      passedFullBriefCount: matchedSubset.filter(
        (v) => v.verificationTier === 'full_brief_match'
      ).length,
    };
  });

  const bestVideoViews = top5[0]?.views ?? 0;
  const viewsToBeat5th =
    top5.length >= 5
      ? top5[4].views
      : top5[top5.length - 1]?.views ?? 0;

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

export function runPreflightCheck(
  campaign: Campaign,
  input: PreflightCheckInput
): PreflightResult {
  const items: PreflightChecklistItem[] = [];
  const caption = (input.draftCaption || '').trim();
  const lowerCaption = caption.toLowerCase();
  const rules = campaign.rules;

  let suggested = caption;

  // 1. Mandatory hashtags
  if (rules.mandatoryHashtags.length > 0) {
    const presentTags = rules.mandatoryHashtags.filter((t) =>
      lowerCaption.includes((t.startsWith('#') ? t : `#${t}`).toLowerCase())
    );
    const passed = presentTags.length > 0;
    if (!passed) {
      const toAdd = rules.mandatoryHashtags[0];
      suggested = `${suggested} ${toAdd}`.trim();
    }
    items.push({
      id: 'pf_hashtags',
      label: 'Mandatory Campaign Hashtags',
      passed,
      severity: passed ? 'pass' : 'fail',
      detail: passed
        ? `Included ${presentTags.join(', ')}`
        : `Include at least one brief hashtag (${rules.mandatoryHashtags.join(', ')})`,
    });
  }

  // 2. Product-scoped required caption phrases
  const applicablePhrases = selectApplicablePhrases(rules.requiredPhrases || [], caption);
  const normCaption = collapseWhitespaceLower(stripDiacritics(caption));
  const compCaption = compactForMatch(caption);
  const missingPhrases: string[] = [];

  for (const phrase of applicablePhrases) {
    const clean = cleanPhraseForCaption(phrase.text);
    const matched =
      normCaption.includes(collapseWhitespaceLower(stripDiacritics(clean))) ||
      compCaption.includes(compactForMatch(clean));
    if (!matched) {
      missingPhrases.push(clean);
      suggested = `${suggested} ${clean}`.trim();
    }
  }

  if (applicablePhrases.length > 0) {
    items.push({
      id: 'pf_phrases',
      label: 'Required Caption Phrases',
      passed: missingPhrases.length === 0,
      severity: missingPhrases.length === 0 ? 'pass' : 'fail',
      detail:
        missingPhrases.length === 0
          ? 'All applicable caption phrases included'
          : `Missing required phrase(s): ${missingPhrases.join(', ')}`,
    });
  }

  // 3. Required bio URLs
  if (rules.requiredBioUrls.length > 0) {
    const cleanBio = (input.bioUrl || '').trim().toLowerCase();
    const matchedBio = rules.requiredBioUrls.some((b) => {
      const target = b.url.trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, '');
      return cleanBio.includes(target);
    });
    items.push({
      id: 'pf_bio',
      label: 'Required Bio URL',
      passed: matchedBio,
      severity: matchedBio ? 'pass' : 'fail',
      detail: matchedBio
        ? 'Bio link matches brief requirement'
        : `Set account bio URL to ${rules.requiredBioUrls[0].url}`,
    });
  }

  // 4. Duration bounds
  if (typeof rules.minClipSeconds === 'number' || typeof rules.maxClipSeconds === 'number') {
    const dur = Number(input.clipDurationSeconds) || 0;
    const minOk = typeof rules.minClipSeconds === 'number' ? dur >= rules.minClipSeconds : true;
    const maxOk = typeof rules.maxClipSeconds === 'number' ? dur <= rules.maxClipSeconds : true;
    const durOk = minOk && maxOk;
    items.push({
      id: 'pf_duration',
      label: 'Clip Duration Window',
      passed: durOk,
      severity: durOk ? 'pass' : 'fail',
      detail: durOk
        ? `${dur}s is within brief runtime limits`
        : `Duration (${dur}s) must be between ${rules.minClipSeconds ?? 0}s and ${rules.maxClipSeconds ?? 'unlimited'}s`,
    });
  }

  // 5. AI Footage policy
  if (rules.aiBanned) {
    const aiOk = Boolean(input.usesOriginalFootageOnly);
    items.push({
      id: 'pf_ai_ban',
      label: 'Original Footage Compliance (AI Banned)',
      passed: aiOk,
      severity: aiOk ? 'pass' : 'fail',
      detail: aiOk
        ? 'Confirmed original creator footage only'
        : 'This campaign bans generative AI footage — confirm original creator footage only.',
    });
  }

  const passedCount = items.filter((i) => i.passed).length;
  const overallPassed = items.every((i) => i.passed);

  return {
    overallPassed,
    scoreLabel: `${passedCount}/${items.length} checks passed`,
    items,
    suggestedCompliantCaption: suggested,
  };
}

// ---------------------------------------------------------------------------
// Direct .mp4 Extraction & Crayo API Helpers
// ---------------------------------------------------------------------------

export function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0];
      return id && /^[a-zA-Z0-9_-]{6,}$/.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com') {
      if (parsed.pathname.startsWith('/shorts/')) {
        const id = parsed.pathname.split('/')[2];
        return id && /^[a-zA-Z0-9_-]{6,}$/.test(id) ? id : null;
      }
      const v = parsed.searchParams.get('v');
      return v && /^[a-zA-Z0-9_-]{6,}$/.test(v) ? v : null;
    }
  } catch {
    return null;
  }
  return null;
}

export function isSocialWebpageUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl.trim()).hostname.toLowerCase().replace(/^www\./, '');
    return (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'youtu.be' ||
      host === 'tiktok.com' ||
      host.endsWith('.tiktok.com') ||
      host === 'instagram.com' ||
      host === 'instagr.am'
    );
  } catch {
    return false;
  }
}

export function normalizeApifyActorId(rawActorId: string): string {
  const trimmed = rawActorId.trim().replace(/\//g, '~');
  if (!trimmed || !/^[a-zA-Z0-9._~-]+$/.test(trimmed)) {
    throw new Error('Invalid Apify Actor ID format.');
  }
  return trimmed;
}

export function pickBestApifyMp4Url(items: unknown): string | null {
  if (!Array.isArray(items) || items.length === 0) return null;

  for (const rawItem of items) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Record<string, unknown>;

    const medias = Array.isArray(item.medias) ? item.medias : [];
    const mp4Medias = medias
      .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
      .filter((m) => {
        const u = typeof m.url === 'string' ? m.url : '';
        const ext = typeof m.extension === 'string' ? m.extension.toLowerCase() : '';
        return u.startsWith('http') && (ext === 'mp4' || /\.mp4(\?|$)/i.test(u));
      });

    if (mp4Medias.length > 0) {
      const noWm = mp4Medias.find((m) =>
        /no_watermark|hd/i.test(String(m.quality || ''))
      );
      return String((noWm || mp4Medias[0]).url);
    }

    for (const candidateKey of ['videoUrl', 'downloadUrl', 'mp4Url']) {
      const val = item[candidateKey];
      if (typeof val === 'string' && val.startsWith('http') && !isSocialWebpageUrl(val)) {
        return val;
      }
    }
  }
  return null;
}

export function pickProgressiveMp4FromYoutubePlayer(json: unknown): string | null {
  if (!json || typeof json !== 'object') return null;
  const streamingData = (json as { streamingData?: { formats?: unknown[] } }).streamingData;
  const formats = Array.isArray(streamingData?.formats) ? streamingData.formats : [];

  const mp4Formats = formats
    .filter((f): f is { url?: string; mimeType?: string; bitrate?: number } =>
      Boolean(f && typeof f === 'object')
    )
    .filter(
      (f) =>
        typeof f.url === 'string' &&
        f.url.startsWith('http') &&
        typeof f.mimeType === 'string' &&
        f.mimeType.toLowerCase().includes('video/mp4')
    )
    .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));

  return mp4Formats[0]?.url || null;
}

export function pickTikwmMp4Url(json: unknown): string | null {
  if (!json || typeof json !== 'object') return null;
  const record = json as { code?: number; data?: { play?: string; hdplay?: string } };
  if (record.code !== 0 || !record.data) return null;
  const raw = record.data.hdplay || record.data.play;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith('/')) {
    return `https://www.tikwm.com${trimmed}`;
  }
  return trimmed.startsWith('http') ? trimmed : null;
}

export const INSTAGRAM_GRAPHQL_DOC_ID = '8845758582119845';

export function extractInstagramShortcode(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host !== 'instagram.com' && host !== 'instagr.am') return null;
    const match = parsed.pathname.match(/\/(?:reel|reels|p|tv)\/([a-zA-Z0-9_-]+)/i);
    return match?.[1] || null;
  } catch {
    return null;
  }
}

export function pickInstagramGraphqlMp4Url(json: unknown): string | null {
  if (!json || typeof json !== 'object') return null;
  const data = (json as { data?: { xdt_shortcode_media?: Record<string, unknown> | null } })
    .data;
  const media = data?.xdt_shortcode_media;
  if (!media || typeof media !== 'object') return null;

  const isPlayable = (url: unknown): url is string =>
    typeof url === 'string' && url.startsWith('http') && !isSocialWebpageUrl(url);

  if (isPlayable(media.video_url)) return media.video_url;

  if (Array.isArray(media.video_versions)) {
    for (const v of media.video_versions) {
      if (v && typeof v === 'object' && isPlayable((v as { url?: unknown }).url)) {
        return (v as { url: string }).url;
      }
    }
  }

  const sidecar = media.edge_sidecar_to_children as
    | { edges?: Array<{ node?: Record<string, unknown> }> }
    | undefined;
  for (const edge of sidecar?.edges || []) {
    if (edge?.node && isPlayable(edge.node.video_url)) {
      return edge.node.video_url;
    }
  }

  return null;
}

export function extractInstagramEmbedMp4Url(html: string): string | null {
  const jsonMatch = html.match(/"video_url"\s*:\s*"((?:\\.|[^"\\])+)"/);
  if (jsonMatch?.[1]) {
    const unescaped = jsonMatch[1]
      .replace(/\\\//g, '/')
      .replace(/\\u0026/g, '&')
      .replace(/&amp;/g, '&');
    if (unescaped.startsWith('http') && !isSocialWebpageUrl(unescaped)) {
      return unescaped;
    }
  }

  const videoTagMatch = html.match(/<video[^>]+src=["']([^"']+)["']/i);
  if (videoTagMatch?.[1]) {
    const src = videoTagMatch[1].replace(/&amp;/g, '&');
    if (src.startsWith('http') && !isSocialWebpageUrl(src)) {
      return src;
    }
  }

  return null;
}

export function extractInstagramMetaMp4Url(
  html: string,
  baseUrl?: string
): string | null {
  const metaRegex = /<meta\s+([^>]+)>/gi;
  let match: RegExpExecArray | null;
  while ((match = metaRegex.exec(html)) !== null) {
    const attrs = match[1];
    const propMatch =
      attrs.match(/(?:property|name)=["']([^"']+)["']/i)?.[1]?.toLowerCase() || '';
    if (propMatch !== 'og:video' && propMatch !== 'og:video:secure_url' && propMatch !== 'twitter:player:stream') {
      continue;
    }
    const contentMatch = attrs.match(/content=["']([^"']+)["']/i)?.[1];
    if (!contentMatch) continue;
    const decoded = contentMatch.replace(/&amp;/g, '&').trim();
    if (!decoded) continue;

    if (decoded.startsWith('/') && baseUrl) {
      try {
        return new URL(decoded, baseUrl).toString();
      } catch {
        continue;
      }
    }
    if (decoded.startsWith('http') && !isSocialWebpageUrl(decoded)) {
      return decoded;
    }
  }
  return null;
}

export const DEFAULT_CRAYO_BASE_URL = 'https://api.crayo.ai';

export function normalizeCrayoBaseUrl(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return DEFAULT_CRAYO_BASE_URL;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid Crayo API Base URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Crayo API Base URL must start with http:// or https://.');
  }
  return parsed.origin;
}

export function parseCrayoApiError(
  json: unknown,
  status: number
): { code?: string; message: string } {
  if (json && typeof json === 'object') {
    const errObj = (json as { error?: { code?: unknown; message?: unknown } }).error;
    if (errObj && typeof errObj === 'object') {
      const code = typeof errObj.code === 'string' ? errObj.code : undefined;
      const msg = typeof errObj.message === 'string' ? errObj.message : undefined;
      if (code && msg) return { code, message: `${code}: ${msg}` };
      if (msg) return { ...(code ? { code } : {}), message: msg };
    }
  }
  return { message: `Crayo API responded HTTP ${status}.` };
}

export function shouldUseCrayoAutoClip(durationSeconds?: number): boolean {
  if (typeof durationSeconds !== 'number' || !Number.isFinite(durationSeconds)) {
    return false;
  }
  return durationSeconds >= 60 && durationSeconds <= 3600;
}

export function buildCrayoProjectPayload(params: {
  title: string;
  assetId: string;
  durationSeconds?: number;
  aspectRatio?: string;
  hookText?: string;
  captionStyle?: string;
}): {
  title: string;
  aspect_ratio: string;
  scenes: { asset_id: string; start_ms: number; end_ms: number; fit: 'cover' | 'contain' }[];
  texts?: { text: string; start_ms: number; end_ms: number }[];
} {
  const aspect = params.aspectRatio || '9:16';
  const totalMs = Math.max(1000, Math.round((params.durationSeconds ?? 30) * 1000));
  const fit: 'cover' | 'contain' = aspect === '9:16' ? 'cover' : 'contain';
  const cleanHook = (params.hookText || '').trim().slice(0, 120);

  return {
    title: params.title.slice(0, 120),
    aspect_ratio: aspect,
    scenes: [
      {
        asset_id: params.assetId,
        start_ms: 0,
        end_ms: totalMs,
        fit,
      },
    ],
    ...(cleanHook
      ? {
          texts: [
            {
              text: cleanHook,
              start_ms: 0,
              end_ms: Math.min(3500, totalMs),
            },
          ],
        }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// SaaS ROI Radar, Earnings, Economics & Brief Language Helpers
// ---------------------------------------------------------------------------

export interface CampaignPoolStatus {
  percent: number | null;
  remainingUsd: number | null;
  label: string;
  tone: 'rose' | 'amber' | 'emerald' | 'neutral';
  isLowPool: boolean;
}

export function getCampaignPoolStatus(params: {
  budgetRemaining?: number | null;
  budgetRemainingPercent?: number | null;
  totalBudget?: number | null;
}): CampaignPoolStatus {
  const remainingUsd =
    typeof params.budgetRemaining === 'number' &&
    Number.isFinite(params.budgetRemaining) &&
    params.budgetRemaining >= 0
      ? Math.round(params.budgetRemaining)
      : null;

  const totalBudget =
    typeof params.totalBudget === 'number' &&
    Number.isFinite(params.totalBudget) &&
    params.totalBudget > 0
      ? params.totalBudget
      : null;

  let percent: number | null = null;
  if (
    typeof params.budgetRemainingPercent === 'number' &&
    Number.isFinite(params.budgetRemainingPercent) &&
    params.budgetRemainingPercent >= 0
  ) {
    percent = Math.max(0, Math.min(100, Math.round(params.budgetRemainingPercent)));
  } else if (remainingUsd !== null && totalBudget !== null) {
    percent = Math.max(0, Math.min(100, Math.round((remainingUsd / totalBudget) * 100)));
  }

  if (percent !== null) {
    const isLowPool = percent < 25;
    const tone: CampaignPoolStatus['tone'] =
      percent < 20 ? 'rose' : percent < 45 ? 'amber' : 'emerald';
    return {
      percent,
      remainingUsd,
      label: `${percent}% left`,
      tone,
      isLowPool,
    };
  }

  if (remainingUsd !== null) {
    const isLowPool = remainingUsd <= 50;
    return {
      percent: null,
      remainingUsd,
      label: isLowPool ? 'Low Pool' : 'Pool Active',
      tone: remainingUsd <= 0 ? 'rose' : isLowPool ? 'amber' : 'emerald',
      isLowPool,
    };
  }

  return {
    percent: null,
    remainingUsd: null,
    label: 'Unstated',
    tone: 'neutral',
    isLowPool: false,
  };
}

export function calculateCampaignOpportunityScore(params: {
  budgetRemaining?: number;
  budgetRemainingPercent?: number;
  cpmRate?: number;
  viewsToBeatTop5?: number;
  aiBanned?: boolean;
}): number {
  const hasBudgetUsd =
    typeof params.budgetRemaining === 'number' && Number.isFinite(params.budgetRemaining);
  const budgetUsd = hasBudgetUsd ? Math.max(0, Number(params.budgetRemaining)) : 1000;
  const cpm = Math.max(0.1, Number(params.cpmRate ?? 1.5));
  const viewsToBeat = Math.max(0, Number(params.viewsToBeatTop5 ?? 150_000));
  const budgetPct =
    typeof params.budgetRemainingPercent === 'number' &&
    Number.isFinite(params.budgetRemainingPercent)
      ? Math.max(0, Math.min(100, params.budgetRemainingPercent))
      : hasBudgetUsd && budgetUsd <= 50
      ? 15
      : hasBudgetUsd
      ? 60
      : 50;

  // Budget component (0-35 pts)
  const budgetScore =
    Math.min(25, (Math.log10(budgetUsd + 10) / 4.7) * 25) +
    (budgetPct / 100) * 10;

  // CPM payout efficiency (0-35 pts)
  const cpmScore = Math.min(35, (cpm / 4.0) * 35);

  // Competition inverse score: lower #5 views-to-beat yields higher score (0-30 pts)
  let compScore = 30;
  if (viewsToBeat > 0) {
    // 10k views -> ~28 pts, 150k -> ~17 pts, 1M+ -> ~5 pts
    const logVal = Math.log10(Math.max(1000, viewsToBeat));
    compScore = Math.max(4, Math.min(30, Math.round(38 - (logVal - 3) * 8.5)));
  }

  const aiPenalty = params.aiBanned ? -4 : 0;
  return Math.max(5, Math.min(100, Math.round(budgetScore + cpmScore + compScore + aiPenalty)));
}

export function parseCompactMetricNumber(rawValue: string, suffix?: string): number | null {
  const cleaned = (rawValue || '').replace(/,/g, '').trim();
  if (!cleaned) return null;
  const base = Number(cleaned);
  if (!Number.isFinite(base) || base < 0) return null;
  const unit = (suffix || '').trim().toUpperCase();
  const multiplier =
    unit === 'B' ? 1_000_000_000 : unit === 'M' ? 1_000_000 : unit === 'K' ? 1_000 : 1;
  return Math.round(base * multiplier);
}

export function extractCampaignEconomicsFromHtml(html: string): {
  cpmRate: number;
  platformCpms?: { tiktok?: number; instagram?: number; youtube?: number };
  maxPayoutPerClip: number;
  budgetRemaining?: number;
  budgetRemainingPercent?: number;
  totalBudget?: number;
  spentBudget?: number;
  campaignTotalViews?: number;
  impliedTopClipViews?: number;
} {
  const decoded = decodeHtmlAndEscapes(html);
  const cleanText = decoded
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

  const parseMoney = (raw?: string): number | null => {
    if (!raw) return null;
    const num = Number(raw.replace(/,/g, ''));
    return Number.isFinite(num) && num >= 0 ? num : null;
  };

  // Look for JSON hydration numbers first, then visible dollar copy
  const cpmJson = html.match(
    /"(?:cpm|cpmRate|rpm|payoutPer1k|ratePer1000Views|rewardPerThousand)"\s*:\s*(\d+(?:\.\d+)?)/i
  );
  const cpmText = cleanText.match(
    /\$\s*(\d+(?:\.\d{1,2})?)\s*(?:\/\s*1k(?:\s*views)?|\s*per\s*1,?000(?:\s*views)?|\s*per\s*1k|\s*cpm)/i
  );
  const cpmRate = parseMoney(cpmJson?.[1] || cpmText?.[1]) ?? 1.5;

  // Platform-specific CPM extraction (e.g. "TikTok $3.00 · IG $2.00 · YT $1.00", or JSON)
  let platformCpms: { tiktok?: number; instagram?: number; youtube?: number } | undefined;

  const platformCpmsJson = html.match(
    /"(?:platformCpms|payoutRates|cpmByPlatform|platformRates)"\s*:\s*\{([^}]+)\}/i
  );
  if (platformCpmsJson?.[1]) {
    try {
      const parsedObj = JSON.parse(`{${platformCpmsJson[1]}}`);
      const tt = parseMoney(String(parsedObj.tiktok ?? parsedObj.tt ?? ''));
      const ig = parseMoney(String(parsedObj.instagram ?? parsedObj.ig ?? parsedObj.reels ?? ''));
      const yt = parseMoney(String(parsedObj.youtube ?? parsedObj.yt ?? parsedObj.shorts ?? ''));
      if (tt !== null || ig !== null || yt !== null) {
        platformCpms = {
          ...(tt !== null ? { tiktok: tt } : {}),
          ...(ig !== null ? { instagram: ig } : {}),
          ...(yt !== null ? { youtube: yt } : {}),
        };
      }
    } catch {
      // ignore
    }
  }

  if (!platformCpms) {
    const ttMatch =
      cleanText.match(/\b(?:tiktok|tt)\b[^\$\n]{0,25}\$\s*([\d,]+(?:\.\d{1,2})?)/i) ||
      cleanText.match(/\$\s*([\d,]+(?:\.\d{1,2})?)[^a-z\n]{0,10}(?:cpm|\/\s*1k)?\s*(?:on|for)\s*(?:tiktok|tt)\b/i);
    const igMatch =
      cleanText.match(/\b(?:instagram(?:\s*reels)?|ig|reels)\b[^\$\n]{0,25}\$\s*([\d,]+(?:\.\d{1,2})?)/i) ||
      cleanText.match(/\$\s*([\d,]+(?:\.\d{1,2})?)[^a-z\n]{0,10}(?:cpm|\/\s*1k)?\s*(?:on|for)\s*(?:instagram|ig|reels)\b/i);
    const ytMatch =
      cleanText.match(/\b(?:youtube(?:\s*shorts)?|yt|shorts)\b[^\$\n]{0,25}\$\s*([\d,]+(?:\.\d{1,2})?)/i) ||
      cleanText.match(/\$\s*([\d,]+(?:\.\d{1,2})?)[^a-z\n]{0,10}(?:cpm|\/\s*1k)?\s*(?:on|for)\s*(?:youtube|yt)\b/i);

    const tt = ttMatch ? parseMoney(ttMatch[1]) : null;
    const ig = igMatch ? parseMoney(igMatch[1]) : null;
    const yt = ytMatch ? parseMoney(ytMatch[1]) : null;

    if (tt !== null || ig !== null || yt !== null) {
      platformCpms = {
        ...(tt !== null ? { tiktok: tt } : {}),
        ...(ig !== null ? { instagram: ig } : {}),
        ...(yt !== null ? { youtube: yt } : {}),
      };
    }
  }

  const maxJson = html.match(
    /"(?:maxPayout|maxPayoutPerClip|payoutCap|maxReward|maxEarnings)"\s*:\s*(\d+(?:\.\d+)?)/i
  );
  const maxText = cleanText.match(
    /(?:max(?:imum)?\s*(?:payout|reward|earnings?)|up\s+to)[^$]{0,25}\$\s*([\d,]+(?:\.\d{1,2})?)/i
  );
  const maxPayoutPerClip = parseMoney(maxJson?.[1] || maxText?.[1]) ?? 500;

  // Content Rewards slash progress pattern: "$747 / $1,000" paired with optional "$253 still up for grabs"
  const slashBudgetMatch = cleanText.match(
    /\$\s*([\d,]+(?:\.\d{1,2})?)\s*\/\s*\$\s*([\d,]+(?:\.\d{1,2})?)/
  );
  const slashSpent = slashBudgetMatch ? parseMoney(slashBudgetMatch[1]) : null;
  const slashTotal = slashBudgetMatch ? parseMoney(slashBudgetMatch[2]) : null;
  const hasValidSlashBudget =
    slashSpent !== null && slashTotal !== null && slashTotal > 0 && slashSpent <= slashTotal;

  const upForGrabsMatch = cleanText.match(
    /\$\s*([\d,]+(?:\.\d{1,2})?)\s*(?:still\s+)?up\s+for\s+grabs/i
  );
  const remJson = html.match(
    /"(?:budgetRemaining|remainingBudget|budgetLeft)"\s*:\s*(\d+(?:\.\d+)?)/i
  );
  const spentJson = html.match(/"(?:spentBudget|paidOut|totalPaid)"\s*:\s*(\d+(?:\.\d+)?)/i);
  const remText =
    cleanText.match(/(?:remaining|left)\s*(?:budget)?[^$]{0,20}\$\s*([\d,]+(?:\.\d{1,2})?)/i) ||
    cleanText.match(/\$\s*([\d,]+(?:\.\d{1,2})?)\s*(?:remaining|left(?:\s+in\s+(?:budget|pool))?)/i);
  const totJson = html.match(/"(?:totalBudget|budget|budgetPool)"\s*:\s*(\d+(?:\.\d+)?)/i);
  const totText = cleanText.match(/(?:total\s*)?budget[^$]{0,20}\$\s*([\d,]+(?:\.\d{1,2})?)/i);

  const parsedTotalBudget =
    (hasValidSlashBudget ? slashTotal! : null) ??
    parseMoney(totJson?.[1] || totText?.[1]);
  const totalBudget =
    typeof parsedTotalBudget === 'number' && parsedTotalBudget > 0
      ? parsedTotalBudget
      : undefined;

  const spentBudget =
    parseMoney(spentJson?.[1]) ??
    (hasValidSlashBudget ? slashSpent! : undefined);

  const explicitRemaining =
    parseMoney(upForGrabsMatch?.[1]) ??
    parseMoney(remJson?.[1]) ??
    parseMoney(remText?.[1]);

  let budgetRemaining: number | undefined;
  if (explicitRemaining !== null) {
    budgetRemaining = explicitRemaining;
  } else if (hasValidSlashBudget) {
    budgetRemaining = Math.max(0, slashTotal! - slashSpent!);
  } else if (typeof spentBudget === 'number' && typeof totalBudget === 'number' && totalBudget > 0) {
    budgetRemaining = Math.max(0, totalBudget - spentBudget);
  }

  const budgetRemainingPercent =
    typeof budgetRemaining === 'number' &&
    typeof totalBudget === 'number' &&
    totalBudget > 0
      ? Math.max(0, Math.min(100, Math.round((budgetRemaining / totalBudget) * 100)))
      : undefined;

  // Campaign total views (distinguishing explicit 0 views vs absent)
  let campaignTotalViews: number | undefined;
  const viewsJson = html.match(
    /"(?:campaignTotalViews|totalViews|totalViewCount)"\s*:\s*(\d+)/i
  );
  if (viewsJson?.[1]) {
    const parsed = Number(viewsJson[1]);
    if (Number.isFinite(parsed) && parsed >= 0) {
      campaignTotalViews = Math.round(parsed);
    }
  }
  if (campaignTotalViews === undefined) {
    const labeledViewsMatch = cleanText.match(
      /\btotal\s+views\b[^0-9]{0,12}(\d+(?:,\d{3})*(?:\.\d+)?)\s*([KMB])?/i
    );
    if (labeledViewsMatch?.[1]) {
      const parsed = parseCompactMetricNumber(labeledViewsMatch[1], labeledViewsMatch[2]);
      if (parsed !== null) campaignTotalViews = parsed;
    }
  }
  if (campaignTotalViews === undefined) {
    const viewsMatches = cleanText.matchAll(
      /\b(\d+(?:,\d{3})*(?:\.\d+)?)\s*([KMB])?\s*(?:total\s+)?views\b/gi
    );
    for (const vm of viewsMatches) {
      const idx = vm.index ?? 0;
      const before = cleanText.slice(Math.max(0, idx - 18), idx).toLowerCase();
      // Skip CPM copy such as "$1.00 / 1K views" or "per 1,000 views"
      if (/(?:\/|per|for)\s*$/i.test(before) || /\$\s*\d+(?:\.\d+)?\s*(?:\/|per)\s*$/i.test(before)) {
        continue;
      }
      const parsed = parseCompactMetricNumber(vm[1], vm[2]);
      if (parsed !== null) {
        campaignTotalViews = parsed;
        break;
      }
    }
  }

  // Rank #1 top clipper payout -> impliedTopClipViews
  let topClipperPayout: number | undefined;
  const topPayoutJson = html.match(
    /"(?:topClipperPayout|rank1Payout|topCreatorPayout)"\s*:\s*(\d+(?:\.\d+)?)/i
  );
  if (topPayoutJson?.[1]) {
    const p = parseMoney(topPayoutJson[1]);
    if (p !== null && p > 0) topClipperPayout = p;
  }
  if (topClipperPayout === undefined) {
    const rankMatch =
      cleanText.match(
        /(?:Rank\s*#?1\b|#1\b|1st\s*(?:place|clipper|earner)?)\s*[:\-–|]?\s*[^$\n]{0,40}\$\s*([\d,]+(?:\.\d{1,2})?)/i
      ) ||
      cleanText.match(
        /Top\s+(?:Clipper|Creator|Earner)\s*[:\-–|]?\s*[^$\n]{0,40}\$\s*([\d,]+(?:\.\d{1,2})?)/i
      );
    if (rankMatch?.[1]) {
      const p = parseMoney(rankMatch[1]);
      if (p !== null && p > 0) topClipperPayout = p;
    }
  }
  const impliedTopClipViews =
    typeof topClipperPayout === 'number' && topClipperPayout > 0 && cpmRate > 0
      ? Math.round((topClipperPayout / cpmRate) * 1000)
      : undefined;

  return {
    cpmRate: Number(cpmRate.toFixed(2)),
    ...(platformCpms && Object.keys(platformCpms).length > 0 ? { platformCpms } : {}),
    maxPayoutPerClip: Math.round(maxPayoutPerClip),
    ...(typeof budgetRemaining === 'number' ? { budgetRemaining: Math.round(budgetRemaining) } : {}),
    ...(typeof budgetRemainingPercent === 'number' ? { budgetRemainingPercent } : {}),
    ...(typeof totalBudget === 'number' ? { totalBudget: Math.round(totalBudget) } : {}),
    ...(typeof spentBudget === 'number' ? { spentBudget: Math.round(spentBudget) } : {}),
    ...(typeof campaignTotalViews === 'number' ? { campaignTotalViews } : {}),
    ...(typeof impliedTopClipViews === 'number' ? { impliedTopClipViews } : {}),
  };
}

export function calculateEstimatedEarnings(
  views: number,
  cpmRate: number,
  maxPayoutPerClip: number
): number {
  const safeViews = Math.max(0, Number(views) || 0);
  const safeCpm = Math.max(0, Number(cpmRate) || 0);
  const cap = Number(maxPayoutPerClip) > 0 ? Number(maxPayoutPerClip) : Infinity;
  const raw = Math.min(cap, (safeViews / 1000) * safeCpm);
  return Number(raw.toFixed(2));
}

export function detectBriefLanguage(text: string): string {
  const sample = (text || '').toLowerCase();
  if (!sample.trim()) return 'English';

  const frenchHits = (
    sample.match(/\b(légende|legende|obligatoire|dispositif|médical|pour|avec|vous|dans|vidéo|clipper|uniquement)\b/g) ||
    []
  ).length;
  const spanishHits = (
    sample.match(/\b(obligatorio|leyenda|para|con|usted|español|contenido|prohibido|enlace|perfil)\b/g) ||
    []
  ).length;
  const germanHits = (
    sample.match(/\b(pflicht|beschreibung|für|nicht|erlaubt|inhalt|video|mindestens)\b/g) || []
  ).length;
  const portugueseHits = (
    sample.match(/\b(obrigatório|legenda|você|para|conteúdo|proibido|vídeo|perfil)\b/g) || []
  ).length;

  const scores: [string, number][] = [
    ['French', frenchHits],
    ['Spanish', spanishHits],
    ['German', germanHits],
    ['Portuguese', portugueseHits],
  ];
  scores.sort((a, b) => b[1] - a[1]);
  return scores[0][1] >= 2 ? scores[0][0] : 'English';
}

export function buildRadarCampaignSummary(c: Campaign): import('./types').RadarCampaign {
  const viewsToBeatTop5 = c.viewsToBeatTop5 ?? c.kpis?.viewsToBeat5th ?? 0;
  const budgetRemaining =
    typeof c.budgetRemaining === 'number' && Number.isFinite(c.budgetRemaining)
      ? c.budgetRemaining
      : undefined;
  const budgetRemainingPercent =
    typeof c.budgetRemainingPercent === 'number' && Number.isFinite(c.budgetRemainingPercent)
      ? c.budgetRemainingPercent
      : undefined;
  const cpmRate = c.cpmRate ?? 1.5;
  const maxPayoutPerClip = c.maxPayoutPerClip ?? 500;
  const opportunityScore =
    typeof c.opportunityScore === 'number'
      ? c.opportunityScore
      : calculateCampaignOpportunityScore({
          budgetRemaining,
          budgetRemainingPercent,
          cpmRate,
          viewsToBeatTop5,
          aiBanned: c.rules?.aiBanned,
        });

  return {
    id: c.id,
    crCampaignId: c.crCampaignId,
    url: c.url,
    title: c.title,
    summary: c.summary,
    opportunityScore,
    ...(budgetRemaining !== undefined ? { budgetRemaining } : {}),
    ...(budgetRemainingPercent !== undefined ? { budgetRemainingPercent } : {}),
    cpmRate,
    maxPayoutPerClip,
    viewsToBeatTop5,
    aiBanned: Boolean(c.rules?.aiBanned),
    mandatoryHashtags: c.rules?.mandatoryHashtags || [],
    ...(Array.isArray(c.allowedPlatforms) && c.allowedPlatforms.length > 0
      ? { allowedPlatforms: c.allowedPlatforms }
      : {}),
    adminPinnedNote: c.adminPinnedNote,
    adminOverrideHashtags: c.adminOverrideHashtags,
    adminBudgetStatus: c.adminBudgetStatus,
    cachedAt: c.cachedAt || c.updatedAt,
  };
}

export function computeVideoViewsPerDay(
  video: { views?: number; publishedAt?: string },
  nowMs: number = Date.now()
): number {
  const views = Math.max(0, Number(video.views) || 0);
  if (!video.publishedAt) return views;
  const pubMs = Date.parse(video.publishedAt);
  if (!Number.isFinite(pubMs)) return views;
  const days = Math.max(1, (nowMs - pubMs) / (1000 * 60 * 60 * 24));
  return Math.round(views / days);
}

export function computeEnhancedOpportunityScore(
  params: {
    budgetRemaining?: number;
    budgetRemainingPercent?: number;
    cpmRate?: number;
    startDate?: string;
    videos?: Array<{ views?: number; publishedAt?: string }>;
    viewsToBeatTop5?: number;
    aiBanned?: boolean;
  },
  nowMs: number = Date.now()
): {
  score: number;
  tier: 'High Opportunity' | 'Competitive' | 'Low Budget';
  avgViewsPerDay: number;
  ageDays: number;
} {
  const explicitPct =
    typeof params.budgetRemainingPercent === 'number' && Number.isFinite(params.budgetRemainingPercent)
      ? Math.max(0, Math.min(100, params.budgetRemainingPercent))
      : undefined;
  const poolStatus = getCampaignPoolStatus({
    budgetRemaining: params.budgetRemaining,
    budgetRemainingPercent: explicitPct,
  });

  let ageDays = 14;
  if (params.startDate) {
    const startMs = Date.parse(params.startDate);
    if (Number.isFinite(startMs)) {
      ageDays = Math.max(1, Math.round((nowMs - startMs) / (1000 * 60 * 60 * 24)));
    }
  }

  const vids = Array.isArray(params.videos) ? params.videos.slice(0, 5) : [];
  const avgViewsPerDay =
    vids.length > 0
      ? Math.round(
          vids.reduce((sum, v) => sum + computeVideoViewsPerDay(v, nowMs), 0) /
            vids.length
        )
      : 0;

  const baseScore = calculateCampaignOpportunityScore({
    budgetRemaining: params.budgetRemaining,
    budgetRemainingPercent: explicitPct,
    cpmRate: params.cpmRate,
    viewsToBeatTop5: params.viewsToBeatTop5,
    aiBanned: params.aiBanned,
  });

  // Fresh campaigns (<= 14 days) and strong velocity boost score; depleted budget (< 20%) lowers it
  const freshnessBonus = ageDays <= 7 ? 8 : ageDays <= 21 ? 4 : ageDays > 60 ? -5 : 0;
  const velocityBonus =
    avgViewsPerDay >= 25_000
      ? 8
      : avgViewsPerDay >= 8_000
      ? 5
      : avgViewsPerDay >= 1_500
      ? 2
      : 0;

  let score = Math.max(5, Math.min(100, Math.round(baseScore + freshnessBonus + velocityBonus)));
  if (explicitPct !== undefined && explicitPct < 15) {
    score = Math.min(score, 44);
  } else if (
    explicitPct === undefined &&
    typeof params.budgetRemaining === 'number' &&
    params.budgetRemaining <= 50
  ) {
    score = Math.min(score, 44);
  }

  const tier: 'High Opportunity' | 'Competitive' | 'Low Budget' =
    poolStatus.isLowPool ||
    (typeof params.budgetRemaining === 'number' &&
      params.budgetRemaining > 0 &&
      params.budgetRemaining < 300)
      ? 'Low Budget'
      : score >= 70
      ? 'High Opportunity'
      : 'Competitive';

  return {
    score,
    tier,
    avgViewsPerDay,
    ageDays,
  };
}

function isBioInstructionPhrase(text: string, bioUrls: string[]): boolean {
  const cleaned = decodeHtmlAndEscapes(text || '').trim();
  if (!cleaned) return true;
  if (
    /^(?:[-–—•·*]+\s*)*(?:add|put|include|set|place|use)\s+https?:\/\/\S+.*?\b(?:bio|profile)\b/i.test(
      cleaned
    )
  ) {
    return true;
  }
  const lower = cleaned.toLowerCase();
  return (
    bioUrls.some((u) => lower.includes(u.toLowerCase())) &&
    /\b(?:bio|profile\s+link|link\s+in\s+bio)\b/i.test(lower)
  );
}

export function buildReadyToPostCaption(
  campaign: Campaign,
  platform: 'TikTok' | 'YouTube Shorts' | 'Instagram Reels',
  customLine?: string
): {
  caption: string;
  bioUrl: string;
  bioText: string;
  missingNotes: string[];
} {
  const rules = campaign.rules;
  const bioUrlList = (rules?.requiredBioUrls || []).map((b) => b.url).filter(Boolean);
  const parts: string[] = [];
  const cleanIntro = (customLine || '').trim();
  if (cleanIntro) {
    parts.push(cleanIntro);
  }

  const bioText = (rules?.bioRule?.requiredBioText || '').trim();
  const bioTextKey = bioText ? collapseWhitespaceLower(bioText) : '';

  const phrases = (rules?.requiredPhrases || [])
    .map((p) =>
      cleanPhraseForCaption(stripTrailingSourceLabel(p.text))
        .replace(/^(?:[-–—•·*]+\s*)+/, '')
        .trim()
    )
    .filter(
      (t) =>
        t &&
        !isStandaloneSourceLabelNoise(t) &&
        !isBioInstructionPhrase(t, bioUrlList) &&
        !isBioTextRuleLine(t) &&
        (!bioTextKey || collapseWhitespaceLower(t) !== bioTextKey)
    );
  for (const p of phrases) {
    if (!parts.some((existing) => existing.toLowerCase().includes(p.toLowerCase()))) {
      parts.push(p);
    }
  }

  const rawKitMentions =
    campaign.searchStrategy?.complianceKitMentions &&
    campaign.searchStrategy.complianceKitMentions.length > 0
      ? campaign.searchStrategy.complianceKitMentions
      : rules?.requiredHandles || [];
  const handles = sanitizeComplianceKitMentions(rawKitMentions);
  if (handles.length > 0) {
    parts.push(handles.join(' '));
  }

  const explicitTags =
    campaign.adminOverrideHashtags && campaign.adminOverrideHashtags.length > 0
      ? campaign.adminOverrideHashtags
      : campaign.searchStrategy?.complianceKitHashtags &&
        campaign.searchStrategy.complianceKitHashtags.length > 0
      ? campaign.searchStrategy.complianceKitHashtags
      : rules?.mandatoryHashtags || [];

  const platformTag =
    platform === 'YouTube Shorts'
      ? '#shorts'
      : platform === 'Instagram Reels'
      ? '#reels'
      : '';

  const dedupedExplicit = sanitizeComplianceKitHashtags(explicitTags);
  const uniqueTagsMap = new Map<string, string>();
  for (const t of dedupedExplicit) {
    const key = t.toLowerCase();
    if (!uniqueTagsMap.has(key)) {
      uniqueTagsMap.set(key, t);
    }
  }
  if (platformTag) {
    const key = platformTag.toLowerCase();
    if (!uniqueTagsMap.has(key)) {
      uniqueTagsMap.set(key, platformTag);
    }
  }
  const allTags = Array.from(uniqueTagsMap.values());
  if (allTags.length > 0) {
    parts.push(allTags.join(' '));
  }

  const primaryBio =
    rules?.bioRule?.requiredBioUrl?.trim() ||
    selectPrimaryRequiredBioUrl(rules?.requiredBioUrls);
  const bioUrl = primaryBio || bioUrlList[0] || '';
  const missingNotes: string[] = [];
  if (bioText) {
    missingNotes.push(`Set ${platform} profile bio text: "${bioText}".`);
  }
  if (bioUrl) {
    missingNotes.push(`Add ${bioUrl} to your ${platform} profile bio.`);
  }
  if (rules?.pinnedCommentRule) {
    missingNotes.push(rules.pinnedCommentRule);
  }
  if (rules?.aiBanned) {
    missingNotes.push('Original footage only — no AI avatars or AI voiceovers.');
  }

  return {
    caption: parts.join('\n').trim() || `${campaign.title} clip`,
    bioUrl,
    bioText,
    missingNotes,
  };
}

export function computeCampaignRulesCount(campaign: Pick<Campaign, 'rules'>): number {
  const rules = campaign.rules;
  if (!rules) return 0;
  return (
    (rules.mandatoryHashtags?.length || 0) +
    (rules.requiredPhrases?.length || 0) +
    (rules.requiredHandles?.length || 0) +
    (rules.requiredBioUrls?.length || 0) +
    (rules.bioRule?.requiredBioText ? 1 : 0) +
    (rules.pinnedCommentRule ? 1 : 0) +
    (rules.groupLinks?.length || 0) +
    (rules.contentRules?.length || 0) +
    (rules.prohibitedContent?.length || 0) +
    (rules.otherRequirements?.length || 0) +
    (rules.aiBanned ? 1 : 0) +
    (rules.minClipSeconds || rules.maxClipSeconds ? 1 : 0)
  );
}

function cleanSrtCueLine(text: string, fallback: string): string {
  const cleaned = (text || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || fallback;
}

export function buildCapCutSrt(blueprint: CapCutBlueprintItem): string {
  const cues: Array<{ start: string; end: string; text: string }> = [
    {
      start: '00:00:00,000',
      end: '00:00:03,000',
      text: cleanSrtCueLine(blueprint.timeline?.hook, 'Opening Hook'),
    },
    {
      start: '00:00:03,000',
      end: '00:00:15,000',
      text: cleanSrtCueLine(blueprint.timeline?.pacingAndBroll, 'Pacing and B-Roll'),
    },
    {
      start: '00:00:15,000',
      end: '00:00:35,000',
      text: cleanSrtCueLine(blueprint.timeline?.payoffAndLoop, 'Payoff and Loop'),
    },
  ];

  return (
    cues
      .map((cue, idx) => `${idx + 1}\n${cue.start} --> ${cue.end}\n${cue.text}`)
      .join('\n\n') + '\n'
  );
}

function stripSrtEmojis(input: string): string {
  return (input || '')
    .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatSrtTimecode(totalSeconds: number): string {
  const clampedMs = Math.max(0, Math.round(totalSeconds * 1000));
  const hrs = Math.floor(clampedMs / 3_600_000);
  const mins = Math.floor((clampedMs % 3_600_000) / 60_000);
  const secs = Math.floor((clampedMs % 60_000) / 1000);
  const ms = clampedMs % 1000;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function splitTextIntoCaptionBeats(raw: string, maxWordsPerBeat = 9): string[] {
  const cleaned = stripSrtEmojis(raw);
  if (!cleaned) return [];
  const clauses = cleaned
    .split(/(?<=[.!?])\s+|\s*[;|•·]\s*|\s+->\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

  const beats: string[] = [];
  for (const clause of clauses) {
    const words = clause.split(/\s+/).filter(Boolean);
    if (words.length <= maxWordsPerBeat) {
      beats.push(clause);
      continue;
    }
    for (let i = 0; i < words.length; i += maxWordsPerBeat) {
      const chunk = words.slice(i, i + maxWordsPerBeat).join(' ').trim();
      if (chunk) beats.push(chunk);
    }
  }
  return beats;
}

export function buildCapCutTimedSrt(blueprint: CapCutBlueprintItem): string {
  const hookLine =
    stripSrtEmojis(blueprint.timeline?.hook || '') ||
    stripSrtEmojis(blueprint.title || '') ||
    'Opening Hook';

  const bodyBeats: string[] = [
    ...splitTextIntoCaptionBeats(blueprint.timeline?.pacingAndBroll || ''),
    ...splitTextIntoCaptionBeats(blueprint.timeline?.payoffAndLoop || ''),
  ];

  const captionBeats = splitTextIntoCaptionBeats(
    (blueprint.captionSuggestion || '')
      .replace(/(^|\s)[#@][A-Za-z0-9._]+/g, ' ')
      .trim(),
    10
  );
  if (captionBeats.length > 0 && bodyBeats.length < 7) {
    bodyBeats.push(captionBeats[0]);
  }

  if (bodyBeats.length === 0) {
    bodyBeats.push('Pacing and B-Roll cut', 'Payoff reveal and seamless loop');
  }

  const cues: Array<{ start: string; end: string; text: string }> = [
    {
      start: formatSrtTimecode(0),
      end: formatSrtTimecode(3),
      text: hookLine,
    },
  ];

  let cursorSec = 3;
  for (const beat of bodyBeats) {
    cues.push({
      start: formatSrtTimecode(cursorSec),
      end: formatSrtTimecode(cursorSec + 4),
      text: beat,
    });
    cursorSec += 4;
  }

  return (
    cues
      .map((cue, idx) => `${idx + 1}\n${cue.start} --> ${cue.end}\n${cue.text}`)
      .join('\n\n') + '\n'
  );
}

export function buildHookCapCutSrt(params: {
  hookText: string;
  whyItWorks?: string;
  pacingBeat?: string;
  payoffBeat?: string;
  ctaLine?: string;
}): string {
  const hookLine = stripSrtEmojis(params.hookText || '') || 'Opening Hook';
  const beatSources: string[] = [
    ...splitTextIntoCaptionBeats(params.pacingBeat || '', 9),
    ...splitTextIntoCaptionBeats(params.payoffBeat || '', 9),
  ];

  if (beatSources.length === 0 && params.whyItWorks) {
    beatSources.push(...splitTextIntoCaptionBeats(params.whyItWorks, 9));
  }
  if (params.ctaLine) {
    const cleanCta = stripSrtEmojis(params.ctaLine)
      .replace(/(^|\s)[#@][A-Za-z0-9._]+/g, ' ')
      .trim();
    if (cleanCta) {
      beatSources.push(...splitTextIntoCaptionBeats(cleanCta, 9).slice(0, 1));
    }
  }
  if (beatSources.length === 0) {
    beatSources.push(
      'Deliver visual proof immediately with fast J-cuts',
      'Land the payoff and loop back to frame one'
    );
  }

  const cues: Array<{ start: string; end: string; text: string }> = [
    {
      start: formatSrtTimecode(0),
      end: formatSrtTimecode(3),
      text: hookLine,
    },
  ];

  let cursorSec = 3;
  for (const beat of beatSources) {
    cues.push({
      start: formatSrtTimecode(cursorSec),
      end: formatSrtTimecode(cursorSec + 4),
      text: beat,
    });
    cursorSec += 4;
  }

  return (
    cues
      .map((cue, idx) => `${idx + 1}\n${cue.start} --> ${cue.end}\n${cue.text}`)
      .join('\n\n') + '\n'
  );
}

const MIN_LIVE_BURN_SPAN_MS = 15 * 60 * 1000;

export function computeBudgetBurnVelocity(params: {
  snapshots?: BudgetSnapshot[];
  remainingBudget?: number;
  budgetPercent?: number;
  cpmRate?: number;
  totalTop5ViewsPerDay?: number;
  avgTop5ViewsPerDay?: number;
  nowMs?: number;
}): BudgetBurnMetrics {
  const remainingBudget = Math.max(0, Number(params.remainingBudget ?? 0) || 0);
  const budgetPercent = Math.max(0, Math.min(100, Number(params.budgetPercent ?? 0) || 0));
  const cpmRate = Math.max(0, Number(params.cpmRate ?? 1.5) || 0);

  const validSnapshots = (Array.isArray(params.snapshots) ? params.snapshots : [])
    .filter(
      (s) =>
        s &&
        typeof s.remainingBudget === 'number' &&
        Number.isFinite(s.remainingBudget) &&
        typeof s.recordedAt === 'string' &&
        Number.isFinite(Date.parse(s.recordedAt))
    )
    .sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt));

  const lastRecordedAt =
    validSnapshots.length > 0
      ? validSnapshots[validSnapshots.length - 1].recordedAt
      : undefined;

  if (validSnapshots.length >= 2) {
    const earliest = validSnapshots[0];
    const newest = validSnapshots[validSnapshots.length - 1];
    const spanMs = Date.parse(newest.recordedAt) - Date.parse(earliest.recordedAt);

    if (spanMs >= MIN_LIVE_BURN_SPAN_MS) {
      const hoursElapsed = spanMs / (1000 * 60 * 60);
      const deltaDollars = earliest.remainingBudget - newest.remainingBudget;
      const deltaPercent = earliest.budgetPercent - newest.budgetPercent;

      const dollarsPerHour =
        deltaDollars > 0 ? Number((deltaDollars / hoursElapsed).toFixed(2)) : 0;
      const percentPerHour =
        deltaPercent > 0
          ? Number((deltaPercent / hoursElapsed).toFixed(2))
          : dollarsPerHour > 0 && budgetPercent > 0 && remainingBudget > 0
          ? Number(
              (
                (dollarsPerHour / (remainingBudget / (budgetPercent / 100))) *
                100
              ).toFixed(2)
            )
          : 0;

      const effectiveBudget =
        remainingBudget > 0 ? remainingBudget : Math.max(0, newest.remainingBudget);
      const estimatedHoursLeft =
        dollarsPerHour > 0
          ? effectiveBudget > 0
            ? Math.max(0.1, Number((effectiveBudget / dollarsPerHour).toFixed(1)))
            : 0
          : null;

      return {
        dollarsPerHour,
        percentPerHour,
        estimatedHoursLeft,
        source: 'live',
        snapshotCount: validSnapshots.length,
        lastRecordedAt,
      };
    }
  }

  // Fallback conservative estimate from Top-5 views/day x CPM
  const totalTop5DailyViews =
    typeof params.totalTop5ViewsPerDay === 'number' &&
    Number.isFinite(params.totalTop5ViewsPerDay)
      ? Math.max(0, params.totalTop5ViewsPerDay)
      : Math.max(0, Number(params.avgTop5ViewsPerDay ?? 0) || 0) * 5;

  const rawDollarsPerHour =
    totalTop5DailyViews > 0 && cpmRate > 0
      ? ((totalTop5DailyViews / 1000) * cpmRate) / 24
      : 0;
  const dollarsPerHour = Number(rawDollarsPerHour.toFixed(2));
  const impliedTotalPool =
    budgetPercent > 0 && remainingBudget > 0
      ? remainingBudget / (budgetPercent / 100)
      : remainingBudget;
  const percentPerHour =
    impliedTotalPool > 0 && dollarsPerHour > 0
      ? Number(((dollarsPerHour / impliedTotalPool) * 100).toFixed(2))
      : 0;
  const estimatedHoursLeft =
    dollarsPerHour > 0 && remainingBudget > 0
      ? Math.max(0.1, Number((remainingBudget / dollarsPerHour).toFixed(1)))
      : null;

  return {
    dollarsPerHour,
    percentPerHour,
    estimatedHoursLeft,
    source: 'estimated',
    snapshotCount: validSnapshots.length,
    ...(lastRecordedAt ? { lastRecordedAt } : {}),
  };
}

export type NormalizedClipPayoutStage = 'Pending Review' | 'Approved' | 'Paid';

export function normalizeClipPayoutStage(
  status?: PublishedClipStatus | string
): NormalizedClipPayoutStage {
  if (status === 'Paid') return 'Paid';
  if (status === 'Approved') return 'Approved';
  return 'Pending Review';
}

export interface PlatformEarningsBreakdownItem {
  platform: 'tiktok' | 'youtube' | 'instagram';
  label: string;
  earnings: number;
  views: number;
  clipCount: number;
  sharePercent: number;
}

export interface MonthlyPayoutSummary {
  monthlyGoalUsd: number;
  verifiedPaidTotal: number;
  approvedTotal: number;
  pendingReviewTotal: number;
  approvedPendingTotal: number;
  totalEstimatedEarnings: number;
  progressPercent: number;
  pipelineProgressPercent: number;
  platformBreakdown: PlatformEarningsBreakdownItem[];
}

export function sanitizeMonthlyGoalUsd(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 50) return 1500;
  return Math.min(1_000_000, Math.round(num));
}

export function computeMonthlyPayoutSummary(
  clips: Array<
    Pick<PublishedClip, 'platform' | 'views' | 'estimatedEarnings' | 'status'>
  >,
  monthlyGoalUsd?: number
): MonthlyPayoutSummary {
  const goal = sanitizeMonthlyGoalUsd(monthlyGoalUsd);
  let verifiedPaidTotal = 0;
  let approvedTotal = 0;
  let pendingReviewTotal = 0;

  const byPlatform: Record<
    'tiktok' | 'youtube' | 'instagram',
    { earnings: number; views: number; clipCount: number }
  > = {
    tiktok: { earnings: 0, views: 0, clipCount: 0 },
    youtube: { earnings: 0, views: 0, clipCount: 0 },
    instagram: { earnings: 0, views: 0, clipCount: 0 },
  };

  for (const clip of clips || []) {
    const amount = Math.max(0, Number(clip.estimatedEarnings) || 0);
    const views = Math.max(0, Number(clip.views) || 0);
    const stage = normalizeClipPayoutStage(clip.status);

    if (stage === 'Paid') {
      verifiedPaidTotal += amount;
    } else if (stage === 'Approved') {
      approvedTotal += amount;
    } else {
      pendingReviewTotal += amount;
    }

    const platformKey: 'tiktok' | 'youtube' | 'instagram' =
      clip.platform === 'youtube'
        ? 'youtube'
        : clip.platform === 'instagram'
        ? 'instagram'
        : 'tiktok';
    byPlatform[platformKey].earnings += amount;
    byPlatform[platformKey].views += views;
    byPlatform[platformKey].clipCount += 1;
  }

  const verifiedPaidRounded = Number(verifiedPaidTotal.toFixed(2));
  const approvedRounded = Number(approvedTotal.toFixed(2));
  const pendingReviewRounded = Number(pendingReviewTotal.toFixed(2));
  const approvedPendingTotal = Number((approvedTotal + pendingReviewTotal).toFixed(2));
  const totalEstimatedEarnings = Number(
    (verifiedPaidTotal + approvedTotal + pendingReviewTotal).toFixed(2)
  );

  const progressPercent = Math.max(
    0,
    Math.min(100, Math.round((verifiedPaidRounded / goal) * 100))
  );
  const pipelineProgressPercent = Math.max(
    0,
    Math.min(100, Math.round((totalEstimatedEarnings / goal) * 100))
  );

  const platformMeta: Array<{
    platform: 'tiktok' | 'youtube' | 'instagram';
    label: string;
  }> = [
    { platform: 'tiktok', label: 'TikTok' },
    { platform: 'youtube', label: 'YouTube Shorts' },
    { platform: 'instagram', label: 'Instagram Reels' },
  ];

  const platformBreakdown: PlatformEarningsBreakdownItem[] = platformMeta.map(
    ({ platform, label }) => {
      const bucket = byPlatform[platform];
      const earnings = Number(bucket.earnings.toFixed(2));
      const sharePercent =
        totalEstimatedEarnings > 0
          ? Math.round((earnings / totalEstimatedEarnings) * 100)
          : 0;
      return {
        platform,
        label,
        earnings,
        views: bucket.views,
        clipCount: bucket.clipCount,
        sharePercent,
      };
    }
  );

  return {
    monthlyGoalUsd: goal,
    verifiedPaidTotal: verifiedPaidRounded,
    approvedTotal: approvedRounded,
    pendingReviewTotal: pendingReviewRounded,
    approvedPendingTotal,
    totalEstimatedEarnings,
    progressPercent,
    pipelineProgressPercent,
    platformBreakdown,
  };
}

const FIT_STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'your',
  'clips',
  'clip',
  'short',
  'shorts',
  'video',
  'videos',
  'campaign',
  'rewards',
  'content',
  'official',
  'high',
  'only',
  'must',
  'creator',
  'creators',
  'viral',
]);

const NICHE_CLUSTERS: Record<string, string[]> = {
  comedy: ['comedy', 'standup', 'podcast', 'funny', 'joke', 'roast', 'interview', 'reaction'],
  gaming: ['gaming', 'gta', 'fortnite', 'minecraft', 'twitch', 'stream', 'streamer', 'vod', 'esports'],
  finance: ['finance', 'business', 'money', 'crypto', 'trading', 'startup', 'saas', 'ecommerce', 'sidehustle'],
  tech: ['tech', 'software', 'app', 'product', 'gadget', 'review', 'tutorial'],
  sports: ['sports', 'nba', 'nfl', 'ufc', 'mma', 'fitness', 'gym', 'workout', 'athlete'],
  entertainment: ['movie', 'netflix', 'show', 'music', 'celebrity', 'pop', 'drama', 'story'],
  lifestyle: ['beauty', 'skincare', 'fashion', 'glow', 'lifestyle', 'vlog', 'wellness', 'hair'],
};

function tokenizeFitText(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !FIT_STOP_WORDS.has(w));
}

export function computeCampaignChannelFit(
  clipperDna: ClipperDNA,
  campaign: Pick<
    Campaign,
    'title' | 'summary' | 'subjectEntities' | 'rules' | 'cpmRate'
  >
): CampaignChannelFit {
  const dnaPillars = (clipperDna.primaryPillars || []).filter(Boolean);
  const dnaTypes = (clipperDna.recommendedCampaignTypes || []).filter(Boolean);
  const dnaCorpus = [
    ...dnaPillars,
    ...dnaTypes,
    clipperDna.editingTone || '',
    clipperDna.hookStyle || '',
    clipperDna.audienceSummary || '',
  ]
    .join(' ')
    .toLowerCase();

  const campaignCorpus = [
    campaign.title || '',
    campaign.summary || '',
    ...(campaign.subjectEntities || []),
    ...(campaign.rules?.mandatoryHashtags || []),
    ...(campaign.rules?.contentRules || []).map((r) => r.text),
    ...(campaign.rules?.otherRequirements || []).map((r) => r.text),
  ]
    .join(' ')
    .toLowerCase();

  const dnaTokens = Array.from(new Set(tokenizeFitText(dnaCorpus)));
  const campaignTokenSet = new Set(tokenizeFitText(campaignCorpus));

  const directMatches: string[] = [];
  for (const tok of dnaTokens) {
    if (campaignTokenSet.has(tok) || campaignCorpus.includes(tok)) {
      directMatches.push(tok);
    }
  }

  const matchedClusters: string[] = [];
  for (const [cluster, terms] of Object.entries(NICHE_CLUSTERS)) {
    const inDna = terms.some((t) => dnaCorpus.includes(t));
    const inCampaign = terms.some((t) => campaignCorpus.includes(t));
    if (inDna && inCampaign) {
      matchedClusters.push(cluster);
    }
  }

  let score = 62;
  score += Math.min(22, directMatches.length * 6);
  score += Math.min(14, matchedClusters.length * 7);

  // Boost when campaign format aligns with original clipping / caption style
  const prefersOriginal =
    dnaCorpus.includes('podcast') ||
    dnaCorpus.includes('standup') ||
    dnaCorpus.includes('reaction') ||
    dnaCorpus.includes('authentic') ||
    dnaCorpus.includes('commentary');
  if (campaign.rules?.aiBanned && prefersOriginal) {
    score += 4;
  } else if (campaign.rules?.aiBanned && dnaCorpus.includes('ai avatar')) {
    score -= 10;
  }

  if (typeof campaign.cpmRate === 'number' && campaign.cpmRate >= 2) {
    score += 2;
  }

  score = Math.max(48, Math.min(98, Math.round(score)));
  const tier: CampaignChannelFit['tier'] =
    score >= 80 ? 'High Fit' : score >= 65 ? 'Solid Fit' : 'Stretch';

  const topPillar = dnaPillars[0] || 'short-form clipping';
  const matchLabel =
    matchedClusters[0] || directMatches[0] || topPillar.toLowerCase();

  const reason =
    tier === 'High Fit'
      ? `Strong ${matchLabel} overlap with your ${topPillar} DNA and ${clipperDna.hookStyle || 'fast-paced'} hook style.`
      : tier === 'Solid Fit'
      ? `Aligns with your ${topPillar} channel cadence; adapt your opening line to the brief requirements.`
      : `Outside your core ${topPillar} pillars — test with a dedicated hook variation before scaling volume.`;

  return {
    score,
    tier,
    reason,
  };
}

const SECONDARY_BIO_URL_HOSTS = [
  'apps.apple.com',
  'itunes.apple.com',
  'play.google.com',
  'chromewebstore.google.com',
  'tiktok.com',
  'instagram.com',
  'youtube.com',
  'youtu.be',
  'twitter.com',
  'x.com',
  'discord.gg',
  'discord.com',
  't.me',
  'threads.net',
  'snapchat.com',
  'facebook.com',
  'drive.google.com',
  'docs.google.com',
  'dropbox.com',
  'notion.so',
  'frame.io',
];

const LINK_HUB_HOSTS = new Set([
  'linktr.ee',
  'beacons.ai',
  'stan.store',
  'hoo.be',
  'lnk.bio',
  'bit.ly',
  'tinyurl.com',
  't.co',
]);

export function isSecondaryStoreOrSocialUrl(rawUrl: string): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return false;
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProto);
    const host = parsed.hostname.replace(/^www\./, '').replace(/^m\./, '').toLowerCase();
    return SECONDARY_BIO_URL_HOSTS.some(
      (sec) => host === sec || host.endsWith(`.${sec}`)
    );
  } catch {
    return false;
  }
}

export function selectPrimaryRequiredBioUrl(
  requiredBioUrls?: Array<{ url?: string } | string> | null
): string | null {
  if (!Array.isArray(requiredBioUrls) || requiredBioUrls.length === 0) {
    return null;
  }
  const normalizedList: string[] = [];
  const seen = new Set<string>();
  for (const item of requiredBioUrls) {
    const raw = (typeof item === 'string' ? item : item?.url || '').trim();
    if (!raw) continue;
    const key = raw.toLowerCase().replace(/\/+$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    normalizedList.push(raw);
  }
  if (normalizedList.length === 0) return null;

  const primaryWebsite = normalizedList.find((u) => !isSecondaryStoreOrSocialUrl(u));
  return primaryWebsite || normalizedList[0];
}

export type BioRequirementMode = 'url' | 'mention' | 'text' | 'none';

export interface CampaignBioRequirement {
  mode: BioRequirementMode;
  bioUrl: string | null;
  bioText: string | null;
  bioMentions: string[];
  badgeLabel: string;
}

const BIO_MENTION_CONTEXT_RX =
  /\b(?:bio|profile)\b/i;

const BIO_URL_PHRASE_RX =
  /\b(bio\s+url|bio\s+link|link\s+in\s+bio|website\s+(?:link|url)\s+in\s+bio)\b/i;

export function resolveCampaignBioRequirement(
  campaign?: (Pick<Campaign, 'rules' | 'searchStrategy'> & { summary?: string }) | null
): CampaignBioRequirement {
  const rules = campaign?.rules;
  if (!rules) {
    return {
      mode: 'none',
      bioUrl: null,
      bioText: null,
      bioMentions: [],
      badgeLabel: 'No Bio Requirement',
    };
  }

  const primaryUrl =
    rules.bioRule?.requiredBioUrl?.trim() ||
    selectPrimaryRequiredBioUrl(rules.requiredBioUrls);

  const rawBioText = rules.bioRule?.requiredBioText?.trim() || null;

  // Scan explicit bio rules / content rules / other requirements for bio @mention directives
  const bioLinePool = [
    rawBioText || '',
    ...(rules.contentRules || []).map((r) => r.text || ''),
    ...(rules.otherRequirements || []).map((r) => r.text || ''),
    ...(rules.requiredPhrases || []).map((r) => r.text || ''),
    campaign?.summary || '',
  ].filter(Boolean);

  const collectedBioHandles: string[] = [];
  for (const line of bioLinePool) {
    if (!BIO_MENTION_CONTEXT_RX.test(line)) continue;
    const handleMatches = line.match(/@[A-Za-z0-9][A-Za-z0-9._-]{1,49}/g) || [];
    for (const h of handleMatches) {
      collectedBioHandles.push(h);
    }
  }
  const bioMentions = sanitizeComplianceKitMentions(collectedBioHandles);

  if (primaryUrl) {
    return {
      mode: 'url',
      bioUrl: primaryUrl,
      bioText: rawBioText,
      bioMentions,
      badgeLabel: 'Bio URL Required',
    };
  }

  if (bioMentions.length > 0) {
    return {
      mode: 'mention',
      bioUrl: null,
      bioText: rawBioText,
      bioMentions,
      badgeLabel: 'Bio @mention Required',
    };
  }

  if (rawBioText) {
    return {
      mode: 'text',
      bioUrl: null,
      bioText: rawBioText,
      bioMentions: [],
      badgeLabel: 'Bio Text Required',
    };
  }

  const ruleTextCorpus = [
    ...(rules.contentRules || []).map((r) => r.text || ''),
    ...(rules.otherRequirements || []).map((r) => r.text || ''),
    ...(rules.requiredPhrases || []).map((r) => r.text || ''),
    campaign?.summary || '',
  ].join('\n');

  if (BIO_URL_PHRASE_RX.test(ruleTextCorpus)) {
    return {
      mode: 'url',
      bioUrl: null,
      bioText: null,
      bioMentions: [],
      badgeLabel: 'Bio URL Required',
    };
  }

  return {
    mode: 'none',
    bioUrl: null,
    bioText: null,
    bioMentions: [],
    badgeLabel: 'No Bio Requirement',
  };
}

export function checkPrimaryBioUrlCompliance(
  channelDescription: string,
  campaign: (Pick<Campaign, 'rules' | 'searchStrategy'> & { summary?: string }) | null | undefined
): {
  status: 'compliant' | 'missing' | 'not_required';
  mode: BioRequirementMode;
  requiredUrls: string[];
  missingUrls: string[];
  requiredMentions: string[];
  missingMentions: string[];
  requiredText?: string | null;
} {
  const bioReq = resolveCampaignBioRequirement(campaign);
  const desc = channelDescription || '';
  const descLower = desc.toLowerCase();

  if (bioReq.mode === 'url' && bioReq.bioUrl) {
    const normalized = bioReq.bioUrl
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .replace(/\/+$/, '');
    const domainOnly = normalized.split('/')[0];
    const isLinkHub = LINK_HUB_HOSTS.has(domainOnly);

    const matched =
      descLower.includes(normalized) ||
      (!isLinkHub && Boolean(domainOnly) && domainOnly.length >= 4 && descLower.includes(domainOnly));

    return {
      status: matched ? 'compliant' : 'missing',
      mode: 'url',
      requiredUrls: [bioReq.bioUrl],
      missingUrls: matched ? [] : [bioReq.bioUrl],
      requiredMentions: [],
      missingMentions: [],
    };
  }

  if (bioReq.mode === 'mention' && bioReq.bioMentions.length > 0) {
    const missingMentions = bioReq.bioMentions.filter((mention) => {
      const escaped = mention.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const rx = new RegExp(`(^|[^A-Za-z0-9_])${escaped}(?=$|[^A-Za-z0-9_])`, 'i');
      return !rx.test(desc);
    });
    return {
      status: missingMentions.length === 0 ? 'compliant' : 'missing',
      mode: 'mention',
      requiredUrls: [],
      missingUrls: [],
      requiredMentions: bioReq.bioMentions,
      missingMentions,
    };
  }

  if (bioReq.mode === 'text' && bioReq.bioText) {
    const matched = descLower.includes(bioReq.bioText.toLowerCase());
    return {
      status: matched ? 'compliant' : 'missing',
      mode: 'text',
      requiredUrls: [],
      missingUrls: [],
      requiredMentions: [],
      missingMentions: [],
      requiredText: bioReq.bioText,
    };
  }

  return {
    status: 'not_required',
    mode: bioReq.mode,
    requiredUrls: [],
    missingUrls: [],
    requiredMentions: [],
    missingMentions: [],
  };
}

export function isShortPostCutoffEligible(
  publishedAt?: string,
  startDate?: string
): boolean {
  if (!publishedAt || !startDate) return false;
  const pubMs = Date.parse(publishedAt);
  if (!Number.isFinite(pubMs)) return false;

  const trimmedStart = startDate.trim();
  const cutoffMs = /^\d{4}-\d{2}-\d{2}/.test(trimmedStart)
    ? Date.parse(`${trimmedStart.slice(0, 10)}T00:00:00Z`)
    : Date.parse(trimmedStart);

  if (!Number.isFinite(cutoffMs)) return false;
  return pubMs >= cutoffMs;
}

export type ShieldPlatform = 'TikTok' | 'YouTube Shorts' | 'Instagram Reels';

export interface RejectionShieldPlatformSpec {
  platform: ShieldPlatform;
  captionCharLimit: number;
  titleCharLimit?: number;
  recommendedTag?: string;
  bioRuleSummary: string;
  captionRuleSummary: string;
}

export function getRejectionShieldPlatformSpec(
  platform: ShieldPlatform,
  bioMode: BioRequirementMode = 'url'
): RejectionShieldPlatformSpec {
  const buildBioSummary = (plat: ShieldPlatform): string => {
    if (bioMode === 'none') {
      return `No profile bio link or bio @mention is required by this brief — focus on ${plat} caption tags, required mentions, and edit compliance.`;
    }
    if (bioMode === 'mention') {
      return `Add the required @mention directly in your ${plat} profile bio before submitting this clip.`;
    }
    if (bioMode === 'text') {
      return `Ensure your ${plat} profile bio contains the exact required bio copy before submitting.`;
    }
    if (plat === 'YouTube Shorts') {
      return 'Clickable links in Shorts descriptions/comments are disabled by YouTube — add required bio URL to your YouTube Channel About / Description bio.';
    }
    if (plat === 'Instagram Reels') {
      return 'Links inside Reels captions are not clickable — add the required bio URL in your Instagram Profile Website link field.';
    }
    return 'Add the required bio URL directly in your TikTok Profile Bio Link field (verify link visibility before posting).';
  };

  switch (platform) {
    case 'YouTube Shorts':
      return {
        platform: 'YouTube Shorts',
        captionCharLimit: 5000,
        titleCharLimit: 100,
        recommendedTag: '#shorts',
        bioRuleSummary: buildBioSummary('YouTube Shorts'),
        captionRuleSummary:
          'Shorts Title max 100 chars (Description max 5,000). Include #shorts plus all mandatory campaign tags and @mentions.',
      };
    case 'Instagram Reels':
      return {
        platform: 'Instagram Reels',
        captionCharLimit: 2200,
        recommendedTag: '#reels',
        bioRuleSummary: buildBioSummary('Instagram Reels'),
        captionRuleSummary:
          'Reels Caption max 2,200 chars. Include #reels plus all mandatory campaign tags, required phrases, and @mentions.',
      };
    case 'TikTok':
    default:
      return {
        platform: 'TikTok',
        captionCharLimit: 2200,
        bioRuleSummary: buildBioSummary('TikTok'),
        captionRuleSummary:
          'TikTok Caption max 2,200 chars. Keep mandatory #hashtags, required phrases, and @mentions visible without truncation.',
      };
  }
}

export function getNextSundayResetIso(now = new Date()): string {
  const day = now.getUTCDay(); // 0 = Sunday
  const daysUntilSunday = (7 - day) % 7;
  let targetMs = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + daysUntilSunday,
    23,
    59,
    59,
    0
  );
  if (targetMs <= now.getTime()) {
    targetMs += 7 * 86_400_000;
  }
  return new Date(targetMs).toISOString();
}

export function formatSeasonCountdown(resetIso: string, nowMs = Date.now()): string {
  const targetMs = Date.parse(resetIso);
  if (!Number.isFinite(targetMs)) return '0d 0h 0m';
  const diffMs = Math.max(0, targetMs - nowMs);
  const totalMinutes = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  return `${days}d ${hours}h ${minutes}m`;
}

export function resolveStudioReferralCode(
  referralCode?: string | null,
  handleOrName?: string | null
): string {
  const rawCode = String(referralCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  if (rawCode.length >= 3) {
    return rawCode.slice(0, 24);
  }
  const fallbackBase = String(handleOrName || '')
    .trim()
    .replace(/^@+/, '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .toUpperCase();
  return fallbackBase.slice(0, 12) || 'CLIP-PROMO';
}

export function buildStudioReferralUrl(
  referralCode?: string | null,
  handleOrName?: string | null
): { code: string; url: string; displayUrl: string } {
  const code = resolveStudioReferralCode(referralCode, handleOrName);
  return {
    code,
    url: `https://clipfy.app/?ref=${code}`,
    displayUrl: `clipfy.app/?ref=${code}`,
  };
}

export function maskLeaderboardHandle(rawNameOrEmail?: string | null): string {
  const raw = String(rawNameOrEmail || '').trim().replace(/^@+/, '');
  const firstAlnum = raw.match(/[a-zA-Z0-9]/)?.[0]?.toLowerCase() || 'u';
  return `${firstAlnum}****`;
}

export function sortLeaderboardEntries(
  entries: LeaderboardEntry[],
  league: LeaderboardLeague
): LeaderboardEntry[] {
  return [...entries].sort((a, b) => {
    const aVerifiedScore = (a.whopVerified ? 2 : 0) + ((a.verifiedPaidEarnings || 0) > 0 ? 1 : 0);
    const bVerifiedScore = (b.whopVerified ? 2 : 0) + ((b.verifiedPaidEarnings || 0) > 0 ? 1 : 0);
    if (bVerifiedScore !== aVerifiedScore) {
      return bVerifiedScore - aVerifiedScore;
    }

    if (league === 'referrers') {
      if (b.referredCount !== a.referredCount) {
        return b.referredCount - a.referredCount;
      }
      if (b.referralRewardsUsd !== a.referralRewardsUsd) {
        return b.referralRewardsUsd - a.referralRewardsUsd;
      }
      if (b.totalViews !== a.totalViews) {
        return b.totalViews - a.totalViews;
      }
    } else if (league === 'all_time') {
      const bTotalEarn = (b.verifiedPaidEarnings || 0) + (b.estimatedEarnings || 0);
      const aTotalEarn = (a.verifiedPaidEarnings || 0) + (a.estimatedEarnings || 0);
      if (bTotalEarn !== aTotalEarn) {
        return bTotalEarn - aTotalEarn;
      }
      if (b.totalViews !== a.totalViews) {
        return b.totalViews - a.totalViews;
      }
    } else {
      // Weekly: ranked by verified weekly earnings & view velocity
      const bWeekEarn = (b.weeklyVerifiedPaidEarnings || 0) + (b.weeklyEarnings || 0);
      const aWeekEarn = (a.weeklyVerifiedPaidEarnings || 0) + (a.weeklyEarnings || 0);
      if (bWeekEarn !== aWeekEarn) {
        return bWeekEarn - aWeekEarn;
      }
      if (b.weeklyViews !== a.weeklyViews) {
        return b.weeklyViews - a.weeklyViews;
      }
    }
    return a.name.localeCompare(b.name);
  });
}

export function computeLeaderboardStanding(params: {
  entries: LeaderboardEntry[];
  currentUserId?: string;
  league: LeaderboardLeague;
}): LeaderboardStanding | null {
  const { entries, currentUserId, league } = params;
  const sorted = sortLeaderboardEntries(entries, league);
  const idx = sorted.findIndex(
    (item) => item.isCurrentUser || (Boolean(currentUserId) && item.id === currentUserId)
  );
  if (idx < 0) return null;

  const entry = sorted[idx];
  const rank = idx + 1;
  if (idx === 0) {
    return {
      rank,
      league,
      entry,
      overtakeTargetRank: null,
      overtakeTargetName: null,
      viewsToOvertake: 0,
      earningsToOvertake: 0,
      referralsToOvertake: 0,
      progressPercent: 100,
    };
  }

  const above = sorted[idx - 1];
  const overtakeTargetRank = idx;
  const overtakeTargetName = above.name;

  if (league === 'referrers') {
    const referralsToOvertake = Math.max(1, above.referredCount - entry.referredCount + 1);
    const earningsToOvertake = Number(
      Math.max(0, above.referralRewardsUsd - entry.referralRewardsUsd).toFixed(2)
    );
    const progressPercent =
      above.referredCount > 0
        ? Math.max(4, Math.min(99, Math.round((entry.referredCount / above.referredCount) * 100)))
        : 0;
    return {
      rank,
      league,
      entry,
      overtakeTargetRank,
      overtakeTargetName,
      viewsToOvertake: 0,
      earningsToOvertake,
      referralsToOvertake,
      progressPercent,
    };
  }

  const currViews = league === 'all_time' ? entry.totalViews : entry.weeklyViews;
  const aboveViews = league === 'all_time' ? above.totalViews : above.weeklyViews;
  const currEarnings =
    league === 'all_time' ? entry.estimatedEarnings : entry.weeklyEarnings;
  const aboveEarnings =
    league === 'all_time' ? above.estimatedEarnings : above.weeklyEarnings;

  const viewsToOvertake =
    aboveViews >= currViews ? Math.max(1, aboveViews - currViews + 1) : 0;
  const earningsToOvertake =
    aboveEarnings >= currEarnings
      ? Number(Math.max(0.01, aboveEarnings - currEarnings + 0.01).toFixed(2))
      : 0;

  let progressPercent = 0;
  if (aboveViews > 0 && currViews > 0) {
    progressPercent = Math.round((currViews / aboveViews) * 100);
  } else if (aboveEarnings > 0 && currEarnings > 0) {
    progressPercent = Math.round((currEarnings / aboveEarnings) * 100);
  }
  progressPercent =
    currViews === 0 && currEarnings === 0
      ? 0
      : Math.max(4, Math.min(99, progressPercent));

  return {
    rank,
    league,
    entry,
    overtakeTargetRank,
    overtakeTargetName,
    viewsToOvertake,
    earningsToOvertake,
    referralsToOvertake: 0,
    progressPercent,
  };
}

export const ALL_ALLOWED_PLATFORMS: AllowedPlatform[] = ['tiktok', 'youtube', 'instagram'];

export type UiPlatformLabel = 'TikTok' | 'YouTube Shorts' | 'Instagram Reels';

export function allowedPlatformToUiLabel(platform: AllowedPlatform): UiPlatformLabel {
  if (platform === 'youtube') return 'YouTube Shorts';
  if (platform === 'instagram') return 'Instagram Reels';
  return 'TikTok';
}

export function uiPlatformToAllowedKey(platform: string): AllowedPlatform | null {
  const lower = String(platform || '').trim().toLowerCase();
  if (!lower) return null;
  if (lower.includes('tiktok') || lower === 'tt') return 'tiktok';
  if (lower.includes('youtube') || lower === 'yt' || lower.includes('shorts')) return 'youtube';
  if (lower.includes('instagram') || lower === 'ig' || lower.includes('reels')) return 'instagram';
  return null;
}

export function normalizeAllowedPlatforms(input?: unknown): AllowedPlatform[] {
  if (!Array.isArray(input) || input.length === 0) {
    return [...ALL_ALLOWED_PLATFORMS];
  }
  const set = new Set<AllowedPlatform>();
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    const mapped = uiPlatformToAllowedKey(raw);
    if (mapped) set.add(mapped);
  }
  if (set.size === 0) {
    return [...ALL_ALLOWED_PLATFORMS];
  }
  return ALL_ALLOWED_PLATFORMS.filter((p) => set.has(p));
}

export function getAllowedUiPlatforms(allowedPlatforms?: AllowedPlatform[]): UiPlatformLabel[] {
  return normalizeAllowedPlatforms(allowedPlatforms).map(allowedPlatformToUiLabel);
}

function parsePlatformsFromSnippet(snippet: string): AllowedPlatform[] {
  const clean = decodeHtmlAndEscapes(snippet || '').toLowerCase();
  const found = new Set<AllowedPlatform>();
  if (/\btik\s*tok\b|\btt\b/i.test(clean)) found.add('tiktok');
  if (/\byoutube(?:\s+shorts)?\b|\byt\s*shorts?\b/i.test(clean)) found.add('youtube');
  if (/\binstagram(?:\s+reels)?\b|\big\s*reels?\b|\breels?\b/i.test(clean)) found.add('instagram');
  return ALL_ALLOWED_PLATFORMS.filter((p) => found.has(p));
}

/**
 * Extracts explicitly allowed campaign platforms from active payout cards, structured campaign metadata,
 * platform badge hints, rules text, summary, and linked docs.
 * Defaults to all 3 ['tiktok', 'youtube', 'instagram'] when no restriction is stated.
 */
export function extractAllowedPlatforms(params: {
  payoutCardPlatforms?: unknown[];
  structuredPlatforms?: unknown[];
  platformBadgeHints?: string[];
  rulesTexts?: string[];
  summaryText?: string;
  docTexts?: string[];
  geminiPlatforms?: unknown[];
}): AllowedPlatform[] {
  // 0. Authoritative active payout rate cards/icons on the Content Rewards campaign page
  if (Array.isArray(params.payoutCardPlatforms) && params.payoutCardPlatforms.length > 0) {
    const payoutSet = new Set<AllowedPlatform>();
    for (const item of params.payoutCardPlatforms) {
      if (typeof item === 'string') {
        const mapped = uiPlatformToAllowedKey(item);
        if (mapped) payoutSet.add(mapped);
      } else if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        const label = obj.name ?? obj.platform ?? obj.slug ?? obj.type ?? obj.id;
        if (typeof label === 'string') {
          const mapped = uiPlatformToAllowedKey(label);
          if (mapped) payoutSet.add(mapped);
        }
      }
    }
    if (payoutSet.size > 0) {
      return ALL_ALLOWED_PLATFORMS.filter((p) => payoutSet.has(p));
    }
  }

  // 1. Explicit structured platforms array from Content Rewards Next.js node / API
  if (Array.isArray(params.structuredPlatforms) && params.structuredPlatforms.length > 0) {
    const structured = new Set<AllowedPlatform>();
    for (const item of params.structuredPlatforms) {
      if (typeof item === 'string') {
        const mapped = uiPlatformToAllowedKey(item);
        if (mapped) structured.add(mapped);
      } else if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        const label = obj.name ?? obj.platform ?? obj.slug ?? obj.type ?? obj.id;
        if (typeof label === 'string') {
          const mapped = uiPlatformToAllowedKey(label);
          if (mapped) structured.add(mapped);
        }
      }
    }
    if (structured.size > 0 && structured.size < ALL_ALLOWED_PLATFORMS.length) {
      return ALL_ALLOWED_PLATFORMS.filter((p) => structured.has(p));
    }
  }

  // 2. Explicit platform badge hints scoped to the campaign header
  if (Array.isArray(params.platformBadgeHints) && params.platformBadgeHints.length > 0) {
    const badges = new Set<AllowedPlatform>();
    for (const hint of params.platformBadgeHints) {
      const mapped = uiPlatformToAllowedKey(hint);
      if (mapped) badges.add(mapped);
    }
    if (badges.size > 0 && badges.size < ALL_ALLOWED_PLATFORMS.length) {
      return ALL_ALLOWED_PLATFORMS.filter((p) => badges.has(p));
    }
  }

  // 3. Explicit restriction clauses in rules, summary, and external docs
  const combinedText = decodeHtmlAndEscapes(
    [
      ...(params.rulesTexts || []),
      params.summaryText || '',
      ...(params.docTexts || []),
    ]
      .filter(Boolean)
      .join('\n')
  );

  const positiveConstraints = new Set<AllowedPlatform>();
  const excludedPlatforms = new Set<AllowedPlatform>();

  if (combinedText.trim()) {
    const positivePatterns = [
      /\b(?:allowed|accepted|supported|eligible|target)\s+platforms?\s*[:\-–]\s*([^\n.;]{2,110})/gi,
      /\bplatforms?\s*[:\-–]\s*([^\n.;]{2,110})/gi,
      /\b(?:only\s+(?:post|upload|clip|submit)?\s*(?:on|for|to)|post\s+only\s+on|restricted\s+to|exclusively\s+on)\s+([^\n.;]{2,90})/gi,
      /\b((?:tiktok|youtube(?:\s+shorts)?|yt\s*shorts?|instagram(?:\s+reels)?|ig\s*reels?|reels?)(?:\s*(?:,|&|and|\/|\+)\s*(?:tiktok|youtube(?:\s+shorts)?|yt\s*shorts?|instagram(?:\s+reels)?|ig\s*reels?|reels?))*)\s+only\b/gi,
    ];

    for (const rx of positivePatterns) {
      let match: RegExpExecArray | null;
      while ((match = rx.exec(combinedText)) !== null) {
        const segment = match[1] || match[0];
        for (const p of parsePlatformsFromSnippet(segment)) {
          positiveConstraints.add(p);
        }
      }
    }

    const negativePatterns = [
      /\b(?:no|not\s+allowed\s+on|do\s+not\s+post\s+on|don'?t\s+post\s+on|excluded\s*:?|exclude)\s+(tiktok|youtube(?:\s+shorts)?|yt\s*shorts?|instagram(?:\s+reels)?|ig\s*reels?)\b/gi,
      /\b(tiktok|youtube(?:\s+shorts)?|yt\s*shorts?|instagram(?:\s+reels)?|ig\s*reels?)\s+(?:is\s+|are\s+)?(?:not\s+allowed|prohibited|excluded|banned|not\s+accepted|not\s+eligible)\b/gi,
    ];

    for (const rx of negativePatterns) {
      let match: RegExpExecArray | null;
      while ((match = rx.exec(combinedText)) !== null) {
        const mapped = uiPlatformToAllowedKey(match[1] || '');
        if (mapped) excludedPlatforms.add(mapped);
      }
    }
  }

  if (positiveConstraints.size > 0) {
    const narrowed = ALL_ALLOWED_PLATFORMS.filter(
      (p) => positiveConstraints.has(p) && !excludedPlatforms.has(p)
    );
    if (narrowed.length > 0) return narrowed;
  }

  if (excludedPlatforms.size > 0 && excludedPlatforms.size < ALL_ALLOWED_PLATFORMS.length) {
    const narrowed = ALL_ALLOWED_PLATFORMS.filter((p) => !excludedPlatforms.has(p));
    if (narrowed.length > 0) return narrowed;
  }

  // 4. Gemini platform inference fallback when deterministic rules did not narrow platforms
  if (Array.isArray(params.geminiPlatforms) && params.geminiPlatforms.length > 0) {
    const aiSet = new Set<AllowedPlatform>();
    for (const raw of params.geminiPlatforms) {
      if (typeof raw !== 'string') continue;
      const mapped = uiPlatformToAllowedKey(raw);
      if (mapped) aiSet.add(mapped);
    }
    if (aiSet.size > 0 && aiSet.size < ALL_ALLOWED_PLATFORMS.length) {
      return ALL_ALLOWED_PLATFORMS.filter((p) => aiSet.has(p));
    }
  }

  return [...ALL_ALLOWED_PLATFORMS];
}

export interface DiscoveredCampaignDnaMatch {
  score: number;
  tier: 'High Match' | 'Solid Match' | 'Explore';
  matchedSignals: string[];
}

const DISCOVERY_NICHE_KEYWORDS: Record<string, string[]> = {
  podcasts: ['podcast', 'podcasts', 'interview', 'clip', 'clips', 'talk', 'show', 'joe', 'theo', 'comedy', 'standup'],
  comedy: ['comedy', 'standup', 'funny', 'skit', 'roast', 'prank', 'reaction', 'laugh', 'netflix'],
  gaming: ['gaming', 'game', 'gta', 'fortnite', 'minecraft', 'twitch', 'stream', 'streamer', 'vod', 'esports', 'roblox'],
  ugc: ['ugc', 'app', 'apps', 'saas', 'software', 'product', 'review', 'ai', 'tool', 'mobile'],
  finance: ['finance', 'business', 'money', 'crypto', 'trading', 'startup', 'ecommerce', 'sidehustle', 'invest'],
  entertainment: ['entertainment', 'movie', 'music', 'celebrity', 'drama', 'viral', 'story', 'creator'],
  sports: ['sports', 'nba', 'nfl', 'ufc', 'mma', 'fitness', 'gym', 'workout', 'athlete'],
  lifestyle: ['lifestyle', 'beauty', 'skincare', 'fashion', 'wellness', 'vlog', 'hair', 'glow'],
};

export function scoreDiscoveredCampaignDnaMatch(params: {
  campaign: {
    title: string;
    categoryTag?: string;
    summary?: string;
    allowedPlatforms?: AllowedPlatform[];
    cpmRate?: number;
    budgetLeftPct?: number;
    aiBanned?: boolean;
    mandatoryHashtags?: string[];
  };
  clipperDna?: ClipperDNA | null;
  onboardingProfile?: SliceOnboardingProfile | null;
}): DiscoveredCampaignDnaMatch {
  const { campaign, clipperDna, onboardingProfile } = params;
  const pillars = (clipperDna?.primaryPillars || []).filter(Boolean);
  const recommendedTypes = (clipperDna?.recommendedCampaignTypes || []).filter(Boolean);
  const onboardingNiches = (onboardingProfile?.niches || []).filter(Boolean);
  const primaryPlatform = onboardingProfile?.primaryPlatform;

  const userProfileText = [
    ...pillars,
    ...recommendedTypes,
    ...onboardingNiches,
    clipperDna?.editingTone || '',
    clipperDna?.hookStyle || '',
    clipperDna?.audienceSummary || '',
  ]
    .join(' ')
    .toLowerCase();

  const campaignText = [
    campaign.title || '',
    campaign.categoryTag || '',
    campaign.summary || '',
    ...(campaign.mandatoryHashtags || []),
  ]
    .join(' ')
    .toLowerCase();

  const userTokens = Array.from(new Set(tokenizeFitText(userProfileText)));
  const campaignTokenSet = new Set(tokenizeFitText(campaignText));
  const matchedSignals: string[] = [];

  for (const tok of userTokens) {
    if (campaignTokenSet.has(tok) || campaignText.includes(tok)) {
      if (!matchedSignals.includes(tok)) matchedSignals.push(tok);
    }
  }

  for (const [cluster, keywords] of Object.entries(DISCOVERY_NICHE_KEYWORDS)) {
    const inUser = keywords.some((kw) => userProfileText.includes(kw));
    const inCamp = keywords.some((kw) => campaignText.includes(kw));
    if (inUser && inCamp && !matchedSignals.includes(cluster)) {
      matchedSignals.push(cluster);
    }
  }

  let score = 58;
  score += Math.min(22, matchedSignals.length * 7);

  const allowed = normalizeAllowedPlatforms(campaign.allowedPlatforms);
  if (primaryPlatform) {
    if (allowed.includes(primaryPlatform)) {
      score += 8;
    } else {
      score -= 14;
    }
  }

  if (typeof campaign.cpmRate === 'number' && campaign.cpmRate >= 2) {
    score += 4;
  } else if (typeof campaign.cpmRate === 'number' && campaign.cpmRate >= 1.25) {
    score += 2;
  }

  if (typeof campaign.budgetLeftPct === 'number' && campaign.budgetLeftPct >= 50) {
    score += 3;
  }

  const prefersOriginal =
    userProfileText.includes('podcast') ||
    userProfileText.includes('standup') ||
    userProfileText.includes('reaction') ||
    userProfileText.includes('authentic');
  if (campaign.aiBanned && prefersOriginal) {
    score += 3;
  }

  if (onboardingProfile?.editorTool === 'ai' && campaign.aiBanned) {
    score -= 6;
  }

  const clamped = Math.max(38, Math.min(98, Math.round(score)));
  const tier: DiscoveredCampaignDnaMatch['tier'] =
    clamped >= 78 ? 'High Match' : clamped >= 62 ? 'Solid Match' : 'Explore';

  return {
    score: clamped,
    tier,
    matchedSignals: matchedSignals.slice(0, 4),
  };
}

export function sanitizeHtmlText(input: unknown): string {
  if (typeof input !== 'string') return '';
  let clean = input.replace(/\0/g, '');
  let prev = '';
  let iterations = 0;
  while (clean !== prev && iterations < 5) {
    prev = clean;
    clean = clean
      .replace(/<(script|style|iframe|object|embed|svg|math|form|meta|link|base)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/<(script|style|iframe|object|embed|svg|math|form|meta|link|base|img|input|video|audio)\b[^>]*\/?>/gi, '')
      .replace(/<[^>]*>?/gm, '')
      .replace(/(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/gi, '')
      .replace(/\bon[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*)/gi, '');
    iterations += 1;
  }
  return clean.replace(/\s+/g, ' ').trim();
}

export function extractHandleFromUrl(url: string): string | null {
  if (typeof url !== 'string') return null;
  const cleanUrl = url.trim();
  const tiktokMatch = cleanUrl.match(/tiktok\.com\/@([a-zA-Z0-9_.-]+)/i);
  if (tiktokMatch?.[1]) return tiktokMatch[1].toLowerCase();

  const ytMatch = cleanUrl.match(/youtube\.com\/@([a-zA-Z0-9_.-]+)/i);
  if (ytMatch?.[1]) return ytMatch[1].toLowerCase();

  const igMatch = cleanUrl.match(/instagram\.com\/([a-zA-Z0-9_.-]+)/i);
  if (igMatch?.[1]) {
    const candidate = igMatch[1].toLowerCase();
    if (!['p', 'reel', 'reels', 'stories', 'explore', 'direct', 'tv', 'share'].includes(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function normalizeSocialHandle(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase().replace(/^@+/, '');
}

export function getUserLinkedHandles(user: {
  handle?: string;
  accountVault?: string[];
  connectedYouTubeChannels?: Array<{ handle?: string; channelId?: string }>;
  channelKits?: Array<{ handle?: string }>;
  socialThemePages?: Array<{ handle?: string }>;
}): Set<string> {
  const known = new Set<string>();
  const add = (val: unknown) => {
    const norm = normalizeSocialHandle(val);
    if (norm) known.add(norm);
  };

  add(user.handle);
  if (Array.isArray(user.accountVault)) {
    for (const h of user.accountVault) add(h);
  }
  if (Array.isArray(user.connectedYouTubeChannels)) {
    for (const ch of user.connectedYouTubeChannels) {
      add(ch.handle);
      add(ch.channelId);
    }
  }
  if (Array.isArray(user.channelKits)) {
    for (const kit of user.channelKits) add(kit.handle);
  }
  if (Array.isArray(user.socialThemePages)) {
    for (const page of user.socialThemePages) add(page.handle);
  }
  return known;
}

export function userHasLinkedHandle(
  user: {
    handle?: string;
    accountVault?: string[];
    connectedYouTubeChannels?: Array<{ handle?: string; channelId?: string }>;
    channelKits?: Array<{ handle?: string }>;
    socialThemePages?: Array<{ handle?: string }>;
  },
  handle: string,
  channelId?: string
): boolean {
  const known = getUserLinkedHandles(user);
  if (known.size === 0) {
    return false;
  }
  const cleanTarget = normalizeSocialHandle(handle);
  const cleanChannelId = normalizeSocialHandle(channelId);
  if (cleanTarget && known.has(cleanTarget)) {
    return true;
  }
  if (cleanChannelId && known.has(cleanChannelId)) {
    return true;
  }
  return false;
}


