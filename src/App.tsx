import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bell,
  CheckCheck,
  ChevronDown,
  Cookie,
  Crown,
  FileText,
  Flame,
  FolderKanban,
  Gift,
  Home,
  Link2,
  Loader2,
  LogOut,
  Megaphone,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Sparkles,
  Trophy,
  User,
  Wand2,
  X,
} from 'lucide-react';
import type {
  Campaign,
  CandidateVideo,
  FeaturedCampaignItem,
  GlobalAnnouncement,
  PublicUser,
  UserNotification,
} from '../shared/types';
import { normalizeCampaignSlug } from '../shared/engine';
import { api, getAuthToken, setAuthToken } from './lib/api';
import { AdminAccessModal } from './components/AdminAccessModal';
import { AdminPanelModal } from './components/AdminPanelModal';
import { AuthScreen } from './components/AuthScreen';
import { CampaignRulesPanel } from './components/CampaignRulesPanel';
import { ErrorBoundary } from './components/ErrorBoundary';
import { HookCapCutStudioTab } from './components/HookCapCutStudioTab';
import { LandingPage } from './components/LandingPage';
import { MyClipsAndSavedTab } from './components/MyClipsAndSavedTab';
import { OfflineIndicator } from './components/PWAInstallButton';
import { RejectionShieldTab } from './components/RejectionShieldTab';
import { SettingsModal } from './components/SettingsModal';
import { Top5VideosPanel } from './components/Top5VideosPanel';
import { ClipfyLogo } from './components/ui/ClipfyLogo';
import { PricingModal } from './components/PricingModal';
import { CheckoutModal } from './components/CheckoutModal';
import { ReferralModal } from './components/ReferralModal';
import { LeaderboardModal } from './components/LeaderboardModal';
import { AccountModal } from './components/AccountModal';
import { CommandPalette } from './components/CommandPalette';
import { CookieConsent } from './components/CookieConsent';
import { SupportWidget } from './components/SupportWidget';
import { ToastProvider, useToast } from './components/ui/ToastStack';

type WorkspaceTab = 'brief' | 'studio' | 'shield' | 'my_clips';

const WORKSPACE_TABS: {
  id: WorkspaceTab;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}[] = [
  { id: 'brief', label: 'Brief & Top 5', icon: FileText },
  { id: 'studio', label: 'AI Hook Studio', icon: Wand2 },
  { id: 'shield', label: 'Rejection Shield', icon: ShieldCheck },
  { id: 'my_clips', label: 'My Clips', icon: FolderKanban },
];

const DISMISSED_BANNER_KEY = 'clipfy_dismissed_announcement_at';

