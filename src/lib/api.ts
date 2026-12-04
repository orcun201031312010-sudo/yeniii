import type {
  ActivityItem,
  AdminOverview,
  Campaign,
  ChannelKit,
  CreditLedgerEntry,
  PreflightCheckInput,
  PreflightResult,
  PublicBotSessionEntry,
  PublicUser,
  PublishedClip,
  RadarCampaign,
  RemixBlueprint,
  RemixDefaults,
  RemixJob,
} from '../../shared/types';

let inMemoryAuthToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryAuthToken = token;
}

export function getAuthToken(): string | null {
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

  const rawText = await resp.text();
  let data: (T & { error?: string }) | null = null;
  if (rawText.trim()) {
    try {
      data = JSON.parse(rawText) as T & { error?: string };
    } catch {
      data = null;
    }
  }

  if (!resp.ok) {
    throw new Error(data?.error || `Request failed with HTTP ${resp.status}`);
  }
  if (!data || typeof data !== 'object') {
    throw new Error('Server returned an unexpected non-JSON response.');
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

export interface TrackerPayload {
  clips: TrackerClipItem[];
  totalEstimatedEarnings: number;
  totalViews: number;
  hasLowBudgetWarning: boolean;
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
  register: async (payload: { name: string; email: string; password: string }) =>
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
  exchangeFirebaseToken: async (idToken: string) =>
    assertAuthSessionPayload(
      await apiRequest<{ token?: string; user?: PublicUser; error?: string }>(
        '/api/auth/firebase',
        {
          method: 'POST',
          body: JSON.stringify({ idToken }),
        }
      ),
      'Google sign-in did not return a valid session.'
    ),
  googleLogin: async (idToken: string) =>
    assertAuthSessionPayload(
      await apiRequest<{ token?: string; user?: PublicUser; error?: string }>(
        '/api/auth/google',
        {
          method: 'POST',
          body: JSON.stringify({ idToken }),
        }
      ),
      'Google sign-in did not return a valid session.'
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

  listCampaigns: () => apiRequest<{ campaigns: Campaign[] }>('/api/campaigns'),
  getCampaignRadar: () =>
    apiRequest<{ radarCampaigns: RadarCampaign[] }>('/api/campaigns/radar'),
  discoverPublicRadar: () =>
    apiRequest<{ radarCampaigns: RadarCampaign[]; discoveredNewCount: number }>(
      '/api/campaigns/radar/discover',
      { method: 'POST' }
    ),
  analyzeCampaign: (url: string, forceRefresh = false) =>
    apiRequest<{ campaign: Campaign; cached?: boolean }>(
      '/api/campaigns/analyze',
      {
        method: 'POST',
        body: JSON.stringify({ url, forceRefresh }),
      }
    ),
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
  listTrackerClips: () => apiRequest<TrackerPayload>('/api/tracker/clips'),
  addTrackerClip: (payload: {
    campaignId: string;
    channelKitId?: string;
    postUrl: string;
    initialViews?: number;
  }) =>
    apiRequest<TrackerPayload>('/api/tracker/clips', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  syncTrackerClips: () =>
    apiRequest<TrackerPayload>('/api/tracker/sync', { method: 'POST' }),
  deleteTrackerClip: (id: string) =>
    apiRequest<TrackerPayload>(`/api/tracker/clips/${id}`, {
      method: 'DELETE',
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
  adminClearIntegrationKey: (provider: 'youtube' | 'apify' | 'gemini' | 'all') =>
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
};
