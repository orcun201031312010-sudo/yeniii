import type {
  ActivationChecklistState,
  ActivationChecklistSummary,
  ActivationStepId,
  ActivityItem,
  AdminAuditFeedItem,
  AdminLedgerItem,
  AdminOverview,
  AdminPayoutReviewItem,
  AdminSystemHealthResponse,
  AdminTelemetrySummary,
  BatchScanResponse,
  Campaign,
  CampaignRules,
  CandidateVideo,
  CaptionVariationItem,
  ChannelKit,
  ClipperDNA,
  ConnectedYouTubeChannel,
  CookieHealthCheckResult,
  CreditLedgerEntry,
  CreditWallet,
  DiscoverCampaignsResponse,
  FeaturedCampaignItem,
  FolderInspectResult,
  GlobalAnnouncement,
  HighIntentFreeUser,
  HookAndBlueprintStudioResult,
  LeaderboardLeague,
  LeaderboardResponse,
  MaintenanceConfig,
  MaintenanceMode,
  PlanTier,
  PreflightCheckInput,
  PreflightResult,
  PromoCode,
  PromoValidationResult,
  PublicAuditFeedItem,
  PublicBotSessionEntry,
  PublicMaintenanceStatus,
  PublicReviewsResponse,
  PublicUser,
  PublicVerifiedReview,
  PublishedClip,
  PublishedClipStatus,
  PulseFeedResponse,
  RadarCampaign,
  RejectionShieldResult,
  RemixBlueprint,
  RemixDefaults,
  RemixJob,
  SharedCampaignSnapshot,
  SliceChatRequest,
  SliceChatResponse,
  SocialThemePage,
  SupportChatMessage,
  SupportThread,
  SupportTicket,
  UserCreditsResponse,
  UserNotification,
  WinnerXRayResult,
  WorkspaceMetaPayload,
  YouTubeTimestampsResult,
} from '../../shared/types';
import { compressReceiptImage } from './imageCompression';

const AUTH_STORAGE_KEY = 'clipfy_auth_token';

function readStoredToken(): string | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(AUTH_STORAGE_KEY) : null;
  } catch {
    return null;
  }
}

let inMemoryAuthToken: string | null = readStoredToken();

