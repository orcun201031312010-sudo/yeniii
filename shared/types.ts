export interface RemixDefaults {
  aspectRatio: '9:16' | '1:1' | '16:9';
  captionStyle: 'bold_hormozi' | 'clean_minimal' | 'neon_pop';
  autoIncludeMandatoryHashtags: boolean;
  autoIncludeRequiredCaption: boolean;
}

export interface BotSessionEntry {
  id: string;
  label: string;
  cookiesEncrypted: string;
  cookieSummary: string;
  status: 'active' | 'expired' | 'rate_limited';
  lastCheckedAt?: string;
  lastError?: string;
  successCount: number;
}

export type PublicBotSessionEntry = Omit<BotSessionEntry, 'cookiesEncrypted'>;

export interface ChannelKit {
  id: string;
  name: string;
  platform: 'tiktok' | 'youtube' | 'instagram';
  handle: string;
  niche: string;
  bioUrl: string;
  isDefault?: boolean;
}

export interface YouTubeShortVideo {
  videoId: string;
  title: string;
  description: string;
  url: string;
  thumbnailUrl: string;
  views: number;
  likes: number;
  publishedAt: string;
  durationSeconds?: number;
}

export interface ConnectedYouTubeChannel {
  id: string;
  channelId: string;
  title: string;
  handle: string;
  avatarUrl: string;
  subscriberCount: number;
  description: string;
  uploadsPlaylistId: string;
  recentShorts: YouTubeShortVideo[];
  lastSyncedAt: string;
  connectedAt: string;
}

export interface SocialThemePage {
  id: string;
  platform: 'tiktok' | 'instagram' | 'youtube';
  handle: string;
  name?: string;
  bioUrl?: string;
  postedCampaignIds: string[];
  createdAt: string;
}

export interface CaptionVariationItem {
  id: string;
  angle: string;
  caption: string;
  preservedTokens: string[];
}

export interface RemixBlueprint {
  id: string;
  name: string;
  aspectRatio: '9:16' | '1:1' | '16:9';
  captionStyle: 'bold_hormozi' | 'clean_minimal' | 'neon_pop';
  hookTone: 'curiosity' | 'controversial' | 'storytime' | 'direct_benefit';
  targetLanguage: string;
}

export type CreditLedgerEntryType =
  | 'CREDIT_DEDUCTION'
  | 'CREDIT_REFUND'
  | 'CREDIT_GRANT'
  | 'ADMIN_ADJUSTMENT'
  | 'WHOP_PRO_ACTIVATED'
  | 'REFERRAL_BONUS'
  | 'PAYOUT_RECEIPT_VERIFIED';

export interface CreditLedgerEntry {
  id: string;
  userId: string;
  delta: number;
  type?: CreditLedgerEntryType;
  reason: string;
  campaignId?: string;
  createdAt: string;
}

export interface CreditWalletLedgerEntry {
  id: string;
  delta: number;
  type?: CreditLedgerEntryType;
  reason: string;
  timestamp: string;
  campaignId?: string;
}

export interface CreditWallet {
  balance: number;
  monthlyAllocation: number;
  lastDailyClaimAt?: string;
  ledger: CreditWalletLedgerEntry[];
}

export interface CreditActionScheduleItem {
  action: string;
  cost: number;
  label: string;
}

export type ActivationStepId =
  | 'audit_first_brief'
  | 'connect_channel'
  | 'verify_rejection_shield'
  | 'generate_hooks_or_srt'
  | 'log_first_clip';

export interface ActivationStepStatus {
  id: ActivationStepId;
  label: string;
  estimatedTime: string;
  rewardCredits: number;
  rewardUsdLabel: string;
  completed: boolean;
  completedAt: string | null;
}

export interface ActivationChecklistState {
  completedSteps: Partial<Record<ActivationStepId, string>>;
  awardedSteps: Partial<Record<ActivationStepId, string>>;
  dismissed?: boolean;
  updatedAt?: string;
}

export interface ActivationChecklistSummary {
  steps: ActivationStepStatus[];
  completedCount: number;
  totalSteps: number;
  earnedCredits: number;
  maxCredits: number;
  earnedUsd: number;
  maxUsd: number;
  dismissed: boolean;
}

export interface UserCreditsResponse {
  ok: boolean;
  credits: CreditWallet;
  costs: CreditActionScheduleItem[];
  teamPoolOwnerEmail?: string | null;
  canClaimDaily: boolean;
  nextDailyClaimAt: string | null;
  activationChecklist?: ActivationChecklistState;
  activationSummary?: ActivationChecklistSummary;
}

export interface AdminAuditLogEntry {
  id: string;
  actorEmail: string;
  action:
    | 'plan_override'
    | 'credit_adjustment'
    | 'cookie_update'
    | 'user_manage'
    | 'role_change'
    | 'maintenance_update'
    | 'payout_review';
  targetEmail?: string;
  detail: string;
  createdAt: string;
}

export interface CookieAuthAlert {
  statusCode: number;
  message: string;
  detectedAt: string;
}

export type PublishedClipStatus =
  | 'Pending Review'
  | 'Approved'
  | 'Paid'
  | 'Verified Paid'
  | 'Drafting'
  | 'Posted'
  | 'Submitted';

