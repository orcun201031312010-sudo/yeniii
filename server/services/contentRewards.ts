import crypto from 'node:crypto';
import type {
  AllowedPlatform,
  BotSessionEntry,
  CampaignRules,
  CampaignSearchStrategy,
  CookieHealthCheckResult,
  DiscoveredCatalogCampaign,
  ProvidedMaterial,
  RadarCampaign,
  SystemConfig,
} from '../../shared/types';
import {
  calculateCampaignOpportunityScore,
  decodeHtmlAndEscapes,
  canonicalizeVideoUrl,
  extractAllowedPlatforms,
  extractCampaignEconomicsFromHtml,
  extractMaterialsFromHtml,
  extractRulesDeterministically,
  inspectCrJwtExpiry,
  isDirectSocialVideoUrl,
  isDomainLikeHandle,
  mergeRules,
  normalizeCampaignSlug,
  normalizeContentRewardsUrl,
  parseCampaignStartDate,
  parseCompactMetricNumber,
  parseCookieInput,
  sanitizeHashtagList,
} from '../../shared/engine';
import { getDbSnapshot, mutateDb } from '../db';
import { analyzeCampaignWithGemini } from '../gemini';
import { decryptSecret, encryptSecret } from '../vault';

const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';

const VERIFIED_JOIN_ACTION_FALLBACK = '40c3d843858746150a167bb951402cda92f99de015';
export const BOT_AUTH_OR_GATED_ERROR =
  'Session cookie is missing or expired and blocks campaign access — update CONTENTREWARDS_COOKIE in Settings.';

interface RuntimeCookieEntry {
  cookieHeader: string;
  summary: string;
  knownFingerprints: Set<string>;
  updatedAt: string;
}

const runtimeCookieBySource = new Map<string, RuntimeCookieEntry>();

export function clearRuntimeContentRewardsCookieCache(sourceId?: string): void {
  if (sourceId) {
    runtimeCookieBySource.delete(sourceId);
  } else {
    runtimeCookieBySource.clear();
  }
}

function computeCookieFingerprint(raw: string): string {
  return crypto.createHash('sha256').update(raw.trim(), 'utf8').digest('hex');
}

function hasContentRewardsRefreshSessionCookie(
  cookieSource: Map<string, string> | Record<string, string>
): boolean {
  const getVal = (key: string): string | undefined =>
    cookieSource instanceof Map ? cookieSource.get(key) : cookieSource[key];
  return Boolean(
    getVal('__Host-cr-session') ||
      getVal('__Secure-cr-session') ||
      getVal('cr-session')
  );
}

export function parseCookieStringToMap(rawInput: string): Map<string, string> {
  const map = new Map<string, string>();
  const trimmed = rawInput.trim();
  if (!trimmed) return map;

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return map;
    }
    const list = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of list) {
      if (item && typeof item === 'object') {
        const record = item as Record<string, unknown>;
        const name = typeof record.name === 'string' ? record.name.trim() : '';
        const value = typeof record.value === 'string' ? record.value : '';
        if (name && value !== '') {
          map.set(name, value);
        }
      }
    }
    return map;
  }

  const cleanHeader = trimmed.replace(/^cookie:\s*/i, '');
  for (const part of cleanHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const name = part.slice(0, idx).trim();
      const value = part.slice(idx + 1).trim();
      if (name && value !== '') {
        map.set(name, value);
      }
    }
  }
  return map;
}

function serializeCookieMap(cookieMap: Map<string, string>): {
  cookieHeader: string;
  summary: string;
  count: number;
  cookieRecord: Record<string, string>;
} {
  const entries = Array.from(cookieMap.entries()).filter(
    ([k, v]) => Boolean(k.trim()) && v !== ''
  );
  const cookieHeader = entries.map(([k, v]) => `${k}=${v}`).join('; ');
  const cookieRecord = Object.fromEntries(entries);
  const prioritized = entries
    .map(([k]) => k)
    .sort((a, b) => {
      const score = (k: string) =>
        k.startsWith('__Host-') ? 0 : k.startsWith('__Secure-') ? 1 : 2;
      return score(a) - score(b);
    });
  const previewNames = prioritized.slice(0, 4).join(', ');
  const suffix =
    prioritized.length > 4 ? ` (+${prioritized.length - 4} more)` : '';
  return {
    cookieHeader,
    summary: `${previewNames}${suffix}`,
    count: entries.length,
    cookieRecord,
  };
}

export function normalizeCookieHeaderValue(rawInput?: string): string | undefined {
  if (!rawInput || !rawInput.trim()) return undefined;
  const map = parseCookieStringToMap(rawInput);
  if (map.size === 0) return undefined;
  return serializeCookieMap(map).cookieHeader || undefined;
}

export function extractSetCookieHeaders(headers: Headers): string[] {
  const splitCookieLine = (line: string): string[] =>
    line
      .split(/,(?=\s*[^;=,\s]+=)/)
      .map((s) => s.trim())
      .filter(Boolean);

  if (typeof headers.getSetCookie === 'function') {
    const list = headers
      .getSetCookie()
      .filter((s) => Boolean(s && s.trim()))
      .flatMap(splitCookieLine);
    if (list.length > 0) return list;
  }
  const combined = headers.get('set-cookie');
  if (!combined || !combined.trim()) return [];
  return splitCookieLine(combined);
}

export function mergeSetCookieIntoHeader(
  existingRawCookie: string,
  setCookieHeaders: string[]
): {
  cookieHeader: string;
  summary: string;
  changed: boolean;
  updatedNames: string[];
} {
  const cookieMap = parseCookieStringToMap(existingRawCookie);
  const updatedNames: string[] = [];
  let changed = false;

  for (const sc of setCookieHeaders) {
    const firstSegment = sc.split(';')[0] || '';
    const eqIdx = firstSegment.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = firstSegment.slice(0, eqIdx).trim();
    const value = firstSegment.slice(eqIdx + 1).trim();
    if (!name) continue;

    const isExplicitClear =
      value === '' ||
      /;\s*Max-Age\s*=\s*0\b/i.test(sc) ||
      /;\s*Expires\s*=\s*Thu,\s*01\s+Jan\s+1970\b/i.test(sc);

    if (isExplicitClear) {
      if (cookieMap.has(name)) {
        cookieMap.delete(name);
        changed = true;
        updatedNames.push(name);
      }
      continue;
    }

    if (cookieMap.get(name) !== value) {
      cookieMap.set(name, value);
      changed = true;
      updatedNames.push(name);
    }
  }

  const serialized = serializeCookieMap(cookieMap);
  return {
    cookieHeader: serialized.cookieHeader,
    summary: serialized.summary,
    changed,
    updatedNames: Array.from(new Set(updatedNames)),
  };
}

async function persistRotatedCookieState(params: {
  botId: string;
  cookieHeader: string;
  summary: string;
  sourceFingerprints: string[];
  userId?: string;
}): Promise<{ cookiesEncrypted: string; cookieSummary: string }> {
  const nowIso = new Date().toISOString();
  const encrypted = encryptSecret(params.cookieHeader);
  const newFingerprint = computeCookieFingerprint(params.cookieHeader);

  const existingCache = runtimeCookieBySource.get(params.botId);
  const knownFingerprints = new Set<string>(
    existingCache ? Array.from(existingCache.knownFingerprints) : []
  );
  for (const fp of params.sourceFingerprints) {
    if (fp) knownFingerprints.add(fp);
  }
  knownFingerprints.add(newFingerprint);

  runtimeCookieBySource.set(params.botId, {
    cookieHeader: params.cookieHeader,
    summary: params.summary,
    knownFingerprints,
    updatedAt: nowIso,
  });

  try {
    await mutateDb((db) => {
      if (params.botId === 'personal_user_cookie') {
        if (params.userId) {
          const user = db.users.find((u) => u.id === params.userId);
          if (user) {
            user.personalCrCookiesEncrypted = encrypted;
            user.personalCrCookieSummary = params.summary;
            user.personalCrStatus = 'connected';
          }
        }
        return;
      }

      if (params.botId === 'env_contentrewards_cookie') {
        db.systemConfig.envRotatedCookiesEncrypted = encrypted;
        db.systemConfig.envRotatedCookieSummary = params.summary;
        db.systemConfig.envRotatedSourceHash =
          params.sourceFingerprints[0] || newFingerprint;
        db.systemConfig.envRotatedAt = nowIso;
        if (!Array.isArray(db.systemConfig.botPool) || db.systemConfig.botPool.length === 0) {
          db.systemConfig.botStatus = 'active';
          db.systemConfig.botCookieSummary = params.summary;
        }
        return;
      }

      if (!Array.isArray(db.systemConfig.botPool)) {
        db.systemConfig.botPool = [];
      }
      const target = db.systemConfig.botPool.find((b) => b.id === params.botId);
      if (target) {
        target.cookiesEncrypted = encrypted;
        target.cookieSummary = params.summary;
        target.status = 'active';
        target.lastCheckedAt = nowIso;
        delete target.lastError;
      }

      const primary =
        db.systemConfig.botPool.find((b) => b.id === 'admin_cookie_override' && b.status === 'active') ||
        db.systemConfig.botPool.find((b) => b.status === 'active');

      if (
        params.botId === 'bot_legacy_1' ||
        params.botId === 'admin_cookie_override' ||
        (primary && primary.id === params.botId)
      ) {
        db.systemConfig.botCookiesEncrypted = encrypted;
        db.systemConfig.botCookieSummary = params.summary;
        db.systemConfig.botStatus = 'active';
        db.systemConfig.botStatusMessage = 'Session token automatically rotated via Set-Cookie.';
      }
    });
  } catch {
    // Runtime memory cache remains updated even if persistence fails in an isolated test
  }

  return { cookiesEncrypted: encrypted, cookieSummary: params.summary };
}

