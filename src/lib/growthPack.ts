export const REFERRAL_SESSION_KEY = 'clipfy_ref_code';
export const REFERRAL_LOCAL_FALLBACK_KEY = 'clipfy_ref';
export const LAUNCH_WINDOW_STORAGE_KEY = 'clipfy_launch_window_end_ms';
// 14h 38m 22s in milliseconds
export const DEFAULT_LAUNCH_WINDOW_MS = (14 * 3600 + 38 * 60 + 22) * 1000;

export function sanitizeReferralCode(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned || cleaned.length < 3 || cleaned.length > 32) return null;
  if (!/^[A-Z0-9_-]+$/.test(cleaned)) return null;
  return cleaned;
}

export function captureReferralCodeFromUrl(search?: string): string | null {
  if (typeof window === 'undefined' && typeof search !== 'string') return null;
  const rawSearch =
    typeof search === 'string'
      ? search
      : typeof window !== 'undefined'
      ? window.location.search
      : '';
  const params = new URLSearchParams(rawSearch);
  const code = sanitizeReferralCode(params.get('ref'));
  if (!code) return null;

  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(REFERRAL_SESSION_KEY, code);
    } catch {
      // Ignore sessionStorage restrictions
    }
    try {
      window.localStorage.setItem(REFERRAL_LOCAL_FALLBACK_KEY, code);
    } catch {
      // Ignore localStorage restrictions
    }
  }
  return code;
}

export function getStoredReferralCode(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const fromSession = sanitizeReferralCode(
      window.sessionStorage.getItem(REFERRAL_SESSION_KEY)
    );
    if (fromSession) return fromSession;
  } catch {
    // Ignore sessionStorage errors
  }
  try {
    const fromLocal = sanitizeReferralCode(
      window.localStorage.getItem(REFERRAL_LOCAL_FALLBACK_KEY)
    );
    if (fromLocal) return fromLocal;
  } catch {
    // Ignore localStorage errors
  }
  return null;
}

export function clearStoredReferralCode(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(REFERRAL_SESSION_KEY);
  } catch {
    // Ignore
  }
  try {
    window.localStorage.removeItem(REFERRAL_LOCAL_FALLBACK_KEY);
  } catch {
    // Ignore
  }
}

export function buildDiscordReferralInvite(referralUrl: string): string {
  const safeUrl = (referralUrl || '').trim();
  return `Quick tip for anyone clipping on Content Rewards — Clipfy extracts locked brief rules, Google Doc links, and the Top 5 post-cutoff winners in seconds. Join with my Studio Partner link for +15 Free Credits: ${safeUrl}`;
}

export function buildSponsorPitchMessage(referralUrl: string): string {
  const safeUrl = (referralUrl || '').trim();
  return `Hey — I noticed clippers in your Content Rewards server keep asking about required tags, bio links, and submission cutoffs. We can generate a free read-only Clipfy Brief link for your campaign so every clipper checks rules before submitting (cut rejections down fast): ${safeUrl}`;
}

export function buildDiscordRulesSummary(params: {
  title: string;
  cpmRate?: number | null;
  cutoffDate?: string | null;
  requiredBioUrl?: string | null;
  requiredBioLabel?: string | null;
  requiredMentions?: string[];
  mandatoryHashtags?: string[];
  publicBriefUrl?: string | null;
}): string {
  const campaignName = String(params.title || 'Content Rewards Campaign').trim();
  const cpmText =
    typeof params.cpmRate === 'number' && Number.isFinite(params.cpmRate) && params.cpmRate > 0
      ? `$${params.cpmRate.toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })} / 1,000 views`
      : 'See brief';
  const cutoffText = String(params.cutoffDate || '').trim() || 'Not specified';
  const bioUrlText =
    String(params.requiredBioLabel || params.requiredBioUrl || '').trim() || 'None required';
  const mentions = (params.requiredMentions || []).map((m) => m.trim()).filter(Boolean);
  const hashtags = (params.mandatoryHashtags || []).map((h) => h.trim()).filter(Boolean);
  const mentionsText = mentions.length > 0 ? mentions.join(' ') : 'None';
  const hashtagsText = hashtags.length > 0 ? hashtags.join(' ') : 'None';

  const lines = [
    `**${campaignName} — Brief Rules**`,
    `• **CPM Rate:** ${cpmText}`,
    `• **Cutoff Date:** ${cutoffText}`,
    `• **Bio Requirement:** ${bioUrlText}`,
    `• **Mandatory @mentions:** ${mentionsText}`,
    `• **Mandatory #hashtags:** ${hashtagsText}`,
  ];
  if (params.publicBriefUrl && params.publicBriefUrl.trim()) {
    lines.push(`• **Public Brief Link:** ${params.publicBriefUrl.trim()}`);
  }
  return lines.join('\n');
}