export interface PublishedClip {
  id: string;
  userId: string;
  campaignId: string;
  campaignTitle: string;
  channelKitId?: string;
  platform: 'tiktok' | 'youtube' | 'instagram';
  postUrl: string;
  views: number;
  likes: number;
  cpmRate: number;
  maxPayoutPerClip: number;
  estimatedEarnings: number;
  status?: PublishedClipStatus;
  payoutVerified?: boolean;
  verifiedPaidAmount?: number;
  receiptHash?: string;
  receiptVerifiedAt?: string;
  receiptAuditSummary?: string;
  receiptStatus?: 'Paid' | 'Completed' | 'Pending Admin Review' | 'Rejected';
  receiptMerchant?: string;
  pendingVerifiedAmount?: number;
  receiptDate?: string;
  receiptSubmittedAt?: string;
  receiptConfidence?: number;
  receiptImagePath?: string;
  receiptReviewedBy?: string;
  receiptReviewedAt?: string;
  receiptRejectedReason?: string;
  notes?: string;
  lastSyncedAt: string;
  createdAt: string;
}

export interface AdminPayoutReviewItem {
  clipId: string;
  clip?: PublishedClip;
  userId: string;
  userEmail: string;
  userHandle?: string;
  userName?: string;
  campaignId: string;
  campaignTitle: string;
  videoUrl: string;
  platform: PublishedClip['platform'];
  views: number;
  cpmRate: number;
  maxPayoutPerClip?: number;
  pendingVerifiedAmount: number;
  pendingAmountUsd?: number;
  receiptConfidence?: number;
  receiptDate?: string;
  receiptAuditSummary?: string;
  submittedAt: string;
  receiptImagePath?: string;
}

export interface FeaturedCampaignItem {
  id: string;
  title: string;
  url: string;
  cpmBadge: string;
  tag: string;
  createdAt: string;
}

export interface GlobalAnnouncement {
  message: string;
  updatedAt: string;
  updatedBy?: string;
}

export type MaintenanceMode = 'off' | 'banner' | 'full';

export interface MaintenanceNotifyEntry {
  email: string;
  createdAt: string;
}

export interface MaintenanceConfig {
  mode: MaintenanceMode;
  headline: string;
  message: string;
  etaIso: string | null;
  notifyEmails: MaintenanceNotifyEntry[];
  updatedAt?: string;
  updatedBy?: string;
}

export interface PublicMaintenanceStatus {
  ok: boolean;
  mode: MaintenanceMode;
  headline: string;
  message: string;
  etaIso: string | null;
  updatedAt?: string;
}

export type AllowedPlatform = 'tiktok' | 'youtube' | 'instagram';

export interface RadarCampaign {
  id: string;
  crCampaignId: string;
  url: string;
  title: string;
  summary: string;
  opportunityScore: number;
  budgetRemaining?: number;
  budgetRemainingPercent?: number;
  cpmRate: number;
  maxPayoutPerClip: number;
  viewsToBeatTop5: number;
  aiBanned: boolean;
  mandatoryHashtags: string[];
  allowedPlatforms?: AllowedPlatform[];
  adminPinnedNote?: string;
  adminOverrideHashtags?: string[];
  adminBudgetStatus?: string;
  cachedAt: string;
  isPublicDiscovery?: boolean;
}

export interface BillingReceipt {
  id: string;
  userId: string;
  amount: number;
  currency: string;
  plan: string;
  billingCycle: 'monthly' | 'yearly';
  status: 'paid';
  provider: 'stripe' | 'launch_promo' | 'whop';
  whopMembershipId?: string;
  createdAt: string;
}

export type PlanTier = 'free' | 'pro' | 'agency';

export interface ReferredUserEntry {
  email: string;
  createdAt: string;
  planTier?: string;
  status?: 'pending_verification' | 'verified' | 'blocked_ip_limit';
  bonusCredits?: number;
  verifiedAt?: string;
  verifiedByAction?: 'campaign_analyze' | 'clip_log';
  signupIp?: string;
}

export interface PendingReferralState {
  referrerId: string;
  referrerEmail: string;
  bonusAmount: number;
  signupIp?: string;
  status: 'pending_verification' | 'verified' | 'blocked_ip_limit';
  createdAt: string;
  verifiedAt?: string;
  verifiedByAction?: 'campaign_analyze' | 'clip_log';
}

