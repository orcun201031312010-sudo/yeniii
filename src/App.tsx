import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  AlertCircle,
  ChevronDown,
  Cookie,
  Home,
  Link2,
  Loader2,
  LogOut,
  RefreshCw,
  Search,
  Shield,
} from 'lucide-react';
import type { Campaign, PublicUser } from '../shared/types';
import { api, getAuthToken, setAuthToken } from './lib/api';
import {
  auth,
  signOutFirebase,
  syncUserProfileToFirestore,
  testFirestoreConnection,
} from './lib/firebase';
import { AdminAccessModal } from './components/AdminAccessModal';
import { AdminPanelModal } from './components/AdminPanelModal';
import { AuthScreen } from './components/AuthScreen';
import { CampaignRulesPanel } from './components/CampaignRulesPanel';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingPage } from './components/LandingPage';
import { OfflineIndicator } from './components/PWAInstallButton';
import { SettingsModal } from './components/SettingsModal';
import { Top5VideosPanel } from './components/Top5VideosPanel';
import { ToastProvider, useToast } from './components/ui/ToastStack';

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

  const [cookieModalOpen, setCookieModalOpen] = useState(false);
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [adminAccessOpen, setAdminAccessOpen] = useState(false);
  const [hasActiveSession, setHasActiveSession] = useState<boolean>(false);

  const [viewingLanding, setViewingLanding] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register'>('login');
  const [pendingHeroUrl, setPendingHeroUrl] = useState<string | null>(null);

  const loadWorkspaceData = useCallback(async () => {
    try {
      const [campRes, sessionRes] = await Promise.all([
        api.listCampaigns(),
        api.getCrSessionStatus().catch(() => null),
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
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : 'Failed to load saved campaigns.'
      );
    }
  }, []);

  useEffect(() => {
    testFirestoreConnection();
    let cancelled = false;

    const params = new URLSearchParams(window.location.search);
    const autostart = params.get('autostart') === '1';

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser) {
        try {
          const idToken = await fbUser.getIdToken();
          if (!idToken) {
            throw new Error('Google session token could not be refreshed.');
          }
          const exchanged = await api.exchangeFirebaseToken(idToken);
          if (!exchanged?.token || !exchanged?.user?.id) {
            throw new Error('Sign-in failed to return a valid user profile.');
          }
          if (cancelled) return;
          setAuthToken(exchanged.token);
          setUser(exchanged.user);
          setAuthError(null);
          await syncUserProfileToFirestore(exchanged.user);
          if (!cancelled) setBooting(false);
          return;
        } catch (err) {
          if (cancelled) return;
          setAuthToken(null);
          setUser(null);
          await signOutFirebase();
          setAuthError(
            err instanceof Error
              ? err.message
              : 'Unable to restore your Google session. Please sign in again.'
          );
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
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const userId = user?.id ?? null;

  useEffect(() => {
    if (userId) {
      loadWorkspaceData();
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
          pushToast({
            kind: 'success',
            title: 'Campaign Extracted',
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

  async function handleSignOut() {
    await signOutFirebase();
    setAuthToken(null);
    setAuthError(null);
    setUser(null);
    setCampaigns([]);
    setActiveCampaignId(null);
    setCampaignUrl('');
    setPendingHeroUrl(null);
    setViewingLanding(false);
    setWorkspaceError(null);
  }

  if (booting) {
    return (
      <div className="min-h-screen bg-[#090D16] text-[#FAFAFA] flex items-center justify-center gap-2.5 text-sm">
        <Loader2 className="w-4 h-4 animate-spin text-[#06B6D4]" />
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

  return (
    <div className="min-h-screen bg-[#09090B] text-[#FAFAFA] flex flex-col">
      <OfflineIndicator />

      {/* Top Bar */}
      <header className="border-b border-white/10 bg-[#09090B]/95 backdrop-blur-md sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setViewingLanding(true)}
              title="Back to Home"
              className="flex items-center gap-2 shrink-0 hover:opacity-85 transition-opacity cursor-pointer"
            >
              <div className="w-7 h-7 rounded-lg bg-[#06B6D4]/15 border border-[#06B6D4]/35 flex items-center justify-center text-[#06B6D4] font-display font-bold text-xs">
                C
              </div>
              <span className="font-display font-bold text-sm tracking-tight text-[#FAFAFA]">
                Clipfy
              </span>
            </button>

            <button
              type="button"
              onClick={() => setViewingLanding(true)}
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/[0.05] transition-colors cursor-pointer whitespace-nowrap shrink-0"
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
                  className="appearance-none bg-[#121216] hover:bg-white/[0.06] border border-white/10 rounded-lg pl-3 pr-8 py-1.5 text-xs font-medium text-[#FAFAFA] truncate max-w-[180px] sm:max-w-xs cursor-pointer focus:outline-none focus:border-[#06B6D4]"
                >
                  {campaigns.map((c) => (
                    <option
                      key={c.id}
                      value={c.id}
                      className="bg-[#121216] text-[#FAFAFA]"
                    >
                      {c.title}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-[#A1A1AA] pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (user.is_admin || user.isModerator) {
                  setAdminModalOpen(true);
                } else {
                  setAdminAccessOpen(true);
                }
              }}
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                user.is_admin || user.isModerator
                  ? 'bg-[#06B6D4]/12 border-[#06B6D4]/35 text-[#06B6D4] hover:bg-[#06B6D4]/20'
                  : 'bg-[#121216] border-white/10 text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/[0.06]'
              }`}
            >
              <Shield className="w-3.5 h-3.5" />
              <span>Admin</span>
            </button>

            <button
              type="button"
              onClick={() => setCookieModalOpen(true)}
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                hasActiveSession || user.personalCrStatus === 'connected'
                  ? 'bg-[#10B981]/10 border-[#10B981]/30 text-[#10B981] hover:bg-[#10B981]/15'
                  : 'bg-[#121216] border-white/10 text-[#FAFAFA] hover:bg-white/[0.06]'
              }`}
            >
              <Cookie className="w-3.5 h-3.5" />
              <span>
                {hasActiveSession || user.personalCrStatus === 'connected'
                  ? 'Session Active'
                  : 'Session Cookie'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleSignOut}
              aria-label="Sign out"
              className="px-2.5 py-1.5 rounded-lg bg-[#121216] hover:bg-white/[0.06] border border-white/10 text-xs text-[#A1A1AA] hover:text-[#FAFAFA] flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Step 1: Campaign URL Input */}
        <section
          aria-label="Campaign URL Input"
          className="rounded-xl bg-[#121216] border border-white/10 p-4 sm:p-5 space-y-3"
        >
          <form
            onSubmit={handleAnalyzeSubmit}
            className="flex flex-col sm:flex-row gap-2.5"
          >
            <div className="relative flex-1">
              <Link2 className="w-4 h-4 text-[#71717A] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="url"
                required
                value={campaignUrl}
                onChange={(e) => setCampaignUrl(e.target.value)}
                placeholder="https://contentrewards.com/c/campaigns/..."
                aria-label="Content Rewards campaign URL"
                className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-[#09090B] border border-white/10 focus:border-[#06B6D4] focus:outline-none text-sm text-[#FAFAFA] placeholder:text-[#71717A]"
              />
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="submit"
                disabled={analyzing || refreshing || !campaignUrl.trim()}
                className="flex-1 sm:flex-initial px-5 py-2.5 rounded-lg bg-[#06B6D4] hover:bg-[#0891B2] disabled:opacity-50 text-[#09090B] text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                {analyzing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Search className="w-4 h-4" />
                )}
                <span>{analyzing ? 'Extracting...' : 'Analyze Campaign'}</span>
              </button>

              {activeCampaign && (
                <button
                  type="button"
                  onClick={handleForceRefresh}
                  disabled={analyzing || refreshing}
                  title="Bypass cache and re-fetch rules and Top 5 videos"
                  className="px-3.5 py-2.5 rounded-lg bg-[#09090B] hover:bg-white/[0.06] disabled:opacity-50 border border-white/10 text-xs font-medium text-[#FAFAFA] flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 text-[#06B6D4] ${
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
              className="p-3.5 rounded-lg bg-[#F43F5E]/10 border border-[#F43F5E]/30 flex flex-wrap items-center justify-between gap-3 text-xs text-[#F43F5E]"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{workspaceError}</span>
              </div>
              {isCookieGateError && (
                <button
                  type="button"
                  onClick={() => setCookieModalOpen(true)}
                  className="px-3 py-1.5 rounded-lg bg-[#F43F5E]/20 hover:bg-[#F43F5E]/30 border border-[#F43F5E]/40 text-xs font-semibold text-[#FAFAFA] cursor-pointer"
                >
                  Update Session Cookie
                </button>
              )}
            </div>
          )}
        </section>

        {/* Loading State */}
        {analyzing ? (
          <div className="rounded-xl bg-[#121216] border border-white/10 p-10 text-center space-y-3">
            <Loader2 className="w-6 h-6 animate-spin text-[#06B6D4] mx-auto" />
            <p className="text-sm font-medium text-[#FAFAFA]">
              Extracting campaign rules, reading linked docs, and searching Top 5 videos...
            </p>
            <p className="text-xs text-[#71717A]">
              Checking TikTok, YouTube Shorts, and Instagram Reels against campaign rules and start date.
            </p>
          </div>
        ) : !activeCampaign ? (
          <div className="rounded-xl bg-[#121216] border border-white/10 p-10 text-center space-y-3">
            <h1 className="text-base sm:text-lg font-bold text-[#FAFAFA]">
              Paste a Content Rewards Campaign Link
            </h1>
            <p className="text-xs sm:text-sm text-[#A1A1AA] max-w-xl mx-auto leading-relaxed">
              Clipfy uses your backend session cookie to get past the Join Campaign gate, extracts verbatim rules, linked Notion/Google Docs, mandatory hashtags, and the campaign start date, then returns the Top 5 highest-viewed matching videos.
            </p>
          </div>
        ) : (
          <ErrorBoundary>
            {/* Step 2: Exact Campaign Rules & Requirements */}
            <CampaignRulesPanel
              campaign={activeCampaign}
              onOpenCookieSettings={() => setCookieModalOpen(true)}
            />

            {/* Step 3: Top 5 Videos */}
            <Top5VideosPanel campaign={activeCampaign} />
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
