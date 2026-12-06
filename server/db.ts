import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  ActivationChecklistState,
  ActivationChecklistSummary,
  ActivationStepId,
  ActivationStepStatus,
  ActivityItem,
  AdminAuditFeedItem,
  AdminAuditLogEntry,
  AdminTelemetrySummary,
  BotSessionEntry,
  BudgetBurnMetrics,
  BudgetSnapshot,
  CachedCampaignEntry,
  CachedHookStudioEntry,
  Campaign,
  CandidateVideo,
  CreditActionScheduleItem,
  CreditLedgerEntry,
  CreditWallet,
  CreditWalletLedgerEntry,
  DiscoveredCatalogCacheState,
  FolderInspectResult,
  MaintenanceConfig,
  MaintenanceMode,
  MaintenanceNotifyEntry,
  PlanTier,
  PromoCode,
  PublicAuditFeedItem,
  PublicBotSessionEntry,
  PublicUser,
  PublishedClip,
  RemixJob,
  SystemConfig,
  TelemetryEvent,
  TelemetryEventName,
  TelemetryFunnelStep,
  User,
  UserNotification,
  WhopWebhookLogEntry,
  YouTubeTimestampsResult,
  SupportTicket,
  SupportThread,
  SharedCampaignSnapshot,
  VerifiedReview,
} from '../shared/types';
import {
  calculateCampaignOpportunityScore,
  computeBudgetBurnVelocity,
  computeCampaignRulesCount,
  computeVideoViewsPerDay,
  normalizeAllowedPlatforms,
  normalizeCampaignSlug,
  sanitizeHashtagList,
  sanitizeMonthlyGoalUsd,
  stableUrlHash,
  verifyAndRankVideos,
} from '../shared/engine';
import { hashPassword } from './vault';

export { computeCampaignRulesCount };

export interface ClipfyDatabase {
  users: User[];
  systemConfig: SystemConfig;
  campaigns: Campaign[];
  remixJobs: RemixJob[];
  activities: ActivityItem[];
  creditLedger: CreditLedgerEntry[];
  publishedClips: PublishedClip[];
  topVideosBySlug?: Record<string, CandidateVideo[]>;
  budgetSnapshots?: Record<string, BudgetSnapshot[]>;
  hookStudioCache?: Record<string, CachedHookStudioEntry>;
  youtubeTimestampsCache?: Record<string, YouTubeTimestampsResult>;
  folderInspectCache?: Record<string, FolderInspectResult>;
  promoCodes?: PromoCode[];
  supportTickets?: SupportTicket[];
  supportThreads?: SupportThread[];
  notifications?: UserNotification[];
  publicAuditFeed?: AdminAuditFeedItem[];
  sharedSnapshots?: Record<string, SharedCampaignSnapshot>;
  verifiedReviews?: VerifiedReview[];
  cacheHitsSaved?: number;
  campaignCache?: Record<string, CachedCampaignEntry>;
  campaignRefreshCooldowns?: Record<string, string>;
  discoveredCatalogCache?: DiscoveredCatalogCacheState;
  telemetryEvents?: TelemetryEvent[];
  telemetryConsentCounts?: {
    acceptedAll: number;
    essentialOnly: number;
  };
  browserDailyScans?: Record<string, Record<string, number>>;
  ipDailyScans?: Record<string, Record<string, number>>;
  referralSignupsByIp?: Record<
    string,
    { count: number; emails: string[]; lastSignupAt: string }
  >;
  credits?: Record<string, CreditWallet>;
  adminAuditLogs?: AdminAuditLogEntry[];
  usedReceiptHashes?: string[];
  processedWhopEventIds?: string[];
}

export type StorageBackendMode = 'supabase' | 'local_json';

export interface SupabaseStateClient {
  loadState(rowId: string): Promise<{ data: Partial<ClipfyDatabase> | null; error?: string }>;
  saveState(rowId: string, payload: ClipfyDatabase, updatedAtIso: string): Promise<{ error?: string }>;
}

export const CLIPFY_STATE_ROW_ID = 'primary';
const SUPABASE_WRITE_DEBOUNCE_MS = 250;

function resolveDataDir(): string {
  return path.resolve(process.cwd(), 'data');
}

function resolveDbPath(): string {
  return path.resolve(resolveDataDir(), 'clipfy-db.json');
}

export const UPLOADS_DIR = path.resolve(process.cwd(), 'data', 'uploads');

