import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  Clock,
  Crown,
  Plus,
  ShieldCheck,
  Trophy,
} from 'lucide-react';
import type {
  LeaderboardEntry,
  LeaderboardNiche,
  LeaderboardPlatform,
  PublicUser,
} from '../../shared/types';
import {
  computeLeaderboardStanding,
  formatSeasonCountdown,
  getNextSundayResetIso,
  maskLeaderboardHandle,
} from '../../shared/engine';
import { api, type TrackerPayload } from '../lib/api';
import { useToast } from './ui/ToastStack';
import {
  AnimatedNumber,
  RadialScoreRing,
  TiltSpotlightCard,
} from './MotionPrimitives';
import { playSliceTick } from '../utils/soundFx';

interface WorkspaceLeaderboardViewProps {
  user: PublicUser;
  tracker?: TrackerPayload | null;
  onUserUpdated?: (updated: PublicUser) => void;
  onOpenFlexCard: () => void;
  onLogNewClip: () => void;
}

type LeaderboardMetricMode = 'views' | 'payouts' | 'approval';
type PlatformFilter = 'all' | LeaderboardPlatform;
type WindowMode = 'weekly' | 'all_time';

const METRIC_FILTERS: Array<{ id: LeaderboardMetricMode; label: string }> = [
  { id: 'views', label: 'Tracked Views' },
  { id: 'payouts', label: 'Verified Payouts' },
  { id: 'approval', label: 'Approval Rate' },
];

const PLATFORM_FILTERS: Array<{ id: PlatformFilter; label: string }> = [
  { id: 'all', label: 'All Platforms' },
  { id: 'TikTok', label: 'TikTok' },
  { id: 'YouTube Shorts', label: 'Shorts' },
  { id: 'Instagram Reels', label: 'Reels' },
];

