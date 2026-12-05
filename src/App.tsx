import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  ClipboardPaste,
  FileText,
  Flame,
  FolderKanban,
  ImagePlus,
  Link2,
  Loader2,
  Megaphone,
  Radar,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Upload,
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
  WinnerXRayResult,
} from '../shared/types';
import { computeVideoViewsPerDay, normalizeCampaignSlug } from '../shared/engine';
import { api, getAuthToken, setAuthToken, type TrackerPayload } from './lib/api';
import { captureReferralCodeFromUrl } from './lib/growthPack';
import { AdminAccessModal } from './components/AdminAccessModal';
import { AdminPanelModal } from './components/AdminPanelModal';
import { AuthScreen } from './components/AuthScreen';
import { SliceOnboardingModal } from './components/SliceOnboardingModal';
import { CampaignRadarTab } from './components/CampaignRadarTab';
import { CampaignRulesPanel } from './components/CampaignRulesPanel';
import { ConnectedChannelsTab } from './components/ConnectedChannelsTab';
import { ErrorBoundary } from './components/ErrorBoundary';
import { HookCapCutStudioTab } from './components/HookCapCutStudioTab';
import { LandingPage } from './components/LandingPage';
import { MyClipsAndSavedTab } from './components/MyClipsAndSavedTab';
import { OfflineIndicator } from './components/PWAInstallButton';
import { RejectionShieldTab } from './components/RejectionShieldTab';
import { SettingsModal } from './components/SettingsModal';
import { Top5VideosPanel } from './components/Top5VideosPanel';
import { WinnerXRayModal } from './components/WinnerXRayModal';
import { WorkspaceNavbar } from './components/WorkspaceNavbar';
import { PricingModal } from './components/PricingModal';
import { CheckoutModal } from './components/CheckoutModal';
import { ReferralModal } from './components/ReferralModal';
import { LeaderboardModal } from './components/LeaderboardModal';
import { AccountSettingsModal } from './components/AccountSettingsModal';
import { CommandPalette } from './components/CommandPalette';
import { CookieConsent } from './components/CookieConsent';
import { SupportWidget } from './components/SupportWidget';
import { ToastProvider, useToast } from './components/ui/ToastStack';
import { AnimatedNumber, TiltSpotlightCard } from './components/MotionPrimitives';
import { PublicBriefView } from './components/PublicBriefView';
import { SliceCopilotDock } from './components/SliceCopilotDock';
import { playScanComplete } from './utils/studioSound';
import { trackEvent } from './utils/telemetry';

type WorkspaceTab =
  | 'brief'
  | 'studio'
  | 'shield'
  | 'radar'
  | 'channels'
  | 'my_clips';

