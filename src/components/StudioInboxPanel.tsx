import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CheckCheck,
  Flame,
  Gift,
  Inbox,
  Maximize2,
  Megaphone,
  Radar,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  Campaign,
  GlobalAnnouncement,
  PublicMaintenanceStatus,
  PublicUser,
  UserNotification,
} from '../../shared/types';
import { normalizeCampaignSlug } from '../../shared/engine';
import type { SidebarTabId } from './WorkspaceSidebar';
import { playSliceTick } from '../utils/soundFx';

type InboxFilter = 'all' | 'unread' | 'pool_alerts';

interface InboxThreadItem {
  id: string;
  source: 'server' | 'studio';
  serverNotificationId?: string;
  category: string;
  isPoolAlert: boolean;
  tone: 'emerald' | 'amber' | 'rose' | 'indigo';
  title: string;
  preview: string;
  body: string;
  createdAt: string;
  read: boolean;
  campaignUrl?: string;
  actionLabel: string;
  onAction: () => void;
}

export interface StudioInboxPanelProps {
  user: PublicUser;
  campaigns: Campaign[];
  notifications: UserNotification[];
  unreadNotifCount: number;
  announcement?: GlobalAnnouncement | null;
  maintenanceStatus?: PublicMaintenanceStatus | null;
  variant?: 'drawer' | 'full';
  onMarkNotificationsRead: (notificationId?: string) => void;
  onAnalyzeCampaignUrl: (campaignUrl: string) => void;
  onNavigateTab: (tabId: SidebarTabId) => void;
  onExpandFullView?: () => void;
  onCloseDrawer?: () => void;
}

function getLocalReadStorageKey(userId: string): string {
  return `clipfy_studio_inbox_read_${userId}`;
}