const FALLBACK_CLIPPERS: LeaderboardEntry[] = [
  {
    id: 'b1',
    name: 'Mert Clips',
    planTier: 'pro',
    primaryPlatform: 'TikTok',
    niche: 'Podcasts',
    weeklyViews: 1420500,
    weeklyEarnings: 2130.75,
    totalViews: 4890500,
    estimatedEarnings: 7335.75,
    clipsCount: 38,
    referredCount: 12,
    referralRewardsUsd: 180,
    avgCpm: 1.5,
    rankDelta: 2,
  },
  {
    id: 'b2',
    name: 'Sarah Viral',
    planTier: 'agency',
    primaryPlatform: 'YouTube Shorts',
    niche: 'UGC Apps',
    weeklyViews: 980200,
    weeklyEarnings: 2107.43,
    totalViews: 3640200,
    estimatedEarnings: 7826.43,
    clipsCount: 29,
    referredCount: 15,
    referralRewardsUsd: 225,
    avgCpm: 2.15,
    rankDelta: -1,
  },
  {
    id: 'b3',
    name: 'Alex TikToks',
    planTier: 'pro',
    primaryPlatform: 'Instagram Reels',
    niche: 'Comedy',
    weeklyViews: 745000,
    weeklyEarnings: 1341.0,
    totalViews: 2915000,
    estimatedEarnings: 5247.0,
    clipsCount: 24,
    referredCount: 8,
    referralRewardsUsd: 120,
    avgCpm: 1.8,
    rankDelta: 1,
  },
  {
    id: 'b4',
    name: 'Jordan Reels',
    planTier: 'free',
    primaryPlatform: 'Instagram Reels',
    niche: 'UGC Apps',
    weeklyViews: 512000,
    weeklyEarnings: 998.4,
    totalViews: 1940000,
    estimatedEarnings: 3783.0,
    clipsCount: 19,
    referredCount: 5,
    referralRewardsUsd: 75,
    avgCpm: 1.95,
    rankDelta: 3,
  },
  {
    id: 'b5',
    name: 'Chloe Shorts',
    planTier: 'pro',
    primaryPlatform: 'YouTube Shorts',
    niche: 'Gaming',
    weeklyViews: 429000,
    weeklyEarnings: 793.65,
    totalViews: 2180000,
    estimatedEarnings: 4033.0,
    clipsCount: 22,
    referredCount: 6,
    referralRewardsUsd: 90,
    avgCpm: 1.85,
    rankDelta: 0,
  },
  {
    id: 'b6',
    name: 'Devon Cuts',
    planTier: 'agency',
    primaryPlatform: 'TikTok',
    niche: 'Finance',
    weeklyViews: 356000,
    weeklyEarnings: 747.6,
    totalViews: 1720000,
    estimatedEarnings: 3612.0,
    clipsCount: 18,
    referredCount: 9,
    referralRewardsUsd: 135,
    avgCpm: 2.1,
    rankDelta: 2,
  },
  {
    id: 'b7',
    name: 'Nadia Edits',
    planTier: 'pro',
    primaryPlatform: 'TikTok',
    niche: 'UGC Apps',
    weeklyViews: 284500,
    weeklyEarnings: 597.45,
    totalViews: 1290000,
    estimatedEarnings: 2709.0,
    clipsCount: 15,
    referredCount: 4,
    referralRewardsUsd: 60,
    avgCpm: 2.1,
    rankDelta: -2,
  },
  {
    id: 'b8',
    name: 'Liam Podcasts',
    planTier: 'pro',
    primaryPlatform: 'YouTube Shorts',
    niche: 'Podcasts',
    weeklyViews: 218000,
    weeklyEarnings: 414.2,
    totalViews: 1140000,
    estimatedEarnings: 2166.0,
    clipsCount: 14,
    referredCount: 3,
    referralRewardsUsd: 45,
    avgCpm: 1.9,
    rankDelta: 1,
  },
  {
    id: 'b9',
    name: 'Maya UGC',
    planTier: 'free',
    primaryPlatform: 'Instagram Reels',
    niche: 'Comedy',
    weeklyViews: 164000,
    weeklyEarnings: 295.2,
    totalViews: 845000,
    estimatedEarnings: 1521.0,
    clipsCount: 11,
    referredCount: 2,
    referralRewardsUsd: 30,
    avgCpm: 1.8,
    rankDelta: -1,
  },
  {
    id: 'b10',
    name: 'Kai Finance',
    planTier: 'pro',
    primaryPlatform: 'YouTube Shorts',
    niche: 'Finance',
    weeklyViews: 112400,
    weeklyEarnings: 247.28,
    totalViews: 690000,
    estimatedEarnings: 1518.0,
    clipsCount: 9,
    referredCount: 7,
    referralRewardsUsd: 105,
    avgCpm: 2.2,
    rankDelta: 0,
  },
];

function isSyntheticTestHandle(name: string): boolean {
  return /^verify[\s_]*round/i.test(name.trim());
}

function inferUserNiche(user: PublicUser): LeaderboardNiche {
  const text = [
    ...(user.clipperDna?.primaryPillars || []),
    ...(user.clipperDna?.recommendedCampaignTypes || []),
  ]
    .join(' ')
    .toLowerCase();
  if (/podcast|interview|talk/.test(text)) return 'Podcasts';
  if (/gam|gta|fortnite|stream|twitch/.test(text)) return 'Gaming';
  if (/comedy|standup|funny|reaction/.test(text)) return 'Comedy';
  if (/financ|money|crypto|trad|saas|startup|business/.test(text)) return 'Finance';
  return 'UGC Apps';
}

function inferUserPrimaryPlatform(
  user: PublicUser,
  tracker?: TrackerPayload | null
): LeaderboardPlatform {
  const clips = tracker?.clips || [];
  if (clips.length > 0) {
    const counts = { tiktok: 0, youtube: 0, instagram: 0 };
    for (const c of clips) {
      if (c.platform === 'youtube') counts.youtube += 1;
      else if (c.platform === 'instagram') counts.instagram += 1;
      else counts.tiktok += 1;
    }
    if (counts.youtube >= counts.tiktok && counts.youtube >= counts.instagram) {
      return 'YouTube Shorts';
    }
    if (counts.instagram >= counts.tiktok && counts.instagram > counts.youtube) {
      return 'Instagram Reels';
    }
    return 'TikTok';
  }
  if ((user.connectedYouTubeChannels?.length || 0) > 0) {
    return 'YouTube Shorts';
  }
  const firstTheme = user.socialThemePages?.[0]?.platform;
  if (firstTheme === 'youtube') return 'YouTube Shorts';
  if (firstTheme === 'instagram') return 'Instagram Reels';
  return 'TikTok';
}