export interface User {
  id: string;
  email: string;
  name: string;
  handle?: string;
  passwordHash: string;
  is_admin: boolean;
  isModerator?: boolean;
  role?: 'admin' | 'moderator' | 'creator';
  planTier?: PlanTier;
  whopMembershipId?: string;
  whopUserId?: string;
  whopUsername?: string;
  whopVerified?: boolean;
  whopLinkedAt?: string;
  agencyTeamEmails?: string[];
  accountVault?: string[];
  watchedCampaignSlugs?: string[];
  suspended?: boolean;
  campaignsAnalyzedCount?: number;
  credits: number;
  creditWallet?: CreditWallet;
  totalSpentCredits?: number;
  personalCrCookiesEncrypted?: string;
  personalCrCookieSummary?: string;
  personalCrStatus: 'not_connected' | 'connected' | 'expired';
  crayoApiKeyEncrypted?: string;
  crayoKeyMasked?: string;
  crayoBaseUrl?: string;
  remixDefaults: RemixDefaults;
  channelKits?: ChannelKit[];
  connectedYouTubeChannels?: ConnectedYouTubeChannel[];
  socialThemePages?: SocialThemePage[];
  remixBlueprints?: RemixBlueprint[];
  referralCode?: string;
  referredBy?: string;
  referredCount?: number;
  referredUsers?: ReferredUserEntry[];
  pendingReferral?: PendingReferralState;
  signupIp?: string;
  referralProClaimedAt?: string;
  referralProExpiresAt?: string;
  referralAgencyClaimedAt?: string;
  referralAgencyStatus?: 'none' | 'priority_whop_affiliate';
  showOnLeaderboard?: boolean;
  leaderboardPrivacy?: 'public' | 'masked';
  receipts?: BillingReceipt[];
  proTrialExpiresAt?: string;
  xrayUsageDate?: string;
  xrayUsageCount?: number;
  stallScanUsageDate?: string;
  stallScanUsageCount?: number;
  dailyScanUsageDate?: string;
  dailyScanUsageCount?: number;
  proStudioEnabled?: boolean;
  monthlyGoalUsd?: number;
  clipperDna?: ClipperDNA;
  onboardingProfile?: SliceOnboardingProfile;
  sliceChatUsageDate?: string;
  sliceChatUsageCount?: number;
  streakDays?: number;
  streakLastDate?: string;
  activationChecklist?: ActivationChecklistState;
  lastActiveAt?: string;
  createdAt: string;
}

export interface SliceOnboardingProfile {
  operationMode?: 'solo' | 'multi' | 'agency';
  primaryPlatform?: 'tiktok' | 'youtube' | 'instagram';
  editorTool?: 'capcut' | 'premiere' | 'ai';
  niches?: string[];
  youtubeHandle?: string;
  monthlyGoal?: string;
  bottleneck?: string;
  calibratedAt?: string;
}

export interface ClipperDNA {
  primaryPillars: string[];
  editingTone: string;
  hookStyle: string;
  audienceSummary: string;
  recommendedCampaignTypes: string[];
  sourceSignalsCount: number;
  updatedAt: string;
  modelUsed?: string;
}

export interface CampaignChannelFit {
  score: number;
  tier: 'High Fit' | 'Solid Fit' | 'Stretch';
  reason: string;
}

export type PublicUser = Omit<
  User,
  | 'passwordHash'
  | 'personalCrCookiesEncrypted'
  | 'crayoApiKeyEncrypted'
  | 'signupIp'
> & {
  role?: 'admin' | 'moderator' | 'creator';
  ownPlanTier?: PlanTier;
  effectivePlanTier?: PlanTier;
  agencyOwnerEmail?: string;
  remixedCount?: number;
  savedClipsCount?: number;
  creditWallet?: CreditWallet;
  dailyScansUsed?: number;
  dailyScansLimit?: number | null;
  dailyScansRemaining?: number | null;
  proStudioActive?: boolean;
};

export interface SystemTelemetry {
  geminiCalls: number;
  crayoJobs: number;
  cacheHits: number;
}

export interface WhopWebhookLogEntry {
  id: string;
  event: string;
  email: string;
  status: 'processed' | 'ignored' | 'rejected';
  planTier?: PlanTier;
  detail?: string;
  timestamp: string;
}

export interface SystemConfig {
  youtubeApiKeyEncrypted?: string;
  apifyApiTokenEncrypted?: string;
  geminiApiKeyEncrypted?: string;
  apifyMp4ActorId?: string;
  whopMonthlyCheckoutUrl?: string;
  whopYearlyCheckoutUrl?: string;
  whopAgencyCheckoutUrl?: string;
  whopWebhookSecretEncrypted?: string;
  whopWebhookLogs?: WhopWebhookLogEntry[];
  botCookiesEncrypted?: string;
  botCookieSummary?: string;
  botStatus: 'not_configured' | 'active' | 'rejected' | 'expired';
  botStatusMessage?: string;
  auto_join_enabled: boolean;
  lastBotJoinAt?: string;
  botPool?: BotSessionEntry[];
  envRotatedCookiesEncrypted?: string;
  envRotatedCookieSummary?: string;
  envRotatedSourceHash?: string;
  envRotatedAt?: string;
  researchCooldownSeconds?: number;
  telemetry?: SystemTelemetry;
  featuredCampaigns?: FeaturedCampaignItem[];
  announcement?: GlobalAnnouncement | null;
  maintenanceConfig?: MaintenanceConfig;
  cookieAuthAlert?: CookieAuthAlert | null;
}

export interface ProvidedMaterial {
  id: string;
  type: 'Doc' | 'Video' | 'Example Account' | 'Example Channel';
  label: string;
  url: string;
  source: 'Campaign page' | 'Campaign page (after join)' | 'Google Doc' | 'Notion';
  docReadStatus?: 'read' | 'not_read' | 'pending';
  docCharCount?: number;
}

export interface RuleEntry {
  text: string;
  source: string;
  docUrl?: string;
  /**
   * Product-scoped rules (used by requiredPhrases). When non-empty, the rule only applies to
   * videos whose caption/hashtags contain at least one of these keywords (compared in a
   * lowercase, accent-free, alphanumeric-only form, e.g. "sharkcryoglow", "cryoglow").
   * When empty or undefined the rule applies to every video in the campaign.
   */
  appliesWhenKeywords?: string[];
}

export interface BioUrlEntry {
  url: string;
  source: string;
  docUrl?: string;
}