function ensureLocalDataDirs(): void {
  fs.mkdirSync(resolveDataDir(), { recursive: true });
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

ensureLocalDataDirs();

export function createDefaultPromoCodes(): PromoCode[] {
  return [
    {
      code: 'FOUNDING50',
      discountPercent: 50,
      maxUses: 1000,
      usedCount: 0,
      active: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ];
}

export const DEFAULT_MAINTENANCE_HEADLINE =
  'SLICE is calibrating studio engines';
export const DEFAULT_MAINTENANCE_MESSAGE =
  'We are upgrading campaign scrapers and AI audit pipelines. All tracked clips and credits remain safe.';

export function createDefaultMaintenanceConfig(): MaintenanceConfig {
  return {
    mode: 'off',
    headline: DEFAULT_MAINTENANCE_HEADLINE,
    message: DEFAULT_MAINTENANCE_MESSAGE,
    etaIso: null,
    notifyEmails: [],
  };
}

export function normalizeMaintenanceConfig(raw: unknown): MaintenanceConfig {
  const defaults = createDefaultMaintenanceConfig();
  if (!raw || typeof raw !== 'object') {
    return defaults;
  }
  const src = raw as Partial<MaintenanceConfig>;
  const mode: MaintenanceMode =
    src.mode === 'banner' || src.mode === 'full' ? src.mode : 'off';
  const headline =
    typeof src.headline === 'string' && src.headline.trim()
      ? src.headline.trim().slice(0, 140)
      : defaults.headline;
  const message =
    typeof src.message === 'string' && src.message.trim()
      ? src.message.trim().slice(0, 500)
      : defaults.message;
  let etaIso: string | null = null;
  if (typeof src.etaIso === 'string' && src.etaIso.trim()) {
    const parsedTs = Date.parse(src.etaIso);
    if (Number.isFinite(parsedTs)) {
      etaIso = new Date(parsedTs).toISOString();
    }
  }
  const seenEmails = new Set<string>();
  const notifyEmails: MaintenanceNotifyEntry[] = [];
  if (Array.isArray(src.notifyEmails)) {
    for (const item of src.notifyEmails) {
      if (!item || typeof item !== 'object') continue;
      const email =
        typeof item.email === 'string' ? item.email.trim().toLowerCase() : '';
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) continue;
      if (seenEmails.has(email)) continue;
      seenEmails.add(email);
      const createdAt =
        typeof item.createdAt === 'string' &&
        Number.isFinite(Date.parse(item.createdAt))
          ? new Date(Date.parse(item.createdAt)).toISOString()
          : new Date().toISOString();
      notifyEmails.push({ email, createdAt });
      if (notifyEmails.length >= 2000) break;
    }
  }

  return {
    mode,
    headline,
    message,
    etaIso,
    notifyEmails,
    ...(typeof src.updatedAt === 'string' &&
    Number.isFinite(Date.parse(src.updatedAt))
      ? { updatedAt: new Date(Date.parse(src.updatedAt)).toISOString() }
      : {}),
    ...(typeof src.updatedBy === 'string' && src.updatedBy.trim()
      ? { updatedBy: src.updatedBy.trim().slice(0, 140) }
      : {}),
  };
}

export const defaultDb = (): ClipfyDatabase => ({
  users: [],
  systemConfig: {
    botStatus: 'not_configured',
    auto_join_enabled: true,
    botPool: [],
    researchCooldownSeconds: 15,
    telemetry: { geminiCalls: 0, crayoJobs: 0, cacheHits: 0 },
    whopWebhookLogs: [],
    featuredCampaigns: [],
    announcement: null,
    maintenanceConfig: createDefaultMaintenanceConfig(),
  },
  campaigns: [],
  remixJobs: [],
  activities: [],
  creditLedger: [],
  publishedClips: [],
  topVideosBySlug: {},
  budgetSnapshots: {},
  hookStudioCache: {},
  youtubeTimestampsCache: {},
  folderInspectCache: {},
  promoCodes: createDefaultPromoCodes(),
  supportTickets: [],
  supportThreads: [],
  notifications: [],
  publicAuditFeed: [],
  sharedSnapshots: {},
  verifiedReviews: [],
  cacheHitsSaved: 0,
  campaignCache: {},
  campaignRefreshCooldowns: {},
  discoveredCatalogCache: undefined,
  telemetryEvents: [],
  telemetryConsentCounts: {
    acceptedAll: 0,
    essentialOnly: 0,
  },
  browserDailyScans: {},
  ipDailyScans: {},
  referralSignupsByIp: {},
  credits: {},
  adminAuditLogs: [],
  usedReceiptHashes: [],
  processedWhopEventIds: [],
});

/**
 * Normalizes and runs backward-compatible schema migrations on loaded state
 * from either Supabase JSONB (`clipfy_state.data`) or local `/data/clipfy-db.json`.
 */
export function normalizeLoadedDb(rawInput: unknown): ClipfyDatabase {
  if (!rawInput || typeof rawInput !== 'object') {
    return defaultDb();
  }

  const parsed = rawInput as Partial<ClipfyDatabase> & {
    settings?: Partial<SystemConfig>;
    botPool?: BotSessionEntry[];
    ledger?: CreditLedgerEntry[];
    trackedClips?: PublishedClip[];
  };

  const campaigns = Array.isArray(parsed.campaigns) ? parsed.campaigns : [];

  for (const c of campaigns) {
    if (Array.isArray(c.materials)) {
      const seenMat = new Set<string>();
      for (const m of c.materials) {
        if (m.id.includes('68747470733a') || seenMat.has(m.id)) {
          m.id = `mat_${stableUrlHash(m.url)}`;
        }
        if (seenMat.has(m.id)) {
          m.id = `${m.id}_${seenMat.size}`;
        }
        seenMat.add(m.id);
      }
    }
    if (Array.isArray(c.videos)) {
      const seenVid = new Set<string>();
      for (const v of c.videos) {
        if (v.id.includes('68747470733a') || seenVid.has(v.id)) {
          const prefix =
            v.platform === 'TikTok'
              ? 'tt'
              : v.platform === 'Instagram Reels'
              ? 'ig'
              : 'yt';
          v.id = `${prefix}_${stableUrlHash(v.videoUrl)}`;
        }
        if (seenVid.has(v.id)) {
          v.id = `${v.id}_${seenVid.size}`;
        }
        seenVid.add(v.id);
      }
    }
    if (typeof c.viewsToBeatTop5 !== 'number') {
      c.viewsToBeatTop5 = c.kpis?.viewsToBeat5th ?? 0;
    }
    if (typeof c.cpmRate !== 'number') {
      c.cpmRate = 1.5;
    }
    if (typeof c.maxPayoutPerClip !== 'number') {
      c.maxPayoutPerClip = 500;
    }
    if (typeof c.opportunityScore !== 'number') {
      c.opportunityScore = calculateCampaignOpportunityScore({
        budgetRemaining: c.budgetRemaining,
        budgetRemainingPercent: c.budgetRemainingPercent,
        cpmRate: c.cpmRate,
        viewsToBeatTop5: c.viewsToBeatTop5,
        aiBanned: c.rules?.aiBanned,
      });
    }
    if (!c.cachedAt) {
      c.cachedAt = c.updatedAt;
    }
    if (!c.campaignSlug) {
      c.campaignSlug = normalizeCampaignSlug(c.crCampaignId || c.id);
    }
    if (c.rules && Array.isArray(c.rules.mandatoryHashtags)) {
      c.rules.mandatoryHashtags = sanitizeHashtagList(c.rules.mandatoryHashtags);
    }
    if (Array.isArray(c.allowedPlatforms) && c.allowedPlatforms.length > 0) {
      c.allowedPlatforms = normalizeAllowedPlatforms(c.allowedPlatforms);
    }
    if (Array.isArray(c.videos)) {
      c.videos = c.videos.map((v) => ({ ...v, campaignId: c.id }));
      c.topVideos = c.videos;
    } else {
      c.videos = [];
      c.topVideos = [];
    }
  }

  const rawTopVideosBySlug =
    parsed.topVideosBySlug && typeof parsed.topVideosBySlug === 'object'
      ? parsed.topVideosBySlug
      : {};
  const topVideosBySlug: Record<string, CandidateVideo[]> = {};
  for (const [slug, list] of Object.entries(rawTopVideosBySlug)) {
    const cleanSlug = normalizeCampaignSlug(slug);
    if (cleanSlug && Array.isArray(list)) {
      topVideosBySlug[cleanSlug] = list;
    }
  }
  for (const c of campaigns) {
    const slug = c.campaignSlug || normalizeCampaignSlug(c.crCampaignId || c.id);
    if (slug && !topVideosBySlug[slug] && c.videos.length > 0) {
      topVideosBySlug[slug] = c.videos;
    }
  }

  const rawSys = parsed.systemConfig ?? parsed.settings;
  const candidatePool = Array.isArray(rawSys?.botPool)
    ? rawSys.botPool
    : Array.isArray(parsed.botPool)
    ? parsed.botPool
    : [];

  const rawPool: BotSessionEntry[] = candidatePool.filter(
    (b): b is BotSessionEntry =>
      Boolean(b && typeof b === 'object' && typeof b.id === 'string' && b.cookiesEncrypted)
  );

  // Automatic backward-compatible migration: promote legacy botCookiesEncrypted as Bot #1
  if (rawPool.length === 0 && rawSys?.botCookiesEncrypted) {
    rawPool.push({
      id: 'bot_legacy_1',
      label: 'Primary Shared Bot',
      cookiesEncrypted: rawSys.botCookiesEncrypted,
      cookieSummary: rawSys.botCookieSummary || 'Migrated session',
      status: rawSys.botStatus === 'active' ? 'active' : 'expired',
      lastCheckedAt: rawSys.lastBotJoinAt,
      lastError: rawSys.botStatus !== 'active' ? rawSys.botStatusMessage : undefined,
      successCount: 0,
    });
  }

  const activePoolBot = rawPool.find((b) => b.status === 'active');

  const systemConfig: SystemConfig = {
    ...(rawSys && typeof rawSys === 'object' ? rawSys : {}),
    botPool: rawPool,
    botStatus: activePoolBot
      ? 'active'
      : rawSys?.botStatus || (rawSys?.botCookiesEncrypted ? 'active' : 'not_configured'),
    auto_join_enabled:
      typeof rawSys?.auto_join_enabled === 'boolean' ? rawSys.auto_join_enabled : true,
    researchCooldownSeconds:
      typeof rawSys?.researchCooldownSeconds === 'number' &&
      Number.isFinite(rawSys.researchCooldownSeconds)
        ? Math.max(0, Math.min(300, rawSys.researchCooldownSeconds))
        : 15,
    telemetry: {
      geminiCalls: Number(rawSys?.telemetry?.geminiCalls ?? 0) || 0,
      crayoJobs: Number(rawSys?.telemetry?.crayoJobs ?? 0) || 0,
      cacheHits: Number(rawSys?.telemetry?.cacheHits ?? 0) || 0,
    },
    whopMonthlyCheckoutUrl:
      typeof rawSys?.whopMonthlyCheckoutUrl === 'string' && rawSys.whopMonthlyCheckoutUrl.trim()
        ? rawSys.whopMonthlyCheckoutUrl.trim()
        : undefined,
    whopYearlyCheckoutUrl:
      typeof rawSys?.whopYearlyCheckoutUrl === 'string' && rawSys.whopYearlyCheckoutUrl.trim()
        ? rawSys.whopYearlyCheckoutUrl.trim()
        : undefined,
    whopAgencyCheckoutUrl:
      typeof rawSys?.whopAgencyCheckoutUrl === 'string' && rawSys.whopAgencyCheckoutUrl.trim()
        ? rawSys.whopAgencyCheckoutUrl.trim()
        : undefined,
    whopWebhookLogs: Array.isArray(rawSys?.whopWebhookLogs)
      ? rawSys.whopWebhookLogs
          .filter(
            (l): l is WhopWebhookLogEntry =>
              Boolean(l && typeof l === 'object' && typeof l.id === 'string' && typeof l.event === 'string')
          )
          .slice(0, 15)
      : [],
    featuredCampaigns: Array.isArray(rawSys?.featuredCampaigns)
      ? rawSys.featuredCampaigns.filter(
          (f): f is NonNullable<SystemConfig['featuredCampaigns']>[number] =>
            Boolean(f && typeof f === 'object' && typeof f.id === 'string' && typeof f.url === 'string')
        )
      : [],
    announcement:
      rawSys?.announcement &&
      typeof rawSys.announcement === 'object' &&
      typeof rawSys.announcement.message === 'string' &&
      rawSys.announcement.message.trim()
        ? rawSys.announcement
        : null,
    maintenanceConfig: normalizeMaintenanceConfig(rawSys?.maintenanceConfig),
    cookieAuthAlert:
      rawSys?.cookieAuthAlert &&
      typeof rawSys.cookieAuthAlert === 'object' &&
      typeof rawSys.cookieAuthAlert.statusCode === 'number' &&
      typeof rawSys.cookieAuthAlert.message === 'string'
        ? rawSys.cookieAuthAlert
        : null,
  };

  const rawUsers = Array.isArray(parsed.users) ? parsed.users : [];
  const users = rawUsers
    .filter(
      (u): u is User =>
        Boolean(u && typeof u === 'object' && typeof u.id === 'string' && u.id.trim())
    )
    .map((u) => {
      const normalizedTier: PlanTier =
        u.planTier === 'agency' ? 'agency' : u.planTier === 'pro' || u.is_admin ? 'pro' : 'free';
      const normalizedTeamEmails = Array.isArray(u.agencyTeamEmails)
        ? Array.from(
            new Set(
              u.agencyTeamEmails
                .map((e) => (typeof e === 'string' ? e.trim().toLowerCase() : ''))
                .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e !== u.email?.toLowerCase())
            )
          ).slice(0, 4)
        : [];
      const normalizedWatchedSlugs = Array.isArray(u.watchedCampaignSlugs)
        ? Array.from(
            new Set(
              u.watchedCampaignSlugs
                .map((s) => (typeof s === 'string' ? normalizeCampaignSlug(s) : ''))
                .filter(Boolean)
            )
          )
        : [];
      const resolvedRole: 'admin' | 'moderator' | 'creator' =
        u.is_admin === true || u.role === 'admin'
          ? 'admin'
          : u.isModerator === true || u.role === 'moderator'
          ? 'moderator'
          : 'creator';
      return {
        ...u,
        is_admin: resolvedRole === 'admin',
        isModerator: resolvedRole === 'moderator',
        role: resolvedRole,
        planTier: normalizedTier,
        agencyTeamEmails: normalizedTeamEmails,
        watchedCampaignSlugs: normalizedWatchedSlugs,
        suspended: Boolean(u.suspended),
        campaignsAnalyzedCount:
          typeof u.campaignsAnalyzedCount === 'number' && Number.isFinite(u.campaignsAnalyzedCount)
            ? Math.max(0, Math.round(u.campaignsAnalyzedCount))
            : campaigns.filter((c) => c.userId === u.id).length,
        channelKits: Array.isArray(u.channelKits) ? u.channelKits : [],
        connectedYouTubeChannels: Array.isArray(u.connectedYouTubeChannels)
          ? u.connectedYouTubeChannels.filter(
              (ch) => Boolean(ch && typeof ch === 'object' && typeof ch.channelId === 'string')
            )
          : [],
        socialThemePages: Array.isArray(u.socialThemePages)
          ? u.socialThemePages
              .filter((p) => Boolean(p && typeof p === 'object' && typeof p.handle === 'string'))
              .map((p) => ({
                ...p,
                postedCampaignIds: Array.isArray(p.postedCampaignIds) ? p.postedCampaignIds : [],
              }))
          : [],
        remixBlueprints: Array.isArray(u.remixBlueprints) ? u.remixBlueprints : [],
        totalSpentCredits:
          typeof u.totalSpentCredits === 'number' && Number.isFinite(u.totalSpentCredits)
            ? u.totalSpentCredits
            : 0,
        xrayUsageDate: typeof u.xrayUsageDate === 'string' ? u.xrayUsageDate : undefined,
        xrayUsageCount:
          typeof u.xrayUsageCount === 'number' && Number.isFinite(u.xrayUsageCount)
            ? Math.max(0, Math.round(u.xrayUsageCount))
            : 0,
        stallScanUsageDate:
          typeof u.stallScanUsageDate === 'string' ? u.stallScanUsageDate : undefined,
        stallScanUsageCount:
          typeof u.stallScanUsageCount === 'number' && Number.isFinite(u.stallScanUsageCount)
            ? Math.max(0, Math.round(u.stallScanUsageCount))
            : 0,
        sliceChatUsageDate:
          typeof u.sliceChatUsageDate === 'string' ? u.sliceChatUsageDate : undefined,
        sliceChatUsageCount:
          typeof u.sliceChatUsageCount === 'number' && Number.isFinite(u.sliceChatUsageCount)
            ? Math.max(0, Math.round(u.sliceChatUsageCount))
            : 0,
        onboardingProfile:
          u.onboardingProfile && typeof u.onboardingProfile === 'object'
            ? u.onboardingProfile
            : undefined,
        monthlyGoalUsd: sanitizeMonthlyGoalUsd(u.monthlyGoalUsd),
        clipperDna:
          u.clipperDna &&
          typeof u.clipperDna === 'object' &&
          Array.isArray(u.clipperDna.primaryPillars)
            ? u.clipperDna
            : undefined,
        streakDays:
          typeof u.streakDays === 'number' && Number.isFinite(u.streakDays)
            ? Math.max(0, Math.round(u.streakDays))
            : 0,
        streakLastDate:
          typeof u.streakLastDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(u.streakLastDate)
            ? u.streakLastDate
            : undefined,
        leaderboardPrivacy:
          u.showOnLeaderboard === false || u.leaderboardPrivacy === 'masked'
            ? ('masked' as const)
            : ('public' as const),
        whopVerified: Boolean(u.whopVerified),
        whopUserId: typeof u.whopUserId === 'string' ? u.whopUserId.trim() : undefined,
        whopUsername: typeof u.whopUsername === 'string' ? u.whopUsername.trim() : undefined,
        whopLinkedAt: typeof u.whopLinkedAt === 'string' ? u.whopLinkedAt : undefined,
        activationChecklist: normalizeActivationChecklist(u.activationChecklist),
      };
    });

  const normalizedCreditsMap: Record<string, CreditWallet> =
    parsed.credits && typeof parsed.credits === 'object'
      ? structuredClone(parsed.credits)
      : {};
  for (const u of users) {
    const ownTier: PlanTier =
      u.planTier === 'agency' ? 'agency' : u.planTier === 'pro' || u.is_admin ? 'pro' : 'free';
    const defaultAlloc =
      ownTier === 'agency' ? 2000 : ownTier === 'pro' ? 500 : 25;
    const existingWallet = normalizedCreditsMap[u.id] || u.creditWallet;
    const balance =
      typeof existingWallet?.balance === 'number' && Number.isFinite(existingWallet.balance)
        ? Math.max(0, Math.round(existingWallet.balance))
        : typeof u.credits === 'number' && Number.isFinite(u.credits)
        ? Math.max(0, Math.round(u.credits))
        : defaultAlloc;
    const monthlyAllocation =
      typeof existingWallet?.monthlyAllocation === 'number' &&
      Number.isFinite(existingWallet.monthlyAllocation) &&
      existingWallet.monthlyAllocation > 0
        ? Math.round(existingWallet.monthlyAllocation)
        : defaultAlloc;
    const ledger = Array.isArray(existingWallet?.ledger)
      ? existingWallet.ledger
          .filter(
            (item): item is CreditWalletLedgerEntry =>
              Boolean(
                item &&
                  typeof item === 'object' &&
                  typeof item.id === 'string' &&
                  typeof item.delta === 'number' &&
                  typeof item.reason === 'string'
              )
          )
          .slice(0, 100)
      : [];
    const syncedWallet: CreditWallet = {
      balance,
      monthlyAllocation,
      ...(typeof existingWallet?.lastDailyClaimAt === 'string'
        ? { lastDailyClaimAt: existingWallet.lastDailyClaimAt }
        : {}),
      ledger,
    };
    normalizedCreditsMap[u.id] = syncedWallet;
    u.creditWallet = syncedWallet;
    u.credits = syncedWallet.balance;
  }

  const rawLedger = Array.isArray(parsed.creditLedger)
    ? parsed.creditLedger
    : Array.isArray(parsed.ledger)
    ? parsed.ledger
    : [];
  const rawTrackedClips = (
    Array.isArray(parsed.publishedClips)
      ? parsed.publishedClips
      : Array.isArray(parsed.trackedClips)
      ? parsed.trackedClips
      : []
  ).map((clip) => ({
    ...clip,
    status: clip.status || ('Posted' as const),
  }));

  const hookStudioCache: Record<string, CachedHookStudioEntry> =
    parsed.hookStudioCache && typeof parsed.hookStudioCache === 'object'
      ? parsed.hookStudioCache
      : {};
  const youtubeTimestampsCache: Record<string, YouTubeTimestampsResult> =
    parsed.youtubeTimestampsCache && typeof parsed.youtubeTimestampsCache === 'object'
      ? parsed.youtubeTimestampsCache
      : {};
  const folderInspectCache: Record<string, FolderInspectResult> =
    parsed.folderInspectCache && typeof parsed.folderInspectCache === 'object'
      ? parsed.folderInspectCache
      : {};
  const promoCodes: PromoCode[] = Array.isArray(parsed.promoCodes)
    ? parsed.promoCodes
        .filter(
          (p): p is PromoCode =>
            Boolean(p && typeof p === 'object' && typeof p.code === 'string' && p.code.trim())
        )
        .map((p) => ({
          code: p.code.trim().toUpperCase(),
          discountPercent: Math.max(1, Math.min(95, Math.round(Number(p.discountPercent) || 10))),
          maxUses: Math.max(1, Math.round(Number(p.maxUses) || 100)),
          usedCount: Math.max(0, Math.round(Number(p.usedCount) || 0)),
          active: typeof p.active === 'boolean' ? p.active : true,
          createdAt:
            typeof p.createdAt === 'string' && Number.isFinite(Date.parse(p.createdAt))
              ? p.createdAt
              : new Date().toISOString(),
        }))
    : createDefaultPromoCodes();
  const supportTickets: SupportTicket[] = Array.isArray(parsed.supportTickets)
    ? parsed.supportTickets
        .filter(
          (t): t is SupportTicket =>
            Boolean(t && typeof t === 'object' && typeof t.id === 'string' && typeof t.email === 'string')
        )
        .map((t) => ({
          ...t,
          email: String(t.email).trim().toLowerCase(),
          status: t.status === 'resolved' ? ('resolved' as const) : ('open' as const),
          ...(typeof t.subject === 'string' && t.subject.trim()
            ? { subject: t.subject.trim().slice(0, 140) }
            : {}),
          ...(typeof t.campaignUrl === 'string' && t.campaignUrl.trim()
            ? { campaignUrl: t.campaignUrl.trim().slice(0, 500) }
            : {}),
          ...(typeof t.adminReply === 'string' && t.adminReply.trim()
            ? { adminReply: t.adminReply.trim().slice(0, 2000) }
            : {}),
          ...(typeof t.creditAdjustmentDelta === 'number' &&
          Number.isFinite(t.creditAdjustmentDelta)
            ? { creditAdjustmentDelta: Math.round(t.creditAdjustmentDelta) }
            : {}),
          ...(Array.isArray(t.replies) ? { replies: t.replies } : {}),
        }))
    : [];
  const supportThreads: SupportThread[] = Array.isArray(parsed.supportThreads)
    ? parsed.supportThreads
        .filter(
          (th): th is SupportThread =>
            Boolean(
              th &&
                typeof th === 'object' &&
                typeof th.id === 'string' &&
                typeof th.userEmail === 'string' &&
                Array.isArray(th.messages)
            )
        )
        .map((th) => ({
          id: th.id,
          userEmail: th.userEmail.trim().toLowerCase(),
          userName: th.userName,
          category: th.category || 'Feature Request',
          status: th.status === 'resolved' ? ('resolved' as const) : ('open' as const),
          unreadByAdmin: Boolean(th.unreadByAdmin),
          unreadByUser: Boolean(th.unreadByUser),
          updatedAt:
            typeof th.updatedAt === 'string' && Number.isFinite(Date.parse(th.updatedAt))
              ? th.updatedAt
              : new Date().toISOString(),
          messages: Array.isArray(th.messages)
            ? th.messages
                .filter((m) => Boolean(m && typeof m.id === 'string' && typeof m.text === 'string'))
                .map((m) => ({
                  id: m.id,
                  sender: m.sender === 'admin' ? ('admin' as const) : ('user' as const),
                  text: String(m.text),
                  createdAt:
                    typeof m.createdAt === 'string' && Number.isFinite(Date.parse(m.createdAt))
                      ? m.createdAt
                      : new Date().toISOString(),
                }))
            : [],
        }))
    : [];
  const notifications: UserNotification[] = Array.isArray(parsed.notifications)
    ? parsed.notifications.filter(
        (n): n is UserNotification =>
          Boolean(n && typeof n === 'object' && typeof n.id === 'string' && typeof n.userId === 'string')
      )
    : [];
  const publicAuditFeed: AdminAuditFeedItem[] = Array.isArray(parsed.publicAuditFeed)
    ? parsed.publicAuditFeed
        .filter(
          (item): item is AdminAuditFeedItem =>
            Boolean(
              item &&
                typeof item === 'object' &&
                typeof item.id === 'string' &&
                typeof item.campaignTitle === 'string' &&
                typeof item.campaignUrl === 'string'
            )
        )
        .map((item) => ({
          id: item.id,
          campaignSlug: normalizeCampaignSlug(item.campaignSlug || item.campaignUrl || item.id),
          campaignTitle: String(item.campaignTitle).trim().slice(0, 140),
          campaignUrl: String(item.campaignUrl).trim(),
          cpmRate:
            typeof item.cpmRate === 'number' && Number.isFinite(item.cpmRate)
              ? Number(item.cpmRate.toFixed(2))
              : 1.5,
          rulesCount:
            typeof item.rulesCount === 'number' && Number.isFinite(item.rulesCount)
              ? Math.max(0, Math.round(item.rulesCount))
              : 0,
          analyzedAt:
            typeof item.analyzedAt === 'string' && Number.isFinite(Date.parse(item.analyzedAt))
              ? item.analyzedAt
              : new Date().toISOString(),
          isFeatured: Boolean(item.isFeatured),
          hidden: Boolean(item.hidden),
          source:
            item.source === 'admin_showcase'
              ? ('admin_showcase' as const)
              : ('user_audit' as const),
          maskedUser: maskActorHandle(item.maskedUser),
          actionType:
            item.actionType === 'tracked_payout'
              ? ('tracked_payout' as const)
              : ('audited' as const),
          ...(typeof item.payoutAmount === 'number' && Number.isFinite(item.payoutAmount)
            ? { payoutAmount: Number(item.payoutAmount.toFixed(2)) }
            : {}),
        }))
        .slice(0, 30)
    : [];
  const rawBudgetSnapshots =
    parsed.budgetSnapshots && typeof parsed.budgetSnapshots === 'object'
      ? parsed.budgetSnapshots
      : {};
  const budgetSnapshots: Record<string, BudgetSnapshot[]> = {};
  for (const [key, list] of Object.entries(rawBudgetSnapshots)) {
    const cleanKey = normalizeCampaignSlug(key);
    if (!cleanKey || !Array.isArray(list)) continue;
    const cleanedList = list
      .filter(
        (s): s is BudgetSnapshot =>
          Boolean(
            s &&
              typeof s === 'object' &&
              typeof s.campaignUrl === 'string' &&
              typeof s.remainingBudget === 'number' &&
              Number.isFinite(s.remainingBudget) &&
              typeof s.budgetPercent === 'number' &&
              Number.isFinite(s.budgetPercent) &&
              typeof s.recordedAt === 'string' &&
              Number.isFinite(Date.parse(s.recordedAt))
          )
      )
      .sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt))
      .slice(-10);
    if (cleanedList.length > 0) {
      budgetSnapshots[cleanKey] = cleanedList;
    }
  }

  const cacheHitsSaved = Math.max(
    Number(parsed.cacheHitsSaved ?? 0) || 0,
    Number(systemConfig.telemetry?.cacheHits ?? 0) || 0
  );

  return {
    users,
    systemConfig,
    campaigns,
    remixJobs: Array.isArray(parsed.remixJobs) ? parsed.remixJobs : [],
    activities: Array.isArray(parsed.activities) ? parsed.activities : [],
    creditLedger: rawLedger,
    publishedClips: rawTrackedClips,
    topVideosBySlug,
    budgetSnapshots,
    hookStudioCache,
    youtubeTimestampsCache,
    folderInspectCache,
    promoCodes,
    supportTickets,
    supportThreads,
    notifications,
    publicAuditFeed,
    sharedSnapshots:
      parsed.sharedSnapshots && typeof parsed.sharedSnapshots === 'object'
        ? parsed.sharedSnapshots
        : {},
    verifiedReviews: Array.isArray(parsed.verifiedReviews)
      ? parsed.verifiedReviews
          .filter(
            (r): r is VerifiedReview =>
              Boolean(
                r &&
                  typeof r === 'object' &&
                  typeof r.id === 'string' &&
                  typeof r.displayName === 'string' &&
                  typeof r.quote === 'string' &&
                  typeof r.platformNiche === 'string'
              )
          )
          .map((r) => ({
            id: r.id,
            ...(typeof r.userId === 'string' && r.userId.trim() ? { userId: r.userId } : {}),
            displayName: String(r.displayName).trim().slice(0, 60),
            monogram: String(r.monogram || 'CL').trim().slice(0, 2).toUpperCase() || 'CL',
            planTier: r.planTier === 'agency' ? ('agency' as const) : ('pro' as const),
            rating:
              typeof r.rating === 'number' && Number.isFinite(r.rating)
                ? Math.max(1, Math.min(5, Math.round(r.rating)))
                : 5,
            platformNiche: String(r.platformNiche).trim().slice(0, 70),
            quote: String(r.quote).trim().slice(0, 240),
            ...(typeof r.resultTag === 'string' && r.resultTag.trim()
              ? { resultTag: r.resultTag.trim().slice(0, 48) }
              : {}),
            verifiedAt:
              typeof r.verifiedAt === 'string' && Number.isFinite(Date.parse(r.verifiedAt))
                ? r.verifiedAt
                : new Date().toISOString(),
            source: r.source === 'curated' ? ('curated' as const) : ('user_submitted' as const),
            approved: typeof r.approved === 'boolean' ? r.approved : true,
          }))
          .slice(0, 100)
      : [],
    cacheHitsSaved,
    campaignCache:
      parsed.campaignCache && typeof parsed.campaignCache === 'object'
        ? parsed.campaignCache
        : {},
    campaignRefreshCooldowns:
      parsed.campaignRefreshCooldowns && typeof parsed.campaignRefreshCooldowns === 'object'
        ? parsed.campaignRefreshCooldowns
        : {},
    discoveredCatalogCache:
      parsed.discoveredCatalogCache &&
      typeof parsed.discoveredCatalogCache === 'object' &&
      Array.isArray(parsed.discoveredCatalogCache.campaigns)
        ? parsed.discoveredCatalogCache
        : undefined,
    telemetryEvents: Array.isArray(parsed.telemetryEvents)
      ? parsed.telemetryEvents
          .filter(
            (e): e is TelemetryEvent =>
              Boolean(
                e &&
                  typeof e === 'object' &&
                  typeof e.id === 'string' &&
                  typeof e.eventName === 'string' &&
                  typeof e.sessionId === 'string'
              )
          )
          .slice(0, 2000)
      : [],
    telemetryConsentCounts: {
      acceptedAll: Math.max(
        0,
        Math.round(Number(parsed.telemetryConsentCounts?.acceptedAll ?? 0) || 0)
      ),
      essentialOnly: Math.max(
        0,
        Math.round(Number(parsed.telemetryConsentCounts?.essentialOnly ?? 0) || 0)
      ),
    },
    browserDailyScans:
      parsed.browserDailyScans && typeof parsed.browserDailyScans === 'object'
        ? parsed.browserDailyScans
        : {},
    ipDailyScans:
      parsed.ipDailyScans && typeof parsed.ipDailyScans === 'object'
        ? parsed.ipDailyScans
        : {},
    referralSignupsByIp:
      parsed.referralSignupsByIp && typeof parsed.referralSignupsByIp === 'object'
        ? parsed.referralSignupsByIp
        : {},
    credits: normalizedCreditsMap,
    adminAuditLogs: Array.isArray(parsed.adminAuditLogs)
      ? parsed.adminAuditLogs
          .filter(
            (l): l is AdminAuditLogEntry =>
              Boolean(
                l &&
                  typeof l === 'object' &&
                  typeof l.id === 'string' &&
                  typeof l.actorEmail === 'string' &&
                  typeof l.action === 'string' &&
                  typeof l.detail === 'string'
              )
          )
          .slice(0, 200)
      : [],
    usedReceiptHashes: Array.isArray(parsed.usedReceiptHashes)
      ? Array.from(
          new Set(
            parsed.usedReceiptHashes
              .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
              .map((h) => h.trim())
          )
        ).slice(-5000)
      : [],
    processedWhopEventIds: Array.isArray(parsed.processedWhopEventIds)
      ? Array.from(
          new Set(
            parsed.processedWhopEventIds
              .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
              .map((id) => id.trim())
          )
        ).slice(-5000)
      : [],
  };
}