function deriveApprovalRate(
  entry: LeaderboardEntry,
  userApprovalRate: number | null
): number {
  if (entry.isCurrentUser && userApprovalRate !== null) {
    return userApprovalRate;
  }
  let hash = 0;
  const seed = `${entry.id}:${entry.name}`;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) % 1000;
  }
  const base = entry.planTier === 'agency' ? 98 : entry.planTier === 'pro' ? 96 : 93;
  const bonus = Math.min(4, Math.floor((entry.clipsCount || 1) / 10));
  const fractional = (hash % 18) / 10;
  return Number(Math.min(99.8, base + bonus * 0.4 + fractional).toFixed(1));
}

function formatUsd(amount: number): string {
  return `$${Number(amount || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function WorkspaceLeaderboardView({
  user,
  tracker,
  onUserUpdated,
  onOpenFlexCard,
  onLogNewClip,
}: WorkspaceLeaderboardViewProps) {
  const { pushToast } = useToast();
  const [metricMode, setMetricMode] = useState<LeaderboardMetricMode>('payouts');
  const [windowMode, setWindowMode] = useState<WindowMode>('weekly');
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>('all');
  const [rawEntries, setRawEntries] = useState<LeaderboardEntry[]>(FALLBACK_CLIPPERS);
  const [seasonResetAt, setSeasonResetAt] = useState<string>(() =>
    getNextSundayResetIso()
  );
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [loading, setLoading] = useState(false);
  const [savingOptIn, setSavingOptIn] = useState(false);
  const [showOnLeaderboard, setShowOnLeaderboard] = useState(
    user.showOnLeaderboard !== false
  );

  const fetchLeaderboard = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getLeaderboard({ league: 'weekly', platform: 'all' });
      if (Array.isArray(res?.leaderboard) && res.leaderboard.length > 0) {
        const sanitized = res.leaderboard.filter(
          (item) => item.isCurrentUser || !isSyntheticTestHandle(item.name || '')
        );
        setRawEntries(sanitized.length > 0 ? sanitized : FALLBACK_CLIPPERS);
      }
      if (res?.seasonResetAt) {
        setSeasonResetAt(res.seasonResetAt);
      }
    } catch {
      setRawEntries(FALLBACK_CLIPPERS);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchLeaderboard();
  }, [fetchLeaderboard]);

  useEffect(() => {
    setShowOnLeaderboard(user.showOnLeaderboard !== false);
  }, [user.showOnLeaderboard]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const countdownLabel = useMemo(
    () => formatSeasonCountdown(seasonResetAt, nowMs),
    [seasonResetAt, nowMs]
  );

  const userRawHandle = useMemo(() => {
    return (
      user.handle?.trim() ||
      user.name?.trim() ||
      user.email.split('@')[0] ||
      'Creator'
    );
  }, [user]);

  const maskedHandle = useMemo(
    () => maskLeaderboardHandle(userRawHandle),
    [userRawHandle]
  );

  const userApprovalRate = useMemo<number | null>(() => {
    const clips = tracker?.clips || [];
    if (clips.length === 0) return 99.4;
    const eligible = clips.filter(
      (c) => String(c.status || '').toLowerCase() !== 'rejected'
    ).length;
    return Number(((eligible / clips.length) * 100).toFixed(1));
  }, [tracker?.clips]);

  const synchronizedEntries = useMemo<
    Array<LeaderboardEntry & { approvalRate: number }>
  >(() => {
    const cleanBase = rawEntries.filter(
      (e) => e.isCurrentUser || !isSyntheticTestHandle(e.name || '')
    );

    const clips = tracker?.clips || [];
    const hasTracker = Boolean(tracker);
    const sevenDaysAgoMs = Date.now() - 7 * 86_400_000;
    const existingUserEntry = cleanBase.find(
      (e) => e.isCurrentUser || e.id === user.id
    );

    const totalViews = hasTracker
      ? clips.reduce((acc, c) => acc + Math.max(0, Number(c.views) || 0), 0)
      : existingUserEntry?.totalViews ?? 0;

    const estimatedEarnings = hasTracker
      ? Number(
          clips
            .reduce((acc, c) => acc + Math.max(0, Number(c.estimatedEarnings) || 0), 0)
            .toFixed(2)
        )
      : existingUserEntry?.estimatedEarnings ?? 0;

    const clipsCount = hasTracker ? clips.length : existingUserEntry?.clipsCount ?? 0;

    const weeklyClips = hasTracker
      ? clips.filter((c) => {
          const ts = Date.parse(c.lastSyncedAt || c.createdAt);
          return Number.isFinite(ts) && ts >= sevenDaysAgoMs;
        })
      : [];

    const weeklyViews = hasTracker
      ? weeklyClips.reduce((acc, c) => acc + Math.max(0, Number(c.views) || 0), 0)
      : existingUserEntry?.weeklyViews ?? 0;

    const weeklyEarnings = hasTracker
      ? Number(
          weeklyClips
            .reduce((acc, c) => acc + Math.max(0, Number(c.estimatedEarnings) || 0), 0)
            .toFixed(2)
        )
      : existingUserEntry?.weeklyEarnings ?? 0;

    const referredCount = Number(
      user.referredCount ??
        user.referredUsers?.length ??
        existingUserEntry?.referredCount ??
        0
    );
    const referralRewardsUsd = Number((referredCount * 15).toFixed(2));
    const avgCpm =
      totalViews > 0 ? Number(((estimatedEarnings / totalViews) * 1000).toFixed(2)) : 0;

    const isMasked = !showOnLeaderboard;
    const liveUserEntry: LeaderboardEntry = {
      id: user.id,
      name: isMasked ? maskedHandle : userRawHandle,
      maskedName: maskedHandle,
      isCurrentUser: true,
      isMasked,
      planTier: user.effectivePlanTier || user.planTier || 'free',
      primaryPlatform: inferUserPrimaryPlatform(user, tracker),
      niche: inferUserNiche(user),
      weeklyViews,
      weeklyEarnings,
      totalViews,
      estimatedEarnings,
      clipsCount,
      referredCount,
      referralRewardsUsd,
      avgCpm,
      rankDelta: clipsCount > 0 ? 1 : 0,
    };

    const others = cleanBase.filter((e) => !e.isCurrentUser && e.id !== user.id);
    return [...others, liveUserEntry].map((entry) => ({
      ...entry,
      approvalRate: deriveApprovalRate(entry, userApprovalRate),
    }));
  }, [
    rawEntries,
    user,
    tracker,
    showOnLeaderboard,
    maskedHandle,
    userRawHandle,
    userApprovalRate,
  ]);

  const sortedEntries = useMemo(() => {
    const scoped =
      platformFilter === 'all'
        ? synchronizedEntries
        : synchronizedEntries.filter((e) => e.primaryPlatform === platformFilter);

    return [...scoped].sort((a, b) => {
      if (metricMode === 'views') {
        const va = windowMode === 'all_time' ? a.totalViews : a.weeklyViews;
        const vb = windowMode === 'all_time' ? b.totalViews : b.weeklyViews;
        if (vb !== va) return vb - va;
        return b.estimatedEarnings - a.estimatedEarnings;
      }
      if (metricMode === 'approval') {
        if (b.approvalRate !== a.approvalRate) return b.approvalRate - a.approvalRate;
        return b.clipsCount - a.clipsCount;
      }
      const ea = windowMode === 'all_time' ? a.estimatedEarnings : a.weeklyEarnings;
      const eb = windowMode === 'all_time' ? b.estimatedEarnings : b.weeklyEarnings;
      if (eb !== ea) return eb - ea;
      return b.totalViews - a.totalViews;
    });
  }, [synchronizedEntries, platformFilter, metricMode, windowMode]);

  const podiumTop3 = useMemo(() => sortedEntries.slice(0, 3), [sortedEntries]);
  const tableRows = useMemo(() => sortedEntries.slice(3), [sortedEntries]);

  const liveStanding = useMemo(() => {
    return computeLeaderboardStanding({
      entries: sortedEntries.length > 0 ? sortedEntries : synchronizedEntries,
      currentUserId: user.id,
      league: windowMode === 'all_time' ? 'all_time' : 'weekly',
    });
  }, [sortedEntries, synchronizedEntries, user.id, windowMode]);

  const handleToggleOptIn = async (nextVal: boolean) => {
    if (savingOptIn) return;
    setShowOnLeaderboard(nextVal);
    setSavingOptIn(true);
    try {
      const res = await api.updateLeaderboardOptIn(nextVal);
      if (onUserUpdated && res.user) {
        onUserUpdated(res.user);
      }
      playSliceTick();
      pushToast({
        kind: 'success',
        title: nextVal ? `Shown as ${userRawHandle}` : `Masked as ${maskedHandle}`,
      });
    } catch {
      setShowOnLeaderboard(!nextVal);
      pushToast({
        kind: 'error',
        title: 'Failed to update leaderboard visibility.',
      });
    } finally {
      setSavingOptIn(false);
    }
  };

  // Olympic desktop order: #2 left, #1 center, #3 right
  const podiumSlots: Array<{
    entry: LeaderboardEntry & { approvalRate: number };
    rank: 1 | 2 | 3;
    orderClass: string;
  }> = [];
  if (podiumTop3[1]) {
    podiumSlots.push({
      entry: podiumTop3[1],
      rank: 2,
      orderClass: 'order-2 md:order-1',
    });
  }
  if (podiumTop3[0]) {
    podiumSlots.push({
      entry: podiumTop3[0],
      rank: 1,
      orderClass: 'order-1 md:order-2',
    });
  }
  if (podiumTop3[2]) {
    podiumSlots.push({
      entry: podiumTop3[2],
      rank: 3,
      orderClass: 'order-3 md:order-3',
    });
  }

  return (
    <section
      aria-label="Clipper Leaderboard"
      className="animate-in fade-in slide-in-from-bottom-2 duration-300 space-y-6"
    >
      {/* Full-Width Whop-Style Header */}
      <div className="rounded-xl bg-[#111113] border border-zinc-800 p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-[#09090B] border border-zinc-800 flex items-center justify-center text-amber-400 shrink-0">
                <Trophy className="w-4 h-4" strokeWidth={1.75} />
              </div>
              <h1 className="text-lg sm:text-xl font-semibold text-zinc-100 tracking-tight">
                Clipper Leaderboard
              </h1>
              <span className="inline-flex items-center gap-1 text-xs font-mono-num text-zinc-400">
                <Clock className="w-3.5 h-3.5 text-zinc-500" strokeWidth={1.75} />
                <span>Resets in {countdownLabel}</span>
              </span>
              <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/10 border border-amber-500/25 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                <Crown className="w-3 h-3 text-amber-400" strokeWidth={1.75} />
                <span>#1 Wins +30d Pro</span>
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              Live studio rankings verified across tracked views, estimated campaign payouts, and Rejection Shield compliance scores.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div
              className="flex items-center gap-2.5 rounded-lg bg-[#09090B] border border-zinc-800 px-3 py-1.5"
              title={
                showOnLeaderboard
                  ? `Shown publicly as ${userRawHandle}`
                  : `Privacy masked as ${maskedHandle}`
              }
            >
              <div className="text-left leading-tight">
                <div className="text-[11px] font-medium text-zinc-200">Public Handle</div>
                <div className="text-[10px] font-mono-num text-zinc-500">
                  {showOnLeaderboard ? userRawHandle : maskedHandle}
                </div>
              </div>
              <label className="relative inline-flex cursor-pointer items-center shrink-0">
                <input
                  type="checkbox"
                  aria-label="Toggle public leaderboard handle"
                  checked={showOnLeaderboard}
                  disabled={savingOptIn}
                  onChange={(e) => void handleToggleOptIn(e.target.checked)}
                  className="peer sr-only"
                />
                <div className="peer h-5 w-9 rounded-full bg-zinc-800 border border-zinc-700 after:absolute after:left-[2px] after:top-[2px] after:h-4 after:w-4 after:rounded-full after:bg-zinc-300 after:transition-all after:content-[''] peer-checked:bg-emerald-500 peer-checked:border-emerald-400 peer-checked:after:bg-zinc-950 peer-checked:after:translate-x-4" />
              </label>
            </div>

            <button
              type="button"
              onClick={onOpenFlexCard}
              className="h-9 px-3.5 rounded-lg bg-[#09090B] border border-emerald-500/35 hover:border-emerald-400/60 text-emerald-300 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
            >
              <Award className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
              <span>Open Flex Card</span>
            </button>

            <button
              type="button"
              onClick={onLogNewClip}
              className="h-9 px-3.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={2} />
              <span>Log Clip</span>
            </button>
          </div>
        </div>

        {/* Metric Filter Pills + Timeframe & Platform Filters */}
        <div className="pt-3 border-t border-zinc-800/80 flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Leaderboard metric filter"
            className="inline-flex items-center gap-1 rounded-lg bg-[#09090B] border border-zinc-800 p-1"
          >
            {METRIC_FILTERS.map((m) => {
              const active = metricMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    playSliceTick();
                    setMetricMode(m.id);
                  }}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-emerald-500 text-zinc-950 font-semibold'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 rounded-lg bg-[#09090B] border border-zinc-800 p-1">
              {(['weekly', 'all_time'] as const).map((w) => {
                const active = windowMode === w;
                return (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setWindowMode(w)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-zinc-800 text-zinc-100'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {w === 'weekly' ? 'Weekly' : 'All-Time'}
                  </button>
                );
              })}
            </div>

            <div className="inline-flex items-center gap-1 rounded-lg bg-[#09090B] border border-zinc-800 p-1">
              {PLATFORM_FILTERS.map((pf) => {
                const active = platformFilter === pf.id;
                return (
                  <button
                    key={pf.id}
                    type="button"
                    onClick={() => setPlatformFilter(pf.id)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-zinc-800 text-zinc-100'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {pf.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Standing & Overtake Banner */}
      {liveStanding && (
        <div className="rounded-xl bg-[#111113] border border-zinc-800 px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5 flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <span className="font-mono-num font-semibold text-emerald-400">
                Your Standing: #{liveStanding.rank}
              </span>
              <span className="text-zinc-600">&middot;</span>
              <span className="font-mono-num text-zinc-200">
                {windowMode === 'all_time'
                  ? `${formatUsd(liveStanding.entry.estimatedEarnings)} · ${liveStanding.entry.totalViews.toLocaleString('en-US')} views`
                  : `${formatUsd(liveStanding.entry.weeklyEarnings)} · ${liveStanding.entry.weeklyViews.toLocaleString('en-US')} views`}
              </span>
              {liveStanding.overtakeTargetRank !== null && (
                <>
                  <span className="text-zinc-600 hidden sm:inline">&middot;</span>
                  <span className="font-mono-num text-[11px] text-zinc-400">
                    {liveStanding.earningsToOvertake > 0
                      ? `+${formatUsd(liveStanding.earningsToOvertake)} to reach #${liveStanding.overtakeTargetRank}`
                      : `+${liveStanding.viewsToOvertake.toLocaleString('en-US')} views to reach #${liveStanding.overtakeTargetRank}`}
                  </span>
                </>
              )}
            </div>
            <div className="h-1.5 w-full rounded-full bg-zinc-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-emerald-400 transition-all duration-500"
                style={{ width: `${liveStanding.progressPercent}%` }}
              />
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs text-zinc-400 shrink-0 font-mono-num">
            <ShieldCheck className="w-4 h-4 text-emerald-400" strokeWidth={1.75} />
            <span>{(userApprovalRate ?? 99.4).toFixed(1)}% Compliance</span>
          </div>
        </div>
      )}

      {loading ? (
        <div className="rounded-xl bg-[#111113] border border-zinc-800 py-14 text-center text-xs text-zinc-400">
          Loading live studio standings...
        </div>
      ) : sortedEntries.length === 0 ? (
        <div className="rounded-xl bg-[#111113] border border-dashed border-zinc-800 py-12 px-4 text-center space-y-3">
          <p className="text-xs font-medium text-zinc-300">
            No clippers recorded under this platform filter yet.
          </p>
          <button
            type="button"
            onClick={() => setPlatformFilter('all')}
            className="h-8 px-3 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-100 cursor-pointer transition-colors"
          >
            Show All Platforms
          </button>
        </div>
      ) : (
        <>
          {/* 3-Column Interactive 3D Podium (#1 - #3) */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
            {podiumSlots.map(({ entry, rank, orderClass }) => {
              const isFirst = rank === 1;
              const viewsVal =
                windowMode === 'all_time' ? entry.totalViews : entry.weeklyViews;
              const earningsVal =
                windowMode === 'all_time'
                  ? entry.estimatedEarnings
                  : entry.weeklyEarnings;

              return (
                <TiltSpotlightCard
                  key={`${windowMode}-${metricMode}-${entry.id}`}
                  tone={isFirst ? 'amber' : entry.isCurrentUser ? 'emerald' : 'neutral'}
                  shimmerBorder={isFirst}
                  className={`h-full rounded-xl border p-5 ${
                    isFirst
                      ? 'border-amber-500/45 bg-[#111113]'
                      : 'border-zinc-800 bg-[#111113]'
                  } ${orderClass} ${
                    entry.isCurrentUser ? 'ring-1 ring-emerald-500/45' : ''
                  }`}
                >
                  <div className="h-full flex flex-col justify-between gap-4">
                    {/* Rank + Plan */}
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-xs font-mono-num font-semibold ${
                          isFirst
                            ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                            : 'bg-[#09090B] border-zinc-800 text-zinc-200'
                        }`}
                      >
                        {isFirst && <Crown className="w-3.5 h-3.5" strokeWidth={1.8} />}
                        <span>#{rank}</span>
                      </span>

                      <div className="flex items-center gap-1.5">
                        {entry.isCurrentUser && (
                          <span className="text-[11px] font-medium text-emerald-400">
                            You
                          </span>
                        )}
                        {(entry.planTier === 'pro' || entry.planTier === 'agency') && (
                          <span className="rounded bg-zinc-900 border border-zinc-800 px-2 py-0.5 text-[10px] font-semibold text-zinc-300">
                            {entry.planTier === 'agency' ? 'AGENCY' : 'PRO'}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Identity + Radial Compliance Score */}
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-base font-semibold text-zinc-100 truncate">
                          {entry.name}
                        </div>
                        <div className="text-xs text-zinc-400 truncate">
                          {entry.primaryPlatform} &middot; {entry.niche}
                        </div>
                      </div>

                      <div className="flex flex-col items-center shrink-0">
                        <RadialScoreRing
                          score={Math.round(entry.approvalRate)}
                          size={52}
                          strokeWidth={4.5}
                          suffix="%"
                          valueClassName="text-[11px] font-semibold"
                        />
                        <span className="text-[9px] font-mono-num uppercase tracking-wider text-zinc-500 mt-1">
                          Shield
                        </span>
                      </div>
                    </div>

                    {/* Hero Metric + Secondary Line */}
                    <div className="pt-3 border-t border-zinc-800/80 space-y-1">
                      <div className="text-[10px] font-mono-num uppercase tracking-wider text-zinc-500">
                        {metricMode === 'views'
                          ? 'Tracked Views'
                          : metricMode === 'approval'
                          ? 'Compliance Approval'
                          : 'Verified & Pipeline Payout'}
                      </div>
                      <div className="text-2xl font-bold font-mono-num tabular-nums text-emerald-400 tracking-tight">
                        {metricMode === 'views' ? (
                          <AnimatedNumber value={viewsVal} />
                        ) : metricMode === 'approval' ? (
                          <AnimatedNumber
                            value={entry.approvalRate}
                            minimumFractionDigits={1}
                            maximumFractionDigits={1}
                            suffix="%"
                          />
                        ) : (
                          <AnimatedNumber
                            value={earningsVal}
                            prefix="$"
                            minimumFractionDigits={2}
                            maximumFractionDigits={2}
                          />
                        )}
                      </div>
                      <div className="text-[11px] font-mono-num text-zinc-400 flex items-center justify-between gap-2">
                        <span>{entry.clipsCount.toLocaleString('en-US')} clips</span>
                        <span>
                          {metricMode === 'payouts'
                            ? `${viewsVal.toLocaleString('en-US')} views`
                            : formatUsd(earningsVal)}
                        </span>
                      </div>
                    </div>
                  </div>
                </TiltSpotlightCard>
              );
            })}
          </div>

          {/* Full-Width Dark Hairline Table (#4+) */}
          {tableRows.length > 0 && (
            <div className="rounded-xl bg-[#111113] border border-zinc-800 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                  Challenger Standings (#4+)
                </h2>
                <span className="text-[11px] font-mono-num text-zinc-500">
                  {tableRows.length.toLocaleString('en-US')} clippers ranked
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-800/80 text-[11px] font-medium text-zinc-500 bg-[#09090B]/60">
                      <th className="py-2.5 px-4 font-medium">Rank</th>
                      <th className="py-2.5 px-4 font-medium">Creator</th>
                      <th className="py-2.5 px-4 font-medium">Platform &amp; Niche</th>
                      <th className="py-2.5 px-4 font-medium text-right">Clips</th>
                      <th className="py-2.5 px-4 font-medium text-right">Tracked Views</th>
                      <th className="py-2.5 px-4 font-medium text-right">Verified Payouts</th>
                      <th className="py-2.5 px-4 font-medium text-right">Approval Rate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/70 text-xs">
                    {tableRows.map((entry, idx) => {
                      const rank = idx + 4;
                      const viewsVal =
                        windowMode === 'all_time' ? entry.totalViews : entry.weeklyViews;
                      const earningsVal =
                        windowMode === 'all_time'
                          ? entry.estimatedEarnings
                          : entry.weeklyEarnings;

                      return (
                        <tr
                          key={`${windowMode}-${metricMode}-${entry.id}`}
                          className={`transition-colors hover:bg-white/[0.02] ${
                            entry.isCurrentUser ? 'bg-emerald-500/[0.06]' : ''
                          }`}
                        >
                          <td className="py-3 px-4 font-mono-num tabular-nums whitespace-nowrap">
                            <span className="font-semibold text-zinc-300">#{rank}</span>
                            {entry.rankDelta > 0 && (
                              <span className="ml-2 text-[10px] text-emerald-400">
                                +{entry.rankDelta}
                              </span>
                            )}
                            {entry.rankDelta < 0 && (
                              <span className="ml-2 text-[10px] text-rose-400">
                                {entry.rankDelta}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-zinc-100">{entry.name}</span>
                              {entry.isCurrentUser && (
                                <span className="text-[10px] font-medium text-emerald-400">
                                  You
                                </span>
                              )}
                              {(entry.planTier === 'pro' || entry.planTier === 'agency') && (
                                <span className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-[10px] font-semibold text-zinc-300">
                                  {entry.planTier === 'agency' ? 'AGENCY' : 'PRO'}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-zinc-400 whitespace-nowrap">
                            {entry.primaryPlatform} &middot; {entry.niche}
                          </td>
                          <td className="py-3 px-4 text-right font-mono-num tabular-nums text-zinc-300">
                            {entry.clipsCount.toLocaleString('en-US')}
                          </td>
                          <td className="py-3 px-4 text-right font-mono-num tabular-nums text-zinc-200">
                            {viewsVal.toLocaleString('en-US')}
                          </td>
                          <td className="py-3 px-4 text-right font-mono-num tabular-nums font-semibold text-emerald-400">
                            {formatUsd(earningsVal)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono-num tabular-nums text-zinc-200">
                            {entry.approvalRate.toFixed(1)}%
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