function ClipfyWorkspace() {
  const { pushToast } = useToast();
  const [user, setUser] = useState<PublicUser | null>(null);
  const [booting, setBooting] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [activeCampaignId, setActiveCampaignId] = useState<string | null>(null);
  const [campaignUrl, setCampaignUrl] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('brief');
  const [studioFocusVideoUrl, setStudioFocusVideoUrl] = useState<string | null>(
    null
  );

  const [featuredCampaigns, setFeaturedCampaigns] = useState<
    FeaturedCampaignItem[]
  >([]);
  const [announcement, setAnnouncement] = useState<GlobalAnnouncement | null>(
    null
  );
  const [dismissedAnnouncementAt, setDismissedAnnouncementAt] = useState<
    string | null
  >(() => {
    try {
      return typeof window !== 'undefined'
        ? window.sessionStorage.getItem(DISMISSED_BANNER_KEY)
        : null;
    } catch {
      return null;
    }
  });

  const [cookieModalOpen, setCookieModalOpen] = useState(false);
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [adminAccessOpen, setAdminAccessOpen] = useState(false);
  const [pricingModalOpen, setPricingModalOpen] = useState(false);
  const [checkoutModalOpen, setCheckoutModalOpen] = useState(false);
  const [referralModalOpen, setReferralModalOpen] = useState(false);
  const [leaderboardModalOpen, setLeaderboardModalOpen] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [checkoutCycle, setCheckoutCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [checkoutPlan, setCheckoutPlan] = useState<'pro' | 'agency'>('pro');

  const [notifications, setNotifications] = useState<UserNotification[]>([]);
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);
  const [notifPopoverOpen, setNotifPopoverOpen] = useState(false);
  const [watchingBusy, setWatchingBusy] = useState(false);

  const [hasActiveSession, setHasActiveSession] = useState<boolean>(false);

  const [viewingLanding, setViewingLanding] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register'>(
    'login'
  );
  const [pendingHeroUrl, setPendingHeroUrl] = useState<string | null>(null);

  const loadWorkspaceData = useCallback(async () => {
    try {
      const [campRes, sessionRes, metaRes, notifRes] = await Promise.all([
        api.listCampaigns(),
        api.getCrSessionStatus().catch(() => null),
        api.getWorkspaceMeta().catch(() => null),
        api.getNotifications().catch(() => null),
      ]);
      const nextCampaigns = Array.isArray(campRes?.campaigns)
        ? campRes.campaigns
        : [];
      setCampaigns(nextCampaigns);
      setActiveCampaignId((prev) => {
        if (prev && nextCampaigns.some((c) => c?.id === prev)) return prev;
        return nextCampaigns[0]?.id || null;
      });
      if (sessionRes) {
        setHasActiveSession(Boolean(sessionRes.hasActiveSession));
      }
      if (metaRes) {
        setFeaturedCampaigns(
          Array.isArray(metaRes.featuredCampaigns)
            ? metaRes.featuredCampaigns
            : []
        );
        setAnnouncement(metaRes.announcement ?? null);
      }
      if (notifRes) {
        setNotifications(
          Array.isArray(notifRes.notifications) ? notifRes.notifications : []
        );
        setUnreadNotifCount(Number(notifRes.unreadCount || 0));
      }
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : 'Failed to load saved campaigns.'
      );
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    const params = new URLSearchParams(window.location.search);
    const autostart = params.get('autostart') === '1';

    async function bootstrapSession() {
      const existingToken = getAuthToken();
      if (existingToken) {
        try {
          const res = await api.me();
          if (!cancelled && res?.user?.id) {
            setUser(res.user);
            setAuthError(null);

            if (params.get('checkout') === 'success') {
              try {
                const verified = await api.verifyBillingSession(
                  params.get('session_id') || undefined
                );
                if (!cancelled && verified?.user) {
                  setUser(verified.user);
                  pushToast({
                    kind: 'success',
                    title: 'Pro Access Unlocked',
                    detail: 'Your payment was confirmed and Pro access is active.',
                  });
                }
              } catch {
                // Ignore if already verified
              }
            }

            setBooting(false);
            return;
          }
        } catch {
          if (!cancelled) {
            setAuthToken(null);
            setUser(null);
          }
        }
      }

      if (!getAuthToken() && autostart) {
        try {
          const status = await api.bootstrapStatus();
          if (!status?.hasUsers) {
            const demo = await api.demoAdminLogin();
            if (demo?.token && demo?.user?.id && !cancelled) {
              setAuthToken(demo.token);
              setUser(demo.user);
              setAuthError(null);
            }
          }
        } catch {
          // Ignore autostart failure if already claimed
        }
      }
      if (!cancelled) setBooting(false);
    }

    void bootstrapSession();

    return () => {
      cancelled = true;
    };
  }, []);

  const userId = user?.id ?? null;

  useEffect(() => {
    if (userId) {
      void loadWorkspaceData();
    }
  }, [userId, loadWorkspaceData]);

  useEffect(() => {
    if (!userId) return;
    const interval = window.setInterval(() => {
      api
        .getNotifications()
        .then((res) => {
          if (Array.isArray(res?.notifications)) {
            setNotifications(res.notifications);
            setUnreadNotifCount(Number(res.unreadCount || 0));
          }
        })
        .catch(() => {});
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [userId]);

  const activeCampaign =
    campaigns.find((c) => c?.id && c.id === activeCampaignId) || null;

  useEffect(() => {
    if (activeCampaign?.url && !campaignUrl && !pendingHeroUrl && !analyzing) {
      setCampaignUrl(activeCampaign.url);
    }
  }, [activeCampaign?.url, campaignUrl, pendingHeroUrl, analyzing]);

  const analyzeCampaignUrl = useCallback(
    async (rawUrl: string) => {
      const targetUrl = rawUrl.trim();
      if (!targetUrl) return;
      setWorkspaceError(null);
      setActiveTab('brief');
      setAnalyzing(true);
      try {
        const res = await api.analyzeCampaign(targetUrl, false);
        if (res?.campaign?.id) {
          setCampaigns((prev) => {
            const exists = prev.some((c) => c.id === res.campaign.id);
            return exists
              ? prev.map((c) => (c.id === res.campaign.id ? res.campaign : c))
              : [res.campaign, ...prev];
          });
          setActiveCampaignId(res.campaign.id);
          setCampaignUrl(res.campaign.url);
          setStudioFocusVideoUrl(null);
          pushToast({
            kind: 'success',
            title: 'Campaign Brief Ready',
            detail: `Found Top ${Math.min(5, (res.campaign.topVideos || res.campaign.videos || []).length)} matching videos.`,
          });
        }
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to analyze campaign URL.';
        setWorkspaceError(message);
      } finally {
        setAnalyzing(false);
      }
    },
    [pushToast]
  );

  useEffect(() => {
    if (!user?.id || !pendingHeroUrl) return;
    const urlToAnalyze = pendingHeroUrl;
    setPendingHeroUrl(null);
    setViewingLanding(false);
    setAuthModalOpen(false);
    setCampaignUrl(urlToAnalyze);
    void analyzeCampaignUrl(urlToAnalyze);
  }, [user?.id, pendingHeroUrl, analyzeCampaignUrl]);

  useEffect(() => {
    if (authError && !user?.id) {
      setAuthModalOpen(true);
    }
  }, [authError, user?.id]);

  async function handleAnalyzeSubmit(e: React.FormEvent) {
    e.preventDefault();
    await analyzeCampaignUrl(campaignUrl);
  }

  async function handleForceRefresh() {
    if (!activeCampaign?.id) return;
    setWorkspaceError(null);
    setRefreshing(true);
    try {
      const res = await api.rerunCampaign(activeCampaign.id);
      if (res?.campaign?.id) {
        setCampaigns((prev) =>
          prev.map((c) => (c.id === res.campaign.id ? res.campaign : c))
        );
        pushToast({
          kind: 'success',
          title: 'Campaign Refreshed',
          detail: 'Re-extracted rules and updated Top 5 videos.',
        });
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to refresh campaign.';
      setWorkspaceError(message);
    } finally {
      setRefreshing(false);
    }
  }

  function handleAnalyzeHookFromVideo(video: CandidateVideo) {
    setStudioFocusVideoUrl(video.videoUrl);
    setActiveTab('studio');
  }

  function handleDismissAnnouncement() {
    if (!announcement?.updatedAt) return;
    setDismissedAnnouncementAt(announcement.updatedAt);
    try {
      window.sessionStorage.setItem(
        DISMISSED_BANNER_KEY,
        announcement.updatedAt
      );
    } catch {
      // Ignore storage failure
    }
  }

  async function handleToggleWatchActive() {
    if (!activeCampaign?.id) return;
    setWatchingBusy(true);
    try {
      const res = await api.toggleWatchCampaign(activeCampaign.id);
      if (res?.user?.id) {
        setUser(res.user);
      }
      const notifRes = await api.getNotifications().catch(() => null);
      if (notifRes) {
        setNotifications(notifRes.notifications || []);
        setUnreadNotifCount(Number(notifRes.unreadCount || 0));
      }
      pushToast({
        kind: res.watched ? 'success' : 'info',
        title: res.watched ? 'Campaign Added to Watchlist' : 'Removed From Watchlist',
        detail: res.watched
          ? "We'll alert you if remaining budget drops below 25%."
          : `Stopped watching ${activeCampaign.title}.`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Watch Toggle Failed',
        detail: err instanceof Error ? err.message : 'Unable to update watchlist.',
      });
    } finally {
      setWatchingBusy(false);
    }
  }

  async function handleMarkNotificationsRead(notificationId?: string) {
    try {
      const res = await api.markNotificationsRead(
        notificationId ? { notificationId } : { markAll: true }
      );
      setNotifications(res.notifications || []);
      setUnreadNotifCount(Number(res.unreadCount || 0));
    } catch {
      // Ignore notification mark error
    }
  }

  function handleSignOut() {
    setAuthToken(null);
    setAuthError(null);
    setUser(null);
    setCampaigns([]);
    setActiveCampaignId(null);
    setCampaignUrl('');
    setPendingHeroUrl(null);
    setViewingLanding(false);
    setWorkspaceError(null);
    setActiveTab('brief');
    setStudioFocusVideoUrl(null);
    setNotifications([]);
    setUnreadNotifCount(0);
    setNotifPopoverOpen(false);
  }

  if (booting) {
    return (
      <div className="min-h-screen bg-[#09090B] text-zinc-100 flex items-center justify-center gap-3 text-xs font-medium">
        <Loader2 className="w-4 h-4 animate-spin text-zinc-400" strokeWidth={1.75} />
        <span className="text-zinc-400">Loading Clipfy Studio...</span>
      </div>
    );
  }

  if (!user?.id || viewingLanding) {
    return (
      <>
        <OfflineIndicator />
        <LandingPage
          user={user}
          initialHeroUrl={pendingHeroUrl || campaignUrl}
          onOpenAuth={(mode, pendingUrl) => {
            if (pendingUrl) {
              setPendingHeroUrl(pendingUrl);
              setCampaignUrl(pendingUrl);
            }
            setAuthModalMode(mode);
            setAuthModalOpen(true);
          }}
          onAnalyzeFromHero={(url) => {
            setViewingLanding(false);
            setCampaignUrl(url);
            void analyzeCampaignUrl(url);
          }}
          onEnterWorkspace={() => setViewingLanding(false)}
          onSignOut={() => void handleSignOut()}
          onUserProUpgraded={(u) => {
            if (u?.id) setUser(u);
          }}
        />

        {authModalOpen && !user?.id && (
          <AuthScreen
            isModal
            initialMode={authModalMode}
            initialError={authError}
            pendingCampaignUrl={pendingHeroUrl}
            onClose={() => setAuthModalOpen(false)}
            onAuthenticated={(u) => {
              if (u?.id) {
                setAuthError(null);
                setAuthModalOpen(false);
                setViewingLanding(false);
                setUser(u);
              }
            }}
          />
        )}
      </>
    );
  }

  const isCookieGateError = Boolean(
    workspaceError &&
      /cookie|expired|gated|session|join|auth/i.test(workspaceError)
  );

  const showAnnouncementBanner = Boolean(
    announcement?.message &&
      announcement.updatedAt !== dismissedAnnouncementAt
  );

  const isAgencyOwner = user.ownPlanTier === 'agency' || user.planTier === 'agency';
  const isPro = user.planTier === 'pro' || isAgencyOwner;
  const activeCampaignSlug = activeCampaign
    ? normalizeCampaignSlug(activeCampaign.campaignSlug || activeCampaign.crCampaignId)
    : '';
  const isActiveCampaignWatched = Boolean(
    activeCampaignSlug &&
      (user.watchedCampaignSlugs || []).includes(activeCampaignSlug)
  );

  const activeTopCount = activeCampaign
    ? (activeCampaign.topVideos || activeCampaign.videos || []).filter(
        (v) => v.verificationTier !== 'rejected'
      ).length
    : 0;

  return (
    <div className="relative min-h-screen bg-[#09090B] text-zinc-100 flex flex-col overflow-x-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[420px] studio-spotlight"
      />
      <OfflineIndicator />

      {/* Understated Founder's Release Strip for Free users */}
      {!isPro && (
        <div className="relative bg-[#111113] border-b border-zinc-800/80 px-4 py-2 text-xs text-zinc-300 flex flex-wrap items-center justify-center gap-3 z-30">
          <div className="inline-flex items-center gap-2">
            <Sparkles className="w-3.5 h-3.5 text-indigo-400 shrink-0" strokeWidth={1.75} />
            <span>
              <span className="font-medium text-zinc-100">Founder&apos;s Offer</span>
              <span className="text-zinc-600 mx-1.5">/</span>
              Unlock Clipfy Pro at $9/mo (50% off) for unlimited brief audits and AI Hook Studios.
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setCheckoutPlan('pro');
              setCheckoutCycle('monthly');
              setCheckoutModalOpen(true);
            }}
            className="inline-flex items-center gap-1 text-xs font-medium text-zinc-100 hover:text-white underline underline-offset-4 decoration-zinc-600 hover:decoration-zinc-300 cursor-pointer whitespace-nowrap"
          >
            <span>Claim 50% Off</span>
            <ArrowRight className="w-3 h-3" strokeWidth={1.75} />
          </button>
        </div>
      )}

      {/* Slim 56px Studio Top Bar */}
      <header className="relative h-14 border-b border-zinc-800/80 bg-[#09090B]/90 backdrop-blur-md sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-full flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setViewingLanding(true)}
              title="Back to Home"
              className="flex items-center shrink-0 hover:opacity-90 transition-opacity cursor-pointer"
            >
              <ClipfyLogo size="sm" />
            </button>

            <button
              type="button"
              onClick={() => setViewingLanding(true)}
              className="hidden md:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Home className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>Home</span>
            </button>

            {campaigns.length > 0 && (
              <div className="relative flex items-center min-w-0">
                <select
                  value={activeCampaignId || ''}
                  onChange={(e) => {
                    const next = campaigns.find((c) => c.id === e.target.value);
                    setActiveCampaignId(e.target.value);
                    if (next?.url) setCampaignUrl(next.url);
                    setWorkspaceError(null);
                  }}
                  aria-label="Recent Campaigns"
                  className="appearance-none h-8 bg-[#111113] hover:bg-[#18181B] border border-zinc-800 hover:border-zinc-700 rounded-lg pl-3 pr-7 text-xs font-medium text-zinc-200 truncate max-w-[140px] sm:max-w-xs cursor-pointer focus:outline-none focus:border-zinc-600 transition-colors"
                >
                  {campaigns.map((c) => (
                    <option
                      key={c.id}
                      value={c.id}
                      className="bg-[#111113] text-zinc-100"
                    >
                      {c.isPinned ? `[Pinned] ${c.title}` : c.title}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-zinc-400 pointer-events-none absolute right-2 top-1/2 -translate-y-1/2" strokeWidth={1.75} />
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              className="h-8 px-2.5 rounded-lg bg-[#111113] border border-zinc-800 hover:border-zinc-600 text-xs font-medium text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              title="Open Command Palette (⌘K)"
            >
              <Search className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span className="hidden sm:inline">Search ⌘K</span>
            </button>

            <button
              type="button"
              onClick={() => setLeaderboardModalOpen(true)}
              className="h-8 px-2.5 rounded-lg bg-[#111113] border border-zinc-800 hover:border-zinc-700 hover:bg-[#18181B] text-xs font-medium text-zinc-300 hover:text-zinc-100 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Trophy className="w-3.5 h-3.5 text-amber-400" strokeWidth={1.75} />
              <span className="hidden lg:inline">Leaderboard</span>
            </button>

            <button
              type="button"
              onClick={() => setReferralModalOpen(true)}
              className="h-8 px-2.5 rounded-lg bg-[#111113] border border-zinc-800 hover:border-zinc-700 hover:bg-[#18181B] text-xs font-medium text-zinc-300 hover:text-zinc-100 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Gift className="w-3.5 h-3.5 text-indigo-400" strokeWidth={1.75} />
              <span className="hidden md:inline">Referrals</span>
            </button>

            {/* Notification Bell + Alert Feed */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifPopoverOpen((v) => !v)}
                aria-label="Campaign and budget alerts"
                title="Watchlist and Budget Alerts"
                className="relative h-8 px-2.5 rounded-lg bg-[#111113] hover:bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Bell
                  className={`w-4 h-4 ${
                    unreadNotifCount > 0 ? 'text-amber-400' : 'text-zinc-400'
                  }`}
                  strokeWidth={1.75}
                />
                {unreadNotifCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md bg-rose-500/20 border border-rose-500/30 text-rose-300 text-[10px] font-mono-num font-semibold leading-none">
                    {unreadNotifCount > 9 ? '9+' : unreadNotifCount}
                  </span>
                )}
              </button>

              {notifPopoverOpen && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute right-0 mt-2 w-80 sm:w-96 rounded-xl bg-[#111113] border border-white/[0.08] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_24px_64px_rgba(0,0,0,0.85)] z-50 overflow-hidden animate-studio-modal"
                >
                  <div className="px-4 py-2.5 border-b border-zinc-800/80 flex items-center justify-between gap-2 bg-[#09090B]">
                    <span className="text-xs font-medium text-zinc-200 flex items-center gap-1.5">
                      <Bell className="w-3.5 h-3.5 text-amber-400" strokeWidth={1.75} />
                      <span>Watchlist Alerts ({unreadNotifCount} unread)</span>
                    </span>
                    {unreadNotifCount > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleMarkNotificationsRead()}
                        className="text-[11px] font-medium text-indigo-400 hover:text-indigo-300 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCheck className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>Mark all read</span>
                      </button>
                    )}
                  </div>

                  <div className="max-h-80 overflow-y-auto divide-y divide-zinc-800/70">
                    {notifications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-zinc-500">
                        No alerts yet. Click <span className="font-medium text-zinc-300">Watch Campaign</span> on any brief to receive alerts when remaining budget drops below 25%.
                      </div>
                    ) : (
                      notifications.map((n) => (
                        <div
                          key={n.id}
                          onClick={() => {
                            if (!n.read) void handleMarkNotificationsRead(n.id);
                            if (n.campaignUrl) {
                              setNotifPopoverOpen(false);
                              setCampaignUrl(n.campaignUrl);
                              void analyzeCampaignUrl(n.campaignUrl);
                            }
                          }}
                          className={`p-3.5 space-y-1 text-xs cursor-pointer transition-colors ${
                            n.read
                              ? 'bg-transparent hover:bg-zinc-900/60 text-zinc-400'
                              : 'bg-indigo-500/10 hover:bg-indigo-500/15 text-zinc-100'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-zinc-100">{n.title}</span>
                            {!n.read && (
                              <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 shrink-0" />
                            )}
                          </div>
                          <p className="text-[11px] leading-relaxed text-zinc-400">
                            {n.message}
                          </p>
                          <div className="text-[10px] font-mono-num text-zinc-500">
                            {new Date(n.createdAt).toLocaleString()}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Live Plan Indicator */}
            {isPro ? (
              <button
                type="button"
                onClick={() => setAccountModalOpen(true)}
                title="Manage Plan"
                className="hidden sm:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-xs font-medium text-emerald-400 hover:bg-emerald-500/15 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Crown className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>
                  {isAgencyOwner
                    ? 'Agency (5 Seats)'
                    : user.agencyOwnerEmail
                    ? 'Team Pro'
                    : user.proTrialExpiresAt &&
                      Date.parse(user.proTrialExpiresAt) > Date.now() &&
                      (user.ownPlanTier || 'free') === 'free'
                    ? 'Pro Trial'
                    : 'Pro'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setPricingModalOpen(true)}
                className="h-8 px-2.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Crown className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>Upgrade</span>
              </button>
            )}

            {/* Account Button */}
            <button
              type="button"
              onClick={() => setAccountModalOpen(true)}
              title="My Account & Plan"
              className="h-8 px-2.5 rounded-lg bg-[#111113] hover:bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors max-w-[120px] sm:max-w-[160px] shrink-0"
            >
              <User className="w-3.5 h-3.5 text-zinc-400 shrink-0" strokeWidth={1.75} />
              <span className="truncate">{user.handle || user.name || 'Account'}</span>
            </button>

            {/* Admin Button */}
            {(user.is_admin || user.isModerator) && (
              <button
                type="button"
                onClick={() => setAdminModalOpen(true)}
                className="h-8 px-2.5 rounded-lg bg-indigo-500/10 border border-indigo-500/25 hover:bg-indigo-500/20 text-xs font-medium text-indigo-300 inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
              >
                <Shield className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span className="hidden sm:inline">Admin</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setCookieModalOpen(true)}
              title="Content Rewards Session Cookie"
              className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                hasActiveSession || user.personalCrStatus === 'connected'
                  ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400 hover:bg-emerald-500/15'
                  : 'bg-[#111113] border-zinc-800 hover:border-zinc-700 text-zinc-300 hover:bg-[#18181B]'
              }`}
            >
              <Cookie className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span className="hidden xl:inline">
                {hasActiveSession || user.personalCrStatus === 'connected'
                  ? 'Cookie Ready'
                  : 'Session Cookie'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleSignOut}
              aria-label="Sign out"
              title="Sign Out"
              className="h-8 px-2.5 rounded-lg bg-[#111113] hover:bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-400 hover:text-zinc-100 inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 space-y-5">
        {/* Global Announcement Banner (if set by Admin) */}
        {showAnnouncementBanner && announcement && (
          <div
            role="status"
            className="animate-studio-enter rounded-xl bg-[#111113] border border-indigo-500/30 px-4 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm text-zinc-200"
          >
            <div className="flex items-start sm:items-center gap-2.5 min-w-0">
              <Megaphone className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5 sm:mt-0" strokeWidth={1.75} />
              <p className="break-words">{announcement.message}</p>
            </div>
            <button
              type="button"
              onClick={handleDismissAnnouncement}
              aria-label="Dismiss announcement"
              className="p-1 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer shrink-0 transition-colors"
            >
              <X className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>
        )}

        {/* Featured Campaigns Strip */}
        {featuredCampaigns.length > 0 && (
          <section
            aria-label="Featured Campaigns"
            className="flex flex-wrap items-center gap-2"
          >
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 mr-1">
              <Flame className="w-3.5 h-3.5 text-amber-400" strokeWidth={1.75} />
              <span>Featured Briefs</span>
            </span>
            {featuredCampaigns.map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={analyzing}
                onClick={() => {
                  setCampaignUrl(item.url);
                  void analyzeCampaignUrl(item.url);
                }}
                className="h-8 px-3 rounded-lg bg-[#111113] hover:bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-xs inline-flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <span className="font-medium text-zinc-200">{item.title}</span>
                {item.cpmBadge && (
                  <span className="font-mono-num text-[11px] font-medium text-emerald-400">
                    {item.cpmBadge}
                  </span>
                )}
                {item.tag && (
                  <span className="px-1.5 py-0.5 rounded-md bg-zinc-800 text-[10px] font-medium text-zinc-300">
                    {item.tag}
                  </span>
                )}
              </button>
            ))}
          </section>
        )}

        {/* Command-Style Campaign URL Bar */}
        <section aria-label="Campaign URL Input" className="space-y-2.5">
          <form
            onSubmit={handleAnalyzeSubmit}
            className="flex flex-col sm:flex-row gap-2 bg-[#111113] border border-zinc-800 focus-within:border-zinc-600 rounded-xl p-1.5 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)] transition-colors"
          >
            <div className="relative flex-1">
              <Link2 className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.75} />
              <input
                type="url"
                required
                value={campaignUrl}
                onChange={(e) => setCampaignUrl(e.target.value)}
                placeholder="Paste https://contentrewards.com/c/campaigns/..."
                aria-label="Content Rewards campaign URL"
                className="w-full h-10 pl-10 pr-3.5 rounded-lg bg-transparent focus:outline-none text-sm text-zinc-100 placeholder:text-zinc-500"
              />
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="submit"
                disabled={analyzing || refreshing || !campaignUrl.trim()}
                className="flex-1 sm:flex-initial h-10 px-4 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white disabled:opacity-50 text-xs font-medium inline-flex items-center justify-center gap-1.5 shadow-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                {analyzing ? (
                  <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.75} />
                ) : (
                  <Search className="w-4 h-4" strokeWidth={1.75} />
                )}
                <span>{analyzing ? 'Analyzing...' : 'Analyze'}</span>
              </button>

              {activeCampaign && (
                <button
                  type="button"
                  onClick={handleForceRefresh}
                  disabled={analyzing || refreshing}
                  title="Bypass 6-hour cache and re-fetch rules and Top 5 videos"
                  className="h-10 px-3.5 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 hover:bg-zinc-800/80 disabled:opacity-50 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 text-zinc-400 ${
                      refreshing ? 'animate-spin' : ''
                    }`}
                    strokeWidth={1.75}
                  />
                  <span>Refresh</span>
                </button>
              )}
            </div>
          </form>

          {workspaceError && (
            <div
              role="alert"
              className="animate-shake p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 flex flex-wrap items-center justify-between gap-3 text-xs font-medium text-rose-300"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" strokeWidth={1.75} />
                <span>{workspaceError}</span>
              </div>
              {isCookieGateError && (
                <button
                  type="button"
                  onClick={() => setCookieModalOpen(true)}
                  className="h-8 px-3 rounded-lg bg-rose-500 hover:bg-rose-400 text-white text-xs font-medium cursor-pointer whitespace-nowrap transition-colors"
                >
                  Update Session Cookie
                </button>
              )}
            </div>
          )}
        </section>

        {/* Linear-Style Underline Tab Bar */}
        <nav
          aria-label="Workspace Tabs"
          role="tablist"
          className="flex items-center gap-6 border-b border-zinc-800/80 overflow-x-auto"
        >
          {WORKSPACE_TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            const Icon = tab.icon;
            const countBadge =
              tab.id === 'brief' && activeCampaign
                ? activeTopCount
                : tab.id === 'my_clips' && campaigns.length > 0
                ? campaigns.length
                : null;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`relative pb-3 pt-1 text-xs sm:text-sm font-medium inline-flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap shrink-0 border-b-2 -mb-px ${
                  isActive
                    ? 'border-zinc-100 text-zinc-100'
                    : 'border-transparent text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                <span>{tab.label}</span>
                {countBadge !== null && (
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono-num font-medium leading-none ${
                      isActive
                        ? 'bg-zinc-800 text-zinc-200'
                        : 'bg-zinc-900 text-zinc-500'
                    }`}
                  >
                    {countBadge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Loading State or Active Tab View */}
        {analyzing ? (
          <div className="animate-studio-enter rounded-xl studio-card p-12 text-center space-y-3">
            <div className="w-10 h-10 rounded-lg bg-[#18181B] border border-zinc-800 flex items-center justify-center mx-auto">
              <Loader2 className="w-5 h-5 animate-spin text-indigo-400" strokeWidth={1.75} />
            </div>
            <p className="text-sm font-semibold text-zinc-100">
              Auditing campaign rules &amp; ranking Top 5 matching clips...
            </p>
            <p className="text-xs text-zinc-400">
              Scanning TikTok, YouTube Shorts, and Instagram Reels posted after the campaign start date.
            </p>
          </div>
        ) : (
          <ErrorBoundary>
            <div key={activeTab} className="animate-studio-enter">
              {activeTab === 'brief' &&
                (!activeCampaign ? (
                  <div className="rounded-xl studio-card p-12 text-center space-y-3">
                    <div className="w-10 h-10 rounded-lg bg-[#18181B] border border-zinc-800 flex items-center justify-center mx-auto text-zinc-400">
                      <Link2 className="w-5 h-5" strokeWidth={1.75} />
                    </div>
                    <h1 className="text-base sm:text-lg font-semibold text-zinc-100 tracking-tight">
                      Paste a Content Rewards campaign URL
                    </h1>
                    <p className="text-xs sm:text-sm text-zinc-400 max-w-lg mx-auto leading-relaxed">
                      Enter any campaign link above or select a featured brief to extract its rules, source footage links, payout estimator, and Top 5 highest-viewed matching clips.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-6">
                    <CampaignRulesPanel
                      campaign={activeCampaign}
                      onOpenCookieSettings={() => setCookieModalOpen(true)}
                      isWatched={isActiveCampaignWatched}
                      onToggleWatch={() => void handleToggleWatchActive()}
                      watchingBusy={watchingBusy}
                      isPro={isPro}
                      onOpenUpgrade={() => setPricingModalOpen(true)}
                    />
                    <Top5VideosPanel
                      campaign={activeCampaign}
                      onAnalyzeHook={handleAnalyzeHookFromVideo}
                    />
                  </div>
                ))}

              {activeTab === 'studio' && (
                <HookCapCutStudioTab
                  campaign={activeCampaign}
                  initialFocusVideoUrl={studioFocusVideoUrl}
                  isPro={isPro}
                  onOpenUpgrade={() => setPricingModalOpen(true)}
                />
              )}

              {activeTab === 'shield' && (
                <RejectionShieldTab
                  campaign={activeCampaign}
                  isPro={isPro}
                  onOpenUpgrade={() => setPricingModalOpen(true)}
                />
              )}

              {activeTab === 'my_clips' && (
                <MyClipsAndSavedTab
                  campaigns={campaigns}
                  activeCampaign={activeCampaign}
                  onSelectCampaign={(selected) => {
                    setActiveCampaignId(selected.id);
                    setCampaignUrl(selected.url);
                    setActiveTab('brief');
                  }}
                  onCampaignsChanged={(updatedList) => {
                    setCampaigns(updatedList);
                    if (
                      activeCampaignId &&
                      !updatedList.some((c) => c.id === activeCampaignId)
                    ) {
                      setActiveCampaignId(updatedList[0]?.id || null);
                    }
                  }}
                />
              )}
            </div>
          </ErrorBoundary>
        )}
      </main>

      <SettingsModal
        open={cookieModalOpen}
        user={user}
        onClose={() => setCookieModalOpen(false)}
        onUserUpdated={(u) => {
          if (u?.id) setUser(u);
        }}
        onSessionStatusChanged={(status) => {
          setHasActiveSession(Boolean(status?.hasActiveSession));
        }}
      />

      <AdminAccessModal
        open={adminAccessOpen}
        onClose={() => setAdminAccessOpen(false)}
        onAuthenticatedAdmin={(adminUser) => {
          setUser(adminUser);
          setAdminAccessOpen(false);
          setAdminModalOpen(true);
        }}
      />

      <PricingModal
        open={pricingModalOpen}
        onClose={() => setPricingModalOpen(false)}
        onSelectPlan={(cycle, plan = 'pro') => {
          setPricingModalOpen(false);
          setCheckoutPlan(plan);
          setCheckoutCycle(cycle);
          setCheckoutModalOpen(true);
        }}
      />

      <CheckoutModal
        open={checkoutModalOpen}
        onClose={() => setCheckoutModalOpen(false)}
        onUserProUpgraded={(u) => {
          if (u?.id) setUser(u);
          setCheckoutModalOpen(false);
        }}
        initialBillingCycle={checkoutCycle}
        initialPlan={checkoutPlan}
        user={user}
      />

      {(user.is_admin || user.isModerator) && (
        <AdminPanelModal
          open={adminModalOpen}
          currentUser={user}
          onClose={() => setAdminModalOpen(false)}
          onCurrentUserUpdated={(updated) => {
            if (updated?.id) setUser(updated);
          }}
          onCampaignsMutated={() => {
            void loadWorkspaceData();
          }}
        />
      )}

      {user && (
        <ReferralModal
          user={user}
          isOpen={referralModalOpen}
          onClose={() => setReferralModalOpen(false)}
        />
      )}

      <LeaderboardModal
        user={user}
        isOpen={leaderboardModalOpen}
        onClose={() => setLeaderboardModalOpen(false)}
        onUserUpdated={(u) => {
          if (u?.id) setUser(u);
        }}
      />

      {user && (
        <AccountModal
          open={accountModalOpen}
          user={user}
          onClose={() => setAccountModalOpen(false)}
          onUserUpdated={(u) => {
            if (u?.id) setUser(u);
          }}
          onOpenUpgrade={() => setPricingModalOpen(true)}
          onOpenReferral={() => setReferralModalOpen(true)}
        />
      )}

      <div
        id="studio-command-palette-trigger"
        className="hidden"
        onClick={() => setCommandPaletteOpen(true)}
      />
      <CommandPalette
        isOpen={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        onNavigateTab={(tabId) => {
          setViewingLanding(false);
          if (tabId === 'brief') setActiveTab('brief');
          else if (tabId === 'hook' || tabId === 'studio') setActiveTab('studio');
          else if (tabId === 'shield') setActiveTab('shield');
          else if (tabId === 'clips') setActiveTab('my_clips');
        }}
        onOpenUpgrade={() => setPricingModalOpen(true)}
        onOpenReferral={() => setReferralModalOpen(true)}
        onOpenAccount={() => setAccountModalOpen(true)}
        onOpenSupport={() => {}}
      />
      <CookieConsent />
      <SupportWidget user={user} />
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <ClipfyWorkspace />
    </ToastProvider>
  );
}