function readDbFromDisk(dbPath = resolveDbPath()): ClipfyDatabase {
  ensureLocalDataDirs();
  if (!fs.existsSync(dbPath)) {
    const initial = defaultDb();
    fs.writeFileSync(dbPath, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  try {
    const raw = fs.readFileSync(dbPath, 'utf8');
    return normalizeLoadedDb(JSON.parse(raw));
  } catch (err) {
    console.error('Failed to read clipfy-db.json:', err instanceof Error ? err.message : err);
    return defaultDb();
  }
}

function writeDbAtomicallyToDisk(db: ClipfyDatabase, dbPath = resolveDbPath()): void {
  ensureLocalDataDirs();
  const tmpPath = `${dbPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpPath, dbPath);
}

async function bestEffortMirrorCoreEntitiesToSupabase(
  client: SupabaseClient,
  payload: ClipfyDatabase,
  updatedAtIso: string
): Promise<void> {
  const mirrorJobs: PromiseLike<unknown>[] = [];

  if (Array.isArray(payload.users) && payload.users.length > 0) {
    const userRows = payload.users.slice(0, 500).map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role || (u.is_admin ? 'admin' : u.isModerator ? 'moderator' : 'creator'),
      plan_tier: u.planTier || 'free',
      credits: u.credits,
      suspended: Boolean(u.suspended),
      data: u,
      updated_at: updatedAtIso,
    }));
    mirrorJobs.push(client.from('users').upsert(userRows, { onConflict: 'id' }));
  }

  if (Array.isArray(payload.creditLedger) && payload.creditLedger.length > 0) {
    const ledgerRows = payload.creditLedger.slice(0, 200).map((entry) => ({
      id: entry.id,
      user_id: entry.userId,
      delta: entry.delta,
      type: entry.type || (entry.delta >= 0 ? 'CREDIT_GRANT' : 'CREDIT_DEDUCTION'),
      reason: entry.reason,
      campaign_id: entry.campaignId || null,
      created_at: entry.createdAt,
    }));
    mirrorJobs.push(
      client.from('credit_ledger').upsert(ledgerRows, { onConflict: 'id' })
    );
  }

  const cacheEntries = Object.values(payload.campaignCache || {});
  if (cacheEntries.length > 0) {
    const cacheRows = cacheEntries.slice(0, 200).map((entry) => ({
      campaign_slug: entry.campaignSlug,
      cr_campaign_id: entry.crCampaignId,
      url: entry.url,
      title: entry.title,
      cached_at: entry.cachedAt,
      data: entry,
    }));
    mirrorJobs.push(
      client
        .from('campaign_cache')
        .upsert(cacheRows, { onConflict: 'campaign_slug' })
    );
  }

  if (Array.isArray(payload.publishedClips) && payload.publishedClips.length > 0) {
    const clipRows = payload.publishedClips.slice(0, 300).map((clip) => ({
      id: clip.id,
      user_id: clip.userId,
      campaign_id: clip.campaignId,
      platform: clip.platform,
      post_url: clip.postUrl,
      views: clip.views,
      estimated_earnings: clip.estimatedEarnings,
      status: clip.status || 'Posted',
      updated_at: clip.lastSyncedAt || clip.createdAt,
    }));
    mirrorJobs.push(
      client.from('tracked_clips').upsert(clipRows, { onConflict: 'id' })
    );
  }

  if (Array.isArray(payload.supportTickets) && payload.supportTickets.length > 0) {
    const ticketRows = payload.supportTickets.slice(0, 200).map((t) => ({
      id: t.id,
      user_id: t.userId || null,
      email: t.email,
      subject: t.subject || null,
      category: t.category,
      campaign_url: t.campaignUrl || null,
      message: t.message,
      status: t.status,
      updated_at: t.updatedAt || t.createdAt,
      data: t,
    }));
    mirrorJobs.push(
      client.from('support_tickets').upsert(ticketRows, { onConflict: 'id' })
    );
  }

  if (mirrorJobs.length > 0) {
    await Promise.allSettled(mirrorJobs);
  }
}

function createSdkSupabaseStateClient(url: string, apiKey: string): SupabaseStateClient {
  const client: SupabaseClient = createClient(url, apiKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  return {
    async loadState(rowId: string) {
      const { data, error } = await client
        .from('clipfy_state')
        .select('id, data, updated_at')
        .eq('id', rowId)
        .maybeSingle();

      if (error) {
        return { data: null, error: error.message };
      }
      if (!data || !data.data) {
        return { data: null };
      }
      return { data: data.data as Partial<ClipfyDatabase> };
    },
    async saveState(rowId: string, payload: ClipfyDatabase, updatedAtIso: string) {
      const { error } = await client.from('clipfy_state').upsert(
        {
          id: rowId,
          data: payload,
          updated_at: updatedAtIso,
        },
        { onConflict: 'id' }
      );
      if (error) {
        return { error: error.message };
      }
      try {
        await bestEffortMirrorCoreEntitiesToSupabase(client, payload, updatedAtIso);
      } catch {
        // Optional normalized entity tables mirror is best-effort
      }
      return {};
    },
  };
}

export interface StorageControllerOptions {
  supabaseClient?: SupabaseStateClient | null;
  debounceMs?: number;
  dbPath?: string;
  forceMode?: StorageBackendMode;
  logger?: Pick<Console, 'log' | 'error'>;
}

function detectNonServiceSupabaseKey(key: string): string | null {
  const trimmed = key.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('sb_publishable_')) {
    return 'SUPABASE_SERVICE_ROLE_KEY is a publishable key instead of a service_role secret key';
  }
  const parts = trimmed.split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(
        Buffer.from(parts[1], 'base64url').toString('utf8')
      ) as { role?: unknown };
      if (typeof payload.role === 'string' && payload.role !== 'service_role') {
        return `SUPABASE_SERVICE_ROLE_KEY has JWT role "${payload.role}" instead of "service_role"`;
      }
    } catch {
      // Ignore malformed JWT segment and let client attempt connection
    }
  }
  return null;
}

export function createDbController(options: StorageControllerOptions = {}) {
  const logger = options.logger ?? console;
  const debounceMs = options.debounceMs ?? SUPABASE_WRITE_DEBOUNCE_MS;

  let activeMode: StorageBackendMode = 'local_json';
  let activeSupabaseKeyMode: 'service_role' | 'anon' | null = null;
  let activeSupabase: SupabaseStateClient | null = null;
  let memoryCache: ClipfyDatabase | null = null;
  let initialized = false;
  let fallbackLogged = false;
  let lastFallbackReason: string | null = null;
  let cachedCwd = process.cwd();
  let dbRevision = 0;
  let persistedRevision = 0;
  let mutationQueue: Promise<void> = Promise.resolve();
  let flushQueue: Promise<void> = Promise.resolve();
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let initPromise: Promise<void> | null = null;

  function resolveTargetPath(): string {
    return options.dbPath ?? resolveDbPath();
  }

  function resolveConfiguredMode(): {
    mode: StorageBackendMode;
    url?: string;
    key?: string;
    keyMode?: 'service_role' | 'anon';
    skipReason?: string;
  } {
    if (options.forceMode === 'supabase' && options.supabaseClient) {
      return { mode: 'supabase', keyMode: 'service_role' };
    }
    if (options.forceMode === 'local_json') {
      return { mode: 'local_json' };
    }
    const url = process.env.SUPABASE_URL?.trim();
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    const anonKey = process.env.SUPABASE_ANON_KEY?.trim();
    if (url && serviceKey) {
      const keyIssue = detectNonServiceSupabaseKey(serviceKey);
      if (keyIssue) {
        return { mode: 'local_json', skipReason: keyIssue };
      }
      return { mode: 'supabase', url, key: serviceKey, keyMode: 'service_role' };
    }
    if (url && anonKey) {
      return { mode: 'supabase', url, key: anonKey, keyMode: 'anon' };
    }
    return { mode: 'local_json' };
  }

  function ensureLocalHydrated(): ClipfyDatabase {
    const cwdChanged = !options.dbPath && process.cwd() !== cachedCwd;
    if (!memoryCache || cwdChanged) {
      cachedCwd = process.cwd();
      memoryCache = readDbFromDisk(resolveTargetPath());
      if (!fallbackLogged) {
        logger.log('[DB] Running in local JSON fallback mode');
        fallbackLogged = true;
      }
      initialized = true;
    }
    return memoryCache;
  }

  function fallbackToLocalJson(reason: string): void {
    lastFallbackReason = reason;
    activeMode = 'local_json';
    activeSupabaseKeyMode = null;
    activeSupabase = null;
    if (memoryCache) {
      writeDbAtomicallyToDisk(memoryCache, resolveTargetPath());
      persistedRevision = dbRevision;
      initialized = true;
      if (!fallbackLogged) {
        logger.log('[DB] Running in local JSON fallback mode');
        fallbackLogged = true;
      }
    } else {
      ensureLocalHydrated();
    }
  }

  async function persistSupabaseRevision(): Promise<void> {
    if (activeMode !== 'supabase' || !activeSupabase || !memoryCache) return;

    while (persistedRevision < dbRevision) {
      const targetRevision = dbRevision;
      const snapshotPayload = structuredClone(memoryCache);
      let result: { error?: string };
      try {
        result = await activeSupabase.saveState(
          CLIPFY_STATE_ROW_ID,
          snapshotPayload,
          new Date().toISOString()
        );
      } catch (err) {
        result = { error: err instanceof Error ? err.message : String(err) };
      }
      if (result.error) {
        fallbackToLocalJson(result.error);
        break;
      }
      persistedRevision = Math.max(persistedRevision, targetRevision);
    }
  }

  function scheduleSupabaseFlush(): void {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      flushQueue = flushQueue.then(persistSupabaseRevision, persistSupabaseRevision);
    }, debounceMs);
    if (typeof debounceTimer.unref === 'function') {
      debounceTimer.unref();
    }
  }

  async function initDb(): Promise<void> {
    if (initPromise) return initPromise;

    initPromise = (async () => {
      const config = resolveConfiguredMode();

      if (config.skipReason) {
        lastFallbackReason = config.skipReason;
      }

      if (config.mode === 'supabase') {
        activeSupabase =
          options.supabaseClient ??
          createSdkSupabaseStateClient(config.url!, config.key!);

        let loaded: { data: Partial<ClipfyDatabase> | null; error?: string };
        try {
          loaded = await activeSupabase.loadState(CLIPFY_STATE_ROW_ID);
        } catch (err) {
          loaded = { data: null, error: err instanceof Error ? err.message : String(err) };
        }
        if (loaded.error) {
          fallbackToLocalJson(loaded.error);
          return;
        }

        activeMode = 'supabase';
        activeSupabaseKeyMode = config.keyMode ?? 'service_role';
        lastFallbackReason = null;
        if (loaded.data) {
          memoryCache = normalizeLoadedDb(loaded.data);
        } else {
          const targetPath = resolveTargetPath();
          const initialSeed = fs.existsSync(targetPath)
            ? readDbFromDisk(targetPath)
            : defaultDb();
          memoryCache = initialSeed;
          let seedSave: { error?: string };
          try {
            seedSave = await activeSupabase.saveState(
              CLIPFY_STATE_ROW_ID,
              structuredClone(memoryCache),
              new Date().toISOString()
            );
          } catch (err) {
            seedSave = { error: err instanceof Error ? err.message : String(err) };
          }
          if (seedSave.error) {
            fallbackToLocalJson(seedSave.error);
            return;
          }
        }
        initialized = true;
        logger.log('[DB] Connected to Supabase Postgres (clipfy_state)');
        return;
      }

      activeMode = 'local_json';
      activeSupabaseKeyMode = null;
      activeSupabase = null;
      ensureLocalHydrated();
    })();

    try {
      await initPromise;
    } finally {
      initPromise = null;
    }
  }

  function getDbSnapshot(): ClipfyDatabase {
    if (activeMode === 'supabase' && memoryCache) {
      return memoryCache;
    }
    return ensureLocalHydrated();
  }

  async function mutateDb<T>(
    mutator: (db: ClipfyDatabase) => Promise<T> | T
  ): Promise<T> {
    let result!: T;
    const run = async () => {
      if (!initialized && resolveConfiguredMode().mode === 'supabase') {
        await initDb();
      }
      const base =
        activeMode === 'supabase' && memoryCache
          ? memoryCache
          : ensureLocalHydrated();

      const draft = structuredClone(base);
      result = await mutator(draft);
      memoryCache = draft;
      dbRevision += 1;

      if (activeMode === 'supabase' && activeSupabase) {
        scheduleSupabaseFlush();
      } else {
        writeDbAtomicallyToDisk(draft, resolveTargetPath());
        persistedRevision = dbRevision;
      }
    };

    mutationQueue = mutationQueue.then(run, run);
    await mutationQueue;
    return result;
  }

  async function flushDbWrites(): Promise<void> {
    await mutationQueue;
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (activeMode === 'supabase' && activeSupabase) {
      flushQueue = flushQueue.then(persistSupabaseRevision, persistSupabaseRevision);
      await flushQueue;
    }
  }

  function getStorageMode(): StorageBackendMode {
    return activeMode;
  }

  function getSupabaseKeyMode(): 'service_role' | 'anon' | null {
    return activeSupabaseKeyMode;
  }

  function getFallbackReason(): string | null {
    return lastFallbackReason;
  }

  return {
    initDb,
    getDbSnapshot,
    mutateDb,
    flushDbWrites,
    getStorageMode,
    getSupabaseKeyMode,
    getFallbackReason,
  };
}

const defaultController = createDbController();

export const initDb = defaultController.initDb;
export const getDbSnapshot = defaultController.getDbSnapshot;
export const mutateDb = defaultController.mutateDb;
export const flushDbWrites = defaultController.flushDbWrites;
export const getStorageMode = defaultController.getStorageMode;
export const getSupabaseKeyMode = defaultController.getSupabaseKeyMode;
export const getDbFallbackReason = defaultController.getFallbackReason;

export const DEFAULT_REMIX_DEFAULTS = {
  aspectRatio: '9:16' as const,
  captionStyle: 'bold_hormozi' as const,
  autoIncludeMandatoryHashtags: true,
  autoIncludeRequiredCaption: true,
};

const DEFAULT_ADMIN_EMAIL = 'orcunkaan@gmail.com';
const DEFAULT_ADMIN_PASSWORD_SCRYPT_HASH =
  '8f7fed2a1062d7db44dac7ea286698f7:0f041a2aa68c67f753fec46afa21271895ce1376b64f6c56bbccac7916b6ea5dbcebf2956bc4b51012e259a2eee02de2d1c45b2a71ec26faf95655025bc887f4';

export function getConfiguredAdminEmails(): string[] {
  const emails = new Set<string>();
  const single = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if (single && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(single)) {
    emails.add(single);
  }
  const multi = process.env.ADMIN_EMAILS?.trim().toLowerCase();
  if (multi) {
    multi
      .split(',')
      .map((e) => e.trim())
      .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))
      .forEach((e) => emails.add(e));
  }
  if (emails.size === 0) {
    emails.add(DEFAULT_ADMIN_EMAIL);
  }
  return Array.from(emails);
}

export function getConfiguredAdminEmail(): string {
  const adminEmails = getConfiguredAdminEmails();
  return adminEmails[0] || DEFAULT_ADMIN_EMAIL;
}

export function ensureDefaultAdminUserInDraft(db: ClipfyDatabase): boolean {
  const adminEmail = getConfiguredAdminEmail();
  const configuredAdmins = getConfiguredAdminEmails();
  const envPassword = process.env.ADMIN_PASSWORD?.trim();

  // Promote any user whose email is in configuredAdmins
  let changed = false;
  for (const u of db.users) {
    if (configuredAdmins.includes(u.email.toLowerCase()) && !u.is_admin) {
      u.is_admin = true;
      changed = true;
    }
  }

  const existing = db.users.find((u) => u.email.toLowerCase() === adminEmail);

  if (existing) {
    if (!existing.is_admin) {
      existing.is_admin = true;
      changed = true;
    }
    if (!existing.passwordHash) {
      existing.passwordHash = envPassword
        ? hashPassword(envPassword)
        : DEFAULT_ADMIN_PASSWORD_SCRYPT_HASH;
      changed = true;
    } else if (envPassword) {
      existing.passwordHash = hashPassword(envPassword);
      changed = true;
    }
    return changed;
  }

  const adminUser: User = {
    id: `usr_admin_${stableUrlHash(adminEmail)}`,
    email: adminEmail,
    name: adminEmail === DEFAULT_ADMIN_EMAIL ? 'Orcun Kaan' : 'Workspace Admin',
    passwordHash: envPassword
      ? hashPassword(envPassword)
      : DEFAULT_ADMIN_PASSWORD_SCRYPT_HASH,
    is_admin: true,
    isModerator: false,
    role: 'admin',
    planTier: 'pro',
    suspended: false,
    campaignsAnalyzedCount: 0,
    credits: 500,
    creditWallet: {
      balance: 500,
      monthlyAllocation: 500,
      ledger: [
        {
          id: `cred_init_${Date.now()}`,
          delta: 500,
          type: 'CREDIT_GRANT',
          reason: 'Initial administrator workspace credit balance',
          timestamp: new Date().toISOString(),
        },
      ],
    },
    totalSpentCredits: 0,
    personalCrStatus: 'not_connected',
    remixDefaults: { ...DEFAULT_REMIX_DEFAULTS },
    channelKits: [],
    remixBlueprints: [],
    createdAt: new Date().toISOString(),
  };

  db.users.push(adminUser);
  if (!db.credits || typeof db.credits !== 'object') {
    db.credits = {};
  }
  db.credits[adminUser.id] = adminUser.creditWallet!;
  if (db.campaigns.length === 0) {
    seedStarterWorkspaceForUser(db, adminUser.id);
  }
  appendActivity(db, {
    userId: adminUser.id,
    type: 'admin_adjustment',
    title: 'Primary Admin Account Provisioned',
    detail: `Configured administrator access for ${adminEmail}.`,
    creditsDelta: adminUser.credits,
  });
  appendCreditLedger(db, {
    userId: adminUser.id,
    delta: adminUser.credits,
    reason: 'Initial administrator workspace credit balance',
  });
  return true;
}

export async function ensureDefaultAdminAccount(): Promise<void> {
  await mutateDb((db) => {
    ensureDefaultAdminUserInDraft(db);
  });
}

export function resolveEffectivePlanTier(
  db: ClipfyDatabase,
  user: User,
  nowMs = Date.now()
): { planTier: PlanTier; ownPlanTier: PlanTier; agencyOwnerEmail?: string } {
  const ownPlanTier: PlanTier =
    user.planTier === 'agency'
      ? 'agency'
      : user.planTier === 'pro' || user.is_admin
      ? 'pro'
      : 'free';

  if (ownPlanTier === 'agency' || ownPlanTier === 'pro') {
    return { planTier: ownPlanTier, ownPlanTier };
  }

  if (user.proTrialExpiresAt) {
    const trialExpiresMs = Date.parse(user.proTrialExpiresAt);
    if (Number.isFinite(trialExpiresMs) && trialExpiresMs > nowMs) {
      return { planTier: 'pro', ownPlanTier: 'free' };
    }
  }

  const userEmail = (user.email || '').trim().toLowerCase();
  if (userEmail) {
    const owner = (db.users || []).find(
      (candidate) =>
        candidate.id !== user.id &&
        candidate.planTier === 'agency' &&
        !candidate.suspended &&
        Array.isArray(candidate.agencyTeamEmails) &&
        candidate.agencyTeamEmails
          .slice(0, 4)
          .some((seat) => seat.trim().toLowerCase() === userEmail)
    );
    if (owner) {
      return {
        planTier: 'pro',
        ownPlanTier: 'free',
        agencyOwnerEmail: owner.email,
      };
    }
  }

  return { planTier: 'free', ownPlanTier: 'free' };
}

export function touchUserActivity(
  db: ClipfyDatabase,
  userId: string,
  nowIso = new Date().toISOString()
): void {
  const target = (db.users || []).find((u) => u.id === userId);
  if (target) {
    target.lastActiveAt = nowIso;
  }
}

export function recordUserClipperStreak(
  db: ClipfyDatabase,
  userId: string,
  now = new Date()
): number {
  const target = (db.users || []).find((u) => u.id === userId);
  if (!target) return 0;

  const todayStr = now.toISOString().slice(0, 10);
  const yesterdayStr = new Date(now.getTime() - 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

  const currentStreak =
    typeof target.streakDays === 'number' && Number.isFinite(target.streakDays)
      ? Math.max(0, Math.round(target.streakDays))
      : 0;

  if (target.streakLastDate === todayStr) {
    target.streakDays = Math.max(1, currentStreak);
  } else if (target.streakLastDate === yesterdayStr) {
    target.streakDays = Math.max(1, currentStreak) + 1;
    target.streakLastDate = todayStr;
  } else {
    target.streakDays = 1;
    target.streakLastDate = todayStr;
  }

  target.lastActiveAt = now.toISOString();
  return target.streakDays;
}

export function hasProOrAgencyAccess(db: ClipfyDatabase, user: User): boolean {
  const resolved = resolveEffectivePlanTier(db, user);
  return resolved.planTier === 'pro' || resolved.planTier === 'agency';
}

export const PLAN_MONTHLY_ALLOCATIONS: Record<PlanTier, number> = {
  free: 25,
  pro: 500,
  agency: 2000,
};

export const CREDIT_ACTION_COSTS = {
  cached_brief: 0,
  live_analyze: 5,
  hook_studio: 3,
  rejection_shield: 1,
  clips_sync: 1,
  slice_chat_over_daily: 1,
} as const;

export const CREDIT_ACTION_SCHEDULE: CreditActionScheduleItem[] = [
  { action: 'cached_brief', cost: 0, label: 'Cached Brief Audit (<4h)' },
  { action: 'live_analyze', cost: 5, label: 'Live Campaign Scrape & Top 5 Audit' },
  { action: 'hook_studio', cost: 3, label: 'AI Hook Studio & .SRT Export' },
  { action: 'rejection_shield', cost: 1, label: 'Rejection Shield Compliance Audit' },
  { action: 'clips_sync', cost: 1, label: 'My Clips Live Metrics Sync' },
  {
    action: 'slice_chat_over_daily',
    cost: 1,
    label: 'SLICE AI Chat (after 5 free daily Pro msgs)',
  },
];

export const PRO_SLICE_FREE_DAILY_MESSAGES = 5;
export const FREE_DAILY_FRESH_SCANS = 2;

export function extractClientIp(req: {
  headers?: Record<string, string | string[] | undefined>;
  ip?: string;
  socket?: { remoteAddress?: string };
}): string {
  const fwd = req.headers?.['x-forwarded-for'];
  const rawFwd = Array.isArray(fwd) ? fwd[0] : fwd;
  const candidate =
    (typeof rawFwd === 'string' && rawFwd.split(',')[0]?.trim()) ||
    req.ip ||
    req.socket?.remoteAddress ||
    'unknown';
  return candidate.replace(/^::ffff:/i, '').trim() || 'unknown';
}

export function normalizeReferralEmail(email: string): string {
  const clean = String(email || '').trim().toLowerCase();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return clean;
  let local = clean.slice(0, atIdx);
  let domain = clean.slice(atIdx + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  const plusIdx = local.indexOf('+');
  if (plusIdx > 0) {
    local = local.slice(0, plusIdx);
  }
  if (domain === 'gmail.com') {
    local = local.replace(/\./g, '');
  }
  return `${local}@${domain}`;
}

export function sanitizeBrowserQuotaId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (cleaned.length < 6 || cleaned.length > 64) return null;
  return cleaned;
}

function sanitizeIpQuotaKey(rawIp?: string | null): string | null {
  if (typeof rawIp !== 'string') return null;
  const clean = rawIp.replace(/^::ffff:/i, '').trim();
  if (!clean || clean === 'unknown') return null;
  return clean.slice(0, 80);
}

export function resolveDailyScanQuota(
  db: ClipfyDatabase,
  user: User,
  browserId?: string | null,
  nowMs = Date.now(),
  clientIp?: string | null
): {
  proStudioActive: boolean;
  dailyScansUsed: number;
  dailyScansLimit: number | null;
  dailyScansRemaining: number | null;
  exceeded: boolean;
} {
  const resolvedPlan = resolveEffectivePlanTier(db, user, nowMs);
  const proStudioActive =
    resolvedPlan.planTier !== 'free' || Boolean(user.proStudioEnabled);
  const today = new Date(nowMs).toISOString().slice(0, 10);
  const userUsed =
    user.dailyScanUsageDate === today &&
    typeof user.dailyScanUsageCount === 'number' &&
    Number.isFinite(user.dailyScanUsageCount)
      ? Math.max(0, Math.round(user.dailyScanUsageCount))
      : 0;
  const cleanBrowser = sanitizeBrowserQuotaId(browserId);
  const browserUsed =
    cleanBrowser &&
    db.browserDailyScans?.[today]?.[cleanBrowser] &&
    Number.isFinite(db.browserDailyScans[today][cleanBrowser])
      ? Math.max(0, Math.round(db.browserDailyScans[today][cleanBrowser]))
      : 0;
  const cleanIp = sanitizeIpQuotaKey(clientIp);
  const ipUsed =
    !proStudioActive &&
    cleanIp &&
    db.ipDailyScans?.[today]?.[cleanIp] &&
    Number.isFinite(db.ipDailyScans[today][cleanIp])
      ? Math.max(0, Math.round(db.ipDailyScans[today][cleanIp]))
      : 0;
  const dailyScansUsed = Math.max(userUsed, browserUsed, ipUsed);
  const dailyScansLimit = proStudioActive ? null : FREE_DAILY_FRESH_SCANS;
  const dailyScansRemaining =
    dailyScansLimit === null ? null : Math.max(0, dailyScansLimit - dailyScansUsed);
  const exceeded = dailyScansLimit !== null && dailyScansUsed >= dailyScansLimit;
  return {
    proStudioActive,
    dailyScansUsed,
    dailyScansLimit,
    dailyScansRemaining,
    exceeded,
  };
}

export function recordFreshCampaignScanUsage(
  db: ClipfyDatabase,
  user: User,
  browserId?: string | null,
  nowMs = Date.now(),
  clientIp?: string | null
): void {
  const today = new Date(nowMs).toISOString().slice(0, 10);
  const prevUserCount =
    user.dailyScanUsageDate === today &&
    typeof user.dailyScanUsageCount === 'number' &&
    Number.isFinite(user.dailyScanUsageCount)
      ? Math.max(0, Math.round(user.dailyScanUsageCount))
      : 0;
  const cleanBrowser = sanitizeBrowserQuotaId(browserId);
  const prevBrowserCount =
    cleanBrowser && db.browserDailyScans?.[today]?.[cleanBrowser]
      ? Math.max(0, Math.round(db.browserDailyScans[today][cleanBrowser]))
      : 0;
  const cleanIp = sanitizeIpQuotaKey(clientIp);
  const resolvedPlan = resolveEffectivePlanTier(db, user, nowMs);
  const proStudioActive =
    resolvedPlan.planTier !== 'free' || Boolean(user.proStudioEnabled);
  const prevIpCount =
    !proStudioActive && cleanIp && db.ipDailyScans?.[today]?.[cleanIp]
      ? Math.max(0, Math.round(db.ipDailyScans[today][cleanIp]))
      : 0;
  const nextCount = Math.max(prevUserCount, prevBrowserCount, prevIpCount) + 1;
  user.dailyScanUsageDate = today;
  user.dailyScanUsageCount = nextCount;

  if (cleanBrowser) {
    if (!db.browserDailyScans || typeof db.browserDailyScans !== 'object') {
      db.browserDailyScans = {};
    }
    for (const dateKey of Object.keys(db.browserDailyScans)) {
      if (dateKey !== today) {
        delete db.browserDailyScans[dateKey];
      }
    }
    if (!db.browserDailyScans[today]) {
      db.browserDailyScans[today] = {};
    }
    db.browserDailyScans[today][cleanBrowser] = nextCount;
  }

  if (cleanIp && !proStudioActive) {
    if (!db.ipDailyScans || typeof db.ipDailyScans !== 'object') {
      db.ipDailyScans = {};
    }
    for (const dateKey of Object.keys(db.ipDailyScans)) {
      if (dateKey !== today) {
        delete db.ipDailyScans[dateKey];
      }
    }
    if (!db.ipDailyScans[today]) {
      db.ipDailyScans[today] = {};
    }
    db.ipDailyScans[today][cleanIp] = nextCount;
  }
}

export function getMonthlyAllocationForTier(tier: PlanTier | undefined): number {
  if (tier === 'agency') return PLAN_MONTHLY_ALLOCATIONS.agency;
  if (tier === 'pro') return PLAN_MONTHLY_ALLOCATIONS.pro;
  return PLAN_MONTHLY_ALLOCATIONS.free;
}

export function resolveCreditWalletOwner(
  db: ClipfyDatabase,
  user: User
): { owner: User; teamPoolOwnerEmail: string | null } {
  const ownTier: PlanTier =
    user.planTier === 'agency'
      ? 'agency'
      : user.planTier === 'pro' || user.is_admin
      ? 'pro'
      : 'free';

  if (ownTier === 'free') {
    const userEmail = (user.email || '').trim().toLowerCase();
    if (userEmail) {
      const agencyOwner = (db.users || []).find(
        (candidate) =>
          candidate.id !== user.id &&
          candidate.planTier === 'agency' &&
          !candidate.suspended &&
          Array.isArray(candidate.agencyTeamEmails) &&
          candidate.agencyTeamEmails
            .slice(0, 4)
            .some((seat) => seat.trim().toLowerCase() === userEmail)
      );
      if (agencyOwner) {
        return { owner: agencyOwner, teamPoolOwnerEmail: agencyOwner.email };
      }
    }
  }

  return { owner: user, teamPoolOwnerEmail: null };
}

export function syncUserCreditWallet(db: ClipfyDatabase, user: User): CreditWallet {
  if (!db.credits || typeof db.credits !== 'object') {
    db.credits = {};
  }
  const ownTier: PlanTier =
    user.planTier === 'agency'
      ? 'agency'
      : user.planTier === 'pro' || user.is_admin
      ? 'pro'
      : 'free';
  const defaultAlloc = getMonthlyAllocationForTier(ownTier);
  const existing = db.credits[user.id] || user.creditWallet;
  const balance =
    typeof existing?.balance === 'number' && Number.isFinite(existing.balance)
      ? Math.max(0, Math.round(existing.balance))
      : typeof user.credits === 'number' && Number.isFinite(user.credits)
      ? Math.max(0, Math.round(user.credits))
      : defaultAlloc;
  const monthlyAllocation =
    typeof existing?.monthlyAllocation === 'number' &&
    Number.isFinite(existing.monthlyAllocation) &&
    existing.monthlyAllocation > 0
      ? Math.round(existing.monthlyAllocation)
      : defaultAlloc;
  const ledger = Array.isArray(existing?.ledger) ? existing.ledger.slice(0, 100) : [];

  const wallet: CreditWallet = {
    balance,
    monthlyAllocation,
    ...(typeof existing?.lastDailyClaimAt === 'string'
      ? { lastDailyClaimAt: existing.lastDailyClaimAt }
      : {}),
    ledger,
  };

  db.credits[user.id] = wallet;
  user.creditWallet = wallet;
  user.credits = wallet.balance;
  return wallet;
}

export function chargeCreditsAtomic(
  db: ClipfyDatabase,
  params: {
    actorUserId: string;
    amount: number;
    reason: string;
    campaignId?: string;
  }
):
  | { ok: true; owner: User; wallet: CreditWallet; deltaApplied: number }
  | { ok: false; code: 'INSUFFICIENT_CREDITS'; required: number; balance: number } {
  const actor = (db.users || []).find((u) => u.id === params.actorUserId);
  if (!actor) {
    return {
      ok: false,
      code: 'INSUFFICIENT_CREDITS',
      required: params.amount,
      balance: 0,
    };
  }

  const { owner } = resolveCreditWalletOwner(db, actor);
  const wallet = syncUserCreditWallet(db, owner);
  const amount = Math.max(0, Math.round(params.amount));

  if (amount === 0) {
    return { ok: true, owner, wallet, deltaApplied: 0 };
  }

  if (wallet.balance < amount) {
    return {
      ok: false,
      code: 'INSUFFICIENT_CREDITS',
      required: amount,
      balance: wallet.balance,
    };
  }

  const nowIso = new Date().toISOString();
  wallet.balance = Math.max(0, wallet.balance - amount);
  const entry: CreditWalletLedgerEntry = {
    id: `wled_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    delta: -amount,
    type: 'CREDIT_DEDUCTION',
    reason: params.reason,
    timestamp: nowIso,
    ...(params.campaignId ? { campaignId: params.campaignId } : {}),
  };
  wallet.ledger = [entry, ...wallet.ledger].slice(0, 100);

  if (!db.credits) db.credits = {};
  db.credits[owner.id] = wallet;
  owner.creditWallet = wallet;
  owner.credits = wallet.balance;
  actor.totalSpentCredits = (actor.totalSpentCredits ?? 0) + amount;

  appendCreditLedger(db, {
    userId: owner.id,
    delta: -amount,
    type: 'CREDIT_DEDUCTION',
    reason:
      owner.id !== actor.id
        ? `${params.reason} (Team member ${actor.email})`
        : params.reason,
    campaignId: params.campaignId,
  });

  return { ok: true, owner, wallet, deltaApplied: -amount };
}

export function grantCreditsToWallet(
  db: ClipfyDatabase,
  params: {
    targetUserId: string;
    delta: number;
    reason: string;
    ledgerType?: CreditLedgerEntry['type'];
    newMonthlyAllocation?: number;
    campaignId?: string;
    resolveTeamPool?: boolean;
  }
): { owner: User; wallet: CreditWallet } | null {
  const target = (db.users || []).find((u) => u.id === params.targetUserId);
  if (!target) return null;

  const shouldResolvePool = params.resolveTeamPool !== false && !params.newMonthlyAllocation;
  const { owner } = shouldResolvePool
    ? resolveCreditWalletOwner(db, target)
    : { owner: target };

  const wallet = syncUserCreditWallet(db, owner);
  const delta = Math.round(params.delta);

  if (
    typeof params.newMonthlyAllocation === 'number' &&
    Number.isFinite(params.newMonthlyAllocation) &&
    params.newMonthlyAllocation > 0
  ) {
    wallet.monthlyAllocation = Math.round(params.newMonthlyAllocation);
  }

  if (delta !== 0) {
    const nextBalance = Math.max(0, wallet.balance + delta);
    const actualDelta = nextBalance - wallet.balance;
    wallet.balance = nextBalance;
    const resolvedType: CreditLedgerEntry['type'] =
      params.ledgerType || (actualDelta > 0 ? 'CREDIT_GRANT' : 'ADMIN_ADJUSTMENT');
    const entry: CreditWalletLedgerEntry = {
      id: `wled_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      delta: actualDelta,
      type: resolvedType,
      reason: params.reason,
      timestamp: new Date().toISOString(),
      ...(params.campaignId ? { campaignId: params.campaignId } : {}),
    };
    wallet.ledger = [entry, ...wallet.ledger].slice(0, 100);
    appendCreditLedger(db, {
      userId: owner.id,
      delta: actualDelta,
      type: resolvedType,
      reason: params.reason,
      campaignId: params.campaignId,
    });
  }

  if (!db.credits) db.credits = {};
  db.credits[owner.id] = wallet;
  owner.creditWallet = wallet;
  owner.credits = wallet.balance;
  return { owner, wallet };
}

export function refundCreditsInDraft(
  db: ClipfyDatabase,
  params: {
    actorUserId: string;
    amount: number;
    reason: string;
    campaignId?: string;
  }
): void {
  const amount = Math.max(0, Math.round(params.amount));
  if (amount <= 0) return;

  const cleanReason = params.reason.startsWith('CREDIT_REFUND')
    ? params.reason
    : `CREDIT_REFUND: ${params.reason}`;

  const granted = grantCreditsToWallet(db, {
    targetUserId: params.actorUserId,
    delta: amount,
    reason: cleanReason,
    ledgerType: 'CREDIT_REFUND',
    campaignId: params.campaignId,
    resolveTeamPool: true,
  });

  if (!granted) return;

  const actor = (db.users || []).find((u) => u.id === params.actorUserId);
  if (actor) {
    actor.totalSpentCredits = Math.max(0, (actor.totalSpentCredits ?? 0) - amount);
  }

  appendActivity(db, {
    userId: params.actorUserId,
    type: 'credit_refund',
    title: 'Automatic Credit Refund',
    detail: cleanReason,
    creditsDelta: amount,
  });
}

export async function refundCreditsAtomic(params: {
  actorUserId: string;
  amount: number;
  reason: string;
  campaignId?: string;
}): Promise<void> {
  const amount = Math.max(0, Math.round(params.amount));
  if (amount <= 0) return;
  try {
    await mutateDb((db) => {
      refundCreditsInDraft(db, params);
    });
  } catch (err) {
    console.error('[Credits] Failed to refund credits:', err instanceof Error ? err.message : err);
  }
}

export function unlockPendingReferralBonusForUser(
  db: ClipfyDatabase,
  userId: string,
  actionType: 'campaign_analyze' | 'clip_log'
): { unlocked: boolean; bonusAmount: number; referrerId?: string } {
  const invitedUser = (db.users || []).find((u) => u.id === userId);
  if (!invitedUser || !invitedUser.pendingReferral) {
    return { unlocked: false, bonusAmount: 0 };
  }
  if (invitedUser.pendingReferral.status !== 'pending_verification') {
    return { unlocked: false, bonusAmount: 0 };
  }

  const referrer = (db.users || []).find(
    (u) => u.id === invitedUser.pendingReferral!.referrerId
  );
  const bonusAmount = Math.max(
    1,
    Math.round(invitedUser.pendingReferral.bonusAmount || 15)
  );
  const nowIso = new Date().toISOString();

  invitedUser.pendingReferral.status = 'verified';
  invitedUser.pendingReferral.verifiedAt = nowIso;
  invitedUser.pendingReferral.verifiedByAction = actionType;

  const actionLabel =
    actionType === 'clip_log' ? 'valid clip logged' : 'campaign analyzed';

  // Unlock +15 Cr for the invited creator
  grantCreditsToWallet(db, {
    targetUserId: invitedUser.id,
    delta: bonusAmount,
    ledgerType: 'REFERRAL_BONUS',
    reason: `REFERRAL_BONUS: Studio Partner welcome bonus verified (${actionLabel})`,
    resolveTeamPool: false,
  });
  appendActivity(db, {
    userId: invitedUser.id,
    type: 'admin_adjustment',
    title: `Referral Bonus Unlocked (+${bonusAmount} Credits)`,
    detail: `Completed first studio action (${actionLabel}) and unlocked +${bonusAmount} credits.`,
    creditsDelta: bonusAmount,
  });
  appendNotification(db, {
    userId: invitedUser.id,
    type: 'referral_reward',
    title: `+${bonusAmount} Referral Bonus Credits Unlocked`,
    message: `Your referral bonus unlocked after your first studio action (${actionLabel}).`,
    dedupeKey: `ref_unlock_invitee_${invitedUser.id}`,
  });

  if (referrer && referrer.id !== invitedUser.id) {
    referrer.referredCount = (referrer.referredCount || 0) + 1;
    referrer.referredUsers = referrer.referredUsers || [];
    const existingEntry = referrer.referredUsers.find(
      (entry) => entry.email.toLowerCase() === invitedUser.email.toLowerCase()
    );
    if (existingEntry) {
      existingEntry.status = 'verified';
      existingEntry.bonusCredits = bonusAmount;
      existingEntry.verifiedAt = nowIso;
      existingEntry.verifiedByAction = actionType;
    } else {
      referrer.referredUsers.push({
        email: invitedUser.email,
        createdAt: invitedUser.createdAt || nowIso,
        planTier: invitedUser.planTier || 'free',
        status: 'verified',
        bonusCredits: bonusAmount,
        verifiedAt: nowIso,
        verifiedByAction: actionType,
      });
    }

    grantCreditsToWallet(db, {
      targetUserId: referrer.id,
      delta: bonusAmount,
      ledgerType: 'REFERRAL_BONUS',
      reason: `REFERRAL_BONUS: Verified referral reward (${invitedUser.email})`,
      resolveTeamPool: false,
    });
    appendActivity(db, {
      userId: referrer.id,
      type: 'admin_adjustment',
      title: `Referral Partner Bonus Unlocked (+${bonusAmount} Credits)`,
      detail: `${invitedUser.email} verified (${actionLabel}). Credited +${bonusAmount} studio credits.`,
      creditsDelta: bonusAmount,
    });
    appendNotification(db, {
      userId: referrer.id,
      type: 'referral_reward',
      title: `Verified Referral Bonus: +${bonusAmount} Credits`,
      message: `${invitedUser.email} completed a real studio action (${actionLabel}) and unlocked +${bonusAmount} credits for both accounts.`,
      dedupeKey: `ref_unlock_referrer_${referrer.id}_${invitedUser.id}`,
    });

    if (referrer.referredCount === 3 && !referrer.referralProClaimedAt) {
      appendNotification(db, {
        userId: referrer.id,
        type: 'referral_reward',
        title: 'Milestone 1 Unlocked: 3 Verified Referrals',
        message:
          'You reached 3 verified referrals. Open Referrals to claim 30 Days of Clipfy Pro and +500 Credits.',
        dedupeKey: `ref_milestone_3_${referrer.id}`,
      });
    } else if (referrer.referredCount === 10 && !referrer.referralAgencyClaimedAt) {
      appendNotification(db, {
        userId: referrer.id,
        type: 'referral_reward',
        title: 'Milestone 2 Unlocked: 10 Verified Referrals',
        message:
          'You reached 10 verified referrals. Open Referrals to claim your Clipfy Agency 5-Seat Pool.',
        dedupeKey: `ref_milestone_10_${referrer.id}`,
      });
    }
  }

  return {
    unlocked: true,
    bonusAmount,
    referrerId: referrer?.id,
  };
}

export function appendAdminAuditLog(
  db: ClipfyDatabase,
  entry: Omit<AdminAuditLogEntry, 'id' | 'createdAt'>
): AdminAuditLogEntry {
  if (!Array.isArray(db.adminAuditLogs)) {
    db.adminAuditLogs = [];
  }
  const item: AdminAuditLogEntry = {
    ...entry,
    id: `audlog_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
  };
  db.adminAuditLogs.unshift(item);
  db.adminAuditLogs = db.adminAuditLogs.slice(0, 200);
  return item;
}

export function sanitizePublicUser(
  user: User,
  db?: ClipfyDatabase,
  options?: { stripAdminFlags?: boolean }
): PublicUser {
  if (!user || typeof user.id !== 'string' || !user.id.trim()) {
    throw new Error('User record is missing a valid id.');
  }
  const resolvedDb = db ?? getDbSnapshot();
  const resolvedPlan = resolveEffectivePlanTier(resolvedDb, user);
  const { owner: walletOwner } = resolveCreditWalletOwner(resolvedDb, user);
  const wallet =
    resolvedDb.credits?.[walletOwner.id] ||
    walletOwner.creditWallet || {
      balance:
        typeof walletOwner.credits === 'number' && Number.isFinite(walletOwner.credits)
          ? Math.max(0, Math.round(walletOwner.credits))
          : getMonthlyAllocationForTier(resolvedPlan.planTier),
      monthlyAllocation: getMonthlyAllocationForTier(
        walletOwner.planTier === 'agency'
          ? 'agency'
          : walletOwner.planTier === 'pro' || walletOwner.is_admin
          ? 'pro'
          : 'free'
      ),
      ledger: [],
    };

  const {
    passwordHash: _ph,
    personalCrCookiesEncrypted: _cr,
    crayoApiKeyEncrypted: _ck,
    signupIp: _ip,
    ...rawRest
  } = user as User & Record<string, unknown>;

  const restRecord: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(rawRest)) {
    if (
      /^(sessiontoken|cookie|cookies|whopwebhooksecretencrypted|botcookiesencrypted)$/i.test(key) ||
      /(?:secret|password|encrypted|accesstoken|refreshtoken|sessiontoken|apikey|privatekey|cookie)/i.test(
        key
      )
    ) {
      continue;
    }
    restRecord[key] = val;
  }
  const rest = restRecord as unknown as Omit<
    User,
    'passwordHash' | 'personalCrCookiesEncrypted' | 'crayoApiKeyEncrypted' | 'signupIp'
  >;

  const sanitizedReferredUsers = Array.isArray(rest.referredUsers)
    ? rest.referredUsers.map((entry) => {
        if (!entry || typeof entry !== 'object') return entry;
        const { signupIp: _entryIp, ...safeEntry } = entry;
        return safeEntry;
      })
    : undefined;

  const sanitizedPendingReferral =
    rest.pendingReferral && typeof rest.pendingReferral === 'object'
      ? (() => {
          const { signupIp: _pendingIp, ...safePending } = rest.pendingReferral;
          return safePending;
        })()
      : undefined;

  const accountVault = Array.isArray(rest.accountVault)
    ? Array.from(
        new Set(
          rest.accountVault
            .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
            .map((h) => `@${h.trim().replace(/^@+/, '').slice(0, 64)}`)
        )
      ).slice(0, 25)
    : undefined;

  const stripAdmin = Boolean(options?.stripAdminFlags);

  return {
    ...rest,
    ...(accountVault ? { accountVault } : {}),
    ...(sanitizedReferredUsers ? { referredUsers: sanitizedReferredUsers } : {}),
    ...(sanitizedPendingReferral ? { pendingReferral: sanitizedPendingReferral } : {}),
    credits: wallet.balance,
    creditWallet: {
      balance: wallet.balance,
      monthlyAllocation: wallet.monthlyAllocation,
      ...(wallet.lastDailyClaimAt ? { lastDailyClaimAt: wallet.lastDailyClaimAt } : {}),
      ledger: Array.isArray(wallet.ledger) ? wallet.ledger.slice(0, 50) : [],
    },
    is_admin: stripAdmin ? false : Boolean(rest.is_admin),
    isModerator: stripAdmin ? false : Boolean(rest.isModerator),
    role: stripAdmin
      ? 'creator'
      : rest.is_admin
      ? 'admin'
      : rest.isModerator
      ? 'moderator'
      : rest.role || 'creator',
    planTier: resolvedPlan.planTier,
    ownPlanTier: resolvedPlan.ownPlanTier,
    effectivePlanTier: resolvedPlan.planTier,
    agencyOwnerEmail: resolvedPlan.agencyOwnerEmail,
    agencyTeamEmails: Array.isArray(rest.agencyTeamEmails) ? rest.agencyTeamEmails.slice(0, 4) : [],
    watchedCampaignSlugs: Array.isArray(rest.watchedCampaignSlugs) ? rest.watchedCampaignSlugs : [],
    suspended: Boolean(rest.suspended),
    campaignsAnalyzedCount:
      typeof rest.campaignsAnalyzedCount === 'number' && Number.isFinite(rest.campaignsAnalyzedCount)
        ? rest.campaignsAnalyzedCount
        : 0,
    totalSpentCredits:
      typeof rest.totalSpentCredits === 'number' && Number.isFinite(rest.totalSpentCredits)
        ? rest.totalSpentCredits
        : 0,
    channelKits: Array.isArray(rest.channelKits) ? rest.channelKits : [],
    connectedYouTubeChannels: Array.isArray(rest.connectedYouTubeChannels)
      ? rest.connectedYouTubeChannels
      : [],
    socialThemePages: Array.isArray(rest.socialThemePages) ? rest.socialThemePages : [],
    remixBlueprints: Array.isArray(rest.remixBlueprints) ? rest.remixBlueprints : [],
    personalCrStatus: rest.personalCrStatus || 'not_connected',
    leaderboardPrivacy:
      rest.showOnLeaderboard === false || rest.leaderboardPrivacy === 'masked'
        ? 'masked'
        : 'public',
    xrayUsageDate: typeof rest.xrayUsageDate === 'string' ? rest.xrayUsageDate : undefined,
    xrayUsageCount:
      typeof rest.xrayUsageCount === 'number' && Number.isFinite(rest.xrayUsageCount)
        ? Math.max(0, Math.round(rest.xrayUsageCount))
        : 0,
    stallScanUsageDate:
      typeof rest.stallScanUsageDate === 'string' ? rest.stallScanUsageDate : undefined,
    stallScanUsageCount:
      typeof rest.stallScanUsageCount === 'number' && Number.isFinite(rest.stallScanUsageCount)
        ? Math.max(0, Math.round(rest.stallScanUsageCount))
        : 0,
    dailyScanUsageDate:
      typeof rest.dailyScanUsageDate === 'string' ? rest.dailyScanUsageDate : undefined,
    dailyScanUsageCount:
      typeof rest.dailyScanUsageCount === 'number' && Number.isFinite(rest.dailyScanUsageCount)
        ? Math.max(0, Math.round(rest.dailyScanUsageCount))
        : 0,
    proStudioEnabled: Boolean(rest.proStudioEnabled),
    ...(() => {
      const scanQuota = resolveDailyScanQuota(resolvedDb, user);
      return {
        proStudioActive: scanQuota.proStudioActive,
        dailyScansUsed: scanQuota.dailyScansUsed,
        dailyScansLimit: scanQuota.dailyScansLimit,
        dailyScansRemaining: scanQuota.dailyScansRemaining,
      };
    })(),
    sliceChatUsageDate:
      typeof rest.sliceChatUsageDate === 'string' ? rest.sliceChatUsageDate : undefined,
    sliceChatUsageCount:
      typeof rest.sliceChatUsageCount === 'number' && Number.isFinite(rest.sliceChatUsageCount)
        ? Math.max(0, Math.round(rest.sliceChatUsageCount))
        : 0,
    onboardingProfile:
      rest.onboardingProfile && typeof rest.onboardingProfile === 'object'
        ? rest.onboardingProfile
        : undefined,
    monthlyGoalUsd: sanitizeMonthlyGoalUsd(rest.monthlyGoalUsd),
    clipperDna:
      rest.clipperDna &&
      typeof rest.clipperDna === 'object' &&
      Array.isArray(rest.clipperDna.primaryPillars)
        ? rest.clipperDna
        : undefined,
    streakDays:
      typeof rest.streakDays === 'number' && Number.isFinite(rest.streakDays)
        ? Math.max(0, Math.round(rest.streakDays))
        : 0,
    streakLastDate:
      typeof rest.streakLastDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rest.streakLastDate)
        ? rest.streakLastDate
        : undefined,
    remixDefaults: {
      ...DEFAULT_REMIX_DEFAULTS,
      ...(rest.remixDefaults && typeof rest.remixDefaults === 'object'
        ? rest.remixDefaults
        : {}),
    },
    activationChecklist: normalizeActivationChecklist(rest.activationChecklist),
  };
}