export interface CampaignBioRule {
  requiredBioText?: string;
  requiredBioUrl?: string;
}

export interface CampaignRules {
  aiBanned: boolean;
  aiBanReasons: string[];
  mandatoryHashtags: string[];
  requiredPhrases: RuleEntry[];
  requiredHandles?: string[];
  requiredBioUrls: BioUrlEntry[];
  bioRule?: CampaignBioRule;
  pinnedCommentRule?: string;
  groupLinks?: string[];
  exampleCaptions?: string[];
  contentRules: RuleEntry[];
  prohibitedContent: RuleEntry[];
  otherRequirements: RuleEntry[];
  minEngagementRate?: number;
  minClipSeconds?: number;
  maxClipSeconds?: number;
  audienceGeoRequirement?: string;
}

export interface PlatformStats {
  platform: 'TikTok' | 'YouTube Shorts' | 'Instagram Reels';
  status: 'done' | 'blocked' | 'skipped';
  foundCount: number;
  matchedTagsDateCount: number;
  passedFullBriefCount: number;
  discoverySource?: 'apify' | 'youtube_api' | 'web_fallback';
  quotaLimited?: boolean;
  fallbackReason?: string;
  errorMessage?: string;
}

export interface CandidateVideo {
  id: string;
  campaignId: string;
  platform: 'TikTok' | 'YouTube Shorts' | 'Instagram Reels';
  authorHandle: string;
  authorBio?: string;
  videoUrl: string;
  directMp4Url?: string;
  thumbnailUrl?: string;
  title?: string;
  description?: string;
  channelName?: string;
  tags?: string[];
  caption: string;
  hashtags: string[];
  publishedAt: string;
  views: number;
  likes: number;
  comments: number;
  engagementRate: number;
  verificationTier: 'full_brief_match' | 'tag_date_near_match' | 'rejected';
  matchExplanation: string;
  rejectionReason?: string;
  isManualLink?: boolean;
}

export interface CampaignKPIs {
  viewsToBeat5th: number;
  medianViews: number;
  bestVideoViews: number;
  avgEngagement: number;
}

export interface CampaignSearchStrategy {
  cleanSearchQueries?: string[];
  cleanHashtags?: string[];
  validHandles?: string[];
  topicFingerprint?: string;
  complianceKitMentions?: string[];
  complianceKitHashtags?: string[];
  primaryHashtags: string[];
  fallbackKeywords: string[];
  excludedNoiseTerms: string[];
  hashtagQueries?: string[];
  captionPhraseQueries?: string[];
  clipperHandleQueries?: string[];
  primaryTags?: string[];
  creatorInstagramHandle?: string;
}

export interface Campaign {
  id: string;
  userId: string;
  crCampaignId: string;
  campaignSlug?: string;
  url: string;
  title: string;
  summary: string;
  status: 'done' | 'partial' | 'running' | 'error';
  startDate?: string;
  startDateIsApprox: boolean;
  endDate?: string;
  materialsLocked: boolean;
  cookieBlocked?: boolean;
  docAuthBlocked?: boolean;
  diagnostics: string[];
  rules: CampaignRules;
  allowedPlatforms?: AllowedPlatform[];
  materials: ProvidedMaterial[];
  platformStats: PlatformStats[];
  videos: CandidateVideo[];
  topVideos?: CandidateVideo[];
  kpis: CampaignKPIs;
  opportunityScore?: number;
  totalBudget?: number;
  spentBudget?: number;
  budgetRemaining?: number;
  budgetRemainingPercent?: number;
  cpmRate?: number;
  platformCpms?: {
    tiktok?: number;
    instagram?: number;
    youtube?: number;
  };
  maxPayoutPerClip?: number;
  campaignTotalViews?: number;
  impliedTopClipViews?: number;
  viewsToBeatTop5?: number;
  adminPinnedNote?: string;
  adminOverrideHashtags?: string[];
  adminBudgetStatus?: string;
  cachedAt?: string;
  servedFromCache?: boolean;
  isPinned?: boolean;
  subjectEntities?: string[];
  promotedEntities?: string[];
  entitySearchTerms?: string[];
  entityHashtags?: string[];
  broadCategories?: string[];
  searchQueries?: string[];
  strictMatchTerms?: string[];
  searchStrategy?: CampaignSearchStrategy;
  embeddedTopVideoUrls?: string[];
  brandLogoUrl?: string;
  platformDiagnostics?: {
    tiktok?: string;
    youtube?: string;
    instagram?: string;
  };
  budgetBurn?: BudgetBurnMetrics;
  updatedAt: string;
}

export interface BudgetSnapshot {
  campaignUrl: string;
  campaignSlug?: string;
  remainingBudget: number;
  budgetPercent: number;
  recordedAt: string;
}

export interface BudgetBurnMetrics {
  dollarsPerHour: number;
  percentPerHour: number;
  estimatedHoursLeft: number | null;
  source: 'live' | 'estimated';
  snapshotCount: number;
  lastRecordedAt?: string;
}

export interface WinnerXRayResult {
  clipUrl: string;
  clipTitle: string;
  platform: string;
  hookAnatomy: string;
  retentionMechanics: string[];
  clonedBlueprint: {
    openingHook: string;
    coreAngle: string;
    loopCta: string;
  };
  replicabilityScore: number;
  modelUsed: string;
  transcriptUsed?: boolean;
}