export function StudioInboxPanel({
  user,
  campaigns,
  notifications,
  announcement,
  maintenanceStatus,
  variant = 'drawer',
  onMarkNotificationsRead,
  onAnalyzeCampaignUrl,
  onNavigateTab,
  onExpandFullView,
  onCloseDrawer,
}: StudioInboxPanelProps) {
  const [filter, setFilter] = useState<InboxFilter>('all');
  const [localReadIds, setLocalReadIds] = useState<string[]>(() => {
    try {
      if (typeof window === 'undefined') return [];
      const raw = window.localStorage.getItem(getLocalReadStorageKey(user.id));
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(parsed)
        ? parsed.filter((v): v is string => typeof v === 'string')
        : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(getLocalReadStorageKey(user.id));
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      setLocalReadIds(
        Array.isArray(parsed)
          ? parsed.filter((v): v is string => typeof v === 'string')
          : []
      );
    } catch {
      setLocalReadIds([]);
    }
  }, [user.id]);

  function markLocalRead(ids: string[]) {
    if (ids.length === 0) return;
    setLocalReadIds((prev) => {
      const next = Array.from(new Set([...prev, ...ids]));
      try {
        window.localStorage.setItem(
          getLocalReadStorageKey(user.id),
          JSON.stringify(next)
        );
      } catch {
        // Ignore storage error
      }
      return next;
    });
  }

  const allThreads = useMemo<InboxThreadItem[]>(() => {
    const localReadSet = new Set(localReadIds);
    const items: InboxThreadItem[] = [];

    for (const n of notifications) {
      const isPool = n.type === 'low_budget' || n.type === 'hot_campaign';
      const tone: InboxThreadItem['tone'] =
        n.type === 'low_budget'
          ? 'rose'
          : n.type === 'referral_reward'
          ? 'emerald'
          : n.type === 'hot_campaign'
          ? 'amber'
          : 'indigo';

      const categoryLabel =
        n.type === 'low_budget'
          ? 'Pool Drain Warning'
          : n.type === 'hot_campaign'
          ? 'Pool Alert'
          : n.type === 'referral_reward'
          ? 'Referral +15 Cr Bonus'
          : 'System Update';

      items.push({
        id: `srv_${n.id}`,
        source: 'server',
        serverNotificationId: n.id,
        category: categoryLabel,
        isPoolAlert: isPool,
        tone,
        title: n.title,
        preview: n.message,
        body: n.message,
        createdAt: n.createdAt,
        read: Boolean(n.read),
        campaignUrl: n.campaignUrl,
        actionLabel: n.campaignUrl
          ? 'Audit Pool Brief'
          : n.type === 'referral_reward'
          ? 'Open Referrals'
          : 'Open Settings',
        onAction: () => {
          playSliceTick();
          if (n.campaignUrl) {
            onAnalyzeCampaignUrl(n.campaignUrl);
          } else if (n.type === 'referral_reward') {
            onNavigateTab('referrals');
          } else {
            onNavigateTab('settings');
          }
          onCloseDrawer?.();
        },
      });
    }

    // 1. Pool Drain Warning (if an analyzed or watched campaign is < 30% remaining budget)
    const watchedSlugs = new Set(
      (user.watchedCampaignSlugs || []).map((s) => normalizeCampaignSlug(s))
    );
    const drainingPool = [...campaigns]
      .filter(
        (c) =>
          typeof c.budgetRemainingPercent === 'number' &&
          c.budgetRemainingPercent < 30
      )
      .sort((a, b) => {
        const aw = watchedSlugs.has(normalizeCampaignSlug(a.campaignSlug || a.crCampaignId))
          ? 0
          : 1;
        const bw = watchedSlugs.has(normalizeCampaignSlug(b.campaignSlug || b.crCampaignId))
          ? 0
          : 1;
        if (aw !== bw) return aw - bw;
        return (a.budgetRemainingPercent ?? 100) - (b.budgetRemainingPercent ?? 100);
      })[0];

    const hasServerPoolWarning = items.some((i) => i.isPoolAlert);
    if (drainingPool && !hasServerPoolWarning) {
      const id = `studio_pool_${drainingPool.id}`;
      const pct = drainingPool.budgetRemainingPercent ?? 0;
      const remUsd =
        typeof drainingPool.budgetRemaining === 'number'
          ? `$${Math.round(drainingPool.budgetRemaining).toLocaleString('en-US')}`
          : 'limited funds';
      items.push({
        id,
        source: 'studio',
        category: 'Pool Drain Warning',
        isPoolAlert: true,
        tone: pct < 20 ? 'rose' : 'amber',
        title: `Pool Drain Warning: ${drainingPool.title}`,
        preview: `${pct}% remaining (${remUsd} left). Submit compliant clips before pool closes.`,
        body: `${drainingPool.title} has ${pct}% of its campaign pool remaining (${remUsd} left). Review mandatory rules and submit clips early so views lock in before cap exhaustion.`,
        createdAt: drainingPool.updatedAt || new Date().toISOString(),
        read: localReadSet.has(id),
        campaignUrl: drainingPool.url,
        actionLabel: 'Audit Pool Now',
        onAction: () => {
          playSliceTick();
          onAnalyzeCampaignUrl(drainingPool.url);
          onCloseDrawer?.();
        },
      });
    } else if (!hasServerPoolWarning) {
      const id = 'studio_pool_radar_watch';
      items.push({
        id,
        source: 'studio',
        category: 'Pool Alerts',
        isPoolAlert: true,
        tone: 'amber',
        title: 'Pool Drain Alerts Active',
        preview:
          'Watch any campaign in Campaign Radar to trigger real-time alerts under 25% pool budget.',
        body:
          'Your Watchlist monitor tracks remaining pool liquidity across analyzed Content Rewards briefs. Star any high-CPM brief in Campaign Radar to receive instant alerts when pools drop below 25%.',
        createdAt: new Date(Date.now() - 25 * 60_000).toISOString(),
        read: localReadSet.has(id),
        actionLabel: 'Open Campaign Radar',
        onAction: () => {
          playSliceTick();
          onNavigateTab('radar');
          onCloseDrawer?.();
        },
      });
    }

    // 2. Referral +15 Cr Bonus
    const hasServerRef = items.some((i) => i.category === 'Referral +15 Cr Bonus');
    if (!hasServerRef) {
      const id = 'studio_referral_bonus';
      const refCount = Number(user.referredCount || 0);
      const refCode = user.referralCode || 'CLIP-PROMO';
      items.push({
        id,
        source: 'studio',
        category: 'Growth & Rewards',
        isPoolAlert: false,
        tone: 'emerald',
        title: 'Referral +15 Cr Bonus',
        preview:
          refCount >= 3
            ? `${refCount} verified referrals unlocked — claim your 30 Days Free Pro + 500 Cr reward.`
            : `Share partner code ${refCode} for +15 Cr per invite (${refCount}/3 toward 30d Free Pro).`,
        body:
          refCount >= 3
            ? `You have ${refCount} verified clipper referrals on code ${refCode}. Open the Referrals view to claim your 30 Days Free Pro + 500 Cr bonus immediately.`
            : `Every verified clipper joining with your studio link (?ref=${refCode}) receives +15 starter Studio Credits and moves you toward 30 Days Free Pro + 500 Cr at 3 referrals (currently ${refCount}/3).`,
        createdAt: user.createdAt || new Date(Date.now() - 2 * 3600_000).toISOString(),
        read: localReadSet.has(id),
        actionLabel: 'Open Referrals',
        onAction: () => {
          playSliceTick();
          onNavigateTab('referrals');
          onCloseDrawer?.();
        },
      });
    }

    // 3. SLICE Calibration Ready
    {
      const id = 'studio_slice_calibrated';
      const pillars = user.clipperDna?.primaryPillars?.filter(Boolean) || [];
      const dnaNote =
        pillars.length > 0
          ? `Tuned for ${pillars.slice(0, 3).join(', ')}.`
          : 'Hook generation, Rejection Shield, and DNA Campaign Matching are online.';
      items.push({
        id,
        source: 'studio',
        category: 'SLICE Engine',
        isPoolAlert: false,
        tone: 'emerald',
        title: 'SLICE Calibration Ready',
        preview: dnaNote,
        body: `SLICE AI Hook Studio and Campaign DNA Scoring are calibrated for your studio profile. ${dnaNote} Launch AI Hook Studio to build 3-second retention openers matched to active campaigns.`,
        createdAt:
          user.clipperDna?.updatedAt ||
          user.createdAt ||
          new Date(Date.now() - 5 * 3600_000).toISOString(),
        read: localReadSet.has(id),
        actionLabel: 'Open AI Hook Studio',
        onAction: () => {
          playSliceTick();
          onNavigateTab('studio');
          onCloseDrawer?.();
        },
      });
    }

    // 4. System Update (Admin announcement / maintenance notice / studio release)
    {
      const id = `studio_system_${announcement?.updatedAt || maintenanceStatus?.updatedAt || 'v1'}`;
      const sysMessage =
        announcement?.message ||
        (maintenanceStatus?.mode === 'banner' ? maintenanceStatus.message : null) ||
        'Market Heatmap Treemap, Whop-style 10K-view payout estimates, and Rejection Shield rule extraction are live across your workspace.';
      items.push({
        id,
        source: 'studio',
        category: 'System Update',
        isPoolAlert: false,
        tone: 'indigo',
        title: announcement?.message ? 'Studio Announcement' : 'System Update',
        preview: sysMessage,
        body: sysMessage,
        createdAt:
          announcement?.updatedAt ||
          maintenanceStatus?.updatedAt ||
          new Date(Date.now() - 12 * 3600_000).toISOString(),
        read: localReadSet.has(id),
        actionLabel: 'Explore Campaign Radar',
        onAction: () => {
          playSliceTick();
          onNavigateTab('radar');
          onCloseDrawer?.();
        },
      });
    }

    return items.sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
    );
  }, [
    notifications,
    localReadIds,
    campaigns,
    user.watchedCampaignSlugs,
    user.referredCount,
    user.referralCode,
    user.createdAt,
    user.clipperDna,
    announcement,
    maintenanceStatus,
    onAnalyzeCampaignUrl,
    onNavigateTab,
    onCloseDrawer,
  ]);

  const filteredThreads = useMemo(() => {
    if (filter === 'unread') return allThreads.filter((t) => !t.read);
    if (filter === 'pool_alerts') return allThreads.filter((t) => t.isPoolAlert);
    return allThreads;
  }, [allThreads, filter]);

  const [selectedId, setSelectedId] = useState<string | null>(
    allThreads[0]?.id || null
  );

  const selectedThread = useMemo(() => {
    return (
      filteredThreads.find((t) => t.id === selectedId) ||
      filteredThreads[0] ||
      allThreads[0] ||
      null
    );
  }, [filteredThreads, allThreads, selectedId]);

  const totalUnreadCount = useMemo(
    () => allThreads.filter((t) => !t.read).length,
    [allThreads]
  );

  function handleSelectThread(item: InboxThreadItem) {
    playSliceTick();
    setSelectedId(item.id);
    if (!item.read) {
      if (item.source === 'server' && item.serverNotificationId) {
        onMarkNotificationsRead(item.serverNotificationId);
      } else {
        markLocalRead([item.id]);
      }
    }
  }

  function handleMarkAllRead() {
    playSliceTick();
    onMarkNotificationsRead();
    markLocalRead(
      allThreads.filter((t) => t.source === 'studio').map((t) => t.id)
    );
  }

  function renderThreadIcon(item: InboxThreadItem) {
    if (item.tone === 'rose') {
      return <AlertTriangle className="w-4 h-4 text-rose-400" strokeWidth={1.75} />;
    }
    if (item.tone === 'amber') {
      return <Flame className="w-4 h-4 text-amber-400" strokeWidth={1.75} />;
    }
    if (item.category.includes('Referral')) {
      return <Gift className="w-4 h-4 text-emerald-400" strokeWidth={1.75} />;
    }
    if (item.category.includes('SLICE')) {
      return <Sparkles className="w-4 h-4 text-emerald-400" strokeWidth={1.75} />;
    }
    if (item.isPoolAlert) {
      return <Radar className="w-4 h-4 text-amber-400" strokeWidth={1.75} />;
    }
    return <Megaphone className="w-4 h-4 text-indigo-400" strokeWidth={1.75} />;
  }

  const isDrawer = variant === 'drawer';

  return (
    <div
      className={
        isDrawer
          ? 'bg-[#111113] border border-zinc-800 rounded-xl shadow-2xl overflow-hidden flex flex-col'
          : 'animate-in fade-in slide-in-from-bottom-2 duration-300 bg-[#111113] border border-zinc-800 rounded-xl overflow-hidden flex flex-col'
      }
    >
      {/* Header Bar */}
      <div className="px-4 py-3 border-b border-zinc-800 bg-[#09090B] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <Inbox className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
          <h2 className="text-xs sm:text-sm font-semibold text-zinc-100 truncate">
            Studio Inbox
          </h2>
          <span className="font-mono-num text-[11px] text-zinc-400 shrink-0">
            {totalUnreadCount.toLocaleString('en-US')} unread
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {totalUnreadCount > 0 && (
            <button
              type="button"
              onClick={handleMarkAllRead}
              className="h-7 px-2.5 rounded-md bg-[#111113] border border-zinc-800 hover:border-zinc-700 text-[11px] font-medium text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
            >
              <CheckCheck className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>Mark all read</span>
            </button>
          )}
          {isDrawer && onExpandFullView && (
            <button
              type="button"
              onClick={() => {
                playSliceTick();
                onExpandFullView();
                onCloseDrawer?.();
              }}
              title="Open full Studio Inbox view"
              className="h-7 px-2.5 rounded-md bg-[#111113] border border-zinc-800 hover:border-zinc-700 text-[11px] font-medium text-zinc-300 hover:text-zinc-100 inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
            >
              <Maximize2 className="w-3 h-3" strokeWidth={1.75} />
              <span className="hidden sm:inline">Full Inbox</span>
            </button>
          )}
          {isDrawer && onCloseDrawer && (
            <button
              type="button"
              onClick={onCloseDrawer}
              aria-label="Close Studio Inbox"
              className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" strokeWidth={1.75} />
            </button>
          )}
        </div>
      </div>

      {/* Whop-Style 2-Pane Split Inbox */}
      <div
        className={`grid grid-cols-1 md:grid-cols-12 min-h-0 ${
          isDrawer ? 'md:h-[420px]' : 'md:min-h-[540px]'
        }`}
      >
        {/* Left Pane (md:col-span-5): Filter Pills + Scrollable Thread List */}
        <div className="md:col-span-5 border-b md:border-b-0 md:border-r border-zinc-800 flex flex-col min-h-0 bg-[#09090B]/50">
          <div className="p-3 border-b border-zinc-800/80 flex flex-wrap items-center gap-1.5 shrink-0">
            {(
              [
                { id: 'all', label: `All (${allThreads.length})` },
                { id: 'unread', label: `Unread (${totalUnreadCount})` },
                {
                  id: 'pool_alerts',
                  label: `Pool Alerts (${allThreads.filter((t) => t.isPoolAlert).length})`,
                },
              ] as const
            ).map((pill) => {
              const active = filter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => {
                    playSliceTick();
                    setFilter(pill.id);
                  }}
                  className={`h-7 px-2.5 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-zinc-100 text-zinc-950 border-zinc-100'
                      : 'bg-[#111113] border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          <div
            className={`flex-1 overflow-y-auto divide-y divide-zinc-800/70 ${
              isDrawer ? 'max-h-[220px] md:max-h-none' : ''
            }`}
          >
            {filteredThreads.length === 0 ? (
              <div className="p-6 text-center text-xs text-zinc-500">
                No messages match this inbox filter.
              </div>
            ) : (
              filteredThreads.map((item) => {
                const isSelected = selectedThread?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectThread(item)}
                    className={`w-full text-left p-3.5 space-y-1.5 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#18181B]'
                        : 'bg-transparent hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-zinc-400 truncate">
                        {item.category}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[10px] font-mono-num text-zinc-500">
                          {new Date(item.createdAt).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric',
                          })}
                        </span>
                        {!item.read && (
                          <span
                            aria-label="Unread alert"
                            className="w-2 h-2 rounded-full bg-emerald-400 shrink-0"
                          />
                        )}
                      </div>
                    </div>

                    <div
                      className={`text-xs font-semibold line-clamp-1 ${
                        item.read && !isSelected ? 'text-zinc-300' : 'text-zinc-100'
                      }`}
                    >
                      {item.title}
                    </div>
                    <p className="text-[11px] text-zinc-400 line-clamp-2 leading-relaxed">
                      {item.preview}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Pane (md:col-span-7): Selected Alert Detail View + 1-Click Action */}
        <div className="md:col-span-7 p-5 sm:p-6 flex flex-col justify-between gap-5 bg-[#111113] min-h-[210px]">
          {!selectedThread ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center space-y-2 py-8">
              <Bell className="w-5 h-5 text-zinc-600" strokeWidth={1.75} />
              <p className="text-xs font-medium text-zinc-400">
                Select a notification on the left to inspect details.
              </p>
            </div>
          ) : (
            <>
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-zinc-800/80">
                  <div className="inline-flex items-center gap-2">
                    <span className="w-8 h-8 rounded-lg bg-[#09090B] border border-zinc-800 flex items-center justify-center shrink-0">
                      {renderThreadIcon(selectedThread)}
                    </span>
                    <div>
                      <div className="text-[11px] font-medium text-zinc-400">
                        {selectedThread.category}
                      </div>
                      <div className="text-[11px] font-mono-num text-zinc-500">
                        {new Date(selectedThread.createdAt).toLocaleString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          hour: 'numeric',
                          minute: '2-digit',
                        })}
                      </div>
                    </div>
                  </div>

                  <span
                    className={`text-[11px] font-medium ${
                      selectedThread.read ? 'text-zinc-500' : 'text-emerald-400'
                    }`}
                  >
                    {selectedThread.read ? 'Read' : 'Unread'}
                  </span>
                </div>

                <div className="space-y-2.5">
                  <h3 className="text-base font-semibold text-zinc-100 leading-snug">
                    {selectedThread.title}
                  </h3>
                  <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
                    {selectedThread.body}
                  </p>
                </div>
              </div>

              <div className="pt-4 border-t border-zinc-800/80 flex flex-wrap items-center justify-between gap-3">
                <span className="text-[11px] text-zinc-500">
                  Direct Studio Action
                </span>
                <button
                  type="button"
                  onClick={selectedThread.onAction}
                  className="h-9 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                >
                  <span>{selectedThread.actionLabel}</span>
                  <ArrowRight className="w-3.5 h-3.5" strokeWidth={2} />
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