export function toPublicUser(user: User, db?: ClipfyDatabase): PublicUser {
  return sanitizePublicUser(user, db);
}

export function resolveCampaignSnapshotKey(
  campaign: Pick<Campaign, 'campaignSlug' | 'crCampaignId' | 'url' | 'id'>
): string {
  return normalizeCampaignSlug(
    campaign.campaignSlug || campaign.crCampaignId || campaign.url || campaign.id
  );
}

export function recordBudgetSnapshot(
  db: ClipfyDatabase,
  campaign: Pick<
    Campaign,
    'url' | 'campaignSlug' | 'crCampaignId' | 'id' | 'budgetRemaining' | 'budgetRemainingPercent'
  >,
  recordedAt = new Date().toISOString()
): BudgetSnapshot | null {
  if (
    typeof campaign.budgetRemaining !== 'number' ||
    !Number.isFinite(campaign.budgetRemaining) ||
    campaign.budgetRemaining < 0
  ) {
    return null;
  }

  const key = resolveCampaignSnapshotKey(campaign);
  if (!key) return null;

  if (!db.budgetSnapshots || typeof db.budgetSnapshots !== 'object') {
    db.budgetSnapshots = {};
  }

  const existing = Array.isArray(db.budgetSnapshots[key])
    ? [...db.budgetSnapshots[key]]
    : [];

  const snapshot: BudgetSnapshot = {
    campaignUrl: campaign.url,
    campaignSlug: key,
    remainingBudget: Math.round(campaign.budgetRemaining),
    budgetPercent:
      typeof campaign.budgetRemainingPercent === 'number' &&
      Number.isFinite(campaign.budgetRemainingPercent)
        ? Math.max(0, Math.min(100, Math.round(campaign.budgetRemainingPercent)))
        : 0,
    recordedAt,
  };

  const last = existing[existing.length - 1];
  if (last && last.recordedAt === snapshot.recordedAt) {
    existing[existing.length - 1] = snapshot;
  } else {
    existing.push(snapshot);
  }

  db.budgetSnapshots[key] = existing
    .sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt))
    .slice(-10);

  return snapshot;
}