export interface SharedCampaignSnapshot {
  token: string;
  campaignId: string;
  campaignSlug: string;
  title: string;
  summary?: string;
  url: string;
  cpmRate: number;
  platformCpms?: Campaign['platformCpms'];
  rulesCount: number;
  rules: CampaignRules;
  allowedPlatforms?: AllowedPlatform[];
  brandLogoUrl?: string;
  materials?: ProvidedMaterial[];
  topVideos: CandidateVideo[];
  budgetRemaining?: number;
  budgetRemainingPercent?: number;
  opportunityScore: number;
  cutoffDate?: string;
  startDateIsApprox?: boolean;
  createdAt: string;
  creatorMasked: string;
}

export interface BatchScanItem {
  campaign: Campaign;
  opportunityScore: number;
  burnVelocity: BudgetBurnMetrics;
  channelFitScore: number | null;
  channelFitTier?: 'High Fit' | 'Solid Fit' | 'Stretch' | null;
  channelFitReason?: string | null;
  isTopRoiPick: boolean;
  estimatedHoursToEmpty: number | null;
  error?: string;
}

export interface BatchScanResponse {
  items: BatchScanItem[];
  totalProcessed: number;
  errors?: Array<{ url: string; error: string }>;
  user?: PublicUser;
}

export interface ClipStallDiagnosisResult {
  primaryBottleneck: string;
  diagnosticBreakdown: string[];
  reuploadPrescription: {
    openingHook: string;
    revisedCaption: string;
    pacingAdjustment: string;
  };
  modelUsed: string;
}

export interface ClipStallDiagnosisResponse {
  result: ClipStallDiagnosisResult;
  remainingDailyScans: number | null;
  user?: PublicUser;
}

export interface StudioHookItem {
  id: string;
  angle: string;
  hookText: string;
  whyItWorks: string;
}

export interface CapCutBlueprintItem {
  id: string;
  title: string;
  targetFormat: string;
  timeline: {
    hook: string;
    pacingAndBroll: string;
    payoffAndLoop: string;
  };
  captionSuggestion: string;
}

export interface HookAndBlueprintStudioResult {
  hooks: StudioHookItem[];
  blueprints: CapCutBlueprintItem[];
  modelUsed: string;
  cached?: boolean;
  cachedAt?: string;
}

export interface CachedHookStudioEntry {
  key: string;
  campaignSlug: string;
  focusVideoUrl?: string;
  customAngle?: string;
  studio: HookAndBlueprintStudioResult;
  cachedAt: string;
}

export interface YouTubeTimestampClip {
  id: string;
  startTime: string;
  endTime: string;
  suggestedHook: string;
  angleTag: string;
  whyItWillPop: string;
}

export interface YouTubeTimestampsResult {
  videoId: string;
  videoUrl: string;
  title: string;
  channelTitle?: string;
  clips: YouTubeTimestampClip[];
  transcriptSource: 'youtube_captions' | 'chapters_and_description';
  modelUsed: string;
  cached?: boolean;
  cachedAt: string;
}

export interface UserNotification {
  id: string;
  userId: string;
  type:
    | 'low_budget'
    | 'hot_campaign'
    | 'referral_reward'
    | 'plan_upgrade'
    | 'team_seat'
    | 'cookie_health_alert';
  title: string;
  message: string;
  campaignId?: string;
  campaignSlug?: string;
  campaignUrl?: string;
  read: boolean;
  dedupeKey?: string;
  createdAt: string;
}

export interface RejectionShieldCheck {
  rule: string;
  status: 'pass' | 'fail' | 'warning';
  detail: string;
}

export interface RejectionShieldResult {
  verdict: 'PASS' | 'REJECTION_RISK';
  verdictLabel: string;
  summary: string;
  checks: RejectionShieldCheck[];
  fixesNeeded: string[];
  modelUsed: string;
}

export interface CookieHealthCheckResult {
  status: 'healthy' | 'expiring_blocked' | 'missing';
  message: string;
  checkedAt: string;
  source: 'admin_override' | 'env' | 'bot_pool' | 'none';
  httpStatus?: number;
}

export interface WorkspaceMetaPayload {
  featuredCampaigns: FeaturedCampaignItem[];
  announcement: GlobalAnnouncement | null;
  cookieAuthAlert?: CookieAuthAlert | null;
  botStatus?: SystemConfig['botStatus'];
}

export interface RemixJob {
  id: string;
  userId: string;
  campaignId: string;
  campaignTitle: string;
  sourceVideoUrl: string;
  resolvedMp4Url: string;
  status: 'resolving_mp4' | 'queued' | 'rendering' | 'completed' | 'failed';
  progress: number;
  outputMp4Url?: string;
  crayoAssetId?: string;
  crayoProjectId?: string;
  crayoExportId?: string;
  crayoAutoClipId?: string;
  crayoEditUrl?: string;
  stageMessage?: string;
  generatedCaption: string;
  captionCompliant: boolean;
  errorMessage?: string;
  creditCharged: number;
  hookTone?: string;
  targetLanguage?: string;
  aspectRatio?: '9:16' | '1:1' | '16:9';
  captionStyle?: 'bold_hormozi' | 'clean_minimal' | 'neon_pop';
  createdAt: string;
}

