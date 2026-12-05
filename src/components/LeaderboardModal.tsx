import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Check,
  Clock,
  Copy,
  Crown,
  Plus,
  Trophy,
  X,
} from 'lucide-react';
import type {
  LeaderboardEntry,
  LeaderboardLeague,
  LeaderboardNiche,
  LeaderboardPlatform,
  PublicUser,
} from '../../shared/types';
import {
  computeLeaderboardStanding,
  formatSeasonCountdown,
  getNextSundayResetIso,
  maskLeaderboardHandle,
  sortLeaderboardEntries,
} from '../../shared/engine';
import { api, type TrackerPayload } from '../lib/api';
import { useToast } from './ui/ToastStack';
import { AnimatedNumber, TiltSpotlightCard } from './MotionPrimitives';
import { FlexCardModal } from './FlexCardModal';
import { playCopyTick } from '../utils/studioSound';

const STAGGER_DELAY_CLASSES = [
  '[animation-delay:0ms]',
  '[animation-delay:45ms]',
  '[animation-delay:90ms]',
  '[animation-delay:135ms]',
  '[animation-delay:180ms]',
  '[animation-delay:225ms]',
  '[animation-delay:270ms]',
];

interface LeaderboardModalProps {
  user: PublicUser | null;
  isOpen: boolean;
  onClose: () => void;
  onUserUpdated?: (updated: PublicUser) => void;
  tracker?: TrackerPayload | null;
  onLogNewClip?: () => void;
}

type PlatformFilter = 'all' | LeaderboardPlatform;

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

const LEAGUE_TABS: Array<{ id: LeaderboardLeague; label: string }> = [
  { id: 'weekly', label: 'Weekly' },
  { id: 'all_time', label: 'All-Time' },
  { id: 'referrers', label: 'Referrals' },
];

const PLATFORM_FILTERS: Array<{ id: PlatformFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'TikTok', label: 'TikTok' },
  { id: 'YouTube Shorts', label: 'Shorts' },
  { id: 'Instagram Reels', label: 'Reels' },
];

