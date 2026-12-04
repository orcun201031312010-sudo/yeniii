import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  Cookie,
  Crown,
  Gift,
  Home,
  Link2,
  Loader2,
  LogOut,
  Megaphone,
  RefreshCw,
  Search,
  Shield,
  Trophy,
  User,
  X,
  Zap,
} from 'lucide-react';
import type {
  Campaign,
  CandidateVideo,
  FeaturedCampaignItem,
  GlobalAnnouncement,
  PublicUser,
} from '../shared/types';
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
import { ToastProvider, useToast } from './components/ui/ToastStack';

type WorkspaceTab = 'brief' | 'studio' | 'shield' | 'my_clips';

const WORKSPACE_TABS: {
  id: WorkspaceTab;
  label: string;
  activeClass: string;
}[] = [
  {
    id: 'brief',
    label: '📋 Brief & Top 5',
    activeClass:
      'bg-[#22D3EE] text-[#0B1020] border-[#22D3EE] border-b-4 border-b-[#0891B2] shadow-[0_8px_20px_rgba(34,211,238,0.22)]',
  },
  {
    id: 'studio',
    label: '🪄 AI Hook Studio',
    activeClass:
      'bg-[#A78BFA] text-[#0B1020] border-[#A78BFA] border-b-4 border-b-[#7C3AED] shadow-[0_8px_20px_rgba(167,139,250,0.22)]',
  },
  {
    id: 'shield',
    label: '🛡️ Rejection Shield',
    activeClass:
      'bg-[#34D399] text-[#0B1020] border-[#34D399] border-b-4 border-b-[#059669] shadow-[0_8px_20px_rgba(52,211,153,0.22)]',
  },
  {
    id: 'my_clips',
    label: '💸 My Clips',
    activeClass:
      'bg-[#FBBF24] text-[#0B1020] border-[#FBBF24] border-b-4 border-b-[#D97706] shadow-[0_8px_20px_rgba(251,191,36,0.22)]',
  },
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
  const [checkoutCycle, setCheckoutCycle] = useState<'monthly' | 'yearly'>('monthly');

  const [hasActiveSession, setHasActiveSession] = useState<boolean>(false);

  const [viewingLanding, setViewingLanding] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register'>(
    'login'
  );
  const [pendingHeroUrl, setPendingHeroUrl] = useState<string | null>(null);

  const loadWorkspaceData = useCallback(async () => {
    try {
      const [campRes, sessionRes, metaRes] = await Promise.all([
        api.listCampaigns(),
        api.getCrSessionStatus().catch(() => null),
        api.getWorkspaceMeta().catch(() => null),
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
                    title: 'Welcome to Clipfy Pro! 👑',
                    detail: 'Your payment was confirmed and Pro access is unlocked.',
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
            title: 'Campaign Unlocked! 🎉',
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
          title: 'Campaign Refreshed! ✨',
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
  }

  if (booting) {
    return (
      <div className="min-h-screen bg-[#0B1020] text-[#FAFAFA] flex items-center justify-center gap-3 text-sm font-semibold">
        <Loader2 className="w-5 h-5 animate-spin text-[#22D3EE]" />
        <span>Loading Clipfy...</span>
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

  const isPro = user.planTier === 'pro';

  return (
    <div className="relative min-h-screen bg-[#0B1020] text-[#FAFAFA] flex flex-col overflow-x-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[440px] clipfy-ambient-glow"
      />
      <OfflineIndicator />

      {/* Founder's Launch Offer Banner Strip for Free users */}
      {!isPro && (
        <div className="relative bg-gradient-to-r from-[#22D3EE] via-[#06B6D4] to-[#34D399] animate-gradient-shift text-[#0B1020] px-4 py-2.5 text-center text-xs font-extrabold flex flex-wrap items-center justify-center gap-2 z-30 shadow-sm overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/35 to-transparent animate-shimmer-sweep pointer-events-none" />
          <div className="relative z-10 inline-flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 fill-current animate-pulse text-[#0B1020]" />
            <span>FOUNDER&apos;S LAUNCH OFFER: Lock in Clipfy Pro at 50% OFF ($9/mo instead of $19) for life!</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setCheckoutCycle('monthly');
              setCheckoutModalOpen(true);
            }}
            className="relative z-10 bg-[#0B1020] text-cyan-300 rounded-full px-3 py-0.5 text-xs font-extrabold shadow-md hover:scale-105 transition-transform inline-flex items-center gap-1 cursor-pointer"
          >
            <span>Claim 50% Off</span>
            <span className="inline-block animate-arrow-nudge">&rarr;</span>
          </button>
        </div>
      )}

      {/* Top Bar */}
      <header className="relative border-b border-white/10 bg-[#0B1020]/90 backdrop-blur-md sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setViewingLanding(true)}
              title="Back to Home"
              className="flex items-center gap-2.5 shrink-0 hover:opacity-95 transition-opacity cursor-pointer group"
            >
              <ClipfyLogo size="sm" />
            </button>

            <button
              type="button"
              onClick={() => setViewingLanding(true)}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-[#CBD5E1] hover:text-[#FAFAFA] hover:bg-white/[0.06] transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Home className="w-3.5 h-3.5" />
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
                  className="appearance-none bg-[#131B31] hover:bg-[#192340] border-2 border-white/15 rounded-2xl pl-3.5 pr-8 py-2 text-xs font-bold text-[#FAFAFA] truncate max-w-[155px] sm:max-w-xs cursor-pointer focus:outline-none focus:border-[#22D3EE] transition-colors duration-150"
                >
                  {campaigns.map((c) => (
                    <option
                      key={c.id}
                      value={c.id}
                      className="bg-[#131B31] text-[#FAFAFA]"
                    >
                      {c.isPinned ? `⭐ ${c.title}` : c.title}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-[#22D3EE] pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setLeaderboardModalOpen(true)}
              className="min-h-[40px] px-3.5 py-1.5 rounded-2xl bg-[#131B31] border border-white/15 text-xs font-bold text-[#CBD5E1] hover:text-[#FAFAFA] hover:bg-[#192340] flex items-center gap-1.5 cursor-pointer transition-all"
            >
              <Trophy className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden sm:inline">Leaderboard</span>
            </button>

            <button
              type="button"
              onClick={() => setReferralModalOpen(true)}
              className="min-h-[40px] px-3.5 py-1.5 rounded-2xl bg-[#131B31] border border-amber-500/30 text-xs font-bold text-amber-300 hover:bg-amber-500/20 flex items-center gap-1.5 cursor-pointer transition-all"
            >
              <Gift className="w-3.5 h-3.5 text-amber-400" />
              <span>Get Free Pro</span>
            </button>

            {/* Live Plan Badge */}
            {isPro ? (
              <button
                type="button"
                onClick={() => setAccountModalOpen(true)}
                title="Manage Pro Account"
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-2xl bg-gradient-to-r from-[#34D399]/20 to-[#22D3EE]/20 border border-[#34D399]/40 text-xs font-extrabold text-[#34D399] shadow-sm hover:scale-105 transition-all cursor-pointer"
              >
                <Crown className="w-3.5 h-3.5 text-[#FBBF24]" />
                <span>👑 PRO CREATOR</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setPricingModalOpen(true)}
                className="animate-pulse px-3 py-1.5 rounded-2xl bg-[#FBBF24]/20 border-2 border-[#FBBF24]/60 text-xs font-extrabold text-[#FBBF24] hover:bg-[#FBBF24]/30 cursor-pointer shadow-[0_0_15px_rgba(251,191,36,0.3)] whitespace-nowrap"
              >
                👑 Upgrade — 50% OFF
              </button>
            )}

            {/* Clipper Account Pill */}
            <button
              type="button"
              onClick={() => setAccountModalOpen(true)}
              title="My Account & Plan"
              className="min-h-[40px] px-3 py-1.5 rounded-2xl bg-[#131B31] hover:bg-[#192340] border border-white/15 text-xs font-bold text-[#FAFAFA] flex items-center gap-1.5 cursor-pointer transition-colors max-w-[130px] sm:max-w-xs shrink-0"
            >
              <User className="w-3.5 h-3.5 text-[#22D3EE] shrink-0" />
              <span className="truncate">{user.handle || user.name || 'Account'}</span>
            </button>

            {/* Admin Button - ONLY visible to admins and moderators */}
            {(user.is_admin || user.isModerator) && (
              <button
                type="button"
                onClick={() => setAdminModalOpen(true)}
                className="min-h-[40px] px-3 py-1.5 rounded-2xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all duration-150 whitespace-nowrap shrink-0 bg-[#22D3EE]/15 border-[#22D3EE]/40 text-[#22D3EE] hover:bg-[#22D3EE]/25"
              >
                <Shield className="w-3.5 h-3.5" />
                <span>Admin</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setCookieModalOpen(true)}
              className={`min-h-[40px] px-3 py-1.5 rounded-2xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all duration-150 whitespace-nowrap shrink-0 ${
                hasActiveSession || user.personalCrStatus === 'connected'
                  ? 'bg-[#34D399]/15 border-[#34D399]/40 text-[#34D399] hover:bg-[#34D399]/20'
                  : 'bg-[#131B31] border-white/15 text-[#FAFAFA] hover:bg-[#192340]'
              }`}
            >
              <Cookie className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">
                {hasActiveSession || user.personalCrStatus === 'connected'
                  ? 'Cookie Ready'
                  : 'Session Cookie'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleSignOut}
              aria-label="Sign out"
              className="min-h-[40px] px-3 py-1.5 rounded-2xl bg-[#131B31] hover:bg-[#192340] border border-white/15 text-xs font-bold text-[#CBD5E1] hover:text-[#FAFAFA] flex items-center gap-1.5 cursor-pointer transition-colors duration-150 whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-7 space-y-5">
        {/* Global Announcement Banner (if set by Admin) */}
        {showAnnouncementBanner && announcement && (
          <div
            role="status"
            className="animate-pop rounded-2xl bg-[#22D3EE]/15 border-2 border-[#22D3EE]/40 px-4 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm font-semibold text-[#FAFAFA]"
          >
            <div className="flex items-start sm:items-center gap-2.5 min-w-0">
              <Megaphone className="w-4 h-4 text-[#22D3EE] shrink-0 mt-0.5 sm:mt-0" />
              <p className="break-words">{announcement.message}</p>
            </div>
            <button
              type="button"
              onClick={handleDismissAnnouncement}
              aria-label="Dismiss announcement"
              className="p-1.5 rounded-xl text-[#CBD5E1] hover:text-[#FAFAFA] hover:bg-white/10 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Admin Featured Campaigns Strip ("Hot Campaigns") */}
        {featuredCampaigns.length > 0 && (
          <section
            aria-label="Hot Featured Campaigns"
            className="flex flex-wrap items-center gap-2.5"
          >
            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#FBBF24] mr-1">
              <span>🔥 Hot Campaigns</span>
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
                className="min-h-[42px] px-3.5 py-2 rounded-2xl bg-[#131B31] hover:bg-[#192340] border-2 border-[#FBBF24]/25 hover:border-[#FBBF24]/55 text-xs inline-flex items-center gap-2 cursor-pointer transition-all duration-150 hover:scale-[1.03] whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <span className="font-bold text-[#FAFAFA]">{item.title}</span>
                {item.cpmBadge && (
                  <span className="font-mono-num text-[11px] font-bold text-[#34D399]">
                    {item.cpmBadge}
                  </span>
                )}
                {item.tag && (
                  <span className="px-2 py-0.5 rounded-lg bg-[#F97316]/20 text-[10px] font-bold text-[#FBBF24]">
                    {item.tag}
                  </span>
                )}
              </button>
            ))}
          </section>
        )}

        {/* Campaign URL Input */}
        <section
          aria-label="Campaign URL Input"
          className="rounded-3xl bg-[#131B31]/95 border-2 border-white/15 p-3.5 sm:p-4 space-y-3 shadow-[0_14px_36px_rgba(0,0,0,0.35)]"
        >
          <form
            onSubmit={handleAnalyzeSubmit}
            className="flex flex-col sm:flex-row gap-2.5"
          >
            <div className="relative flex-1">
              <Link2 className="w-4 h-4 text-[#22D3EE] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="url"
                required
                value={campaignUrl}
                onChange={(e) => setCampaignUrl(e.target.value)}
                placeholder="Paste https://contentrewards.com/c/campaigns/..."
                aria-label="Content Rewards campaign URL"
                className="w-full min-h-[48px] pl-11 pr-4 py-2.5 rounded-2xl bg-[#080D1A] border-2 border-white/10 focus:border-[#22D3EE] focus:outline-none text-sm text-[#FAFAFA] placeholder:text-[#64748B] transition-colors duration-150"
              />
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="submit"
                disabled={analyzing || refreshing || !campaignUrl.trim()}
                className="flex-1 sm:flex-initial min-h-[48px] px-6 py-2.5 rounded-2xl btn-3d-cyan disabled:opacity-50 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
              >
                {analyzing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Search className="w-4 h-4" />
                )}
                <span>{analyzing ? 'Unlocking...' : 'Analyze 🚀'}</span>
              </button>

              {activeCampaign && (
                <button
                  type="button"
                  onClick={handleForceRefresh}
                  disabled={analyzing || refreshing}
                  title="Bypass cache and re-fetch rules and Top 5 videos"
                  className="min-h-[48px] px-4 py-2.5 rounded-2xl btn-3d-surface disabled:opacity-50 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RefreshCw
                    className={`w-4 h-4 text-[#22D3EE] ${
                      refreshing ? 'animate-spin' : ''
                    }`}
                  />
                  <span>Refresh</span>
                </button>
              )}
            </div>
          </form>

          {workspaceError && (
            <div
              role="alert"
              className="animate-shake p-3.5 rounded-2xl bg-[#F43F5E]/15 border-2 border-[#F43F5E]/40 flex flex-wrap items-center justify-between gap-3 text-xs font-semibold text-[#FDA4AF]"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#F43F5E]" />
                <span>{workspaceError}</span>
              </div>
              {isCookieGateError && (
                <button
                  type="button"
                  onClick={() => setCookieModalOpen(true)}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#F43F5E] text-white text-xs font-extrabold cursor-pointer whitespace-nowrap"
                >
                  Update Session Cookie
                </button>
              )}
            </div>
          )}
        </section>

        {/* Bouncy 4-Tab Pill Navigation */}
        <nav
          aria-label="Workspace Tabs"
          role="tablist"
          className="flex items-center gap-2.5 overflow-x-auto pb-1.5"
        >
          {WORKSPACE_TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[46px] px-4 py-2 rounded-2xl border-2 text-xs sm:text-sm font-extrabold inline-flex items-center gap-2 cursor-pointer transition-all duration-150 whitespace-nowrap shrink-0 ${
                  isActive
                    ? `${tab.activeClass} scale-[1.02]`
                    : 'bg-[#131B31] border-white/10 text-[#CBD5E1] hover:text-[#FAFAFA] hover:border-white/25 hover:scale-[1.01]'
                }`}
              >
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Loading State or Active Tab View */}
        {analyzing ? (
          <div className="animate-pop rounded-3xl bg-[#131B31] border-2 border-[#22D3EE]/30 p-10 text-center space-y-3">
            <div className="w-14 h-14 rounded-2xl bg-[#22D3EE]/15 border border-[#22D3EE]/40 flex items-center justify-center mx-auto animate-float">
              <Loader2 className="w-7 h-7 animate-spin text-[#22D3EE]" />
            </div>
            <p className="font-display text-base font-extrabold text-[#FAFAFA]">
              Unlocking campaign rules &amp; hunting Top 5 viral clips... 🔍
            </p>
            <p className="text-xs text-[#CBD5E1]">
              Checking TikTok, YouTube Shorts, and Instagram Reels posted after the campaign start date.
            </p>
          </div>
        ) : (
          <ErrorBoundary>
            <div key={activeTab} className="animate-pop">
              {activeTab === 'brief' &&
                (!activeCampaign ? (
                  <div className="rounded-3xl bg-[#131B31] border-2 border-white/10 p-10 text-center space-y-3">
                    <div className="text-3xl animate-float">🚀</div>
                    <h1 className="font-display text-lg sm:text-xl font-extrabold text-[#FAFAFA]">
                      Paste a Content Rewards Campaign Link
                    </h1>
                    <p className="text-xs sm:text-sm text-[#CBD5E1] max-w-xl mx-auto leading-relaxed">
                      Drop any campaign link above (or tap a Hot Campaign pill) to unlock its full rules, source footage, payout estimator, and Top 5 highest-viewed matching videos.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-6">
                    <CampaignRulesPanel
                      campaign={activeCampaign}
                      onOpenCookieSettings={() => setCookieModalOpen(true)}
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
                />
              )}

              {activeTab === 'shield' && (
                <RejectionShieldTab campaign={activeCampaign} />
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
        onSelectPlan={(cycle) => {
          setPricingModalOpen(false);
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