export interface ActivityItem {
  id: string;
  userId: string;
  type:
    | 'auto_join'
    | 'doc_extraction'
    | 'video_scan'
    | 'credit_charge'
    | 'credit_refund'
    | 'remix_complete'
    | 'admin_adjustment'
    | 'gemini_analysis';
  title: string;
  detail: string;
  creditsDelta: number;
  createdAt: string;
}

export interface PreflightCheckInput {
  draftCaption: string;
  bioUrl: string;
  clipDurationSeconds: number;
  usesOriginalFootageOnly: boolean;
}

export interface PreflightChecklistItem {
  id: string;
  label: string;
  passed: boolean;
  severity: 'pass' | 'fail' | 'warning';
  detail: string;
}

export interface PreflightResult {
  overallPassed: boolean;
  scoreLabel: string;
  items: PreflightChecklistItem[];
  suggestedCompliantCaption: string;
}

export interface AdminLedgerItem extends CreditLedgerEntry {
  userEmail?: string;
  userName?: string;
}

export interface AdminActivityItem extends ActivityItem {
  userEmail?: string;
  userName?: string;
}

export interface AdminTrackedClipSummary {
  totalClips: number;
  totalViews: number;
  totalEstimatedEarnings: number;
}

export interface PublicAuditFeedItem {
  id: string;
  campaignSlug: string;
  campaignTitle: string;
  campaignUrl: string;
  cpmRate: number;
  rulesCount: number;
  analyzedAt: string;
  isFeatured: boolean;
  maskedUser?: string;
  actionType?: 'audited' | 'tracked_payout';
  payoutAmount?: number;
}

export interface AdminAuditFeedItem extends PublicAuditFeedItem {
  hidden: boolean;
  source: 'admin_showcase' | 'user_audit';
}

export interface PromoCode {
  code: string;
  discountPercent: number;
  maxUses: number;
  usedCount: number;
  active: boolean;
  createdAt: string;
}

export interface PromoValidationResult {
  valid: boolean;
  code: string;
  discountPercent: number;
  originalPrice: number;
  discountedPrice: number;
  savingsAmount: number;
  message: string;
}

export interface FolderInspectItem {
  rank: number;
  fileName: string;
  fileType: string;
  viralHookScore: number;
  editRecommendation: string;
  locked?: boolean;
}

export interface FolderInspectResult {
  folderUrl: string;
  provider: 'Google Drive' | 'Dropbox';
  folderTitle: string;
  totalFilesDetected: number;
  items: FolderInspectItem[];
  modelUsed: string;
  cached?: boolean;
  cachedAt: string;
  proLockedCount: number;
}

export interface HighIntentFreeUser {
  id: string;
  email: string;
  name: string;
  campaignsAnalyzedCount: number;
  lastActiveAt: string;
  hitDailyQuota: boolean;
  proTrialExpiresAt?: string;
}

export interface SupportTicketReply {
  id: string;
  sender: 'user' | 'admin';
  text: string;
  createdAt: string;
  creditDelta?: number;
}

export interface SupportTicket {
  id: string;
  userId?: string;
  email: string;
  subject?: string;
  category: 'Billing & Whop' | 'Campaign URL Issue' | 'Account Access' | 'Feature Request';
  campaignUrl?: string;
  message: string;
  status: 'open' | 'resolved';
  adminNote?: string;
  adminReply?: string;
  creditAdjustmentDelta?: number;
  replies?: SupportTicketReply[];
  createdAt: string;
  updatedAt?: string;
}

export interface SupportChatMessage {
  id: string;
  sender: 'user' | 'admin';
  text: string;
  createdAt: string;
}

export interface SupportThread {
  id: string;
  userEmail: string;
  userName?: string;
  category: string;
  status: 'open' | 'resolved';
  unreadByAdmin: boolean;
  unreadByUser: boolean;
  updatedAt: string;
  messages: SupportChatMessage[];
}

export interface AdminOverview {
  users: PublicUser[];
  highIntentFreeUsers?: HighIntentFreeUser[];
  promoCodes?: PromoCode[];
  supportTickets?: SupportTicket[];
  supportThreads?: SupportThread[];
  systemStatus: {
    hasYoutubeKey: boolean;
    youtubeKeyMasked?: string;
    hasApifyToken: boolean;
    apifyTokenMasked?: string;
    hasGeminiKey: boolean;
    geminiKeyMasked?: string;
    apifyMp4ActorId?: string;
    whopMonthlyCheckoutUrl?: string;
    whopYearlyCheckoutUrl?: string;
    whopAgencyCheckoutUrl?: string;
    hasWhopWebhookSecret?: boolean;
    whopWebhookSecretMasked?: string;
    whopWebhookLogs?: WhopWebhookLogEntry[];
    cacheHitsSaved: number;
    botStatus: SystemConfig['botStatus'];
    botStatusMessage?: string;
    botCookieSummary?: string;
    auto_join_enabled: boolean;
    lastBotJoinAt?: string;
    researchCooldownSeconds: number;
    telemetry: SystemTelemetry;
    storageMode?: 'supabase' | 'local_json';
    supabaseKeyMode?: 'service_role' | 'anon' | null;
    whopConnected?: boolean;
    hasEnvContentRewardsCookie?: boolean;
    uptimeSeconds?: number;
    topVideoCacheBuckets?: number;
    trackedClipsSummary?: AdminTrackedClipSummary;
    hasSavedBotCookie?: boolean;
    cookieMaskPlaceholder?: string;
    cookieAuthAlert?: CookieAuthAlert | null;
  };
  botPool: PublicBotSessionEntry[];
  cachedCampaigns: RadarCampaign[];
  featuredCampaigns?: FeaturedCampaignItem[];
  publicAuditFeed?: AdminAuditFeedItem[];
  announcement?: GlobalAnnouncement | null;
  maintenanceConfig?: MaintenanceConfig;
  totalCampaigns: number;
  totalRemixJobs: number;
  activities?: AdminActivityItem[];
  creditLedger?: AdminLedgerItem[];
  adminAuditLogs?: AdminAuditLogEntry[];
  publishedClips?: PublishedClip[];
}