export function getCampaignBudgetMetrics(
  db: ClipfyDatabase,
  campaign: Campaign,
  nowMs = Date.now()
): BudgetBurnMetrics {
  const key = resolveCampaignSnapshotKey(campaign);
  const snapshots = key && db.budgetSnapshots ? db.budgetSnapshots[key] || [] : [];
  const topVideos = (
    Array.isArray(campaign.topVideos) && campaign.topVideos.length > 0
      ? campaign.topVideos
      : campaign.videos || []
  ).slice(0, 5);

  const totalTop5ViewsPerDay = topVideos.reduce(
    (sum, video) => sum + computeVideoViewsPerDay(video, nowMs),
    0
  );

  return computeBudgetBurnVelocity({
    snapshots,
    remainingBudget: campaign.budgetRemaining,
    budgetPercent: campaign.budgetRemainingPercent,
    cpmRate: campaign.cpmRate,
    totalTop5ViewsPerDay,
    nowMs,
  });
}

export function toPublicBotSession(entry: BotSessionEntry): PublicBotSessionEntry {
  const { cookiesEncrypted: _enc, ...rest } = entry;
  return rest;
}

export function appendActivity(
  db: ClipfyDatabase,
  entry: Omit<ActivityItem, 'id' | 'createdAt'>
): ActivityItem {
  const item: ActivityItem = {
    ...entry,
    id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
  };
  db.activities.unshift(item);
  if (db.activities.length > 250) {
    db.activities = db.activities.slice(0, 250);
  }
  return item;
}