function formatUsd(amount: number): string {
  return `$${Number(amount || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatInt(val: number): string {
  return Math.round(Number(val || 0)).toLocaleString('en-US');
}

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

function renderDeltaBadge(delta: number) {
  if (delta > 0) {
    return (
      <span className="inline-flex items-center gap-0.5 font-mono-num text-[11px] font-medium text-emerald-400 whitespace-nowrap">
        <span>&#9650;</span>
        <span>+{delta}</span>
      </span>
    );
  }
  if (delta < 0) {
    return (
      <span className="inline-flex items-center gap-0.5 font-mono-num text-[11px] font-medium text-rose-400 whitespace-nowrap">
        <span>&#9660;</span>
        <span>{delta}</span>
      </span>
    );
  }
  return (
    <span className="font-mono-num text-[11px] text-zinc-600 whitespace-nowrap">
      &mdash;
    </span>
  );
}

export const LeaderboardModal: React.FC<LeaderboardModalProps> = ({
  user,
  isOpen,
  onClose,
  onUserUpdated,
  tracker,
  onLogNewClip,
}) => {
  const { pushToast } = useToast();
  const [league, setLeague] = useState<LeaderboardLeague>('weekly');
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>('all');
  const [rawEntries, setRawEntries] = useState<LeaderboardEntry[]>(FALLBACK_CLIPPERS);
  const [seasonResetAt, setSeasonResetAt] = useState<string>(() =>
    getNextSundayResetIso()
  );
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [loading, setLoading] = useState(false);
  const [savingOptIn, setSavingOptIn] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [showOnLeaderboard, setShowOnLeaderboard] = useState(
    user?.showOnLeaderboard !== false
  );
  const tabListRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const tabBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    if (!isOpen) return;
    const updatePill = () => {
      const container = tabListRef.current;
      const pill = pillRef.current;
      const activeBtn = tabBtnRefs.current[league];
      if (!container || !pill || !activeBtn) return;
      pill.style.setProperty('--pill-x', `${activeBtn.offsetLeft}px`);
      pill.style.setProperty('--pill-w', `${activeBtn.offsetWidth}px`);
    };
    const raf = window.requestAnimationFrame(updatePill);
    window.addEventListener('resize', updatePill);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', updatePill);
    };
  }, [league, isOpen]);

  const fetchLeaderboard = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getLeaderboard({ league: 'weekly', platform: 'all' });
      if (Array.isArray(res?.leaderboard) && res.leaderboard.length > 0) {
        const sanitized = res.leaderboard.filter(
          (item) => item.isCurrentUser || !isSyntheticTestHandle(item.name || '')
        );
        setRawEntries(sanitized.length > 0 ? sanitized : FALLBACK_CLIPPERS);
      } else {
        setRawEntries(FALLBACK_CLIPPERS);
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
    if (!isOpen) return;
    void fetchLeaderboard();
    setNowMs(Date.now());
    if (user) {
      setShowOnLeaderboard(user.showOnLeaderboard !== false);
    }
  }, [isOpen, user, fetchLeaderboard]);

  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [isOpen]);

  const countdownLabel = useMemo(
    () => formatSeasonCountdown(seasonResetAt, nowMs),
    [seasonResetAt, nowMs]
  );

  const userRawHandle = useMemo(() => {
    if (!user) return 'Creator';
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

  const synchronizedEntries = useMemo<LeaderboardEntry[]>(() => {
    const cleanBase = rawEntries.filter(
      (e) => e.isCurrentUser || !isSyntheticTestHandle(e.name || '')
    );

    if (!user) {
      return cleanBase;
    }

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

    const clipsCount = hasTracker
      ? clips.length
      : existingUserEntry?.clipsCount ?? 0;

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
    return [...others, liveUserEntry];
  }, [rawEntries, user, tracker, showOnLeaderboard, maskedHandle, userRawHandle]);

  const filteredEntries = useMemo(() => {
    const scoped =
      platformFilter === 'all'
        ? synchronizedEntries
        : synchronizedEntries.filter((e) => e.primaryPlatform === platformFilter);
    return sortLeaderboardEntries(scoped, league);
  }, [synchronizedEntries, platformFilter, league]);

  const podiumTop3 = useMemo(() => filteredEntries.slice(0, 3), [filteredEntries]);
  const challengers4To10 = useMemo(
    () => filteredEntries.slice(3, 10),
    [filteredEntries]
  );

  const liveStanding = useMemo(() => {
    if (!user) return null;
    const pool = filteredEntries.some((e) => e.isCurrentUser || e.id === user.id)
      ? filteredEntries
      : sortLeaderboardEntries(synchronizedEntries, league);
    return computeLeaderboardStanding({
      entries: pool,
      currentUserId: user.id,
      league,
    });
  }, [user, filteredEntries, synchronizedEntries, league]);

  const handleToggleOptIn = async (nextVal: boolean) => {
    if (savingOptIn) return;
    setShowOnLeaderboard(nextVal);
    setSavingOptIn(true);
    try {
      const res = await api.updateLeaderboardOptIn(nextVal);
      if (onUserUpdated && res.user) {
        onUserUpdated(res.user);
      }
      pushToast({
        kind: 'success',
        title: nextVal
          ? `Shown as ${userRawHandle}`
          : `Masked as ${maskedHandle}`,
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

  const [flexCardOpen, setFlexCardOpen] = useState(false);

  const handleCopyInviteLink = async () => {
    const referralCode = user?.referralCode || 'CLIP-PROMO';
    const inviteUrl = `${window.location.origin}/?ref=${referralCode}`;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      playCopyTick();
      setCopiedInvite(true);
      pushToast({
        kind: 'success',
        title: 'Invite Link Copied',
      });
      window.setTimeout(() => setCopiedInvite(false), 2400);
    } catch {
      pushToast({ kind: 'error', title: 'Unable to copy invite link.' });
    }
  };

  const handleJumpToLogClip = () => {
    if (onLogNewClip) {
      onLogNewClip();
      return;
    }
    onClose();
  };

  if (!isOpen) return null;

  // Olympic desktop order: #2 left, #1 center, #3 right (mobile: #1 first)
  const podiumSlots: Array<{
    entry: LeaderboardEntry;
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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-3xl max-h-[90vh] flex flex-col bg-[#111113] border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden text-zinc-100 animate-studio-modal"
      >
        {/* 2 Clean Top Studio Rows */}
        <div className="shrink-0 border-b border-zinc-800/90 px-5 pt-4 pb-3.5 space-y-3 bg-[#111113]">
          {/* Row 1: Compact Header + Inline Reward + Public Handle Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#18181B] border border-zinc-800 text-amber-400 shrink-0">
                <Trophy className="h-4 w-4" strokeWidth={1.75} />
              </div>
              <h2 className="text-base font-semibold tracking-tight text-zinc-50 whitespace-nowrap">
                Weekly Leaderboard
              </h2>
              <span className="inline-flex items-center gap-1 text-[11px] font-mono-num text-zinc-400 whitespace-nowrap">
                <Clock className="h-3 w-3 text-zinc-500" strokeWidth={1.75} />
                <span>Resets in {countdownLabel}</span>
              </span>
              <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/10 border border-amber-500/25 px-2 py-0.5 text-[11px] font-medium text-amber-300 whitespace-nowrap">
                <Crown className="h-3 w-3 text-amber-400" strokeWidth={1.75} />
                <span>#1 Wins +30d Pro</span>
              </span>
            </div>

            <div className="flex items-center gap-3 shrink-0 ml-auto">
              {user && (
                <div
                  className="flex items-center gap-2"
                  title={
                    showOnLeaderboard
                      ? `Shown as ${userRawHandle}`
                      : `Masked as ${maskedHandle}`
                  }
                >
                  <div className="text-right leading-tight">
                    <div className="text-[11px] font-medium text-zinc-200 whitespace-nowrap">
                      Public Handle
                    </div>
                    <div className="text-[10px] font-mono-num text-zinc-500 whitespace-nowrap">
                      {showOnLeaderboard
                        ? `Shown as ${userRawHandle}`
                        : `Masked as ${maskedHandle}`}
                    </div>
                  </div>
                  <label className="relative inline-flex cursor-pointer items-center shrink-0">
                    <input
                      type="checkbox"
                      aria-label="Public Handle"
                      checked={showOnLeaderboard}
                      disabled={savingOptIn}
                      onChange={(e) => void handleToggleOptIn(e.target.checked)}
                      className="peer sr-only"
                    />
                    <div className="peer h-5 w-9 rounded-full bg-zinc-800 border border-zinc-700 after:absolute after:left-[2px] after:top-[2px] after:h-4 after:w-4 after:rounded-full after:bg-zinc-300 after:transition-all after:content-[''] peer-checked:bg-indigo-500 peer-checked:border-indigo-400 peer-checked:after:bg-white peer-checked:after:translate-x-4" />
                  </label>
                </div>
              )}

              <button
                type="button"
                onClick={onClose}
                aria-label="Close leaderboard"
                className="w-8 h-8 rounded-lg text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100 flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
          </div>

          {/* Row 2: Unified Tab & Platform Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              ref={tabListRef}
              role="tablist"
              aria-label="Leaderboard leagues"
              className="relative inline-flex items-center gap-1 rounded-lg bg-[#09090B] border border-zinc-800 p-0.5"
            >
              <div
                ref={pillRef}
                aria-hidden="true"
                className="studio-sliding-pill pointer-events-none absolute top-0.5 bottom-0.5 left-0 rounded-md bg-zinc-100 shadow-sm"
              />
              {LEAGUE_TABS.map((tab) => {
                const active = league === tab.id;
                return (
                  <button
                    key={tab.id}
                    ref={(el) => {
                      tabBtnRefs.current[tab.id] = el;
                    }}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setLeague(tab.id)}
                    className={`relative z-10 px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'text-zinc-950'
                        : 'text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex items-center gap-1 rounded-lg bg-[#09090B] border border-zinc-800 p-0.5">
                {PLATFORM_FILTERS.map((pf) => {
                  const active = platformFilter === pf.id;
                  return (
                    <button
                      key={pf.id}
                      type="button"
                      onClick={() => setPlatformFilter(pf.id)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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

              {league === 'referrers' && (
                <button
                  type="button"
                  onClick={() => void handleCopyInviteLink()}
                  className="h-7 px-2.5 rounded-lg bg-indigo-500/15 border border-indigo-500/35 hover:bg-indigo-500/25 text-[11px] font-medium text-indigo-300 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copiedInvite ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" strokeWidth={1.75} />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" strokeWidth={1.75} />
                      <span>Copy Invite</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Scrollable Standings Area */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {loading ? (
            <div className="py-12 text-center text-xs text-zinc-400">
              Loading studio standings...
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-800 bg-[#09090B] py-10 px-4 text-center space-y-2">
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
              {/* Equal-Height, Minimalist 3-Card Podium (#1, #2, #3) */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-stretch">
                {podiumSlots.map(({ entry, rank, orderClass }) => {
                  const isFirst = rank === 1;
                  const cardBorderClass = isFirst
                    ? 'border-amber-500/45 bg-[#0C0C0F]'
                    : 'border-zinc-800 bg-[#09090B]';
                  const rankPillClass = isFirst
                    ? 'bg-amber-500/15 border-amber-500/45 text-amber-300'
                    : 'bg-[#141417] border-zinc-700/80 text-zinc-300';

                  return (
                    <TiltSpotlightCard
                      key={entry.id}
                      tone={isFirst ? 'amber' : entry.isCurrentUser ? 'indigo' : 'emerald'}
                      shimmerBorder={isFirst}
                      className={`h-full rounded-xl border p-4 ${cardBorderClass} ${orderClass} ${
                        entry.isCurrentUser ? 'ring-1 ring-indigo-500/40' : ''
                      }`}
                    >
                      <div className="h-full flex flex-col justify-between gap-3">
                        {/* 1. Top row: Rank pill + plan tag */}
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-mono-num font-semibold ${rankPillClass}`}
                          >
                            {isFirst && <Crown className="h-3 w-3" strokeWidth={1.75} />}
                            <span>#{rank}</span>
                          </span>

                          {(entry.planTier === 'pro' || entry.planTier === 'agency') && (
                            <span className="rounded bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-300 border border-indigo-500/20">
                              {entry.planTier === 'agency' ? 'AGENCY' : 'PRO'}
                            </span>
                          )}
                        </div>

                        {/* 2. Creator handle + single muted platform/niche line */}
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-sm font-semibold text-zinc-100 truncate">
                              {entry.name}
                            </span>
                            {entry.isCurrentUser && (
                              <span className="text-[10px] font-medium text-emerald-400 shrink-0">
                                You
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-zinc-400 truncate">
                            {entry.primaryPlatform} &middot; {entry.niche}
                          </div>
                        </div>

                        {/* 3 & 4. One dominant animated metric + one clean secondary footer line */}
                        <div className="pt-2 border-t border-zinc-800/80 space-y-1">
                          <div className="tabular-nums font-mono-num text-2xl font-semibold text-emerald-400 tracking-tight">
                            {league === 'referrers' ? (
                              <AnimatedNumber
                                value={entry.referredCount}
                                suffix={entry.referredCount === 1 ? ' referral' : ' referrals'}
                              />
                            ) : league === 'all_time' ? (
                              <AnimatedNumber
                                value={entry.estimatedEarnings}
                                prefix="$"
                                minimumFractionDigits={2}
                                maximumFractionDigits={2}
                              />
                            ) : (
                              <AnimatedNumber
                                value={entry.weeklyEarnings}
                                prefix="$"
                                minimumFractionDigits={2}
                                maximumFractionDigits={2}
                              />
                            )}
                          </div>
                          <div className="text-[11px] font-mono-num text-zinc-400 truncate">
                            {league === 'referrers' ? (
                              <AnimatedNumber
                                value={entry.referralRewardsUsd}
                                prefix="$"
                                minimumFractionDigits={2}
                                maximumFractionDigits={2}
                                suffix=" earned"
                              />
                            ) : league === 'all_time' ? (
                              <>
                                <AnimatedNumber value={entry.clipsCount} suffix=" clips" />
                                {' · '}
                                <AnimatedNumber
                                  value={entry.totalViews}
                                  compact
                                  suffix=" views"
                                />
                              </>
                            ) : (
                              <>
                                <AnimatedNumber value={entry.clipsCount} suffix=" clips" />
                                {' · '}
                                <AnimatedNumber
                                  value={entry.weeklyViews}
                                  compact
                                  suffix=" views"
                                />
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    </TiltSpotlightCard>
                  );
                })}
              </div>

              {/* Clean Challenger Rows (#4 through #10) with Staggered Entrance */}
              {challengers4To10.length > 0 && (
                <div className="space-y-2">
                  {challengers4To10.map((entry, idx) => {
                    const rank = idx + 4;
                    const staggerClass =
                      STAGGER_DELAY_CLASSES[idx] || '[animation-delay:270ms]';

                    return (
                      <div
                        key={`${league}-${platformFilter}-${entry.id}`}
                        className={`animate-row-stagger ${staggerClass} flex items-center justify-between gap-3 bg-[#141417] border rounded-xl px-4 py-3 transition-colors hover:bg-[#18181C] ${
                          entry.isCurrentUser
                            ? 'border-indigo-500/45 bg-indigo-500/[0.05]'
                            : 'border-zinc-800/80'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="flex items-center gap-2 shrink-0 w-14">
                            <span className="font-mono-num text-xs font-semibold text-zinc-400 w-6">
                              #{rank}
                            </span>
                            {renderDeltaBadge(entry.rankDelta)}
                          </div>

                          <div className="min-w-0">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-sm font-medium text-zinc-100 truncate">
                                {entry.name}
                              </span>
                              {(entry.planTier === 'pro' ||
                                entry.planTier === 'agency') && (
                                <span className="rounded bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-300 border border-indigo-500/20 shrink-0">
                                  {entry.planTier === 'agency' ? 'AGENCY' : 'PRO'}
                                </span>
                              )}
                              {entry.isCurrentUser && (
                                <span className="text-[10px] font-medium text-emerald-400 shrink-0">
                                  You
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-zinc-500 truncate">
                              {entry.primaryPlatform} &middot; {entry.niche} &middot;{' '}
                              {formatInt(entry.clipsCount)} clips
                            </div>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="font-mono-num tabular-nums text-sm font-semibold text-emerald-400">
                            {league === 'referrers' ? (
                              <AnimatedNumber
                                value={entry.referredCount}
                                suffix={entry.referredCount === 1 ? ' referral' : ' referrals'}
                              />
                            ) : league === 'all_time' ? (
                              <AnimatedNumber
                                value={entry.estimatedEarnings}
                                prefix="$"
                                minimumFractionDigits={2}
                                maximumFractionDigits={2}
                              />
                            ) : (
                              <AnimatedNumber
                                value={entry.weeklyEarnings}
                                prefix="$"
                                minimumFractionDigits={2}
                                maximumFractionDigits={2}
                              />
                            )}
                          </div>
                          <div className="font-mono-num tabular-nums text-[11px] text-zinc-400">
                            {league === 'referrers' ? (
                              <AnimatedNumber
                                value={entry.referralRewardsUsd}
                                prefix="$"
                                minimumFractionDigits={2}
                                maximumFractionDigits={2}
                                suffix=" earned"
                              />
                            ) : league === 'all_time' ? (
                              <AnimatedNumber
                                value={entry.totalViews}
                                suffix=" views"
                              />
                            ) : (
                              <AnimatedNumber
                                value={entry.weeklyViews}
                                suffix=" views"
                              />
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {/* Streamlined Sticky Bottom Standing Bar */}
        <div className="shrink-0 border-t border-zinc-800 bg-[#09090B] px-5 py-3">
          {user && liveStanding ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex-1 min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  <span className="font-mono-num font-semibold text-indigo-300 whitespace-nowrap">
                    Your Rank: #{liveStanding.rank}
                  </span>
                  <span className="text-zinc-600">&middot;</span>
                  <span className="font-mono-num text-zinc-200 whitespace-nowrap">
                    {league === 'referrers'
                      ? `${formatInt(liveStanding.entry.referredCount)} referrals · ${formatUsd(
                          liveStanding.entry.referralRewardsUsd
                        )}`
                      : league === 'all_time'
                      ? `${formatUsd(liveStanding.entry.estimatedEarnings)} · ${formatInt(
                          liveStanding.entry.totalViews
                        )} views`
                      : `${formatUsd(liveStanding.entry.weeklyEarnings)} · ${formatInt(
                          liveStanding.entry.weeklyViews
                        )} views`}
                  </span>
                  {liveStanding.overtakeTargetRank !== null && (
                    <>
                      <span className="text-zinc-600 hidden sm:inline">&middot;</span>
                      <span className="font-mono-num text-[11px] text-zinc-400 whitespace-nowrap">
                        {league === 'referrers'
                          ? `+${formatInt(liveStanding.referralsToOvertake)} referral${
                              liveStanding.referralsToOvertake === 1 ? '' : 's'
                            } to reach #${liveStanding.overtakeTargetRank}`
                          : liveStanding.viewsToOvertake > 0
                          ? `+${formatInt(liveStanding.viewsToOvertake)} views to reach #${
                              liveStanding.overtakeTargetRank
                            }`
                          : `+${formatUsd(
                              liveStanding.earningsToOvertake
                            )} to reach #${liveStanding.overtakeTargetRank}`}
                      </span>
                    </>
                  )}
                </div>

                <div className="h-1 w-full rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-400 transition-all duration-300"
                    style={{ width: `${liveStanding.progressPercent}%` }}
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setFlexCardOpen(true)}
                  className="h-8 px-3 rounded-lg bg-[#18181B] border border-emerald-500/30 hover:border-emerald-400/60 text-emerald-300 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                >
                  <Award className="h-3.5 w-3.5 text-emerald-400" strokeWidth={1.75} />
                  <span>Share Flex Card</span>
                </button>
                <button
                  type="button"
                  onClick={handleJumpToLogClip}
                  className="h-8 px-3 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium inline-flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                  <span>Log Clip</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3 text-xs text-zinc-400">
              <span>
                Sign in and log clips in My Clips to track your live rank.
              </span>
              <button
                type="button"
                onClick={onClose}
                className="h-8 px-3 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-medium cursor-pointer shrink-0"
              >
                Close
              </button>
            </div>
          )}
        </div>
      </div>

      {user && liveStanding && (
        <div onClick={(e) => e.stopPropagation()}>
          <FlexCardModal
            isOpen={flexCardOpen}
            onClose={() => setFlexCardOpen(false)}
            handle={userRawHandle}
            initialShowPublicHandle={showOnLeaderboard}
            clipperDna={user.clipperDna}
            verifiedEarningsUsd={liveStanding.entry.estimatedEarnings}
            totalViews={liveStanding.entry.totalViews}
            clipCount={liveStanding.entry.clipsCount}
            weeklyRank={liveStanding.rank}
            streakDays={user.streakDays ?? 0}
            referralCode={user.referralCode}
          />
        </div>
      )}
    </div>
  );
};
