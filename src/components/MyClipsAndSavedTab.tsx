import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Bookmark,
  Check,
  CheckSquare,
  Columns3,
  DollarSign,
  Download,
  ExternalLink,
  Eye,
  Film,
  FolderKanban,
  Loader2,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Square,
  Target,
  Trash2,
  X,
  Youtube,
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
  TiltSpotlightCard,
  type AreaChartPoint,
} from './MotionPrimitives';
import { SliceMascot3D } from './BrandMark';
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
}

const PIPELINE_STAGES: NormalizedClipPayoutStage[] = [
  'Pending Review',
  'Approved',
  'Paid',
];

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
}: MyClipsAndSavedTabProps) {
  const { pushToast } = useToast();
  const [tracker, setTracker] = useState<TrackerPayload | null>(initialTracker);
  const [loadingTracker, setLoadingTracker] = useState<boolean>(!initialTracker);
  const [momentumMetric, setMomentumMetric] = useState<'views' | 'earnings'>('views');
  const [syncing, setSyncing] = useState(false);
  const [syncingYouTube, setSyncingYouTube] = useState(false);
  const [autoImportMatched, setAutoImportMatched] = useState(true);
  const [flexCardOpen, setFlexCardOpen] = useState(false);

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

  // Inline edits
  const [viewDrafts, setViewDrafts] = useState<Record<string, string>>({});
  const [busyClipId, setBusyClipId] = useState<string | null>(null);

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

  async function handleAddClip(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCampaignId || !postUrl.trim()) return;
    setSubmittingClip(true);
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
      setAddBurst(true);
      window.setTimeout(() => setAddBurst(false), 1100);
      pushToast({
        kind: 'success',
        title: 'Clip Logged',
        detail: 'Added to your personal payout tracker.',
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Could Not Log Clip',
        detail: err instanceof Error ? err.message : 'Check the URL and campaign selection.',
      });
    } finally {
      setSubmittingClip(false);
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

  async function handleSyncMetrics() {
    setSyncing(true);
    try {
      const payload = await api.syncTrackerClips();
      setTracker(payload);
      onTrackerUpdated?.(payload);
      pushToast({
        kind: 'success',
        title: 'Metrics Synced',
        detail: `Refreshed ${payload.clips.length} tracked clip(s).`,
      });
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

  async function handleSyncYouTubeViews() {
    setSyncingYouTube(true);
    try {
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
        title: 'YouTube Views Synced',
        detail: `Updated ${payload.syncedCount} YouTube clip(s)${
          payload.autoImportedCount > 0
            ? ` and auto-imported ${payload.autoImportedCount} matched Short(s).`
            : '.'
        }`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'YouTube Sync Failed',
        detail: err instanceof Error ? err.message : 'Unable to sync YouTube views.',
      });
    } finally {
      setSyncingYouTube(false);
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
    const clips = tracker?.clips || [];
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
    const rows = clips.map((c) =>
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

  const platformBarColors: Record<'tiktok' | 'youtube' | 'instagram', string> = {
    tiktok: 'bg-indigo-500',
    youtube: 'bg-rose-500',
    instagram: 'bg-amber-400',
  };

  const platformDotColors: Record<'tiktok' | 'youtube' | 'instagram', string> = {
    tiktok: 'bg-indigo-400',
    youtube: 'bg-rose-400',
    instagram: 'bg-amber-400',
  };

  return (
    <div className="space-y-6">
      {/* Portfolio KPIs & Financial Cockpit */}
      <section className="rounded-xl studio-card p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <FolderKanban className="w-4 h-4 text-indigo-400 shrink-0" strokeWidth={1.75} />
              <h2 className="text-base sm:text-lg font-semibold text-zinc-100 tracking-tight">
                My Clips &amp; Payout Pipeline
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-zinc-400">
              Track live views, approval pipeline status, monthly payout targets, and platform earnings across every clip.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hasConnectedYouTube && (
              <label className="inline-flex items-center gap-1.5 px-2.5 h-9 rounded-lg bg-[#09090B] border border-zinc-800 text-[11px] font-medium text-zinc-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoImportMatched}
                  onChange={(e) => setAutoImportMatched(e.target.checked)}
                  className="accent-indigo-500 rounded"
                />
                <span>Auto-import matched Shorts</span>
              </label>
            )}
            <button
              type="button"
              onClick={handleSyncYouTubeViews}
              disabled={syncingYouTube || (clips.length === 0 && !hasConnectedYouTube)}
              className="h-9 px-3.5 rounded-lg bg-[#18181B] border border-zinc-700 hover:border-zinc-500 disabled:opacity-50 text-xs font-medium text-zinc-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <Youtube className={`w-3.5 h-3.5 text-rose-400 ${syncingYouTube ? 'animate-pulse' : ''}`} strokeWidth={1.75} />
              <span>{syncingYouTube ? 'Syncing YouTube...' : 'Sync YouTube Views'}</span>
            </button>
            <button
              type="button"
              onClick={handleSyncMetrics}
              disabled={syncing || clips.length === 0}
              className="h-9 px-3.5 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 disabled:opacity-50 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-zinc-400 ${syncing ? 'animate-spin' : ''}`} strokeWidth={1.75} />
              <span>Sync All</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={clips.length === 0}
              className="h-9 px-3.5 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 disabled:opacity-50 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => setFlexCardOpen(true)}
              className="h-9 px-3.5 rounded-lg bg-[#18181B] border border-emerald-500/30 hover:border-emerald-400/60 text-xs font-medium text-emerald-300 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <Award className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
              <span>Share Flex Card</span>
            </button>
          </div>
        </div>

        {/* Editable Monthly Income Goal Card */}
        <div
          aria-label="Monthly Income Goal Tracker"
          className="rounded-xl bg-[#09090B] border border-zinc-800/80 p-4 sm:p-5 space-y-4"
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Target className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                <span className="text-xs font-medium text-zinc-400">
                  Monthly Income Goal
                </span>
                {!editingGoal ? (
                  <button
                    type="button"
                    onClick={() => {
                      setGoalDraft(String(payoutSummary.monthlyGoalUsd));
                      setEditingGoal(true);
                    }}
                    className="h-6 px-2 rounded-md bg-[#18181B] border border-zinc-800 hover:border-zinc-600 text-[11px] font-medium text-zinc-300 inline-flex items-center gap-1 cursor-pointer transition-colors"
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
                      className="h-7 px-2 rounded-md bg-[#18181B] border border-zinc-800 text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </form>
                )}
              </div>

              <div className="flex flex-wrap items-baseline gap-2.5">
                <span className="text-2xl sm:text-3xl font-semibold tabular-nums font-mono-num text-emerald-400">
                  $
                  {Number(payoutSummary.verifiedPaidTotal).toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </span>
                <span className="text-xs tabular-nums font-mono-num text-zinc-400">
                  paid of ${Number(payoutSummary.monthlyGoalUsd).toLocaleString('en-US')} target ({payoutSummary.progressPercent}%)
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 shrink-0">
              <div className="rounded-lg bg-[#111113] border border-emerald-500/20 px-3.5 py-2.5 space-y-0.5">
                <div className="text-[11px] font-medium text-emerald-400">
                  Verified Paid
                </div>
                <div className="text-base font-semibold tabular-nums font-mono-num text-zinc-100">
                  $
                  {Number(payoutSummary.verifiedPaidTotal).toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </div>
              </div>

              <div className="rounded-lg bg-[#111113] border border-indigo-500/20 px-3.5 py-2.5 space-y-0.5">
                <div className="text-[11px] font-medium text-indigo-300">
                  Approved / Pending
                </div>
                <div className="text-base font-semibold tabular-nums font-mono-num text-zinc-100">
                  $
                  {Number(payoutSummary.approvedPendingTotal).toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </div>
              </div>

              <div className="col-span-2 sm:col-span-1 rounded-lg bg-[#111113] border border-zinc-800/80 px-3.5 py-2.5 space-y-0.5">
                <div className="text-[11px] font-medium text-zinc-400">
                  Total Pipeline
                </div>
                <div className="text-base font-semibold tabular-nums font-mono-num text-zinc-100">
                  $
                  {Number(payoutSummary.totalEstimatedEarnings).toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Goal Progress Bar */}
          <div className="space-y-1.5">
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
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums font-mono-num text-zinc-500">
              <span>
                Approved: ${Number(payoutSummary.approvedTotal).toLocaleString('en-US', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })} &middot; Pending Review: ${Number(payoutSummary.pendingReviewTotal).toLocaleString('en-US', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </span>
              <span>
                Pipeline Pace: {payoutSummary.pipelineProgressPercent}% of ${Number(payoutSummary.monthlyGoalUsd).toLocaleString('en-US')} goal
              </span>
            </div>
          </div>
        </div>

        {/* Portfolio KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <TiltSpotlightCard
            tone="neutral"
            className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-4"
          >
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                <Film className="w-3.5 h-3.5 text-zinc-500" strokeWidth={1.75} />
                <span>Logged Clips</span>
              </div>
              <div className="text-2xl font-semibold font-mono-num text-zinc-100">
                <AnimatedNumber value={clips.length} />
              </div>
            </div>
          </TiltSpotlightCard>

          <TiltSpotlightCard
            tone="indigo"
            className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-4"
          >
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                <Eye className="w-3.5 h-3.5 text-indigo-400" strokeWidth={1.75} />
                <span>Tracked Views</span>
              </div>
              <div className="text-2xl font-semibold font-mono-num text-zinc-100">
                <AnimatedNumber value={Number(totalTrackedViews)} />
              </div>
            </div>
          </TiltSpotlightCard>

          <TiltSpotlightCard
            tone="emerald"
            className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-4"
          >
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                <DollarSign className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                <span>Estimated Earnings</span>
              </div>
              <div className="text-2xl font-semibold font-mono-num text-emerald-400">
                <AnimatedNumber
                  value={Number(payoutSummary.totalEstimatedEarnings)}
                  prefix="$"
                  minimumFractionDigits={2}
                  maximumFractionDigits={2}
                />
              </div>
            </div>
          </TiltSpotlightCard>
        </div>

        {/* Earnings & View Momentum Chart + Animated Platform Earnings Split */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
          <div className="lg:col-span-7 rounded-lg bg-[#09090B] border border-zinc-800/80 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <h3 className="text-xs sm:text-sm font-semibold text-zinc-100">
                  Earnings &amp; View Momentum
                </h3>
                <p className="text-[11px] text-zinc-500">
                  7-day cumulative portfolio curve across tracked clips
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
              </div>
            </div>

            {(() => {
              const now = Date.now();
              const points: AreaChartPoint[] = [];
              for (let i = 0; i < 7; i++) {
                const daysAgo = 6 - i;
                const dayEnd = new Date(now - daysAgo * 86_400_000);
                dayEnd.setHours(23, 59, 59, 999);
                const dayEndMs = dayEnd.getTime();
                const dayLabel = dayEnd.toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                });

                let cumViews = 0;
                let cumEarnings = 0;
                for (const c of clips) {
                  const createdMs = Date.parse(c.createdAt || '');
                  const effectiveMs = Number.isFinite(createdMs) ? createdMs : now;
                  if (effectiveMs <= dayEndMs) {
                    cumViews += Math.max(0, Number(c.views) || 0);
                    cumEarnings += Math.max(0, Number(c.estimatedEarnings) || 0);
                  }
                }

                points.push({
                  label: dayLabel,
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

              return (
                <InteractiveAreaChart
                  data={clips.length > 0 ? points : []}
                  tone={momentumMetric === 'earnings' ? 'emerald' : 'cyan'}
                  valueFormat={momentumMetric === 'earnings' ? 'currency' : 'compact'}
                  valueSuffix={momentumMetric === 'earnings' ? '' : ' views'}
                  height={145}
                  emptyLabel="Log your first clip below to chart 7-day view and earnings momentum."
                />
              );
            })()}
          </div>

          <TiltSpotlightCard
            tone="emerald"
            className="lg:col-span-5 rounded-lg bg-[#09090B] border border-zinc-800/80 p-4"
          >
            <div className="h-full flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-zinc-100">
                  <DollarSign className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                  <span>Platform Earnings Split</span>
                </div>
                <span className="text-xs font-mono-num font-semibold text-emerald-400">
                  <AnimatedNumber
                    value={Number(payoutSummary.totalEstimatedEarnings)}
                    prefix="$"
                    minimumFractionDigits={2}
                    maximumFractionDigits={2}
                  />
                </span>
              </div>

              <div className="w-full h-2 rounded-full bg-zinc-900 overflow-hidden flex">
                {payoutSummary.totalEstimatedEarnings > 0 ? (
                  payoutSummary.platformBreakdown.map((item) =>
                    item.sharePercent > 0 ? (
                      <div
                        key={item.platform}
                        style={{ width: `${item.sharePercent}%` }}
                        title={`${item.label}: $${Number(item.earnings).toLocaleString('en-US', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })} (${item.sharePercent}%)`}
                        className={`h-full ${platformBarColors[item.platform]} animate-bar-grow`}
                      />
                    ) : null
                  )
                ) : (
                  <div className="w-full h-full bg-zinc-800/70" />
                )}
              </div>

              <div className="space-y-2.5">
                {payoutSummary.platformBreakdown.map((item) => {
                  const shortName =
                    item.platform === 'youtube'
                      ? 'YouTube Shorts'
                      : item.platform === 'instagram'
                      ? 'Instagram Reels'
                      : 'TikTok';
                  return (
                    <div key={item.platform} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono-num">
                        <span className="inline-flex items-center gap-1.5 text-zinc-300 font-sans font-medium">
                          <span className={`w-1.5 h-1.5 rounded-full ${platformDotColors[item.platform]}`} />
                          <span>{shortName}</span>
                        </span>
                        <span className="text-zinc-200">
                          <AnimatedNumber
                            value={Number(item.earnings)}
                            prefix="$"
                            minimumFractionDigits={2}
                            maximumFractionDigits={2}
                          />
                          <span className="text-zinc-500 ml-1.5">({item.sharePercent}%)</span>
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-zinc-900 overflow-hidden">
                        <div
                          style={{ width: `${Math.max(item.sharePercent > 0 ? 4 : 0, item.sharePercent)}%` }}
                          className={`h-full rounded-full ${platformBarColors[item.platform]} animate-bar-grow`}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </TiltSpotlightCard>
        </div>

        {tracker?.hasLowBudgetWarning && (
          <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 px-4 py-3 flex items-center gap-2.5 text-xs font-medium text-amber-300">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" strokeWidth={1.75} />
            <span>
              One or more tracked campaigns have less than 15% remaining budget. Submit views soon before budget depletes.
            </span>
          </div>
        )}

        {/* Log New Clip Form */}
        <form
          onSubmit={handleAddClip}
          className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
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

        {/* Tracked Clips List */}
        {loadingTracker ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-zinc-400">
            <Loader2 className="w-4 h-4 animate-spin text-zinc-400" strokeWidth={1.75} />
            <span>Loading tracked clips...</span>
          </div>
        ) : clips.length === 0 ? (
          <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-8 text-center space-y-3">
            <div className="flex justify-center">
              <SliceMascot3D size="md" mood="idle" />
            </div>
            <p className="text-xs sm:text-sm text-zinc-400 max-w-md mx-auto leading-relaxed">
              No published clips logged yet. Paste a TikTok, YouTube Shorts, or Instagram Reels link above to start tracking earnings.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-zinc-800/70 rounded-lg bg-[#09090B] border border-zinc-800/80 overflow-hidden">
            {clips.map((clip) => {
              const viewsVal =
                viewDrafts[clip.id] !== undefined
                  ? viewDrafts[clip.id]
                  : String(clip.views || 0);
              const isBusy = busyClipId === clip.id;
              return (
                <div
                  key={clip.id}
                  className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-[#151518] transition-colors"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="px-2 py-0.5 rounded-md bg-zinc-800 text-[11px] font-medium text-zinc-200">
                        {clip.platform}
                      </span>
                      <span className="font-medium text-zinc-100">
                        {clip.campaignTitle}
                      </span>
                      {clip.budgetBurnWarning && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/20 text-[11px] font-medium text-amber-400">
                          Low Budget ({clip.campaignBudgetPercent}%)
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
                      CPM ${Number(clip.cpmRate).toLocaleString('en-US', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })} &middot; Max/clip{' '}
                      {clip.maxPayoutPerClip > 0
                        ? `$${Number(clip.maxPayoutPerClip).toLocaleString('en-US')}`
                        : 'Uncapped'}
                      {clip.lastSyncedAt
                        ? ` · Synced ${new Date(clip.lastSyncedAt).toLocaleString('en-US')}`
                        : ''}
                    </div>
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
                            disabled={isBusy}
                            aria-pressed={active}
                            onClick={() => {
                              if (!active) {
                                void handleUpdateClip(clip.id, { status: stage });
                              }
                            }}
                            className={`h-7 px-2 rounded-md text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors border ${
                              active
                                ? activeStyle
                                : 'border-transparent text-zinc-500 hover:text-zinc-200'
                            }`}
                          >
                            {stage}
                          </button>
                        );
                      })}
                    </div>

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

                    <span className="min-w-[84px] text-right font-mono-num text-sm font-semibold text-emerald-400">
                      ${Number(clip.estimatedEarnings).toLocaleString('en-US', {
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
                        {row.budgetPercent !== null
                          ? `${row.budgetPercent}%`
                          : 'N/A'}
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
                      title="Select 2–3 campaigns to compare ROI"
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
      />
    </div>
  );
}