export type LeaderboardLeague = 'weekly' | 'all_time' | 'referrers';
export type LeaderboardPlatform = 'TikTok' | 'YouTube Shorts' | 'Instagram Reels';
export type LeaderboardNiche =
  | 'Podcasts'
  | 'UGC Apps'
  | 'Gaming'
  | 'Comedy'
  | 'Finance';

export interface LeaderboardEntry {
  id: string;
  name: string;
  maskedName?: string;
  isCurrentUser?: boolean;
  isMasked?: boolean;
  whopVerified?: boolean;
  planTier: PlanTier;
  primaryPlatform: LeaderboardPlatform;
  niche: LeaderboardNiche;
  weeklyViews: number;
  weeklyEarnings: number;
  weeklyVerifiedPaidEarnings?: number;
  weeklyPipelineEarnings?: number;
  totalViews: number;
  estimatedEarnings: number;
  verifiedPaidEarnings?: number;
  pipelineEarnings?: number;
  clipsCount: number;
  referredCount: number;
  referralRewardsUsd: number;
  avgCpm: number;
  approvalRate?: number | null;
  rankDelta: number;
}

export interface LeaderboardStanding {
  rank: number;
  league: LeaderboardLeague;
  entry: LeaderboardEntry;
  overtakeTargetRank: number | null;
  overtakeTargetName: string | null;
  viewsToOvertake: number;
  earningsToOvertake: number;
  referralsToOvertake: number;
  progressPercent: number;
}

export interface LeaderboardResponse {
  seasonResetAt: string;
  leaderboard: LeaderboardEntry[];
  standing: LeaderboardStanding | null;
}

export interface VerifiedReview {
  id: string;
  userId?: string;
  displayName: string;
  monogram: string;
  planTier: 'pro' | 'agency';
  rating: number;
  platformNiche: string;
  quote: string;
  resultTag?: string;
  verifiedAt: string;
  relativeTimeLabel?: string;
  source: 'curated' | 'user_submitted';
  approved: boolean;
}

export type PublicVerifiedReview = Omit<VerifiedReview, 'userId' | 'approved'>;

export interface PublicReviewsResponse {
  reviews: PublicVerifiedReview[];
  metrics: {
    averageRating: number;
    preSubmitPassRate: number;
    totalTrackedPayoutsUsd: number;
    totalReviewsCount: number;
  };
}

export type SliceMascotMood = 'idle' | 'thinking' | 'verified' | 'alert' | 'celebrating' | 'scanning';

export type SliceReasoningMode = 'fast' | 'high_thinking' | 'strict_judge';

export interface SliceMediaAttachment {
  id?: string;
  name: string;
  mimeType: string;
  dataBase64: string;
  kind: 'image' | 'pdf' | 'video';
  sizeBytes: number;
}

export interface SliceExtractedRulesPayload {
  contentRules?: string[];
  prohibitedContent?: string[];
  mandatoryHashtags?: string[];
  requiredHandles?: string[];
  requiredBioUrls?: string[];
  requiredPhrases?: string[];
  pinnedCommentRule?: string;
  bioTextRule?: string;
}

export type SliceUiActionType =
  | 'APPLY_CAPTION'
  | 'NAVIGATE_VIEW'
  | 'SYNC_EXTRACTED_RULES';

export interface SliceUiAction {
  type: SliceUiActionType;
  label: string;
  caption?: string;
  platform?: 'TikTok' | 'YouTube Shorts' | 'Instagram Reels';
  targetTab?: 'brief' | 'radar' | 'shield' | 'channels' | 'my_clips';
  actionKind?: 'radar' | 'shield' | 'source_folder' | 'studio';
  sourceUrl?: string;
  extractedRules?: SliceExtractedRulesPayload;
}

export interface SliceStudioContext {
  onboardingProfile?: SliceOnboardingProfile | null;
  clipperDna?: ClipperDNA | null;
  activeCampaign?: {
    title: string;
    cpm?: number;
    remainingBudget?: number;
    budgetRemainingPercent?: number;
    maxPayoutPerClip?: number;
    estBurnDollarsPerHour?: number;
    estBurnPercentPerHour?: number;
    estimatedHoursLeft?: number | null;
    allowedPlatforms?: AllowedPlatform[];
    cutoffDate?: string;
    rules?: string[];
    requiredTags?: string[];
    bioUrl?: string;
    bioTextRule?: string;
    pinnedCommentRule?: string;
    sourceAssetUrls?: string[];
    topClipsSummary?: Array<{
      platform: string;
      authorHandle: string;
      views: number;
      viewsPerDay: number;
      caption: string;
    }>;
  } | null;
  myClipsSummary?: {
    totalClips: number;
    totalViews: number;
    totalEarnings: number;
  } | null;
  currentTab?: string;
}

