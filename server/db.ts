import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  ActivityItem,
  AdminAuditFeedItem,
  BotSessionEntry,
  BudgetBurnMetrics,
  BudgetSnapshot,
  CachedHookStudioEntry,
  Campaign,
  CandidateVideo,
  CreditLedgerEntry,
  FolderInspectResult,
  PlanTier,
  PromoCode,
  PublicAuditFeedItem,
  PublicBotSessionEntry,
  PublicUser,
  PublishedClip,
  RemixJob,
  SystemConfig,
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
    if (typeof c.budgetRemaining !== 'number') {
      c.budgetRemaining = 2500;
    }
    if (typeof c.budgetRemainingPercent !== 'number') {
      c.budgetRemainingPercent = 65;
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
      return {
        ...u,
        isModerator: Boolean(u.isModerator),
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
      };
    });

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
    ? parsed.supportTickets.filter(
        (t): t is SupportTicket =>
          Boolean(t && typeof t === 'object' && typeof t.id === 'string' && typeof t.email === 'string')
      )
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

function createSdkSupabaseStateClient(url: string, serviceKey: string): SupabaseStateClient {
  const client: SupabaseClient = createClient(url, serviceKey, {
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
      return error ? { error: error.message } : {};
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
    skipReason?: string;
  } {
    if (options.forceMode === 'supabase' && options.supabaseClient) {
      return { mode: 'supabase' };
    }
    if (options.forceMode === 'local_json') {
      return { mode: 'local_json' };
    }
    const url = process.env.SUPABASE_URL?.trim();
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (url && key) {
      const keyIssue = detectNonServiceSupabaseKey(key);
      if (keyIssue) {
        return { mode: 'local_json', skipReason: keyIssue };
      }
      return { mode: 'supabase', url, key };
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

  function getFallbackReason(): string | null {
    return lastFallbackReason;
  }

  return {
    initDb,
    getDbSnapshot,
    mutateDb,
    flushDbWrites,
    getStorageMode,
    getFallbackReason,
  };
}

const defaultController = createDbController();

export const initDb = defaultController.initDb;
export const getDbSnapshot = defaultController.getDbSnapshot;
export const mutateDb = defaultController.mutateDb;
export const flushDbWrites = defaultController.flushDbWrites;
export const getStorageMode = defaultController.getStorageMode;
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
    planTier: 'pro',
    suspended: false,
    campaignsAnalyzedCount: 0,
    credits: 500,
    totalSpentCredits: 0,
    personalCrStatus: 'not_connected',
    remixDefaults: { ...DEFAULT_REMIX_DEFAULTS },
    channelKits: [],
    remixBlueprints: [],
    createdAt: new Date().toISOString(),
  };

  db.users.push(adminUser);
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

export function toPublicUser(user: User, db?: ClipfyDatabase): PublicUser {
  if (!user || typeof user.id !== 'string' || !user.id.trim()) {
    throw new Error('User record is missing a valid id.');
  }
  const resolvedDb = db ?? getDbSnapshot();
  const resolvedPlan = resolveEffectivePlanTier(resolvedDb, user);

  const {
    passwordHash: _ph,
    personalCrCookiesEncrypted: _cr,
    crayoApiKeyEncrypted: _ck,
    ...rest
  } = user;
  return {
    ...rest,
    credits: typeof rest.credits === 'number' && Number.isFinite(rest.credits) ? rest.credits : 0,
    is_admin: Boolean(rest.is_admin),
    isModerator: Boolean(rest.isModerator),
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
  };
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
  campaign: Pick<Campaign, 'id' | 'crCampaignId' | 'campaignSlug' | 'title' | 'url' | 'budgetRemainingPercent'>
): number {
  const pct = campaign.budgetRemainingPercent;
  if (typeof pct !== 'number' || !Number.isFinite(pct) || pct >= 25) {
    return 0;
  }
  const slug = normalizeCampaignSlug(campaign.campaignSlug || campaign.crCampaignId || campaign.id);
  if (!slug) return 0;

  const roundedPct = Math.max(0, Math.round(pct));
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
      message: `Low Budget Alert: ${campaign.title} only has ${roundedPct}% budget left — submit your clips now.`,
      campaignId: campaign.id,
      campaignSlug: slug,
      campaignUrl: campaign.url,
      dedupeKey: `low_budget_${slug}`,
    });
    if (created) createdCount += 1;
  }

  return createdCount;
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
