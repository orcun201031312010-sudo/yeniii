import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Bookmark,
  CheckSquare,
  Columns3,
  DollarSign,
  Download,
  ExternalLink,
  Eye,
  Film,
  FolderKanban,
  Loader2,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { Campaign, PublishedClipStatus } from '../../shared/types';
import {
  computeCampaignRulesCount,
  computeEnhancedOpportunityScore,
} from '../../shared/engine';
import { api, type TrackerPayload } from '../lib/api';
import { CelebrationBurst } from './ui/CelebrationBurst';
import { useToast } from './ui/ToastStack';

interface MyClipsAndSavedTabProps {
  campaigns: Campaign[];
  activeCampaign: Campaign | null;
  onSelectCampaign: (campaign: Campaign) => void;
  onCampaignsChanged: (campaigns: Campaign[]) => void;
}

const CLIP_STATUSES: PublishedClipStatus[] = [
  'Drafting',
  'Posted',
  'Submitted',
  'Paid',
];

function csvCell(value: string | number | undefined): string {
  const str = String(value ?? '');
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function MyClipsAndSavedTab({
  campaigns,
  activeCampaign,
  onSelectCampaign,
  onCampaignsChanged,
}: MyClipsAndSavedTabProps) {
  const { pushToast } = useToast();
  const [tracker, setTracker] = useState<TrackerPayload | null>(null);
  const [loadingTracker, setLoadingTracker] = useState(true);
  const [syncing, setSyncing] = useState(false);

  // Add clip form
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>('');
  const [postUrl, setPostUrl] = useState('');
  const [initialViews, setInitialViews] = useState('0');
  const [initialStatus, setInitialStatus] = useState<PublishedClipStatus>('Posted');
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

  const loadTracker = useCallback(async () => {
    setLoadingTracker(true);
    try {
      const data = await api.listTrackerClips();
      setTracker(data);
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Failed to Load Clips',
        detail: err instanceof Error ? err.message : 'Unable to fetch tracked clips.',
      });
    } finally {
      setLoadingTracker(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadTracker();
  }, [loadTracker]);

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

  function handleExportCsv() {
    const clips = tracker?.clips || [];
    const header = [
      'Campaign',
      'Platform',
      'Status',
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
        csvCell(c.status || 'Posted'),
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
    a.download = `clipfy-my-clips-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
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

  const clips = tracker?.clips || [];

  return (
    <div className="space-y-6">
      {/* Portfolio KPIs & Tracker */}
      <section className="rounded-xl studio-card p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <FolderKanban className="w-4 h-4 text-indigo-400 shrink-0" strokeWidth={1.75} />
              <h2 className="text-base sm:text-lg font-semibold text-zinc-100 tracking-tight">
                My Clips &amp; Payout Tracker
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-zinc-400">
              Track live views, submission status, and capped payouts across every clip you publish.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSyncMetrics}
              disabled={syncing || clips.length === 0}
              className="h-9 px-3.5 rounded-lg bg-[#18181B] border border-zinc-800 hover:border-zinc-700 disabled:opacity-50 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-zinc-400 ${syncing ? 'animate-spin' : ''}`} strokeWidth={1.75} />
              <span>Sync Metrics</span>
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
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-4 space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
              <Film className="w-3.5 h-3.5 text-zinc-500" strokeWidth={1.75} />
              <span>Logged Clips</span>
            </div>
            <div className="text-2xl font-semibold font-mono-num text-zinc-100">
              {clips.length}
            </div>
          </div>

          <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-4 space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
              <Eye className="w-3.5 h-3.5 text-indigo-400" strokeWidth={1.75} />
              <span>Tracked Views</span>
            </div>
            <div className="text-2xl font-semibold font-mono-num text-zinc-100">
              {(tracker?.totalViews || 0).toLocaleString()}
            </div>
          </div>

          <div className="rounded-lg bg-[#09090B] border border-emerald-500/20 p-4 space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-400">
              <DollarSign className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>Estimated Earnings</span>
            </div>
            <div className="text-2xl font-semibold font-mono-num text-emerald-400">
              $
              {(tracker?.totalEstimatedEarnings || 0).toLocaleString(undefined, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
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
              Status
            </label>
            <select
              id="clip-status"
              value={initialStatus}
              onChange={(e) => setInitialStatus(e.target.value as PublishedClipStatus)}
              className="w-full h-9 px-3 rounded-lg bg-[#111113] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100"
            >
              {CLIP_STATUSES.map((s) => (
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
          <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-8 text-center text-xs sm:text-sm text-zinc-400">
            No published clips logged yet. Paste a TikTok, YouTube Shorts, or Instagram Reels link above to start tracking earnings.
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
                      CPM ${clip.cpmRate.toFixed(2)} &middot; Max/clip{' '}
                      {clip.maxPayoutPerClip > 0
                        ? `$${clip.maxPayoutPerClip.toLocaleString()}`
                        : 'Uncapped'}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <select
                      aria-label={`Status for clip ${clip.id}`}
                      value={clip.status || 'Posted'}
                      disabled={isBusy}
                      onChange={(e) =>
                        handleUpdateClip(clip.id, {
                          status: e.target.value as PublishedClipStatus,
                        })
                      }
                      className="h-8 px-2.5 rounded-lg bg-[#111113] border border-zinc-800 text-xs font-medium text-zinc-200 focus:outline-none focus:border-zinc-600"
                    >
                      {CLIP_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>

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
                      ${clip.estimatedEarnings.toFixed(2)}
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
                        {row.cpmRate > 0 ? `$${row.cpmRate.toFixed(2)} / 1K` : 'Not stated'}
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
                          ? ` ($${Math.round(row.budgetRemaining).toLocaleString()})`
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
                        {row.avgViewsPerDay.toLocaleString()} / day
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
                        {c.cpmRate ? `$${c.cpmRate.toFixed(2)} CPM` : 'CPM N/A'} &middot;{' '}
                        {c.startDate ? `Start ${c.startDate}` : 'No start date'} &middot;{' '}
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
    </div>
  );
}