const WORKSPACE_TABS: {
  id: WorkspaceTab;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}[] = [
  { id: 'brief', label: 'Brief & Top 5', icon: FileText },
  { id: 'studio', label: 'AI Hook Studio', icon: Wand2 },
  { id: 'shield', label: 'Rejection Shield', icon: ShieldCheck },
  { id: 'radar', label: 'Campaign Radar', icon: Radar },
  { id: 'channels', label: 'Connected Channels', icon: Radio },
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

  const [rawFallbackOpen, setRawFallbackOpen] = useState(false);
  const [rawBriefText, setRawBriefText] = useState('');
  const [rawBriefImageDataUrl, setRawBriefImageDataUrl] = useState<string | null>(null);
  const [rawBriefImageMime, setRawBriefImageMime] = useState<string | null>(null);
  const [rawBriefImageName, setRawBriefImageName] = useState<string | null>(null);
  const [analyzingRaw, setAnalyzingRaw] = useState(false);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('brief');
  const [studioFocusVideoUrl, setStudioFocusVideoUrl] = useState<string | null>(
    null
  );
  const [studioSeedAngle, setStudioSeedAngle] = useState<string | null>(null);
  const [studioAutoGenerateSeq, setStudioAutoGenerateSeq] = useState(0);

  // Winner X-Ray drawer state
  const [xrayOpen, setXrayOpen] = useState(false);
  const [xrayVideo, setXrayVideo] = useState<CandidateVideo | null>(null);
  const [xrayLoading, setXrayLoading] = useState(false);
  const [xrayError, setXrayError] = useState<string | null>(null);
  const [xrayQuotaExceeded, setXrayQuotaExceeded] = useState(false);
  const [xrayResult, setXrayResult] = useState<WinnerXRayResult | null>(null);
  const [xrayRemainingScans, setXrayRemainingScans] = useState<number | null>(null);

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
  const [supportWidgetOpen, setSupportWidgetOpen] = useState(false);
  const [checkoutCycle, setCheckoutCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [checkoutPlan, setCheckoutPlan] = useState<'pro' | 'agency'>('pro');

  const [notifications, setNotifications] = useState<UserNotification[]>([]);
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);
  const [hasUnreadSupport, setHasUnreadSupport] = useState(false);
  const [watchingBusy, setWatchingBusy] = useState(false);

  const [hasActiveSession, setHasActiveSession] = useState<boolean>(false);
  const [trackerPayload, setTrackerPayload] = useState<TrackerPayload | null>(
    null
  );
  const [syncingOverview, setSyncingOverview] = useState(false);

  const [viewingLanding, setViewingLanding] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register'>(
    'login'
  );
  const [pendingHeroUrl, setPendingHeroUrl] = useState<string | null>(null);
  const [briefToken, setBriefToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const raw = new URLSearchParams(window.location.search).get('brief');
    return raw && raw.trim() ? raw.trim() : null;
  });

  const loadWorkspaceData = useCallback(async () => {
    try {
      const [campRes, sessionRes, metaRes, notifRes, trackerRes] =
        await Promise.all([
          api.listCampaigns(),
          api.getCrSessionStatus().catch(() => null),
          api.getWorkspaceMeta().catch(() => null),
          api.getNotifications().catch(() => null),
          api.listTrackerClips().catch(() => null),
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
      if (trackerRes) {
        setTrackerPayload(trackerRes);
      }
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : 'Failed to load saved campaigns.'
      );
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    captureReferralCodeFromUrl();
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

  const isStaffAdmin = Boolean(user?.is_admin || user?.isModerator);

  useEffect(() => {
    if (!userId || !isStaffAdmin) {
      setHasUnreadSupport(false);
      return;
    }
    let active = true;
    const pollSupportThreads = () => {
      api
        .adminGetSupportThreads()
        .then((res) => {
          if (!active || !Array.isArray(res?.threads)) return;
          setHasUnreadSupport(
            res.threads.some((t) => t.unreadByAdmin || t.status === 'open')
          );
        })
        .catch(() => {});
    };
    pollSupportThreads();
    const interval = window.setInterval(pollSupportThreads, 20_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [userId, isStaffAdmin, adminModalOpen]);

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
        if (res?.user?.id) {
          setUser(res.user);
        }
        if (res?.campaign?.id) {
          playScanComplete();
          setCampaigns((prev) => {
            const exists = prev.some((c) => c.id === res.campaign.id);
            return exists
              ? prev.map((c) => (c.id === res.campaign.id ? res.campaign : c))
              : [res.campaign, ...prev];
          });
          setActiveCampaignId(res.campaign.id);
          setCampaignUrl(res.campaign.url);
          setStudioFocusVideoUrl(null);
          setStudioSeedAngle(null);
          trackEvent('campaign_analyzed', {
            page: '/workspace/brief',
            metadata: {
              url: res.campaign.url,
              title: res.campaign.title,
              cached: Boolean(res.cached),
            },
          });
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

  async function handlePasteUrlAndAnalyze() {
    if (analyzing || refreshing) return;
    if (
      typeof navigator === 'undefined' ||
      !navigator.clipboard ||
      typeof navigator.clipboard.readText !== 'function'
    ) {
      pushToast({
        kind: 'info',
        title: 'Clipboard Unavailable',
        detail: 'Paste the Content Rewards campaign URL manually into the bar.',
      });
      return;
    }

    try {
      const clipText = (await navigator.clipboard.readText()).trim();
      if (!clipText) {
        pushToast({
          kind: 'info',
          title: 'Clipboard Empty',
          detail: 'Copy a Content Rewards campaign URL first, then tap Paste.',
        });
        return;
      }
      setCampaignUrl(clipText);
      await analyzeCampaignUrl(clipText);
    } catch {
      pushToast({
        kind: 'error',
        title: 'Clipboard Permission Denied',
        detail: 'Allow clipboard read access or paste the campaign URL directly.',
      });
    }
  }

  function loadRawScreenshotFile(file: File | null) {
    if (!file) return;
    const normalizedMime =
      file.type === 'image/jpg' ? 'image/jpeg' : (file.type || '').toLowerCase();
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(normalizedMime)) {
      setWorkspaceError('Unsupported screenshot format. Upload a PNG, JPEG, WEBP, or GIF image.');
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      setWorkspaceError('Screenshot exceeds 6 MB. Compress or crop the brief image first.');
      return;
    }
    setWorkspaceError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setRawBriefImageDataUrl(reader.result);
        setRawBriefImageMime(normalizedMime);
        setRawBriefImageName(file.name || 'clipboard-screenshot.png');
      }
    };
    reader.readAsDataURL(file);
  }

  function handleRawBriefClipboardPaste(e: React.ClipboardEvent) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item && item.type && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          loadRawScreenshotFile(file);
          return;
        }
      }
    }
  }

  async function handleAnalyzeRawSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (analyzingRaw || analyzing) return;
    const trimmedText = rawBriefText.trim();
    if (!rawBriefImageDataUrl && trimmedText.length < 8) {
      setWorkspaceError('Paste campaign rules text or attach/paste a brief screenshot first.');
      return;
    }
    setWorkspaceError(null);
    setActiveTab('brief');
    setAnalyzingRaw(true);
    try {
      const res = await api.analyzeRawBrief({
        rawText: trimmedText || undefined,
        imageBase64: rawBriefImageDataUrl || undefined,
        imageMimeType: rawBriefImageMime || undefined,
        sourceUrl: campaignUrl.trim() || undefined,
      });
      if (res?.user?.id) {
        setUser(res.user);
      }
      if (res?.campaign?.id) {
        playScanComplete();
        setCampaigns((prev) => [
          res.campaign,
          ...prev.filter((c) => c.id !== res.campaign.id),
        ]);
        setActiveCampaignId(res.campaign.id);
        setCampaignUrl(res.campaign.url);
        setStudioFocusVideoUrl(null);
        setStudioSeedAngle(null);
        setRawFallbackOpen(false);
        setRawBriefText('');
        setRawBriefImageDataUrl(null);
        setRawBriefImageMime(null);
        setRawBriefImageName(null);
        trackEvent('campaign_analyzed', {
          page: '/workspace/brief',
          metadata: {
            url: res.campaign.url,
            title: res.campaign.title,
            sourceMode: res.sourceMode || 'raw_fallback',
          },
        });
        pushToast({
          kind: 'success',
          title: 'Smart Brief Extracted',
          detail: `Parsed ${res.sourceMode || 'raw brief'} into structured rules for ${res.campaign.title}.`,
        });
      }
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : 'Unable to parse brief text or screenshot.'
      );
    } finally {
      setAnalyzingRaw(false);
    }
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
    setStudioSeedAngle(null);
    setActiveTab('studio');
  }

  function handleInstantGenerateViralHooks() {
    if (!activeCampaign) return;
    const pool = (
      Array.isArray(activeCampaign.topVideos) && activeCampaign.topVideos.length > 0
        ? activeCampaign.topVideos
        : activeCampaign.videos || []
    ).filter((v) => v.verificationTier !== 'rejected');
    const topClip = [...pool].sort((a, b) => (b.views || 0) - (a.views || 0))[0];
    setStudioFocusVideoUrl(topClip?.videoUrl || null);
    setStudioSeedAngle(null);
    setStudioAutoGenerateSeq((seq) => seq + 1);
    setActiveTab('studio');
  }

  async function handleXRayClip(video: CandidateVideo) {
    setXrayVideo(video);
    setXrayResult(null);
    setXrayError(null);
    setXrayQuotaExceeded(false);
    setXrayLoading(true);
    setXrayOpen(true);

    const viewsPerDay = computeVideoViewsPerDay(video);
    try {
      const res = await api.reverseEngineerClip({
        clipUrl: video.videoUrl,
        clipTitle: video.title || video.caption || video.authorHandle || 'Winning Clip',
        platform: video.platform,
        views: video.views || 0,
        viewsPerDay,
        campaignId: activeCampaign?.id,
        campaignTitle: activeCampaign?.title,
        campaignRules: activeCampaign?.rules,
      });
      setXrayResult(res.result);
      setXrayRemainingScans(res.remainingDailyScans);
      if (res.user?.id) {
        setUser(res.user);
      }
    } catch (err) {
      const typedErr = err as Error & { status?: number; code?: string };
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to reverse-engineer clip right now.';
      const hitLimit =
        typedErr?.status === 402 ||
        typedErr?.code === 'XRAY_DAILY_LIMIT' ||
        /daily.*limit/i.test(msg);
      setXrayQuotaExceeded(hitLimit);
      if (hitLimit) {
        setXrayRemainingScans(0);
      }
      setXrayError(msg);
    } finally {
      setXrayLoading(false);
    }
  }

  function handleSendXRayToHookStudio(
    result: WinnerXRayResult,
    video: CandidateVideo | null
  ) {
    setXrayOpen(false);
    if (video?.videoUrl) {
      setStudioFocusVideoUrl(video.videoUrl);
    }
    setStudioSeedAngle(
      `${result.clonedBlueprint.openingHook} — ${result.clonedBlueprint.coreAngle}`.slice(
        0,
        240
      )
    );
    setActiveTab('studio');
    pushToast({
      kind: 'success',
      title: 'Sent Blueprint to AI Hook Studio',
      detail: 'Clip and cloned angle pre-loaded — click Generate Studio Kit to build full CapCut timelines.',
    });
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

  async function handleOverviewSyncShortsAndViews() {
    const hasYt = (user?.connectedYouTubeChannels?.length || 0) > 0;
    const hasClips = (trackerPayload?.clips?.length || 0) > 0;
    if (!hasYt && !hasClips) {
      setActiveTab('channels');
      return;
    }
    setSyncingOverview(true);
    try {
      const payload = await api.syncYouTubeClips({
        autoImportMatched: hasYt,
        refreshChannels: hasYt,
      });
      setTrackerPayload(payload);
      const refreshedMe = await api.me().catch(() => null);
      if (refreshedMe?.user?.id) {
        setUser(refreshedMe.user);
      }
      pushToast({
        kind: 'success',
        title: 'Shorts & Views Synced',
        detail: `Synced ${payload.syncedCount} clip(s)${
          payload.autoImportedCount > 0
            ? ` and imported ${payload.autoImportedCount} matched Short(s).`
            : '.'
        }`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Sync Failed',
        detail: err instanceof Error ? err.message : 'Unable to sync Shorts and views.',
      });
    } finally {
      setSyncingOverview(false);
    }
  }

  const handleTrackerUpdated = useCallback((payload: TrackerPayload) => {
    setTrackerPayload(payload);
  }, []);

  const handleBatchCampaignsAnalyzed = useCallback((scanned: Campaign[]) => {
    if (!Array.isArray(scanned) || scanned.length === 0) return;
    setCampaigns((prev) => {
      const byId = new Map(prev.map((c) => [c.id, c]));
      for (const camp of scanned) {
        if (camp?.id) {
          byId.set(camp.id, camp);
        }
      }
      return Array.from(byId.values()).sort((a, b) => {
        const pinDiff = (b.isPinned ? 1 : 0) - (a.isPinned ? 1 : 0);
        if (pinDiff !== 0) return pinDiff;
        return Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || '');
      });
    });
  }, []);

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
    setStudioSeedAngle(null);
    setXrayOpen(false);
    setXrayVideo(null);
    setXrayResult(null);
    setXrayError(null);
    setXrayQuotaExceeded(false);
    setXrayRemainingScans(null);
    setNotifications([]);
    setUnreadNotifCount(0);
    setHasUnreadSupport(false);
    setTrackerPayload(null);
  }

  if (booting) {
    return (
      <div className="min-h-screen bg-[#09090B] text-zinc-100 flex items-center justify-center gap-3 text-xs font-medium">
        <Loader2 className="w-4 h-4 animate-spin text-zinc-400" strokeWidth={1.75} />
        <span className="text-zinc-400">Loading Clipfy Studio...</span>
      </div>
    );
  }

  if (briefToken) {
    const clearBriefQueryParam = () => {
      try {
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.delete('brief');
        window.history.replaceState({}, '', `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
      } catch {
        // Ignore history state issues
      }
      setBriefToken(null);
    };

    return (
      <PublicBriefView
        token={briefToken}
        onOpenLanding={() => {
          clearBriefQueryParam();
          setViewingLanding(true);
        }}
        onRunFullAudit={(targetUrl) => {
          clearBriefQueryParam();
          setCampaignUrl(targetUrl);
          if (user?.id) {
            setViewingLanding(false);
            void analyzeCampaignUrl(targetUrl);
          } else {
            setPendingHeroUrl(targetUrl);
            setAuthModalMode('register');
            setAuthModalOpen(true);
            setViewingLanding(true);
          }
        }}
      />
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
          <SliceOnboardingModal
            initialMode={authModalMode}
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
        <CookieConsent />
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

  const linkedYoutubeChannels = user.connectedYouTubeChannels || [];
  const linkedThemePages = user.socialThemePages || [];
  const connectedChannelsCount =
    linkedYoutubeChannels.length + linkedThemePages.length;
  const planStatusLabel = isAgencyOwner
    ? 'Agency'
    : user.agencyOwnerEmail
    ? 'Team Pro'
    : user.proTrialExpiresAt &&
      Date.parse(user.proTrialExpiresAt) > Date.now() &&
      (user.ownPlanTier || 'free') === 'free'
    ? 'Pro Trial'
    : isPro
    ? 'Pro'
    : 'Free';
  const trackedClipsCount = trackerPayload?.clips?.length ?? 0;
  const livePortfolioEarnings = trackerPayload?.totalEstimatedEarnings ?? 0;

  const analyzedSlugSet = new Set(
    campaigns.map((c) =>
      normalizeCampaignSlug(c.campaignSlug || c.crCampaignId || c.title)
    )
  );
  const unanalyzedFeatured = featuredCampaigns.filter((f) => {
    const slugMatch = f.url.match(/\/campaigns\/([a-zA-Z0-9_-]+)/i)?.[1] || '';
    const slug = normalizeCampaignSlug(slugMatch || f.title);
    return !analyzedSlugSet.has(slug);
  });
  const radarCount = campaigns.length + unanalyzedFeatured.length;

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
            <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={1.75} />
            <span>
              <span className="font-medium text-zinc-100">Founder&apos;s Offer</span>
              <span className="text-zinc-600 mx-1.5">/</span>
              Unlock Clipfy Pro at $9/mo (50% off) for unlimited brief audits and AI Hook Studios.
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              trackEvent('pro_checkout_clicked', {
                page: '/workspace',
                metadata: { source: 'founder_strip', cycle: 'monthly', plan: 'pro' },
              });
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

      <WorkspaceNavbar
user={user}
onUserUpdated={(u) => {
  if (u?.id) setUser(u);
}}
        campaigns={campaigns}
        activeCampaign={activeCampaign}
        planStatusLabel={planStatusLabel}
        cookieReady={Boolean(hasActiveSession || user.personalCrStatus === 'connected')}
        notifications={notifications}
        unreadNotifCount={unreadNotifCount}
        hasUnreadSupport={hasUnreadSupport}
        onGoHome={() => setViewingLanding(true)}
        onSelectCampaign={(selected) => {
          setActiveCampaignId(selected?.id || null);
          if (selected?.url) setCampaignUrl(selected.url);
          setWorkspaceError(null);
        }}
        onOpenCommandPalette={() => setCommandPaletteOpen(true)}
        onOpenLeaderboard={() => setLeaderboardModalOpen(true)}
        onOpenReferrals={() => setReferralModalOpen(true)}
        onMarkNotificationsRead={(notificationId) => {
          void handleMarkNotificationsRead(notificationId);
        }}
        onAnalyzeNotificationCampaign={(url) => {
          setCampaignUrl(url);
          void analyzeCampaignUrl(url);
        }}
        onOpenAdmin={() => setAdminModalOpen(true)}
        onOpenAccount={() => setAccountModalOpen(true)}
        onOpenPricing={() => setPricingModalOpen(true)}
        onOpenCookieSettings={() => setCookieModalOpen(true)}
        onSignOut={handleSignOut}
      />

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
            <div className="relative flex-1 flex items-center">
              <Link2 className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.75} />
              <input
                type="url"
                required
                value={campaignUrl}
                onChange={(e) => setCampaignUrl(e.target.value)}
                placeholder="Paste https://contentrewards.com/c/campaigns/..."
                aria-label="Content Rewards campaign URL"
                className="w-full h-10 pl-10 pr-24 rounded-lg bg-transparent focus:outline-none text-sm text-zinc-100 placeholder:text-zinc-500"
              />
              <button
                type="button"
                disabled={analyzing || refreshing}
                onClick={() => void handlePasteUrlAndAnalyze()}
                title="1-tap paste campaign link from clipboard and analyze"
                aria-label="Paste campaign URL from clipboard"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 h-8 px-2.5 rounded-md bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 disabled:opacity-50 text-xs font-medium text-zinc-300 hover:text-zinc-100 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <ClipboardPaste className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                <span>Paste</span>
              </button>
            </div>

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
              <button
                type="submit"
                disabled={analyzing || analyzingRaw || refreshing || !campaignUrl.trim()}
                className="flex-1 sm:flex-initial h-10 px-4 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white disabled:opacity-50 text-xs font-medium inline-flex items-center justify-center gap-1.5 shadow-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                {analyzing ? (
                  <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.75} />
                ) : (
                  <Search className="w-4 h-4" strokeWidth={1.75} />
                )}
                <span>{analyzing ? 'Analyzing...' : 'Analyze'}</span>
              </button>

              <button
                type="button"
                onClick={() => setRawFallbackOpen((v) => !v)}
                aria-expanded={rawFallbackOpen}
                title="Paste copied rules text or upload a brief screenshot when session cookies are unavailable"
                className={`h-10 px-3 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  rawFallbackOpen
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-[#18181B] border-zinc-800 hover:border-zinc-700 hover:bg-zinc-800/80 text-zinc-200'
                }`}
              >
                <FileText className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                <ImagePlus className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                <span>Paste Text / Image</span>
              </button>

              {activeCampaign && (
                <button
                  type="button"
                  onClick={handleForceRefresh}
                  disabled={analyzing || analyzingRaw || refreshing}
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

          {rawFallbackOpen && (
            <form
              onSubmit={handleAnalyzeRawSubmit}
              onPaste={handleRawBriefClipboardPaste}
              className="rounded-xl bg-[#111113] border border-zinc-800 p-4 space-y-3 animate-studio-enter"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold text-zinc-100 flex items-center gap-2">
                    <span>Smart Brief Fallback (Text or Screenshot)</span>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-[10px] font-medium text-emerald-400">
                      Cookie-Free
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-400">
                    Copied rules on mobile or hitting a locked brief? Paste rules text, upload a screenshot, or press Ctrl+V / Cmd+V anywhere here.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setRawFallbackOpen(false)}
                  aria-label="Close raw brief fallback"
                  className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" strokeWidth={1.75} />
                </button>
              </div>

              <textarea
                value={rawBriefText}
                onChange={(e) => setRawBriefText(e.target.value)}
                rows={4}
                placeholder="Paste copied Content Rewards brief rules, hashtags, bio links, CPM rate, or allowed platforms..."
                className="w-full rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none p-3 text-xs text-zinc-100 placeholder:text-zinc-600"
              />

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="h-9 px-3 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors">
                    <Upload className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                    <span>{rawBriefImageDataUrl ? 'Replace Screenshot' : 'Upload Screenshot'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      className="sr-only"
                      onChange={(e) => {
                        loadRawScreenshotFile(e.target.files?.[0] || null);
                        e.currentTarget.value = '';
                      }}
                    />
                  </label>

                  {rawBriefImageDataUrl && (
                    <div className="inline-flex items-center gap-2 px-2 py-1 rounded-lg bg-[#09090B] border border-zinc-800 text-[11px] text-zinc-300">
                      <img
                        src={rawBriefImageDataUrl}
                        alt="Brief screenshot preview"
                        className="w-7 h-7 rounded object-cover border border-zinc-700"
                      />
                      <span className="max-w-[140px] truncate">{rawBriefImageName || 'Screenshot ready'}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setRawBriefImageDataUrl(null);
                          setRawBriefImageMime(null);
                          setRawBriefImageName(null);
                        }}
                        aria-label="Remove screenshot"
                        className="text-zinc-500 hover:text-zinc-200 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={
                    analyzingRaw ||
                    analyzing ||
                    (!rawBriefImageDataUrl && rawBriefText.trim().length < 8)
                  }
                  className="h-9 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                >
                  {analyzingRaw ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
                  )}
                  <span>{analyzingRaw ? 'Extracting Brief...' : 'Extract Brief & Audit'}</span>
                </button>
              </div>
            </form>
          )}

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
                : tab.id === 'radar' && radarCount > 0
                ? radarCount
                : tab.id === 'channels' && connectedChannelsCount > 0
                ? connectedChannelsCount
                : tab.id === 'my_clips' && trackedClipsCount > 0
                ? trackedClipsCount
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
                    ? 'border-emerald-400 text-zinc-100'
                    : 'border-transparent text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${isActive ? 'text-emerald-400' : ''}`}
                  strokeWidth={1.75}
                />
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
                  <div className="space-y-5">
                    {/* 1. Portfolio Snapshot Bar */}
                    <section
                      aria-label="Portfolio Snapshot"
                      className="grid grid-cols-1 sm:grid-cols-3 gap-3.5"
                    >
                      <TiltSpotlightCard
                        tone="neutral"
                        className="rounded-xl studio-card p-4"
                      >
                        <div className="space-y-1">
                          <div className="text-[11px] font-medium text-zinc-400">
                            Tracked Clips
                          </div>
                          <div className="text-2xl font-semibold font-mono-num text-zinc-100">
                            <AnimatedNumber value={trackedClipsCount} />
                          </div>
                        </div>
                      </TiltSpotlightCard>

                      <TiltSpotlightCard
                        tone="emerald"
                        className="rounded-xl studio-card p-4 border-emerald-500/20"
                      >
                        <div className="space-y-1">
                          <div className="text-[11px] font-medium text-emerald-400">
                            Live Portfolio Earnings
                          </div>
                          <div className="text-2xl font-semibold font-mono-num text-emerald-400">
                            <AnimatedNumber
                              value={Number(livePortfolioEarnings)}
                              prefix="$"
                              minimumFractionDigits={2}
                              maximumFractionDigits={2}
                            />
                          </div>
                        </div>
                      </TiltSpotlightCard>

                      <TiltSpotlightCard
                        tone="indigo"
                        className="rounded-xl studio-card p-4"
                      >
                        <div className="space-y-1">
                          <div className="text-[11px] font-medium text-zinc-400">
                            Plan Status
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xl font-semibold text-zinc-100">
                              {planStatusLabel}
                            </span>
                            {!isPro && (
                              <button
                                type="button"
                                onClick={() => setPricingModalOpen(true)}
                                className="text-[11px] font-medium text-indigo-400 hover:text-indigo-300 cursor-pointer"
                              >
                                Upgrade
                              </button>
                            )}
                          </div>
                        </div>
                      </TiltSpotlightCard>
                    </section>

                    {/* 2. Saved & Watched Briefs Grid */}
                    <section className="rounded-xl studio-card p-5 sm:p-6 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="space-y-1">
                          <h1 className="text-base font-semibold text-zinc-100 tracking-tight">
                            Saved &amp; Watched Briefs
                          </h1>
                          <p className="text-xs text-zinc-400">
                            Paste a Content Rewards URL above to audit a new campaign, or reopen an existing brief below.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveTab('radar')}
                          className="h-8 px-3 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
                        >
                          <Radar className="w-3.5 h-3.5 text-indigo-400" strokeWidth={1.75} />
                          <span>Open Campaign Radar</span>
                        </button>
                      </div>

                      {campaigns.length === 0 && featuredCampaigns.length === 0 ? (
                        <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-8 text-center space-y-2">
                          <p className="text-xs sm:text-sm font-medium text-zinc-200">
                            Paste a Content Rewards campaign URL above to get started
                          </p>
                          <p className="text-xs text-zinc-500 max-w-md mx-auto">
                            Every brief you analyze is saved here with its CPM rate, mandatory rules, and Top 5 highest-viewed clips.
                          </p>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                          {campaigns.slice(0, 6).map((c) => {
                            const slug = normalizeCampaignSlug(
                              c.campaignSlug || c.crCampaignId
                            );
                            const isWatched = Boolean(
                              slug &&
                                (user.watchedCampaignSlugs || []).includes(slug)
                            );
                            return (
                              <div
                                key={c.id}
                                className="rounded-lg bg-[#09090B] border border-zinc-800 hover:border-zinc-700 p-4 flex flex-col justify-between gap-3 transition-colors"
                              >
                                <div className="space-y-2">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-mono-num text-xs font-semibold text-emerald-400">
                                      {typeof c.cpmRate === 'number' && c.cpmRate > 0
                                        ? `$${Number(c.cpmRate).toLocaleString('en-US', {
                                            minimumFractionDigits: 2,
                                            maximumFractionDigits: 2,
                                          })} CPM`
                                        : 'CPM N/A'}
                                    </span>
                                    <div className="flex items-center gap-1">
                                      {isWatched && (
                                        <span className="px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/20 text-[10px] font-medium text-amber-300">
                                          Watched
                                        </span>
                                      )}
                                      {typeof c.budgetRemainingPercent === 'number' && (
                                        <span className="px-1.5 py-0.5 rounded bg-zinc-900 text-[10px] font-mono-num text-zinc-400">
                                          {c.budgetRemainingPercent}% left
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  <div className="text-sm font-medium text-zinc-100 line-clamp-2">
                                    {c.title}
                                  </div>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveCampaignId(c.id);
                                    setCampaignUrl(c.url);
                                  }}
                                  className="h-8 px-3 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                                >
                                  <span>Open Brief</span>
                                  <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                                </button>
                              </div>
                            );
                          })}

                          {unanalyzedFeatured.slice(0, 3).map((item) => (
                            <div
                              key={item.id}
                              className="rounded-lg bg-[#09090B] border border-zinc-800 hover:border-zinc-700 p-4 flex flex-col justify-between gap-3 transition-colors"
                            >
                              <div className="space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono-num text-xs font-semibold text-emerald-400">
                                    {item.cpmBadge || 'Featured'}
                                  </span>
                                  <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-[10px] font-medium text-zinc-300">
                                    {item.tag || 'Featured'}
                                  </span>
                                </div>
                                <div className="text-sm font-medium text-zinc-100 line-clamp-2">
                                  {item.title}
                                </div>
                              </div>

                              <button
                                type="button"
                                disabled={analyzing}
                                onClick={() => {
                                  setCampaignUrl(item.url);
                                  void analyzeCampaignUrl(item.url);
                                }}
                                className="h-8 px-3 rounded-lg bg-[#18181B] border border-zinc-700 hover:border-zinc-500 text-xs font-medium text-zinc-100 inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
                              >
                                <span>Open Brief</span>
                                <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    {/* 3. Connected Channels Quick Status */}
                    <section className="rounded-xl studio-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <Radio className="w-4 h-4 text-indigo-400 shrink-0" strokeWidth={1.75} />
                          <h2 className="text-sm font-semibold text-zinc-100">
                            Connected Channels Status
                          </h2>
                          <span className="px-2 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 font-mono-num text-[11px] text-zinc-300">
                            {linkedYoutubeChannels.length} YouTube &middot;{' '}
                            {linkedThemePages.length} TikTok/IG
                          </span>
                        </div>
                        <p className="text-xs text-zinc-400">
                          {connectedChannelsCount > 0
                            ? `Linked pages: ${[
                                ...linkedYoutubeChannels.map((c) => c.handle),
                                ...linkedThemePages.map((p) => p.handle),
                              ]
                                .slice(0, 4)
                                .join(', ')}`
                            : 'Link your YouTube, TikTok, or Instagram clipping pages to verify bio compliance and auto-sync Shorts views.'}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setActiveTab('channels')}
                          className="h-9 px-3.5 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer whitespace-nowrap transition-colors"
                        >
                          Manage Channels
                        </button>
                        <button
                          type="button"
                          disabled={syncingOverview}
                          onClick={() => void handleOverviewSyncShortsAndViews()}
                          className="h-9 px-3.5 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white disabled:opacity-50 text-xs font-medium inline-flex items-center gap-1.5 shadow-sm cursor-pointer whitespace-nowrap transition-colors"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${
                              syncingOverview ? 'animate-spin' : ''
                            }`}
                            strokeWidth={1.75}
                          />
                          <span>
                            {syncingOverview ? 'Syncing...' : 'Sync Shorts & Views'}
                          </span>
                        </button>
                      </div>
                    </section>
                  </div>
                ) : (
                  <div className="space-y-6">
                    <CampaignRulesPanel
                      campaign={activeCampaign}
                      clipperDna={user.clipperDna}
                      onOpenCookieSettings={() => setCookieModalOpen(true)}
                      onOpenChannels={() => setActiveTab('channels')}
                      onGenerateViralHooks={handleInstantGenerateViralHooks}
                      onXRayTopClip={(video) => void handleXRayClip(video)}
                      isWatched={isActiveCampaignWatched}
                      onToggleWatch={() => void handleToggleWatchActive()}
                      watchingBusy={watchingBusy}
                      isPro={isPro}
                      onOpenUpgrade={() => setPricingModalOpen(true)}
                    />
                    <Top5VideosPanel
                      campaign={activeCampaign}
                      onAnalyzeHook={handleAnalyzeHookFromVideo}
                      onXRayClip={(video) => void handleXRayClip(video)}
                    />
                  </div>
                ))}

              {activeTab === 'studio' && (
                <HookCapCutStudioTab
                  campaign={activeCampaign}
                  clipperDna={user.clipperDna}
                  initialFocusVideoUrl={studioFocusVideoUrl}
                  initialCustomAngle={studioSeedAngle}
                  autoGenerateTrigger={studioAutoGenerateSeq}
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

              {activeTab === 'radar' && (
                <CampaignRadarTab
                  campaigns={campaigns}
                  featuredCampaigns={featuredCampaigns}
                  activeCampaign={activeCampaign}
                  watchedSlugs={user.watchedCampaignSlugs || []}
                  clipperDna={user.clipperDna}
                  onboardingProfile={user.onboardingProfile}
                  isAdmin={Boolean(user.is_admin)}
                  analyzing={analyzing}
                  onOpenBrief={(selected) => {
                    setActiveCampaignId(selected.id);
                    setCampaignUrl(selected.url);
                    setActiveTab('brief');
                  }}
                  onAnalyzeUrl={(url) => {
                    setCampaignUrl(url);
                    void analyzeCampaignUrl(url);
                  }}
                  onBatchCampaignsAnalyzed={handleBatchCampaignsAnalyzed}
                  onUserUpdated={(updatedUser) => {
                    if (updatedUser?.id) setUser(updatedUser);
                  }}
                />
              )}

              {activeTab === 'channels' && (
                <ConnectedChannelsTab
                  user={user}
                  campaigns={campaigns}
                  activeCampaign={activeCampaign}
                  trackedClips={trackerPayload?.clips || []}
                  onUserUpdated={(u) => {
                    if (u?.id) setUser(u);
                  }}
                  onClipImported={handleTrackerUpdated}
                  onOpenUpgrade={() => setPricingModalOpen(true)}
                />
              )}

              {activeTab === 'my_clips' && (
                <MyClipsAndSavedTab
                  campaigns={campaigns}
                  activeCampaign={activeCampaign}
                  user={user}
                  hasConnectedYouTube={linkedYoutubeChannels.length > 0}
                  initialTracker={trackerPayload}
                  onUserUpdated={(u) => {
                    if (u?.id) setUser(u);
                  }}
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
                  onTrackerUpdated={handleTrackerUpdated}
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
          onUserUpdated={(u) => {
            if (u?.id) setUser(u);
          }}
        />
      )}

      <LeaderboardModal
        user={user}
        isOpen={leaderboardModalOpen}
        onClose={() => setLeaderboardModalOpen(false)}
        onUserUpdated={(u) => {
          if (u?.id) setUser(u);
        }}
        tracker={trackerPayload}
        onLogNewClip={() => {
          setLeaderboardModalOpen(false);
          setViewingLanding(false);
          setActiveTab('my_clips');
        }}
      />

      {user && (
        <AccountSettingsModal
          open={accountModalOpen}
          user={user}
          onClose={() => setAccountModalOpen(false)}
          onUserUpdated={(u: PublicUser) => {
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
          else if (tabId === 'radar') setActiveTab('radar');
          else if (tabId === 'channels') setActiveTab('channels');
          else if (tabId === 'clips' || tabId === 'my_clips') {
            setActiveTab('my_clips');
          }
        }}
        onOpenUpgrade={() => setPricingModalOpen(true)}
        onOpenReferral={() => setReferralModalOpen(true)}
        onOpenAccount={() => setAccountModalOpen(true)}
        onOpenSupport={() => setSupportWidgetOpen(true)}
      />
      <SupportWidget
        user={user}
        isOpen={supportWidgetOpen}
        onOpenChange={setSupportWidgetOpen}
      />

      <WinnerXRayModal
        open={xrayOpen}
        video={xrayVideo}
        campaign={activeCampaign}
        loading={xrayLoading}
        error={xrayError}
        quotaExceeded={xrayQuotaExceeded}
        result={xrayResult}
        isPro={isPro}
        remainingDailyScans={
          xrayRemainingScans !== null
            ? xrayRemainingScans
            : user.xrayUsageDate === new Date().toISOString().slice(0, 10)
            ? Math.max(0, 2 - (user.xrayUsageCount ?? 0))
            : 2
        }
        onClose={() => setXrayOpen(false)}
        onSendToHookStudio={handleSendXRayToHookStudio}
        onOpenUpgrade={() => setPricingModalOpen(true)}
      />

      <SliceCopilotDock
        user={user}
        activeTab={activeTab}
        activeCampaign={activeCampaign}
        trackerPayload={trackerPayload}
        onNavigateTab={(tabId) => {
          setActiveTab(tabId);
        }}
        onRunAuditQuick={() => setActiveTab('shield')}
        onGenerateHooksQuick={handleInstantGenerateViralHooks}
        onOpenPricing={() => setPricingModalOpen(true)}
      />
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