export function appendCreditLedger(
  db: ClipfyDatabase,
  entry: Omit<CreditLedgerEntry, 'id' | 'createdAt'>
): CreditLedgerEntry {
  if (!Array.isArray(db.creditLedger)) {
    db.creditLedger = [];
  }
  const item: CreditLedgerEntry = {
    ...entry,
    id: `led_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
  };
  db.creditLedger.unshift(item);
  if (db.creditLedger.length > 1000) {
    db.creditLedger = db.creditLedger.slice(0, 1000);
  }
  return item;
}

export function appendNotification(
  db: ClipfyDatabase,
  entry: Omit<UserNotification, 'id' | 'read' | 'createdAt'> & { read?: boolean }
): UserNotification | null {
  if (!Array.isArray(db.notifications)) {
    db.notifications = [];
  }

  if (entry.dedupeKey) {
    const sixHoursAgo = Date.now() - 6 * 60 * 60 * 1000;
    const duplicate = db.notifications.find(
      (n) =>
        n.userId === entry.userId &&
        n.dedupeKey === entry.dedupeKey &&
        (!n.read || Date.parse(n.createdAt) > sixHoursAgo)
    );
    if (duplicate) {
      return null;
    }
  }

  const notification: UserNotification = {
    ...entry,
    id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    read: Boolean(entry.read),
    createdAt: new Date().toISOString(),
  };
  db.notifications.unshift(notification);

  if (db.notifications.length > 800) {
    db.notifications = db.notifications.slice(0, 800);
  }
  return notification;
}

export function notifyWatchersOfLowBudget(
  db: ClipfyDatabase,
  campaign: Pick<
    Campaign,
    'id' | 'crCampaignId' | 'campaignSlug' | 'title' | 'url' | 'budgetRemainingPercent' | 'budgetRemaining'
  >
): number {
  const pct = campaign.budgetRemainingPercent;
  const remUsd = campaign.budgetRemaining;
  const isPctLow = typeof pct === 'number' && Number.isFinite(pct) && pct < 25;
  const isDollarLow =
    (typeof pct !== 'number' || !Number.isFinite(pct)) &&
    typeof remUsd === 'number' &&
    Number.isFinite(remUsd) &&
    remUsd <= 50;

  if (!isPctLow && !isDollarLow) {
    return 0;
  }
  const slug = normalizeCampaignSlug(campaign.campaignSlug || campaign.crCampaignId || campaign.id);
  if (!slug) return 0;

  const poolDetail = isPctLow
    ? `${Math.max(0, Math.round(pct!))}% budget left`
    : `Low Pool ($${Math.max(0, Math.round(remUsd!)).toLocaleString('en-US')} left)`;
  let createdCount = 0;

  for (const user of db.users || []) {
    if (user.suspended) continue;
    const watched = Array.isArray(user.watchedCampaignSlugs)
      ? user.watchedCampaignSlugs
      : [];
    if (!watched.includes(slug)) continue;

    const created = appendNotification(db, {
      userId: user.id,
      type: 'low_budget',
      title: `Low Budget Alert: ${campaign.title}`,
      message: `Low Budget Alert: ${campaign.title} (${poolDetail}) — submit your clips now.`,
      campaignId: campaign.id,
      campaignSlug: slug,
      campaignUrl: campaign.url,
      dedupeKey: `low_budget_${slug}`,
    });
    if (created) createdCount += 1;
  }

  return createdCount;
}

export function recordCookieHealthAlert(
  db: ClipfyDatabase,
  params: {
    statusCode?: number;
    botStatus?: 'rejected' | 'expired';
    message: string;
    sourceUrl?: string;
  }
): number {
  const statusCode = params.statusCode || 401;
  const detectedAt = new Date().toISOString();
  const cleanMessage = String(params.message || '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}]/gu, '')
    .trim() || 'Content Rewards session cookie expired or returned a login gate.';

  db.systemConfig.botStatus = params.botStatus || 'rejected';
  db.systemConfig.botStatusMessage = cleanMessage;
  db.systemConfig.cookieAuthAlert = {
    statusCode,
    message: cleanMessage,
    detectedAt,
  };

  let pushed = 0;
  for (const user of db.users || []) {
    if (user.suspended) continue;
    const isAdmin = user.is_admin === true || user.role === 'admin';
    if (!isAdmin) continue;

    const created = appendNotification(db, {
      userId: user.id,
      type: 'cookie_health_alert',
      title: 'Cookie Health Alert: Content Rewards Session Expired',
      message: cleanMessage,
      ...(params.sourceUrl ? { campaignUrl: params.sourceUrl } : {}),
      dedupeKey: `cookie_health_alert_${statusCode}`,
    });
    if (created) pushed += 1;
  }

  return pushed;
}

export function appendWhopWebhookLog(
  db: ClipfyDatabase,
  entry: Omit<WhopWebhookLogEntry, 'id' | 'timestamp'>
): WhopWebhookLogEntry {
  if (!Array.isArray(db.systemConfig.whopWebhookLogs)) {
    db.systemConfig.whopWebhookLogs = [];
  }
  const log: WhopWebhookLogEntry = {
    ...entry,
    id: `whop_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
  };
  db.systemConfig.whopWebhookLogs.unshift(log);
  db.systemConfig.whopWebhookLogs = db.systemConfig.whopWebhookLogs.slice(0, 15);
  return log;
}

export function incrementCacheHitSaved(db: ClipfyDatabase, count = 1): number {
  if (!db.systemConfig.telemetry) {
    db.systemConfig.telemetry = { geminiCalls: 0, crayoJobs: 0, cacheHits: 0 };
  }
  db.systemConfig.telemetry.cacheHits += count;
  const current = Math.max(
    Number(db.cacheHitsSaved ?? 0) || 0,
    Number(db.systemConfig.telemetry.cacheHits) - count
  );
  db.cacheHitsSaved = current + count;
  return db.cacheHitsSaved;
}

export function maskActorHandle(nameOrEmail?: string | null): string {
  const raw = String(nameOrEmail || '').trim();
  const alphaMatch = raw.match(/[a-zA-Z]/) || raw.match(/[a-zA-Z0-9]/);
  const first = alphaMatch ? alphaMatch[0].toLowerCase() : 'c';
  return `${first}****`;
}

export function sortPublicAuditFeed(items: AdminAuditFeedItem[]): AdminAuditFeedItem[] {
  return [...items].sort((a, b) => {
    const featDiff = (b.isFeatured ? 1 : 0) - (a.isFeatured ? 1 : 0);
    if (featDiff !== 0) return featDiff;
    return Date.parse(b.analyzedAt) - Date.parse(a.analyzedAt);
  });
}

export function toSanitizedPublicAuditItem(item: AdminAuditFeedItem): PublicAuditFeedItem {
  return {
    id: item.id,
    campaignSlug: item.campaignSlug,
    campaignTitle: item.campaignTitle,
    campaignUrl: item.campaignUrl,
    cpmRate: item.cpmRate,
    rulesCount: item.rulesCount,
    analyzedAt: item.analyzedAt,
    isFeatured: item.isFeatured,
    maskedUser: maskActorHandle(item.maskedUser),
    actionType: item.actionType === 'tracked_payout' ? 'tracked_payout' : 'audited',
    ...(typeof item.payoutAmount === 'number' && Number.isFinite(item.payoutAmount)
      ? { payoutAmount: Number(item.payoutAmount.toFixed(2)) }
      : {}),
  };
}

export function upsertPublicAuditFeedEntry(
  db: ClipfyDatabase,
  campaign: Pick<Campaign, 'id' | 'crCampaignId' | 'campaignSlug' | 'title' | 'url' | 'cpmRate' | 'rules'>,
  options: {
    source?: 'admin_showcase' | 'user_audit';
    isFeatured?: boolean;
    hidden?: boolean;
    actorNameOrEmail?: string | null;
    actionType?: 'audited' | 'tracked_payout';
    payoutAmount?: number;
  } = {}
): AdminAuditFeedItem {
  if (!Array.isArray(db.publicAuditFeed)) {
    db.publicAuditFeed = [];
  }

  const slug = normalizeCampaignSlug(campaign.campaignSlug || campaign.crCampaignId || campaign.url || campaign.id);
  const existingIdx = db.publicAuditFeed.findIndex(
    (entry) =>
      entry.actionType !== 'tracked_payout' &&
      (entry.campaignSlug === slug || normalizeCampaignSlug(entry.campaignUrl) === slug)
  );
  const existing = existingIdx >= 0 ? db.publicAuditFeed[existingIdx] : undefined;

  const nowIso = new Date().toISOString();
  const cpmRate =
    typeof campaign.cpmRate === 'number' && Number.isFinite(campaign.cpmRate)
      ? Number(campaign.cpmRate.toFixed(2))
      : existing?.cpmRate ?? 1.5;

  const maskedUser = options.actorNameOrEmail
    ? maskActorHandle(options.actorNameOrEmail)
    : existing?.maskedUser
    ? maskActorHandle(existing.maskedUser)
    : maskActorHandle();

  const nextEntry: AdminAuditFeedItem = {
    id: existing?.id || `aud_${stableUrlHash(slug || campaign.url)}`,
    campaignSlug: slug,
    campaignTitle: (campaign.title || existing?.campaignTitle || 'Content Rewards Campaign')
      .trim()
      .slice(0, 140),
    campaignUrl: campaign.url,
    cpmRate,
    rulesCount: computeCampaignRulesCount(campaign),
    analyzedAt: nowIso,
    isFeatured:
      typeof options.isFeatured === 'boolean'
        ? options.isFeatured
        : Boolean(existing?.isFeatured),
    hidden:
      typeof options.hidden === 'boolean'
        ? options.hidden
        : Boolean(existing?.hidden),
    source:
      options.source === 'admin_showcase'
        ? 'admin_showcase'
        : existing?.source || 'user_audit',
    maskedUser,
    actionType: options.actionType === 'tracked_payout' ? 'tracked_payout' : 'audited',
    ...(typeof options.payoutAmount === 'number' && Number.isFinite(options.payoutAmount)
      ? { payoutAmount: Number(options.payoutAmount.toFixed(2)) }
      : {}),
  };

  if (existingIdx >= 0) {
    db.publicAuditFeed.splice(existingIdx, 1);
  }
  db.publicAuditFeed.unshift(nextEntry);

  // Cap at latest 30 entries while preserving pinned featured showcase entries
  db.publicAuditFeed = sortPublicAuditFeed(db.publicAuditFeed).slice(0, 30);

  return nextEntry;
}

