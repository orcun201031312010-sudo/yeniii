import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Bookmark,
  Check,
  CheckSquare,
  ChevronRight,
  Coins,
  Columns3,
  Download,
  ExternalLink,
  Eye,
  Film,
  Loader2,
  Pencil,
  Pin,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Square,
  Target,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import type {
  Campaign,
  PublicUser,
  PublishedClipStatus,
} from '../../shared/types';
import {
  computeCampaignRulesCount,
  computeEnhancedOpportunityScore,
  computeMonthlyPayoutSummary,
  normalizeClipPayoutStage,
  type NormalizedClipPayoutStage,
} from '../../shared/engine';
import { api, type TrackerPayload } from '../lib/api';
import { CelebrationBurst } from './ui/CelebrationBurst';
import { useToast } from './ui/ToastStack';
import {
  AnimatedNumber,
  InteractiveAreaChart,
  type AreaChartPoint,
} from './MotionPrimitives';
import { FlexCardModal } from './FlexCardModal';
import { playCopyTick, playScanComplete } from '../utils/studioSound';

interface MyClipsAndSavedTabProps {
  campaigns: Campaign[];
  activeCampaign: Campaign | null;
  user?: PublicUser | null;
  hasConnectedYouTube?: boolean;
  initialTracker?: TrackerPayload | null;
  onUserUpdated?: (user: PublicUser) => void;
  onSelectCampaign: (campaign: Campaign) => void;
  onCampaignsChanged: (campaigns: Campaign[]) => void;
  onTrackerUpdated?: (payload: TrackerPayload) => void;
  onOpenCredits?: () => void;
  onOpenFlexCard?: () => void;
}

type ChartTimeframe = '7D' | '30D' | '90D' | 'ALL';
type PlatformFilter = 'all' | 'tiktok' | 'youtube' | 'instagram';
type StageFilter =
  | 'all'
  | 'pipeline'
  | 'Pending Review'
  | 'Approved'
  | 'Paid';

const PIPELINE_STAGES: NormalizedClipPayoutStage[] = [
  'Pending Review',
  'Approved',
  'Paid',
];

const TIMEFRAME_OPTIONS: ChartTimeframe[] = ['7D', '30D', '90D', 'ALL'];

function stripCsvEmojis(value: string): string {
  return value
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .trim();
}

