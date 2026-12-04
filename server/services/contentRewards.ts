import type {
  BotSessionEntry,
  CampaignRules,
  CookieHealthCheckResult,
  ProvidedMaterial,
  RadarCampaign,
  SystemConfig,
} from '../../shared/types';
import {
  calculateCampaignOpportunityScore,
  decodeHtmlAndEscapes,
  extractCampaignEconomicsFromHtml,
  extractMaterialsFromHtml,
  inspectCrJwtExpiry,
  normalizeCampaignSlug,
  normalizeContentRewardsUrl,
  parseCampaignStartDate,
  parseCookieInput,
  sanitizeHashtagList,
} from '../../shared/engine';
import { analyzeCampaignWithGemini } from '../gemini';
import { decryptSecret } from '../vault';

const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';

const VERIFIED_JOIN_ACTION_FALLBACK = '40c3d843858746150a167bb951402cda92f99de015';
export const BOT_AUTH_OR_GATED_ERROR =
  'Session cookie is missing or expired and blocks campaign access — update CONTENTREWARDS_COOKIE in Settings.';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildDesktopHeaders(
  cookieHeader?: string,
  extra: Record<string, string> = {}
): Record<string, string> {
  return {
    'User-Agent': CHROME_UA,
    Accept:
      'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7',
    'Accept-Language': 'en-US,en;q=0.9',
    Referer: 'https://contentrewards.com/',
    ...(cookieHeader ? { Cookie: cookieHeader } : {}),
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
  if (jwtCheck.status === 'expired') {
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

    return {
      status: 'active',
      summary: parsed.summary,
      cookieHeader: parsed.cookieHeader,
      message: `Verified ${parsed.count} cookies (__Host-cr tokens preserved).`,
    };
  } catch {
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

  try {
    const parsed = parseCookieInput(decrypted);
    const jwt = inspectCrJwtExpiry(parsed.cookieMap);
    if (jwt.status === 'expired') {
      return {
        status: 'expired',
        lastError: jwt.message || 'Access token JWT expired.',
        lastCheckedAt: now,
      };
    }
    const resp = await fetch('https://contentrewards.com/c/campaigns', {
      method: 'GET',
      headers: buildDesktopHeaders(parsed.cookieHeader),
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
    return {
      status: 'active',
      lastCheckedAt: now,
    };
  } catch {
    return {
      status: entry.status === 'expired' ? 'expired' : 'active',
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
  const lower = urlStr.toLowerCase();
  return (
    lower.includes('/login') ||
    lower.includes('/sign-in') ||
    lower.includes('/signin') ||
    lower.includes('/auth/') ||
    lower.endsWith('/auth')
  );
}

function isLoginGateHtml(html: string): boolean {
  const text = stripHtmlToText(html).replace(/\s+/g, ' ').toLowerCase();
  if (!text) return true;
  if (
    /\b(sign\s+in\s+to\s+(?:continue|view|content\s*rewards)|log\s+in\s+to\s+(?:continue|view|content\s*rewards)|welcome\s+back,\s+sign\s+in|continue\s+with\s+google)\b/i.test(
      text
    ) &&
    !/\b(rules|requirements|hashtags?|prohibited|max\s*payout|cpm)\b/i.test(text)
  ) {
    return true;
  }
  return false;
}

export function extractRscFlightChunks(html: string): string[] {
  const chunks: string[] = [];

  const nextDataMatch = html.match(
    /<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i
  );
  if (nextDataMatch?.[1]) {
    chunks.push(decodeHtmlAndEscapes(nextDataMatch[1]));
  }

  const pushRegex = /self\.__next_f\.push\(\[\s*\d+\s*,\s*("(?:\\.|[^"\\])*")\s*\]\)/g;
  let match: RegExpExecArray | null;
  while ((match = pushRegex.exec(html)) !== null) {
    try {
      const parsedStr = JSON.parse(match[1]) as string;
      if (typeof parsedStr === 'string' && parsedStr.trim()) {
        chunks.push(decodeHtmlAndEscapes(parsedStr));
      }
    } catch {
      chunks.push(decodeHtmlAndEscapes(match[1]));
    }
  }

  return chunks;
}

function extractBalancedJsonSnippets(text: string): Record<string, unknown>[] {
  const objects: Record<string, unknown>[] = [];
  // Extract JSON objects embedded in RSC flight lines (e.g. "3:{...}" or raw "{...}")
  let i = 0;
  while (i < text.length && objects.length < 150) {
    const start = text.indexOf('{', i);
    if (start < 0) break;

    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;

    for (let j = start; j < text.length && j - start < 40_000; j++) {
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

interface IsolatedCampaignPayload {
  title?: string;
  summary?: string;
  rulesText?: string;
  hashtags: string[];
  isolatedHtml: string;
  matchedTargetNode: boolean;
  startDate?: string;
  startDateIsApprox: boolean;
}

function findMatchingCampaignNode(
  root: unknown,
  targetSlug: string,
  depth = 0
): Record<string, unknown> | null {
  if (!root || typeof root !== 'object' || depth > 12) return null;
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
    typeof obj.description === 'string' ||
    typeof obj.brief === 'string' ||
    typeof obj.rules === 'string' ||
    Array.isArray(obj.rules);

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

function stripSiblingCampaignBleed(html: string, targetSlug: string): string {
  // Remove header, nav, footer, aside sidebars that list unrelated campaigns
  let scoped = html
    .replace(/<(?:header|nav|footer|aside)\b[\s\S]*?<\/(?:header|nav|footer|aside)>/gi, ' ');

  // Prefer <main> if it contains content
  const mainMatch = scoped.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  if (mainMatch?.[1] && stripHtmlToText(mainMatch[1]).length > 40) {
    scoped = mainMatch[1];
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

export function isolateTargetCampaignContent(
  html: string,
  crCampaignId: string
): IsolatedCampaignPayload {
  const targetSlug = normalizeCampaignSlug(crCampaignId);
  const rscChunks = extractRscFlightChunks(html);

  let matchedNode: Record<string, unknown> | null = null;
  for (const chunk of rscChunks) {
    if (!normalizeCampaignSlug(chunk).includes(targetSlug) && !chunk.toLowerCase().includes(crCampaignId.toLowerCase())) {
      continue;
    }
    for (const jsonObj of extractBalancedJsonSnippets(chunk)) {
      const hit = findMatchingCampaignNode(jsonObj, targetSlug);
      if (hit) {
        matchedNode = hit;
        break;
      }
    }
    if (matchedNode) break;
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

    const rawRules = matchedNode.rules ?? matchedNode.requirements ?? matchedNode.instructions;
    if (typeof rawRules === 'string' && rawRules.trim()) {
      jsonRulesText = decodeHtmlAndEscapes(rawRules.replace(/<[^>]+>/g, '\n'));
    } else if (Array.isArray(rawRules)) {
      jsonRulesText = rawRules
        .map((r) => (typeof r === 'string' ? r : ''))
        .filter(Boolean)
        .map((r) => decodeHtmlAndEscapes(r))
        .join('\n');
    }

    if (Array.isArray(matchedNode.hashtags)) {
      jsonHashtags = sanitizeHashtagList(
        matchedNode.hashtags.filter((h): h is string => typeof h === 'string')
      );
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

  const parsedDate = parseCampaignStartDate(
    matchedNode ? `${JSON.stringify(matchedNode)}\n${isolatedHtml}` : isolatedHtml
  );

  return {
    title: candidateTitle,
    summary: visibleSummary,
    rulesText: jsonRulesText,
    hashtags: jsonHashtags,
    isolatedHtml,
    matchedTargetNode: Boolean(matchedNode),
    startDate: parsedDate.startDate,
    startDateIsApprox: parsedDate.startDateIsApprox,
  };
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

    if (!txtResp.ok) return null;
    const contentType = txtResp.headers.get('content-type') || '';
    const text = await txtResp.text();
    if (
      contentType.includes('text/html') &&
      text.toLowerCase().includes('sign in')
    ) {
      return null;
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
  usedBotAutoJoin: boolean;
  diagnostics: string[];
  materials: ProvidedMaterial[];
  rules: CampaignRules;
  subjectEntities: string[];
  searchQueries: string[];
  strictMatchTerms: string[];
  cpmRateText: string;
  economics: {
    cpmRate: number;
    maxPayoutPerClip: number;
    budgetRemaining: number;
    budgetRemainingPercent: number;
  };
  botStatusUpdates: BotStatusUpdate[];
  geminiCallCount: number;
}

interface DecryptedBotCandidate {
  id: string;
  label: string;
  cookieHeader: string;
  status: BotSessionEntry['status'];
}

export function getEnvContentRewardsCookie(): DecryptedBotCandidate | null {
  const raw = process.env.CONTENTREWARDS_COOKIE?.trim();
  if (!raw) return null;
  try {
    const parsed = parseCookieInput(raw);
    const jwt = inspectCrJwtExpiry(parsed.cookieMap);
    return {
      id: 'env_contentrewards_cookie',
      label: 'CONTENTREWARDS_COOKIE (.env)',
      cookieHeader: parsed.cookieHeader,
      status: jwt.status === 'expired' ? 'expired' : 'active',
    };
  } catch {
    return null;
  }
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
    const decrypted = decryptSecret(adminOverrideBot.cookiesEncrypted);
    if (decrypted) {
      bots.push({
        id: adminOverrideBot.id,
        label: adminOverrideBot.label,
        cookieHeader: decrypted,
        status: adminOverrideBot.status,
      });
    } else if (adminOverrideBot.cookiesEncrypted) {
      decryptFailedCount += 1;
    }
  }

  // Next priority for shared backend session: process.env.CONTENTREWARDS_COOKIE
  const envBot = getEnvContentRewardsCookie();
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
    const decrypted = decryptSecret(entry.cookiesEncrypted);
    if (decrypted) {
      bots.push({
        id: entry.id,
        label: entry.label,
        cookieHeader: decrypted,
        status: entry.status,
      });
    } else if (entry.cookiesEncrypted) {
      decryptFailedCount += 1;
    }
  }

  if (!bots.some((b) => b.id !== 'env_contentrewards_cookie') && systemConfig.botCookiesEncrypted) {
    const legacy = decryptSecret(systemConfig.botCookiesEncrypted);
    if (legacy) {
      bots.push({
        id: 'bot_legacy_1',
        label: 'Primary Shared Bot',
        cookieHeader: legacy,
        status: systemConfig.botStatus === 'active' ? 'active' : 'expired',
      });
    } else {
      decryptFailedCount += 1;
    }
  }

  if (envBot && envBot.status !== 'active') {
    bots.push(envBot);
  }

  return { bots, decryptFailedCount };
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
    if (jwt.status === 'expired') {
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
      };
    }

    return {
      status: 'healthy',
      message: `Session healthy via ${activeCandidate.label} (HTTP ${resp.status}).`,
      checkedAt,
      source,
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
  personalCookiesEncrypted?: string;
  personalCrStatus?: string;
  systemConfig: SystemConfig;
}): Promise<CampaignScrapeResult> {
  const { normalizedUrl, crCampaignId } = normalizeContentRewardsUrl(params.rawUrl);
  const diagnostics: string[] = [];
  const botStatusUpdates: BotStatusUpdate[] = [];
  let geminiCallCount = 0;

  const personalCookies =
    params.personalCrStatus === 'connected'
      ? decryptSecret(params.personalCookiesEncrypted) || undefined
      : undefined;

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
  let sawAuthGate = false;

  if (personalCookies) {
    fetchMode = 'personal';
    try {
      const resp = await fetch(normalizedUrl, {
        method: 'GET',
        headers: buildDesktopHeaders(personalCookies),
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
      });
      if (resp.ok) {
        const candidateHtml = await resp.text();
        if (isLoginOrAuthUrl(resp.url) || isLoginGateHtml(candidateHtml)) {
          sawAuthGate = true;
          diagnostics.push(
            'Personal session redirected to login/auth gate — failing over to Shared Bot Pool.'
          );
        } else {
          html = candidateHtml;
          diagnostics.push(
            `Fetched campaign page using personal read-only session (${countCookies(
              personalCookies
            )} cookies, ${html.length} chars)`
          );
        }
      } else {
        if (resp.status === 401 || resp.status === 403) sawAuthGate = true;
        diagnostics.push(`Personal session GET returned HTTP ${resp.status}`);
      }
    } catch (err) {
      diagnostics.push(
        `Personal session fetch note: ${err instanceof Error ? err.message : 'Network error'}`
      );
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

        if (resp.status === 401 || resp.status === 403 || resp.status === 429) {
          if (resp.status === 401 || resp.status === 403) sawAuthGate = true;
          const nextStatus: BotSessionEntry['status'] =
            resp.status === 429 ? 'rate_limited' : 'expired';
          botStatusUpdates.push({
            botId: bot.id,
            status: nextStatus,
            lastError: `HTTP ${resp.status} during campaign GET`,
            lastCheckedAt: new Date().toISOString(),
          });
          diagnostics.push(
            `Shared Bot "${bot.label}" returned HTTP ${resp.status} — failing over to next bot...`
          );
          continue;
        }

        if (resp.ok) {
          const candidateHtml = await resp.text();
          if (isLoginOrAuthUrl(resp.url) || isLoginGateHtml(candidateHtml)) {
            sawAuthGate = true;
            botStatusUpdates.push({
              botId: bot.id,
              status: 'expired',
              lastError: 'Redirected to login/auth gate during campaign GET',
              lastCheckedAt: new Date().toISOString(),
            });
            diagnostics.push(
              `Shared Bot "${bot.label}" hit login/auth gate — failing over to next bot...`
            );
            continue;
          }

          html = candidateHtml;
          sawAuthGate = false;
          fetchMode = 'bot';
          activeBotUsed = bot;
          botStatusUpdates.push({
            botId: bot.id,
            status: 'active',
            lastCheckedAt: new Date().toISOString(),
          });
          diagnostics.push(
            `Fetched campaign page using Shared Bot "${bot.label}" (${countCookies(
              bot.cookieHeader
            )} cookies, ${html.length} chars)`
          );
          break;
        }
        diagnostics.push(
          `Shared Bot "${bot.label}" campaign fetch returned HTTP ${resp.status}`
        );
      } catch (err) {
        diagnostics.push(
          `Shared Bot "${bot.label}" network fetch note: ${
            err instanceof Error ? err.message : 'Network error'
          }`
        );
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
      if (resp.ok) {
        const candidateHtml = await resp.text();
        if (isLoginOrAuthUrl(resp.url) || isLoginGateHtml(candidateHtml)) {
          sawAuthGate = true;
          diagnostics.push('Anonymous GET redirected to login/auth gate.');
        } else {
          html = candidateHtml;
          sawAuthGate = false;
          diagnostics.push(
            `Fetched public campaign page anonymously (0 cookies — no active session, ${html.length} chars)`
          );
        }
      } else {
        if (resp.status === 401 || resp.status === 403) sawAuthGate = true;
        diagnostics.push(`Initial public campaign page fetch returned HTTP ${resp.status}`);
      }
    } catch (err) {
      diagnostics.push(
        `Campaign page network fetch note: ${
          err instanceof Error ? err.message : 'Network error'
        }`
      );
    }
  }

  if (!html) {
    throw new Error(BOT_AUTH_OR_GATED_ERROR);
  }

  let isolated = isolateTargetCampaignContent(html, crCampaignId);
  const materialsTextForExtraction = [
    isolated.isolatedHtml,
    isolated.summary || '',
    isolated.rulesText || '',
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
              const setCookies =
                typeof joinResp.headers.getSetCookie === 'function'
                  ? joinResp.headers.getSetCookie()
                  : [];
              if (setCookies.length > 0) {
                const merged = new Map<string, string>();
                for (const part of effectiveBotCookies.split(';')) {
                  const idx = part.indexOf('=');
                  if (idx > 0)
                    merged.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
                }
                for (const sc of setCookies) {
                  const nv = sc.split(';')[0] || '';
                  const idx = nv.indexOf('=');
                  if (idx > 0)
                    merged.set(nv.slice(0, idx).trim(), nv.slice(idx + 1).trim());
                }
                effectiveBotCookies = Array.from(merged.entries())
                  .map(([k, v]) => `${k}=${v}`)
                  .join('; ');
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
              html = refreshedHtml;
              sawAuthGate = false;
              isolated = isolateTargetCampaignContent(html, crCampaignId);
              materials = extractMaterialsFromHtml(
                isolated.isolatedHtml,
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
  const economics = extractCampaignEconomicsFromHtml(isolated.isolatedHtml);

  const pageText = [
    isolated.rulesText || '',
    stripHtmlToText(isolated.isolatedHtml),
  ]
    .filter(Boolean)
    .join('\n')
    .trim();

  const payoutText = [
    pageText
      .split('\n')
      .filter((line) =>
        /(?:\$|cpm|rpm|payout|budget|launched|created|started|remaining|per\s+1k|1,000)/i.test(
          line
        )
      )
      .slice(0, 20)
      .join('\n'),
    meta.startDate ? `Detected ISO startDate hint: ${meta.startDate}` : '',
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
      diagnostics.push(`External doc ${docMat.url} is private or could not be fetched`);
    }
  }

  geminiCallCount += 1;
  const aiAnalysis = await analyzeCampaignWithGemini({
    rawTitle: meta.title,
    description: meta.summary,
    payoutText,
    pageText,
    docTexts: fetchedDocsForGemini,
    pageCandidateUrls: materials.map((m) => m.url),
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

  const rules: CampaignRules = {
    aiBanned: aiAnalysis.aiBanned,
    aiBanReasons: aiAnalysis.aiBanReasons,
    mandatoryHashtags: aiAnalysis.mandatoryHashtags,
    requiredPhrases: aiAnalysis.requiredPhrases,
    requiredHandles: aiAnalysis.requiredHandles,
    requiredBioUrls: aiAnalysis.requiredBioUrls,
    contentRules: aiAnalysis.cleanRules,
    prohibitedContent: aiAnalysis.prohibited,
    otherRequirements: [],
  };

  const finalTitle = aiAnalysis.campaignTitle || meta.title;
  const finalStartDate = aiAnalysis.startDate || meta.startDate;
  const finalStartDateIsApprox = aiAnalysis.startDate ? false : meta.startDateIsApprox;

  const validated = validateCampaignBriefState({
    html,
    crCampaignId,
    sawAuthGate,
    isolated,
    metaTitle: finalTitle,
    metaSummary: meta.summary,
    rules,
    docMaterials,
    materialsLocked,
  });

  return {
    normalizedUrl,
    crCampaignId,
    title: finalTitle,
    summary: validated.finalSummary,
    startDate: finalStartDate,
    startDateIsApprox: finalStartDateIsApprox,
    endDate: meta.endDate,
    materialsLocked,
    usedBotAutoJoin,
    diagnostics,
    materials,
    rules,
    subjectEntities: aiAnalysis.subjectEntities,
    searchQueries: aiAnalysis.searchQueries,
    strictMatchTerms: aiAnalysis.strictMatchTerms,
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
    rules.contentRules.length > 0 ||
    rules.prohibitedContent.length > 0;
  const hasRealTitle =
    metaTitle !== `Campaign ${crCampaignId}` &&
    !isGenericSiteShellCopy(metaTitle, crCampaignId, metaTitle);
  const hasUsableSummary =
    metaSummary.trim().length >= 25 &&
    !isGenericSiteShellCopy(metaSummary, crCampaignId, metaTitle);

  // Strict Bot Auth & PARTIAL Guard: never save generic shell placeholders or gated pages as a brief
  if (
    sawAuthGate ||
    isLoginGateHtml(html) ||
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
        rules.contentRules[0]?.text,
        rules.requiredPhrases[0]?.text
          ? `Required caption: "${rules.requiredPhrases[0].text}"`
          : undefined,
      ]
        .filter(Boolean)
        .join(' — ');

  return { finalSummary };
}

export async function discoverPublicContentRewardsCampaigns(
  systemConfig: SystemConfig
): Promise<RadarCampaign[]> {
  const { bots } = collectBotCandidates(systemConfig);
  const cookieHeader = bots.find((b) => b.status === 'active')?.cookieHeader;

  try {
    const resp = await fetch('https://contentrewards.com/c/campaigns', {
      method: 'GET',
      headers: buildDesktopHeaders(cookieHeader),
      redirect: 'follow',
      signal: AbortSignal.timeout(12000),
    });
    if (!resp.ok) return [];
    const html = await resp.text();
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
        budgetRemaining: economics.budgetRemaining,
        budgetRemainingPercent: economics.budgetRemainingPercent,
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