export interface SliceSuggestedAction {
  label: string;
  targetTab: 'brief' | 'studio' | 'shield' | 'radar' | 'channels' | 'my_clips';
  payload?: string;
}

export interface SliceChatAttachmentSummary {
  name: string;
  mimeType: string;
  kind: 'image' | 'pdf' | 'video';
  previewUrl?: string;
}

export interface SliceChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  mood?: SliceMascotMood;
  mode?: SliceReasoningMode;
  suggestedAction?: SliceSuggestedAction;
  uiAction?: SliceUiAction;
  attachments?: SliceChatAttachmentSummary[];
  timestamp: string;
}

export interface SliceChatRequest {
  message: string;
  mode?: SliceReasoningMode;
  attachments?: SliceMediaAttachment[];
  history?: { role: 'user' | 'assistant'; content: string }[];
  studioContext?: SliceStudioContext | null;
}

export interface SliceChatResponse {
  ok: boolean;
  reply: string;
  mood: SliceMascotMood;
  modeUsed?: SliceReasoningMode;
  suggestedAction?: SliceSuggestedAction;
  uiAction?: SliceUiAction;
  remainingDailyMessages?: number | null;
  dailyLimit?: number | null;
  quotaExceeded?: boolean;
  creditsCharged?: number;
  user?: PublicUser;
  error?: string;
  modelUsed?: string;
}

export interface CachedCampaignEntry {
  campaignSlug: string;
  crCampaignId: string;
  url: string;
  title: string;
  summary: string;
  allowedPlatforms: AllowedPlatform[];
  campaign: Campaign;
  cachedAt: string;
}

export type TelemetryEventName =
  | 'landing_view'
  | 'quick_try_clicked'
  | 'onboarding_step_viewed'
  | 'onboarding_completed'
  | 'campaign_analyzed'
  | 'hook_studio_generated'
  | 'rejection_shield_run'
  | 'slice_chat_sent'
  | 'pro_checkout_clicked';

export interface TelemetryEvent {
  id: string;
  eventName: TelemetryEventName;
  page: string;
  sessionId: string;
  userId?: string;
  userEmail?: string;
  metadata?: Record<string, string | number | boolean>;
  timestamp: string;
}

export interface TelemetryFunnelStep {
  eventName: TelemetryEventName;
  label: string;
  count: number;
  uniqueSessions: number;
  conversionFromTopPercent: number;
}

export interface AdminTelemetrySummary {
  consentStats: {
    acceptedAll: number;
    essentialOnly: number;
    totalDecisions: number;
    acceptanceRatePercent: number;
  };
  kpis: {
    totalEvents: number;
    uniqueSessions: number;
    onboardingCompletions: number;
    campaignsAudited: number;
    proCheckoutClicks: number;
  };
  funnel: TelemetryFunnelStep[];
  topFeatures: Array<{
    feature: string;
    eventName: TelemetryEventName;
    count: number;
  }>;
  topCampaignUrls: Array<{
    url: string;
    title?: string;
    count: number;
    lastAnalyzedAt: string;
  }>;
  recentEvents: TelemetryEvent[];
}

export type AdminHealthCheckStatus = 'connected' | 'missing';

export interface AdminHealthSubsystemCheck {
  id: 'supabase' | 'gemini' | 'youtube' | 'apify' | 'whop';
  label: string;
  status: AdminHealthCheckStatus;
  detail: string;
}

export interface AdminSystemHealthResponse {
  ok: boolean;
  allConnected: boolean;
  checkedAt: string;
  storageMode: 'supabase' | 'local_json';
  cacheHitsSaved: number;
  activeCachedCampaigns: number;
  checks: AdminHealthSubsystemCheck[];
}

export interface DiscoveredCatalogCampaign {
  id: string;
  title: string;
  url: string;
  cpmRate: number;
  remainingBudget: number;
  totalBudget: number;
  budgetLeftPct: number;
  allowedPlatforms: AllowedPlatform[];
  categoryTag: string;
  startDateCutoff?: string;
  summary?: string;
  aiBanned?: boolean;
  mandatoryHashtags?: string[];
  source?: 'live' | 'cache' | 'featured';
}

export interface DiscoveredCatalogCacheState {
  campaigns: DiscoveredCatalogCampaign[];
  cachedAt: string;
  lastManualRefreshAt?: string;
  cookieNeedsRefresh?: boolean;
  source?: 'live' | 'cached_fallback' | 'featured_fallback';
}

export interface DiscoverCampaignsResponse {
  ok: boolean;
  campaigns: DiscoveredCatalogCampaign[];
  cached: boolean;
  cookieNeedsRefresh: boolean;
  lastSyncedAt: string | null;
  nextRefreshAvailableAt?: string | null;
  source?: 'live' | 'cached_fallback' | 'featured_fallback';
}

export type PulseEventKind = 'audit' | 'shield' | 'payout' | 'upgrade' | 'hooks';

export interface PulseEvent {
  id: string;
  kind: PulseEventKind;
  actorLabel: string;
  prefixText: string;
  highlightText: string;
  suffixText: string;
  sourceLabel: string;
  locationLabel: string;
  timestamp: string;
  relativeTimeLabel: string;
}

export interface PulseFeedResponse {
  ok: boolean;
  events: PulseEvent[];
  generatedAt: string;
}