export function recordTrackedPayoutAuditFeedEntry(
  db: ClipfyDatabase,
  params: {
    campaign?: Pick<Campaign, 'id' | 'crCampaignId' | 'campaignSlug' | 'title' | 'url' | 'cpmRate' | 'rules'> | null;
    clip: Pick<PublishedClip, 'id' | 'campaignId' | 'campaignTitle' | 'cpmRate' | 'estimatedEarnings'>;
    actorNameOrEmail?: string | null;
  }
): AdminAuditFeedItem | null {
  const { campaign, clip, actorNameOrEmail } = params;
  const payout = Number(clip.estimatedEarnings || 0);
  if (!Number.isFinite(payout) || payout <= 0) {
    return null;
  }
  if (!Array.isArray(db.publicAuditFeed)) {
    db.publicAuditFeed = [];
  }

  const entryId = `pay_${stableUrlHash(clip.id)}`;
  const existingIdx = db.publicAuditFeed.findIndex((entry) => entry.id === entryId);
  const campaignUrl =
    campaign?.url ||
    `https://contentrewards.com/c/campaigns/${encodeURIComponent(
      campaign?.crCampaignId || clip.campaignId || 'campaign'
    )}`;
  const slug = normalizeCampaignSlug(
    campaign?.campaignSlug || campaign?.crCampaignId || clip.campaignId || campaignUrl
  );
  const cpmRate =
    typeof campaign?.cpmRate === 'number' && Number.isFinite(campaign.cpmRate)
      ? Number(campaign.cpmRate.toFixed(2))
      : Number((clip.cpmRate || 1.5).toFixed(2));

  const nextEntry: AdminAuditFeedItem = {
    id: entryId,
    campaignSlug: slug,
    campaignTitle: (campaign?.title || clip.campaignTitle || 'Content Rewards Campaign')
      .trim()
      .slice(0, 140),
    campaignUrl,
    cpmRate,
    rulesCount: campaign ? computeCampaignRulesCount(campaign) : 0,
    analyzedAt: new Date().toISOString(),
    isFeatured: false,
    hidden: false,
    source: 'user_audit',
    maskedUser: maskActorHandle(actorNameOrEmail),
    actionType: 'tracked_payout',
    payoutAmount: Number(payout.toFixed(2)),
  };

  if (existingIdx >= 0) {
    db.publicAuditFeed.splice(existingIdx, 1);
  }
  db.publicAuditFeed.unshift(nextEntry);
  db.publicAuditFeed = sortPublicAuditFeed(db.publicAuditFeed).slice(0, 30);

  return nextEntry;
}

export function seedStarterWorkspaceForUser(db: ClipfyDatabase, userId: string): void {
  const existingUserCampaigns = db.campaigns.filter((c) => c.userId === userId);
  if (existingUserCampaigns.length > 0) return;

  const now = new Date().toISOString();

  // Campaign 1: AI-Banned Comedy Podcast Clipping Campaign
  const camp1Id = `camp_${userId.slice(0, 8)}_segura`;
  const camp1Rules: Campaign['rules'] = {
    aiBanned: true,
    aiBanReasons: [
      'Original Creator Footage Required (No AI Video or Generative AI Avatars)',
    ],
    mandatoryHashtags: ['#TomSegura', '#Preposterous'],
    requiredPhrases: [
      {
        text: 'Watch the full special on Netflix',
        source: 'Google Doc',
        docUrl: 'https://docs.google.com/document/d/1ClipfyBriefSeguraDemo/edit',
      },
    ],
    requiredBioUrls: [
      {
        url: 'https://tomsegura.com/special',
        source: 'Campaign page (after join)',
      },
    ],
    contentRules: [
      {
        text: 'Must be vertical 9:16 with bold readable captions and clean audio.',
        source: 'Google Doc',
        docUrl: 'https://docs.google.com/document/d/1ClipfyBriefSeguraDemo/edit',
      },
      {
        text: 'Minimum 18 seconds and maximum 60 seconds runtime per clip.',
        source: 'Google Doc',
        docUrl: 'https://docs.google.com/document/d/1ClipfyBriefSeguraDemo/edit',
      },
    ],
    prohibitedContent: [
      {
        text: 'No generative AI video, deepfake voiceovers, or AI-synthesized reaction faces.',
        source: 'Google Doc',
        docUrl: 'https://docs.google.com/document/d/1ClipfyBriefSeguraDemo/edit',
      },
      {
        text: 'Do not include slurs or gambling watermarks ("stake", "roobet").',
        source: 'Campaign page (after join)',
      },
    ],
    otherRequirements: [
      {
        text: 'Target US/UK/CA English-speaking comedy audiences.',
        source: 'Campaign page (after join)',
      },
    ],
    minClipSeconds: 18,
    maxClipSeconds: 60,
    audienceGeoRequirement: 'US / UK / CA',
  };

  const camp1RawVideos = [
    {
      id: `vid_${camp1Id}_1`,
      campaignId: camp1Id,
      platform: 'YouTube Shorts' as const,
      authorHandle: '@ComedyVaultClips',
      videoUrl: 'https://www.youtube.com/shorts/dQw4w9WgXcQ',
      caption: 'Tom Segura loses it talking about airport luggage fees — Watch the full special on Netflix #TomSegura #Preposterous',
      hashtags: ['#TomSegura', '#Preposterous'],
      publishedAt: '2026-11-18T14:30:00Z',
      views: 684200,
      likes: 49200,
      comments: 1420,
    },
    {
      id: `vid_${camp1Id}_2`,
      campaignId: camp1Id,
      platform: 'TikTok' as const,
      authorHandle: '@standupdaily.tv',
      videoUrl: 'https://www.tiktok.com/@standupdaily.tv/video/743901223344',
      caption: 'When your friend exaggerates every story — Watch the full special on Netflix #TomSegura #Preposterous',
      hashtags: ['#TomSegura', '#Preposterous'],
      publishedAt: '2026-11-20T18:10:00Z',
      views: 512900,
      likes: 41800,
      comments: 980,
    },
    {
      id: `vid_${camp1Id}_3`,
      campaignId: camp1Id,
      platform: 'Instagram Reels' as const,
      authorHandle: '@micdropmoments',
      videoUrl: 'https://www.instagram.com/reel/DC9xYzAb123/',
      caption: 'Tom Segura crowd work gone sideways #TomSegura',
      hashtags: ['#TomSegura'],
      publishedAt: '2026-11-22T09:15:00Z',
      views: 348500,
      likes: 22100,
      comments: 615,
    },
    {
      id: `vid_${camp1Id}_4`,
      campaignId: camp1Id,
      platform: 'YouTube Shorts' as const,
      authorHandle: '@podcasthighlights',
      videoUrl: 'https://www.youtube.com/shorts/9bZkp7q19f0',
      caption: 'This 30 second bit had the whole theater crying — Watch the full special on Netflix #TomSegura #Preposterous',
      hashtags: ['#TomSegura', '#Preposterous'],
      publishedAt: '2026-11-24T21:00:00Z',
      views: 289400,
      likes: 19400,
      comments: 410,
    },
    {
      id: `vid_${camp1Id}_5`,
      campaignId: camp1Id,
      platform: 'TikTok' as const,
      authorHandle: '@late_night_cuts',
      videoUrl: 'https://www.tiktok.com/@late_night_cuts/video/743911889900',
      caption: 'Never tell Tom Segura about your diet — Watch the full special on Netflix #TomSegura #Preposterous',
      hashtags: ['#TomSegura', '#Preposterous'],
      publishedAt: '2026-11-25T16:40:00Z',
      views: 214700,
      likes: 16200,
      comments: 350,
    },
  ];

  const camp1Verified = verifyAndRankVideos(camp1RawVideos, camp1Rules, '2026-11-10', false);
  const camp1Budget = 6800;
  const camp1BudgetPct = 68;
  const camp1Cpm = 2.0;
  const camp1MaxPayout = 1000;

  const camp1: Campaign = {
    id: camp1Id,
    userId,
    crCampaignId: 'tom-segura-preposterous',
    campaignSlug: 'tom-segura-preposterous',
    url: 'https://contentrewards.com/c/campaigns/tom-segura-preposterous',
    title: 'Tom Segura — Preposterous Clips Bounty',
    summary:
      'Clip high-retention standup and podcast moments from Tom Segura’s Preposterous special. Original creator footage only with Netflix CTA and mandatory hashtags.',
    status: 'done',
    startDate: '2026-11-10',
    startDateIsApprox: false,
    endDate: '2026-12-30',
    materialsLocked: false,
    diagnostics: [
      'Unlocked campaign materials via Read-Only brief + Google Doc export',
      'Extracted 2 mandatory hashtags and Netflix CTA from brief document',
      'Evaluated top 5 viral competitor clips sorted by descending views',
    ],
    rules: camp1Rules,
    subjectEntities: ['Tom Segura', 'Preposterous'],
    searchQueries: ['Tom Segura Preposterous', '#TomSegura', '#Preposterous'],
    strictMatchTerms: ['Tom Segura', '#TomSegura', '#Preposterous', 'Preposterous'],
    materials: [
      {
        id: 'mat_segura_doc',
        type: 'Doc',
        label: 'Official Preposterous Clipping Brief',
        url: 'https://docs.google.com/document/d/1ClipfyBriefSeguraDemo/edit',
        source: 'Campaign page (after join)',
        docReadStatus: 'read',
        docCharCount: 2840,
      },
      {
        id: 'mat_segura_drive',
        type: 'Video',
        label: 'Google Drive Raw Standup Cuts (4K)',
        url: 'https://drive.google.com/drive/folders/1SeguraRawClips',
        source: 'Campaign page (after join)',
      },
      {
        id: 'mat_segura_tt',
        type: 'Example Account',
        label: '@standupdaily.tv (TikTok)',
        url: 'https://www.tiktok.com/@standupdaily.tv',
        source: 'Google Doc',
      },
      {
        id: 'mat_segura_yt',
        type: 'Example Channel',
        label: '@ComedyVaultClips (YouTube)',
        url: 'https://www.youtube.com/@ComedyVaultClips',
        source: 'Google Doc',
      },
    ],
    platformStats: camp1Verified.platformStats,
    videos: camp1Verified.videos,
    topVideos: camp1Verified.videos,
    kpis: camp1Verified.kpis,
    budgetRemaining: camp1Budget,
    budgetRemainingPercent: camp1BudgetPct,
    cpmRate: camp1Cpm,
    maxPayoutPerClip: camp1MaxPayout,
    viewsToBeatTop5: camp1Verified.kpis.viewsToBeat5th,
    opportunityScore: calculateCampaignOpportunityScore({
      budgetRemaining: camp1Budget,
      budgetRemainingPercent: camp1BudgetPct,
      cpmRate: camp1Cpm,
      viewsToBeatTop5: camp1Verified.kpis.viewsToBeat5th,
      aiBanned: camp1Rules.aiBanned,
    }),
    cachedAt: now,
    updatedAt: now,
  };

  // Campaign 2: Hashtag-less Gaming Campaign (AI Remix Allowed)
  const camp2Id = `camp_${userId.slice(0, 8)}_foltyn`;
  const camp2Rules: Campaign['rules'] = {
    aiBanned: false,
    aiBanReasons: [],
    mandatoryHashtags: [],
    requiredPhrases: [],
    requiredBioUrls: [],
    contentRules: [
      {
        text: 'Focus on Foltyn GTA 6 trailer breakdowns, reactions, and high-energy gaming hooks.',
        source: 'Campaign page',
      },
      {
        text: 'Clip duration between 15s and 55s with dynamic animated subtitles.',
        source: 'Campaign page',
      },
    ],
    prohibitedContent: [
      {
        text: 'No static unedited re-uploads or watermarked competitor logos ("capcut watermark").',
        source: 'Campaign page',
      },
    ],
    otherRequirements: [],
    minClipSeconds: 15,
    maxClipSeconds: 55,
  };

  const camp2RawVideos = [
    {
      id: `vid_${camp2Id}_1`,
      campaignId: camp2Id,
      platform: 'YouTube Shorts' as const,
      authorHandle: '@FoltynClipsHD',
      videoUrl: 'https://www.youtube.com/shorts/3JZ_D3ELwOQ',
      caption: 'Foltyn reacts to hidden GTA 6 map details you missed!',
      hashtags: ['#GTA6', '#Foltyn'],
      publishedAt: '2026-11-24T12:00:00Z',
      views: 492000,
      likes: 38100,
      comments: 890,
    },
    {
      id: `vid_${camp2Id}_2`,
      campaignId: camp2Id,
      platform: 'TikTok' as const,
      authorHandle: '@gta6insiderclips',
      videoUrl: 'https://www.tiktok.com/@gta6insiderclips/video/743955443322',
      caption: 'Foltyn breaks down the Vice City leak frame by frame',
      hashtags: ['#GTA6'],
      publishedAt: '2026-11-26T15:20:00Z',
      views: 318400,
      likes: 24900,
      comments: 540,
    },
    {
      id: `vid_${camp2Id}_3`,
      campaignId: camp2Id,
      platform: 'Instagram Reels' as const,
      authorHandle: '@gamingcliphub',
      videoUrl: 'https://www.instagram.com/reel/DD12AbCdEf/',
      caption: 'Foltyn losing his mind over GTA 6 physics engine',
      hashtags: ['#gaming'],
      publishedAt: '2026-11-27T19:45:00Z',
      views: 194000,
      likes: 12700,
      comments: 210,
    },
  ];

  const camp2Verified = verifyAndRankVideos(camp2RawVideos, camp2Rules, '2026-11-15', true);
  const camp2Budget = 4200;
  const camp2BudgetPct = 84;
  const camp2Cpm = 2.5;
  const camp2MaxPayout = 750;

  const camp2: Campaign = {
    id: camp2Id,
    userId,
    crCampaignId: 'gta-6-x-foltyn',
    campaignSlug: 'gta-6-x-foltyn',
    url: 'https://contentrewards.com/c/campaigns/gta-6-x-foltyn',
    title: 'GTA 6 x Foltyn Creator Clips',
    summary:
      'Hashtag-less gaming discovery campaign featuring Foltyn GTA 6 reactions and commentary. AI captions, hooks, and Crayo remixes permitted.',
    status: 'done',
    startDate: '2026-11-15',
    startDateIsApprox: true,
    materialsLocked: false,
    diagnostics: [
      'No mandatory hashtags declared — automatically built keyword queries ("Foltyn GTA 6", "Foltyn")',
      'Evaluated 3 platforms ranked by descending views',
    ],
    rules: camp2Rules,
    subjectEntities: ['Foltyn', 'GTA 6'],
    searchQueries: ['Foltyn GTA 6', 'Foltyn'],
    strictMatchTerms: ['Foltyn', '#Foltyn'],
    materials: [
      {
        id: 'mat_foltyn_yt',
        type: 'Example Channel',
        label: '@FoltynClipsHD (YouTube)',
        url: 'https://www.youtube.com/@FoltynClipsHD',
        source: 'Campaign page',
      },
      {
        id: 'mat_foltyn_dropbox',
        type: 'Video',
        label: 'Dropbox B-Roll & Stream VoDs',
        url: 'https://www.dropbox.com/sh/foltyngta6/vods',
        source: 'Campaign page',
      },
    ],
    platformStats: camp2Verified.platformStats,
    videos: camp2Verified.videos,
    topVideos: camp2Verified.videos,
    kpis: camp2Verified.kpis,
    budgetRemaining: camp2Budget,
    budgetRemainingPercent: camp2BudgetPct,
    cpmRate: camp2Cpm,
    maxPayoutPerClip: camp2MaxPayout,
    viewsToBeatTop5: camp2Verified.kpis.viewsToBeat5th,
    opportunityScore: calculateCampaignOpportunityScore({
      budgetRemaining: camp2Budget,
      budgetRemainingPercent: camp2BudgetPct,
      cpmRate: camp2Cpm,
      viewsToBeatTop5: camp2Verified.kpis.viewsToBeat5th,
      aiBanned: camp2Rules.aiBanned,
    }),
    cachedAt: now,
    updatedAt: now,
  };

  db.campaigns.push(camp1, camp2);
  if (!db.topVideosBySlug) db.topVideosBySlug = {};
  db.topVideosBySlug['tom-segura-preposterous'] = camp1Verified.videos;
  db.topVideosBySlug['gta-6-x-foltyn'] = camp2Verified.videos;

  appendActivity(db, {
    userId,
    type: 'video_scan',
    title: 'Workspace Initialized with Reference Campaigns',
    detail: 'Loaded Tom Segura — Preposterous and GTA 6 x Foltyn campaign briefs for immediate auditing.',
    creditsDelta: 0,
  });
}