export function formatLaunchCountdown(remainingSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(remainingSeconds) ? remainingSeconds : 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `Ends in ${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;
}

export function getOrInitLaunchWindowEndMs(nowMs = Date.now()): number {
  if (typeof window === 'undefined') {
    return nowMs + DEFAULT_LAUNCH_WINDOW_MS;
  }
  try {
    const raw = window.sessionStorage.getItem(LAUNCH_WINDOW_STORAGE_KEY);
    if (raw) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed > nowMs + 60_000) {
        return parsed;
      }
    }
    const nextEnd = nowMs + DEFAULT_LAUNCH_WINDOW_MS;
    window.sessionStorage.setItem(LAUNCH_WINDOW_STORAGE_KEY, String(nextEnd));
    return nextEnd;
  } catch {
    return nowMs + DEFAULT_LAUNCH_WINDOW_MS;
  }
}

export interface CpmViewTargetResult {
  valid: boolean;
  targetPayoutUsd: number;
  cpmUsd: number;
  requiredViews: number;
  dailyViews30d: number;
  dailyViews7d: number;
  clipsNeededAtAvg: number;
  dailyClips30d: number;
  dailyClips7d: number;
}

export function calculateCpmViewTarget(input: {
  targetPayoutUsd: number;
  cpmUsd: number;
  assumedAvgViewsPerClip?: number;
}): CpmViewTargetResult {
  const payout = Number.isFinite(input.targetPayoutUsd)
    ? Math.max(0, input.targetPayoutUsd)
    : 0;
  const cpm = Number.isFinite(input.cpmUsd) ? Math.max(0, input.cpmUsd) : 0;
  const avgClipViews =
    typeof input.assumedAvgViewsPerClip === 'number' &&
    Number.isFinite(input.assumedAvgViewsPerClip) &&
    input.assumedAvgViewsPerClip > 0
      ? input.assumedAvgViewsPerClip
      : 15000;

  if (payout <= 0 || cpm <= 0) {
    return {
      valid: false,
      targetPayoutUsd: payout,
      cpmUsd: cpm,
      requiredViews: 0,
      dailyViews30d: 0,
      dailyViews7d: 0,
      clipsNeededAtAvg: 0,
      dailyClips30d: 0,
      dailyClips7d: 0,
    };
  }

  const requiredViews = Math.ceil((payout / cpm) * 1000);
  const dailyViews30d = Math.ceil(requiredViews / 30);
  const dailyViews7d = Math.ceil(requiredViews / 7);
  const clipsNeededAtAvg = Math.max(1, Math.ceil(requiredViews / avgClipViews));
  const dailyClips30d = Number((clipsNeededAtAvg / 30).toFixed(1));
  const dailyClips7d = Number((clipsNeededAtAvg / 7).toFixed(1));

  return {
    valid: true,
    targetPayoutUsd: payout,
    cpmUsd: cpm,
    requiredViews,
    dailyViews30d,
    dailyViews7d,
    clipsNeededAtAvg,
    dailyClips30d,
    dailyClips7d,
  };
}

export interface QuickCaptionPreCheckResult {
  status: 'empty' | 'pass' | 'needs_fixes';
  requiredTokens: string[];
  matchedTokens: string[];
  missingTokens: string[];
  captionLength: number;
  hashtagsCount: number;
  mentionsCount: number;
  summary: string;
}

export function parseRequiredTagTokens(rawInput: string): string[] {
  const rawTokens = String(rawInput || '')
    .split(/[\s,;|]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const seen = new Set<string>();
  const result: string[] = [];
  for (const tok of rawTokens) {
    const cleaned = tok.replace(/^[("'`]+|[)"'`.,!?:;]+$/g, '');
    if (!cleaned) continue;
    const normalized =
      cleaned.startsWith('@') || cleaned.startsWith('#')
        ? cleaned
        : `#${cleaned}`;
    const key = normalized.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(normalized);
    }
  }
  return result;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function runQuickCaptionPreCheck(input: {
  draftCaption: string;
  requiredTagsInput: string;
}): QuickCaptionPreCheckResult {
  const caption = String(input.draftCaption || '').trim();
  const requiredTokens = parseRequiredTagTokens(input.requiredTagsInput);
  const hashtagsCount = (caption.match(/#[a-zA-Z0-9_]+/g) || []).length;
  const mentionsCount = (caption.match(/@[a-zA-Z0-9_.]+/g) || []).length;

  if (!caption) {
    return {
      status: 'empty',
      requiredTokens,
      matchedTokens: [],
      missingTokens: requiredTokens,
      captionLength: 0,
      hashtagsCount: 0,
      mentionsCount: 0,
      summary: 'Paste a draft caption above to verify required tags and mentions.',
    };
  }

  const matchedTokens: string[] = [];
  const missingTokens: string[] = [];

  for (const tok of requiredTokens) {
    const pattern = new RegExp(`(^|[^a-zA-Z0-9_])${escapeRegExp(tok)}(?=$|[^a-zA-Z0-9_])`, 'i');
    if (pattern.test(caption)) {
      matchedTokens.push(tok);
    } else {
      missingTokens.push(tok);
    }
  }

  const status: QuickCaptionPreCheckResult['status'] =
    missingTokens.length === 0 ? 'pass' : 'needs_fixes';

  const summary =
    requiredTokens.length === 0
      ? 'Caption formatted cleanly. Add required @mentions or #hashtags to verify strict brief match.'
      : missingTokens.length === 0
      ? `All ${requiredTokens.length} required tag${requiredTokens.length === 1 ? '' : 's'} detected in caption.`
      : `Missing ${missingTokens.length} required item${missingTokens.length === 1 ? '' : 's'}: ${missingTokens.join(', ')}`;

  return {
    status,
    requiredTokens,
    matchedTokens,
    missingTokens,
    captionLength: caption.length,
    hashtagsCount,
    mentionsCount,
    summary,
  };
}