function csvCell(value: string | number | undefined): string {
  const str = stripCsvEmojis(String(value ?? ''));
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function computeClipperLevel(params: {
  totalEarningsUsd: number;
  clipCount: number;
  totalViews: number;
  streakDays: number;
}): { level: number; progressPercent: number; nextLevelXp: number; xp: number } {
  const xp = Math.max(
    0,
    Math.round(
      params.totalEarningsUsd * 12 +
        params.clipCount * 45 +
        params.totalViews / 400 +
        params.streakDays * 15
    )
  );
  const thresholds = [0, 200, 500, 1000, 1800, 3000, 5000, 8000, 12500, 18000];
  let level = 1;
  for (let i = 1; i < thresholds.length; i++) {
    if (xp >= thresholds[i]) {
      level = i + 1;
    } else {
      break;
    }
  }
  const currentFloor = thresholds[Math.min(level - 1, thresholds.length - 1)] || 0;
  const nextCeil =
    thresholds[Math.min(level, thresholds.length - 1)] || currentFloor + 5000;
  const span = Math.max(100, nextCeil - currentFloor);
  const progressPercent =
    level >= thresholds.length
      ? 100
      : Math.max(6, Math.min(100, Math.round(((xp - currentFloor) / span) * 100)));

  return { level, progressPercent, nextLevelXp: nextCeil, xp };
}

export function MyClipsAndSavedTab({
  campaigns,
  activeCampaign,
  user,
  hasConnectedYouTube = false,
  initialTracker = null,
  onUserUpdated,
  onSelectCampaign,
  onCampaignsChanged,
  onTrackerUpdated,
  onOpenCredits,
  onOpenFlexCard,
}: MyClipsAndSavedTabProps) {
  const { pushToast } = useToast();
  const [tracker, setTracker] = useState<TrackerPayload | null>(initialTracker);
  const [loadingTracker, setLoadingTracker] = useState<boolean>(!initialTracker);
  const [momentumMetric, setMomentumMetric] = useState<'earnings' | 'views'>('earnings');
  const [timeframe, setTimeframe] = useState<ChartTimeframe>('30D');
  const [syncing, setSyncing] = useState(false);
  const [autoImportMatched, setAutoImportMatched] = useState(true);
  const [flexCardOpen, setFlexCardOpen] = useState(false);

  // Activity feed filters
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>('all');
  const [stageFilter, setStageFilter] = useState<StageFilter>('all');

  const logFormRef = useRef<HTMLFormElement>(null);
  const postUrlInputRef = useRef<HTMLInputElement>(null);
  const activitySectionRef = useRef<HTMLDivElement>(null);

  const onTrackerUpdatedRef = useRef(onTrackerUpdated);
  onTrackerUpdatedRef.current = onTrackerUpdated;
  const pushToastRef = useRef(pushToast);
  pushToastRef.current = pushToast;
  const hasTrackerDataRef = useRef(Boolean(initialTracker));
  hasTrackerDataRef.current = Boolean(tracker);

  // Monthly Goal editing state
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalDraft, setGoalDraft] = useState<string>(
    String(user?.monthlyGoalUsd || 1500)
  );
  const [savingGoal, setSavingGoal] = useState(false);

  // Add clip form
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>('');
  const [postUrl, setPostUrl] = useState('');
  const [initialViews, setInitialViews] = useState('0');
  const [initialStatus, setInitialStatus] =
    useState<PublishedClipStatus>('Pending Review');
  const [submittingClip, setSubmittingClip] = useState(false);
  const [addBurst, setAddBurst] = useState(false);
  const [ownershipError, setOwnershipError] = useState<string | null>(null);
  const [vaultHandleDraft, setVaultHandleDraft] = useState<string>('');
  const [savingVaultHandle, setSavingVaultHandle] = useState(false);

  // Inline edits & Receipt upload
  const [viewDrafts, setViewDrafts] = useState<Record<string, string>>({});
  const [busyClipId, setBusyClipId] = useState<string | null>(null);
  const [verifyingClipId, setVerifyingClipId] = useState<string | null>(null);
  const [manualReviewPromptClipId, setManualReviewPromptClipId] = useState<string | null>(null);
  const [manualReviewReasons, setManualReviewReasons] = useState<Record<string, string>>({});
  const receiptInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const pendingManualReceiptFiles = useRef<Record<string, File>>({});

  // Saved campaigns search/action & Arbitrage Matrix compare
  const [savedSearch, setSavedSearch] = useState('');
  const [busySavedId, setBusySavedId] = useState<string | null>(null);
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>([]);
  const [showCompareMatrix, setShowCompareMatrix] = useState(false);

  useEffect(() => {
    if (initialTracker) {
      setTracker(initialTracker);
      setLoadingTracker(false);
    }
  }, [initialTracker]);

  useEffect(() => {
    let cancelled = false;
    if (!hasTrackerDataRef.current) {
      setLoadingTracker(true);
    }
    api
      .listTrackerClips()
      .then((data) => {
        if (cancelled) return;
        setTracker(data);
        onTrackerUpdatedRef.current?.(data);
      })
      .catch((err) => {
        if (cancelled) return;
        pushToastRef.current({
          kind: 'error',
          title: 'Failed to Load Clips',
          detail: err instanceof Error ? err.message : 'Unable to fetch tracked clips.',
        });
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingTracker(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const resolvedGoal = tracker?.monthlyGoalUsd ?? user?.monthlyGoalUsd;
    if (typeof resolvedGoal === 'number' && !editingGoal) {
      setGoalDraft(String(resolvedGoal));
    }
  }, [tracker?.monthlyGoalUsd, user?.monthlyGoalUsd, editingGoal]);

  useEffect(() => {
    if (activeCampaign?.id) {
      setSelectedCampaignId(activeCampaign.id);
    } else if (!selectedCampaignId && campaigns[0]?.id) {
      setSelectedCampaignId(campaigns[0].id);
    }
  }, [activeCampaign?.id, campaigns, selectedCampaignId]);

  const filteredSavedCampaigns = useMemo(() => {
    const q = savedSearch.trim().toLowerCase();
    const list = [...campaigns];
    if (!q) return list;
    return list.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.url.toLowerCase().includes(q) ||
        (c.rules?.mandatoryHashtags || []).some((t) => t.toLowerCase().includes(q))
    );
  }, [campaigns, savedSearch]);

  const compareRows = useMemo(() => {
    const chosen = selectedCompareIds
      .map((id) => campaigns.find((c) => c.id === id))
      .filter((c): c is Campaign => Boolean(c))
      .slice(0, 3);

    return chosen.map((c) => {
      const topOrAll =
        Array.isArray(c.topVideos) && c.topVideos.length > 0
          ? c.topVideos
          : c.videos || [];
      const opp = computeEnhancedOpportunityScore({
        budgetRemaining: c.budgetRemaining,
        budgetRemainingPercent: c.budgetRemainingPercent,
        cpmRate: c.cpmRate,
        startDate: c.startDate,
        videos: topOrAll,
        viewsToBeatTop5: c.viewsToBeatTop5 ?? c.kpis?.viewsToBeat5th,
        aiBanned: Boolean(c.rules?.aiBanned),
      });
      const rulesCount = computeCampaignRulesCount(c);
      return {
        campaign: c,
        cpmRate: typeof c.cpmRate === 'number' ? c.cpmRate : 0,
        budgetPercent:
          typeof c.budgetRemainingPercent === 'number'
            ? c.budgetRemainingPercent
            : null,
        budgetRemaining:
          typeof c.budgetRemaining === 'number' ? c.budgetRemaining : null,
        opportunityScore: opp.score,
        avgViewsPerDay: opp.avgViewsPerDay,
        rulesCount,
      };
    });
  }, [campaigns, selectedCompareIds]);

  const highestRoiId = useMemo(() => {
    if (compareRows.length < 2) return null;
    const sorted = [...compareRows].sort((a, b) => {
      if (b.opportunityScore !== a.opportunityScore) {
        return b.opportunityScore - a.opportunityScore;
      }
      return b.cpmRate - a.cpmRate;
    });
    return sorted[0]?.campaign.id || null;
  }, [compareRows]);

  function toggleCompareSelection(campaignId: string) {
    setSelectedCompareIds((prev) => {
      if (prev.includes(campaignId)) {
        const next = prev.filter((id) => id !== campaignId);
        if (next.length < 2) setShowCompareMatrix(false);
        return next;
      }
      if (prev.length >= 3) {
        pushToast({
          kind: 'info',
          title: 'Maximum 3 Campaigns',
          detail: 'Unselect one campaign before adding another to the comparison matrix.',
        });
        return prev;
      }
      return [...prev, campaignId];
    });
  }

  function focusLogClipForm() {
    logFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => {
      postUrlInputRef.current?.focus();
    }, 180);
  }

  function applyActivityFilterAndScroll(patch: {
    platform?: PlatformFilter;
    stage?: StageFilter;
  }) {
    if (patch.platform !== undefined) setPlatformFilter(patch.platform);
    if (patch.stage !== undefined) setStageFilter(patch.stage);
    activitySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function handleAddClip(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCampaignId || !postUrl.trim()) return;
    setSubmittingClip(true);
    setOwnershipError(null);
    try {
      const payload = await api.addTrackerClip({
        campaignId: selectedCampaignId,
        postUrl: postUrl.trim(),
        initialViews: Math.max(0, Math.round(Number(initialViews) || 0)),
        status: initialStatus,
      });
      setTracker(payload);
      onTrackerUpdated?.(payload);
      if (payload.user) {
        onUserUpdated?.(payload.user);
      }
      playScanComplete();
      setPostUrl('');
      setInitialViews('0');
      setOwnershipError(null);
      setAddBurst(true);
      window.setTimeout(() => setAddBurst(false), 1100);
      pushToast({
        kind: 'success',
        title: 'Clip Logged',
        detail: 'Added to your personal payout tracker.',
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Check the URL and campaign selection.';
      const status = (err as { status?: number }).status;
      if (status === 403 || msg.toLowerCase().includes('account vault')) {
        setOwnershipError(msg);
        const match = postUrl.trim().match(/\/@([a-zA-Z0-9._-]{1,64})/i);
        if (match?.[1] && !vaultHandleDraft.trim()) {
          setVaultHandleDraft(`@${match[1]}`);
        }
      }
      pushToast({
        kind: 'error',
        title: 'Could Not Log Clip',
        detail: msg,
      });
    } finally {
      setSubmittingClip(false);
    }
  }

  async function handleQuickSaveVaultHandle(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = vaultHandleDraft.trim().replace(/^@+/, '');
    if (!cleaned) return;
    const formatted = `@${cleaned}`;
    const existing = Array.isArray(user?.accountVault) ? user.accountVault : [];
    const merged = Array.from(
      new Set(
        [...existing, formatted].map((h) => h.trim()).filter(Boolean)
      )
    );
    setSavingVaultHandle(true);
    try {
      const res = await api.updateProfile({ accountVault: merged });
      onUserUpdated?.(res.user);
      setOwnershipError(null);
      setVaultHandleDraft('');
      pushToast({
        kind: 'success',
        title: 'Account Vault Updated',
        detail: `Added ${formatted} to your verified posting handles. Click Add to log your clip.`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Could Not Save Handle',
        detail: err instanceof Error ? err.message : 'Unable to update Account Vault.',
      });
    } finally {
      setSavingVaultHandle(false);
    }
  }

  async function handleReceiptUpload(
    clipId: string,
    file: File | null,
    forceManualReview = false
  ) {
    if (!file) return;
    setVerifyingClipId(clipId);
    try {
      const res = await api.verifyClipPayout(clipId, file, forceManualReview);
      setManualReviewPromptClipId(null);
      delete pendingManualReceiptFiles.current[clipId];
      const refreshed = await api.listTrackerClips();
      setTracker(refreshed);
      onTrackerUpdated?.(refreshed);
      if (res.user) {
        onUserUpdated?.(res.user);
      }
      playScanComplete();
      if (res.pendingReview) {
        const amt = Number(res.pendingVerifiedAmount || 0).toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
        pushToast({
          kind: 'info',
          title: 'Pending Admin Review',
          detail:
            res.message ||
            `Receipt for $${amt} queued for manual Admin approval before payout credits are granted.`,
        });
      } else {
        const amt = Number(res.verifiedAmount || 0).toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
        pushToast({
          kind: 'success',
          title: 'Payout Receipt Verified',
          detail:
            res.message ||
            `Verified $${amt} payout${
              typeof res.creditsAwarded === 'number' && res.creditsAwarded > 0
                ? ` (+${res.creditsAwarded} Studio Credits)`
                : ''
            }.`,
        });
      }
    } catch (err: any) {
      const isTransient =
        err?.isTransientAiOutage ||
        err?.status === 503 ||
        err?.status === 429 ||
        err?.isNonJsonResponse ||
        (err instanceof Error &&
          (err.message.includes('temporarily busy') ||
           err.message.includes('503') ||
           err.message.includes('429') ||
           err.message.includes('returned HTTP') ||
           err.message.includes('manual Admin review')));
      if (isTransient) {
        pendingManualReceiptFiles.current[clipId] = file;
        setManualReviewPromptClipId(clipId);
        const detailMsg =
          err instanceof Error
            ? err.message
            : 'AI Vision Auditor is temporarily busy. Click Submit for Manual Admin Review below to queue your receipt instantly.';
        setManualReviewReasons((prev) => ({ ...prev, [clipId]: detailMsg }));
        pushToast({
          kind: 'info',
          title: 'AI Vision Auditor Busy',
          detail: detailMsg,
        });
      } else {
        pushToast({
          kind: 'error',
          title: 'Receipt Audit Rejected',
          detail: err instanceof Error ? err.message : 'Unable to verify payout screenshot.',
        });
      }
    } finally {
      setVerifyingClipId(null);
      const input = receiptInputRefs.current[clipId];
      if (input) input.value = '';
    }
  }

  async function handleUpdateClip(
    clipId: string,
    patch: { views?: number; status?: PublishedClipStatus }
  ) {
    setBusyClipId(clipId);
    try {
      const payload = await api.updateTrackerClip(clipId, patch);
      setTracker(payload);
      onTrackerUpdated?.(payload);
      pushToast({
        kind: 'success',
        title: 'Clip Updated',
        detail: 'Earnings recalculated automatically.',
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Update Failed',
        detail: err instanceof Error ? err.message : 'Unable to update clip.',
      });
    } finally {
      setBusyClipId(null);
    }
  }

  async function handleDeleteClip(clipId: string) {
    setBusyClipId(clipId);
    try {
      const payload = await api.deleteTrackerClip(clipId);
      setTracker(payload);
      onTrackerUpdated?.(payload);
      pushToast({
        kind: 'info',
        title: 'Clip Removed',
        detail: 'Removed from personal tracker.',
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Delete Failed',
        detail: err instanceof Error ? err.message : 'Unable to remove clip.',
      });
    } finally {
      setBusyClipId(null);
    }
  }

  async function handleSyncViewsUnified() {
    setSyncing(true);
    try {
      const hasYtClips = (tracker?.clips || []).some((c) => c.platform === 'youtube');
      if (hasConnectedYouTube || hasYtClips) {
        const payload = await api.syncYouTubeClips({
          autoImportMatched: hasConnectedYouTube && autoImportMatched,
          campaignId: activeCampaign?.id,
          refreshChannels: hasConnectedYouTube && autoImportMatched,
        });
        setTracker(payload);
        onTrackerUpdated?.(payload);
        if (payload.user) {
          onUserUpdated?.(payload.user);
        }
        playScanComplete();
        pushToast({
          kind: 'success',
          title: 'Views Synced',
          detail: `Updated ${payload.syncedCount} clip(s)${
            payload.autoImportedCount > 0
              ? ` and auto-imported ${payload.autoImportedCount} matched Short(s).`
              : '.'
          }`,
        });
      } else {
        const payload = await api.syncTrackerClips();
        setTracker(payload);
        onTrackerUpdated?.(payload);
        pushToast({
          kind: 'success',
          title: 'Views Synced',
          detail: `Refreshed ${payload.clips.length} tracked clip(s).`,
        });
      }
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Sync Failed',
        detail: err instanceof Error ? err.message : 'Unable to sync clip metrics.',
      });
    } finally {
      setSyncing(false);
    }
  }

  async function handleSaveMonthlyGoal(e: React.FormEvent) {
    e.preventDefault();
    const parsedGoal = Math.round(Number(goalDraft));
    if (!Number.isFinite(parsedGoal) || parsedGoal < 50 || parsedGoal > 1_000_000) {
      pushToast({
        kind: 'error',
        title: 'Invalid Monthly Target',
        detail: 'Enter a target between $50 and $1,000,000.',
      });
      return;
    }
    setSavingGoal(true);
    try {
      const payload = await api.updateMonthlyGoal(parsedGoal);
      setTracker(payload);
      onTrackerUpdated?.(payload);
      if (payload.user) {
        onUserUpdated?.(payload.user);
      }
      setEditingGoal(false);
      pushToast({
        kind: 'success',
        title: 'Monthly Goal Updated',
        detail: `Target set to $${parsedGoal.toLocaleString('en-US')} per month.`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Save Failed',
        detail: err instanceof Error ? err.message : 'Unable to save monthly goal.',
      });
    } finally {
      setSavingGoal(false);
    }
  }

  function handleExportCsv() {
    const allClips = tracker?.clips || [];
    const header = [
      'Campaign',
      'Platform',
      'Payout Status',
      'Post URL',
      'Views',
      'CPM ($)',
      'Max Payout ($)',
      'Estimated Earnings ($)',
      'Created At',
    ];
    const rows = allClips.map((c) =>
      [
        csvCell(c.campaignTitle),
        csvCell(c.platform),
        csvCell(normalizeClipPayoutStage(c.status)),
        csvCell(c.postUrl),
        csvCell(c.views),
        csvCell(c.cpmRate),
        csvCell(c.maxPayoutPerClip),
        csvCell(c.estimatedEarnings.toFixed(2)),
        csvCell(c.createdAt),
      ].join(',')
    );
    const csv = [header.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `clipfy-payout-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    playCopyTick();
  }

  async function handleTogglePin(campaign: Campaign) {
    setBusySavedId(campaign.id);
    try {
      const res = await api.togglePinCampaign(campaign.id, !campaign.isPinned);
      const updated = campaigns
        .map((c) => (c.id === res.campaign.id ? res.campaign : c))
        .sort((a, b) => {
          const pinDiff = (b.isPinned ? 1 : 0) - (a.isPinned ? 1 : 0);
          if (pinDiff !== 0) return pinDiff;
          return Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || '');
        });
      onCampaignsChanged(updated);
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Pin Failed',
        detail: err instanceof Error ? err.message : 'Unable to pin campaign.',
      });
    } finally {
      setBusySavedId(null);
    }
  }

  async function handleDeleteSaved(campaignId: string) {
    setBusySavedId(campaignId);
    try {
      await api.deleteSavedCampaign(campaignId);
      onCampaignsChanged(campaigns.filter((c) => c.id !== campaignId));
      pushToast({
        kind: 'info',
        title: 'Campaign Deleted',
        detail: 'Removed from your saved library.',
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Delete Failed',
        detail: err instanceof Error ? err.message : 'Unable to delete saved campaign.',
      });
    } finally {
      setBusySavedId(null);
    }
  }

  const clips = useMemo(() => tracker?.clips || [], [tracker?.clips]);
  const totalTrackedViews = useMemo(
    () => clips.reduce((sum, clip) => sum + (Number(clip.views) || 0), 0),
    [clips]
  );
  const payoutSummary = useMemo(
    () =>
      computeMonthlyPayoutSummary(
        clips,
        tracker?.monthlyGoalUsd ?? user?.monthlyGoalUsd
      ),
    [clips, tracker?.monthlyGoalUsd, user?.monthlyGoalUsd]
  );

  // 30-day trend calculation
  const trendStats = useMemo(() => {
    const now = Date.now();
    const thirtyDaysAgo = now - 30 * 86_400_000;
    let recentEarnings = 0;
    let priorEarnings = 0;
    for (const c of clips) {
      const ms = Date.parse(c.createdAt || '');
      const amt = Math.max(0, Number(c.estimatedEarnings) || 0);
      if (!Number.isFinite(ms) || ms >= thirtyDaysAgo) {
        recentEarnings += amt;
      } else {
        priorEarnings += amt;
      }
    }
    const pct =
      priorEarnings > 0
        ? Math.round((recentEarnings / priorEarnings) * 100)
        : recentEarnings > 0
        ? 100
        : 0;
    return {
      recentEarnings: Number(recentEarnings.toFixed(2)),
      pct,
    };
  }, [clips]);

  // Clipper Level circular ring calculation
  const clipperLevel = useMemo(
    () =>
      computeClipperLevel({
        totalEarningsUsd: payoutSummary.totalEstimatedEarnings,
        clipCount: clips.length,
        totalViews: totalTrackedViews,
        streakDays: user?.streakDays || 0,
      }),
    [payoutSummary.totalEstimatedEarnings, clips.length, totalTrackedViews, user?.streakDays]
  );

  // Chart points dynamically binned by timeframe (7D | 30D | 90D | ALL)
  const chartPoints = useMemo<AreaChartPoint[]>(() => {
    if (clips.length === 0) return [];
    const now = Date.now();
    const earliestClipMs = clips.reduce((minMs, c) => {
      const ms = Date.parse(c.createdAt || '');
      return Number.isFinite(ms) ? Math.min(minMs, ms) : minMs;
    }, now);

    let spanDays = 30;
    if (timeframe === '7D') spanDays = 7;
    else if (timeframe === '30D') spanDays = 30;
    else if (timeframe === '90D') spanDays = 90;
    else {
      const diffDays = Math.ceil((now - earliestClipMs) / 86_400_000);
      spanDays = Math.max(7, Math.min(365, diffDays || 30));
    }

    const bucketCount = timeframe === '7D' ? 7 : 8;
    const points: AreaChartPoint[] = [];

    for (let i = 0; i < bucketCount; i++) {
      const ratio = i / Math.max(1, bucketCount - 1);
      const bucketEndMs = now - (1 - ratio) * spanDays * 86_400_000;
      const bucketDate = new Date(bucketEndMs);
      bucketDate.setHours(23, 59, 59, 999);
      const cutoffMs = bucketDate.getTime();

      const label = bucketDate.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
      });

      let cumViews = 0;
      let cumEarnings = 0;
      for (const c of clips) {
        const createdMs = Date.parse(c.createdAt || '');
        const effectiveMs = Number.isFinite(createdMs) ? createdMs : now;
        if (effectiveMs <= cutoffMs) {
          cumViews += Math.max(0, Number(c.views) || 0);
          cumEarnings += Math.max(0, Number(c.estimatedEarnings) || 0);
        }
      }

      points.push({
        label,
        value:
          momentumMetric === 'earnings'
            ? Number(cumEarnings.toFixed(2))
            : cumViews,
        secondaryLabel:
          momentumMetric === 'earnings'
            ? `${Math.round(cumViews).toLocaleString('en-US')} tracked views`
            : `$${cumEarnings.toLocaleString('en-US', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })} est. payout`,
      });
    }
    return points;
  }, [clips, momentumMetric, timeframe]);

  // Filtered Activity Feed
  const filteredClips = useMemo(() => {
    return clips.filter((clip) => {
      if (platformFilter !== 'all' && clip.platform !== platformFilter) {
        return false;
      }
      const normalizedStage = normalizeClipPayoutStage(clip.status);
      if (stageFilter === 'pipeline') {
        if (normalizedStage === 'Paid') return false;
      } else if (stageFilter !== 'all' && normalizedStage !== stageFilter) {
        return false;
      }
      return true;
    });
  }, [clips, platformFilter, stageFilter]);

  const userCredits = user?.credits ?? 0;
  const creditsUsdValue = (userCredits * 0.2).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  const levelRingSize = 52;
  const levelRingStroke = 3.5;
  const levelRingRadius = (levelRingSize - levelRingStroke) / 2;
  const levelRingCircumference = 2 * Math.PI * levelRingRadius;
  const levelRingOffset =
    levelRingCircumference * (1 - clipperLevel.progressPercent / 100);

  const hasActiveFilters = platformFilter !== 'all' || stageFilter !== 'all';

  return (
    <div className="space-y-6">
      {/* 1. Whop-Style Hero Balance & Circular Clipper Level Header */}
      <section className="rounded-xl studio-card p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-zinc-400">
              Tracked Portfolio Earnings
            </div>
            <div className="text-4xl sm:text-5xl font-semibold tracking-tight font-mono-num tabular-nums text-zinc-50">
              <AnimatedNumber
                value={Number(payoutSummary.totalEstimatedEarnings)}
                prefix="$"
                minimumFractionDigits={2}
                maximumFractionDigits={2}
              />
            </div>
            <div className="inline-flex items-center gap-1.5 text-xs font-mono-num text-emerald-400 pt-0.5">
              <TrendingUp className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
              <span>
                +$
                {trendStats.recentEarnings.toLocaleString('en-US', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}{' '}
                ({trendStats.pct}%) vs past 30 days
              </span>
            </div>
          </div>

          {/* Circular-Ring Clipper Level Badge */}
          <div className="flex items-center gap-3 self-start rounded-xl bg-[#09090B] border border-zinc-800/90 px-3.5 py-2.5 shrink-0">
            <div
              className="relative inline-flex items-center justify-center shrink-0"
              style={{ width: levelRingSize, height: levelRingSize }}
            >
              <svg
                width={levelRingSize}
                height={levelRingSize}
                viewBox={`0 0 ${levelRingSize} ${levelRingSize}`}
                className="-rotate-90 overflow-visible"
                aria-hidden="true"
              >
                <defs>
                  <filter id="clipperLevelGlow" x="-30%" y="-30%" width="160%" height="160%">
                    <feDropShadow dx="0" dy="0" stdDeviation="2.2" floodColor="rgba(16, 185, 129, 0.55)" />
                  </filter>
                </defs>
                <circle
                  cx={levelRingSize / 2}
                  cy={levelRingSize / 2}
                  r={levelRingRadius}
                  fill="none"
                  stroke="rgba(255, 255, 255, 0.08)"
                  strokeWidth={levelRingStroke}
                />
                <circle
                  cx={levelRingSize / 2}
                  cy={levelRingSize / 2}
                  r={levelRingRadius}
                  fill="none"
                  stroke="#10B981"
                  strokeWidth={levelRingStroke}
                  strokeLinecap="round"
                  strokeDasharray={levelRingCircumference}
                  strokeDashoffset={levelRingOffset}
                  filter="url(#clipperLevelGlow)"
                  style={{
                    transition: 'stroke-dashoffset 720ms cubic-bezier(0.16, 1, 0.3, 1)',
                  }}
                />
              </svg>
              <span className="absolute inset-0 flex items-center justify-center text-xs font-mono-num font-bold text-emerald-400">
                L{clipperLevel.level}
              </span>
            </div>
            <div className="space-y-0.5">
              <div className="text-xs font-semibold text-zinc-100">
                Level {clipperLevel.level} Clipper
              </div>
              <div className="text-[11px] font-mono-num text-zinc-400">
                {clipperLevel.progressPercent}% to Level {clipperLevel.level + 1}
              </div>
              <div className="text-[10px] font-mono-num text-zinc-500">
                {clips.length} clips &middot; {totalTrackedViews.toLocaleString('en-US')} views
              </div>
            </div>
          </div>
        </div>

        {/* 2. 4 Full-Width Horizontal Dark Action Pills */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <button
            type="button"
            onClick={focusLogClipForm}
            className="w-full py-2.5 px-3 rounded-xl bg-[#141417] hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-100 inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <Plus className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={2} />
            <span>Log Clip</span>
          </button>

          <button
            type="button"
            onClick={handleSyncViewsUnified}
            disabled={syncing || (clips.length === 0 && !hasConnectedYouTube)}
            className="w-full py-2.5 px-3 rounded-xl bg-[#141417] hover:bg-zinc-800 border border-zinc-800 disabled:opacity-50 text-xs font-medium text-zinc-100 inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-indigo-400 shrink-0 ${
                syncing ? 'animate-spin' : ''
              }`}
              strokeWidth={1.75}
            />
            <span>{syncing ? 'Syncing...' : 'Sync Views'}</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={clips.length === 0}
            className="w-full py-2.5 px-3 rounded-xl bg-[#141417] hover:bg-zinc-800 border border-zinc-800 disabled:opacity-50 text-xs font-medium text-zinc-100 inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={1.75} />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (onOpenFlexCard) onOpenFlexCard();
              else setFlexCardOpen(true);
            }}
            className="w-full py-2.5 px-3 rounded-xl bg-[#141417] hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-100 inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <Award className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={1.75} />
            <span>Share Flex Card</span>
          </button>
        </div>

        {/* 3. Interactive Portfolio Chart with Timeframe Pills (7D | 30D | 90D | ALL) */}
        <div className="rounded-xl bg-[#09090B] border border-zinc-800/80 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <h3 className="text-xs sm:text-sm font-semibold text-zinc-100">
                Portfolio Performance Curve
              </h3>
              <p className="text-[11px] text-zinc-500">
                Cumulative {momentumMetric === 'earnings' ? 'estimated payout' : 'tracked views'} over selected timeframe
              </p>
            </div>

            <div
              role="tablist"
              aria-label="Momentum metric"
              className="inline-flex rounded-lg bg-[#111113] border border-zinc-800 p-0.5 gap-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={momentumMetric === 'earnings'}
                onClick={() => setMomentumMetric('earnings')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                  momentumMetric === 'earnings'
                    ? 'bg-zinc-100 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Earnings
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={momentumMetric === 'views'}
                onClick={() => setMomentumMetric('views')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                  momentumMetric === 'views'
                    ? 'bg-zinc-100 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Views
              </button>
            </div>
          </div>

          <InteractiveAreaChart
            data={chartPoints}
            tone={momentumMetric === 'earnings' ? 'emerald' : 'cyan'}
            valueFormat={momentumMetric === 'earnings' ? 'currency' : 'compact'}
            valueSuffix={momentumMetric === 'earnings' ? '' : ' views'}
            height={165}
            showLiveEndpointPulse
            showMilestoneMarkers
            emptyLabel="Log your first clip below to chart portfolio view and payout momentum."
          />

          {/* Timeframe Selector Pills right below the chart */}
          <div className="pt-1 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/70">
            <div
              role="group"
              aria-label="Chart timeframe"
              className="inline-flex items-center gap-1 pt-1"
            >
              {TIMEFRAME_OPTIONS.map((tf) => {
                const active = timeframe === tf;
                return (
                  <button
                    key={tf}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setTimeframe(tf)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-mono-num font-medium cursor-pointer transition-colors ${
                      active
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : 'bg-[#141417] text-zinc-400 hover:text-zinc-200 border border-zinc-800'
                    }`}
                  >
                    {tf}
                  </button>
                );
              })}
            </div>

            {hasConnectedYouTube && (
              <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer select-none pt-1">
                <input
                  type="checkbox"
                  checked={autoImportMatched}
                  onChange={(e) => setAutoImportMatched(e.target.checked)}
                  className="accent-emerald-500 rounded"
                />
                <span>Auto-import matched Shorts during Sync</span>
              </label>
            )}
          </div>
        </div>

        {/* 4. Itemized Balances & Studio Ledger + Monthly Goal Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 rounded-xl bg-[#09090B] border border-zinc-800/80 overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-800/80 flex items-center justify-between">
              <h3 className="text-xs sm:text-sm font-semibold text-zinc-100">
                Balances &amp; Studio Ledger
              </h3>
              <span className="text-[11px] font-mono-num text-zinc-500">
                Click row to filter
              </span>
            </div>

            <div className="divide-y divide-zinc-800/70">
              {/* Row 1: Verified Paid Payouts */}
              <button
                type="button"
                onClick={() =>
                  applyActivityFilterAndScroll({ platform: 'all', stage: 'Paid' })
                }
                className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#141417] transition-colors cursor-pointer text-left"
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium text-zinc-100">
                    Verified Paid Payouts
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    Clips marked Paid across tracked campaigns
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono-num text-sm font-semibold text-emerald-400 tabular-nums">
                    $
                    {Number(payoutSummary.verifiedPaidTotal).toLocaleString('en-US', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </span>
                  <ChevronRight className="w-4 h-4 text-zinc-500" strokeWidth={1.75} />
                </div>
              </button>

              {/* Row 2: Approved & Pending Pipeline */}
              <button
                type="button"
                onClick={() =>
                  applyActivityFilterAndScroll({ platform: 'all', stage: 'pipeline' })
                }
                className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#141417] transition-colors cursor-pointer text-left"
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium text-zinc-100">
                    Approved &amp; Pending Pipeline
                  </div>
                  <div className="text-[11px] font-mono-num text-zinc-500">
                    Approved $
                    {Number(payoutSummary.approvedTotal).toLocaleString('en-US', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}{' '}
                    &middot; Pending $
                    {Number(payoutSummary.pendingReviewTotal).toLocaleString('en-US', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono-num text-sm font-semibold text-zinc-100 tabular-nums">
                    $
                    {Number(payoutSummary.approvedPendingTotal).toLocaleString('en-US', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </span>
                  <ChevronRight className="w-4 h-4 text-zinc-500" strokeWidth={1.75} />
                </div>
              </button>

              {/* Row 3..5: Itemized Platform Earnings */}
              {payoutSummary.platformBreakdown.map((item) => {
                const label =
                  item.platform === 'youtube'
                    ? 'YouTube Shorts Earnings'
                    : item.platform === 'instagram'
                    ? 'Instagram Reels Earnings'
                    : 'TikTok Earnings';
                const dotColor =
                  item.platform === 'youtube'
                    ? 'bg-rose-400'
                    : item.platform === 'instagram'
                    ? 'bg-amber-400'
                    : 'bg-indigo-400';
                return (
                  <button
                    key={item.platform}
                    type="button"
                    onClick={() =>
                      applyActivityFilterAndScroll({
                        platform: item.platform,
                        stage: 'all',
                      })
                    }
                    className="w-full px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-[#141417] transition-colors cursor-pointer text-left"
                  >
                    <div className="inline-flex items-center gap-2 min-w-0">
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} />
                      <span className="text-xs font-medium text-zinc-200 truncate">
                        {label}
                      </span>
                      <span className="text-[11px] font-mono-num text-zinc-500">
                        ({item.sharePercent}%)
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono-num text-xs font-semibold text-zinc-200 tabular-nums">
                        $
                        {Number(item.earnings).toLocaleString('en-US', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </span>
                      <ChevronRight className="w-4 h-4 text-zinc-500" strokeWidth={1.75} />
                    </div>
                  </button>
                );
              })}

              {/* Row 6: Studio Credits Balance (Non-cash platform credits) */}
              <button
                type="button"
                onClick={() => onOpenCredits?.()}
                className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#141417] transition-colors cursor-pointer text-left"
              >
                <div className="min-w-0">
                  <div className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-100">
                    <Coins className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={1.75} />
                    <span>Studio Credits Balance</span>
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    Non-cash platform credits for live campaign audits &amp; AI hooks
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <div className="text-right font-mono-num tabular-nums">
                    <span className="text-xs font-semibold text-emerald-400 block">
                      ${creditsUsdValue} value
                    </span>
                    <span className="text-[11px] text-zinc-400">
                      {userCredits.toLocaleString('en-US')} Cr
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-zinc-500" strokeWidth={1.75} />
                </div>
              </button>
            </div>
          </div>

          {/* Monthly Income Goal Card */}
          <div
            aria-label="Monthly Income Goal Tracker"
            className="lg:col-span-5 rounded-xl bg-[#09090B] border border-zinc-800/80 p-4 sm:p-5 flex flex-col justify-between gap-4"
          >
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2">
                  <Target className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                  <span className="text-xs sm:text-sm font-semibold text-zinc-100">
                    Monthly Income Goal
                  </span>
                </div>

                {!editingGoal ? (
                  <button
                    type="button"
                    onClick={() => {
                      setGoalDraft(String(payoutSummary.monthlyGoalUsd));
                      setEditingGoal(true);
                    }}
                    className="h-7 px-2.5 rounded-md bg-[#141417] border border-zinc-800 hover:border-zinc-600 text-[11px] font-medium text-zinc-300 inline-flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <Pencil className="w-3 h-3 text-zinc-400" strokeWidth={1.75} />
                    <span>Edit Goal</span>
                  </button>
                ) : (
                  <form
                    onSubmit={handleSaveMonthlyGoal}
                    className="inline-flex items-center gap-1.5"
                  >
                    <span className="text-xs font-mono-num text-zinc-400">$</span>
                    <input
                      type="number"
                      min={50}
                      max={1000000}
                      step={50}
                      aria-label="Monthly income goal in USD"
                      value={goalDraft}
                      onChange={(e) => setGoalDraft(e.target.value)}
                      className="w-24 h-7 px-2 rounded-md bg-[#111113] border border-zinc-700 focus:border-zinc-500 focus:outline-none text-xs font-mono-num text-zinc-100"
                    />
                    <button
                      type="submit"
                      disabled={savingGoal}
                      className="h-7 px-2.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 hover:bg-emerald-500/25 text-[11px] font-medium text-emerald-400 inline-flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      {savingGoal ? (
                        <Loader2 className="w-3 h-3 animate-spin" strokeWidth={1.75} />
                      ) : (
                        <Check className="w-3 h-3" strokeWidth={1.75} />
                      )}
                      <span>Save</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingGoal(false)}
                      className="h-7 px-2 rounded-md bg-[#141417] border border-zinc-800 text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </form>
                )}
              </div>

              <div className="space-y-1">
                <div className="text-2xl font-semibold tabular-nums font-mono-num text-emerald-400">
                  $
                  {Number(payoutSummary.verifiedPaidTotal).toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </div>
                <div className="text-xs font-mono-num text-zinc-400">
                  paid of ${Number(payoutSummary.monthlyGoalUsd).toLocaleString('en-US')} monthly target ({payoutSummary.progressPercent}%)
                </div>
              </div>

              <div className="relative w-full h-2 rounded-full bg-zinc-900 border border-zinc-800 overflow-hidden">
                {payoutSummary.pipelineProgressPercent > payoutSummary.progressPercent && (
                  <div
                    style={{ width: `${payoutSummary.pipelineProgressPercent}%` }}
                    className="absolute inset-y-0 left-0 bg-indigo-500/35 transition-all duration-500"
                  />
                )}
                <div
                  style={{ width: `${payoutSummary.progressPercent}%` }}
                  className="relative h-full rounded-full bg-emerald-500 transition-all duration-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-zinc-800/70">
              <div className="rounded-lg bg-[#111113] border border-zinc-800/80 px-3 py-2">
                <div className="text-[10px] font-medium text-zinc-400">
                  Logged Clips
                </div>
                <div className="text-base font-semibold font-mono-num text-zinc-100 mt-0.5">
                  <AnimatedNumber value={clips.length} />
                </div>
              </div>
              <div className="rounded-lg bg-[#111113] border border-zinc-800/80 px-3 py-2">
                <div className="text-[10px] font-medium text-zinc-400 flex items-center gap-1">
                  <Eye className="w-3 h-3 text-indigo-400" strokeWidth={1.75} />
                  <span>Tracked Views</span>
                </div>
                <div className="text-base font-semibold font-mono-num text-zinc-100 mt-0.5">
                  <AnimatedNumber value={Number(totalTrackedViews)} />
                </div>
              </div>
            </div>
          </div>
        </div>

        {tracker?.hasLowBudgetWarning && (
          <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 px-4 py-3 flex items-center gap-2.5 text-xs font-medium text-amber-300">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" strokeWidth={1.75} />
            <span>
              One or more tracked campaigns have less than 15% remaining budget. Submit views soon before budget depletes.
            </span>
          </div>
        )}

        {/* 5. Log New Clip Form */}
        <form
          ref={logFormRef}
          onSubmit={handleAddClip}
          className="rounded-xl bg-[#09090B] border border-zinc-800/80 p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
        >
          <div className="md:col-span-3 space-y-1">
            <label
              htmlFor="clip-campaign"
              className="block text-xs font-medium text-zinc-400"
            >
              Campaign
            </label>
            <select
              id="clip-campaign"
              required
              value={selectedCampaignId}
              onChange={(e) => setSelectedCampaignId(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-[#111113] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100"
            >
              {campaigns.length === 0 ? (
                <option value="">Analyze a campaign first</option>
              ) : (
                campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="md:col-span-4 space-y-1">
            <label
              htmlFor="clip-post-url"
              className="block text-xs font-medium text-zinc-400"
            >
              Published Clip URL
            </label>
            <input
              ref={postUrlInputRef}
              id="clip-post-url"
              type="url"
              required
              value={postUrl}
              onChange={(e) => setPostUrl(e.target.value)}
              placeholder="https://tiktok.com/@.../video/..."
              className="w-full h-9 px-3 rounded-lg bg-[#111113] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600"
            />
          </div>

          <div className="md:col-span-2 space-y-1">
            <label
              htmlFor="clip-initial-views"
              className="block text-xs font-medium text-zinc-400"
            >
              Views
            </label>
            <input
              id="clip-initial-views"
              type="number"
              min={0}
              value={initialViews}
              onChange={(e) => setInitialViews(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-[#111113] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-mono-num text-zinc-100"
            />
          </div>

          <div className="md:col-span-2 space-y-1">
            <label
              htmlFor="clip-status"
              className="block text-xs font-medium text-zinc-400"
            >
              Payout Stage
            </label>
            <select
              id="clip-status"
              value={initialStatus}
              onChange={(e) => setInitialStatus(e.target.value as PublishedClipStatus)}
              className="w-full h-9 px-3 rounded-lg bg-[#111113] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100"
            >
              {PIPELINE_STAGES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-1">
            <button
              type="submit"
              disabled={submittingClip || campaigns.length === 0 || !postUrl.trim()}
              className="relative w-full h-9 px-3 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white disabled:opacity-50 text-xs font-medium inline-flex items-center justify-center gap-1 shadow-sm cursor-pointer whitespace-nowrap transition-colors"
            >
              <CelebrationBurst active={addBurst} />
              {submittingClip ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
              ) : (
                <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
              )}
              <span>Add</span>
            </button>
          </div>
        </form>

        {ownershipError && (
          <div
            role="alert"
            className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3.5 space-y-2.5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2 text-xs text-amber-200 leading-relaxed">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" strokeWidth={1.75} />
                <div>
                  <div className="font-semibold text-amber-300">
                    Account Vault Ownership Verification Required
                  </div>
                  <div className="text-amber-200/90">{ownershipError}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOwnershipError(null)}
                aria-label="Dismiss ownership notice"
                className="text-amber-300/70 hover:text-amber-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <form
              onSubmit={handleQuickSaveVaultHandle}
              className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
            >
              <input
                type="text"
                value={vaultHandleDraft}
                onChange={(e) => setVaultHandleDraft(e.target.value)}
                placeholder="@your_posting_handle"
                aria-label="Add posting handle to Account Vault"
                className="flex-1 h-8 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-emerald-500/50 focus:outline-none text-xs font-code text-zinc-100 placeholder:text-zinc-600"
              />
              <button
                type="submit"
                disabled={savingVaultHandle || !vaultHandleDraft.trim()}
                className="h-8 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors"
              >
                {savingVaultHandle ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                <span>Save to Account Vault</span>
              </button>
            </form>
          </div>
        )}

        {/* 6. Clean Activity Clip Feed + Filter Dropdown Pills + Geometric Empty State */}
        <div ref={activitySectionRef} className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-zinc-100 tracking-tight">
                Activity
              </h3>
              <span className="px-2 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 font-mono-num text-[11px] text-zinc-400 tabular-nums">
                {filteredClips.length}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter clips by platform"
                value={platformFilter}
                onChange={(e) => setPlatformFilter(e.target.value as PlatformFilter)}
                className="h-8 px-2.5 rounded-lg bg-[#141417] border border-zinc-800 text-xs text-zinc-200 focus:border-zinc-600 focus:outline-none cursor-pointer"
              >
                <option value="all">Platform: All</option>
                <option value="tiktok">Platform: TikTok</option>
                <option value="youtube">Platform: YouTube Shorts</option>
                <option value="instagram">Platform: Instagram Reels</option>
              </select>

              <select
                aria-label="Filter clips by payout stage"
                value={stageFilter}
                onChange={(e) => setStageFilter(e.target.value as StageFilter)}
                className="h-8 px-2.5 rounded-lg bg-[#141417] border border-zinc-800 text-xs text-zinc-200 focus:border-zinc-600 focus:outline-none cursor-pointer"
              >
                <option value="all">Payout Stage: All</option>
                <option value="pipeline">Payout Stage: Approved &amp; Pending</option>
                <option value="Pending Review">Payout Stage: Pending Review</option>
                <option value="Approved">Payout Stage: Approved</option>
                <option value="Paid">Payout Stage: Paid</option>
              </select>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setPlatformFilter('all');
                    setStageFilter('all');
                  }}
                  className="h-8 px-2.5 rounded-lg bg-[#141417] border border-zinc-800 hover:border-zinc-700 text-xs text-zinc-400 hover:text-zinc-100 cursor-pointer transition-colors"
                >
                  Clear Filters
                </button>
              )}
            </div>
          </div>

          {loadingTracker ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-zinc-400">
              <Loader2 className="w-4 h-4 animate-spin text-zinc-400" strokeWidth={1.75} />
              <span>Loading tracked clips...</span>
            </div>
          ) : clips.length === 0 ? (
            <div className="rounded-xl bg-[#09090B] border border-zinc-800/80 p-10 text-center space-y-3">
              <div className="w-11 h-11 rounded-xl bg-[#111113] border border-zinc-800 flex items-center justify-center mx-auto text-zinc-400">
                <Receipt className="w-5 h-5" strokeWidth={1.6} />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-medium text-zinc-100">
                  No tracked clips yet
                </div>
                <p className="text-xs text-zinc-500 max-w-sm mx-auto leading-relaxed">
                  Log your first published TikTok, YouTube Shorts, or Instagram Reels link to monitor payouts and view velocity.
                </p>
              </div>
              <button
                type="button"
                onClick={focusLogClipForm}
                className="h-8 px-3.5 rounded-lg bg-[#141417] hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-100 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Plus className="w-3.5 h-3.5 text-emerald-400" strokeWidth={2} />
                <span>Log Clip</span>
              </button>
            </div>
          ) : filteredClips.length === 0 ? (
            <div className="rounded-xl bg-[#09090B] border border-zinc-800/80 p-8 text-center space-y-2.5">
              <div className="w-10 h-10 rounded-xl bg-[#111113] border border-zinc-800 flex items-center justify-center mx-auto text-zinc-500">
                <Film className="w-4 h-4" strokeWidth={1.6} />
              </div>
              <p className="text-xs text-zinc-400">
                No tracked clips match the selected filters.
              </p>
              <button
                type="button"
                onClick={() => {
                  setPlatformFilter('all');
                  setStageFilter('all');
                }}
                className="h-8 px-3 rounded-lg bg-[#141417] border border-zinc-800 text-xs font-medium text-zinc-200 cursor-pointer"
              >
                Show All Clips
              </button>
            </div>
          ) : (
            <div className="divide-y divide-zinc-800/70 rounded-xl bg-[#09090B] border border-zinc-800/80 overflow-hidden">
              {filteredClips.map((clip) => {
                const viewsVal =
                  viewDrafts[clip.id] !== undefined
                    ? viewDrafts[clip.id]
                    : String(clip.views || 0);
                const isBusy = busyClipId === clip.id;
                return (
                  <div
                    key={clip.id}
                    className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-[#141417] transition-colors"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="px-2 py-0.5 rounded-md bg-zinc-800 text-[11px] font-medium text-zinc-200">
                          {clip.platform}
                        </span>
                        <span className="font-medium text-zinc-100">
                          {clip.campaignTitle}
                        </span>
                        {clip.receiptStatus === 'Pending Admin Review' && (
                          <span className="px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/25 text-[11px] font-medium font-mono-num text-amber-300">
                            Pending Admin Review ($
                            {Number(clip.pendingVerifiedAmount || 0).toLocaleString('en-US', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                            )
                          </span>
                        )}
                        {clip.payoutVerified && clip.receiptStatus !== 'Pending Admin Review' && (
                          <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-[11px] font-medium font-mono-num text-emerald-300">
                            Verified Paid ($
                            {Number(
                              clip.verifiedPaidAmount ?? clip.estimatedEarnings ?? 0
                            ).toLocaleString('en-US', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                            )
                          </span>
                        )}
                        {!clip.payoutVerified &&
                          clip.receiptStatus !== 'Pending Admin Review' &&
                          clip.receiptRejectedReason && (
                            <span
                              title={clip.receiptRejectedReason}
                              className="px-2 py-0.5 rounded-md bg-rose-500/10 border border-rose-500/25 text-[11px] font-medium text-rose-300"
                            >
                              Receipt Declined
                            </span>
                          )}
                        {clip.budgetBurnWarning && (
                          <span className="px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/20 text-[11px] font-medium text-amber-400">
                            {typeof clip.campaignBudgetPercent === 'number'
                              ? `Low Budget (${clip.campaignBudgetPercent}%)`
                              : 'Low Pool'}
                          </span>
                        )}
                      </div>
                      <a
                        href={clip.postUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-code text-indigo-400 hover:text-indigo-300 break-all transition-colors"
                      >
                        <span>{clip.postUrl}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                      </a>
                      <div className="text-[11px] font-mono-num text-zinc-500">
                        CPM $
                        {Number(clip.cpmRate).toLocaleString('en-US', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}{' '}
                        &middot; Max/clip{' '}
                        {clip.maxPayoutPerClip > 0
                          ? `$${Number(clip.maxPayoutPerClip).toLocaleString('en-US')}`
                          : 'Uncapped'}
                        {clip.lastSyncedAt
                          ? ` · Synced ${new Date(clip.lastSyncedAt).toLocaleString('en-US')}`
                          : ''}
                      </div>
                      {manualReviewPromptClipId === clip.id && (
                        <div className="mt-2 p-3 rounded-lg bg-amber-500/10 border border-amber-500/25 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs">
                          <span className="text-amber-200">
                            {manualReviewReasons[clip.id] ||
                              'AI Vision Auditor is temporarily busy. Submit this receipt for manual Admin review.'}
                          </span>
                          <button
                            type="button"
                            disabled={verifyingClipId === clip.id}
                            onClick={async () => {
                              setVerifyingClipId(clip.id);
                              try {
                                const res = await api.manualReviewPayout(clip.id);
                                setManualReviewPromptClipId(null);
                                delete pendingManualReceiptFiles.current[clip.id];
                                const refreshed = await api.listTrackerClips();
                                setTracker(refreshed);
                                onTrackerUpdated?.(refreshed);
                                if (res.user) {
                                  onUserUpdated?.(res.user);
                                }
                                pushToast({
                                  kind: 'info',
                                  title: 'Pending Admin Review',
                                  detail: 'Receipt queued for manual Admin review.',
                                });
                              } catch (err) {
                                pushToast({
                                  kind: 'error',
                                  title: 'Manual Review Submission Failed',
                                  detail: err instanceof Error ? err.message : 'Unable to queue clip for manual review.',
                                });
                              } finally {
                                setVerifyingClipId(null);
                              }
                            }}
                            className="px-3 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold cursor-pointer disabled:opacity-50 transition-colors whitespace-nowrap"
                          >
                            Submit for Manual Admin Review
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <div
                        role="group"
                        aria-label={`Payout status for clip ${clip.id}`}
                        className="inline-flex items-center p-0.5 rounded-lg bg-[#111113] border border-zinc-800"
                      >
                        {PIPELINE_STAGES.map((stage) => {
                          const currentStage = normalizeClipPayoutStage(clip.status);
                          const active = currentStage === stage;
                          const lockedPaid =
                            stage === 'Paid' &&
                            clip.receiptStatus === 'Pending Admin Review';
                          const activeStyle =
                            stage === 'Paid'
                              ? 'bg-emerald-500/15 border border-emerald-500/35 text-emerald-400'
                              : stage === 'Approved'
                              ? 'bg-indigo-500/15 border border-indigo-500/35 text-indigo-300'
                              : 'bg-amber-500/15 border border-amber-500/35 text-amber-300';
                          return (
                            <button
                              key={stage}
                              type="button"
                              disabled={isBusy || lockedPaid}
                              title={
                                lockedPaid
                                  ? 'Locked while receipt is Pending Admin Review'
                                  : undefined
                              }
                              aria-pressed={active}
                              onClick={() => {
                                if (!active && !lockedPaid) {
                                  void handleUpdateClip(clip.id, { status: stage });
                                }
                              }}
                              className={`h-7 px-2 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors border ${
                                lockedPaid
                                  ? 'border-transparent text-zinc-600 opacity-50 cursor-not-allowed'
                                  : active
                                  ? `${activeStyle} cursor-pointer`
                                  : 'border-transparent text-zinc-500 hover:text-zinc-200 cursor-pointer'
                              }`}
                            >
                              {stage}
                            </button>
                          );
                        })}
                      </div>

                      {!clip.payoutVerified && clip.receiptStatus !== 'Pending Admin Review' && (
                        <>
                          <input
                            ref={(el) => {
                              receiptInputRefs.current[clip.id] = el;
                            }}
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            className="hidden"
                            aria-label={`Upload payout receipt for clip ${clip.id}`}
                            onChange={(e) => {
                              const file = e.target.files?.[0] || null;
                              void handleReceiptUpload(clip.id, file);
                            }}
                          />
                          <button
                            type="button"
                            disabled={verifyingClipId === clip.id || isBusy}
                            onClick={() => receiptInputRefs.current[clip.id]?.click()}
                            className="h-8 px-2.5 rounded-lg bg-[#141417] hover:bg-zinc-800 border border-zinc-800 hover:border-emerald-500/40 text-xs font-medium text-emerald-400 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50 transition-colors"
                          >
                            {verifyingClipId === clip.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                            ) : (
                              <Receipt className="w-3.5 h-3.5" strokeWidth={1.75} />
                            )}
                            <span>
                              {verifyingClipId === clip.id ? 'Auditing...' : 'Verify Payout'}
                            </span>
                          </button>
                        </>
                      )}

                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          aria-label={`Views for clip ${clip.id}`}
                          value={viewsVal}
                          onChange={(e) =>
                            setViewDrafts((prev) => ({
                              ...prev,
                              [clip.id]: e.target.value,
                            }))
                          }
                          className="w-24 h-8 px-2.5 rounded-lg bg-[#111113] border border-zinc-800 text-xs font-mono-num text-zinc-100 focus:outline-none focus:border-zinc-600"
                        />
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            handleUpdateClip(clip.id, {
                              views: Math.max(0, Math.round(Number(viewsVal) || 0)),
                            })
                          }
                          className="h-8 px-3 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer whitespace-nowrap transition-colors"
                        >
                          Save
                        </button>
                      </div>

                      <span className="min-w-[84px] text-right font-mono-num text-sm font-semibold text-emerald-400 tabular-nums">
                        $
                        {Number(clip.estimatedEarnings).toLocaleString('en-US', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </span>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDeleteClip(clip.id)}
                        aria-label="Delete clip"
                        className="h-8 px-2.5 rounded-lg bg-[#111113] hover:bg-rose-500/15 border border-zinc-800 hover:border-rose-500/30 text-zinc-400 hover:text-rose-400 cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Saved Campaigns Library */}
      <section className="rounded-xl studio-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <Bookmark className="w-4 h-4 text-indigo-400 shrink-0" strokeWidth={1.75} />
            <h3 className="text-base font-semibold text-zinc-100 tracking-tight">
              Saved Campaigns Library ({campaigns.length})
            </h3>
            {campaigns.length >= 2 && (
              <button
                type="button"
                disabled={selectedCompareIds.length < 2}
                onClick={() => setShowCompareMatrix((v) => !v)}
                className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
                  selectedCompareIds.length >= 2
                    ? showCompareMatrix
                      ? 'bg-indigo-500 text-white'
                      : 'bg-zinc-100 text-zinc-950 hover:bg-white shadow-sm'
                    : 'bg-[#18181B] border border-zinc-800 text-zinc-500 cursor-not-allowed'
                }`}
              >
                <Columns3 className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>
                  {showCompareMatrix
                    ? 'Hide Compare'
                    : `Compare Selected (${selectedCompareIds.length}/3)`}
                </span>
              </button>
            )}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.75} />
            <input
              type="text"
              value={savedSearch}
              onChange={(e) => setSavedSearch(e.target.value)}
              placeholder="Search saved campaigns..."
              aria-label="Search saved campaigns"
              className="w-full h-9 pl-9 pr-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600 transition-colors"
            />
          </div>
        </div>

        {/* Side-by-Side Campaign Arbitrage Matrix */}
        {showCompareMatrix && compareRows.length >= 2 && (
          <div className="rounded-xl bg-[#09090B] border border-zinc-800 overflow-hidden animate-studio-enter">
            <div className="px-4 py-3 border-b border-zinc-800/80 bg-[#111113] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                <Columns3 className="w-4 h-4 text-indigo-400" strokeWidth={1.75} />
                <span>Campaign Arbitrage Matrix ({compareRows.length} Selected)</span>
              </div>
              <button
                type="button"
                onClick={() => setShowCompareMatrix(false)}
                aria-label="Close comparison matrix"
                className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
              >
                <X className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-zinc-800/80 bg-[#09090B]">
                    <th className="py-3 px-4 font-medium text-zinc-400 w-48">
                      Decision Metric
                    </th>
                    {compareRows.map((row) => {
                      const isWinner = row.campaign.id === highestRoiId;
                      return (
                        <th
                          key={row.campaign.id}
                          className={`py-3 px-4 font-semibold align-top min-w-[180px] ${
                            isWinner ? 'bg-emerald-500/[0.04]' : ''
                          }`}
                        >
                          <div className="space-y-1.5">
                            {isWinner && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-[10px] font-medium text-emerald-400">
                                <Award className="w-3 h-3" strokeWidth={1.75} />
                                <span>Highest ROI Pick</span>
                              </span>
                            )}
                            <div className="text-zinc-100 truncate max-w-[220px]">
                              {row.campaign.title}
                            </div>
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70">
                  <tr>
                    <td className="py-2.5 px-4 text-zinc-400 font-medium">CPM Rate</td>
                    {compareRows.map((row) => (
                      <td
                        key={row.campaign.id}
                        className={`py-2.5 px-4 font-mono-num font-semibold text-emerald-400 ${
                          row.campaign.id === highestRoiId ? 'bg-emerald-500/[0.04]' : ''
                        }`}
                      >
                        {row.cpmRate > 0
                          ? `$${Number(row.cpmRate).toLocaleString('en-US', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })} / 1K`
                          : 'Not stated'}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 text-zinc-400 font-medium">Remaining Budget %</td>
                    {compareRows.map((row) => (
                      <td
                        key={row.campaign.id}
                        className={`py-2.5 px-4 font-mono-num text-zinc-200 ${
                          row.campaign.id === highestRoiId ? 'bg-emerald-500/[0.04]' : ''
                        }`}
                      >
                        {row.budgetPercent !== null ? `${row.budgetPercent}%` : 'N/A'}
                        {row.budgetRemaining !== null
                          ? ` ($${Math.round(Number(row.budgetRemaining)).toLocaleString('en-US')})`
                          : ''}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 text-zinc-400 font-medium">Opportunity Score</td>
                    {compareRows.map((row) => (
                      <td
                        key={row.campaign.id}
                        className={`py-2.5 px-4 font-mono-num font-semibold ${
                          row.campaign.id === highestRoiId
                            ? 'bg-emerald-500/[0.04] text-emerald-400'
                            : 'text-zinc-100'
                        }`}
                      >
                        {row.opportunityScore} / 100
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 text-zinc-400 font-medium">Top-5 Avg Views/Day</td>
                    {compareRows.map((row) => (
                      <td
                        key={row.campaign.id}
                        className={`py-2.5 px-4 font-mono-num text-zinc-200 ${
                          row.campaign.id === highestRoiId ? 'bg-emerald-500/[0.04]' : ''
                        }`}
                      >
                        {Number(row.avgViewsPerDay).toLocaleString('en-US')} / day
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 text-zinc-400 font-medium">
                      Mandatory Requirements
                    </td>
                    {compareRows.map((row) => (
                      <td
                        key={row.campaign.id}
                        className={`py-2.5 px-4 font-mono-num text-zinc-200 ${
                          row.campaign.id === highestRoiId ? 'bg-emerald-500/[0.04]' : ''
                        }`}
                      >
                        {row.rulesCount} rules
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}

        {filteredSavedCampaigns.length === 0 ? (
          <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-8 text-center text-xs sm:text-sm text-zinc-400">
            {campaigns.length === 0
              ? 'No campaigns saved yet. Paste a campaign link above to analyze and save it here.'
              : 'No saved campaigns match your search.'}
          </div>
        ) : (
          <div className="divide-y divide-zinc-800/70 rounded-lg bg-[#09090B] border border-zinc-800/80 overflow-hidden">
            {filteredSavedCampaigns.map((c) => {
              const isCurrent = activeCampaign?.id === c.id;
              const isBusy = busySavedId === c.id;
              const isSelectedCompare = selectedCompareIds.includes(c.id);
              const topCount = (c.topVideos || c.videos || []).length;
              return (
                <div
                  key={c.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#151518] transition-colors"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => toggleCompareSelection(c.id)}
                      aria-label={`Select ${c.title} for comparison`}
                      aria-pressed={isSelectedCompare}
                      title="Select 2-3 campaigns to compare ROI"
                      className="mt-0.5 text-zinc-400 hover:text-zinc-100 cursor-pointer shrink-0 transition-colors"
                    >
                      {isSelectedCompare ? (
                        <CheckSquare className="w-4 h-4 text-indigo-400" strokeWidth={1.75} />
                      ) : (
                        <Square className="w-4 h-4 text-zinc-600 hover:text-zinc-400" strokeWidth={1.75} />
                      )}
                    </button>

                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-zinc-100">
                          {c.title}
                        </span>
                        {c.isPinned && (
                          <span className="px-2 py-0.5 rounded-md bg-indigo-500/10 border border-indigo-500/20 text-[11px] font-medium text-indigo-300">
                            Pinned
                          </span>
                        )}
                        {isCurrent && (
                          <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-[11px] font-medium text-emerald-400">
                            Active
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] font-mono-num text-zinc-500">
                        {c.cpmRate
                          ? `$${Number(c.cpmRate).toLocaleString('en-US', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })} CPM`
                          : 'CPM N/A'}{' '}
                        &middot; {c.startDate ? `Start ${c.startDate}` : 'No start date'} &middot;{' '}
                        {topCount} Top video(s)
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleTogglePin(c)}
                      title={c.isPinned ? 'Unpin campaign' : 'Pin campaign'}
                      className={`h-8 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                        c.isPinned
                          ? 'bg-indigo-500/10 border-indigo-500/25 text-indigo-300'
                          : 'bg-[#111113] border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                      }`}
                    >
                      <Pin className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>{c.isPinned ? 'Pinned' : 'Pin'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onSelectCampaign(c)}
                      className="h-8 px-3 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium shadow-sm cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                    >
                      Load Brief
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleDeleteSaved(c.id)}
                      aria-label={`Delete saved campaign ${c.title}`}
                      className="h-8 px-2.5 rounded-lg bg-[#111113] hover:bg-rose-500/15 border border-zinc-800 hover:border-rose-500/30 text-zinc-400 hover:text-rose-400 cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {!onOpenFlexCard && (
        <FlexCardModal
          isOpen={flexCardOpen}
          onClose={() => setFlexCardOpen(false)}
          handle={user?.handle || user?.name || user?.email?.split('@')[0] || 'clipper'}
          initialShowPublicHandle={user?.showOnLeaderboard ?? true}
          clipperDna={user?.clipperDna}
          verifiedEarningsUsd={payoutSummary.totalEstimatedEarnings}
          totalViews={totalTrackedViews}
          clipCount={clips.length}
          streakDays={user?.streakDays ?? 0}
          referralCode={user?.referralCode}
          shieldPassRate={
            clips.length === 0
              ? null
              : Number(
                  (
                    (clips.filter(
                      (c) => String(c.status || '').toLowerCase() !== 'rejected'
                    ).length /
                      clips.length) *
                    100
                  ).toFixed(1)
                )
          }
        />
      )}
    </div>
  );
}