export async function saveSharedCampaignSnapshot(snapshot: SharedCampaignSnapshot): Promise<void> {
  await mutateDb((db) => {
    if (!db.sharedSnapshots || typeof db.sharedSnapshots !== 'object') {
      db.sharedSnapshots = {};
    }
    db.sharedSnapshots[snapshot.token] = snapshot;
    const entries = Object.entries(db.sharedSnapshots);
    if (entries.length > 250) {
      entries.sort((a, b) => Date.parse(b[1].createdAt) - Date.parse(a[1].createdAt));
      db.sharedSnapshots = Object.fromEntries(entries.slice(0, 250));
    }
  });
}

export function getSharedCampaignSnapshot(token: string): SharedCampaignSnapshot | null {
  const db = getDbSnapshot();
  return db.sharedSnapshots?.[token] ?? null;
}

export const TELEMETRY_EVENT_STEPS: Array<{
  eventName: TelemetryEventName;
  label: string;
}> = [
  { eventName: 'landing_view', label: 'Landing Page View' },
  { eventName: 'quick_try_clicked', label: 'Quick-Try Campaign Clicked' },
  { eventName: 'onboarding_step_viewed', label: 'SLICE Onboarding Step Viewed' },
  { eventName: 'onboarding_completed', label: 'SLICE Onboarding Completed' },
  { eventName: 'campaign_analyzed', label: 'Campaign Brief Analyzed' },
  { eventName: 'hook_studio_generated', label: 'AI Hook Studio Generated' },
  { eventName: 'rejection_shield_run', label: 'Rejection Shield Audited' },
  { eventName: 'slice_chat_sent', label: 'SLICE Co-Pilot Message Sent' },
  { eventName: 'pro_checkout_clicked', label: 'Pro Checkout Clicked' },
];

export const TELEMETRY_EVENT_ALLOWLIST = new Set<TelemetryEventName>(
  TELEMETRY_EVENT_STEPS.map((s) => s.eventName)
);

export function recordTelemetryConsent(
  db: ClipfyDatabase,
  consent: 'all' | 'essential'
): { acceptedAll: number; essentialOnly: number } {
  if (!db.telemetryConsentCounts) {
    db.telemetryConsentCounts = { acceptedAll: 0, essentialOnly: 0 };
  }
  if (consent === 'all') {
    db.telemetryConsentCounts.acceptedAll += 1;
  } else {
    db.telemetryConsentCounts.essentialOnly += 1;
  }
  return db.telemetryConsentCounts;
}

export function recordTelemetryEvent(
  db: ClipfyDatabase,
  input: {
    eventName: TelemetryEventName;
    page: string;
    sessionId: string;
    userId?: string;
    userEmail?: string;
    metadata?: Record<string, string | number | boolean>;
    timestamp?: string;
  }
): TelemetryEvent {
  if (!Array.isArray(db.telemetryEvents)) {
    db.telemetryEvents = [];
  }
  const event: TelemetryEvent = {
    id: `tel_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    eventName: input.eventName,
    page: String(input.page || '/').trim().slice(0, 120) || '/',
    sessionId: String(input.sessionId || 'anon').trim().slice(0, 80) || 'anon',
    ...(input.userId ? { userId: input.userId } : {}),
    ...(input.userEmail ? { userEmail: input.userEmail } : {}),
    ...(input.metadata && Object.keys(input.metadata).length > 0
      ? { metadata: input.metadata }
      : {}),
    timestamp:
      input.timestamp && Number.isFinite(Date.parse(input.timestamp))
        ? input.timestamp
        : new Date().toISOString(),
  };
  db.telemetryEvents.unshift(event);
  if (db.telemetryEvents.length > 2000) {
    db.telemetryEvents = db.telemetryEvents.slice(0, 2000);
  }
  return event;
}

export function buildAdminTelemetrySummary(db: ClipfyDatabase): AdminTelemetrySummary {
  const acceptedAll = Math.max(0, Number(db.telemetryConsentCounts?.acceptedAll ?? 0) || 0);
  const essentialOnly = Math.max(0, Number(db.telemetryConsentCounts?.essentialOnly ?? 0) || 0);
  const totalDecisions = acceptedAll + essentialOnly;
  const acceptanceRatePercent =
    totalDecisions > 0 ? Math.round((acceptedAll / totalDecisions) * 100) : 0;

  const events = Array.isArray(db.telemetryEvents) ? db.telemetryEvents : [];
  const uniqueSessionSet = new Set<string>();
  const countByEvent = new Map<TelemetryEventName, number>();
  const sessionsByEvent = new Map<TelemetryEventName, Set<string>>();
  const campaignUrlCounts = new Map<
    string,
    { url: string; title?: string; count: number; lastAnalyzedAt: string }
  >();

  for (const ev of events) {
    if (ev.sessionId) uniqueSessionSet.add(ev.sessionId);
    countByEvent.set(ev.eventName, (countByEvent.get(ev.eventName) || 0) + 1);
    const evSessions = sessionsByEvent.get(ev.eventName) || new Set<string>();
    if (ev.sessionId) evSessions.add(ev.sessionId);
    sessionsByEvent.set(ev.eventName, evSessions);

    if (ev.eventName === 'campaign_analyzed' && typeof ev.metadata?.url === 'string') {
      const cleanUrl = ev.metadata.url.trim();
      if (cleanUrl) {
        const key = cleanUrl.toLowerCase();
        const existing = campaignUrlCounts.get(key);
        const title =
          typeof ev.metadata.title === 'string' && ev.metadata.title.trim()
            ? ev.metadata.title.trim()
            : existing?.title;
        if (existing) {
          existing.count += 1;
          if (title) existing.title = title;
          if (Date.parse(ev.timestamp) > Date.parse(existing.lastAnalyzedAt)) {
            existing.lastAnalyzedAt = ev.timestamp;
          }
        } else {
          campaignUrlCounts.set(key, {
            url: cleanUrl,
            ...(title ? { title } : {}),
            count: 1,
            lastAnalyzedAt: ev.timestamp,
          });
        }
      }
    }
  }

  const landingSessions = sessionsByEvent.get('landing_view')?.size || 0;
  const topFunnelDenominator = Math.max(landingSessions, uniqueSessionSet.size, 1);

  const funnel: TelemetryFunnelStep[] = TELEMETRY_EVENT_STEPS.map((step) => {
    const count = countByEvent.get(step.eventName) || 0;
    const uniqueSessions = sessionsByEvent.get(step.eventName)?.size || 0;
    const conversionFromTopPercent =
      events.length > 0
        ? Math.min(100, Math.round((uniqueSessions / topFunnelDenominator) * 100))
        : 0;
    return {
      eventName: step.eventName,
      label: step.label,
      count,
      uniqueSessions,
      conversionFromTopPercent,
    };
  });

  const featureEvents: Array<{ feature: string; eventName: TelemetryEventName }> = [
    { feature: 'Campaign Brief Analyzer', eventName: 'campaign_analyzed' },
    { feature: 'AI Hook & CapCut Studio', eventName: 'hook_studio_generated' },
    { feature: 'Rejection Shield Audit', eventName: 'rejection_shield_run' },
    { feature: 'SLICE Co-Pilot Chat', eventName: 'slice_chat_sent' },
    { feature: 'Quick-Try Campaign Preview', eventName: 'quick_try_clicked' },
    { feature: 'Pro Checkout Flow', eventName: 'pro_checkout_clicked' },
  ];

  const topFeatures = featureEvents
    .map((f) => ({
      feature: f.feature,
      eventName: f.eventName,
      count: countByEvent.get(f.eventName) || 0,
    }))
    .sort((a, b) => b.count - a.count);

  const topCampaignUrls = Array.from(campaignUrlCounts.values())
    .sort((a, b) => b.count - a.count || Date.parse(b.lastAnalyzedAt) - Date.parse(a.lastAnalyzedAt))
    .slice(0, 10);

  return {
    consentStats: {
      acceptedAll,
      essentialOnly,
      totalDecisions,
      acceptanceRatePercent,
    },
    kpis: {
      totalEvents: events.length,
      uniqueSessions: uniqueSessionSet.size,
      onboardingCompletions: countByEvent.get('onboarding_completed') || 0,
      campaignsAudited: countByEvent.get('campaign_analyzed') || 0,
      proCheckoutClicks: countByEvent.get('pro_checkout_clicked') || 0,
    },
    funnel,
    topFeatures,
    topCampaignUrls,
    recentEvents: events.slice(0, 30),
  };
}

export const ACTIVATION_STEP_CREDITS = 5;
export const ACTIVATION_CREDIT_USD_RATE = 0.2;

export const ACTIVATION_STEPS_META: ReadonlyArray<{
  id: ActivationStepId;
  label: string;
  estimatedTime: string;
  rewardCredits: number;
  rewardUsdLabel: string;
}> = [
  {
    id: 'audit_first_brief',
    label: 'Audit your first campaign brief',
    estimatedTime: '10s',
    rewardCredits: ACTIVATION_STEP_CREDITS,
    rewardUsdLabel: '+$1.00 Credit',
  },
  {
    id: 'connect_channel',
    label: 'Connect a YouTube or theme page',
    estimatedTime: '15s',
    rewardCredits: ACTIVATION_STEP_CREDITS,
    rewardUsdLabel: '+$1.00 Credit',
  },
  {
    id: 'verify_rejection_shield',
    label: 'Verify a caption in Rejection Shield',
    estimatedTime: '10s',
    rewardCredits: ACTIVATION_STEP_CREDITS,
    rewardUsdLabel: '+$1.00 Credit',
  },
  {
    id: 'generate_hooks_or_srt',
    label: 'Generate viral hooks or CapCut .SRT',
    estimatedTime: '15s',
    rewardCredits: ACTIVATION_STEP_CREDITS,
    rewardUsdLabel: '+$1.00 Credit',
  },
  {
    id: 'log_first_clip',
    label: 'Log your first tracked clip',
    estimatedTime: '10s',
    rewardCredits: ACTIVATION_STEP_CREDITS,
    rewardUsdLabel: '+$1.00 Credit',
  },
];

const VALID_ACTIVATION_STEP_SET = new Set<ActivationStepId>(
  ACTIVATION_STEPS_META.map((s) => s.id)
);

export function normalizeActivationChecklist(
  raw?: unknown
): ActivationChecklistState {
  const input =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const completedSteps: Partial<Record<ActivationStepId, string>> = {};
  const awardedSteps: Partial<Record<ActivationStepId, string>> = {};

  if (input.completedSteps && typeof input.completedSteps === 'object') {
    for (const [k, v] of Object.entries(
      input.completedSteps as Record<string, unknown>
    )) {
      if (
        VALID_ACTIVATION_STEP_SET.has(k as ActivationStepId) &&
        typeof v === 'string' &&
        v.trim()
      ) {
        completedSteps[k as ActivationStepId] = v.trim();
      }
    }
  }

  if (input.awardedSteps && typeof input.awardedSteps === 'object') {
    for (const [k, v] of Object.entries(
      input.awardedSteps as Record<string, unknown>
    )) {
      if (
        VALID_ACTIVATION_STEP_SET.has(k as ActivationStepId) &&
        typeof v === 'string' &&
        v.trim()
      ) {
        awardedSteps[k as ActivationStepId] = v.trim();
        if (!completedSteps[k as ActivationStepId]) {
          completedSteps[k as ActivationStepId] = v.trim();
        }
      }
    }
  }

  return {
    completedSteps,
    awardedSteps,
    dismissed: Boolean(input.dismissed),
    ...(typeof input.updatedAt === 'string' && input.updatedAt.trim()
      ? { updatedAt: input.updatedAt.trim() }
      : {}),
  };
}

export function buildActivationChecklistSummary(
  user?: Pick<User, 'activationChecklist'> | null
): ActivationChecklistSummary {
  const normalized = normalizeActivationChecklist(user?.activationChecklist);
  const steps: ActivationStepStatus[] = ACTIVATION_STEPS_META.map((meta) => {
    const completedAt = normalized.completedSteps[meta.id] || null;
    return {
      ...meta,
      completed: Boolean(completedAt),
      completedAt,
    };
  });
  const completedCount = steps.filter((s) => s.completed).length;
  const awardedCount = Math.min(
    ACTIVATION_STEPS_META.length,
    Object.keys(normalized.awardedSteps).length
  );
  const earnedCredits = awardedCount * ACTIVATION_STEP_CREDITS;
  const maxCredits = ACTIVATION_STEPS_META.length * ACTIVATION_STEP_CREDITS;

  return {
    steps,
    completedCount,
    totalSteps: ACTIVATION_STEPS_META.length,
    earnedCredits,
    maxCredits,
    earnedUsd: Number((earnedCredits * ACTIVATION_CREDIT_USD_RATE).toFixed(2)),
    maxUsd: Number((maxCredits * ACTIVATION_CREDIT_USD_RATE).toFixed(2)),
    dismissed: Boolean(normalized.dismissed),
  };
}

export function completeActivationStep(
  db: ClipfyDatabase,
  userId: string,
  stepId: ActivationStepId
): {
  awarded: boolean;
  creditsGranted: number;
  checklist: ActivationChecklistState;
  summary: ActivationChecklistSummary;
} {
  const user = (db.users || []).find((u) => u.id === userId);
  if (!user) {
    const empty = normalizeActivationChecklist(undefined);
    return {
      awarded: false,
      creditsGranted: 0,
      checklist: empty,
      summary: buildActivationChecklistSummary({ activationChecklist: empty }),
    };
  }

  const meta = ACTIVATION_STEPS_META.find((s) => s.id === stepId);
  const checklist = normalizeActivationChecklist(user.activationChecklist);
  const nowIso = new Date().toISOString();

  if (!meta) {
    user.activationChecklist = checklist;
    return {
      awarded: false,
      creditsGranted: 0,
      checklist,
      summary: buildActivationChecklistSummary(user),
    };
  }

  let awarded = false;
  let creditsGranted = 0;

  if (!checklist.completedSteps[stepId]) {
    checklist.completedSteps[stepId] = nowIso;
    checklist.updatedAt = nowIso;
  }

  const totalAwardedSoFar = Object.keys(checklist.awardedSteps).length;
  if (
    !checklist.awardedSteps[stepId] &&
    totalAwardedSoFar < ACTIVATION_STEPS_META.length
  ) {
    checklist.awardedSteps[stepId] = nowIso;
    checklist.updatedAt = nowIso;
    user.activationChecklist = checklist;

    grantCreditsToWallet(db, {
      targetUserId: user.id,
      delta: meta.rewardCredits,
      reason: `Activation Checklist: ${meta.label} (${meta.rewardUsdLabel})`,
      resolveTeamPool: true,
    });

    appendActivity(db, {
      userId: user.id,
      type: 'admin_adjustment',
      title: `Activation Reward: +${meta.rewardCredits} Cr (${meta.rewardUsdLabel})`,
      detail: `Completed checklist milestone "${meta.label}". Non-cash studio credits added.`,
      creditsDelta: meta.rewardCredits,
    });

    awarded = true;
    creditsGranted = meta.rewardCredits;
  } else {
    user.activationChecklist = checklist;
  }

  return {
    awarded,
    creditsGranted,
    checklist,
    summary: buildActivationChecklistSummary(user),
  };
}

export function reconcileActivationChecklistFromHistory(
  db: ClipfyDatabase,
  userId: string
): boolean {
  const user = (db.users || []).find((u) => u.id === userId);
  if (!user) return false;

  const samplePrefix = `camp_${user.id.slice(0, 8)}_`;
  const userActivities = (db.activities || []).filter((a) => a.userId === user.id);
  const userClips = (db.publishedClips || []).filter((c) => c.userId === user.id);
  const nonSampleCampaigns = (db.campaigns || []).filter(
    (c) => c.userId === user.id && !c.id.startsWith(samplePrefix)
  );

  let changed = false;

  if (nonSampleCampaigns.length > 0) {
    const res = completeActivationStep(db, user.id, 'audit_first_brief');
    if (res.awarded) changed = true;
  }

  if (
    (user.connectedYouTubeChannels?.length || 0) > 0 ||
    (user.socialThemePages?.length || 0) > 0
  ) {
    const res = completeActivationStep(db, user.id, 'connect_channel');
    if (res.awarded) changed = true;
  }

  if (
    userActivities.some((a) =>
      /rejection shield|preflight/i.test(`${a.title} ${a.detail}`)
    )
  ) {
    const res = completeActivationStep(db, user.id, 'verify_rejection_shield');
    if (res.awarded) changed = true;
  }

  if (
    userActivities.some((a) =>
      /ai hook|capcut|hook studio/i.test(`${a.title} ${a.detail}`)
    )
  ) {
    const res = completeActivationStep(db, user.id, 'generate_hooks_or_srt');
    if (res.awarded) changed = true;
  }

  if (userClips.length > 0) {
    const res = completeActivationStep(db, user.id, 'log_first_clip');
    if (res.awarded) changed = true;
  }

  if (!user.activationChecklist) {
    user.activationChecklist = normalizeActivationChecklist(undefined);
    changed = true;
  }

  return changed;
}