async function applyResponseCookieRotation(params: {
  botId: string;
  currentCookieHeader: string;
  sourceFingerprints: string[];
  headers: Headers;
  isAuthFailureOrRedirect: boolean;
  userId?: string;
}): Promise<{
  cookieHeader: string;
  summary: string;
  rotated: boolean;
  updatedCookiesEncrypted?: string;
  updatedCookieSummary?: string;
}> {
  if (params.isAuthFailureOrRedirect) {
    const serialized = serializeCookieMap(parseCookieStringToMap(params.currentCookieHeader));
    return {
      cookieHeader: serialized.cookieHeader || params.currentCookieHeader,
      summary: serialized.summary,
      rotated: false,
    };
  }

  const setCookies = extractSetCookieHeaders(params.headers);
  if (setCookies.length === 0) {
    const serialized = serializeCookieMap(parseCookieStringToMap(params.currentCookieHeader));
    return {
      cookieHeader: serialized.cookieHeader || params.currentCookieHeader,
      summary: serialized.summary,
      rotated: false,
    };
  }

  const merged = mergeSetCookieIntoHeader(params.currentCookieHeader, setCookies);
  if (!merged.changed || !merged.cookieHeader) {
    return {
      cookieHeader: merged.cookieHeader || params.currentCookieHeader,
      summary: merged.summary,
      rotated: false,
    };
  }

  const persisted = await persistRotatedCookieState({
    botId: params.botId,
    cookieHeader: merged.cookieHeader,
    summary: merged.summary,
    sourceFingerprints: params.sourceFingerprints,
    userId: params.userId,
  });

  return {
    cookieHeader: merged.cookieHeader,
    summary: merged.summary,
    rotated: true,
    updatedCookiesEncrypted: persisted.cookiesEncrypted,
    updatedCookieSummary: persisted.cookieSummary,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function extractBearerTokenFromCookieHeader(
  cookieHeader?: string
): string | undefined {
  if (!cookieHeader) return undefined;
  const map = parseCookieStringToMap(cookieHeader);
  const token =
    map.get('__Host-cr-access-token') ||
    map.get('cr-access-token') ||
    map.get('__Secure-cr-access-token');
  return token && token.trim() ? token.trim() : undefined;
}

export function buildDesktopHeaders(
  cookieHeader?: string,
  extra: Record<string, string> = {}
): Record<string, string> {
  const normalizedCookie = cookieHeader
    ? normalizeCookieHeaderValue(cookieHeader) || cookieHeader
    : undefined;
  const bearerToken = extractBearerTokenFromCookieHeader(normalizedCookie);
  return {
    'User-Agent': CHROME_UA,
    Accept: 'text/html,application/xhtml+xml,application/json,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    Referer: 'https://contentrewards.com/',
    Origin: 'https://contentrewards.com',
    ...(normalizedCookie ? { Cookie: normalizedCookie } : {}),
    ...(bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {}),
    ...extra,
  };
}

function buildNextRouterStateTree(campaignId: string): string {
  const tree = [
    '',
    {
      children: [
        '(dashboard)',
        {
          children: [
            '(standalone)',
            {
              children: [
                'campaigns',
                {
                  children: [
                    ['campaignId', campaignId, 'd', null],
                    { children: ['__PAGE__', {}, null, null, 4096] },
                    null,
                    null,
                    4100,
                  ],
                },
                null,
                null,
                4104,
              ],
            },
            null,
            null,
            4104,
          ],
        },
        null,
        null,
        4104,
      ],
    },
    null,
    null,
    4120,
  ];
  return encodeURIComponent(JSON.stringify(tree));
}

export async function verifyContentRewardsSession(rawCookieInput: string): Promise<{
  status: 'active' | 'expired' | 'rejected';
  summary: string;
  cookieHeader: string;
  message: string;
}> {
  const parsed = parseCookieInput(rawCookieInput);
  const jwtCheck = inspectCrJwtExpiry(parsed.cookieMap);
  const hasRefreshSession = hasContentRewardsRefreshSessionCookie(parsed.cookieMap);
  if (jwtCheck.status === 'expired' && !hasRefreshSession) {
    return {
      status: 'expired',
      summary: parsed.summary,
      cookieHeader: parsed.cookieHeader,
      message:
        jwtCheck.message ||
        'Access token expired — refresh contentrewards.com in your browser and re-export JSON cookies.',
    };
  }

  try {
    const resp = await fetch('https://contentrewards.com/c/campaigns', {
      method: 'GET',
      headers: buildDesktopHeaders(parsed.cookieHeader),
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
    });

    if (resp.status === 401 || resp.status === 403) {
      return {
        status: 'rejected',
        summary: parsed.summary,
        cookieHeader: parsed.cookieHeader,
        message: `Session rejected by contentrewards.com (HTTP ${resp.status}). Re-export fresh cookies.`,
      };
    }

    if (resp.status === 302 || resp.status === 307 || resp.status === 308) {
      const loc = (resp.headers.get('location') || '').toLowerCase();
      if (loc.includes('/login') || loc.includes('/auth')) {
        return {
          status: 'rejected',
          summary: parsed.summary,
          cookieHeader: parsed.cookieHeader,
          message: 'Session redirected to /login — cookies are not signed in.',
        };
      }
    }

    let finalCookieHeader = parsed.cookieHeader;
    let finalSummary = parsed.summary;
    let finalCount = parsed.count;
    const setCookies = extractSetCookieHeaders(resp.headers);
    if (setCookies.length > 0) {
      const merged = mergeSetCookieIntoHeader(finalCookieHeader, setCookies);
      if (merged.changed && merged.cookieHeader) {
        finalCookieHeader = merged.cookieHeader;
        finalSummary = merged.summary;
        finalCount = parseCookieStringToMap(finalCookieHeader).size;
      }
    }

    return {
      status: 'active',
      summary: finalSummary,
      cookieHeader: finalCookieHeader,
      message: `Verified ${finalCount} cookies (__Host-cr tokens preserved).`,
    };
  } catch {
    if (jwtCheck.status === 'expired') {
      return {
        status: 'expired',
        summary: parsed.summary,
        cookieHeader: parsed.cookieHeader,
        message:
          jwtCheck.message ||
          'Access token expired — live refresh deferred while offline.',
      };
    }
    return {
      status: 'active',
      summary: parsed.summary,
      cookieHeader: parsed.cookieHeader,
      message: `Saved ${parsed.count} cookies (JWT valid; live check deferred).`,
    };
  }
}

export async function checkBotSessionHealth(
  entry: BotSessionEntry
): Promise<{
  status: BotSessionEntry['status'];
  lastError?: string;
  lastCheckedAt: string;
  updatedCookiesEncrypted?: string;
  updatedCookieSummary?: string;
}> {
  const now = new Date().toISOString();
  const decrypted = decryptSecret(entry.cookiesEncrypted);
  if (!decrypted) {
    return {
      status: 'expired',
      lastError: 'Unable to decrypt bot cookies — re-upload cookies.',
      lastCheckedAt: now,
    };
  }

  const baseFingerprint = computeCookieFingerprint(decrypted);
  const cached = runtimeCookieBySource.get(entry.id);
  const effectiveRaw =
    cached && cached.knownFingerprints.has(baseFingerprint)
      ? cached.cookieHeader
      : decrypted;

  const cookieMap = parseCookieStringToMap(effectiveRaw);
  if (cookieMap.size === 0) {
    return {
      status: 'expired',
      lastError: 'No valid cookies found in bot session.',
      lastCheckedAt: now,
    };
  }
  const serialized = serializeCookieMap(cookieMap);
  const jwt = inspectCrJwtExpiry(serialized.cookieRecord);
  const hasRefreshSession = hasContentRewardsRefreshSessionCookie(cookieMap);
  if (jwt.status === 'expired' && !hasRefreshSession) {
    return {
      status: 'expired',
      lastError: jwt.message || 'Access token JWT expired.',
      lastCheckedAt: now,
    };
  }

  try {
    const resp = await fetch('https://contentrewards.com/c/campaigns', {
      method: 'GET',
      headers: buildDesktopHeaders(serialized.cookieHeader),
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    });

    if (resp.status === 429) {
      return {
        status: 'rate_limited',
        lastError: 'HTTP 429 rate-limited on contentrewards.com',
        lastCheckedAt: now,
      };
    }
    if (resp.status === 401 || resp.status === 403) {
      return {
        status: 'expired',
        lastError: `HTTP ${resp.status} rejected by contentrewards.com`,
        lastCheckedAt: now,
      };
    }
    if (resp.status === 302 || resp.status === 307 || resp.status === 308) {
      const loc = (resp.headers.get('location') || '').toLowerCase();
      if (loc.includes('/login') || loc.includes('/auth')) {
        return {
          status: 'expired',
          lastError: 'Redirected to /login',
          lastCheckedAt: now,
        };
      }
    }

    const rotation = await applyResponseCookieRotation({
      botId: entry.id,
      currentCookieHeader: serialized.cookieHeader,
      sourceFingerprints: [baseFingerprint],
      headers: resp.headers,
      isAuthFailureOrRedirect: false,
    });

    return {
      status: 'active',
      lastCheckedAt: now,
      ...(rotation.rotated
        ? {
            updatedCookiesEncrypted: rotation.updatedCookiesEncrypted,
            updatedCookieSummary: rotation.updatedCookieSummary,
          }
        : {}),
    };
  } catch {
    return {
      status:
        jwt.status === 'expired' || entry.status === 'expired'
          ? 'expired'
          : 'active',
      lastError: 'Network check deferred (offline/sandbox)',
      lastCheckedAt: now,
    };
  }
}

export function stripHtmlToText(html: string): string {
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/(?:li|p|div|h1|h2|h3|h4|h5|h6|tr|section|article|blockquote|br)\b[^>]*>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlAndEscapes(cleaned)
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

const GENERIC_SITE_SHELL_PATTERNS: RegExp[] = [
  /\bcliplaunch\b/i,
  /campaign\s+on\s+tiktok\s*,\s*instagram\s*,\s*youtube/i,
  /\bon\s+tiktok\s*,\s*instagram\s*,\s*(?:and\s+)?youtube\b/i,
  /\bcontentrewards\.com\b/i,
  /\bjoin\s+top\s+clippers\b/i,
  /\bearn\s+money\s+clipping\b/i,
  /\bclip\s+and\s+earn\s+rewards\b/i,
  /\bdiscover\s+and\s+join\s+content\s+rewards\b/i,
  /\baudit(?:ed)?\s+contentrewards\.com\s+campaign\b/i,
  /\bsign\s+in\s+to\s+(?:view|continue|content\s*rewards)\b/i,
  /\blog\s+in\s+to\s+(?:view|continue|content\s*rewards)\b/i,
];

export function isGenericSiteShellCopy(
  text: string,
  crCampaignId: string,
  h1Title?: string
): boolean {
  const trimmed = decodeHtmlAndEscapes(text || '').replace(/\s+/g, ' ').trim();
  if (!trimmed) return true;
  const slugLower = normalizeCampaignSlug(crCampaignId);
  const titleLower = (h1Title || '').toLowerCase();

  if (trimmed.toLowerCase().includes('cliplaunch')) {
    const campaignIsClipLaunch =
      slugLower.includes('cliplaunch') || titleLower.includes('cliplaunch');
    if (!campaignIsClipLaunch) return true;
  }

  return GENERIC_SITE_SHELL_PATTERNS.some((re) => {
    if (re.source.includes('cliplaunch')) return false;
    return re.test(trimmed);
  });
}

function isLoginOrAuthUrl(urlStr?: string | null): boolean {
  if (!urlStr) return false;
  let pathTarget = urlStr.toLowerCase();
  try {
    if (/^https?:\/\//i.test(urlStr)) {
      pathTarget = new URL(urlStr).pathname.toLowerCase();
    }
  } catch {
    // Fallback to raw lowercased string
  }
  return (
    pathTarget.includes('/login') ||
    pathTarget.includes('/sign-in') ||
    pathTarget.includes('/signin') ||
    pathTarget.includes('/auth/') ||
    pathTarget.endsWith('/auth')
  );
}

function hasNextJsHydrationOrRscMarkers(html: string): boolean {
  if (!html) return false;
  return (
    /<script[^>]+id=["']__NEXT_DATA__["']/i.test(html) ||
    /self\.__next_f\.push\s*\(/i.test(html) ||
    /\/_next\/static\//i.test(html) ||
    /<div[^>]+id=["'](?:__next|root|app)["']/i.test(html)
  );
}

function isLoginGateHtml(html: string): boolean {
  const text = stripHtmlToText(html).replace(/\s+/g, ' ').toLowerCase();
  const hasNextMarkers = hasNextJsHydrationOrRscMarkers(html);
  const rscChunks = extractRscFlightChunks(html);

  // Client-rendered Next.js pages often have an empty static body while data lives in scripts/APIs
  if (!text) {
    return !hasNextMarkers && rscChunks.length === 0;
  }

  const combinedPayload = `${text}\n${rscChunks.join('\n')}`;
  if (
    /\b(sign\s+in\s+to\s+(?:continue|view|content\s*rewards)|log\s+in\s+to\s+(?:continue|view|content\s*rewards)|welcome\s+back,\s+sign\s+in|continue\s+with\s+google)\b/i.test(
      text
    ) &&
    !/\b(rules|requirements|hashtags?|prohibited|max\s*payout|cpm|noteikumi|prasības|prasibas|aizliegts|atļauts|reglas|requisitos|prohibido|richtlinien|règles|1k|views)\b/i.test(
      combinedPayload
    )
  ) {
    return true;
  }
  return false;
}

export function extractRscFlightChunks(html: string): string[] {
  const chunks: string[] = [];
  const seen = new Set<string>();
  const addChunk = (raw: string | undefined) => {
    const val = raw?.trim();
    if (!val) return;
    const decoded = decodeHtmlAndEscapes(val);
    if (!seen.has(decoded)) {
      seen.add(decoded);
      chunks.push(decoded);
    }
  };

  // 1. <script id="__NEXT_DATA__" ...>...</script> (any attribute order)
  const nextDataRegex =
    /<script\b[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/gi;
  let nextDataMatch: RegExpExecArray | null;
  while ((nextDataMatch = nextDataRegex.exec(html)) !== null) {
    addChunk(nextDataMatch[1]);
  }

  // 2. Embedded JSON script tags (<script type="application/json">...)
  const jsonScriptRegex =
    /<script\b[^>]*type=["']application\/(?:ld\+)?json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let jsonMatch: RegExpExecArray | null;
  while ((jsonMatch = jsonScriptRegex.exec(html)) !== null) {
    addChunk(jsonMatch[1]);
  }

  // 3. Next.js App Router RSC flight chunks: self.__next_f.push([1,"..."]) or single-quoted / object
  const pushDoubleRegex =
    /self\.__next_f\.push\(\[\s*\d+\s*,\s*("(?:\\.|[^"\\])*")\s*\]\)/g;
  let match: RegExpExecArray | null;
  while ((match = pushDoubleRegex.exec(html)) !== null) {
    try {
      const parsedStr = JSON.parse(match[1]) as string;
      if (typeof parsedStr === 'string') {
        addChunk(parsedStr);
      }
    } catch {
      addChunk(match[1]);
    }
  }

  const pushObjRegex =
    /self\.__next_f\.push\(\[\s*\d+\s*,\s*(\{[\s\S]*?\})\s*\]\)/g;
  let objMatch: RegExpExecArray | null;
  while ((objMatch = pushObjRegex.exec(html)) !== null) {
    addChunk(objMatch[1]);
  }

  return chunks;
}

function extractBalancedJsonSnippets(text: string): Record<string, unknown>[] {
  const objects: Record<string, unknown>[] = [];
  const trimmed = text.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const direct = JSON.parse(trimmed) as unknown;
      if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
        objects.push(direct as Record<string, unknown>);
        return objects;
      }
    } catch {
      // Fall through to incremental balanced scan
    }
  }

  // Extract JSON objects embedded in RSC flight lines (e.g. "3:{...}" or raw "{...}")
  let i = 0;
  while (i < text.length && objects.length < 400) {
    const start = text.indexOf('{', i);
    if (start < 0) break;

    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;

    for (let j = start; j < text.length && j - start < 250_000; j++) {
      const ch = text[j];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          end = j;
          break;
        }
      }
    }

    if (end > start) {
      const slice = text.slice(start, end + 1);
      try {
        const parsed = JSON.parse(slice) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          objects.push(parsed as Record<string, unknown>);
        }
      } catch {
        // Ignore partial / non-JSON braces inside JSX/RSC tokens
      }
      i = end + 1;
    } else {
      i = start + 1;
    }
  }
  return objects;
}

interface NextJsExtractedEconomics {
  cpmRate?: number;
  maxPayoutPerClip?: number;
  budgetRemaining?: number;
  budgetRemainingPercent?: number;
  totalBudget?: number;
  spentBudget?: number;
  campaignTotalViews?: number;
  impliedTopClipViews?: number;
}

interface IsolatedCampaignPayload {
  title?: string;
  summary?: string;
  rulesText?: string;
  hashtags: string[];
  extractedUrls: string[];
  payoutCardPlatforms?: string[];
  structuredPlatforms?: unknown[];
  platformBadgeHints?: string[];
  nextjsPayloadText?: string;
  nextjsEconomics?: NextJsExtractedEconomics;
  nextBuildId?: string;
  isolatedHtml: string;
  matchedTargetNode: boolean;
  matchedNodeObj?: Record<string, unknown>;
  parsedJsonObjects?: Record<string, unknown>[];
  startDate?: string;
  startDateIsApprox: boolean;
  endDate?: string;
}

function parseJsonNumberField(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const cleaned = val.replace(/[$,\s]/g, '');
    if (!cleaned) return undefined;
    const num = Number(cleaned);
    if (Number.isFinite(num)) return num;
  }
  return undefined;
}

function parseIsoDateField(val: unknown): string | undefined {
  if (typeof val !== 'string' || !val.trim()) return undefined;
  const isoMatch = val.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (isoMatch?.[1]) return isoMatch[1];
  const parsed = Date.parse(val);
  if (Number.isFinite(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return undefined;
}

function collectUrlsFromUnknown(root: unknown, depth = 0, out = new Set<string>()): string[] {
  if (root == null || depth > 10 || out.size >= 80) return Array.from(out);
  if (typeof root === 'string') {
    const matches = root.match(/https?:\/\/[^\s"'<>\\)]+/gi) || [];
    for (const m of matches) {
      out.add(m.replace(/[.,;]+$/, ''));
    }
    return Array.from(out);
  }
  if (Array.isArray(root)) {
    for (const item of root) {
      collectUrlsFromUnknown(item, depth + 1, out);
    }
    return Array.from(out);
  }
  if (typeof root === 'object') {
    for (const val of Object.values(root as Record<string, unknown>)) {
      collectUrlsFromUnknown(val, depth + 1, out);
    }
  }
  return Array.from(out);
}

function flattenRuleValue(val: unknown, depth = 0): string[] {
  if (val == null || depth > 5) return [];
  if (typeof val === 'string') {
    const cleaned = decodeHtmlAndEscapes(val.replace(/<[^>]+>/g, '\n')).trim();
    return cleaned ? [cleaned] : [];
  }
  if (Array.isArray(val)) {
    return val.flatMap((item) => flattenRuleValue(item, depth + 1));
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    const parts: string[] = [];
    for (const key of ['title', 'label', 'heading', 'text', 'rule', 'description', 'content', 'value', 'prohibited', 'requirements', 'items', 'bullets']) {
      if (obj[key] !== undefined) {
        parts.push(...flattenRuleValue(obj[key], depth + 1));
      }
    }
    if (parts.length > 0) return parts;
    return Object.values(obj).flatMap((v) => flattenRuleValue(v, depth + 1));
  }
  return [];
}

function findMatchingCampaignNode(
  root: unknown,
  targetSlug: string,
  depth = 0
): Record<string, unknown> | null {
  if (!root || typeof root !== 'object' || depth > 14) return null;
  if (Array.isArray(root)) {
    for (const item of root) {
      const hit = findMatchingCampaignNode(item, targetSlug, depth + 1);
      if (hit) return hit;
    }
    return null;
  }

  const obj = root as Record<string, unknown>;
  const idCandidates = [obj.slug, obj.id, obj.campaignId, obj.crCampaignId, obj.url]
    .filter((v): v is string => typeof v === 'string')
    .map((v) => {
      const tail = v.includes('/campaigns/') ? v.split('/campaigns/').pop() || '' : v;
      return normalizeCampaignSlug(tail.split('?')[0]);
    });

  const isTargetMatch = idCandidates.some((c) => c === targetSlug);
  const hasCampaignShape =
    typeof obj.title === 'string' ||
    typeof obj.name === 'string' ||
    typeof obj.campaignTitle === 'string' ||
    typeof obj.description === 'string' ||
    typeof obj.brief === 'string' ||
    typeof obj.rules === 'string' ||
    Array.isArray(obj.rules) ||
    (obj.rules !== null && typeof obj.rules === 'object');

  if (isTargetMatch && hasCampaignShape) {
    return obj;
  }

  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      const hit = findMatchingCampaignNode(val, targetSlug, depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

function findFallbackCampaignShapeNode(
  root: unknown,
  crCampaignId: string,
  depth = 0
): Record<string, unknown> | null {
  if (!root || typeof root !== 'object' || depth > 10) return null;
  if (Array.isArray(root)) {
    for (const item of root) {
      const hit = findFallbackCampaignShapeNode(item, crCampaignId, depth + 1);
      if (hit) return hit;
    }
    return null;
  }

  const obj = root as Record<string, unknown>;
  const titleCandidate = obj.title ?? obj.name ?? obj.campaignTitle;
  const hasTitle =
    typeof titleCandidate === 'string' &&
    titleCandidate.trim().length >= 3 &&
    !isGenericSiteShellCopy(titleCandidate, crCampaignId, titleCandidate);
  const hasBriefFields =
    obj.rules !== undefined ||
    obj.requirements !== undefined ||
    obj.instructions !== undefined ||
    obj.guidelines !== undefined ||
    obj.cpm !== undefined ||
    obj.cpmRate !== undefined ||
    obj.budgetRemaining !== undefined ||
    obj.remainingBudget !== undefined ||
    obj.mandatoryHashtags !== undefined;

  if (hasTitle && hasBriefFields) {
    return obj;
  }

  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      const hit = findFallbackCampaignShapeNode(val, crCampaignId, depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

function extractTaggedContainers(html: string, openTagRegex: RegExp): string[] {
  const fragments: string[] = [];
  let match: RegExpExecArray | null;
  const rx = new RegExp(openTagRegex.source, openTagRegex.flags.includes('g') ? openTagRegex.flags : `${openTagRegex.flags}g`);
  while ((match = rx.exec(html)) !== null) {
    const tagName = (match[1] || '').toLowerCase();
    if (!tagName) continue;
    const startIdx = match.index;
    const openEnd = startIdx + match[0].length;
    const tagTokenRx = new RegExp(`<(\\/)?${tagName}\\b[^>]*>`, 'gi');
    tagTokenRx.lastIndex = openEnd;
    let depth = 1;
    let endIdx = -1;
    let tokenMatch: RegExpExecArray | null;
    while ((tokenMatch = tagTokenRx.exec(html)) !== null) {
      if (tokenMatch[1] === '/') {
        depth -= 1;
        if (depth === 0) {
          endIdx = tokenMatch.index + tokenMatch[0].length;
          break;
        }
      } else if (!tokenMatch[0].endsWith('/>')) {
        depth += 1;
      }
      if (tokenMatch.index - startIdx > 120_000) break;
    }
    if (endIdx > startIdx) {
      fragments.push(html.slice(startIdx, endIdx));
      rx.lastIndex = endIdx;
    }
  }
  return fragments;
}

function stripSiblingCampaignBleed(html: string, targetSlug: string): string {
  // Remove header, nav, footer, aside sidebars that list unrelated campaigns
  let scoped = html
    .replace(/<(?:header|nav|footer|aside)\b[\s\S]*?<\/(?:header|nav|footer|aside)>/gi, ' ');

  // Prefer <main> if it contains content, while ALSO preserving modal/dialog/portal/accordion/details containers outside <main>
  const mainMatch = scoped.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  if (mainMatch?.[1] && stripHtmlToText(mainMatch[1]).length > 40) {
    const outsideMain = scoped.replace(mainMatch[0], ' ');
    const portalFragments = extractTaggedContainers(
      outsideMain,
      /<(div|section|article|dialog|details)\b[^>]*(?:role=["']dialog["']|aria-modal=["']true["']|data-radix-portal|data-state=["'](?:open|closed)["']|class=["'][^"']*(?:accordion|collapsible|requirements|brief|modal|drawer|dialog|line-clamp)[^"']*["'])[^>]*>/i
    );
    const detailsFragments = extractTaggedContainers(outsideMain, /<(details)\b[^>]*>/i);
    const extraFragments = Array.from(new Set([...portalFragments, ...detailsFragments]));
    scoped =
      extraFragments.length > 0
        ? `${mainMatch[1]}\n${extraFragments.join('\n')}`
        : mainMatch[1];
  }

  // Strip anchor cards linking to OTHER /c/campaigns/<other-slug>
  scoped = scoped.replace(
    /<a\b[^>]+href=["'][^"']*\/c\/campaigns\/([a-zA-Z0-9_-]+)[^"']*["'][^>]*>[\s\S]*?<\/a>/gi,
    (fullMatch, foundSlug) => {
      return normalizeCampaignSlug(foundSlug) === targetSlug ? fullMatch : ' ';
    }
  );

  return scoped;
}

function extractNodeEconomicsAndDates(
  node: Record<string, unknown>
): {
  economics: NextJsExtractedEconomics;
  startDate?: string;
  endDate?: string;
} {
  const cpmRaw =
    parseJsonNumberField(
      node.cpmRate ??
        node.cpm ??
        node.cpm_rate ??
        node.ratePer1k ??
        node.ratePerThousand ??
        node.rewardPer1k
    ) ??
    (typeof node.cpmCents === 'number' ? node.cpmCents / 100 : undefined);
  const cpmRate =
    cpmRaw !== undefined && cpmRaw > 0 && cpmRaw <= 200
      ? Number(cpmRaw.toFixed(2))
      : undefined;

  const maxPayoutRaw = parseJsonNumberField(
    node.maxPayoutPerClip ??
      node.maxPayout ??
      node.max_payout ??
      node.capPerVideo ??
      node.maxRewardPerPost
  );
  const maxPayoutPerClip =
    maxPayoutRaw !== undefined && maxPayoutRaw > 0
      ? Number(maxPayoutRaw.toFixed(2))
      : undefined;

  const totalBudget = parseJsonNumberField(
    node.totalBudget ?? node.budget ?? node.poolSize ?? node.allocatedBudget
  );
  const spentBudget = parseJsonNumberField(
    node.spentBudget ?? node.paidOut ?? node.totalPaid
  );
  let budgetRemaining = parseJsonNumberField(
    node.budgetRemaining ?? node.remainingBudget ?? node.remaining_budget ?? node.availableBudget
  );
  if (
    budgetRemaining === undefined &&
    totalBudget !== undefined &&
    spentBudget !== undefined
  ) {
    budgetRemaining = Math.max(0, totalBudget - spentBudget);
  }
  if (budgetRemaining !== undefined) {
    budgetRemaining = Number(budgetRemaining.toFixed(2));
  }

  let budgetRemainingPercent = parseJsonNumberField(
    node.budgetRemainingPercent ?? node.remainingPercent ?? node.budgetPercent
  );
  if (
    budgetRemainingPercent === undefined &&
    budgetRemaining !== undefined &&
    totalBudget !== undefined &&
    totalBudget > 0
  ) {
    budgetRemainingPercent = Math.max(
      0,
      Math.min(100, Math.round((budgetRemaining / totalBudget) * 100))
    );
  }

  const rawTotalViews =
    node.campaignTotalViews ??
    node.totalViews ??
    node.totalViewCount ??
    node.viewsCount ??
    node.totalCampaignViews;
  let campaignTotalViews: number | undefined;
  if (typeof rawTotalViews === 'number' && Number.isFinite(rawTotalViews) && rawTotalViews >= 0) {
    campaignTotalViews = Math.round(rawTotalViews);
  } else if (typeof rawTotalViews === 'string') {
    const m = rawTotalViews.trim().match(/^(\d+(?:,\d{3})*(?:\.\d+)?)\s*([KMB])?$/i);
    if (m) {
      const parsed = parseCompactMetricNumber(m[1], m[2]);
      if (parsed !== null) campaignTotalViews = parsed;
    }
  }

  let impliedTopClipViews: number | undefined;
  let topPayout = parseJsonNumberField(
    node.topClipperPayout ?? node.rank1Payout ?? node.topCreatorPayout
  );
  if (topPayout === undefined && Array.isArray(node.leaderboard) && node.leaderboard.length > 0) {
    const firstEntry = node.leaderboard[0];
    if (firstEntry && typeof firstEntry === 'object') {
      const entryObj = firstEntry as Record<string, unknown>;
      topPayout = parseJsonNumberField(
        entryObj.payout ?? entryObj.earnings ?? entryObj.amount ?? entryObj.reward
      );
      const entryViews = parseJsonNumberField(entryObj.views ?? entryObj.viewCount);
      if (entryViews !== undefined && entryViews > 0) {
        impliedTopClipViews = Math.round(entryViews);
      }
    }
  }
  if (impliedTopClipViews === undefined && topPayout !== undefined && topPayout > 0 && cpmRate && cpmRate > 0) {
    impliedTopClipViews = Math.round((topPayout / cpmRate) * 1000);
  }

  const startDate =
    parseIsoDateField(node.startDate) ||
    parseIsoDateField(node.launchedAt) ||
    parseIsoDateField(node.startsAt) ||
    parseIsoDateField(node.createdAt);

  const endDate =
    parseIsoDateField(node.endDate) ||
    parseIsoDateField(node.cutoffDate) ||
    parseIsoDateField(node.deadline) ||
    parseIsoDateField(node.endsAt) ||
    parseIsoDateField(node.expiresAt);

  return {
    economics: {
      ...(cpmRate !== undefined ? { cpmRate } : {}),
      ...(maxPayoutPerClip !== undefined ? { maxPayoutPerClip } : {}),
      ...(budgetRemaining !== undefined ? { budgetRemaining } : {}),
      ...(budgetRemainingPercent !== undefined ? { budgetRemainingPercent } : {}),
      ...(totalBudget !== undefined && totalBudget > 0 ? { totalBudget: Math.round(totalBudget) } : {}),
      ...(spentBudget !== undefined && spentBudget >= 0 ? { spentBudget: Math.round(spentBudget) } : {}),
      ...(campaignTotalViews !== undefined ? { campaignTotalViews } : {}),
      ...(impliedTopClipViews !== undefined && impliedTopClipViews > 0 ? { impliedTopClipViews } : {}),
    },
    startDate,
    endDate,
  };
}

export function extractPayoutCardPlatforms(
  isolatedHtml: string,
  matchedNode: Record<string, unknown> | null = null
): string[] {
  const detected = new Set<string>();

  if (matchedNode) {
    const rateMaps = [
      matchedNode.platformRates,
      matchedNode.cpmRates,
      matchedNode.payoutRates,
      matchedNode.ratesByPlatform,
      matchedNode.rewardsByPlatform,
      matchedNode.payoutCards,
    ];
    for (const source of rateMaps) {
      if (!source) continue;
      if (Array.isArray(source)) {
        for (const item of source) {
          if (typeof item === 'string' && item.trim()) {
            detected.add(item.trim());
          } else if (item && typeof item === 'object') {
            const obj = item as Record<string, unknown>;
            const enabled = obj.enabled !== false && obj.active !== false;
            const rate = parseJsonNumberField(obj.rate ?? obj.cpm ?? obj.cpmRate ?? obj.payout);
            if (!enabled || (rate !== undefined && rate <= 0)) continue;
            const label = obj.platform ?? obj.name ?? obj.slug ?? obj.type ?? obj.id;
            if (typeof label === 'string' && label.trim()) {
              detected.add(label.trim());
            }
          }
        }
      } else if (typeof source === 'object') {
        for (const [key, val] of Object.entries(source as Record<string, unknown>)) {
          if (typeof val === 'number') {
            if (val > 0) detected.add(key);
          } else if (typeof val === 'boolean') {
            if (val) detected.add(key);
          } else if (val && typeof val === 'object') {
            const obj = val as Record<string, unknown>;
            const enabled = obj.enabled !== false && obj.active !== false;
            const rate = parseJsonNumberField(obj.rate ?? obj.cpm ?? obj.cpmRate);
            if (enabled && (rate === undefined || rate > 0)) {
              detected.add(key);
            }
          }
        }
      }
      if (detected.size > 0) break;
    }
  }

  if (detected.size === 0 && isolatedHtml) {
    // Strip scripts/styles and look strictly at payout rate card snippets where platform labels sit beside $CPM/1K rates
    const textWithAttrs = decodeHtmlAndEscapes(
      isolatedHtml
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(
          /<(?:svg|img|span|div|button|a)[^>]+(?:aria-label|data-platform|title|alt)=["']([^"']{2,40})["'][^>]*>/gi,
          ' $1 '
        )
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
    );

    // Match explicit rate cards like "TikTok $1.00 / 1K", "$1.00 / 1K views Instagram", "YouTube Shorts CPM $2.00"
    const rateCardPatterns = [
      /\b(tiktok|instagram(?:\s+reels)?|ig\s*reels?|youtube(?:\s+shorts)?|yt\s*shorts?)\b[^.!?\n]{0,45}\$\s*\d+(?:\.\d{1,2})?\s*(?:\/\s*1k|\s*per\s*1,?000|\s*cpm)/gi,
      /\$\s*\d+(?:\.\d{1,2})?\s*(?:\/\s*1k|\s*per\s*1,?000|\s*cpm)[^.!?\n]{0,45}\b(tiktok|instagram(?:\s+reels)?|ig\s*reels?|youtube(?:\s+shorts)?|yt\s*shorts?)\b/gi,
    ];
    for (const rx of rateCardPatterns) {
      let match: RegExpExecArray | null;
      while ((match = rx.exec(textWithAttrs)) !== null) {
        if (match[1]) detected.add(match[1].trim());
      }
    }
  }

  return Array.from(detected);
}

export function isolateTargetCampaignContent(
  html: string,
  crCampaignId: string,
  extraPayloads: string[] = []
): IsolatedCampaignPayload {
  const targetSlug = normalizeCampaignSlug(crCampaignId);
  const rscChunks = [...extractRscFlightChunks(html), ...extraPayloads].filter(Boolean);

  let nextBuildId: string | undefined;
  let matchedNode: Record<string, unknown> | null = null;
  const parsedJsonObjects: Record<string, unknown>[] = [];

  for (const chunk of rscChunks) {
    const snippets = extractBalancedJsonSnippets(chunk);
    for (const jsonObj of snippets) {
      if (!nextBuildId && typeof jsonObj.buildId === 'string' && jsonObj.buildId.trim()) {
        nextBuildId = jsonObj.buildId.trim();
      }
      parsedJsonObjects.push(jsonObj);
      if (
        !matchedNode &&
        (normalizeCampaignSlug(chunk).includes(targetSlug) ||
          chunk.toLowerCase().includes(crCampaignId.toLowerCase()))
      ) {
        const hit = findMatchingCampaignNode(jsonObj, targetSlug);
        if (hit) {
          matchedNode = hit;
        }
      }
    }
  }

  // Also check combined flight text in case a campaign JSON node was split across two push() calls
  if (!matchedNode && rscChunks.length > 1) {
    const combined = rscChunks.join('');
    for (const jsonObj of extractBalancedJsonSnippets(combined)) {
      const hit = findMatchingCampaignNode(jsonObj, targetSlug);
      if (hit) {
        matchedNode = hit;
        break;
      }
    }
  }

  // Fallback for pages where __NEXT_DATA__ / API payload holds campaign fields without repeating slug inside sub-object
  if (!matchedNode) {
    for (const jsonObj of parsedJsonObjects) {
      const hit = findFallbackCampaignShapeNode(jsonObj, crCampaignId);
      if (hit) {
        matchedNode = hit;
        break;
      }
    }
  }

  const isolatedHtml = stripSiblingCampaignBleed(html, targetSlug);

  // Locate explicit <h1> from isolated HTML (or full HTML if main didn't wrap <h1>)
  const h1Match =
    isolatedHtml.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) ||
    html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  const h1Title = h1Match?.[1]
    ? decodeHtmlAndEscapes(h1Match[1].replace(/<[^>]+>/g, ''))
        .replace(/\s+/g, ' ')
        .trim()
    : undefined;

  let jsonTitle: string | undefined;
  let jsonSummary: string | undefined;
  let jsonRulesText: string | undefined;
  let jsonHashtags: string[] = [];
  let extractedUrls: string[] = [];
  let nextjsEconomics: NextJsExtractedEconomics | undefined;
  let jsonStartDate: string | undefined;
  let jsonEndDate: string | undefined;
  let nextjsPayloadText: string | undefined;

  if (matchedNode) {
    const rawT = matchedNode.title ?? matchedNode.name ?? matchedNode.campaignTitle;
    if (typeof rawT === 'string' && rawT.trim()) {
      jsonTitle = decodeHtmlAndEscapes(rawT).replace(/\s+/g, ' ').trim();
    }

    const rawDesc =
      matchedNode.description ??
      matchedNode.summary ??
      matchedNode.brief ??
      matchedNode.overview;
    if (typeof rawDesc === 'string' && rawDesc.trim()) {
      const cleanDesc = decodeHtmlAndEscapes(rawDesc.replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
      if (!isGenericSiteShellCopy(cleanDesc, crCampaignId, jsonTitle || h1Title)) {
        jsonSummary = cleanDesc;
      }
    }

    const expandedRuleKeys = [
      'rules',
      'requirements',
      'instructions',
      'guidelines',
      'prohibited',
      'prohibitedContent',
      'brief',
      'briefText',
      'expandedBrief',
      'fullBrief',
      'campaignBrief',
      'fullDescription',
      'contentGuidelines',
      'restrictions',
      'dosAndDonts',
      'doNot',
      'captionRules',
      'bioRequirements',
      'faq',
      'steps',
      'eligibility',
      'details',
      'campaignDetails',
      'sections',
      'accordions',
      'terms',
      'notes',
      'additionalNotes',
    ] as const;

    const ruleParts: string[] = [];
    for (const rk of expandedRuleKeys) {
      if (matchedNode[rk] !== undefined) {
        ruleParts.push(...flattenRuleValue(matchedNode[rk]));
      }
    }

    // Aggregate secondary RSC/JSON objects belonging to the same campaign (e.g. collapsed modal/accordion chunks)
    for (const extraObj of parsedJsonObjects) {
      if (!extraObj || extraObj === matchedNode) continue;
      const slugHint = [
        extraObj.slug,
        extraObj.campaignSlug,
        extraObj.crCampaignId,
      ].find((v): v is string => typeof v === 'string');
      if (slugHint && normalizeCampaignSlug(slugHint) !== targetSlug) continue;
      for (const rk of [
        'rules',
        'requirements',
        'instructions',
        'guidelines',
        'prohibited',
        'prohibitedContent',
        'expandedBrief',
        'fullBrief',
        'contentGuidelines',
        'accordions',
        'faq',
      ]) {
        if (extraObj[rk] !== undefined) {
          ruleParts.push(...flattenRuleValue(extraObj[rk]));
        }
      }
    }

    const dedupedRuleParts = Array.from(new Set(ruleParts.filter(Boolean)));
    if (dedupedRuleParts.length > 0) {
      jsonRulesText = dedupedRuleParts.join('\n');
    }

    const rawTags = [
      ...(Array.isArray(matchedNode.hashtags) ? matchedNode.hashtags : []),
      ...(Array.isArray(matchedNode.mandatoryHashtags) ? matchedNode.mandatoryHashtags : []),
      ...(Array.isArray(matchedNode.requiredHashtags) ? matchedNode.requiredHashtags : []),
    ].filter((h): h is string => typeof h === 'string');
    if (rawTags.length > 0) {
      jsonHashtags = sanitizeHashtagList(rawTags);
    }

    const urlSet = new Set<string>(collectUrlsFromUnknown(matchedNode));
    for (const extraObj of parsedJsonObjects) {
      const serialized = (() => {
        try {
          return JSON.stringify(extraObj);
        } catch {
          return '';
        }
      })();
      if (serialized && /(?:topVideos|topClips|leaderboard|submissions|docs\.google\.com|notion\.so)/i.test(serialized)) {
        for (const u of collectUrlsFromUnknown(extraObj)) urlSet.add(u);
      }
    }
    extractedUrls = Array.from(urlSet);
    const econAndDates = extractNodeEconomicsAndDates(matchedNode);
    nextjsEconomics = econAndDates.economics;
    jsonStartDate = econAndDates.startDate;
    jsonEndDate = econAndDates.endDate;

    try {
      nextjsPayloadText = JSON.stringify(matchedNode, null, 2).slice(0, 14_000);
    } catch {
      nextjsPayloadText = undefined;
    }
  } else if (rscChunks.length > 0) {
    // Even without an exact matchedNode, preserve relevant RSC/Next.js chunks for Gemini & URL extraction
    const targetChunks = rscChunks.filter(
      (c) =>
        normalizeCampaignSlug(c).includes(targetSlug) ||
        /(?:cpm|budget|hashtags?|rules|docs\.google\.com|notion\.so|requirements)/i.test(c)
    );
    const urlSet = new Set<string>();
    for (const c of targetChunks) {
      for (const u of collectUrlsFromUnknown(c)) urlSet.add(u);
    }
    extractedUrls = Array.from(urlSet);
    if (targetChunks.length > 0) {
      nextjsPayloadText = targetChunks.join('\n').slice(0, 14_000);
    }
  }

  const candidateTitle = [h1Title, jsonTitle].find(
    (t) => t && t.length >= 2 && !isGenericSiteShellCopy(t, crCampaignId, t)
  );

  // Extract visible description paragraph(s) around <h1> inside isolatedHtml — never site-wide <meta>
  let visibleSummary = jsonSummary;
  if (!visibleSummary) {
    const h1Idx = isolatedHtml.search(/<h1\b/i);
    const searchRegion =
      h1Idx >= 0 ? isolatedHtml.slice(h1Idx) : isolatedHtml;
    const paragraphMatches = Array.from(
      searchRegion.matchAll(/<(?:p|div|section)[^>]*>([\s\S]{30,800}?)<\/(?:p|div|section)>/gi)
    );
    for (const pm of paragraphMatches) {
      const text = decodeHtmlAndEscapes(pm[1].replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
      if (
        text.length >= 30 &&
        text.length <= 500 &&
        !isGenericSiteShellCopy(text, crCampaignId, candidateTitle) &&
        !/^(?:sign\s+in|log\s+in|apply|join\s+campaign)\b/i.test(text)
      ) {
        visibleSummary = text;
        break;
      }
    }
  }

  let structuredPlatforms: unknown[] | undefined;
  if (matchedNode) {
    const rawPlat =
      matchedNode.allowedPlatforms ??
      matchedNode.platforms ??
      matchedNode.supportedPlatforms ??
      matchedNode.socialPlatforms ??
      matchedNode.platform;
    if (Array.isArray(rawPlat) && rawPlat.length > 0) {
      structuredPlatforms = rawPlat;
    } else if (typeof rawPlat === 'string' && rawPlat.trim()) {
      structuredPlatforms = rawPlat.split(/[,/&]+/).map((s) => s.trim()).filter(Boolean);
    }
  }

  const platformBadgeHints: string[] = [];
  const headerSliceMatch = isolatedHtml.match(/<h1\b[^>]*>[\s\S]{0,1600}/i);
  const badgeRegion = headerSliceMatch?.[0] || '';
  if (badgeRegion) {
    const badgeAttrMatches = badgeRegion.matchAll(
      /(?:data-platform|aria-label|title)=["']([^"']{2,40})["']/gi
    );
    for (const bm of badgeAttrMatches) {
      if (/(?:tiktok|youtube|shorts|instagram|reels)/i.test(bm[1])) {
        platformBadgeHints.push(bm[1]);
      }
    }
  }

  const payoutCardPlatforms = extractPayoutCardPlatforms(isolatedHtml, matchedNode);

  const parsedDate = parseCampaignStartDate(
    matchedNode ? `${JSON.stringify(matchedNode)}\n${isolatedHtml}` : isolatedHtml
  );

  return {
    title: candidateTitle,
    summary: visibleSummary,
    rulesText: jsonRulesText,
    hashtags: jsonHashtags,
    extractedUrls,
    ...(payoutCardPlatforms.length > 0 ? { payoutCardPlatforms } : {}),
    ...(structuredPlatforms ? { structuredPlatforms } : {}),
    ...(platformBadgeHints.length > 0 ? { platformBadgeHints } : {}),
    nextjsPayloadText,
    nextjsEconomics,
    nextBuildId,
    isolatedHtml,
    matchedTargetNode: Boolean(matchedNode),
    matchedNodeObj: matchedNode || undefined,
    parsedJsonObjects,
    startDate: jsonStartDate || parsedDate.startDate,
    startDateIsApprox: jsonStartDate ? false : parsedDate.startDateIsApprox,
    endDate: jsonEndDate,
  };
}

export function extractDocExampleUrls(docTexts: string[]): string[] {
  const exampleUrls: string[] = [];
  for (const doc of docTexts) {
    if (!doc) continue;
    const exampleSectionMatch = doc.match(
      /(?:example(?:\s+videos?|\s+clips?|\s+posts?|\s+submissions?)?|reference\s+(?:videos?|clips?|links?)|sample\s+videos?)[:\n]([\s\S]*?)(?=\n\s*(?:[A-Z0-9#*-]{2,}|Rules|Requirements|Guidelines|DO\s+NOT|Payout|Budget|$))/i
    );
    const corpus = exampleSectionMatch ? exampleSectionMatch[1] : '';
    if (corpus) {
      const urls = corpus.match(/https?:\/\/[^\s"'<>\\)]+/gi) || [];
      for (const u of urls) {
        if (isDirectSocialVideoUrl(u)) {
          exampleUrls.push(canonicalizeVideoUrl(u));
        }
      }
    }
  }
  return exampleUrls;
}

export function extractContentRewardsEmbeddedTopVideoUrls(
  html: string,
  jsonNodes: unknown[] = [],
  docExampleUrls: string[] = []
): string[] {
  const result = new Set<string>();
  const docExampleSet = new Set(docExampleUrls.map((u) => canonicalizeVideoUrl(u).toLowerCase()));

  const addIfValid = (candidate: string) => {
    if (!candidate || typeof candidate !== 'string') return;
    const trimmed = candidate.trim();
    if (!isDirectSocialVideoUrl(trimmed)) return;
    const canon = canonicalizeVideoUrl(trimmed);
    if (docExampleSet.has(canon.toLowerCase())) return;
    result.add(canon);
  };

  const scanJsonForVideoUrls = (node: unknown, depth = 0) => {
    if (node == null || depth > 12) return;
    if (typeof node === 'string') {
      const urls = node.match(/https?:\/\/[^\s"'<>\\)]+/gi) || [];
      for (const u of urls) {
        if (isDirectSocialVideoUrl(u)) {
          addIfValid(u);
        }
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        scanJsonForVideoUrls(item, depth + 1);
      }
      return;
    }
    if (typeof node === 'object') {
      const obj = node as Record<string, unknown>;
      for (const [key, val] of Object.entries(obj)) {
        if (
          /^(?:topVideos|topClips|leaderboard|submissions|recentSubmissions|winningClips|winningVideos|clips|videos|posts|entries)$/i.test(
            key
          )
        ) {
          if (Array.isArray(val)) {
            for (const item of val) {
              if (typeof item === 'string') {
                addIfValid(item);
              } else if (item && typeof item === 'object') {
                const rec = item as Record<string, unknown>;
                const potentialUrl =
                  rec.videoUrl ??
                  rec.url ??
                  rec.postUrl ??
                  rec.link ??
                  rec.clipUrl ??
                  rec.socialUrl ??
                  rec.sourceUrl;
                if (typeof potentialUrl === 'string') {
                  addIfValid(potentialUrl);
                }
                scanJsonForVideoUrls(item, depth + 1);
              }
            }
          }
        }
        scanJsonForVideoUrls(val, depth + 1);
      }
    }
  };

  for (const node of jsonNodes) {
    scanJsonForVideoUrls(node);
  }

  const hrefMatches = html.matchAll(/href=["'](https?:\/\/[^"']+)["']/gi);
  for (const match of hrefMatches) {
    if (isDirectSocialVideoUrl(match[1])) {
      addIfValid(match[1]);
    }
  }

  const rawUrlMatches = html.matchAll(
    /https?:\/\/(?:www\.|m\.)?(?:tiktok\.com\/@[a-zA-Z0-9_.]+\/video\/\d+|instagram\.com\/(?:reel|reels|p)\/[a-zA-Z0-9_-]+|youtube\.com\/shorts\/[a-zA-Z0-9_-]+|youtu\.be\/[a-zA-Z0-9_-]+)[^\s"'<>\\)]*/gi
  );
  for (const m of rawUrlMatches) {
    addIfValid(m[0]);
  }

  return Array.from(result);
}

export function extractHarvestedCreatorHandles(
  embeddedTopVideoUrls: string[],
  jsonNodes: unknown[] = []
): string[] {
  const seen = new Map<string, string>();
  const addHandle = (raw: unknown) => {
    if (typeof raw !== 'string') return;
    const bare = decodeHtmlAndEscapes(raw)
      .trim()
      .replace(/^@+/, '')
      .replace(/[^A-Za-z0-9._-]/g, '');
    const lower = bare.toLowerCase();
    if (
      bare.length < 2 ||
      bare.length > 40 ||
      lower === 'creator' ||
      lower === 'user' ||
      lower === 'username' ||
      lower === 'cliplaunch' ||
      ['reel', 'reels', 'p', 'explore', 'stories', 'accounts', 'shorts', 'watch'].includes(lower) ||
      isDomainLikeHandle(bare)
    ) {
      return;
    }
    if (!seen.has(lower)) {
      seen.set(lower, bare);
    }
  };

  for (const rawUrl of embeddedTopVideoUrls) {
    if (typeof rawUrl !== 'string') continue;
    try {
      const parsed = new URL(rawUrl.trim());
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
      const ttOrYt = parsed.pathname.match(/\/@([A-Za-z0-9._-]{2,40})(?:\/|$)/);
      if (ttOrYt?.[1] && (host.includes('tiktok.com') || host.includes('youtube.com'))) {
        addHandle(ttOrYt[1]);
      }
      if (host.includes('instagram.com')) {
        const igMatch = parsed.pathname.match(/^\/([A-Za-z0-9._-]{2,40})\/(?:reel|reels|p)\//i);
        if (igMatch?.[1]) addHandle(igMatch[1]);
      }
    } catch {
      // Ignore invalid URL
    }
  }

  const scanNodes = (node: unknown, depth = 0) => {
    if (node == null || depth > 12) return;
    if (Array.isArray(node)) {
      for (const item of node) scanNodes(item, depth + 1);
      return;
    }
    if (typeof node === 'object') {
      const obj = node as Record<string, unknown>;
      for (const [key, val] of Object.entries(obj)) {
        if (
          /^(?:topVideos|topClips|leaderboard|submissions|recentSubmissions|winningClips|winningVideos|clips|videos|posts|entries)$/i.test(
            key
          ) &&
          Array.isArray(val)
        ) {
          for (const item of val) {
            if (item && typeof item === 'object') {
              const rec = item as Record<string, unknown>;
              addHandle(
                rec.authorHandle ??
                  rec.handle ??
                  rec.username ??
                  rec.creatorHandle ??
                  rec.clipperHandle ??
                  rec.creator ??
                  rec.author
              );
              const potentialUrl =
                rec.videoUrl ?? rec.url ?? rec.postUrl ?? rec.link ?? rec.clipUrl;
              if (typeof potentialUrl === 'string') {
                const m = potentialUrl.match(/\/@([A-Za-z0-9._-]{2,40})(?:\/|$)/);
                if (m?.[1]) addHandle(m[1]);
              }
            }
          }
        }
        scanNodes(val, depth + 1);
      }
    }
  };

  for (const node of jsonNodes) {
    scanNodes(node);
  }

  return Array.from(seen.values()).slice(0, 10);
}

function extractTitleAndMetaFromHtml(
  html: string,
  crCampaignId: string,
  isolated?: IsolatedCampaignPayload
): {
  title: string;
  summary: string;
  startDate?: string;
  startDateIsApprox: boolean;
  endDate?: string;
} {
  const payload = isolated ?? isolateTargetCampaignContent(html, crCampaignId);

  const ogTitleRaw = html.match(
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i
  )?.[1];
  const ogTitle = ogTitleRaw
    ? decodeHtmlAndEscapes(ogTitleRaw).replace(/\|.*$/, '').replace(/\s+/g, ' ').trim()
    : undefined;

  const usableOgTitle =
    ogTitle && !isGenericSiteShellCopy(ogTitle, crCampaignId, payload.title)
      ? ogTitle
      : undefined;

  const title = payload.title || usableOgTitle || `Campaign ${crCampaignId}`;
  const summary = payload.summary || '';

  return {
    title,
    summary,
    startDate: payload.startDate,
    startDateIsApprox: payload.startDateIsApprox,
    endDate: payload.endDate,
  };
}

function detectMaterialsLocked(
  html: string,
  materials: ProvidedMaterial[],
  afterJoinAttempt = false
): boolean {
  const textOnly = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');
  const lower = textOnly.toLowerCase();

  const hasExplicitLockCopy =
    lower.includes('visible after joining') ||
    lower.includes('visible once you join') ||
    lower.includes('join campaign to view') ||
    lower.includes('join to unlock') ||
    lower.includes('apply to join');
  if (hasExplicitLockCopy) {
    return true;
  }

  const hasRealDocHref =
    materials.some((m) => m.type === 'Doc') ||
    /href=["']https:\/\/docs\.google\.com\/document\/d\/[a-zA-Z0-9_-]+/i.test(html) ||
    /https:\/\/docs\.google\.com\/document\/d\/[a-zA-Z0-9_-]+/i.test(html) ||
    /https?:\/\/(?:www\.)?(?:[a-z0-9-]+\.)?notion\.(?:so|site)\/[a-zA-Z0-9/_-]+/i.test(html);

  const mentionsMaterialsOrDocWithoutHref =
    /(?:reference\s+materials|google\s*doc|notion\s*(?:doc|page|link))/i.test(textOnly) &&
    !hasRealDocHref;
  if (mentionsMaterialsOrDocWithoutHref) {
    return true;
  }

  if (hasRealDocHref || (afterJoinAttempt && materials.length > 0)) {
    return false;
  }

  const hasApplyOrJoin =
    /<(?:button|a)[^>]*>[\s\S]{0,220}\b(?:apply(?:\s+to\s+join)?|join\s+campaign)\b[\s\S]{0,220}<\/(?:button|a)>/i.test(
      html
    ) ||
    /\b(?:Apply\s+to\s+join|Join\s+Campaign|Apply\s+Now|Apply)\b/i.test(textOnly);

  return hasApplyOrJoin;
}

async function resolveJoinActionHash(html: string): Promise<string> {
  const inlineMatch = html.match(
    /(?:joinCampaign|join_campaign|join)[^a-f0-9]{0,80}([a-f0-9]{40,42})/i
  );
  if (inlineMatch?.[1]) {
    return inlineMatch[1];
  }

  const chunkMatches = Array.from(
    new Set(
      Array.from(
        html.matchAll(/\/_next\/static\/chunks\/[a-zA-Z0-9._/-]+\.js/g)
      ).map((m) => m[0])
    )
  ).slice(0, 12);

  const chunkHits = await Promise.all(
    chunkMatches.map(async (chunkPath) => {
      try {
        const resp = await fetch(`https://contentrewards.com${chunkPath}`, {
          headers: { 'User-Agent': CHROME_UA },
          signal: AbortSignal.timeout(4000),
        });
        if (!resp.ok) return null;
        const js = await resp.text();
        const actionMatch =
          js.match(
            /createServerReference\(["']([a-f0-9]{40,42})["'][^)]{0,150}(?:join|apply)/i
          ) ||
          js.match(
            /["']([a-f0-9]{40,42})["'][^;\n]{0,80}(?:joinCampaign|join_campaign|joinAction)/i
          );
        return actionMatch?.[1] || null;
      } catch {
        return null;
      }
    })
  );

  const foundHash = chunkHits.find((h): h is string => Boolean(h));
  return foundHash || VERIFIED_JOIN_ACTION_FALLBACK;
}

async function fetchGoogleDocTxt(
  docUrl: string
): Promise<{
  text: string;
  rawHtml?: string;
  charCount: number;
  sourceLabel: 'Google Doc';
  authBlocked?: boolean;
} | null> {
  const match = docUrl.match(
    /https:\/\/docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]+)/
  );
  if (!match) return null;
  const docId = match[1];
  const exportTxtUrl = `https://docs.google.com/document/d/${docId}/export?format=txt`;
  const exportHtmlUrl = `https://docs.google.com/document/d/${docId}/export?format=html`;

  try {
    const [txtResp, htmlResp] = await Promise.all([
      fetch(exportTxtUrl, {
        headers: {
          'User-Agent': CHROME_UA,
          Accept: 'text/plain,text/html,*/*',
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(10000),
      }),
      fetch(exportHtmlUrl, {
        headers: {
          'User-Agent': CHROME_UA,
          Accept: 'text/html,*/*',
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(10000),
      }).catch(() => null),
    ]);

    if (txtResp.status === 401 || txtResp.status === 403) {
      return {
        text: '',
        charCount: 0,
        sourceLabel: 'Google Doc',
        authBlocked: true,
      };
    }
    if (!txtResp.ok) return null;
    const contentType = txtResp.headers.get('content-type') || '';
    const text = await txtResp.text();
    if (
      contentType.includes('text/html') &&
      (text.toLowerCase().includes('sign in') ||
        text.toLowerCase().includes('accounts.google.com/servicelogin'))
    ) {
      return {
        text: '',
        charCount: 0,
        sourceLabel: 'Google Doc',
        authBlocked: true,
      };
    }
    const clean = decodeHtmlAndEscapes(text).trim();
    if (!clean) return null;

    let rawHtml: string | undefined;
    if (htmlResp && htmlResp.ok) {
      const candidateHtml = await htmlResp.text().catch(() => '');
      if (candidateHtml && !candidateHtml.toLowerCase().includes('accounts.google.com/servicelogin')) {
        rawHtml = candidateHtml;
      }
    }

    return {
      text: clean,
      rawHtml,
      charCount: clean.length,
      sourceLabel: 'Google Doc',
    };
  } catch {
    return null;
  }
}

export function extractNotionPageUuid(docUrl: string): string | null {
  try {
    const parsed = new URL(docUrl.trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host !== 'notion.so' && !host.endsWith('.notion.so') && !host.endsWith('.notion.site')) {
      return null;
    }
    const hexMatch = parsed.pathname.match(/([a-f0-9]{32})(?:$|[/?#])/i);
    if (hexMatch?.[1]) {
      const h = hexMatch[1].toLowerCase();
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    }
    const dashedMatch = parsed.pathname.match(
      /([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i
    );
    return dashedMatch?.[1]?.toLowerCase() || null;
  } catch {
    return null;
  }
}

export function extractNotionRichText(segments: unknown): string {
  if (!Array.isArray(segments)) return '';
  const parts: string[] = [];
  for (const seg of segments) {
    if (!Array.isArray(seg) || typeof seg[0] !== 'string') continue;
    const txt = seg[0];
    const annotations = Array.isArray(seg[1]) ? seg[1] : [];
    const linkAnn = annotations.find(
      (a): a is [string, string] =>
        Array.isArray(a) && a[0] === 'a' && typeof a[1] === 'string' && a[1].startsWith('http')
    );
    if (linkAnn && !txt.includes(linkAnn[1])) {
      parts.push(`${txt} (${linkAnn[1]})`);
    } else {
      parts.push(txt);
    }
  }
  return parts.join('').trim();
}

export function parseNotionLoadPageChunkText(json: unknown): string {
  if (!json || typeof json !== 'object') return '';
  const blockMap = (json as { recordMap?: { block?: Record<string, { value?: Record<string, unknown> }> } })
    .recordMap?.block;
  if (!blockMap || typeof blockMap !== 'object') return '';

  const lines: string[] = [];
  for (const entry of Object.values(blockMap)) {
    const val = entry?.value;
    if (!val || typeof val !== 'object') continue;
    const props = val.properties as { title?: unknown; caption?: unknown } | undefined;
    const titleLine = extractNotionRichText(props?.title);
    const captionLine = extractNotionRichText(props?.caption);
    if (titleLine) lines.push(titleLine);
    if (captionLine && captionLine !== titleLine) lines.push(captionLine);
  }
  return decodeHtmlAndEscapes(lines.join('\n')).trim();
}

async function fetchNotionDocText(
  docUrl: string
): Promise<{
  text: string;
  rawHtml?: string;
  charCount: number;
  sourceLabel: 'Notion';
} | null> {
  const pageId = extractNotionPageUuid(docUrl);
  if (pageId) {
    try {
      const apiResp = await fetch('https://www.notion.so/api/v3/loadPageChunk', {
        method: 'POST',
        headers: {
          'User-Agent': CHROME_UA,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          pageId,
          limit: 100,
          cursor: { stack: [] },
          chunkNumber: 0,
          verticalColumns: false,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (apiResp.ok) {
        const json = (await apiResp.json().catch(() => null)) as unknown;
        const parsedText = parseNotionLoadPageChunkText(json);
        if (parsedText.length >= 20) {
          return {
            text: parsedText,
            charCount: parsedText.length,
            sourceLabel: 'Notion',
          };
        }
      }
    } catch {
      // Fall through to HTML fetch
    }
  }

  try {
    const resp = await fetch(docUrl, {
      headers: buildDesktopHeaders(undefined),
      redirect: 'follow',
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) return null;
    const html = await resp.text();
    if (isLoginOrAuthUrl(resp.url) || /log\s+in\s+to\s+notion/i.test(stripHtmlToText(html))) {
      return null;
    }
    const text = stripHtmlToText(html);
    if (text.length < 20) return null;
    return { text, rawHtml: html, charCount: text.length, sourceLabel: 'Notion' };
  } catch {
    return null;
  }
}

export async function fetchExternalRuleDoc(
  docUrl: string
): Promise<{
  text: string;
  rawHtml?: string;
  charCount: number;
  sourceLabel: 'Google Doc' | 'Notion';
  authBlocked?: boolean;
} | null> {
  try {
    const host = new URL(docUrl).hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'docs.google.com') {
      return await fetchGoogleDocTxt(docUrl);
    }
    if (host === 'notion.so' || host.endsWith('.notion.so') || host.endsWith('.notion.site')) {
      return await fetchNotionDocText(docUrl);
    }
  } catch {
    return null;
  }
  return null;
}

export interface BotStatusUpdate {
  botId: string;
  status: BotSessionEntry['status'];
  lastError?: string;
  lastCheckedAt: string;
  incrementSuccess?: boolean;
  updatedCookiesEncrypted?: string;
  updatedCookieSummary?: string;
}

export interface CampaignScrapeResult {
  normalizedUrl: string;
  crCampaignId: string;
  title: string;
  summary: string;
  startDate?: string;
  startDateIsApprox: boolean;
  endDate?: string;
  materialsLocked: boolean;
  cookieBlocked: boolean;
  docAuthBlocked: boolean;
  usedBotAutoJoin: boolean;
  diagnostics: string[];
  materials: ProvidedMaterial[];
  rules: CampaignRules;
  allowedPlatforms: AllowedPlatform[];
  promotedEntities: string[];
  entitySearchTerms: string[];
  entityHashtags: string[];
  broadCategories: string[];
  subjectEntities: string[];
  searchQueries: string[];
  strictMatchTerms: string[];
  searchStrategy?: CampaignSearchStrategy;
  embeddedTopVideoUrls: string[];
  harvestedCreatorHandles?: string[];
  cpmRateText: string;
  economics: {
    cpmRate: number;
    platformCpms?: {
      tiktok?: number;
      instagram?: number;
      youtube?: number;
    };
    maxPayoutPerClip: number;
    budgetRemaining?: number;
    budgetRemainingPercent?: number;
    totalBudget?: number;
    spentBudget?: number;
    campaignTotalViews?: number;
    impliedTopClipViews?: number;
  };
  botStatusUpdates: BotStatusUpdate[];
  geminiCallCount: number;
}

interface DecryptedBotCandidate {
  id: string;
  label: string;
  cookieHeader: string;
  status: BotSessionEntry['status'];
  sourceFingerprint?: string;
}

function safeReadSystemConfig(): SystemConfig | undefined {
  try {
    return getDbSnapshot().systemConfig;
  } catch {
    return undefined;
  }
}

export function getEnvContentRewardsCookie(
  systemConfig?: SystemConfig
): DecryptedBotCandidate | null {
  const raw = process.env.CONTENTREWARDS_COOKIE?.trim();
  if (!raw) return null;

  const envFingerprint = computeCookieFingerprint(raw);
  const sys = systemConfig ?? safeReadSystemConfig();

  let effectiveRaw = raw;
  const runtimeCached = runtimeCookieBySource.get('env_contentrewards_cookie');
  if (runtimeCached && runtimeCached.knownFingerprints.has(envFingerprint)) {
    effectiveRaw = runtimeCached.cookieHeader;
  } else if (
    sys?.envRotatedCookiesEncrypted &&
    sys?.envRotatedSourceHash === envFingerprint
  ) {
    const decryptedRotated = decryptSecret(sys.envRotatedCookiesEncrypted);
    if (decryptedRotated) {
      effectiveRaw = decryptedRotated;
      const serializedRotated = serializeCookieMap(parseCookieStringToMap(decryptedRotated));
      if (serializedRotated.cookieHeader) {
        runtimeCookieBySource.set('env_contentrewards_cookie', {
          cookieHeader: serializedRotated.cookieHeader,
          summary: serializedRotated.summary,
          knownFingerprints: new Set([
            envFingerprint,
            computeCookieFingerprint(serializedRotated.cookieHeader),
          ]),
          updatedAt: sys.envRotatedAt || new Date().toISOString(),
        });
      }
    }
  }

  const cookieMap = parseCookieStringToMap(effectiveRaw);
  if (cookieMap.size === 0) return null;
  const serialized = serializeCookieMap(cookieMap);
  const jwt = inspectCrJwtExpiry(serialized.cookieRecord);
  const canAutoRefresh = hasContentRewardsRefreshSessionCookie(cookieMap);

  return {
    id: 'env_contentrewards_cookie',
    label: 'CONTENTREWARDS_COOKIE (.env)',
    cookieHeader: serialized.cookieHeader,
    status: jwt.status === 'expired' && !canAutoRefresh ? 'expired' : 'active',
    sourceFingerprint: envFingerprint,
  };
}

function resolveNormalizedBotCandidate(params: {
  id: string;
  label: string;
  encrypted: string;
  status: BotSessionEntry['status'];
}): DecryptedBotCandidate | null {
  const decrypted = decryptSecret(params.encrypted);
  if (!decrypted) return null;

  const baseFingerprint = computeCookieFingerprint(decrypted);
  const cached = runtimeCookieBySource.get(params.id);
  const effectiveRaw =
    cached && cached.knownFingerprints.has(baseFingerprint)
      ? cached.cookieHeader
      : decrypted;

  const normalizedHeader = normalizeCookieHeaderValue(effectiveRaw);
  if (!normalizedHeader) return null;

  return {
    id: params.id,
    label: params.label,
    cookieHeader: normalizedHeader,
    status: params.status,
    sourceFingerprint: baseFingerprint,
  };
}

function collectBotCandidates(systemConfig: SystemConfig): {
  bots: DecryptedBotCandidate[];
  decryptFailedCount: number;
} {
  const bots: DecryptedBotCandidate[] = [];
  let decryptFailedCount = 0;

  const pool = Array.isArray(systemConfig.botPool) ? systemConfig.botPool : [];
  const adminOverrideBot = pool.find(
    (b) => b.id === 'admin_cookie_override' && b.status === 'active'
  );
  if (adminOverrideBot) {
    const resolved = resolveNormalizedBotCandidate({
      id: adminOverrideBot.id,
      label: adminOverrideBot.label,
      encrypted: adminOverrideBot.cookiesEncrypted,
      status: adminOverrideBot.status,
    });
    if (resolved) {
      bots.push(resolved);
    } else if (adminOverrideBot.cookiesEncrypted) {
      decryptFailedCount += 1;
    }
  }

  // Next priority for shared backend session: process.env.CONTENTREWARDS_COOKIE
  const envBot = getEnvContentRewardsCookie(systemConfig);
  if (envBot && envBot.status === 'active') {
    bots.push(envBot);
  }

  // Prefer active bots first, then rate_limited, then expired as last-resort fallback
  const ordered = [
    ...pool.filter((b) => b.id !== 'admin_cookie_override' && b.status === 'active'),
    ...pool.filter((b) => b.id !== 'admin_cookie_override' && b.status === 'rate_limited'),
    ...pool.filter((b) => b.id !== 'admin_cookie_override' && b.status === 'expired'),
  ];

  for (const entry of ordered) {
    const resolved = resolveNormalizedBotCandidate({
      id: entry.id,
      label: entry.label,
      encrypted: entry.cookiesEncrypted,
      status: entry.status,
    });
    if (resolved) {
      bots.push(resolved);
    } else if (entry.cookiesEncrypted) {
      decryptFailedCount += 1;
    }
  }

  if (!bots.some((b) => b.id !== 'env_contentrewards_cookie') && systemConfig.botCookiesEncrypted) {
    const resolvedLegacy = resolveNormalizedBotCandidate({
      id: 'bot_legacy_1',
      label: 'Primary Shared Bot',
      encrypted: systemConfig.botCookiesEncrypted,
      status: systemConfig.botStatus === 'active' ? 'active' : 'expired',
    });
    if (resolvedLegacy) {
      bots.push(resolvedLegacy);
    } else {
      decryptFailedCount += 1;
    }
  }

  if (envBot && envBot.status !== 'active') {
    bots.push(envBot);
  }

  return { bots, decryptFailedCount };
}

export function getActiveContentRewardsCookie(
  input?: string | SystemConfig
): string | undefined {
  if (typeof input === 'string') {
    return normalizeCookieHeaderValue(input);
  }
  const sys = input ?? safeReadSystemConfig();
  if (!sys) {
    return getEnvContentRewardsCookie()?.cookieHeader;
  }
  const { bots } = collectBotCandidates(sys);
  return bots[0]?.cookieHeader;
}

export async function testLiveContentRewardsAccess(
  systemConfig: SystemConfig,
  testUrl?: string
): Promise<CookieHealthCheckResult> {
  const checkedAt = new Date().toISOString();
  const { bots } = collectBotCandidates(systemConfig);
  const activeCandidate = bots[0];

  if (!activeCandidate) {
    return {
      status: 'missing',
      message: 'No CONTENTREWARDS_COOKIE or active workspace bot session is configured.',
      checkedAt,
      source: 'none',
    };
  }

  const source: CookieHealthCheckResult['source'] =
    activeCandidate.id === 'admin_cookie_override'
      ? 'admin_override'
      : activeCandidate.id === 'env_contentrewards_cookie'
      ? 'env'
      : 'bot_pool';

  try {
    const parsed = parseCookieInput(activeCandidate.cookieHeader);
    const jwt = inspectCrJwtExpiry(parsed.cookieMap);
    const canAutoRefresh = hasContentRewardsRefreshSessionCookie(parsed.cookieMap);
    if (jwt.status === 'expired' && !canAutoRefresh) {
      return {
        status: 'expiring_blocked',
        message: jwt.message || 'Access token JWT expired — paste a fresh cookie export.',
        checkedAt,
        source,
      };
    }

    const targetUrl =
      testUrl && testUrl.trim().startsWith('http')
        ? normalizeContentRewardsUrl(testUrl).normalizedUrl
        : 'https://contentrewards.com/c/campaigns';

    const resp = await fetch(targetUrl, {
      method: 'GET',
      headers: buildDesktopHeaders(parsed.cookieHeader),
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
    });

    if (resp.status === 401 || resp.status === 403 || resp.status === 429) {
      return {
        status: 'expiring_blocked',
        message: `contentrewards.com returned HTTP ${resp.status} — session may be blocked or expired.`,
        checkedAt,
        source,
        httpStatus: resp.status,
      };
    }

    if (resp.status >= 300 && resp.status < 400) {
      const loc = (resp.headers.get('location') || '').toLowerCase();
      if (isLoginOrAuthUrl(loc)) {
        return {
          status: 'expiring_blocked',
          message: 'Redirected to login gate — session cookie has expired.',
          checkedAt,
          source,
          httpStatus: resp.status,
        };
      }
    }

    const bodyHtml = await resp.text();
    if (isLoginGateHtml(bodyHtml)) {
      return {
        status: 'expiring_blocked',
        message: 'Received login gate HTML — refresh contentrewards.com cookies.',
        checkedAt,
        source,
        httpStatus: resp.status,
      };
    }

    await applyResponseCookieRotation({
      botId: activeCandidate.id,
      currentCookieHeader: parsed.cookieHeader,
      sourceFingerprints: activeCandidate.sourceFingerprint
        ? [activeCandidate.sourceFingerprint]
        : [],
      headers: resp.headers,
      isAuthFailureOrRedirect: false,
    });

    return {
      status: 'healthy',
      message: `Session healthy via ${activeCandidate.label} (HTTP ${resp.status}).`,
      checkedAt,
      source,
      httpStatus: resp.status,
    };
  } catch (err) {
    return {
      status: 'expiring_blocked',
      message:
        err instanceof Error
          ? `Session check error: ${err.message}`
          : 'Failed to reach contentrewards.com.',
      checkedAt,
      source,
    };
  }
}

export async function fetchAndParseCampaign(params: {
  rawUrl: string;
  userId?: string;
  personalCookiesEncrypted?: string;
  personalCrStatus?: string;
  systemConfig: SystemConfig;
}): Promise<CampaignScrapeResult> {
  const { normalizedUrl, crCampaignId } = normalizeContentRewardsUrl(params.rawUrl);
  const diagnostics: string[] = [];
  const botStatusUpdates: BotStatusUpdate[] = [];
  let geminiCallCount = 0;

  const decryptedPersonal =
    params.personalCrStatus === 'connected'
      ? decryptSecret(params.personalCookiesEncrypted) || undefined
      : undefined;
  const personalSourceFingerprint = decryptedPersonal
    ? computeCookieFingerprint(decryptedPersonal)
    : undefined;
  const cachedPersonal = runtimeCookieBySource.get('personal_user_cookie');
  let personalCookies =
    decryptedPersonal &&
    personalSourceFingerprint &&
    cachedPersonal &&
    cachedPersonal.knownFingerprints.has(personalSourceFingerprint)
      ? cachedPersonal.cookieHeader
      : normalizeCookieHeaderValue(decryptedPersonal);

  const { bots: botCandidates, decryptFailedCount } = collectBotCandidates(
    params.systemConfig
  );

  if (decryptFailedCount > 0 && botCandidates.length === 0) {
    diagnostics.push(
      'Saved session cookies exist on disk but could not be decrypted — re-save cookies in Settings.'
    );
  }

  const countCookies = (cookieHeader?: string): number =>
    cookieHeader ? cookieHeader.split(';').filter((p) => p.includes('=')).length : 0;

  let html = '';
  let fetchMode: 'personal' | 'unauthenticated' | 'bot' = 'unauthenticated';
  let activeBotUsed: DecryptedBotCandidate | undefined;
  let activeCookieHeaderForApi: string | undefined;
  let activeBotCandidateForApi:
    | { id: string; sourceFingerprint?: string }
    | undefined;
  let sawAuthGate = false;
  let httpStatus: number | undefined;
  let finalUrl = normalizedUrl;
  let lastAttemptDiagnostic: {
    source: string;
    status?: number;
    finalUrl: string;
    snippetLength: number;
    error?: string;
  } = {
    source: 'none',
    finalUrl: normalizedUrl,
    snippetLength: 0,
  };

  if (personalCookies) {
    fetchMode = 'personal';
    try {
      const resp = await fetch(normalizedUrl, {
        method: 'GET',
        headers: buildDesktopHeaders(personalCookies),
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
      });
      const respUrl = resp.url || normalizedUrl;
      const isAuthHttp = resp.status === 401 || resp.status === 403;
      const isLoginRedirect = isLoginOrAuthUrl(respUrl);

      if (resp.ok) {
        const candidateHtml = await resp.text();
        lastAttemptDiagnostic = {
          source: 'personal_cookie',
          status: resp.status,
          finalUrl: respUrl,
          snippetLength: candidateHtml.length,
        };
        if (isLoginRedirect || isLoginGateHtml(candidateHtml)) {
          sawAuthGate = true;
          diagnostics.push(
            `Personal session hit login/auth gate (HTTP ${resp.status} -> ${respUrl}, ${candidateHtml.length} chars) — failing over to Shared Bot Pool.`
          );
        } else {
          const personalRotation = await applyResponseCookieRotation({
            botId: 'personal_user_cookie',
            currentCookieHeader: personalCookies,
            sourceFingerprints: personalSourceFingerprint ? [personalSourceFingerprint] : [],
            headers: resp.headers,
            isAuthFailureOrRedirect: false,
            userId: params.userId,
          });
          personalCookies = personalRotation.cookieHeader;
          activeCookieHeaderForApi = personalCookies;
          activeBotCandidateForApi = {
            id: 'personal_user_cookie',
            sourceFingerprint: personalSourceFingerprint,
          };
          html = candidateHtml;
          httpStatus = resp.status;
          finalUrl = respUrl;
          diagnostics.push(
            `Fetched campaign page using personal read-only session (HTTP ${resp.status}, ${respUrl}, ${countCookies(
              personalCookies
            )} cookies, ${html.length} chars)`
          );
        }
      } else {
        const errBody = await resp.text().catch(() => '');
        lastAttemptDiagnostic = {
          source: 'personal_cookie',
          status: resp.status,
          finalUrl: respUrl,
          snippetLength: errBody.length,
        };
        if (isAuthHttp || isLoginRedirect) sawAuthGate = true;
        diagnostics.push(
          `Personal session GET returned HTTP ${resp.status} (${respUrl}, ${errBody.length} chars)`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error';
      lastAttemptDiagnostic = {
        source: 'personal_cookie',
        finalUrl: normalizedUrl,
        snippetLength: 0,
        error: msg,
      };
      diagnostics.push(`Personal session fetch note: ${msg}`);
    }
  }

  // If personal session was not connected or failed/gated, iterate through Shared Bot Pool with automatic failover
  if (!html && botCandidates.length > 0) {
    for (let i = 0; i < botCandidates.length; i++) {
      const bot = botCandidates[i];
      try {
        const resp = await fetch(normalizedUrl, {
          method: 'GET',
          headers: buildDesktopHeaders(bot.cookieHeader),
          redirect: 'follow',
          signal: AbortSignal.timeout(15000),
        });
        const respUrl = resp.url || normalizedUrl;
        const isAuthHttp = resp.status === 401 || resp.status === 403;
        const isLoginRedirect = isLoginOrAuthUrl(respUrl);

        if (isAuthHttp || resp.status === 429) {
          const errBody = await resp.text().catch(() => '');
          lastAttemptDiagnostic = {
            source: bot.label,
            status: resp.status,
            finalUrl: respUrl,
            snippetLength: errBody.length,
          };
          if (isAuthHttp || isLoginRedirect) sawAuthGate = true;
          const nextStatus: BotSessionEntry['status'] =
            resp.status === 429 ? 'rate_limited' : 'expired';
          botStatusUpdates.push({
            botId: bot.id,
            status: nextStatus,
            lastError: `HTTP ${resp.status} during campaign GET (${respUrl})`,
            lastCheckedAt: new Date().toISOString(),
          });
          diagnostics.push(
            `Shared Bot "${bot.label}" returned HTTP ${resp.status} (${respUrl}, ${errBody.length} chars) — failing over to next bot...`
          );
          continue;
        }

        if (resp.ok) {
          const candidateHtml = await resp.text();
          lastAttemptDiagnostic = {
            source: bot.label,
            status: resp.status,
            finalUrl: respUrl,
            snippetLength: candidateHtml.length,
          };
          if (isLoginRedirect || isLoginGateHtml(candidateHtml)) {
            sawAuthGate = true;
            botStatusUpdates.push({
              botId: bot.id,
              status: 'expired',
              lastError: `Redirected to login/auth gate (${respUrl})`,
              lastCheckedAt: new Date().toISOString(),
            });
            diagnostics.push(
              `Shared Bot "${bot.label}" hit login/auth gate (HTTP ${resp.status} -> ${respUrl}, ${candidateHtml.length} chars) — failing over to next bot...`
            );
            continue;
          }

          const botGetRotation = await applyResponseCookieRotation({
            botId: bot.id,
            currentCookieHeader: bot.cookieHeader,
            sourceFingerprints: bot.sourceFingerprint ? [bot.sourceFingerprint] : [],
            headers: resp.headers,
            isAuthFailureOrRedirect: false,
          });
          bot.cookieHeader = botGetRotation.cookieHeader;

          html = candidateHtml;
          httpStatus = resp.status;
          finalUrl = respUrl;
          sawAuthGate = false;
          fetchMode = 'bot';
          activeBotUsed = bot;
          activeCookieHeaderForApi = bot.cookieHeader;
          activeBotCandidateForApi = {
            id: bot.id,
            sourceFingerprint: bot.sourceFingerprint,
          };
          botStatusUpdates.push({
            botId: bot.id,
            status: 'active',
            lastCheckedAt: new Date().toISOString(),
            ...(botGetRotation.rotated
              ? {
                  updatedCookiesEncrypted: botGetRotation.updatedCookiesEncrypted,
                  updatedCookieSummary: botGetRotation.updatedCookieSummary,
                }
              : {}),
          });
          diagnostics.push(
            `Fetched campaign page using Shared Bot "${bot.label}" (HTTP ${resp.status}, ${respUrl}, ${countCookies(
              bot.cookieHeader
            )} cookies, ${html.length} chars)`
          );
          break;
        }

        const errBody = await resp.text().catch(() => '');
        lastAttemptDiagnostic = {
          source: bot.label,
          status: resp.status,
          finalUrl: respUrl,
          snippetLength: errBody.length,
        };
        diagnostics.push(
          `Shared Bot "${bot.label}" campaign fetch returned HTTP ${resp.status} (${respUrl}, ${errBody.length} chars)`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Network error';
        lastAttemptDiagnostic = {
          source: bot.label,
          finalUrl: normalizedUrl,
          snippetLength: 0,
          error: msg,
        };
        diagnostics.push(`Shared Bot "${bot.label}" network fetch note: ${msg}`);
      }
    }
  }

  // Fallback anonymous GET only when no personal/bot session succeeded
  if (!html) {
    try {
      const resp = await fetch(normalizedUrl, {
        method: 'GET',
        headers: buildDesktopHeaders(undefined),
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
      });
      const respUrl = resp.url || normalizedUrl;
      if (resp.ok) {
        const candidateHtml = await resp.text();
        lastAttemptDiagnostic = {
          source: 'anonymous',
          status: resp.status,
          finalUrl: respUrl,
          snippetLength: candidateHtml.length,
        };
        if (isLoginOrAuthUrl(respUrl) || isLoginGateHtml(candidateHtml)) {
          sawAuthGate = true;
          diagnostics.push(
            `Anonymous GET hit login/auth gate (HTTP ${resp.status} -> ${respUrl}, ${candidateHtml.length} chars).`
          );
        } else {
          html = candidateHtml;
          httpStatus = resp.status;
          finalUrl = respUrl;
          sawAuthGate = false;
          diagnostics.push(
            `Fetched public campaign page anonymously (HTTP ${resp.status}, ${respUrl}, 0 cookies, ${html.length} chars)`
          );
        }
      } else {
        const errBody = await resp.text().catch(() => '');
        lastAttemptDiagnostic = {
          source: 'anonymous',
          status: resp.status,
          finalUrl: respUrl,
          snippetLength: errBody.length,
        };
        if (resp.status === 401 || resp.status === 403 || isLoginOrAuthUrl(respUrl)) {
          sawAuthGate = true;
        }
        diagnostics.push(
          `Initial public campaign page fetch returned HTTP ${resp.status} (${respUrl}, ${errBody.length} chars)`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error';
      lastAttemptDiagnostic = {
        source: 'anonymous',
        finalUrl: normalizedUrl,
        snippetLength: 0,
        error: msg,
      };
      diagnostics.push(`Campaign page network fetch note: ${msg}`);
    }
  }

  if (!html) {
    const diagSummary = `HTTP ${lastAttemptDiagnostic.status ?? 'network'} · ${lastAttemptDiagnostic.finalUrl} · ${lastAttemptDiagnostic.snippetLength} chars${lastAttemptDiagnostic.error ? ` · ${lastAttemptDiagnostic.error}` : ''}`;
    if (
      sawAuthGate ||
      lastAttemptDiagnostic.status === 401 ||
      lastAttemptDiagnostic.status === 403 ||
      isLoginOrAuthUrl(lastAttemptDiagnostic.finalUrl)
    ) {
      throw new Error(`${BOT_AUTH_OR_GATED_ERROR} [${diagSummary}]`);
    }
    throw new Error(`Failed to load campaign page [${diagSummary}]`);
  }

  let isolated = isolateTargetCampaignContent(html, crCampaignId);

  // If Next.js returned a client-rendered 200 OK shell without embedded campaign JSON in HTML,
  // query Next.js RSC / _next/data / Campaign JSON API using Bearer JWT + full Cookie headers.
  const extraApiPayloads: string[] = [];
  if (
    !isolated.matchedTargetNode &&
    (!isolated.rulesText || stripHtmlToText(isolated.isolatedHtml).length < 150)
  ) {
    const apiCandidates: { url: string; headers: Record<string, string>; label: string }[] = [];
    if (isolated.nextBuildId) {
      apiCandidates.push({
        url: `https://contentrewards.com/_next/data/${encodeURIComponent(isolated.nextBuildId)}/c/campaigns/${encodeURIComponent(crCampaignId)}.json`,
        headers: buildDesktopHeaders(activeCookieHeaderForApi, {
          Accept: 'application/json',
        }),
        label: '_next/data',
      });
    }
    apiCandidates.push(
      {
        url: `https://contentrewards.com/api/campaigns/${encodeURIComponent(crCampaignId)}`,
        headers: buildDesktopHeaders(activeCookieHeaderForApi, {
          Accept: 'application/json',
        }),
        label: 'campaign API',
      },
      {
        url: normalizedUrl,
        headers: buildDesktopHeaders(activeCookieHeaderForApi, {
          Accept: 'text/x-component, application/json, text/html',
          RSC: '1',
          'Next-Router-State-Tree': buildNextRouterStateTree(crCampaignId),
        }),
        label: 'Next.js RSC',
      }
    );

    for (const candidate of apiCandidates) {
      try {
        const apiResp = await fetch(candidate.url, {
          method: 'GET',
          headers: candidate.headers,
          redirect: 'follow',
          signal: AbortSignal.timeout(6000),
        });
        if (!apiResp.ok || isLoginOrAuthUrl(apiResp.url)) continue;
        const apiBody = await apiResp.text();
        if (!apiBody || apiBody.length < 20 || isLoginGateHtml(apiBody)) continue;

        if (activeBotCandidateForApi && activeCookieHeaderForApi) {
          const rot = await applyResponseCookieRotation({
            botId: activeBotCandidateForApi.id,
            currentCookieHeader: activeCookieHeaderForApi,
            sourceFingerprints: activeBotCandidateForApi.sourceFingerprint
              ? [activeBotCandidateForApi.sourceFingerprint]
              : [],
            headers: apiResp.headers,
            isAuthFailureOrRedirect: false,
            userId: params.userId,
          });
          activeCookieHeaderForApi = rot.cookieHeader;
        }

        extraApiPayloads.push(apiBody);
        diagnostics.push(
          `Supplemented Next.js client shell via ${candidate.label} (HTTP ${apiResp.status}, ${apiBody.length} chars)`
        );
        const reIsolated = isolateTargetCampaignContent(html, crCampaignId, extraApiPayloads);
        if (reIsolated.matchedTargetNode) {
          isolated = reIsolated;
          break;
        }
        isolated = reIsolated;
      } catch {
        // Non-fatal; proceed with extracted HTML/Next.js payload + Gemini
      }
    }
  }

  const materialsTextForExtraction = [
    isolated.isolatedHtml,
    isolated.summary || '',
    isolated.rulesText || '',
    isolated.nextjsPayloadText || '',
    ...isolated.extractedUrls,
  ]
    .filter(Boolean)
    .join('\n');
  let materials = extractMaterialsFromHtml(
    materialsTextForExtraction,
    fetchMode === 'bot' ? 'Campaign page (after join)' : 'Campaign page'
  );
  let materialsLocked = detectMaterialsLocked(isolated.isolatedHtml, materials, false);
  let usedBotAutoJoin = false;

  const autoJoinCandidates: DecryptedBotCandidate[] = [
    ...(personalCookies
      ? [
          {
            id: 'personal_user_cookie',
            label: 'Saved Session Cookie',
            cookieHeader: personalCookies,
            status: 'active' as const,
            sourceFingerprint: personalSourceFingerprint,
          },
        ]
      : []),
    ...botCandidates,
  ];

  // Backend Session Auto-Join fallback with automatic failover
  if (
    materialsLocked &&
    params.systemConfig.auto_join_enabled !== false &&
    autoJoinCandidates.length > 0
  ) {
    const orderedJoinBots = activeBotUsed
      ? [activeBotUsed, ...autoJoinCandidates.filter((b) => b.id !== activeBotUsed!.id)]
      : autoJoinCandidates;

    const detectedHash = await resolveJoinActionHash(html);
    const candidateHashes = Array.from(
      new Set([VERIFIED_JOIN_ACTION_FALLBACK, detectedHash])
    );
    const payloads = [
      JSON.stringify([crCampaignId]),
      JSON.stringify([{ campaignId: crCampaignId }]),
    ];

    for (const bot of orderedJoinBots) {
      diagnostics.push(
        `Materials locked behind Join/Apply wall — triggering Next.js Server Action POST auto-join with "${bot.label}" (${countCookies(
          bot.cookieHeader
        )} cookies)...`
      );

      let joinOk = false;
      let usedHash = candidateHashes[0];
      let lastJoinStatus: number | string = 'no response';
      let effectiveBotCookies = bot.cookieHeader;
      let hitFailoverStatus = false;
      let postRotationResult:
        | { updatedCookiesEncrypted?: string; updatedCookieSummary?: string }
        | undefined;

      outerJoin: for (const actionHash of candidateHashes) {
        const actionHeaders = buildDesktopHeaders(bot.cookieHeader, {
          accept: 'text/x-component',
          'content-type': 'text/plain;charset=UTF-8',
          'next-action': actionHash,
          'next-router-state-tree': buildNextRouterStateTree(crCampaignId),
          origin: 'https://contentrewards.com',
          referer: normalizedUrl,
        });

        for (const body of payloads) {
          try {
            const joinResp = await fetch(normalizedUrl, {
              method: 'POST',
              headers: actionHeaders,
              body,
              signal: AbortSignal.timeout(15000),
            });
            lastJoinStatus = joinResp.status;

            if (
              joinResp.status === 401 ||
              joinResp.status === 403 ||
              joinResp.status === 429
            ) {
              if (joinResp.status === 401 || joinResp.status === 403) sawAuthGate = true;
              const failStatus: BotSessionEntry['status'] =
                joinResp.status === 429 ? 'rate_limited' : 'expired';
              botStatusUpdates.push({
                botId: bot.id,
                status: failStatus,
                lastError: `HTTP ${joinResp.status} during auto-join POST`,
                lastCheckedAt: new Date().toISOString(),
              });
              diagnostics.push(
                `Bot "${bot.label}" rejected auto-join (HTTP ${joinResp.status}); rotating to next available bot...`
              );
              hitFailoverStatus = true;
              break outerJoin;
            }

            if (joinResp.ok) {
              const joinRotation = await applyResponseCookieRotation({
                botId: bot.id,
                currentCookieHeader: effectiveBotCookies,
                sourceFingerprints: bot.sourceFingerprint ? [bot.sourceFingerprint] : [],
                headers: joinResp.headers,
                isAuthFailureOrRedirect: isLoginOrAuthUrl(joinResp.url),
                userId: params.userId,
              });
              effectiveBotCookies = joinRotation.cookieHeader;
              bot.cookieHeader = effectiveBotCookies;
              if (joinRotation.rotated) {
                postRotationResult = {
                  updatedCookiesEncrypted: joinRotation.updatedCookiesEncrypted,
                  updatedCookieSummary: joinRotation.updatedCookieSummary,
                };
              }
              joinOk = true;
              usedHash = actionHash;
              break outerJoin;
            }
          } catch (err) {
            lastJoinStatus = err instanceof Error ? err.message : 'network error';
          }
        }
      }

      if (joinOk) {
        usedBotAutoJoin = true;
        fetchMode = 'bot';
        botStatusUpdates.push({
          botId: bot.id,
          status: 'active',
          lastCheckedAt: new Date().toISOString(),
          incrementSuccess: true,
          ...(postRotationResult || {}),
        });
        diagnostics.push(
          `Shared Bot "${bot.label}" Server Action POST -> HTTP ${lastJoinStatus} (action ${usedHash.slice(
            0,
            10
          )}...), waiting 2s before re-fetching...`
        );
        await sleep(2000);
        try {
          const unlockedResp = await fetch(normalizedUrl, {
            method: 'GET',
            headers: buildDesktopHeaders(effectiveBotCookies),
            redirect: 'follow',
            signal: AbortSignal.timeout(15000),
          });
          if (unlockedResp.ok) {
            const refreshedHtml = await unlockedResp.text();
            if (!isLoginOrAuthUrl(unlockedResp.url) && !isLoginGateHtml(refreshedHtml)) {
              const postJoinGetRotation = await applyResponseCookieRotation({
                botId: bot.id,
                currentCookieHeader: effectiveBotCookies,
                sourceFingerprints: bot.sourceFingerprint ? [bot.sourceFingerprint] : [],
                headers: unlockedResp.headers,
                isAuthFailureOrRedirect: false,
                userId: params.userId,
              });
              effectiveBotCookies = postJoinGetRotation.cookieHeader;
              bot.cookieHeader = effectiveBotCookies;
              if (postJoinGetRotation.rotated) {
                botStatusUpdates.push({
                  botId: bot.id,
                  status: 'active',
                  lastCheckedAt: new Date().toISOString(),
                  updatedCookiesEncrypted: postJoinGetRotation.updatedCookiesEncrypted,
                  updatedCookieSummary: postJoinGetRotation.updatedCookieSummary,
                });
              }

              html = refreshedHtml;
              httpStatus = unlockedResp.status;
              finalUrl = unlockedResp.url || normalizedUrl;
              sawAuthGate = false;
              isolated = isolateTargetCampaignContent(html, crCampaignId, extraApiPayloads);
              materials = extractMaterialsFromHtml(
                [
                  isolated.isolatedHtml,
                  isolated.summary || '',
                  isolated.rulesText || '',
                  isolated.nextjsPayloadText || '',
                  ...isolated.extractedUrls,
                ]
                  .filter(Boolean)
                  .join('\n'),
                'Campaign page (after join)'
              );
              materialsLocked = detectMaterialsLocked(isolated.isolatedHtml, materials, true);
              diagnostics.push(
                `Re-fetched unlocked campaign page with Shared Bot "${bot.label}" (${countCookies(
                  effectiveBotCookies
                )} cookies, ${materials.length} material link(s) found)`
              );
            }
          }
        } catch {
          diagnostics.push('Re-fetch after Shared Bot join timed out');
        }
        break;
      } else if (!hitFailoverStatus) {
        diagnostics.push(
          `Shared Bot "${bot.label}" auto-join POST did not succeed (last status: ${lastJoinStatus})`
        );
      }
    }
  }

  const meta = extractTitleAndMetaFromHtml(html, crCampaignId, isolated);
  const htmlEconomics = extractCampaignEconomicsFromHtml(isolated.isolatedHtml);
  const totalBudget =
    isolated.nextjsEconomics?.totalBudget !== undefined &&
    isolated.nextjsEconomics.totalBudget > 0
      ? isolated.nextjsEconomics.totalBudget
      : htmlEconomics.totalBudget;
  const spentBudget =
    isolated.nextjsEconomics?.spentBudget !== undefined &&
    isolated.nextjsEconomics.spentBudget >= 0
      ? isolated.nextjsEconomics.spentBudget
      : htmlEconomics.spentBudget;
  const campaignTotalViews =
    isolated.nextjsEconomics?.campaignTotalViews !== undefined &&
    isolated.nextjsEconomics.campaignTotalViews >= 0
      ? isolated.nextjsEconomics.campaignTotalViews
      : htmlEconomics.campaignTotalViews;
  const impliedTopClipViews =
    isolated.nextjsEconomics?.impliedTopClipViews !== undefined &&
    isolated.nextjsEconomics.impliedTopClipViews > 0
      ? isolated.nextjsEconomics.impliedTopClipViews
      : htmlEconomics.impliedTopClipViews;
  const budgetRemainingVal =
    isolated.nextjsEconomics?.budgetRemaining !== undefined &&
    isolated.nextjsEconomics.budgetRemaining >= 0
      ? isolated.nextjsEconomics.budgetRemaining
      : htmlEconomics.budgetRemaining;
  const budgetRemainingPercentVal =
    isolated.nextjsEconomics?.budgetRemainingPercent !== undefined &&
    isolated.nextjsEconomics.budgetRemainingPercent >= 0
      ? isolated.nextjsEconomics.budgetRemainingPercent
      : htmlEconomics.budgetRemainingPercent;

  const economics = {
    cpmRate:
      isolated.nextjsEconomics?.cpmRate !== undefined && isolated.nextjsEconomics.cpmRate > 0
        ? isolated.nextjsEconomics.cpmRate
        : htmlEconomics.cpmRate,
    maxPayoutPerClip:
      isolated.nextjsEconomics?.maxPayoutPerClip !== undefined &&
      isolated.nextjsEconomics.maxPayoutPerClip > 0
        ? isolated.nextjsEconomics.maxPayoutPerClip
        : htmlEconomics.maxPayoutPerClip,
    ...(budgetRemainingVal !== undefined ? { budgetRemaining: budgetRemainingVal } : {}),
    ...(budgetRemainingPercentVal !== undefined
      ? { budgetRemainingPercent: budgetRemainingPercentVal }
      : {}),
    ...(totalBudget !== undefined ? { totalBudget } : {}),
    ...(spentBudget !== undefined ? { spentBudget } : {}),
    ...(campaignTotalViews !== undefined ? { campaignTotalViews } : {}),
    ...(impliedTopClipViews !== undefined ? { impliedTopClipViews } : {}),
  };

  const pageText = [
    isolated.title ? `Campaign Title: ${isolated.title}` : '',
    isolated.summary ? `Summary: ${isolated.summary}` : '',
    isolated.rulesText ? `Embedded Rules:\n${isolated.rulesText}` : '',
    isolated.hashtags.length > 0 ? `Embedded Hashtags: ${isolated.hashtags.join(', ')}` : '',
    isolated.endDate ? `Cutoff Date: ${isolated.endDate}` : '',
    stripHtmlToText(isolated.isolatedHtml).slice(0, 10_000),
    isolated.nextjsPayloadText
      ? `Next.js Payload:\n${isolated.nextjsPayloadText}`
      : '',
  ]
    .filter(Boolean)
    .join('\n')
    .trim();

  const payoutText = [
    pageText
      .split('\n')
      .filter((line) =>
        /(?:\$|cpm|rpm|payout|budget|launched|created|started|remaining|cutoff|deadline|per\s+1k|1,000)/i.test(
          line
        )
      )
      .slice(0, 20)
      .join('\n'),
    economics.cpmRate ? `Detected CPM hint: $${economics.cpmRate.toFixed(2)}` : '',
    economics.budgetRemaining
      ? `Detected remaining budget hint: $${economics.budgetRemaining}`
      : '',
    meta.startDate ? `Detected ISO startDate hint: ${meta.startDate}` : '',
    meta.endDate ? `Detected ISO cutoff/endDate hint: ${meta.endDate}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const docMaterials = materials.filter((m) => m.type === 'Doc');
  const fetchedDocsForGemini: {
    url: string;
    sourceLabel: 'Google Doc' | 'Notion';
    text: string;
    candidateUrls: string[];
  }[] = [];

  let docAuthBlocked = false;
  for (const docMat of docMaterials) {
    const docResult = await fetchExternalRuleDoc(docMat.url);
    if (docResult && docResult.text.length > 0) {
      docMat.docReadStatus = 'read';
      docMat.docCharCount = docResult.charCount;
      materialsLocked = false;
      diagnostics.push(
        `Read ${docResult.sourceLabel} brief (${docResult.charCount} chars) from ${docMat.url}`
      );

      const nestedMats = extractMaterialsFromHtml(
        `${docResult.text}\n${docResult.rawHtml || ''}`,
        docResult.sourceLabel
      );
      for (const nm of nestedMats) {
        if (!materials.some((existing) => existing.url === nm.url)) {
          materials.push(nm);
        }
      }

      fetchedDocsForGemini.push({
        url: docMat.url,
        sourceLabel: docResult.sourceLabel,
        text: docResult.text,
        candidateUrls: nestedMats.map((m) => m.url),
      });
    } else {
      docMat.docReadStatus = 'not_read';
      if (docResult?.authBlocked) {
        docAuthBlocked = true;
      }
      diagnostics.push(
        docResult?.authBlocked
          ? `External doc ${docMat.url} returned HTTP 401/403 (auth required)`
          : `External doc ${docMat.url} is private or could not be fetched`
      );
    }
  }

  geminiCallCount += 1;
  const aiAnalysis = await analyzeCampaignWithGemini({
    rawTitle: meta.title,
    description: meta.summary,
    payoutText,
    pageText,
    docTexts: fetchedDocsForGemini,
    pageCandidateUrls: Array.from(
      new Set([...materials.map((m) => m.url), ...isolated.extractedUrls])
    ),
    fallbackStartDate: meta.startDate,
  });

  diagnostics.push(
    `Gemini (gemini-3.5-flash-lite) parsed campaign entities (${
      aiAnalysis.subjectEntities.join(', ') || 'none'
    }) and ${aiAnalysis.searchQueries.length} surgical search querie(s)`
  );

  if (typeof aiAnalysis.cpmRateNumber === 'number' && aiAnalysis.cpmRateNumber > 0) {
    economics.cpmRate = aiAnalysis.cpmRateNumber;
  }

  for (const asset of aiAnalysis.sourceAssets) {
    if (!materials.some((existing) => existing.url === asset.url)) {
      materials.push(asset);
    }
  }

  const mergedHashtags = sanitizeHashtagList([
    ...aiAnalysis.mandatoryHashtags,
    ...isolated.hashtags,
  ]);

  const deterministicCorpus = [
    isolated.summary || '',
    isolated.rulesText || '',
    stripHtmlToText(isolated.isolatedHtml),
    ...fetchedDocsForGemini.map((d) => d.text),
  ]
    .filter(Boolean)
    .join('\n');
  const deterministicRules = extractRulesDeterministically(
    deterministicCorpus,
    'Campaign brief'
  );

  const geminiRulesPartial: Partial<CampaignRules> = {
    aiBanned: aiAnalysis.aiBanned,
    aiBanReasons: aiAnalysis.aiBanReasons,
    mandatoryHashtags: mergedHashtags,
    requiredPhrases: aiAnalysis.requiredPhrases,
    requiredHandles: aiAnalysis.requiredHandles,
    requiredBioUrls: aiAnalysis.requiredBioUrls,
    ...(aiAnalysis.bioRuleText || aiAnalysis.requiredBioUrls[0]?.url
      ? {
          bioRule: {
            ...(aiAnalysis.bioRuleText ? { requiredBioText: aiAnalysis.bioRuleText } : {}),
            ...(aiAnalysis.requiredBioUrls[0]?.url
              ? { requiredBioUrl: aiAnalysis.requiredBioUrls[0].url }
              : {}),
          },
        }
      : {}),
    ...(aiAnalysis.pinnedCommentRule
      ? { pinnedCommentRule: aiAnalysis.pinnedCommentRule }
      : {}),
    ...(aiAnalysis.groupLinks?.length ? { groupLinks: aiAnalysis.groupLinks } : {}),
    ...(aiAnalysis.exampleCaptions?.length
      ? { exampleCaptions: aiAnalysis.exampleCaptions }
      : {}),
    contentRules: aiAnalysis.cleanRules,
    prohibitedContent: aiAnalysis.prohibited,
    otherRequirements: [],
  };

  const mergedWithDeterministics = mergeRules(
    {
      ...deterministicRules,
      // Prefer Gemini's cleaner rules/hashtags over raw HTML heuristics while inheriting bioRule/exampleCaptions/pinnedCommentRule/groupLinks
      contentRules: [],
      prohibitedContent: [],
      otherRequirements: [],
      mandatoryHashtags: [],
    },
    geminiRulesPartial
  );
  const rules: CampaignRules = {
    ...mergedWithDeterministics,
    aiBanned: aiAnalysis.aiBanned || Boolean(deterministicRules.aiBanned),
    aiBanReasons: Array.from(
      new Set([
        ...aiAnalysis.aiBanReasons,
        ...(deterministicRules.aiBanReasons || []),
      ])
    ),
    contentRules:
      aiAnalysis.cleanRules.length > 0
        ? aiAnalysis.cleanRules
        : deterministicRules.contentRules || [],
    prohibitedContent:
      aiAnalysis.prohibited.length > 0
        ? aiAnalysis.prohibited
        : deterministicRules.prohibitedContent || [],
  };

  const finalTitle = aiAnalysis.campaignTitle || meta.title;
  const finalStartDate = aiAnalysis.startDate || meta.startDate;
  const finalStartDateIsApprox = aiAnalysis.startDate ? false : meta.startDateIsApprox;

  const validated = validateCampaignBriefState({
    html,
    crCampaignId,
    sawAuthGate,
    httpStatus,
    finalUrl,
    nextjsPayloadLength: isolated.nextjsPayloadText?.length ?? 0,
    isolated,
    metaTitle: finalTitle,
    metaSummary: meta.summary,
    rules,
    docMaterials,
    materialsLocked,
  });

  const hasExtractedCoreRules =
    rules.aiBanned ||
    rules.mandatoryHashtags.length > 0 ||
    rules.requiredPhrases.length > 0 ||
    (rules.requiredHandles?.length ?? 0) > 0 ||
    rules.requiredBioUrls.length > 0 ||
    Boolean(rules.bioRule?.requiredBioText) ||
    Boolean(rules.pinnedCommentRule) ||
    (rules.groupLinks?.length ?? 0) > 0 ||
    rules.contentRules.length > 0 ||
    rules.prohibitedContent.length > 0 ||
    rules.otherRequirements.length > 0;
  const hasExtractedCoreDescription =
    validated.finalSummary.trim().length >= 25 &&
    !isGenericSiteShellCopy(validated.finalSummary, crCampaignId, finalTitle);
  const coreBriefFailed = !hasExtractedCoreRules || !hasExtractedCoreDescription;
  const cookieBlocked = Boolean(
    sawAuthGate || docAuthBlocked || (materialsLocked && coreBriefFailed)
  );
  if (!cookieBlocked) {
    materialsLocked = false;
  }

  const allowedPlatforms = extractAllowedPlatforms({
    payoutCardPlatforms: isolated.payoutCardPlatforms,
    structuredPlatforms: isolated.structuredPlatforms,
    platformBadgeHints: isolated.platformBadgeHints,
    rulesTexts: [
      ...rules.contentRules.map((r) => r.text),
      ...rules.prohibitedContent.map((r) => r.text),
      isolated.rulesText || '',
    ],
    summaryText: validated.finalSummary,
    docTexts: fetchedDocsForGemini.map((d) => d.text),
    geminiPlatforms: aiAnalysis.allowedPlatforms,
  });

  diagnostics.push(`Allowed platforms: ${allowedPlatforms.join(', ')}`);

  const docExampleUrls = extractDocExampleUrls(fetchedDocsForGemini.map((d) => d.text));
  const combinedJsonNodes = [
    ...(isolated.matchedNodeObj ? [isolated.matchedNodeObj] : []),
    ...(isolated.parsedJsonObjects || []),
  ];
  const embeddedTopVideoUrls = extractContentRewardsEmbeddedTopVideoUrls(
    html,
    combinedJsonNodes,
    docExampleUrls
  );
  const harvestedCreatorHandles = extractHarvestedCreatorHandles(
    embeddedTopVideoUrls,
    combinedJsonNodes
  );
  if (embeddedTopVideoUrls.length > 0) {
    diagnostics.push(
      `Extracted ${embeddedTopVideoUrls.length} embedded Top Video URL(s) from Content Rewards page: ${embeddedTopVideoUrls.slice(0, 3).join(', ')}`
    );
  }
  if (harvestedCreatorHandles.length > 0) {
    diagnostics.push(
      `Harvested ${harvestedCreatorHandles.length} clipper handle(s) from Top Videos: ${harvestedCreatorHandles.slice(0, 5).join(', ')}`
    );
  }

  return {
    normalizedUrl,
    crCampaignId,
    title: finalTitle,
    summary: validated.finalSummary,
    startDate: finalStartDate,
    startDateIsApprox: finalStartDateIsApprox,
    endDate: meta.endDate,
    materialsLocked,
    cookieBlocked,
    docAuthBlocked,
    usedBotAutoJoin,
    diagnostics,
    materials,
    rules,
    allowedPlatforms,
    promotedEntities: aiAnalysis.promotedEntities || [],
    entitySearchTerms: aiAnalysis.entitySearchTerms || [],
    entityHashtags: aiAnalysis.entityHashtags || [],
    broadCategories: aiAnalysis.broadCategories || [],
    subjectEntities: aiAnalysis.subjectEntities,
    searchQueries: aiAnalysis.searchQueries,
    strictMatchTerms: aiAnalysis.strictMatchTerms,
    searchStrategy: aiAnalysis.searchStrategy,
    embeddedTopVideoUrls,
    harvestedCreatorHandles,
    cpmRateText: aiAnalysis.cpmRateText,
    economics,
    botStatusUpdates,
    geminiCallCount,
  };
}

export function validateCampaignBriefState(params: {
  html: string;
  crCampaignId: string;
  sawAuthGate?: boolean;
  httpStatus?: number;
  finalUrl?: string;
  nextjsPayloadLength?: number;
  isolated: IsolatedCampaignPayload;
  metaTitle: string;
  metaSummary: string;
  rules: CampaignRules;
  docMaterials: ProvidedMaterial[];
  materialsLocked: boolean;
}): { finalSummary: string } {
  const {
    html,
    crCampaignId,
    sawAuthGate,
    httpStatus,
    finalUrl,
    nextjsPayloadLength,
    isolated,
    metaTitle,
    metaSummary,
    rules,
    docMaterials,
    materialsLocked,
  } = params;

  const hasReadDoc = docMaterials.some((d) => d.docReadStatus === 'read');
  const hasRuleSignals =
    hasReadDoc ||
    rules.mandatoryHashtags.length > 0 ||
    rules.requiredPhrases.length > 0 ||
    rules.requiredBioUrls.length > 0 ||
    (rules.requiredHandles?.length ?? 0) > 0 ||
    rules.contentRules.length > 0 ||
    rules.prohibitedContent.length > 0;
  const hasRealTitle =
    metaTitle !== `Campaign ${crCampaignId}` &&
    !isGenericSiteShellCopy(metaTitle, crCampaignId, metaTitle);
  const hasUsableSummary =
    metaSummary.trim().length >= 25 &&
    !isGenericSiteShellCopy(metaSummary, crCampaignId, metaTitle);

  const isHttpAuthFailure = httpStatus === 401 || httpStatus === 403;
  const isAuthRedirect = isLoginOrAuthUrl(finalUrl);
  const isLoginDomGate = isLoginGateHtml(html);

  if (sawAuthGate || isHttpAuthFailure || isAuthRedirect || isLoginDomGate) {
    if (httpStatus !== undefined || finalUrl) {
      throw new Error(
        `${BOT_AUTH_OR_GATED_ERROR} [HTTP ${httpStatus ?? 'unknown'} · ${
          finalUrl || `https://contentrewards.com/c/campaigns/${crCampaignId}`
        } · ${html.length} chars]`
      );
    }
    throw new Error(BOT_AUTH_OR_GATED_ERROR);
  }

  // If HTTP 200 OK succeeded (non-login page), allow brief completion whenever any real brief signal exists
  if (httpStatus !== undefined && httpStatus >= 200 && httpStatus < 300) {
    const hasAnyUsefulData =
      hasUsableSummary ||
      hasRuleSignals ||
      hasRealTitle ||
      isolated.matchedTargetNode ||
      hasReadDoc;
    if (!hasAnyUsefulData) {
      throw new Error(
        `Campaign brief extraction failed [HTTP ${httpStatus} · ${
          finalUrl || `https://contentrewards.com/c/campaigns/${crCampaignId}`
        } · ${html.length} chars HTML · ${nextjsPayloadLength ?? 0} chars Next.js payload] — page returned 200 OK but contained no extractable title, summary, or rules.`
      );
    }
  } else if (
    (!hasUsableSummary && !hasRuleSignals) ||
    (!hasRealTitle && !isolated.matchedTargetNode && !hasReadDoc) ||
    (materialsLocked && !hasReadDoc && !hasRuleSignals && !hasUsableSummary)
  ) {
    throw new Error(BOT_AUTH_OR_GATED_ERROR);
  }

  const finalSummary = hasUsableSummary
    ? metaSummary.trim()
    : [
        metaTitle,
        metaSummary.trim(),
        rules.contentRules[0]?.text,
        rules.requiredPhrases[0]?.text
          ? `Required caption: "${rules.requiredPhrases[0].text}"`
          : undefined,
      ]
        .filter(Boolean)
        .join(' — ');

  return { finalSummary };
}

function inferCategoryTagFromCatalogText(
  rawCategory: unknown,
  title: string,
  summary: string
): string {
  if (typeof rawCategory === 'string' && rawCategory.trim()) {
    const clean = decodeHtmlAndEscapes(rawCategory).replace(/\s+/g, ' ').trim();
    if (clean.length >= 2 && clean.length <= 40) return clean;
  }
  if (Array.isArray(rawCategory) && typeof rawCategory[0] === 'string' && rawCategory[0].trim()) {
    const clean = decodeHtmlAndEscapes(rawCategory[0]).replace(/\s+/g, ' ').trim();
    if (clean.length >= 2 && clean.length <= 40) return clean;
  }
  const combined = `${title} ${summary}`.toLowerCase();
  if (/\b(podcast|standup|interview|comedy|roast|netflix|special)\b/.test(combined)) {
    return 'Podcasts & Comedy';
  }
  if (/\b(gta|fortnite|minecraft|roblox|gaming|stream|twitch|esports)\b/.test(combined)) {
    return 'Gaming';
  }
  if (/\b(ugc|app|saas|software|ai\b|tool|mobile|download)\b/.test(combined)) {
    return 'UGC & Apps';
  }
  if (/\b(finance|crypto|trading|business|startup|ecommerce|invest)\b/.test(combined)) {
    return 'Finance & Business';
  }
  if (/\b(nba|nfl|ufc|mma|fitness|gym|sports|athlete)\b/.test(combined)) {
    return 'Sports & Fitness';
  }
  if (/\b(beauty|skincare|fashion|lifestyle|wellness|glow)\b/.test(combined)) {
    return 'Lifestyle & Beauty';
  }
  if (/\b(music|song|album|artist|rapper|concert)\b/.test(combined)) {
    return 'Music & Entertainment';
  }
  return 'Creator Clips';
}

function collectCatalogCampaignNodes(
  root: unknown,
  out: Record<string, unknown>[],
  depth = 0,
  seenObjects = new Set<object>()
): void {
  if (!root || typeof root !== 'object' || depth > 14 || out.length >= 160) return;
  if (seenObjects.has(root)) return;
  seenObjects.add(root);

  if (Array.isArray(root)) {
    for (const item of root) {
      collectCatalogCampaignNodes(item, out, depth + 1, seenObjects);
    }
    return;
  }

  const obj = root as Record<string, unknown>;
  const rawId = obj.slug ?? obj.campaignSlug ?? obj.crCampaignId ?? obj.id ?? obj.campaignId ?? obj.url;
  const rawTitle = obj.title ?? obj.name ?? obj.campaignTitle;

  const hasValidId =
    typeof rawId === 'string' &&
    rawId.trim().length >= 3 &&
    !/\s/.test(rawId.trim().replace(/^https?:\/\/[^/]+\/c\/campaigns\//i, ''));
  const hasTitle = typeof rawTitle === 'string' && rawTitle.trim().length >= 3;
  const hasCampaignMeta =
    obj.cpm !== undefined ||
    obj.cpmRate !== undefined ||
    obj.cpm_rate !== undefined ||
    obj.cpmCents !== undefined ||
    obj.ratePer1k !== undefined ||
    obj.rewardPer1k !== undefined ||
    obj.budget !== undefined ||
    obj.totalBudget !== undefined ||
    obj.budgetRemaining !== undefined ||
    obj.remainingBudget !== undefined ||
    obj.remaining_budget !== undefined ||
    obj.platforms !== undefined ||
    obj.allowedPlatforms !== undefined ||
    obj.supportedPlatforms !== undefined ||
    obj.category !== undefined ||
    obj.categoryTag !== undefined ||
    obj.startDate !== undefined ||
    obj.cutoffDate !== undefined;

  if (hasValidId && hasTitle && hasCampaignMeta) {
    out.push(obj);
  }

  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      collectCatalogCampaignNodes(val, out, depth + 1, seenObjects);
    }
  }
}

function normalizeDiscoveredCatalogNode(
  node: Record<string, unknown>
): DiscoveredCatalogCampaign | null {
  const statusStr = String(node.status ?? node.state ?? '').trim().toLowerCase();
  if (
    statusStr &&
    ['ended', 'paused', 'closed', 'completed', 'inactive', 'archived', 'draft', 'rejected'].includes(
      statusStr
    )
  ) {
    return null;
  }
  if (node.isActive === false || node.active === false || node.archived === true) {
    return null;
  }

  const rawIdentifier =
    (typeof node.slug === 'string' && node.slug.trim()) ||
    (typeof node.campaignSlug === 'string' && node.campaignSlug.trim()) ||
    (typeof node.crCampaignId === 'string' && node.crCampaignId.trim()) ||
    (typeof node.url === 'string' &&
      node.url.match(/\/campaigns\/([a-zA-Z0-9_-]+)/i)?.[1]) ||
    (typeof node.id === 'string' && node.id.trim()) ||
    (typeof node.campaignId === 'string' && node.campaignId.trim()) ||
    '';

  const cleanId = rawIdentifier
    .replace(/^.*\/campaigns\//i, '')
    .split(/[?#]/)[0]
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .trim();

  if (!cleanId || cleanId.length < 3) return null;

  const rawTitle = String(node.title ?? node.name ?? node.campaignTitle ?? '').trim();
  const title = decodeHtmlAndEscapes(rawTitle).replace(/\s+/g, ' ').trim();
  if (!title || isGenericSiteShellCopy(title, cleanId, title)) return null;

  const rawSummary = String(
    node.summary ?? node.description ?? node.brief ?? node.overview ?? ''
  )
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const summary =
    rawSummary && !isGenericSiteShellCopy(rawSummary, cleanId, title)
      ? decodeHtmlAndEscapes(rawSummary).slice(0, 220)
      : undefined;

  const econ = extractNodeEconomicsAndDates(node);
  const cpmRate =
    typeof econ.economics.cpmRate === 'number' && econ.economics.cpmRate > 0
      ? Number(econ.economics.cpmRate.toFixed(2))
      : 0;

  const parsedTotal =
    parseJsonNumberField(
      node.totalBudget ?? node.budget ?? node.poolSize ?? node.allocatedBudget
    ) ?? 0;
  const remainingBudget =
    typeof econ.economics.budgetRemaining === 'number'
      ? Number(Math.max(0, econ.economics.budgetRemaining).toFixed(2))
      : parsedTotal > 0
      ? Number(parsedTotal.toFixed(2))
      : 0;
  const totalBudget =
    parsedTotal > 0
      ? Number(Math.max(parsedTotal, remainingBudget).toFixed(2))
      : remainingBudget;

  let budgetLeftPct =
    typeof econ.economics.budgetRemainingPercent === 'number'
      ? Math.max(0, Math.min(100, Math.round(econ.economics.budgetRemainingPercent)))
      : totalBudget > 0
      ? Math.max(0, Math.min(100, Math.round((remainingBudget / totalBudget) * 100)))
      : 0;
  if (budgetLeftPct === 0 && remainingBudget > 0 && totalBudget === remainingBudget) {
    budgetLeftPct = 100;
  }

  const rawPlatforms =
    node.allowedPlatforms ??
    node.platforms ??
    node.supportedPlatforms ??
    node.socialPlatforms ??
    node.platform;
  const structuredPlatforms = Array.isArray(rawPlatforms)
    ? rawPlatforms
    : typeof rawPlatforms === 'string' && rawPlatforms.trim()
    ? rawPlatforms.split(/[,/&]+/).map((s) => s.trim()).filter(Boolean)
    : undefined;

  const allowedPlatforms = extractAllowedPlatforms({
    structuredPlatforms,
    rulesTexts: [
      ...flattenRuleValue(node.rules),
      ...flattenRuleValue(node.requirements),
    ],
    summaryText: `${title} ${summary || ''}`,
  });

  const categoryTag = inferCategoryTagFromCatalogText(
    node.categoryTag ?? node.category ?? node.niche ?? node.tag ?? node.tags,
    title,
    summary || ''
  );

  const rawTags = [
    ...(Array.isArray(node.mandatoryHashtags) ? node.mandatoryHashtags : []),
    ...(Array.isArray(node.hashtags) ? node.hashtags : []),
    ...(Array.isArray(node.requiredHashtags) ? node.requiredHashtags : []),
  ].filter((h): h is string => typeof h === 'string');
  const mandatoryHashtags = sanitizeHashtagList(rawTags).slice(0, 6);

  const combinedCopy = `${title} ${summary || ''} ${flattenRuleValue(node.rules).join(' ')}`;
  const aiBanned =
    Boolean(node.aiBanned) ||
    /\b(?:no\s+(?:generative\s+)?ai|ai\s+banned|original\s+(?:creator\s+)?footage\s+only)\b/i.test(
      combinedCopy
    );

  const startDateCutoff =
    parseIsoDateField(
      node.startDateCutoff ??
        node.cutoffDate ??
        node.startDate ??
        node.launchedAt ??
        node.startsAt
    ) || econ.startDate;

  return {
    id: cleanId,
    title,
    url: `https://contentrewards.com/c/campaigns/${cleanId}`,
    cpmRate,
    remainingBudget,
    totalBudget,
    budgetLeftPct,
    allowedPlatforms,
    categoryTag,
    ...(startDateCutoff ? { startDateCutoff } : {}),
    ...(summary ? { summary } : {}),
    ...(aiBanned ? { aiBanned } : {}),
    ...(mandatoryHashtags.length > 0 ? { mandatoryHashtags } : {}),
    source: 'live',
  };
}

export function extractDiscoveredCatalogFromHtml(
  html: string,
  extraJsonPayloads: unknown[] = []
): DiscoveredCatalogCampaign[] {
  const byId = new Map<string, DiscoveredCatalogCampaign>();
  const addItem = (item: DiscoveredCatalogCampaign | null) => {
    if (!item) return;
    const key = normalizeCampaignSlug(item.id);
    if (!key) return;
    const existing = byId.get(key);
    if (!existing) {
      byId.set(key, item);
      return;
    }
    byId.set(key, {
      ...existing,
      ...item,
      cpmRate: item.cpmRate > 0 ? item.cpmRate : existing.cpmRate,
      remainingBudget:
        item.remainingBudget > 0 ? item.remainingBudget : existing.remainingBudget,
      totalBudget: item.totalBudget > 0 ? item.totalBudget : existing.totalBudget,
      budgetLeftPct:
        item.budgetLeftPct > 0 ? item.budgetLeftPct : existing.budgetLeftPct,
      startDateCutoff: item.startDateCutoff || existing.startDateCutoff,
      summary: item.summary || existing.summary,
    });
  };

  // 1. Parse structured payloads from __NEXT_DATA__, application/json, and RSC self.__next_f.push chunks
  const candidateNodes: Record<string, unknown>[] = [];
  for (const payload of extraJsonPayloads) {
    collectCatalogCampaignNodes(payload, candidateNodes);
  }

  const trimmedHtml = (html || '').trim();
  if (trimmedHtml.startsWith('{') || trimmedHtml.startsWith('[')) {
    try {
      const directJson = JSON.parse(trimmedHtml) as unknown;
      collectCatalogCampaignNodes(directJson, candidateNodes);
    } catch {
      // Ignore invalid raw JSON
    }
  }

  const chunks = extractRscFlightChunks(html || '');
  for (const chunk of chunks) {
    for (const obj of extractBalancedJsonSnippets(chunk)) {
      collectCatalogCampaignNodes(obj, candidateNodes);
    }
    // Also inspect top-level JSON arrays inside RSC flight strings (e.g. [{"id":...}])
    const arrMatch = chunk.match(/\[\s*\{[\s\S]{10,200000}\}\s*\]/);
    if (arrMatch?.[0]) {
      try {
        const parsedArr = JSON.parse(arrMatch[0]) as unknown;
        collectCatalogCampaignNodes(parsedArr, candidateNodes);
      } catch {
        // Ignore partial arrays
      }
    }
  }

  for (const node of candidateNodes) {
    addItem(normalizeDiscoveredCatalogNode(node));
  }

  // 2. Fallback HTML card parsing around /c/campaigns/<id> anchors if JSON yielded nothing
  if (byId.size === 0 && html) {
    const ids = Array.from(
      new Set(
        Array.from(html.matchAll(/\/c\/campaigns\/([a-zA-Z0-9_-]{4,64})/g)).map(
          (m) => m[1]
        )
      )
    ).slice(0, 30);

    for (const id of ids) {
      const idx = html.indexOf(id);
      const windowHtml =
        idx >= 0
          ? html.slice(Math.max(0, idx - 650), Math.min(html.length, idx + 1400))
          : '';
      const snippetText = stripHtmlToText(windowHtml).replace(/\s+/g, ' ').trim();
      const economics = extractCampaignEconomicsFromHtml(windowHtml);
      const headingMatch = windowHtml.match(
        /<(?:h2|h3|h4|span|p)[^>]*class="[^"]*(?:font-semibold|font-bold|title)[^"]*"[^>]*>([^<]{4,90})</i
      );
      const rawTitle = headingMatch?.[1]
        ? decodeHtmlAndEscapes(headingMatch[1]).replace(/\s+/g, ' ').trim()
        : '';
      const title =
        rawTitle && !isGenericSiteShellCopy(rawTitle, id, rawTitle)
          ? rawTitle
          : `Content Rewards Campaign (${id.slice(0, 8)})`;
      const allowedPlatforms = extractAllowedPlatforms({
        rulesTexts: [snippetText],
        summaryText: `${title} ${snippetText}`,
      });
      const parsedDate = parseCampaignStartDate(windowHtml);
      const totalMatch = snippetText.match(/(?:total|pool|of)\s*\$([\d,]+(?:\.\d{1,2})?)/i);
      const parsedTotal = totalMatch?.[1]
        ? Number(totalMatch[1].replace(/,/g, ''))
        : 0;
      const remainingBudget = economics.budgetRemaining ?? 0;
      const totalBudget =
        Number.isFinite(parsedTotal) && parsedTotal > 0
          ? Math.max(parsedTotal, remainingBudget)
          : economics.totalBudget && economics.totalBudget > 0
          ? economics.totalBudget
          : 0;
      const budgetLeftPct =
        typeof economics.budgetRemainingPercent === 'number' &&
        economics.budgetRemainingPercent >= 0
          ? economics.budgetRemainingPercent
          : totalBudget > 0 && remainingBudget > 0
          ? Math.round((remainingBudget / totalBudget) * 100)
          : 0;

      addItem({
        id,
        title,
        url: `https://contentrewards.com/c/campaigns/${id}`,
        cpmRate: economics.cpmRate || 0,
        remainingBudget,
        totalBudget,
        budgetLeftPct,
        allowedPlatforms,
        categoryTag: inferCategoryTagFromCatalogText(undefined, title, snippetText),
        ...(parsedDate.startDate ? { startDateCutoff: parsedDate.startDate } : {}),
        ...(snippetText ? { summary: snippetText.slice(0, 200) } : {}),
        aiBanned: /no\s+(?:generative\s+)?ai|original\s+(?:creator\s+)?footage/i.test(
          snippetText
        ),
        mandatoryHashtags: sanitizeHashtagList(
          snippetText.match(/(?:^|[\s(])(#[A-Za-z][A-Za-z0-9_]{1,32})\b/g) || []
        ).slice(0, 5),
        source: 'live',
      });
    }
  }

  return Array.from(byId.values()).slice(0, 48);
}

export interface LiveCatalogDiscoveryResult {
  campaigns: DiscoveredCatalogCampaign[];
  cookieNeedsRefresh: boolean;
  httpStatus?: number;
  error?: string;
}

export async function discoverLiveContentRewardsCatalog(
  systemConfig: SystemConfig,
  options: {
    fetchImpl?: typeof fetch;
  } = {}
): Promise<LiveCatalogDiscoveryResult> {
  const fetchFn = options.fetchImpl ?? fetch;
  const { bots } = collectBotCandidates(systemConfig);
  const candidateBot =
    bots.find((b) => b.id === 'env_contentrewards_cookie' && b.status === 'active') ||
    bots.find((b) => b.status === 'active') ||
    bots[0];

  if (!candidateBot?.cookieHeader) {
    return {
      campaigns: [],
      cookieNeedsRefresh: true,
      error: 'No active CONTENTREWARDS_COOKIE configured.',
    };
  }

  try {
    const resp = await fetchFn('https://contentrewards.com/c/campaigns', {
      method: 'GET',
      headers: buildDesktopHeaders(candidateBot.cookieHeader),
      redirect: 'follow',
      signal: AbortSignal.timeout(12000),
    });

    if (resp.status === 401 || resp.status === 403) {
      return {
        campaigns: [],
        cookieNeedsRefresh: true,
        httpStatus: resp.status,
        error: `contentrewards.com returned HTTP ${resp.status}.`,
      };
    }

    const html = await resp.text();
    const isAuthRedirect = isLoginOrAuthUrl(resp.url);
    const isDomGate = isLoginGateHtml(html);

    if (isAuthRedirect || isDomGate) {
      return {
        campaigns: [],
        cookieNeedsRefresh: true,
        httpStatus: resp.status,
        error: 'Session redirected to login gate on contentrewards.com.',
      };
    }

    if (!resp.ok) {
      return {
        campaigns: [],
        cookieNeedsRefresh: false,
        httpStatus: resp.status,
        error: `contentrewards.com returned HTTP ${resp.status}.`,
      };
    }

    await applyResponseCookieRotation({
      botId: candidateBot.id,
      currentCookieHeader: candidateBot.cookieHeader,
      sourceFingerprints: candidateBot.sourceFingerprint
        ? [candidateBot.sourceFingerprint]
        : [],
      headers: resp.headers,
      isAuthFailureOrRedirect: false,
    });

    const campaigns = extractDiscoveredCatalogFromHtml(html);
    if (campaigns.length === 0) {
      return {
        campaigns: [],
        cookieNeedsRefresh: candidateBot.status !== 'active',
        httpStatus: resp.status,
        error: 'No active campaigns extracted from contentrewards.com catalog.',
      };
    }

    return {
      campaigns,
      cookieNeedsRefresh: false,
      httpStatus: resp.status,
    };
  } catch (err) {
    return {
      campaigns: [],
      cookieNeedsRefresh: candidateBot.status !== 'active',
      error: err instanceof Error ? err.message : 'Unable to reach contentrewards.com.',
    };
  }
}

export async function discoverPublicContentRewardsCampaigns(
  systemConfig: SystemConfig
): Promise<RadarCampaign[]> {
  const { bots } = collectBotCandidates(systemConfig);
  const activeBot = bots.find((b) => b.status === 'active');
  const cookieHeader = activeBot?.cookieHeader;

  try {
    const resp = await fetch('https://contentrewards.com/c/campaigns', {
      method: 'GET',
      headers: buildDesktopHeaders(cookieHeader),
      redirect: 'follow',
      signal: AbortSignal.timeout(12000),
    });
    if (!resp.ok) return [];
    const html = await resp.text();
    if (activeBot && !isLoginOrAuthUrl(resp.url) && !isLoginGateHtml(html)) {
      await applyResponseCookieRotation({
        botId: activeBot.id,
        currentCookieHeader: activeBot.cookieHeader,
        sourceFingerprints: activeBot.sourceFingerprint ? [activeBot.sourceFingerprint] : [],
        headers: resp.headers,
        isAuthFailureOrRedirect: false,
      });
    }
    const ids = Array.from(
      new Set(
        Array.from(html.matchAll(/\/c\/campaigns\/([a-zA-Z0-9_-]{8,64})/g)).map(
          (m) => m[1]
        )
      )
    ).slice(0, 16);

    const discovered: RadarCampaign[] = [];
    for (const id of ids) {
      // Extract nearby snippet around the campaign id occurrence
      const idx = html.indexOf(id);
      const windowHtml =
        idx >= 0 ? html.slice(Math.max(0, idx - 600), Math.min(html.length, idx + 1200)) : '';
      const snippetText = stripHtmlToText(windowHtml).replace(/\s+/g, ' ');
      const economics = extractCampaignEconomicsFromHtml(windowHtml);
      const headingMatch = windowHtml.match(
        /<(?:h2|h3|h4|span|p)[^>]*class="[^"]*(?:font-semibold|font-bold|title)[^"]*"[^>]*>([^<]{4,80})</i
      );
      const rawTitle = headingMatch?.[1]
        ? decodeHtmlAndEscapes(headingMatch[1]).replace(/\s+/g, ' ').trim()
        : '';
      const title =
        rawTitle && !isGenericSiteShellCopy(rawTitle, id, rawTitle)
          ? rawTitle
          : `Content Rewards Campaign (${id.slice(0, 8)})`;
      const hashtags = sanitizeHashtagList(
        snippetText.match(/(?:^|[\s(])(#[A-Za-z][A-Za-z0-9_]{1,32})\b/g) || []
      );
      const aiBanned = /no\s+(?:generative\s+)?ai|original\s+(?:creator\s+)?footage/i.test(
        snippetText
      );

      discovered.push({
        id: `radar_${id}`,
        crCampaignId: id,
        url: `https://contentrewards.com/c/campaigns/${id}`,
        title,
        summary: snippetText.slice(0, 180) || `Live listing on contentrewards.com (${id})`,
        opportunityScore: calculateCampaignOpportunityScore({
          budgetRemaining: economics.budgetRemaining,
          budgetRemainingPercent: economics.budgetRemainingPercent,
          cpmRate: economics.cpmRate,
          viewsToBeatTop5: 120_000,
          aiBanned,
        }),
        ...(typeof economics.budgetRemaining === 'number'
          ? { budgetRemaining: economics.budgetRemaining }
          : {}),
        ...(typeof economics.budgetRemainingPercent === 'number'
          ? { budgetRemainingPercent: economics.budgetRemainingPercent }
          : {}),
        cpmRate: economics.cpmRate,
        maxPayoutPerClip: economics.maxPayoutPerClip,
        viewsToBeatTop5: 120_000,
        aiBanned,
        mandatoryHashtags: hashtags.slice(0, 5),
        cachedAt: new Date().toISOString(),
        isPublicDiscovery: true,
      });
    }
    return discovered;
  } catch {
    return [];
  }
}
