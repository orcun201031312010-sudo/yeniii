import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  Download,
  ExternalLink,
  FolderKanban,
  Loader2,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import type { Campaign, PublishedClipStatus } from '../../shared/types';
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

  // Saved campaigns search/action
  const [savedSearch, setSavedSearch] = useState('');
  const [busySavedId, setBusySavedId] = useState<string | null>(null);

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
        title: 'Clip Logged! 🎉',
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
      {/* Portfolio KPIs */}
      <section className="rounded-3xl bg-[#131B31] border-2 border-white/15 p-5 sm:p-6 space-y-5 shadow-[0_14px_40px_rgba(0,0,0,0.35)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <span className="w-8 h-8 rounded-xl bg-[#22D3EE]/15 border border-[#22D3EE]/35 flex items-center justify-center shrink-0">
                <FolderKanban className="w-4 h-4 text-[#22D3EE]" />
              </span>
              <h2 className="font-display text-base sm:text-xl font-extrabold text-[#FAFAFA]">
                My Clips &amp; Payout Tracker 💸
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-[#A1A1AA]">
              Track live views, submission status, and capped payouts across every clip you publish.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleSyncMetrics}
              disabled={syncing || clips.length === 0}
              className="min-h-[44px] px-4 py-2 rounded-2xl btn-3d-surface disabled:opacity-50 text-xs font-bold text-[#FAFAFA] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#22D3EE] ${syncing ? 'animate-spin' : ''}`} />
              <span>Sync Metrics</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={clips.length === 0}
              className="min-h-[44px] px-4 py-2 rounded-2xl btn-3d-surface disabled:opacity-50 text-xs font-bold text-[#FAFAFA] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 text-[#34D399]" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <div className="rounded-2xl bg-[#080D1A] border-2 border-white/10 p-4 space-y-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#A1A1AA]">
              🎬 Logged Clips
            </div>
            <div className="text-2xl font-extrabold font-mono-num text-[#FAFAFA]">
              {clips.length}
            </div>
          </div>

          <div className="rounded-2xl bg-[#080D1A] border-2 border-white/10 p-4 space-y-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#A1A1AA]">
              👀 Tracked Views
            </div>
            <div className="text-2xl font-extrabold font-mono-num text-[#22D3EE]">
              {(tracker?.totalViews || 0).toLocaleString()}
            </div>
          </div>

          <div className="rounded-2xl bg-[#080D1A] border-2 border-[#34D399]/30 p-4 space-y-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#34D399]">
              💰 Estimated Earnings
            </div>
            <div className="text-2xl font-extrabold font-mono-num text-[#34D399]">
              $
              {(tracker?.totalEstimatedEarnings || 0).toLocaleString(undefined, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </div>
          </div>
        </div>

        {tracker?.hasLowBudgetWarning && (
          <div className="rounded-2xl bg-[#FBBF24]/12 border-2 border-[#FBBF24]/35 px-4 py-3 flex items-center gap-2.5 text-xs font-medium text-[#FDE68A]">
            <AlertTriangle className="w-4 h-4 text-[#FBBF24] shrink-0" />
            <span>
              One or more tracked campaigns have less than 15% remaining budget. Submit views soon before budget depletes.
            </span>
          </div>
        )}

        {/* Log New Clip Form */}
        <form
          onSubmit={handleAddClip}
          className="rounded-2xl bg-[#080D1A] border-2 border-white/10 p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
        >
          <div className="md:col-span-3 space-y-1">
            <label
              htmlFor="clip-campaign"
              className="block text-[11px] font-bold uppercase tracking-wider text-[#A1A1AA]"
            >
              Campaign
            </label>
            <select
              id="clip-campaign"
              required
              value={selectedCampaignId}
              onChange={(e) => setSelectedCampaignId(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-[#131B31] border-2 border-white/10 focus:border-[#22D3EE] focus:outline-none text-xs text-[#FAFAFA]"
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
              className="block text-[11px] font-bold uppercase tracking-wider text-[#A1A1AA]"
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
              className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-[#131B31] border-2 border-white/10 focus:border-[#22D3EE] focus:outline-none text-xs text-[#FAFAFA] placeholder:text-[#71717A]"
            />
          </div>

          <div className="md:col-span-2 space-y-1">
            <label
              htmlFor="clip-initial-views"
              className="block text-[11px] font-bold uppercase tracking-wider text-[#A1A1AA]"
            >
              Views
            </label>
            <input
              id="clip-initial-views"
              type="number"
              min={0}
              value={initialViews}
              onChange={(e) => setInitialViews(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-[#131B31] border-2 border-white/10 focus:border-[#22D3EE] focus:outline-none text-xs font-mono-num text-[#FAFAFA]"
            />
          </div>

          <div className="md:col-span-2 space-y-1">
            <label
              htmlFor="clip-status"
              className="block text-[11px] font-bold uppercase tracking-wider text-[#A1A1AA]"
            >
              Status
            </label>
            <select
              id="clip-status"
              value={initialStatus}
              onChange={(e) => setInitialStatus(e.target.value as PublishedClipStatus)}
              className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-[#131B31] border-2 border-white/10 focus:border-[#22D3EE] focus:outline-none text-xs text-[#FAFAFA]"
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
              className="relative w-full min-h-[44px] px-3 py-2 rounded-xl btn-3d-cyan disabled:opacity-50 text-xs font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <CelebrationBurst active={addBurst} />
              {submittingClip ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Plus className="w-3.5 h-3.5" />
              )}
              <span>Add</span>
            </button>
          </div>
        </form>

        {/* Tracked Clips List */}
        {loadingTracker ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#A1A1AA]">
            <Loader2 className="w-4 h-4 animate-spin text-[#22D3EE]" />
            <span>Loading tracked clips...</span>
          </div>
        ) : clips.length === 0 ? (
          <div className="rounded-2xl bg-[#080D1A] border-2 border-white/10 p-6 text-center text-xs sm:text-sm text-[#A1A1AA]">
            No published clips logged yet. Paste a TikTok, YouTube Shorts, or Instagram Reels link above to start tracking earnings! 🚀
          </div>
        ) : (
          <div className="divide-y divide-white/10 rounded-2xl bg-[#080D1A] border-2 border-white/10 overflow-hidden">
            {clips.map((clip) => {
              const viewsVal =
                viewDrafts[clip.id] !== undefined
                  ? viewDrafts[clip.id]
                  : String(clip.views || 0);
              const isBusy = busyClipId === clip.id;
              return (
                <div
                  key={clip.id}
                  className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-white/[0.03] transition-colors"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="px-2.5 py-0.5 rounded-xl bg-white/[0.08] border border-white/15 uppercase font-bold text-[#FAFAFA]">
                        {clip.platform}
                      </span>
                      <span className="font-bold text-[#FAFAFA]">
                        {clip.campaignTitle}
                      </span>
                      {clip.budgetBurnWarning && (
                        <span className="px-2.5 py-0.5 rounded-xl bg-[#FBBF24]/15 border border-[#FBBF24]/35 text-[11px] font-bold text-[#FBBF24]">
                          Low Budget ({clip.campaignBudgetPercent}%)
                        </span>
                      )}
                    </div>
                    <a
                      href={clip.postUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-mono-num text-[#22D3EE] hover:underline break-all"
                    >
                      <span>{clip.postUrl}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                    <div className="text-[11px] font-mono-num text-[#A1A1AA]">
                      CPM ${clip.cpmRate.toFixed(2)} · Max/clip{' '}
                      {clip.maxPayoutPerClip > 0
                        ? `$${clip.maxPayoutPerClip.toLocaleString()}`
                        : 'Uncapped'}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <select
                      aria-label={`Status for clip ${clip.id}`}
                      value={clip.status || 'Posted'}
                      disabled={isBusy}
                      onChange={(e) =>
                        handleUpdateClip(clip.id, {
                          status: e.target.value as PublishedClipStatus,
                        })
                      }
                      className="min-h-[40px] px-2.5 py-1.5 rounded-xl bg-[#131B31] border-2 border-white/10 text-xs font-semibold text-[#FAFAFA]"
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
                        className="w-24 min-h-[40px] px-2.5 py-1.5 rounded-xl bg-[#131B31] border-2 border-white/10 text-xs font-mono-num text-[#FAFAFA]"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          handleUpdateClip(clip.id, {
                            views: Math.max(0, Math.round(Number(viewsVal) || 0)),
                          })
                        }
                        className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#22D3EE]/15 hover:bg-[#22D3EE]/25 border border-[#22D3EE]/40 text-xs font-bold text-[#22D3EE] cursor-pointer whitespace-nowrap"
                      >
                        Save
                      </button>
                    </div>

                    <span className="min-w-[84px] text-right font-mono-num text-sm font-extrabold text-[#34D399]">
                      ${clip.estimatedEarnings.toFixed(2)}
                    </span>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleDeleteClip(clip.id)}
                      aria-label="Delete clip"
                      className="min-h-[40px] px-2.5 py-1.5 rounded-xl bg-white/[0.04] hover:bg-[#F43F5E]/20 border border-white/10 hover:border-[#F43F5E]/40 text-[#F43F5E] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Saved Campaigns Library */}
      <section className="rounded-3xl bg-[#131B31] border-2 border-white/15 p-5 sm:p-6 space-y-4 shadow-[0_14px_40px_rgba(0,0,0,0.35)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-[#A78BFA]/15 border border-[#A78BFA]/35 flex items-center justify-center shrink-0">
              <Bookmark className="w-4 h-4 text-[#A78BFA]" />
            </span>
            <h3 className="font-display text-base sm:text-lg font-extrabold text-[#FAFAFA]">
              Saved Campaigns Library ({campaigns.length})
            </h3>
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-[#71717A] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={savedSearch}
              onChange={(e) => setSavedSearch(e.target.value)}
              placeholder="Search saved campaigns..."
              aria-label="Search saved campaigns"
              className="w-full min-h-[44px] pl-10 pr-3.5 py-2 rounded-2xl bg-[#080D1A] border-2 border-white/15 focus:border-[#22D3EE] focus:outline-none text-xs sm:text-sm text-[#FAFAFA] placeholder:text-[#71717A]"
            />
          </div>
        </div>

        {filteredSavedCampaigns.length === 0 ? (
          <div className="rounded-2xl bg-[#080D1A] border-2 border-white/10 p-6 text-center text-xs sm:text-sm text-[#A1A1AA]">
            {campaigns.length === 0
              ? 'No campaigns saved yet. Paste a campaign link above to analyze and save it here.'
              : 'No saved campaigns match your search.'}
          </div>
        ) : (
          <div className="divide-y divide-white/10 rounded-2xl bg-[#080D1A] border-2 border-white/10 overflow-hidden">
            {filteredSavedCampaigns.map((c) => {
              const isCurrent = activeCampaign?.id === c.id;
              const isBusy = busySavedId === c.id;
              const topCount = (c.topVideos || c.videos || []).length;
              return (
                <div
                  key={c.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-white/[0.03] transition-colors"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-[#FAFAFA]">
                        {c.title}
                      </span>
                      {c.isPinned && (
                        <span className="px-2.5 py-0.5 rounded-xl bg-[#22D3EE]/15 border border-[#22D3EE]/35 text-[11px] font-bold text-[#22D3EE]">
                          Pinned
                        </span>
                      )}
                      {isCurrent && (
                        <span className="px-2.5 py-0.5 rounded-xl bg-[#34D399]/15 border border-[#34D399]/35 text-[11px] font-bold text-[#34D399]">
                          Active
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] font-mono-num text-[#A1A1AA]">
                      {c.cpmRate ? `$${c.cpmRate.toFixed(2)} CPM` : 'CPM N/A'} ·{' '}
                      {c.startDate ? `Start ${c.startDate}` : 'No start date'} ·{' '}
                      {topCount} Top video(s)
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleTogglePin(c)}
                      title={c.isPinned ? 'Unpin campaign' : 'Pin campaign'}
                      className={`min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                        c.isPinned
                          ? 'bg-[#22D3EE]/15 border-[#22D3EE]/40 text-[#22D3EE]'
                          : 'bg-[#131B31] border-white/15 text-[#A1A1AA] hover:text-[#FAFAFA]'
                      }`}
                    >
                      <Pin className="w-3.5 h-3.5" />
                      <span>{c.isPinned ? 'Pinned' : 'Pin'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onSelectCampaign(c)}
                      className="min-h-[40px] px-3.5 py-1.5 rounded-xl btn-3d-cyan text-xs font-extrabold cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Load Brief
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleDeleteSaved(c.id)}
                      aria-label={`Delete saved campaign ${c.title}`}
                      className="min-h-[40px] px-2.5 py-1.5 rounded-xl bg-white/[0.04] hover:bg-[#F43F5E]/20 border border-white/10 hover:border-[#F43F5E]/40 text-[#F43F5E] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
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