export function setAuthToken(token: string | null): void {
  inMemoryAuthToken = token;
  try {
    if (typeof window !== 'undefined') {
      if (token) {
        window.localStorage.setItem(AUTH_STORAGE_KEY, token);
      } else {
        window.localStorage.removeItem(AUTH_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage quota or iframe restrictions
  }
}

export function getAuthToken(): string | null {
  if (!inMemoryAuthToken) {
    inMemoryAuthToken = readStoredToken();
  }
  return inMemoryAuthToken;
}

async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (inMemoryAuthToken) {
    headers.set('Authorization', `Bearer ${inMemoryAuthToken}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const resp = await fetch(path, {
    ...options,
    headers,
  });

  const contentType = resp.headers.get('content-type') || '';
  const rawText = await resp.text();
  let data: (T & { error?: string; code?: string; retryAfterSeconds?: number }) | null = null;
  if (rawText.trim()) {
    try {
      data = JSON.parse(rawText) as T & { error?: string; code?: string; retryAfterSeconds?: number };
    } catch {
      data = null;
    }
  }

  if (!resp.ok) {
    const isHtml =
      contentType.includes('text/html') ||
      rawText.includes('<html') ||
      rawText.includes('<!doctype') ||
      rawText.includes('<!DOCTYPE');
    const diagnostic = isHtml
      ? `API endpoint unreachable (HTTP ${resp.status})`
      : rawText.trim()
      ? rawText.trim().slice(0, 140)
      : `HTTP ${resp.status}`;
    const err = new Error(
      data?.error || diagnostic
    ) as Error & { status?: number; code?: string; retryAfterSeconds?: number };
    err.status = resp.status;
    const maybeCode = data?.code;
    if (typeof maybeCode === 'string') {
      err.code = maybeCode;
    }
    const maybeRetry = data?.retryAfterSeconds;
    if (typeof maybeRetry === 'number' && Number.isFinite(maybeRetry)) {
      err.retryAfterSeconds = maybeRetry;
    }
    throw err;
  }
  if (!data || typeof data !== 'object') {
    const isHtml =
      contentType.includes('text/html') ||
      rawText.includes('<html') ||
      rawText.includes('<!doctype') ||
      rawText.includes('<!DOCTYPE');
    if (isHtml) {
      throw new Error(`API endpoint unreachable (HTTP ${resp.status}). Please try again.`);
    }
    const diagnostic = rawText.trim() ? rawText.trim().slice(0, 160) : `HTTP ${resp.status} (Empty)`;
    throw new Error(`HTTP ${resp.status}: ${diagnostic}`);
  }
  return data;
}

function assertAuthSessionPayload(
  data: { token?: string; user?: PublicUser; error?: string } | null | undefined,
  fallbackError: string
): { token: string; user: PublicUser } {
  if (!data?.user?.id || !data?.token) {
    throw new Error(data?.error || fallbackError);
  }
  return { token: data.token, user: data.user };
}

export interface TrackerClipItem extends PublishedClip {
  campaignBudgetPercent?: number;
  campaignBudgetRemaining?: number | null;
  adminBudgetStatus?: string;
  budgetBurnWarning?: boolean;
}

export interface PlatformEarningsBreakdownItem {
  platform: 'tiktok' | 'youtube' | 'instagram';
  label: string;
  earnings: number;
  views: number;
  clipCount: number;
  sharePercent: number;
}

export interface TrackerPayload {
  clips: TrackerClipItem[];
  totalEstimatedEarnings: number;
  totalViews: number;
  hasLowBudgetWarning: boolean;
  monthlyGoalUsd?: number;
  verifiedPaidTotal?: number;
  approvedTotal?: number;
  pendingReviewTotal?: number;
  approvedPendingTotal?: number;
  progressPercent?: number;
  pipelineProgressPercent?: number;
  platformBreakdown?: PlatformEarningsBreakdownItem[];
}

export interface SyncYouTubeClipsResponse extends TrackerPayload {
  syncedCount: number;
  autoImportedCount: number;
  user?: PublicUser;
}

export interface HookVariationResponse {
  hooks: {
    tone: 'curiosity' | 'direct_benefit' | 'storytime';
    label: string;
    hookText: string;
    compliantCaption: string;
  }[];
  targetLanguage: string;
  modelUsed: string;
}

export const api = {
  bootstrapStatus: () =>
    apiRequest<{ hasUsers: boolean }>('/api/auth/bootstrap-status'),
  demoAdminLogin: async () =>
    assertAuthSessionPayload(
      await apiRequest<{ token?: string; user?: PublicUser; error?: string }>(
        '/api/auth/demo-admin',
        { method: 'POST' }
      ),
      'Demo admin sign-in did not return a valid session.'
    ),
  register: async (payload: {
    name: string;
    email: string;
    password: string;
    refCode?: string;
    referralCode?: string;
  }) =>
    assertAuthSessionPayload(
      await apiRequest<{ token?: string; user?: PublicUser; error?: string }>(
        '/api/auth/register',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      ),
      'Registration did not return a valid session.'
    ),
  login: async (payload: { email: string; password: string }) =>
    assertAuthSessionPayload(
      await apiRequest<{ token?: string; user?: PublicUser; error?: string }>(
        '/api/auth/login',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      ),
      'Sign-in did not return a valid session.'
    ),
  me: async () => {
    const data = await apiRequest<{ user?: PublicUser; error?: string }>(
      '/api/auth/me'
    );
    if (!data?.user?.id) {
      throw new Error(data?.error || 'Session user profile is unavailable.');
    }
    return { user: data.user };
  },

  getPublicAuditFeed: () =>
    apiRequest<{ feed: PublicAuditFeedItem[]; foundingSpotsClaimed?: number }>('/api/public/audit-feed'),
  getPublicReviews: () =>
    apiRequest<PublicReviewsResponse>('/api/public/reviews'),
  submitVerifiedReview: (payload: {
    rating: number;
    platformNiche: string;
    quote: string;
    resultTag?: string;
    privacyMode: 'public' | 'masked';
  }) =>
    apiRequest<{
      review: PublicVerifiedReview;
      reviews: PublicVerifiedReview[];
      metrics: PublicReviewsResponse['metrics'];
    }>('/api/reviews', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listCampaigns: () => apiRequest<{ campaigns: Campaign[] }>('/api/campaigns'),
  getWorkspaceMeta: () =>
    apiRequest<WorkspaceMetaPayload>('/api/campaigns/workspace-meta'),
  getCampaignRadar: () =>
    apiRequest<{ radarCampaigns: RadarCampaign[] }>('/api/campaigns/radar'),
  discoverCampaigns: (refresh = false) =>
    apiRequest<DiscoverCampaignsResponse>(
      refresh ? '/api/campaigns/discover?refresh=true' : '/api/campaigns/discover'
    ),
  toggleWatchSlug: (slug: string) =>
    apiRequest<{ watched: boolean; watchedCampaignSlugs: string[]; user: PublicUser }>(
      '/api/campaigns/watch-slug',
      {
        method: 'POST',
        body: JSON.stringify({ slug }),
      }
    ),
  discoverPublicRadar: () =>
    apiRequest<{ radarCampaigns: RadarCampaign[]; discoveredNewCount: number }>(
      '/api/campaigns/radar/discover',
      { method: 'POST' }
    ),
  createCampaignSnapshot: (campaignId: string) =>
    apiRequest<{ token: string; snapshot: SharedCampaignSnapshot }>(
      '/api/snapshots',
      {
        method: 'POST',
        body: JSON.stringify({ campaignId }),
      }
    ),
  getPublicSnapshot: (token: string) =>
    apiRequest<{ snapshot: SharedCampaignSnapshot }>(
      `/api/public/snapshots/${encodeURIComponent(token)}`
    ),
  analyzeCampaign: (url: string, forceRefresh = false) =>
    apiRequest<{ campaign: Campaign; cached?: boolean; user?: PublicUser }>(
      '/api/campaigns/analyze',
      {
        method: 'POST',
        body: JSON.stringify({ url, forceRefresh }),
      }
    ),
  analyzeBatch: (urls: string[], forceRefresh = false) =>
    apiRequest<BatchScanResponse>('/api/analyze-batch', {
      method: 'POST',
      body: JSON.stringify({ urls, forceRefresh }),
    }),
  analyzeRawBrief: (payload: {
    rawText?: string;
    imageBase64?: string;
    imageMimeType?: string;
    sourceUrl?: string;
    runDiscovery?: boolean;
  }) =>
    apiRequest<{
      ok: boolean;
      sourceMode?: string;
      campaign: Campaign;
      user?: PublicUser;
    }>('/api/analyze-raw', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  rerunCampaign: (id: string) =>
    apiRequest<{ campaign: Campaign }>(`/api/campaigns/${id}/rerun`, {
      method: 'POST',
    }),
  reverifyCampaign: (id: string) =>
    apiRequest<{ campaign: Campaign }>(`/api/campaigns/${id}/reverify`, {
      method: 'POST',
    }),
  addManualVideo: (id: string, videoUrl: string) =>
    apiRequest<{ campaign: Campaign }>(`/api/campaigns/${id}/add-video`, {
      method: 'POST',
      body: JSON.stringify({ videoUrl }),
    }),
  preflightCheck: (id: string, input: PreflightCheckInput) =>
    apiRequest<{ result: PreflightResult }>(
      `/api/campaigns/${id}/preflight-check`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),
  generateHookStudio: (
    id: string,
    payload: { customAngle?: string; focusVideoUrl?: string; forceRefresh?: boolean }
  ) =>
    apiRequest<{
      studio: HookAndBlueprintStudioResult;
      cached?: boolean;
      tailoredToDna?: boolean;
      user?: PublicUser;
    }>(
      `/api/campaigns/${id}/hook-studio`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  findYouTubeTimestamps: (payload: {
    youtubeUrl: string;
    campaignId?: string;
    forceRefresh?: boolean;
  }) =>
    apiRequest<{ result: YouTubeTimestampsResult; cached?: boolean }>(
      '/api/timestamps',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  inspectFolder: (payload: {
    folderUrl: string;
    campaignId?: string;
    forceRefresh?: boolean;
  }) =>
    apiRequest<{ result: FolderInspectResult; cached?: boolean }>(
      '/api/inspect-folder',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  toggleWatchCampaign: (id: string) =>
    apiRequest<{ watched: boolean; watchedCampaignSlugs: string[]; user: PublicUser }>(
      `/api/campaigns/${id}/watch`,
      { method: 'POST' }
    ),
  runRejectionShield: (
    id: string,
    payload: {
      draftCaption: string;
      bioUrl: string;
      durationAndFormatNotes: string;
      platform?: 'TikTok' | 'YouTube Shorts' | 'Instagram Reels';
    }
  ) =>
    apiRequest<{ audit: RejectionShieldResult; user?: PublicUser }>(
      `/api/campaigns/${id}/rejection-shield`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  togglePinCampaign: (id: string, isPinned?: boolean) =>
    apiRequest<{ campaign: Campaign }>(`/api/campaigns/${id}/pin`, {
      method: 'PATCH',
      body: JSON.stringify(
        typeof isPinned === 'boolean' ? { isPinned } : {}
      ),
    }),
  deleteSavedCampaign: (id: string) =>
    apiRequest<{ deletedId: string }>(`/api/campaigns/${id}`, {
      method: 'DELETE',
    }),

  resolveMp4: (sourceVideoUrl: string, directMp4Url?: string) =>
    apiRequest<{
      resolved: boolean;
      mp4Url?: string;
      stepUsed: string;
      reason?: string;
    }>('/api/remix/resolve-mp4', {
      method: 'POST',
      body: JSON.stringify({ sourceVideoUrl, directMp4Url }),
    }),

  uploadMp4: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return apiRequest<{ mp4Url: string; fileName: string; sizeBytes: number }>(
      '/api/remix/upload-mp4',
      {
        method: 'POST',
        body: fd,
      }
    );
  },

  generateRemixHooks: (payload: {
    campaignId: string;
    sourceVideoUrl?: string;
    customHook?: string;
    hookCount?: 1 | 3;
    targetLanguage?: string;
  }) =>
    apiRequest<HookVariationResponse>('/api/remix/generate-hooks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  startRemix: (payload: {
    campaignId: string;
    sourceVideoUrl: string;
    directMp4Url?: string;
    customHook?: string;
    aspectRatio?: '9:16' | '1:1' | '16:9';
    captionStyle?: 'bold_hormozi' | 'clean_minimal' | 'neon_pop';
    hookTone?: string;
    targetLanguage?: string;
  }) =>
    apiRequest<{ job: RemixJob; user: PublicUser }>('/api/remix/start', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  startBatchRemix: (payload: {
    campaignId: string;
    sourceVideoUrl: string;
    directMp4Url?: string;
    hooks: { hookText: string; tone?: string }[];
    aspectRatio?: '9:16' | '1:1' | '16:9';
    captionStyle?: 'bold_hormozi' | 'clean_minimal' | 'neon_pop';
    targetLanguage?: string;
  }) =>
    apiRequest<{ jobs: RemixJob[]; user: PublicUser }>(
      '/api/remix/batch-start',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  listRemixJobs: () => apiRequest<{ jobs: RemixJob[] }>('/api/remix/jobs'),
  listActivities: () =>
    apiRequest<{ activities: ActivityItem[] }>('/api/activities'),

  copilotChat: (payload: {
    campaignId?: string;
    message: string;
    history: { role: 'user' | 'assistant'; text: string }[];
    highThinking: boolean;
  }) =>
    apiRequest<{ reply: string; modelUsed: string }>('/api/copilot/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  sliceChat: (payload: SliceChatRequest) =>
    apiRequest<SliceChatResponse>('/api/slice/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  analyzeFile: (file: File, prompt: string, campaignId?: string) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('prompt', prompt);
    if (campaignId) fd.append('campaignId', campaignId);
    return apiRequest<{ analysis: string; modelUsed: string }>(
      '/api/copilot/analyze-file',
      {
        method: 'POST',
        body: fd,
      }
    );
  },

  // User Settings, Kits, Blueprints & Credit Ledger
  getUserLedger: () =>
    apiRequest<{
      ledger: CreditLedgerEntry[];
      credits: number;
      totalSpentCredits: number;
    }>('/api/user/ledger'),

  saveChannelKit: (kit: Omit<ChannelKit, 'id'>) =>
    apiRequest<{ user: PublicUser; channelKits: ChannelKit[] }>(
      '/api/settings/channels',
      {
        method: 'POST',
        body: JSON.stringify(kit),
      }
    ),
  updateChannelKit: (id: string, kit: Partial<ChannelKit>) =>
    apiRequest<{ user: PublicUser; channelKits: ChannelKit[] }>(
      `/api/settings/channels/${id}`,
      {
        method: 'PUT',
        body: JSON.stringify(kit),
      }
    ),
  deleteChannelKit: (id: string) =>
    apiRequest<{ user: PublicUser; channelKits: ChannelKit[] }>(
      `/api/settings/channels/${id}`,
      {
        method: 'DELETE',
      }
    ),

  saveBlueprint: (bp: Omit<RemixBlueprint, 'id'>) =>
    apiRequest<{ user: PublicUser; remixBlueprints: RemixBlueprint[] }>(
      '/api/settings/blueprints',
      {
        method: 'POST',
        body: JSON.stringify(bp),
      }
    ),
  updateBlueprint: (id: string, bp: Partial<RemixBlueprint>) =>
    apiRequest<{ user: PublicUser; remixBlueprints: RemixBlueprint[] }>(
      `/api/settings/blueprints/${id}`,
      {
        method: 'PUT',
        body: JSON.stringify(bp),
      }
    ),
  deleteBlueprint: (id: string) =>
    apiRequest<{ user: PublicUser; remixBlueprints: RemixBlueprint[] }>(
      `/api/settings/blueprints/${id}`,
      {
        method: 'DELETE',
      }
    ),

  getCrSessionStatus: () =>
    apiRequest<{
      envCookieConfigured: boolean;
      envCookieStatus: string;
      personalStatus: string;
      personalSummary?: string;
      sharedBotStatus: string;
      sharedBotSummary?: string;
      hasActiveSession: boolean;
    }>('/api/settings/cr-session'),
  saveCrCookies: (rawCookies: string) =>
    apiRequest<{
      user: PublicUser;
      verificationStatus: string;
      message: string;
    }>('/api/settings/cr-cookies', {
      method: 'POST',
      body: JSON.stringify({ rawCookies }),
    }),
  clearCrCookies: () =>
    apiRequest<{ user: PublicUser }>('/api/settings/cr-cookies', {
      method: 'DELETE',
    }),
  saveCrayoKey: (payload: { apiKey?: string; baseUrl?: string } | string) =>
    apiRequest<{ user: PublicUser }>('/api/settings/crayo-key', {
      method: 'POST',
      body: JSON.stringify(
        typeof payload === 'string' ? { apiKey: payload } : payload
      ),
    }),
  testCrayoKey: (payload?: { apiKey?: string; baseUrl?: string }) =>
    apiRequest<{
      ok: boolean;
      message: string;
      baseUrl?: string;
      account?: { id?: string; name?: string; email?: string; plan?: string };
      credits?: {
        export?: number;
        voiceover?: number;
        image?: number;
        video?: number;
      };
    }>('/api/settings/crayo-test', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  saveRemixDefaults: (defaults: RemixDefaults) =>
    apiRequest<{ user: PublicUser }>('/api/settings/remix-defaults', {
      method: 'PUT',
      body: JSON.stringify(defaults),
    }),

  // Published Clips & Live Earnings Tracker
  listTrackerClips: () => apiRequest<TrackerPayload>('/api/clips'),
  addTrackerClip: (payload: {
    campaignId: string;
    channelKitId?: string;
    postUrl: string;
    initialViews?: number;
    status?: PublishedClipStatus;
    notes?: string;
  }) =>
    apiRequest<TrackerPayload & { clip?: PublishedClip; clips?: PublishedClip[]; user?: PublicUser }>('/api/clips', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateTrackerClip: (
    id: string,
    payload: {
      views?: number;
      status?: PublishedClipStatus;
      notes?: string;
    }
  ) =>
    apiRequest<TrackerPayload>(`/api/clips/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  syncTrackerClips: () =>
    apiRequest<TrackerPayload>('/api/tracker/sync', { method: 'POST' }),
  syncYouTubeClips: (payload?: {
    autoImportMatched?: boolean;
    campaignId?: string;
    refreshChannels?: boolean;
  }) =>
    apiRequest<SyncYouTubeClipsResponse>('/api/clips/sync-youtube', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  deleteTrackerClip: (id: string) =>
    apiRequest<TrackerPayload>(`/api/clips/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  updateMonthlyGoal: (monthlyGoalUsd: number) =>
    apiRequest<TrackerPayload & { user?: PublicUser }>('/api/tracker/goal', {
      method: 'PUT',
      body: JSON.stringify({ monthlyGoalUsd }),
    }),
  buildClipperDna: () =>
    apiRequest<{ clipperDna: ClipperDNA; user: PublicUser }>('/api/clipper-dna', {
      method: 'POST',
    }),

  // Connected YouTube Channels, Theme Pages & Anti-Shadowban Caption Spinner
  getChannels: () =>
    apiRequest<{
      connectedYouTubeChannels: ConnectedYouTubeChannel[];
      socialThemePages: SocialThemePage[];
      hasYoutubeKey: boolean;
    }>('/api/channels'),
  connectYouTubeChannel: (handleOrUrl: string) =>
    apiRequest<{
      channel: ConnectedYouTubeChannel;
      connectedYouTubeChannels: ConnectedYouTubeChannel[];
      user: PublicUser;
    }>('/api/channels/connect-youtube', {
      method: 'POST',
      body: JSON.stringify({ handleOrUrl }),
    }),
  syncYouTubeChannel: (channelId: string) =>
    apiRequest<{
      channel: ConnectedYouTubeChannel;
      connectedYouTubeChannels: ConnectedYouTubeChannel[];
      user: PublicUser;
    }>(`/api/channels/youtube/${encodeURIComponent(channelId)}/sync`, {
      method: 'POST',
    }),
  disconnectYouTubeChannel: (channelId: string) =>
    apiRequest<{
      connectedYouTubeChannels: ConnectedYouTubeChannel[];
      user: PublicUser;
    }>(`/api/channels/youtube/${encodeURIComponent(channelId)}`, {
      method: 'DELETE',
    }),
  addSocialThemePage: (payload: {
    platform: 'tiktok' | 'instagram' | 'youtube';
    handle: string;
    name?: string;
    bioUrl?: string;
  }) =>
    apiRequest<{
      page: SocialThemePage;
      socialThemePages: SocialThemePage[];
      user: PublicUser;
    }>('/api/channels/pages', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  toggleThemePagePosted: (id: string, campaignId: string) =>
    apiRequest<{
      page: SocialThemePage;
      posted: boolean;
      socialThemePages: SocialThemePage[];
      user: PublicUser;
    }>(`/api/channels/pages/${encodeURIComponent(id)}/toggle-posted`, {
      method: 'PATCH',
      body: JSON.stringify({ campaignId }),
    }),
  deleteSocialThemePage: (id: string) =>
    apiRequest<{
      socialThemePages: SocialThemePage[];
      user: PublicUser;
    }>(`/api/channels/pages/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  generateCaptionVariations: (payload: {
    campaignId?: string;
    baseCaption?: string;
    platform?: string;
  }) =>
    apiRequest<{ variations: CaptionVariationItem[]; modelUsed: string }>(
      '/api/caption-variations',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  reverseEngineerClip: (payload: {
    clipUrl: string;
    clipTitle: string;
    platform: string;
    views: number;
    viewsPerDay: number;
    campaignId?: string;
    campaignTitle?: string;
    campaignRules?: Partial<CampaignRules>;
  }) =>
    apiRequest<{
      result: WinnerXRayResult;
      remainingDailyScans: number | null;
      dailyLimit: number | null;
      modelUsed: string;
      user?: PublicUser;
    }>('/api/reverse-engineer', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Advanced Admin Control Center
  adminOverview: () => apiRequest<AdminOverview>('/api/admin/overview'),
  adminAdjustCredits: (userId: string, delta: number, note?: string) =>
    apiRequest<{ user: PublicUser }>(`/api/admin/users/${userId}/credits`, {
      method: 'PATCH',
      body: JSON.stringify({ delta, note }),
    }),
  adminUpdateRole: (
    userId: string,
    payload: { is_admin?: boolean; isModerator?: boolean }
  ) =>
    apiRequest<{ user: PublicUser }>(`/api/admin/users/${userId}/role`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  adminSaveIntegrations: (payload: {
    youtubeApiKey?: string;
    apifyApiToken?: string;
    geminiApiKey?: string;
    apifyMp4ActorId?: string;
    researchCooldownSeconds?: number;
    whopMonthlyCheckoutUrl?: string;
    whopYearlyCheckoutUrl?: string;
    whopAgencyCheckoutUrl?: string;
    whopWebhookSecret?: string;
  }) =>
    apiRequest<{ ok: boolean }>('/api/admin/integrations', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  adminUpdateCooldown: (researchCooldownSeconds: number) =>
    apiRequest<{ researchCooldownSeconds: number }>('/api/admin/cooldown', {
      method: 'PUT',
      body: JSON.stringify({ researchCooldownSeconds }),
    }),
  adminAddBot: (label: string, rawCookies: string) =>
    apiRequest<{ botPool: PublicBotSessionEntry[]; message: string }>(
      '/api/admin/bots',
      {
        method: 'POST',
        body: JSON.stringify({ label, rawCookies }),
      }
    ),
  adminDeleteBot: (id: string) =>
    apiRequest<{ botPool: PublicBotSessionEntry[] }>(`/api/admin/bots/${id}`, {
      method: 'DELETE',
    }),
  adminHealthCheckBots: () =>
    apiRequest<{ botPool: PublicBotSessionEntry[]; checkedCount: number }>(
      '/api/admin/bots/health-check',
      { method: 'POST' }
    ),
  adminSaveBotSession: (rawCookies: string) =>
    apiRequest<{
      botStatus: string;
      botCookieSummary: string;
      botStatusMessage: string;
    }>('/api/admin/bot-session', {
      method: 'POST',
      body: JSON.stringify({ rawCookies }),
    }),
  adminToggleAutoJoin: (enabled: boolean) =>
    apiRequest<{ auto_join_enabled: boolean }>(
      '/api/admin/bot-session/toggle',
      {
        method: 'PUT',
        body: JSON.stringify({ enabled }),
      }
    ),
  adminOverrideCampaign: (
    campaignId: string,
    payload: {
      adminPinnedNote?: string;
      adminOverrideHashtags?: string[] | string;
      adminBudgetStatus?: string;
      budgetRemaining?: number;
      budgetRemainingPercent?: number;
      cpmRate?: number;
      maxPayoutPerClip?: number;
    }
  ) =>
    apiRequest<{ campaign: Campaign; cachedCampaigns: RadarCampaign[] }>(
      `/api/admin/campaigns/${campaignId}/override`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  adminCreateUser: (payload: {
    name: string;
    email: string;
    password: string;
    credits?: number;
    role?: 'admin' | 'moderator' | 'creator';
  }) =>
    apiRequest<{ user: PublicUser }>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  adminResetUserPassword: (userId: string, password: string) =>
    apiRequest<{ ok: boolean; user: PublicUser }>(
      `/api/admin/users/${userId}/password`,
      {
        method: 'PATCH',
        body: JSON.stringify({ password }),
      }
    ),
  adminDeleteUser: (userId: string) =>
    apiRequest<{ deletedId: string }>(`/api/admin/users/${userId}`, {
      method: 'DELETE',
    }),
  adminClearIntegrationKey: (
    provider: 'youtube' | 'apify' | 'gemini' | 'whop' | 'all'
  ) =>
    apiRequest<{ ok: boolean }>(`/api/admin/integrations/${provider}`, {
      method: 'DELETE',
    }),
  adminDeleteCampaign: (campaignId: string) =>
    apiRequest<{ deletedCount: number; cachedCampaigns: RadarCampaign[] }>(
      `/api/admin/campaigns/${campaignId}`,
      {
        method: 'DELETE',
      }
    ),
  adminClearCache: (scope: 'videos_only' | 'all' = 'videos_only') =>
    apiRequest<{
      ok: boolean;
      scope: string;
      clearedCampaigns: number;
      clearedVideoBuckets: number;
      cachedCampaigns: RadarCampaign[];
    }>('/api/admin/cache/clear', {
      method: 'POST',
      body: JSON.stringify({ scope }),
    }),
  adminManageUser: (
    userId: string,
    payload: { planTier?: PlanTier; suspended?: boolean; resetUsage?: boolean }
  ) =>
    apiRequest<{ user: PublicUser }>(`/api/admin/users/${userId}/manage`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  adminTestCookieHealth: (testUrl?: string) =>
    apiRequest<{ cookieHealth: CookieHealthCheckResult }>(
      '/api/admin/cookie-health/test',
      {
        method: 'POST',
        body: JSON.stringify(testUrl ? { testUrl } : {}),
      }
    ),
  adminUpdateCookieHealth: (rawCookies: string) =>
    apiRequest<{
      ok: boolean;
      cookieHealth: CookieHealthCheckResult;
      botStatus: string;
      botCookieSummary: string;
      message: string;
    }>('/api/admin/cookie-health/update', {
      method: 'POST',
      body: JSON.stringify({ rawCookies }),
    }),
  adminCreateFeaturedCampaign: (payload: {
    title: string;
    url: string;
    cpmBadge?: string;
    tag?: string;
  }) =>
    apiRequest<{ featuredCampaigns: FeaturedCampaignItem[] }>(
      '/api/admin/featured',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  adminUpdateFeaturedCampaign: (
    id: string,
    payload: {
      title?: string;
      url?: string;
      cpmBadge?: string;
      tag?: string;
    }
  ) =>
    apiRequest<{ featuredCampaigns: FeaturedCampaignItem[] }>(
      `/api/admin/featured/${id}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    ),
  adminDeleteFeaturedCampaign: (id: string) =>
    apiRequest<{ featuredCampaigns: FeaturedCampaignItem[] }>(
      `/api/admin/featured/${id}`,
      { method: 'DELETE' }
    ),
  adminSaveAnnouncement: (message: string) =>
    apiRequest<{ announcement: GlobalAnnouncement | null }>(
      '/api/admin/announcement',
      {
        method: 'PUT',
        body: JSON.stringify({ message }),
      }
    ),
  adminShowcaseAnalyze: (payload: {
    url: string;
    pinToTop?: boolean;
    forceRefresh?: boolean;
  }) =>
    apiRequest<{
      campaign: Campaign;
      cached: boolean;
      feedItem: AdminAuditFeedItem;
      feed: AdminAuditFeedItem[];
    }>('/api/admin/showcase-analyze', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  adminUpdateAuditFeedItem: (
    id: string,
    payload: { hidden?: boolean; isFeatured?: boolean }
  ) =>
    apiRequest<{ item: AdminAuditFeedItem; feed: AdminAuditFeedItem[] }>(
      `/api/admin/audit-feed/${id}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),
  adminDeleteAuditFeedItem: (id: string) =>
    apiRequest<{ deletedId: string; feed: AdminAuditFeedItem[] }>(
      `/api/admin/audit-feed/${id}`,
      { method: 'DELETE' }
    ),
  adminGrantTrial: (userId: string) =>
    apiRequest<{
      user: PublicUser;
      highIntentFreeUsers: HighIntentFreeUser[];
    }>(`/api/admin/users/${userId}/grant-trial`, {
      method: 'POST',
    }),
  adminCreatePromo: (payload: {
    code: string;
    discountPercent: number;
    maxUses: number;
    description?: string;
  }) =>
    apiRequest<{ promoCode: PromoCode; promoCodes: PromoCode[] }>(
      '/api/admin/promo-codes',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  adminTogglePromo: (
    code: string,
    payload: { active?: boolean; discountPercent?: number; maxUses?: number } = {}
  ) =>
    apiRequest<{ promoCode: PromoCode; promoCodes: PromoCode[] }>(
      `/api/admin/promo-codes/${encodeURIComponent(code)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),
  adminDeletePromo: (code: string) =>
    apiRequest<{ deletedCode: string; promoCodes: PromoCode[] }>(
      `/api/admin/promo-codes/${encodeURIComponent(code)}`,
      {
        method: 'DELETE',
      }
    ),
  validatePromo: (payload: {
    code: string;
    plan?: 'pro' | 'agency';
    billingCycle?: 'monthly' | 'yearly';
  }) =>
    apiRequest<PromoValidationResult>('/api/billing/validate-promo', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  checkoutPro: (payload: {
    billingCycle: 'monthly' | 'yearly';
    plan?: 'pro' | 'agency';
    promoCode?: string;
  }) =>
    apiRequest<{
      success?: boolean;
      user: PublicUser;
      message?: string;
      url?: string;
      provider?: 'whop' | 'stripe' | 'launch_promo';
    }>('/api/billing/checkout', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getBillingStatus: () =>
    apiRequest<{
      stripeConfigured: boolean;
      whopConfigured?: boolean;
      whopUrls?: { monthly: boolean; yearly: boolean; agency: boolean };
      mode: string;
    }>('/api/billing/status'),
  verifyBillingSession: (sessionId?: string) =>
    apiRequest<{ success: boolean; user: PublicUser; message: string }>(
      '/api/billing/verify-session',
      {
        method: 'POST',
        body: JSON.stringify({ sessionId }),
      }
    ),
  getNotifications: () =>
    apiRequest<{ notifications: UserNotification[]; unreadCount: number }>(
      '/api/user/notifications'
    ),
  markNotificationsRead: (payload: { notificationId?: string; markAll?: boolean }) =>
    apiRequest<{ notifications: UserNotification[]; unreadCount: number }>(
      '/api/user/notifications/read',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  addAgencySeat: (email: string) =>
    apiRequest<{ user: PublicUser; agencyTeamEmails: string[] }>(
      '/api/user/agency-seats',
      {
        method: 'POST',
        body: JSON.stringify({ email }),
      }
    ),
  removeAgencySeat: (email: string) =>
    apiRequest<{ user: PublicUser; agencyTeamEmails: string[] }>(
      `/api/user/agency-seats?email=${encodeURIComponent(email)}`,
      {
        method: 'DELETE',
      }
    ),
  claimReferralProReward: () =>
    apiRequest<{ success: boolean; user: PublicUser; message: string }>(
      '/api/user/referrals/claim-pro',
      { method: 'POST' }
    ),
  claimReferralAgencyReward: () =>
    apiRequest<{ success: boolean; user: PublicUser; message: string }>(
      '/api/user/referrals/claim-agency',
      { method: 'POST' }
    ),
  updateProfile: (payload: {
    name?: string;
    handle?: string;
    accountVault?: string[];
    showOnLeaderboard?: boolean;
    leaderboardPrivacy?: 'public' | 'masked';
  }) =>
    apiRequest<{ success: boolean; user: PublicUser }>('/api/user/profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  updatePassword: (payload: { currentPassword: string; newPassword: string }) =>
    apiRequest<{ success: boolean; message: string; user?: PublicUser }>(
      '/api/user/password',
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    ),
  getBillingHistory: () =>
    apiRequest<{ receipts: any[] }>('/api/user/billing-history'),
  exportWorkspaceJson: () =>
    apiRequest<any>('/api/user/export'),
  getCredits: () =>
    apiRequest<UserCreditsResponse>('/api/credits'),
  getActivationChecklist: () =>
    apiRequest<{
      ok: boolean;
      checklist: ActivationChecklistState;
      summary: ActivationChecklistSummary;
      credits: CreditWallet;
      user: PublicUser;
    }>('/api/credits/activation'),
  dismissActivationChecklist: (dismissed = true) =>
    apiRequest<{
      ok: boolean;
      checklist: ActivationChecklistState;
      summary: ActivationChecklistSummary;
      user: PublicUser;
    }>('/api/credits/activation/dismiss', {
      method: 'POST',
      body: JSON.stringify({ dismissed }),
    }),
  completeActivationStepClient: (stepId: ActivationStepId) =>
    apiRequest<{
      ok: boolean;
      awarded: boolean;
      creditsGranted: number;
      checklist: ActivationChecklistState;
      summary: ActivationChecklistSummary;
      user: PublicUser;
    }>('/api/credits/activation/step', {
      method: 'POST',
      body: JSON.stringify({ stepId }),
    }),
  claimDailyCredits: () =>
    apiRequest<{
      ok: boolean;
      credits: CreditWallet;
      user: PublicUser;
      teamPoolOwnerEmail?: string;
      nextDailyClaimAt: string;
    }>('/api/credits/daily-claim', {
      method: 'POST',
    }),
  getLeaderboard: (params?: { league?: LeaderboardLeague; platform?: string }) => {
    const qs = new URLSearchParams();
    if (params?.league) qs.set('league', params.league);
    if (params?.platform && params.platform !== 'all') {
      qs.set('platform', params.platform);
    }
    const query = qs.toString();
    return apiRequest<LeaderboardResponse>(
      query ? `/api/leaderboard?${query}` : '/api/leaderboard'
    );
  },
  updateLeaderboardOptIn: (showOnLeaderboard: boolean) =>
    apiRequest<{ user: PublicUser; success: boolean }>('/api/leaderboard-optin', {
      method: 'PUT',
      body: JSON.stringify({ showOnLeaderboard }),
    }),
  submitSupportTicket: (payload: {
    email?: string;
    subject?: string;
    category: string;
    campaignUrl?: string;
    message: string;
  }) =>
    apiRequest<{
      ok?: boolean;
      success?: boolean;
      ticket: SupportTicket;
      thread?: SupportThread;
    }>('/api/support/tickets', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getMySupportTickets: () =>
    apiRequest<{ ok: boolean; tickets: SupportTicket[] }>('/api/support/tickets'),
  getSupportThread: (email?: string, options?: { peek?: boolean }) => {
    const params = new URLSearchParams();
    if (email) params.set('email', email);
    if (options?.peek) params.set('peek', '1');
    const qs = params.toString();
    return apiRequest<{ thread: SupportThread | null }>(
      qs ? `/api/support/my-thread?${qs}` : '/api/support/my-thread'
    );
  },
  sendSupportMessage: (payload: { email?: string; category?: string; text: string; name?: string }) =>
    apiRequest<{ thread: SupportThread }>('/api/support/messages', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  adminGetTelemetry: () =>
    apiRequest<AdminTelemetrySummary>('/api/admin/telemetry'),
  adminGetHealth: () =>
    apiRequest<AdminSystemHealthResponse>('/api/admin/health'),
  adminGetLedger: (params?: {
    type?: 'all' | 'spend' | 'refund' | 'referral' | 'whop' | 'admin';
    q?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.type && params.type !== 'all') qs.set('type', params.type);
    if (params?.q && params.q.trim()) qs.set('q', params.q.trim());
    const query = qs.toString();
    return apiRequest<{
      ok: boolean;
      ledger: AdminLedgerItem[];
      counts: {
        all: number;
        spend: number;
        refund: number;
        referral: number;
        whop: number;
        admin: number;
      };
    }>(query ? `/api/admin/ledger?${query}` : '/api/admin/ledger');
  },
  adminGetPayoutReviews: () =>
    apiRequest<{ ok: boolean; reviews: AdminPayoutReviewItem[] }>(
      '/api/admin/payout-reviews'
    ),
  adminDecidePayoutReview: (
    clipId: string,
    payload: { decision: 'approve' | 'reject'; reason?: string }
  ) =>
    apiRequest<{
      ok: boolean;
      decision: 'approve' | 'reject';
      clip: PublishedClip;
      user?: PublicUser;
    }>(`/api/admin/payout-reviews/${encodeURIComponent(clipId)}/decision`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  adminActionSupportTicket: (
    id: string,
    payload: {
      action?: 'resolve' | 'reopen' | 'reply_and_adjust';
      status?: 'open' | 'resolved';
      replyText?: string;
      creditDelta?: number;
      creditReason?: string;
      adminNote?: string;
    }
  ) =>
    apiRequest<{
      ok: boolean;
      ticket: SupportTicket;
      supportTickets: SupportTicket[];
      threads?: SupportThread[];
    }>(`/api/admin/support-tickets/${id}/action`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  adminGetSupportThreads: () =>
    apiRequest<{ threads: SupportThread[] }>('/api/admin/support-threads'),
  adminReplySupportThread: (id: string, text: string) =>
    apiRequest<{ thread: SupportThread; threads: SupportThread[] }>(
      `/api/admin/support-threads/${id}/reply`,
      {
        method: 'POST',
        body: JSON.stringify({ text }),
      }
    ),
  adminUpdateSupportThreadStatus: (
    id: string,
    payload: { status?: 'open' | 'resolved'; markRead?: boolean }
  ) =>
    apiRequest<{ thread: SupportThread; threads: SupportThread[] }>(
      `/api/admin/support-threads/${id}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),
  adminDeleteSupportThread: (id: string) =>
    apiRequest<{ deletedId: string; threads: SupportThread[] }>(
      `/api/admin/support-threads/${id}`,
      { method: 'DELETE' }
    ),
  getStatus: () => apiRequest<PublicMaintenanceStatus>('/api/status'),
  subscribeMaintenanceNotify: (email: string) =>
    apiRequest<{
      ok: boolean;
      email: string;
      alreadyRegistered: boolean;
      count: number;
      message: string;
    }>('/api/maintenance/notify', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  adminGetMaintenance: () =>
    apiRequest<{ ok: boolean; maintenanceConfig: MaintenanceConfig }>(
      '/api/admin/maintenance'
    ),
  adminUpdateMaintenance: (payload: {
    mode?: MaintenanceMode;
    headline?: string;
    message?: string;
    etaIso?: string | null;
    clearNotifyEmails?: boolean;
  }) =>
    apiRequest<{ ok: boolean; maintenanceConfig: MaintenanceConfig }>(
      '/api/admin/maintenance',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  getPulseFeed: () => apiRequest<PulseFeedResponse>('/api/pulse'),
  resetPassword: (payload: { email: string; newPassword: string }) =>
    apiRequest<{ success: boolean; message: string; user: PublicUser }>('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  executeClipCommand: (campaignId: string, command: string) =>
    apiRequest<{ success: boolean; reply: string; videos: CandidateVideo[] }>('/api/clips/command', {
      method: 'POST',
      body: JSON.stringify({ campaignId, command }),
    }),
  connectWhop: () => apiRequest<{ ok: boolean; authUrl?: string; mockConnectUrl?: string }>('/api/settings/whop/connect'),
  syncWhopHandle: (whopUsername: string) => apiRequest<{ ok: boolean; user: PublicUser }>('/api/settings/whop/sync-handle', {
    method: 'POST',
    body: JSON.stringify({ whopUsername }),
  }),
  disconnectWhop: () => apiRequest<{ ok: boolean; user: PublicUser }>('/api/settings/whop/disconnect', {
    method: 'POST',
  }),
  verifyClipPayout: async (
    clipId: string,
    fileOrPayload: File | { imageDataUrl: string; fileName?: string },
    forceManualReview = false
  ) => {
    let imageDataUrl: string;
    let fileName = 'receipt.jpg';

    if (fileOrPayload instanceof File) {
      fileName = fileOrPayload.name;
      imageDataUrl = await compressReceiptImage(fileOrPayload);
    } else {
      imageDataUrl = fileOrPayload.imageDataUrl;
      fileName = fileOrPayload.fileName || 'receipt.jpg';
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (inMemoryAuthToken) {
      headers['Authorization'] = `Bearer ${inMemoryAuthToken}`;
    }

    try {
      const resp = await fetch('/api/verify-payout', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          clipId,
          imageDataUrl,
          fileName,
          forceManualReview,
        }),
      });

      const contentType = resp.headers.get('content-type') || '';
      const rawText = await resp.text();
      let data: any = null;
      if (rawText.trim() && contentType.includes('application/json')) {
        try {
          data = JSON.parse(rawText);
        } catch {
          data = null;
        }
      }

      if (!resp.ok) {
        if (!data || typeof data !== 'object') {
          const err = new Error(
            `Verification service returned HTTP ${resp.status}. Please retry or submit for manual Admin review.`
          ) as Error & { status?: number; isTransientAiOutage?: boolean; isNonJsonResponse?: boolean };
          err.status = resp.status;
          err.isTransientAiOutage = true;
          err.isNonJsonResponse = true;
          throw err;
        }
        const isTransient = Boolean(
          data.isTransientAiOutage ||
          resp.status === 503 ||
          resp.status === 429
        );
        const err = new Error(
          data.error || `Verification service returned HTTP ${resp.status}. Please retry or submit for manual Admin review.`
        ) as Error & { status?: number; isTransientAiOutage?: boolean };
        err.status = resp.status;
        err.isTransientAiOutage = isTransient;
        throw err;
      }

      if (!data || typeof data !== 'object') {
        const err = new Error(
          `Verification service returned HTTP ${resp.status}. Please retry or submit for manual Admin review.`
        ) as Error & { status?: number; isTransientAiOutage?: boolean; isNonJsonResponse?: boolean };
        err.status = resp.status;
        err.isTransientAiOutage = true;
        err.isNonJsonResponse = true;
        throw err;
      }

      return data as {
        ok?: boolean;
        status?: string;
        pendingReview?: boolean;
        pendingVerifiedAmount?: number;
        verifiedAmount?: number;
        creditsAwarded?: number;
        message?: string;
        clip?: PublishedClip;
        user?: PublicUser;
        error?: string;
        isTransientAiOutage?: boolean;
      };
    } catch (err: any) {
      if (err?.isNonJsonResponse) {
        throw err;
      }
      const msg = err instanceof Error ? err.message : String(err);
      if (
        msg.includes('unexpected response') ||
        msg.includes('<!doctype') ||
        msg.includes('<html') ||
        msg.includes('unreachable')
      ) {
        const status = err?.status || 500;
        const fallbackErr = new Error(
          `Verification service returned HTTP ${status}. Please retry or submit for manual Admin review.`
        ) as Error & { status?: number; isTransientAiOutage?: boolean; isNonJsonResponse?: boolean };
        fallbackErr.status = status;
        fallbackErr.isTransientAiOutage = true;
        fallbackErr.isNonJsonResponse = true;
        throw fallbackErr;
      }
      throw err;
    }
  },
  manualReviewPayout: (clipId: string) => {
    return apiRequest<{
      ok?: boolean;
      status?: string;
      pendingReview?: boolean;
      clip?: PublishedClip;
      user?: PublicUser;
      error?: string;
    }>('/api/clips/manual-review', {
      method: 'POST',
      body: JSON.stringify({ clipId }),
    });
  },
};

